/**
 * Botões de atalho rápido da barra superior (Topbar) — pedido do Matheus: cada setor da
 * operação (Produção, Salão, etc.) ganha seu próprio conjunto de ícones no topo do portal,
 * pra chegar com um clique só nas telas que aquele setor usa o dia inteiro. Hoje só existe o
 * conjunto de Produção; os mesmos ícones já aparecem no card "Produção" da Tela de Início
 * (ver `src/app/portal/inicio/producao-rotina-panel.tsx`), reaproveitados aqui de propósito
 * pra manter a leitura visual consistente entre os dois lugares.
 *
 * Pra adicionar um setor novo no futuro, basta acrescentar mais uma entrada em
 * `QUICK_ACTION_SETS` com a `moduleKey` certa (ver `hasModulePermission`, `@/lib/authz`) e a
 * lista de `actions` dele — quem resolve a visibilidade (`src/components/page-container.tsx`)
 * e quem renderiza (`src/components/topbar/quick-actions-menu.tsx`) já funcionam sem mudança,
 * só concatenando os conjuntos liberados pro usuário logado.
 */
export type QuickAction = {
  /** Chave curta e estável (só para `key` do React/debug — nunca exibida). */
  key: string;
  /** Texto curto exibido como tooltip/rótulo (ver `quick-actions-menu.tsx`) — precisa deixar
   *  claro pra quem não é técnico o que o botão faz, já que o ícone sozinho nem sempre é óbvio. */
  label: string;
  href: string;
  /** Nome de um ícone de `lucide-react` (ver `@/components/dynamic-icon`) — string, e não o
   *  componente em si, de propósito: este objeto atravessa a fronteira Server -> Client
   *  (`PageContainer`, Server Component, calcula a lista e a passa via prop pro `Topbar`,
   *  Client Component) e React Server Components não conseguem serializar uma referência de
   *  componente/função nessa travessia ("Only plain objects can be passed to Client
   *  Components from Server Components" — erro visto ao vivo nesta tarefa, ao tentar guardar o
   *  componente do ícone direto aqui). `DynamicIcon` resolve a string pro componente de verdade
   *  já dentro do client. */
  icon: string;
};

type QuickActionSet = {
  /** Módulo (`hasModulePermission`) que decide se este conjunto aparece pra este usuário —
   *  resolvido no servidor, dentro de `PageContainer`, nunca no client. */
  moduleKey: string;
  actions: QuickAction[];
};

export const QUICK_ACTION_SETS: QuickActionSet[] = [
  {
    moduleKey: "producao",
    actions: [
      {
        key: "recebimento",
        label: "Entregas do dia",
        href: "/portal/estoque/recebimento",
        icon: "PackageCheck",
      },
      {
        key: "producao-hoje",
        label: "Produção do dia",
        href: "/portal/producao/hoje",
        icon: "ChefHat",
      },
      {
        key: "desperdicio",
        // "?nova=1" abre direto o formulário "Registrar perda" (ver perdas-client.tsx) — não só
        // a lista de perdas já registradas.
        label: "Registrar desperdício",
        href: "/portal/estoque/perdas?nova=1",
        icon: "TriangleAlert",
      },
    ],
  },
];
