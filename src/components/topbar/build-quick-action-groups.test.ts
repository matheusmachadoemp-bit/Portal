import { test } from "node:test";
import assert from "node:assert/strict";
import { ATALHO_SETORES } from "@/lib/atalhos-setores";
import { buildQuickActionGroups, packageKeysForViewer } from "./build-quick-action-groups";
import { QUICK_ACTION_PACKAGES, RH_MANAGER_ROLES } from "./quick-actions";

const FINANCEIRO_RH_LABELS = [
  "Contas a Pagar",
  "Conciliação bancária",
  "Ponto eletrônico",
  "Colaboradores",
  "Financeiro do RH",
  "Histórico de Contagem",
];
const PRODUCAO_LABELS = ["Entregas do dia", "Produção do dia", "Registrar desperdício"];

/** Permissão simulada: só os módulos da lista passam. */
function allow(...modules: string[]) {
  return async (moduleKey: string) => modules.includes(moduleKey);
}

const labels = (groups: Awaited<ReturnType<typeof buildQuickActionGroups>>, key: string) =>
  groups.find((g) => g.key === key)?.actions.map((a) => a.label);

test("catálogo: todo pacote oficial tem atalhos, rótulos curtos e ícones preenchidos", () => {
  for (const setor of ATALHO_SETORES) {
    const defs = QUICK_ACTION_PACKAGES[setor.key];
    assert.ok(defs.length > 0, setor.key);
    const keys = new Set<string>();
    for (const def of defs) {
      assert.ok(def.label.length > 0 && def.label.length <= 22, `rótulo longo demais: ${def.label}`);
      assert.ok(def.icon.length > 0 && def.href.startsWith("/portal/"), def.key);
      assert.ok(!keys.has(def.key), `chave repetida: ${def.key}`);
      keys.add(def.key);
    }
  }
});

test("pacote financeiro-rh: 6 atalhos na ordem pedida pelo Matheus", () => {
  const defs = QUICK_ACTION_PACKAGES["financeiro-rh"];
  assert.deepEqual(
    defs.map((d) => d.label),
    FINANCEIRO_RH_LABELS
  );
  assert.deepEqual(
    defs.map((d) => d.href),
    [
      "/portal/financeiro/contas-a-pagar",
      "/portal/financeiro/conciliacao-bancaria",
      "/portal/rh/ponto-eletronico",
      "/portal/rh/colaboradores",
      "/portal/rh/financeiro",
      "/portal/estoque/historico-contagens",
    ]
  );
});

test("sem pacote marcado: só Produção, como antes (mesma regra de permissão)", async () => {
  for (const vazio of [[], undefined, null, "producao", {}]) {
    assert.deepEqual(packageKeysForViewer(vazio), ["producao"]);
  }
  const groups = await buildQuickActionGroups({ role: "COLABORADOR", atalhosSetores: [] }, allow("producao"));
  assert.deepEqual(groups.map((g) => g.key), ["producao"]);
  assert.deepEqual(labels(groups, "producao"), PRODUCAO_LABELS);

  // Sem o módulo "producao" o grupo some — e nada mais aparece no lugar.
  assert.deepEqual(await buildQuickActionGroups({ role: "ADMINISTRADOR", atalhosSetores: [] }, allow("financeiro", "rh")), []);
});

test("com pacotes marcados: SÓ esses pacotes, na ordem oficial", async () => {
  const todos = allow("producao", "financeiro", "rh", "estoque");

  const soFinanceiro = await buildQuickActionGroups({ role: "ADMINISTRADOR", atalhosSetores: ["financeiro-rh"] }, todos);
  assert.deepEqual(soFinanceiro.map((g) => g.key), ["financeiro-rh"]);
  assert.equal(soFinanceiro[0].label, "Financeiro / RH");
  assert.deepEqual(labels(soFinanceiro, "financeiro-rh"), FINANCEIRO_RH_LABELS);

  // Ordem recebida invertida e com lixo: sai na ordem oficial, sem o lixo.
  const ambos = await buildQuickActionGroups(
    { role: "ADMINISTRADOR", atalhosSetores: ["financeiro-rh", "inexistente", "producao", "producao"] },
    todos
  );
  assert.deepEqual(ambos.map((g) => g.key), ["producao", "financeiro-rh"]);
  assert.deepEqual(labels(ambos, "producao"), PRODUCAO_LABELS);

  // Só lixo = lista inválida = comportamento padrão (Produção).
  const lixo = await buildQuickActionGroups({ role: "ADMINISTRADOR", atalhosSetores: ["xyz"] }, todos);
  assert.deepEqual(lixo.map((g) => g.key), ["producao"]);
});

test("financeiro-rh: cada atalho só aparece com a permissão do módulo da tela de destino", async () => {
  const viewer = { role: "ADMINISTRADOR", atalhosSetores: ["financeiro-rh"] };

  // Sem financeiro: somem os 2 do Financeiro; ficam RH (3) e Estoque (1), mantendo a ordem.
  const semFinanceiro = await buildQuickActionGroups(viewer, allow("rh", "estoque"));
  assert.deepEqual(labels(semFinanceiro, "financeiro-rh"), [
    "Ponto eletrônico",
    "Colaboradores",
    "Financeiro do RH",
    "Histórico de Contagem",
  ]);

  // Sem rh: somem os 3 de RH.
  const semRh = await buildQuickActionGroups(viewer, allow("financeiro", "estoque"));
  assert.deepEqual(labels(semRh, "financeiro-rh"), ["Contas a Pagar", "Conciliação bancária", "Histórico de Contagem"]);

  // Sem estoque: some o Histórico de Contagem.
  const semEstoque = await buildQuickActionGroups(viewer, allow("financeiro", "rh"));
  assert.equal(labels(semEstoque, "financeiro-rh")?.includes("Histórico de Contagem"), false);

  // Sem nenhum dos três módulos: o grupo inteiro some (nada de cabeçalho vazio).
  assert.deepEqual(await buildQuickActionGroups(viewer, allow("producao")), []);
});

test("atalhos de RH exigem cargo de gestão além da permissão do módulo", async () => {
  const todos = allow("financeiro", "rh", "estoque");
  for (const role of RH_MANAGER_ROLES) {
    const g = await buildQuickActionGroups({ role, atalhosSetores: ["financeiro-rh"] }, todos);
    assert.deepEqual(labels(g, "financeiro-rh"), FINANCEIRO_RH_LABELS, role);
  }
  // COLABORADOR com TODAS as permissões de módulo: não vê os 3 de RH (a tela negaria por cargo).
  const colaborador = await buildQuickActionGroups({ role: "COLABORADOR", atalhosSetores: ["financeiro-rh"] }, todos);
  assert.deepEqual(labels(colaborador, "financeiro-rh"), [
    "Contas a Pagar",
    "Conciliação bancária",
    "Histórico de Contagem",
  ]);
});

test("o que sai do resolvedor são só dados simples (sem regra de visibilidade)", async () => {
  const groups = await buildQuickActionGroups(
    { role: "ADMINISTRADOR", atalhosSetores: ["financeiro-rh"] },
    allow("financeiro", "rh", "estoque")
  );
  for (const action of groups.flatMap((g) => g.actions)) {
    assert.deepEqual(Object.keys(action).sort(), ["href", "icon", "key", "label"]);
  }
});

test("cada módulo é consultado uma única vez por montagem", async () => {
  const calls: string[] = [];
  await buildQuickActionGroups({ role: "ADMINISTRADOR", atalhosSetores: ["producao", "financeiro-rh"] }, async (m) => {
    calls.push(m);
    return true;
  });
  assert.equal(new Set(calls).size, calls.length);
  assert.deepEqual([...calls].sort(), ["estoque", "financeiro", "producao", "rh"]);
});
