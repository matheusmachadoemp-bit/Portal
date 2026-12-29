import type { AtalhoSetorKey } from "@/lib/atalhos-setores";

/**
 * Catálogo dos "pacotes de atalhos rápidos" — pedido do Matheus: cada pessoa do portal vê, na
 * barra superior e na tela de Início, os atalhos das áreas que ela mais usa (ex.: a pessoa do
 * Financeiro/RH chega com um clique em Contas a Pagar, Conciliação, Ponto eletrônico etc.).
 *
 * Quem escolhe QUAIS pacotes cada pessoa recebe é a tela Usuários (campo `User.atalhosSetores`,
 * lista oficial de pacotes em `ATALHO_SETORES`, `@/lib/atalhos-setores`). Este arquivo só diz O
 * QUE tem dentro de cada pacote. Quem junta as duas coisas (e filtra por permissão) é
 * `resolve-quick-actions.ts`, no servidor; quem desenha são `quick-actions-menu.tsx` (barra
 * superior) e `src/app/portal/inicio/atalhos-rapidos-inicio.tsx` (blocos da tela de Início).
 *
 * IMPORTANTE — atalho é SÓ NAVEGAÇÃO. A regra de visibilidade de cada atalho (`moduleKey` +
 * `roles`) espelha a proteção REAL da tela de destino, só para nunca levar alguém a um "acesso
 * negado"; quem de fato protege a tela continua sendo a própria página/rota. Ao criar um atalho
 * novo, leia a `page.tsx` do destino e copie a mesma guarda.
 *
 * Pra adicionar um pacote novo: acrescente a chave em `ATALHO_SETORES` (`@/lib/atalhos-setores`,
 * arquivo do Mylon/Otavio/Nina) e uma entrada em `QUICK_ACTION_PACKAGES` abaixo — o TypeScript
 * reclama se faltar (o `Record` exige todas as chaves).
 */

/** Atalho como chega ao navegador (já filtrado por permissão no servidor). */
export type QuickAction = {
  /** Chave curta e estável (só para `key` do React/debug — nunca exibida). */
  key: string;
  /** Texto curto exibido como tooltip/rótulo (até ~22 caracteres, ver `quick-actions-menu.tsx`) —
   *  precisa deixar claro pra quem não é técnico o que o botão faz, já que o ícone sozinho nem
   *  sempre é óbvio. */
  label: string;
  href: string;
  /** Nome de um ícone de `lucide-react` (ver `@/components/dynamic-icon`) — string, e não o
   *  componente em si, de propósito: este objeto atravessa a fronteira Server -> Client
   *  (`PageContainer`, Server Component, calcula a lista e a passa via prop pro `Topbar`,
   *  Client Component) e React Server Components não conseguem serializar uma referência de
   *  componente/função nessa travessia ("Only plain objects can be passed to Client
   *  Components from Server Components" — erro visto ao vivo ao tentar guardar o componente do
   *  ícone direto aqui). `DynamicIcon` resolve a string pro componente de verdade já dentro do
   *  client. ATENÇÃO: se o nome não existir em `lucide-react`, o `DynamicIcon` cai em silêncio
   *  num círculo — confira o nome em `node_modules/lucide-react` ao criar um atalho. */
  icon: string;
};

/** Um pacote já resolvido para a pessoa logada: só os atalhos que ela de fato consegue abrir. */
export type QuickActionGroup = {
  /** Chave do pacote (`ATALHO_SETORES[].key`, ex.: "financeiro-rh"). */
  key: string;
  /** Nome do pacote para o cabeçalho do grupo (ex.: "Financeiro / RH"). */
  label: string;
  actions: QuickAction[];
};

/** Atalho do catálogo: o que vai pro navegador + a regra de visibilidade (que fica só no servidor). */
export type QuickActionDefinition = QuickAction & {
  /** Módulo (`hasModulePermission(..., "canView")`) exigido pela tela de destino. */
  moduleKey: string;
  /** Quando informado, o cargo da pessoa também precisa estar nesta lista (a tela de destino
   *  nega o acesso por cargo, independente da permissão do módulo). */
  roles?: readonly string[];
};

/**
 * Cargos que as telas de RH de gestão aceitam. Espelha a constante `MANAGER_ROLES` declarada
 * localmente em `src/app/portal/rh/ponto-eletronico/page.tsx`, `.../rh/colaboradores/page.tsx` e
 * `.../rh/financeiro/page.tsx` (e nas rotas `/api/rh/*` irmãs) — não existe export compartilhado
 * em `src/lib`, e o Caio não edita `src/lib`. Se uma dessas páginas mudar a lista, replique aqui.
 */
export const RH_MANAGER_ROLES = ["ADMINISTRADOR", "GESTOR", "GERENTE", "SUPERVISOR"] as const;

export const QUICK_ACTION_PACKAGES: Record<AtalhoSetorKey, QuickActionDefinition[]> = {
  // Pacote original — mesmos 3 atalhos e mesma regra de antes (permissão do módulo "producao").
  producao: [
    {
      key: "recebimento",
      label: "Entregas do dia",
      href: "/portal/estoque/recebimento",
      icon: "PackageCheck",
      moduleKey: "producao",
    },
    {
      key: "producao-hoje",
      label: "Produção do dia",
      href: "/portal/producao/hoje",
      icon: "ChefHat",
      moduleKey: "producao",
    },
    {
      key: "desperdicio",
      // "?nova=1" abre direto o formulário "Registrar perda" (ver perdas-client.tsx) — não só
      // a lista de perdas já registradas.
      label: "Registrar desperdício",
      href: "/portal/estoque/perdas?nova=1",
      icon: "TriangleAlert",
      moduleKey: "producao",
    },
  ],

  // Pacote da pessoa do Financeiro/RH (pedido do Matheus, nesta ordem). Cada guarda abaixo foi
  // conferida na `page.tsx` do destino.
  "financeiro-rh": [
    {
      key: "contas-a-pagar",
      label: "Contas a Pagar",
      href: "/portal/financeiro/contas-a-pagar",
      icon: "ReceiptText",
      moduleKey: "financeiro",
    },
    {
      key: "conciliacao-bancaria",
      label: "Conciliação bancária",
      href: "/portal/financeiro/conciliacao-bancaria",
      icon: "Landmark",
      moduleKey: "financeiro",
    },
    {
      key: "ponto-eletronico",
      label: "Ponto eletrônico",
      href: "/portal/rh/ponto-eletronico",
      icon: "Clock",
      moduleKey: "rh",
      roles: RH_MANAGER_ROLES,
    },
    {
      key: "colaboradores",
      label: "Colaboradores",
      href: "/portal/rh/colaboradores",
      icon: "IdCard",
      moduleKey: "rh",
      roles: RH_MANAGER_ROLES,
    },
    {
      // Financeiro DO RH (vales, adiantamentos e descontos de cada colaborador) — não é o módulo
      // Financeiro. O nome diferencia de "Contas a Pagar".
      key: "financeiro-rh",
      label: "Financeiro do RH",
      href: "/portal/rh/financeiro",
      icon: "HandCoins",
      moduleKey: "rh",
      roles: RH_MANAGER_ROLES,
    },
    {
      key: "historico-contagem",
      label: "Histórico de Contagem",
      href: "/portal/estoque/historico-contagens",
      icon: "History",
      moduleKey: "estoque",
    },
  ],
};
