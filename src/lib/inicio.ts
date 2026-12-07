import type { Prisma, PurchaseStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { pct, safeDiv } from "@/lib/calc";
import { resolveCrmPeriod, type CrmPeriodKey } from "@/lib/crm";
import { startOfDay, endOfDay, subDays, format } from "date-fns";
import { spDayStart, spDayEnd, spMonthStart, spMonthEnd } from "@/lib/periods";
import {
  spDateKey,
  spHours,
  spMinutes,
  computeOccurrenceStatus,
  dueEscalationLevels,
  CHECKLIST_TERMINAL_STATUSES,
  CHECKLIST_PONTOS_POR_CONCLUSAO,
} from "@/lib/checklist";
import { loadChecklistOccurrencesDoDia } from "@/lib/checklist-server";
import { isTaskOverdue, effectiveTaskStatus } from "@/lib/tarefas";
import { generateDueTaskOccurrences } from "@/lib/tarefas-server";
import { getProducaoDashboardData } from "@/lib/producao-server";
import { computeGoalStatus, goalProgressPercent, GOAL_CATEGORY_LABEL, GOAL_CATEGORY_ROUTE, type GoalDirectionKey } from "@/lib/goals";

// ---------------------------------------------------------------------------
// Perfil da Tela de Início — mapeia o enum `Role` (login/permissões) para o
// perfil usado só para decidir qual painel de Início mostrar a cada usuário.
// Não existe um valor de Role "LIDER": quem enxerga o painel de Líder é o
// SUPERVISOR. GESTOR e GERENTE caem os dois no painel de Gerente.
// ---------------------------------------------------------------------------

export type PerfilInicio = "PROPRIETARIO" | "GERENTE" | "LIDER" | "COLABORADOR";

export function perfilInicioForRole(role: string): PerfilInicio {
  switch (role) {
    case "ADMINISTRADOR":
      return "PROPRIETARIO";
    case "GESTOR":
    case "GERENTE":
      return "GERENTE";
    case "SUPERVISOR":
      return "LIDER";
    case "COLABORADOR":
    default:
      return "COLABORADOR";
  }
}

/** Painéis desta etapa (indicadores + desempenho da loja) são só para Proprietário e Gerente. */
export function perfilPodeVerPainelGerencial(perfil: PerfilInicio): boolean {
  return perfil === "PROPRIETARIO" || perfil === "GERENTE";
}

// ---------------------------------------------------------------------------
// Período — as rotas de /api/inicio/* usam as chaves "hoje" | "7dias" | "mes"
// | "custom". Em vez de reinventar a lógica de datas, reaproveitamos
// `resolveCrmPeriod` (src/lib/crm.ts), que já resolve exatamente essas
// mesmas janelas (inclusive "7dias", que src/lib/periods.ts não tem) e a
// comparação com o período anterior equivalente. "custom" é só um apelido
// para a chave "personalizado" dessa mesma função.
// ---------------------------------------------------------------------------

export type PeriodoInicio = "hoje" | "ontem" | "7dias" | "mes" | "mes-passado" | "custom";

export type RangeComparativo = { from: Date; to: Date; prevFrom: Date; prevTo: Date };

const PERIODO_INICIO_VALUES: PeriodoInicio[] = ["hoje", "ontem", "7dias", "mes", "mes-passado", "custom"];

function normalizePeriodoInicio(periodo?: string | null): PeriodoInicio {
  if (PERIODO_INICIO_VALUES.includes(periodo as PeriodoInicio)) return periodo as PeriodoInicio;
  return "mes";
}

/** "YYYY-MM-DD" (ou datetime ISO) válido, ou undefined se vazio/ilegível. */
function parseIsoDateParam(value?: string | null): string | undefined {
  if (!value) return undefined;
  return Number.isNaN(new Date(value).getTime()) ? undefined : value;
}

/**
 * Resolve a janela [from, to] pedida por uma rota de /api/inicio/* e a janela
 * equivalente anterior (para o `variacaoPercent` de cada indicador). Retorna
 * também `chave`, a chave efetivamente aplicada — cai para "mes" se
 * `periodo` vier vazio/inválido, ou se "custom" vier sem `inicio`/`fim`
 * válidos (mesmo fallback que `resolveCrmPeriod` já faz para
 * "personalizado" sem `custom.from`/`custom.to`).
 */
export function resolvePeriodoInicio(
  periodoInput: string | null | undefined,
  custom?: { inicio?: string | null; fim?: string | null }
): RangeComparativo & { chave: PeriodoInicio } {
  let periodo = normalizePeriodoInicio(periodoInput);
  const inicio = parseIsoDateParam(custom?.inicio);
  const fim = parseIsoDateParam(custom?.fim);
  if (periodo === "custom" && !(inicio && fim)) {
    periodo = "mes";
  }

  const crmKey: CrmPeriodKey = periodo === "custom" ? "personalizado" : periodo;
  const range = resolveCrmPeriod(crmKey, { from: inicio, to: fim });
  return { chave: periodo, ...range };
}

// ---------------------------------------------------------------------------
// Faturamento / pedidos / ticket médio — mesma agregação de SalesEntry usada
// em getData() de src/app/portal/inicio/page.tsx (fatMes/pedidosMes/
// ticketMedio), só generalizada para uma empresa e um intervalo quaisquer em
// vez do mês fixo.
// ---------------------------------------------------------------------------

export async function loadSalesSummary(
  empresaId: string,
  from: Date,
  to: Date
): Promise<{ faturamento: number; pedidos: number; ticketMedio: number }> {
  const rows = await prisma.salesEntry.findMany({
    where: { empresaId, date: { gte: from, lte: to } },
    select: {
      faturamentoDelivery: true,
      faturamentoSalao: true,
      pedidosDelivery: true,
      pedidosBalcao: true,
      pedidosSalao: true,
    },
  });

  const faturamento = rows.reduce((acc, r) => acc + r.faturamentoDelivery + r.faturamentoSalao, 0);
  const pedidos = rows.reduce((acc, r) => acc + r.pedidosDelivery + r.pedidosBalcao + r.pedidosSalao, 0);
  return { faturamento, pedidos, ticketMedio: safeDiv(faturamento, pedidos) };
}

// ---------------------------------------------------------------------------
// Progresso da meta mensal — sempre o mês corrente (não muda com o período
// selecionado no painel: "% da meta do mês" não faz sentido recalculado só
// para "hoje", por exemplo). Reaproveita exatamente a conta de
// src/app/portal/inicio/page.tsx: soma de `metaDiaria` dos lançamentos do
// mês, com fallback de R$ 130.000 quando nenhum lançamento do mês tem meta
// cadastrada.
// ---------------------------------------------------------------------------

export async function loadProgressoMeta(
  empresaId: string
): Promise<{ percentual: number; faturamentoMes: number; metaMensal: number }> {
  // `startOfMonth`/`endOfMonth` (date-fns) calculavam "mês corrente" no fuso LOCAL do
  // runtime — UTC no servidor (Vercel) — não no fuso de São Paulo (mesmo bug de calendário já
  // documentado em @/lib/periods.ts e corrigido em `loadEquipePresenteHoje`, acima, e em
  // `resolvePeriod`/`resolveRollingPeriod`). Perto da virada de mês/dia em SP (21h-23h59,
  // justamente o horário de funcionamento da loja), isso podia calcular o mês errado.
  // `spMonthStart`/`spMonthEnd` (@/lib/periods) resolvem sempre no fuso de SP.
  const now = new Date();
  const monthStart = spMonthStart(now);
  const monthEnd = spMonthEnd(now);

  const entries = await prisma.salesEntry.findMany({
    where: { empresaId, date: { gte: monthStart, lte: monthEnd } },
    select: { faturamentoDelivery: true, faturamentoSalao: true, metaDiaria: true },
  });

  const faturamentoMes = entries.reduce((acc, e) => acc + e.faturamentoDelivery + e.faturamentoSalao, 0);
  const metaMensal = entries.reduce((acc, e) => acc + e.metaDiaria, 0) || 130000;
  return { percentual: pct(faturamentoMes, metaMensal), faturamentoMes, metaMensal };
}

// ---------------------------------------------------------------------------
// NPS — mesma classificação (promotor/neutro/detrator, notas 9-10 / 7-8 / 0-6)
// e fórmula ((promotores - detratores) / total) * 100 usadas em
// src/app/portal/crm/satisfacao/page.tsx.
// ---------------------------------------------------------------------------

function classifyNps(nota: number): "promotor" | "neutro" | "detrator" {
  if (nota >= 9) return "promotor";
  if (nota >= 7) return "neutro";
  return "detrator";
}

export function npsScore(notas: number[]): number {
  if (notas.length === 0) return 0;
  let promotores = 0;
  let detratores = 0;
  for (const nota of notas) {
    const c = classifyNps(nota);
    if (c === "promotor") promotores++;
    else if (c === "detrator") detratores++;
  }
  return ((promotores - detratores) / notas.length) * 100;
}

/**
 * Migrado de `NpsResponse` pra `CustomerSurveyResponse.notaGeral` (achado do Teulis na revisão da
 * Fase 4: este era um 3º lugar, no mesmo arquivo, que ainda lia do modelo antigo — além dos 2 já
 * migrados abaixo, `loadAlertaAvaliacaoNegativa` neste arquivo e `npsPendentes` em
 * src/lib/crm-dashboard.ts). Alimenta o StatCard "NPS" e o painel "Desempenho da loja" da tela de
 * Início (`GET /api/inicio/indicadores` e `GET /api/inicio/desempenho-loja`). `POST /api/crm/nps`
 * (única forma de criar `NpsResponse`) não tem nenhum caller em nenhuma tela do repo — esse KPI já
 * não recebia dado novo, mostrando 0 silenciosamente.
 *
 * `notaGeral` é 0-10, mesma escala de `NpsResponse.nota` — `classifyNps`/`npsScore` (acima) não
 * mudam, só a origem do dado. `submittedAt` no lugar de `createdAt` (nome do campo de data
 * equivalente em `CustomerSurveyResponse`).
 */
export async function loadNpsScore(empresaId: string, from: Date, to: Date): Promise<number> {
  const respostas = await prisma.customerSurveyResponse.findMany({
    where: { empresaId, submittedAt: { gte: from, lte: to } },
    select: { notaGeral: true },
  });
  return npsScore(respostas.map((r) => r.notaGeral));
}

// ---------------------------------------------------------------------------
// Checklists concluídos no período — soma os dois status "concluído" do
// enum ChecklistOccurrenceStatus (ver src/lib/checklist.ts): no prazo e com
// atraso. Não conta AGENDADO/DISPONIVEL/EM_ANDAMENTO/ATRASADO/
// NAO_REALIZADO/JUSTIFICADO/CANCELADO.
// ---------------------------------------------------------------------------

export async function countChecklistsConcluidos(empresaId: string, from: Date, to: Date): Promise<number> {
  return prisma.checklistOccurrence.count({
    where: {
      empresaId,
      date: { gte: from, lte: to },
      status: { in: ["CONCLUIDO_NO_PRAZO", "CONCLUIDO_COM_ATRASO"] },
    },
  });
}

// ---------------------------------------------------------------------------
// Tarefas pendentes agora — backlog atual (não filtrado por período), mesmo
// critério de "não concluída" usado em src/app/api/tarefas/route.ts
// (`status: { not: "CONCLUIDA" }`, que inclui PENDENTE, EM_ANDAMENTO e
// AGUARDANDO_VALIDACAO — inclusive as "atrasadas", que são um status
// derivado e nunca gravado como CONCLUIDA).
// ---------------------------------------------------------------------------

export async function countTarefasPendentes(empresaId: string): Promise<number> {
  return prisma.task.count({ where: { empresaId, status: { not: "CONCLUIDA" } } });
}

// ---------------------------------------------------------------------------
// Equipe presente hoje — quem bateu ponto (tem `entrada` registrada e não
// está marcado `falta`) hoje nesta loja. Sempre "hoje", independente do
// período selecionado no painel.
//
// `loadEquipePresenteHoje` traz a lista completa (nome + foto), usada pelo
// painel "Equipe de hoje" (Fase 2, GET /api/inicio/equipe-hoje) para montar
// os avatares. O `avatarUrl` da resposta vem de `Employee.photoUrl`: `TimeEntry` só se
// relaciona com `Employee`, nunca com `User` (que é quem tem o campo
// `avatarUrl` de fato, mas não tem relação nenhuma com `Employee` no
// schema) — por isso não é a foto de perfil de login, e sim a foto
// cadastrada na ficha de RH do colaborador.
// ---------------------------------------------------------------------------

export type EquipeHojePessoa = { id: string; nome: string; avatarUrl: string | null };

export async function loadEquipePresenteHoje(
  empresaId: string,
  now: Date = new Date()
): Promise<EquipeHojePessoa[]> {
  const presentes = await prisma.timeEntry.findMany({
    where: {
      empresaId,
      // Task #318: `startOfDay`/`endOfDay` (date-fns) calculam "hoje" no fuso LOCAL do runtime —
      // UTC no servidor (Vercel) — não no fuso de São Paulo (mesmo bug de "Ontem" já documentado em
      // @/lib/periods.ts). Isso fazia "Equipe de hoje" ficar sistematicamente vazio/errado bem no
      // horário de funcionamento da loja (18h-23h30 SP): nesse intervalo, o calendário UTC já virou
      // o dia seguinte, então `startOfDay(now)` calculava a meia-noite UTC de AMANHÃ (SP), e o ponto
      // batido hoje (`TimeEntry.date` gravado com `spStartOfDay`) ficava ANTES desse limite —
      // excluído. `spDayStart`/`spDayEnd` (@/lib/periods, mesmos helpers de fuso fixo usados por
      // `resolveRollingPeriod`) resolvem "hoje" sempre no fuso de SP, igual à convenção de gravação.
      date: { gte: spDayStart(now), lte: spDayEnd(now) },
      falta: false,
      entrada: { not: null },
    },
    include: { employee: { select: { id: true, name: true, photoUrl: true } } },
  });

  return presentes
    .map((p): EquipeHojePessoa => ({ id: p.employee.id, nome: p.employee.name, avatarUrl: p.employee.photoUrl }))
    .sort((a, b) => a.nome.localeCompare(b.nome));
}

// ---------------------------------------------------------------------------
// Mini-série de 7 dias corridos (gráfico do painel de desempenho da loja) —
// sempre os últimos 7 dias a partir de hoje, independente do período
// selecionado no restante do painel. `data` sai em "YYYY-MM-DD" (ISO), sem
// depender de locale — formatação de exibição (ex. "dd/MM") é decisão de UI.
// ---------------------------------------------------------------------------

export async function loadSerieDiaria7Dias(empresaId: string): Promise<{ data: string; faturamento: number }[]> {
  const now = new Date();
  const from = startOfDay(subDays(now, 6));
  const to = endOfDay(now);

  const entries = await prisma.salesEntry.findMany({
    where: { empresaId, date: { gte: from, lte: to } },
    select: { date: true, faturamentoDelivery: true, faturamentoSalao: true },
  });

  const porDia = new Map<string, number>();
  for (const e of entries) {
    const key = format(e.date, "yyyy-MM-dd");
    porDia.set(key, (porDia.get(key) ?? 0) + e.faturamentoDelivery + e.faturamentoSalao);
  }

  return Array.from({ length: 7 }, (_, idx) => {
    const dia = subDays(to, 6 - idx);
    const key = format(dia, "yyyy-MM-dd");
    return { data: key, faturamento: porDia.get(key) ?? 0 };
  });
}

// ---------------------------------------------------------------------------
// Helpers de data/texto compartilhados por "rotina" e "alertas" (Fase 1b)
// ---------------------------------------------------------------------------

/** Quantos dias de antecedência/atraso já contam como "urgente" nas heurísticas abaixo (metas e aprovações pendentes). Ajustável sem migração. */
const DIAS_LIMITE_URGENTE = 3;

/** "HH:mm" em São Paulo a partir de um instante — via `spHours`/`spMinutes` (src/lib/checklist.ts), mesmo offset fixo (UTC-3, sem horário de verão) de `spDateKey`/`@/lib/timezone`, nunca recalculado aqui. */
function formatSpHm(date: Date): string {
  return `${String(spHours(date)).padStart(2, "0")}:${String(spMinutes(date)).padStart(2, "0")}`;
}

/** Diferença em dias corridos (arredondada), positiva quando `ate` é depois de `de`. */
function diasEntre(de: Date, ate: Date): number {
  return Math.round((ate.getTime() - de.getTime()) / 86400000);
}

/** "3h" ou "2 dias" a partir de uma duração em milissegundos (sempre positiva nos usos abaixo) — texto pronto para os alertas. */
function formatDuracao(ms: number): string {
  const horas = ms / 3600000;
  if (horas < 24) return `${Math.max(1, Math.round(horas))}h`;
  const dias = Math.max(1, Math.round(horas / 24));
  return `${dias} dia${dias > 1 ? "s" : ""}`;
}

/** "vence hoje" | "vence em N dia(s)" | "atrasado há X" a partir de uma data-alvo (prazo) — texto pronto para os alertas. */
function describePrazoText(alvo: Date, now: Date): string {
  const diffMs = alvo.getTime() - now.getTime();
  if (diffMs < 0) return `atrasado há ${formatDuracao(-diffMs)}`;
  const dias = Math.ceil(diffMs / 86400000);
  return dias <= 0 ? "vence hoje" : `vence em ${dias} dia${dias > 1 ? "s" : ""}`;
}

/**
 * Progresso de uma meta comparado ao tempo já decorrido do próprio período
 * dela (`startDate`/`endDate` da meta, não o mês calendário): % do prazo já
 * decorrido vs. % da meta já atingida. Usada tanto pelo alerta do gestor
 * quanto pela meta individual do colaborador na rotina — a mesma conta
 * pedida na Fase 1b para os dois casos.
 *
 * `percentMeta` é `goalProgressPercent` (src/lib/goals.ts), não mais a
 * divisão crua `valorRealizado/valorMeta*100` — precisa considerar
 * `direcao` pelo mesmo motivo do resto do módulo Metas: pra uma meta
 * MINIMIZAR (ex.: CMV), realizado BAIXO é bom (deveria contar como "no
 * ritmo"/"perto de bater") e realizado ALTO é ruim (deveria contar como
 * "abaixo do ritmo"), o oposto da divisão crua. Como `goalProgressPercent`
 * já normaliza isso (>=100 sempre significa "bateu ou passou o alvo",
 * pras duas direções), a comparação `percentMeta < percentTempo` abaixo
 * funciona sem nenhum caso especial extra — nunca foi preciso reescrever
 * a lógica de "ritmo" em si, só trocar de onde `percentMeta` vem.
 */
export function goalPace(
  goal: { valorMeta: number; valorRealizado: number; startDate: Date; endDate: Date; direcao: GoalDirectionKey },
  now: Date = new Date()
): { percentTempo: number; percentMeta: number; abaixoDoRitmo: boolean } {
  const totalMs = goal.endDate.getTime() - goal.startDate.getTime();
  const elapsedMs = now.getTime() - goal.startDate.getTime();
  const percentTempo = totalMs > 0 ? Math.min(100, Math.max(0, (elapsedMs / totalMs) * 100)) : 100;
  const percentMeta = goalProgressPercent(goal.valorRealizado, goal.valorMeta, goal.direcao);
  return { percentTempo, percentMeta, abaixoDoRitmo: percentMeta < percentTempo };
}

// ---------------------------------------------------------------------------
// "Minha rotina de hoje" (GET /api/inicio/rotina) — diferente dos painéis
// acima (só Proprietário/Gerente), esta agregação é para QUALQUER perfil
// logado: cada um só vê o que está atribuído a si mesmo, na loja pedida.
// Junta num único formato Tarefas, Checklist, Metas individuais e Pesquisas
// de satisfação pendentes.
//
// "Reuniões" (KitchenMeeting/SalaoMeeting/DeliveryMeeting/GerenteMeeting)
// fica de fora de propósito: essas 4 tabelas são um formulário de fechamento
// MENSAL (`periodo`: "YYYY-MM"), sem nenhum campo de dia/hora agendado nem
// de "responsável" — só `createdById`, que é quem preencheu o formulário, a
// qualquer momento dentro do mês. Não existe "reunião marcada para hoje"
// para filtrar sem inventar uma regra de negócio nova (ex.: "sempre lembrar
// no último dia do mês"); preferimos deixar de fora a confirmar com o líder
// do que inventar esse critério.
// ---------------------------------------------------------------------------

export type RotinaItemTipo = "tarefa" | "checklist" | "reuniao" | "meta" | "pesquisa";

export type RotinaItem = {
  tipo: RotinaItemTipo;
  horario: string | null;
  titulo: string;
  descricao: string | null;
  loja: string;
  setor: string | null;
  responsavel: string;
  prioridade: "URGENTE" | "ALTA" | "MEDIA" | "BAIXA" | null;
  status: string;
  prazo: string | null;
  atrasado: boolean;
  pontos: number | null;
  actionHref: string;
};

/** Tarefas atribuídas ao usuário com prazo hoje ou já vencido — mesmo critério de "não concluída" do resto do módulo de Tarefas (src/lib/tarefas.ts). */
export async function loadRotinaTarefas(
  empresaId: string,
  userId: string,
  nomeLoja: string,
  nomeUsuario: string,
  now: Date = new Date()
): Promise<RotinaItem[]> {
  await generateDueTaskOccurrences([empresaId], now);

  const tasks = await prisma.task.findMany({
    where: {
      empresaId,
      status: { not: "CONCLUIDA" },
      dueDate: { lte: endOfDay(now) },
      assignees: { some: { userId } },
    },
    orderBy: { dueDate: "asc" },
  });

  return tasks.map(
    (t): RotinaItem => ({
      tipo: "tarefa",
      horario: t.dueTime,
      titulo: t.title,
      descricao: t.description,
      loja: nomeLoja,
      setor: t.sectorKey,
      responsavel: nomeUsuario,
      prioridade: t.priority,
      status: effectiveTaskStatus({ status: t.status, dueDate: t.dueDate }),
      prazo: t.dueDate ? t.dueDate.toISOString() : null,
      atrasado: isTaskOverdue({ status: t.status, dueDate: t.dueDate }),
      pontos: null,
      actionHref: "/portal/tarefas",
    })
  );
}

/**
 * Ocorrências de checklist de hoje onde o usuário é o responsável OU o
 * substituto configurado no template (`ChecklistTemplate.substitutoId`),
 * ainda não concluídas/encerradas.
 *
 * A geração/busca/atualização de status das ocorrências do dia vem de
 * `loadChecklistOccurrencesDoDia` (src/lib/checklist-server.ts) — a mesma
 * função usada por `loadAlertaChecklistAtrasado`, logo abaixo: as duas
 * rotas que consomem essas funções (/api/inicio/rotina e
 * /api/inicio/alertas) são chamadas em paralelo pela Tela de Início, e essa
 * função compartilhada coalesce as duas chamadas concorrentes numa única
 * geração/busca/atualização em vez de repetir o trabalho duas vezes (ver
 * comentário em `loadChecklistOccurrencesDoDia`). O filtro por
 * responsável/substituto, que antes era feito no `where` do Prisma, agora é
 * feito aqui em JS sobre a lista completa do dia — mesmo resultado, já que
 * `loadChecklistOccurrencesDoDia` já inclui o template completo.
 */
export async function loadRotinaChecklist(
  empresaId: string,
  userId: string,
  nomeLoja: string,
  nomeUsuario: string,
  now: Date = new Date()
): Promise<RotinaItem[]> {
  const dateKey = spDateKey(now);
  const occurrences = await loadChecklistOccurrencesDoDia(empresaId, dateKey);

  return occurrences
    .filter((o) => o.responsavelId === userId || o.template.substitutoId === userId)
    .map((o) => ({
      o,
      liveStatus: computeOccurrenceStatus({
        releaseAt: o.releaseAt,
        dueAt: o.dueAt,
        startedAt: o.startedAt,
        completedAt: o.completedAt,
        currentStatus: o.status,
        now,
      }),
    }))
    .filter(({ liveStatus }) => !CHECKLIST_TERMINAL_STATUSES.includes(liveStatus))
    .map(
      ({ o, liveStatus }): RotinaItem => ({
        tipo: "checklist",
        horario: formatSpHm(o.dueAt),
        titulo: o.template.name,
        descricao: o.template.description,
        loja: nomeLoja,
        setor: GOAL_CATEGORY_LABEL[o.template.setor] ?? o.template.setor,
        responsavel: nomeUsuario,
        prioridade: null,
        status: liveStatus,
        prazo: o.dueAt.toISOString(),
        atrasado: liveStatus === "ATRASADO",
        pontos: CHECKLIST_PONTOS_POR_CONCLUSAO,
        actionHref: `/portal/tarefas/checklist/executar/${o.id}`,
      })
    );
}

/**
 * Metas individuais do usuário do período corrente, incluídas só quando
 * abaixo do ritmo esperado, perto do prazo (até `DIAS_LIMITE_URGENTE` dias)
 * ou já vencidas sem terem sido atingidas.
 *
 * Achado #454: cruzamento PREFERE o vínculo real `Goal.responsavelEmployeeId`
 * (ver comentário do campo em schema.prisma) quando a própria meta já tem
 * esse vínculo preenchido (seja por ter nascido vinculada, seja pelo
 * backfill — migration 20261002212102_goal_responsavel_employee_backfill):
 * nesse caso só bate pra quem tem o MESMO `employeeId` (resolvido a partir
 * de `User.employeeId`, mesmo padrão de `podeExecutarFechamentoCargo` em
 * src/lib/fechamento-server.ts) — nunca mais por texto pra essa meta
 * específica, nem para um homônimo cujo nome também bateria com
 * `Goal.responsavel`. Só cai para o cruzamento por igualdade de nome em
 * texto com `nomeUsuario` (sem diferenciar maiúsculas/minúsculas — o
 * comportamento de antes desta tarefa, ainda sujeito à mesma fragilidade de
 * sempre: nome digitado errado, acentuação diferente, homônimo, mudança de
 * nome etc.) quando a meta AINDA NÃO tem `responsavelEmployeeId`
 * preenchido. Usuário sem `employeeId` (ex.: administrador sem ficha de RH)
 * nunca bate pela primeira via — só pelo texto, exatamente como antes.
 */
export async function loadRotinaMetas(
  empresaId: string,
  userId: string,
  nomeLoja: string,
  nomeUsuario: string,
  now: Date = new Date()
): Promise<RotinaItem[]> {
  const usuario = await prisma.user.findUnique({ where: { id: userId }, select: { employeeId: true } });
  const employeeId = usuario?.employeeId ?? null;
  const nome = nomeUsuario.trim();
  if (!employeeId && !nome) return [];

  // Por que um `OR` com 2 condições em vez de só preferir uma via e cair pra outra em JS: as duas
  // precisam avaliar NO MESMO `findMany`, porque "preferir" aqui é por META (cada linha decide,
  // pelo próprio `responsavelEmployeeId`, qual critério vale pra ELA), não por usuário — ver
  // comentário acima. `responsavelEmployeeId: null` na 2ª condição é o que garante que uma meta
  // JÁ vinculada nunca volta a casar por texto (nem pra um homônimo do responsável real).
  const condicoes: Prisma.GoalWhereInput[] = [];
  if (employeeId) condicoes.push({ responsavelEmployeeId: employeeId });
  if (nome) condicoes.push({ responsavelEmployeeId: null, responsavel: { equals: nome, mode: "insensitive" } });

  const goals = await prisma.goal.findMany({
    where: {
      empresaId,
      startDate: { lte: now },
      endDate: { gte: subDays(now, DIAS_LIMITE_URGENTE) },
      OR: condicoes,
    },
  });

  const itens: RotinaItem[] = [];
  for (const g of goals) {
    const pace = goalPace(g, now);
    if (pace.percentMeta >= 100) continue;

    const atrasado = g.endDate.getTime() < now.getTime();
    const pertoDoPrazo = !atrasado && diasEntre(now, g.endDate) <= DIAS_LIMITE_URGENTE;
    if (!atrasado && !pace.abaixoDoRitmo && !pertoDoPrazo) continue;

    itens.push({
      tipo: "meta",
      horario: null,
      titulo: g.name,
      descricao: g.description,
      loja: nomeLoja,
      setor: GOAL_CATEGORY_LABEL[g.category] ?? g.category,
      responsavel: nomeUsuario,
      prioridade: null,
      status: computeGoalStatus(g.valorRealizado, g.valorMeta, g.endDate, now, g.direcao, g.unidade),
      prazo: g.endDate.toISOString(),
      atrasado,
      pontos: null,
      actionHref: `/portal/metas/${GOAL_CATEGORY_ROUTE[g.category] ?? ""}`,
    });
  }
  return itens;
}

/**
 * Convites de pesquisa de satisfação ainda não respondidos pelo usuário.
 * Convites são por `Employee`, não por `User` — o colaborador responde por
 * link com token, sem precisar logar (ver
 * src/app/api/satisfaction/responder/[token]/route.ts). O cruzamento usa o
 * vínculo real `User.employeeId` (achado #453: antes cruzava por e-mail,
 * campo de texto — mesmo padrão de resolução de
 * `podeExecutarFechamentoCargo`, em src/lib/fechamento-server.ts) em vez de
 * depender de `Employee.email` bater com `session.user.email` por
 * igualdade de texto. Usuários sem `employeeId` preenchido (ex.:
 * administradores sem ficha de RH, ou dado legado anterior à tarefa #450,
 * que passou a exigir esse vínculo só para logins operacionais novos)
 * simplesmente não têm nenhuma pesquisa aqui — gracioso, sem erro.
 */
export async function loadRotinaPesquisas(
  empresaId: string,
  userId: string,
  nomeLoja: string,
  nomeUsuario: string,
  now: Date = new Date()
): Promise<RotinaItem[]> {
  const usuario = await prisma.user.findUnique({
    where: { id: userId },
    select: { employeeId: true },
  });
  if (!usuario?.employeeId) return [];

  const employee = await prisma.employee.findFirst({
    where: { id: usuario.employeeId, empresaId, status: "ATIVO" },
    select: { id: true, setor: true },
  });
  if (!employee) return [];

  const convites = await prisma.satisfactionInvitation.findMany({
    where: {
      employeeId: employee.id,
      respondido: false,
      survey: { status: { in: ["PROGRAMADA", "EM_ANDAMENTO"] }, endDate: { gte: now } },
    },
    include: { survey: { select: { title: true, description: true, status: true, endDate: true } } },
  });

  return convites.map(
    (c): RotinaItem => ({
      tipo: "pesquisa",
      horario: null,
      titulo: c.survey.title,
      descricao: c.survey.description,
      loja: nomeLoja,
      setor: employee.setor,
      responsavel: nomeUsuario,
      prioridade: null,
      status: c.survey.status,
      prazo: c.survey.endDate.toISOString(),
      atrasado: false,
      pontos: null,
      actionHref: `/pesquisa/${c.token}`,
    })
  );
}

/**
 * Ordena a lista combinada da rotina: 1º atrasadas, 2º prioridade urgente,
 * 3º pelo horário/prazo mais próximo (horário de hoje quando existir, senão
 * o `prazo` bruto), 4º as demais — preservando a ordem relativa dentro de
 * cada critério.
 */
export function sortRotinaItems(itens: RotinaItem[], now: Date = new Date()): RotinaItem[] {
  const instant = (item: RotinaItem): number => {
    if (item.horario) {
      const [h, m] = item.horario.split(":").map(Number);
      const d = new Date(now);
      d.setHours(h, m, 0, 0);
      return d.getTime();
    }
    return item.prazo ? new Date(item.prazo).getTime() : Number.POSITIVE_INFINITY;
  };

  return itens
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      if (a.item.atrasado !== b.item.atrasado) return a.item.atrasado ? -1 : 1;
      const aUrgente = a.item.prioridade === "URGENTE";
      const bUrgente = b.item.prioridade === "URGENTE";
      if (aUrgente !== bUrgente) return aUrgente ? -1 : 1;
      const diff = instant(a.item) - instant(b.item);
      return diff !== 0 ? diff : a.index - b.index;
    })
    .map(({ item }) => item);
}

// ---------------------------------------------------------------------------
// "Card de Produção" da Tela de Início clássica (GET /api/inicio/
// rotina-producao) — diferente de "Minha rotina de hoje" acima (que mistura
// Tarefas+Checklist+Metas+Pesquisas num feed único, item a item), este é um
// resumo fixo de 5 áreas fixas (Tarefas, Checklist, Produção, Recebimento,
// Desperdício) para quem trabalha com Produção — liberado pelo módulo
// "producao" (`InicioClassicoPerms.producao`, em
// src/app/portal/inicio/page.tsx), o mesmo portão que já libera as telas
// `/portal/producao/*`. Hoje a tela clássica (COLABORADOR/SUPERVISOR) não
// mostrava nada desses 5 itens.
// ---------------------------------------------------------------------------

export type RotinaProducaoItemKey = "tarefas" | "checklist" | "producao" | "recebimento" | "desperdicio";

export type RotinaProducaoItem = {
  key: RotinaProducaoItemKey;
  label: string;
  /**
   * Quantidade a mostrar na linha — o que ela conta varia por item (ver
   * `loadRotinaProducao`, abaixo): "tarefas"/"checklist" são o que está
   * atribuído a ESTE usuário hoje; "producao" é o total pendente da LOJA
   * hoje (não um recorte por usuário — ver decisão de design no comentário
   * da função); "recebimento" é a fila de pedidos aguardando conferência
   * da loja; "desperdicio" é só informativo (ver `temPendencia` abaixo).
   */
  quantidade: number;
  /**
   * `true`/`false` para os 4 itens que são filas de trabalho reais (tem ou
   * não tem algo pendente agora). `null` só para "desperdicio": `Loss` é um
   * LOG histórico de perdas já registradas, sem nenhum conceito de "perda
   * pendente" esperando ação — não é uma fila, então não faz sentido
   * desenhar um badge de "pendente" nessa linha. Quem for montar a UI deste
   * card (Caio) não deveria tratar `temPendencia === null` como "false":
   * são semânticas diferentes (não existe estado "em dia" para um log).
   */
  temPendencia: boolean | null;
  /** Sempre `false` quando `temPendencia` é `null` (não há "atraso" para um log histórico). */
  atrasado: boolean;
  actionHref: string;
};

/** Conjunto de status de `Purchase` tratados como "aguardando" pela própria tela de Recebimento — ver `src/app/portal/estoque/recebimento/page.tsx` (consulta `pendentes`) e `src/app/api/estoque/recebimento/route.ts`. Reaproveitado aqui para o número do card bater com o que a tela de destino mostra ao clicar. */
const PURCHASE_STATUS_PENDENTE: PurchaseStatus[] = [
  "PEDIDO_REALIZADO",
  "AGUARDANDO_ENTREGA",
  "EM_CONFERENCIA",
  "RECEBIDO_PARCIAL",
];

/**
 * Resumo das 5 áreas de Produção para o card novo da Tela de Início
 * clássica — ver comentário da seção acima. Só deveria ser chamada quando
 * `hasModulePermission(userId, "producao", "canView")` já liberou (quem
 * chama decide isso, ver `GET /api/inicio/rotina-producao`), para não gastar
 * estas 5 consultas em quem não tem acesso ao módulo.
 *
 * DECISÃO — "Produção" mostra o total da LOJA, não um recorte por usuário:
 * diferente de Tarefas/Checklist (que já têm um responsável/substituto
 * definido por registro desde a criação), `ProductionOrder.responsavelId`
 * só é preenchido quando ALGUÉM clica em "Iniciar" (ver
 * `iniciarProductionOrder`, src/lib/producao-server.ts) — filtrar por
 * `responsavelId: userId` aqui mostraria "nada pendente" para praticamente
 * qualquer colaborador de produção o dia inteiro, mesmo com produção real
 * esperando alguém pegar. Por isso este item reaproveita
 * `getProducaoDashboardData` (mesma função e mesmo critério usados por
 * `/portal/producao/hoje` e pelo dashboard em `/portal/producao`) para o
 * total de produções de HOJE ainda não concluídas (pendentes + atrasadas)
 * da loja inteira.
 *
 * DECISÃO — "Recebimento" é uma consulta nova (não existia nenhuma
 * contagem de "aguardando" pronta): usa o mesmo conjunto de status que a
 * própria tela de Recebimento já trata como pendente
 * (`PURCHASE_STATUS_PENDENTE`, acima), para o número do card bater com o
 * que a tela de destino mostra ao clicar. "Atrasado" é um critério novo e
 * autocontido (não existia em nenhum outro lugar do app): algum desses
 * pedidos pendentes já passou da própria `previsaoEntrega`.
 *
 * NUANCE — "Desperdício" (`Loss`) não é uma fila de trabalho: é só um LOG
 * histórico de perdas já registradas, sem nenhum conceito de "perda
 * pendente" esperando ação (diferente dos outros 4 itens). Por isso
 * `quantidade` aqui é só informativa ("quantos registros de perda hoje",
 * mesmo recorte de dia usado pelo resto deste arquivo via
 * `spDayStart`/`spDayEnd`) e `temPendencia` é sempre `null` — nunca
 * `true`/`false`. Ver comentário de `RotinaProducaoItem.temPendencia`.
 */
export async function loadRotinaProducao(
  empresaId: string,
  userId: string,
  nomeLoja: string,
  nomeUsuario: string,
  now: Date = new Date()
): Promise<RotinaProducaoItem[]> {
  const [tarefas, checklist, producaoDashboard, recebimentoPendentes, desperdicioHoje] = await Promise.all([
    loadRotinaTarefas(empresaId, userId, nomeLoja, nomeUsuario, now),
    loadRotinaChecklist(empresaId, userId, nomeLoja, nomeUsuario, now),
    getProducaoDashboardData([empresaId], now),
    prisma.purchase.findMany({
      where: { empresaId, status: { in: PURCHASE_STATUS_PENDENTE } },
      select: { previsaoEntrega: true },
    }),
    prisma.loss.count({ where: { empresaId, data: { gte: spDayStart(now), lte: spDayEnd(now) } } }),
  ]);

  const producaoQuantidade = producaoDashboard.pendentes + producaoDashboard.atrasadas;
  const recebimentoAtrasado = recebimentoPendentes.some(
    (p) => p.previsaoEntrega != null && p.previsaoEntrega < now
  );

  return [
    {
      key: "tarefas",
      label: "Tarefas",
      quantidade: tarefas.length,
      temPendencia: tarefas.length > 0,
      atrasado: tarefas.some((t) => t.atrasado),
      actionHref: "/portal/tarefas/tarefas",
    },
    {
      key: "checklist",
      label: "Checklist",
      quantidade: checklist.length,
      temPendencia: checklist.length > 0,
      atrasado: checklist.some((c) => c.atrasado),
      actionHref: "/portal/tarefas/checklist",
    },
    {
      key: "producao",
      label: "Produção",
      quantidade: producaoQuantidade,
      temPendencia: producaoQuantidade > 0,
      atrasado: producaoDashboard.atrasadas > 0,
      actionHref: "/portal/producao/hoje",
    },
    {
      key: "recebimento",
      label: "Recebimento",
      quantidade: recebimentoPendentes.length,
      temPendencia: recebimentoPendentes.length > 0,
      atrasado: recebimentoAtrasado,
      actionHref: "/portal/estoque/recebimento",
    },
    {
      key: "desperdicio",
      label: "Desperdício",
      quantidade: desperdicioHoje,
      temPendencia: null,
      atrasado: false,
      actionHref: "/portal/estoque/perdas",
    },
  ];
}

// ---------------------------------------------------------------------------
// "Alertas importantes" (GET /api/inicio/alertas) — só Proprietário/Gerente/
// Líder (`perfilPodeVerAlertas`, diferente de `perfilPodeVerPainelGerencial`:
// esta tela também é do Líder, não só Proprietário/Gerente).
//
// Cobre: checklist atrasado, tarefa vencida, meta abaixo do ritmo, estoque
// abaixo do mínimo, avaliação negativa de cliente, aprovação pendente
// (Tarefa aguardando validação + Resgate Loja Nord + Contagem de estoque),
// chamado de manutenção urgente, equipamento parado e manutenção preventiva
// atrasada.
//
// "Curso obrigatório vencendo" NÃO está implementado: `TrainingCourse.
// mandatory` existe, mas nem ele, nem `TrainingEnrollment`, nem
// `TrainingCertificate` têm qualquer campo de prazo/validade no schema —
// não dá pra calcular "vencendo" sem inventar uma regra de negócio nova
// (ex.: "N dias após a matrícula").
//
// Correção: uma etapa anterior desta mesma tela disse que "o módulo de
// manutenção/equipamento não existe no escopo deste alerta" — isso estava
// desatualizado (o módulo já existe, ver src/lib/manutencao.ts e
// src/lib/manutencao-server.ts); os 3 tipos de alerta de manutenção abaixo
// cobrem essa lacuna.
// ---------------------------------------------------------------------------

export function perfilPodeVerAlertas(perfil: PerfilInicio): boolean {
  return perfil !== "COLABORADOR";
}

export type AlertaTipo =
  | "checklist_atrasado"
  | "tarefa_vencida"
  | "meta_abaixo_ritmo"
  | "estoque_baixo"
  | "avaliacao_negativa"
  | "aprovacao_pendente"
  | "chamado_urgente"
  | "equipamento_parado"
  | "manutencao_preventiva_atrasada";

export type AlertaNivel = "urgente" | "atencao" | "informativo";

export type AlertaItem = {
  tipo: AlertaTipo;
  titulo: string;
  loja: string;
  setor: string | null;
  tempoAtrasoOuPrazo: string;
  nivel: AlertaNivel;
  actionHref: string;
};

/**
 * Ocorrências de checklist de hoje já com status ATRASADO. O nível
 * (urgente/atenção) reaproveita os mesmos limiares de escalonamento do
 * template (`dueEscalationLevels`, de src/lib/checklist.ts) em vez de
 * inventar um novo corte.
 *
 * A geração/busca/atualização de status das ocorrências do dia vem de
 * `loadChecklistOccurrencesDoDia` (src/lib/checklist-server.ts) — ver
 * comentário em `loadRotinaChecklist`, acima, sobre por que essa função é
 * compartilhada entre as duas.
 */
export async function loadAlertaChecklistAtrasado(
  empresaId: string,
  nomeLoja: string,
  now: Date = new Date()
): Promise<AlertaItem[]> {
  const dateKey = spDateKey(now);
  const occurrences = await loadChecklistOccurrencesDoDia(empresaId, dateKey);

  const alertas: AlertaItem[] = [];
  for (const o of occurrences) {
    const liveStatus = computeOccurrenceStatus({
      releaseAt: o.releaseAt,
      dueAt: o.dueAt,
      startedAt: o.startedAt,
      completedAt: o.completedAt,
      currentStatus: o.status,
      now,
    });
    if (liveStatus !== "ATRASADO") continue;

    const levels = dueEscalationLevels({
      dueAt: o.dueAt,
      completedAt: o.completedAt,
      currentStatus: liveStatus,
      avisoAntesMinutos: o.template.avisoAntesMinutos,
      avisoAtrasoResponsavelMinutos: o.template.avisoAtrasoResponsavelMinutos,
      alertaCriticoMinutos: o.template.alertaCriticoMinutos,
      naoRealizadoMinutos: o.template.naoRealizadoMinutos,
      now,
    });

    alertas.push({
      tipo: "checklist_atrasado",
      titulo: o.template.name,
      loja: nomeLoja,
      setor: GOAL_CATEGORY_LABEL[o.template.setor] ?? o.template.setor,
      tempoAtrasoOuPrazo: `atrasado há ${formatDuracao(now.getTime() - o.dueAt.getTime())}`,
      nivel: levels.includes("ALERTA_CRITICO") || levels.includes("NAO_REALIZADO") ? "urgente" : "atencao",
      actionHref: `/portal/tarefas/checklist/executar/${o.id}`,
    });
  }
  return alertas;
}

/**
 * Tarefas vencidas em que ainda ninguém está trabalhando (`PENDENTE` ou
 * `EM_ANDAMENTO`) — exclui `AGUARDANDO_VALIDACAO` de propósito, porque essas
 * já aparecem em "aprovação pendente" (já foram comprovadas, só falta o
 * gestor validar).
 */
export async function loadAlertaTarefaVencida(
  empresaId: string,
  nomeLoja: string,
  now: Date = new Date()
): Promise<AlertaItem[]> {
  await generateDueTaskOccurrences([empresaId], now);

  const tasks = await prisma.task.findMany({
    where: { empresaId, status: { in: ["PENDENTE", "EM_ANDAMENTO"] }, dueDate: { lt: now } },
    orderBy: { dueDate: "asc" },
  });

  return tasks.map((t): AlertaItem => {
    const dueDate = t.dueDate as Date;
    return {
      tipo: "tarefa_vencida",
      titulo: t.title,
      loja: nomeLoja,
      setor: t.sectorKey,
      tempoAtrasoOuPrazo: `atrasado há ${formatDuracao(now.getTime() - dueDate.getTime())}`,
      nivel: t.priority === "URGENTE" || t.priority === "ALTA" ? "urgente" : "atencao",
      actionHref: "/portal/tarefas",
    };
  });
}

/** Metas em andamento (dentro do próprio período) cujo progresso está abaixo do % do prazo já decorrido — ver `goalPace`. */
export async function loadAlertaMetaAbaixoRitmo(
  empresaId: string,
  nomeLoja: string,
  now: Date = new Date()
): Promise<AlertaItem[]> {
  const goals = await prisma.goal.findMany({
    where: { empresaId, startDate: { lte: now }, endDate: { gte: now } },
  });

  const alertas: AlertaItem[] = [];
  for (const g of goals) {
    const pace = goalPace(g, now);
    if (pace.percentMeta >= 100 || !pace.abaixoDoRitmo) continue;

    alertas.push({
      tipo: "meta_abaixo_ritmo",
      titulo: `${g.name} — ${g.responsavel}`,
      loja: nomeLoja,
      setor: GOAL_CATEGORY_LABEL[g.category] ?? g.category,
      tempoAtrasoOuPrazo: describePrazoText(g.endDate, now),
      nivel: diasEntre(now, g.endDate) <= DIAS_LIMITE_URGENTE ? "urgente" : "atencao",
      actionHref: `/portal/metas/${GOAL_CATEGORY_ROUTE[g.category] ?? ""}`,
    });
  }
  return alertas;
}

/** Insumos ativos com `estoqueAtual` abaixo de `estoqueMinimo` (só considera quem tem mínimo cadastrado, isto é, > 0). */
export async function loadAlertaEstoqueBaixo(empresaId: string, nomeLoja: string): Promise<AlertaItem[]> {
  const ingredientes = await prisma.ingredient.findMany({
    where: { empresaId, active: true, estoqueMinimo: { gt: 0 } },
  });

  return ingredientes
    .filter((i) => i.estoqueAtual < i.estoqueMinimo)
    .map(
      (i): AlertaItem => ({
        tipo: "estoque_baixo",
        titulo: `Estoque baixo: ${i.name}`,
        loja: nomeLoja,
        setor: i.setor,
        tempoAtrasoOuPrazo: `estoque atual: ${i.estoqueAtual}${i.unidade} (mínimo: ${i.estoqueMinimo}${i.unidade})`,
        nivel: i.estoqueAtual <= 0 ? "urgente" : "atencao",
        actionHref: "/portal/estoque/produtos",
      })
    );
}

/**
 * Avaliações críticas (`CustomerSurveyResponse.critica = true`) dos últimos 7 dias que ainda não
 * foram resolvidas (`status != RESOLVIDA` — inclui NOVA e EM_ATENDIMENTO, não só "ninguém
 * assumiu ainda") — módulo Satisfação do Cliente, Fase 4.
 *
 * Migrado de `NpsResponse` (decisão #1 já validada com o Matheus, ver
 * docs/satisfacao-cliente-proposta.md): a página CRM > Satisfação/NPS saiu do menu nesta mesma
 * atualização (ver prisma/seed.ts), sem migrar o histórico antigo de `NpsResponse` — este widget
 * passa a olhar só pra frente, a partir de quando o módulo novo entrou em produção.
 */
export async function loadAlertaAvaliacaoNegativa(
  empresaId: string,
  nomeLoja: string,
  now: Date = new Date()
): Promise<AlertaItem[]> {
  const respostas = await prisma.customerSurveyResponse.findMany({
    where: { empresaId, submittedAt: { gte: subDays(now, 7) }, critica: true, status: { not: "RESOLVIDA" } },
    select: { id: true, notaGeral: true, nomeInformado: true, submittedAt: true },
    orderBy: { submittedAt: "desc" },
  });

  return respostas.map(
    (r): AlertaItem => ({
      tipo: "avaliacao_negativa",
      titulo: `Avaliação negativa (nota ${r.notaGeral}) — ${r.nomeInformado}`,
      loja: nomeLoja,
      setor: null,
      tempoAtrasoOuPrazo: `recebida há ${formatDuracao(now.getTime() - r.submittedAt.getTime())}`,
      nivel: r.notaGeral <= 3 ? "urgente" : "atencao",
      actionHref: `/portal/satisfacao-cliente/avaliacoes/${r.id}`,
    })
  );
}

/**
 * Aprovações pendentes de gestor — três fontes reais do schema (nenhuma é
 * `ChecklistOccurrence`, que não tem esse conceito): Tarefa aguardando
 * validação (`Task.status = AGUARDANDO_VALIDACAO`), resgate de prêmio da
 * Loja Nord aguardando aprovação (`LojaNordRedemption.status =
 * AGUARDANDO_APROVACAO`) e contagem de estoque concluída aguardando
 * aprovação do fechamento (`StockCount.status = CONCLUIDA`, que só vira
 * `APROVADA` por ação de um gestor — ver src/app/api/estoque/contagens/[id]/route.ts).
 */
export async function loadAlertaAprovacaoPendente(
  empresaId: string,
  nomeLoja: string,
  now: Date = new Date()
): Promise<AlertaItem[]> {
  const [tarefas, resgates, contagens] = await Promise.all([
    prisma.task.findMany({ where: { empresaId, status: "AGUARDANDO_VALIDACAO" } }),
    prisma.lojaNordRedemption.findMany({
      where: { empresaId, status: "AGUARDANDO_APROVACAO" },
      include: { reward: { select: { nome: true } }, user: { select: { name: true } } },
    }),
    prisma.stockCount.findMany({ where: { empresaId, status: "CONCLUIDA" } }),
  ]);

  const alertas: AlertaItem[] = [];

  for (const t of tarefas) {
    alertas.push({
      tipo: "aprovacao_pendente",
      titulo: `Tarefa aguardando validação: ${t.title}`,
      loja: nomeLoja,
      setor: t.sectorKey,
      tempoAtrasoOuPrazo: `aguardando aprovação há ${formatDuracao(now.getTime() - t.updatedAt.getTime())}`,
      nivel: diasEntre(t.updatedAt, now) >= DIAS_LIMITE_URGENTE ? "urgente" : "atencao",
      actionHref: "/portal/tarefas",
    });
  }

  for (const r of resgates) {
    alertas.push({
      tipo: "aprovacao_pendente",
      titulo: `Resgate aguardando aprovação: ${r.reward.nome} — ${r.user.name}`,
      loja: nomeLoja,
      setor: null,
      tempoAtrasoOuPrazo: `aguardando aprovação há ${formatDuracao(now.getTime() - r.createdAt.getTime())}`,
      nivel: diasEntre(r.createdAt, now) >= DIAS_LIMITE_URGENTE ? "urgente" : "atencao",
      actionHref: "/portal/loja-nord/gestao",
    });
  }

  for (const c of contagens) {
    alertas.push({
      tipo: "aprovacao_pendente",
      titulo: `Contagem de estoque aguardando aprovação${c.setor ? ` — ${c.setor}` : ""}`,
      loja: nomeLoja,
      setor: c.setor,
      tempoAtrasoOuPrazo: `aguardando aprovação há ${formatDuracao(now.getTime() - c.updatedAt.getTime())}`,
      nivel: diasEntre(c.updatedAt, now) >= DIAS_LIMITE_URGENTE ? "urgente" : "atencao",
      actionHref: "/portal/estoque/contagem",
    });
  }

  return alertas;
}

// ---------------------------------------------------------------------------
// Alertas de Manutenção — Chamado, Equipamento e ManutencaoRegistro (ver
// src/lib/manutencao.ts e src/lib/manutencao-server.ts). Reaproveitam
// exatamente os mesmos critérios já usados pelo dashboard da Central de
// Manutenção (`getManutencaoDashboardData`), só filtrados por uma única
// `empresaId` em vez do conjunto de lojas do contexto ativo.
// ---------------------------------------------------------------------------

/**
 * Chamados de manutenção com prioridade URGENTE ainda não resolvidos/
 * cancelados — mesmo critério do KPI "Chamados urgentes" do dashboard de
 * Manutenção. Nível sempre "urgente" (é a própria definição do alerta).
 */
export async function loadAlertaChamadoUrgente(
  empresaId: string,
  nomeLoja: string,
  now: Date = new Date()
): Promise<AlertaItem[]> {
  const chamados = await prisma.chamado.findMany({
    where: { empresaId, prioridade: "URGENTE", status: { notIn: ["RESOLVIDO", "CANCELADO"] } },
    orderBy: { createdAt: "asc" },
  });

  return chamados.map(
    (c): AlertaItem => ({
      tipo: "chamado_urgente",
      titulo: `${c.protocolo} — ${c.titulo}`,
      loja: nomeLoja,
      setor: c.setor,
      tempoAtrasoOuPrazo: c.prazo
        ? describePrazoText(c.prazo, now)
        : `aberto há ${formatDuracao(now.getTime() - c.createdAt.getTime())}`,
      nivel: "urgente",
      actionHref: `/portal/manutencao/chamados/${c.id}`,
    })
  );
}

/**
 * Equipamentos com status PARADO — mesmo critério do KPI "Equipamentos
 * parados" do dashboard de Manutenção. Nível sempre "urgente": PARADO é o
 * status de tom mais severo (`EQUIPAMENTO_STATUS_TONE` = "danger", em
 * src/lib/manutencao.ts) entre os status de equipamento, mais grave que
 * ATENCAO (tom "warning"), que não gera alerta aqui. Não existe no schema
 * um campo de "desde quando" o equipamento está parado — `updatedAt` é a
 * melhor aproximação disponível (mesmo recurso já usado para "aguardando
 * aprovação há X" em `loadAlertaAprovacaoPendente`, acima).
 */
export async function loadAlertaEquipamentoParado(
  empresaId: string,
  nomeLoja: string,
  now: Date = new Date()
): Promise<AlertaItem[]> {
  const equipamentos = await prisma.equipamento.findMany({
    where: { empresaId, status: "PARADO" },
    orderBy: { updatedAt: "asc" },
  });

  return equipamentos.map(
    (e): AlertaItem => ({
      tipo: "equipamento_parado",
      titulo: `Equipamento parado: ${e.nome} (${e.codigo})`,
      loja: nomeLoja,
      setor: e.setor,
      tempoAtrasoOuPrazo: `parado há ${formatDuracao(now.getTime() - e.updatedAt.getTime())}`,
      nivel: "urgente",
      actionHref: `/portal/manutencao/equipamentos/${e.id}`,
    })
  );
}

/**
 * Manutenção preventiva programada (`Equipamento.proximaManutencaoEm`) cuja
 * data já passou. Esse campo é real e já alimenta o dashboard de Manutenção
 * (usado para compor "equipamentosCriticos" em `getManutencaoDashboardData`)
 * — é preenchido manualmente ao registrar uma manutenção concluída (ver
 * `proximaManutencaoEm` em src/app/api/manutencao/registros/route.ts), não
 * por uma recorrência automática. O "Calendário preventivo"
 * (/portal/manutencao/calendario) continua mostrando só "Em breve": aquela
 * tela é sobre programar recorrência automaticamente, o que ainda não
 * existe, mas isso não impede este alerta, que só lê a data já registrada.
 *
 * Nível "urgente" a partir de `DIAS_LIMITE_URGENTE` dias de atraso (mesmo
 * limiar já usado para meta/aprovação pendente acima), "atenção" antes
 * disso.
 */
export async function loadAlertaManutencaoPreventivaAtrasada(
  empresaId: string,
  nomeLoja: string,
  now: Date = new Date()
): Promise<AlertaItem[]> {
  const equipamentos = await prisma.equipamento.findMany({
    where: { empresaId, proximaManutencaoEm: { lt: now } },
    orderBy: { proximaManutencaoEm: "asc" },
  });

  return equipamentos.map((e): AlertaItem => {
    const proximaManutencaoEm = e.proximaManutencaoEm as Date;
    return {
      tipo: "manutencao_preventiva_atrasada",
      titulo: `Manutenção preventiva atrasada: ${e.nome} (${e.codigo})`,
      loja: nomeLoja,
      setor: e.setor,
      tempoAtrasoOuPrazo: describePrazoText(proximaManutencaoEm, now),
      nivel: diasEntre(proximaManutencaoEm, now) >= DIAS_LIMITE_URGENTE ? "urgente" : "atencao",
      actionHref: `/portal/manutencao/equipamentos/${e.id}`,
    };
  });
}

const ALERTA_NIVEL_ORDER: Record<AlertaNivel, number> = { urgente: 0, atencao: 1, informativo: 2 };

/** Ordena por severidade (urgente primeiro), preservando a ordem relativa dentro de cada nível. */
export function sortAlertas(alertas: AlertaItem[]): AlertaItem[] {
  return alertas
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const diff = ALERTA_NIVEL_ORDER[a.item.nivel] - ALERTA_NIVEL_ORDER[b.item.nivel];
      return diff !== 0 ? diff : a.index - b.index;
    })
    .map(({ item }) => item);
}

// ---------------------------------------------------------------------------
// "Equipe de hoje" (GET /api/inicio/equipe-hoje, Fase 2) — painel de
// Proprietário e Gerente (`perfilPodeVerPainelGerencial`, mesma restrição de
// /api/inicio/indicadores). Visão da LOJA INTEIRA, sem filtro de setor (fica
// para quando o Líder tiver sua própria versão desta tela).
//
// "Presentes" vem de `loadEquipePresenteHoje` (seção acima, TimeEntry de
// hoje). "Ausências"/"Atestados"/"Atrasos" vêm de `Occurrence` de HOJE —
// mesmo model que src/app/portal/inicio/page.tsx (`InicioClassico`) já usa
// para contar `type === "FALTA"` e `type === "ATRASO"`, mas ali é do mês
// inteiro; aqui é só do dia. `OccurrenceType` também tem ADVERTENCIA,
// SUSPENSAO, ELOGIO, ACIDENTE, RECLAMACAO, CONFLITO_INTERNO e FEEDBACK, que
// ficam de fora de propósito: são ocorrências disciplinares/de
// relacionamento (nenhuma delas significa que o colaborador está ausente
// hoje), e nenhum outro lugar do app os trata como "ausência" — ver
// src/lib/rh-insights.ts, que também os mantém sempre separados de
// FALTA/ATRASO/ATESTADO.
//
// "De folga" não tem função aqui (a rota devolve essa lista vazia direto):
// não existe no schema nenhuma escala/tabela de turno que diga quem está
// programado pra folgar num dia específico. `Employee.escala` é um campo de
// texto livre (ex. "6x1", "Seg a sex") sem estrutura pra calcular isso sem
// inventar uma regra de negócio nova.
// ---------------------------------------------------------------------------

export type EquipeHojeOcorrencia = { id: string; nome: string; tipo: string };
export type EquipeHojeAtestado = { id: string; nome: string };
export type EquipeHojeAtraso = { id: string; nome: string; minutosAtraso: number };

/**
 * Ocorrências de HOJE do tipo FALTA, ATESTADO e ATRASO desta loja, já
 * separadas nos três grupos do painel. `id` é o id da própria `Occurrence`
 * (não do colaborador — um mesmo colaborador pode, em tese, ter mais de uma
 * ocorrência do mesmo tipo no dia).
 */
export async function loadEquipeOcorrenciasHoje(
  empresaId: string,
  now: Date = new Date()
): Promise<{ ausencias: EquipeHojeOcorrencia[]; atestados: EquipeHojeAtestado[]; atrasos: EquipeHojeAtraso[] }> {
  const occurrences = await prisma.occurrence.findMany({
    where: {
      employee: { empresaId },
      date: { gte: startOfDay(now), lte: endOfDay(now) },
      type: { in: ["FALTA", "ATESTADO", "ATRASO"] },
    },
    include: { employee: { select: { name: true } } },
  });
  occurrences.sort((a, b) => a.employee.name.localeCompare(b.employee.name));

  return {
    ausencias: occurrences
      .filter((o) => o.type === "FALTA")
      .map((o): EquipeHojeOcorrencia => ({ id: o.id, nome: o.employee.name, tipo: o.type })),
    atestados: occurrences
      .filter((o) => o.type === "ATESTADO")
      .map((o): EquipeHojeAtestado => ({ id: o.id, nome: o.employee.name })),
    atrasos: occurrences
      .filter((o) => o.type === "ATRASO")
      .map((o): EquipeHojeAtraso => ({ id: o.id, nome: o.employee.name, minutosAtraso: o.minutosAtraso })),
  };
}

// ---------------------------------------------------------------------------
// "Resumo de manutenção" (GET /api/inicio/manutencao-resumo) — mesma
// restrição de acesso de /api/inicio/alertas (`perfilPodeVerAlertas`:
// Proprietário/Gerente/Líder).
//
// `chamadosAbertos`/`chamadosUrgentes`/`equipamentosParados` reaproveitam
// exatamente as mesmas definições dos KPIs de mesmo nome do dashboard da
// Central de Manutenção (`getManutencaoDashboardData`, em
// src/lib/manutencao-server.ts), só filtradas por uma única `empresaId` em
// vez do conjunto de lojas do contexto ativo — os números batem com o que
// /portal/manutencao já mostra.
//
// `proximaManutencaoProgramada` é o equipamento com o `proximaManutencaoEm`
// mais próximo ainda no futuro (mesmo campo usado por
// `proximasManutencoesList` no dashboard), sem o corte de 30 dias que
// aquela lista usa — aqui é só "qual a próxima", não "quantas nos próximos
// 30 dias", então não faz sentido escondê-la só por estar mais longe que
// isso. `null` quando nenhum equipamento tem essa data preenchida.
// ---------------------------------------------------------------------------

export type ManutencaoResumo = {
  chamadosAbertos: number;
  chamadosUrgentes: number;
  equipamentosParados: number;
  proximaManutencaoProgramada: { titulo: string; data: string } | null;
};

export async function loadManutencaoResumo(empresaId: string, now: Date = new Date()): Promise<ManutencaoResumo> {
  const [chamadosAbertos, chamadosUrgentes, equipamentosParados, proximoEquipamento] = await Promise.all([
    prisma.chamado.count({ where: { empresaId, status: { notIn: ["RESOLVIDO", "CANCELADO"] } } }),
    prisma.chamado.count({
      where: { empresaId, prioridade: "URGENTE", status: { notIn: ["RESOLVIDO", "CANCELADO"] } },
    }),
    prisma.equipamento.count({ where: { empresaId, status: "PARADO" } }),
    prisma.equipamento.findFirst({
      where: { empresaId, proximaManutencaoEm: { gte: now } },
      orderBy: { proximaManutencaoEm: "asc" },
      select: { nome: true, codigo: true, proximaManutencaoEm: true },
    }),
  ]);

  return {
    chamadosAbertos,
    chamadosUrgentes,
    equipamentosParados,
    proximaManutencaoProgramada: proximoEquipamento
      ? {
          titulo: `${proximoEquipamento.nome} (${proximoEquipamento.codigo})`,
          data: (proximoEquipamento.proximaManutencaoEm as Date).toISOString(),
        }
      : null,
  };
}
