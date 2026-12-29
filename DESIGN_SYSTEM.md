# Design System — Portal Nord

Referência oficial de cores, tipografia, espaçamentos, ícones e
componentes usados no Portal Nord. Qualquer tela nova ou ajustada deve
seguir este padrão para manter a identidade visual consistente.

Tema: **dark only** (não há modo claro). Fonte: **Inter** (via
`next/font/google`, variável `--font-inter`), com **Geist Mono** para
texto monoespaçado.

## Paleta de cores

Definida em `src/app/globals.css` como CSS custom properties e
exposta ao Tailwind v4 via `@theme inline` (classes `bg-nord-*`,
`text-nord-*`, `border-nord-*`).

| Token | Hex | Uso |
|---|---|---|
| `--nord-black` | `#05070a` | Fundo geral da aplicação (`body`) |
| `--nord-panel` | `#0e1117` | Fundo de painéis/inputs, um tom acima do preto |
| `--nord-card` | `#151a23` | Fundo dos cards (`.nord-card`) |
| `--nord-border` | `#232a37` | Bordas padrão de cards, inputs, divisórias |
| `--nord-blue` | `#1464f4` | Cor de marca / ação primária (botões, ativo no menu) |
| `--nord-blue-light` | `#3b82f6` | Hover de azul, links, textos de destaque |
| `--nord-gray` | `#9aa4b2` | Texto secundário, labels, ícones inativos |
| `--nord-white` | `#f7f9fc` | Texto principal sobre fundo escuro |
| `--nord-success` | `#22c55e` | Positivo (crescimento, status ok, badges verdes) |
| `--nord-warning` | `#f59e0b` | Atenção (badges amarelos) |
| `--nord-danger` | `#ef4444` | Erro/negativo (badges vermelhos, quedas) |

Cada **categoria** do menu lateral também tem sua própria cor
(`Category.color` no banco), usada para colorir o ícone da categoria e
o dot de identificação — essa cor é dinâmica por categoria, não faz
parte da paleta fixa acima.

## Tipografia

- Fonte principal: **Inter** (`font-sans`), aplicada no `body`.
- Fonte mono: **Geist Mono**, para números/código quando necessário.
- Hierarquia comum:
  - Título de página: `text-lg font-semibold text-white` (via `Topbar`)
  - Título de seção/card: `text-sm font-medium text-white` ou `font-semibold text-base`
  - Valor de KPI: `text-2xl font-semibold text-white tracking-tight`
  - Texto secundário/legendas: `text-xs text-nord-gray`
  - Texto de tabela: `text-sm`, cabeçalho `text-xs text-nord-gray`

## Ícones

Biblioteca: **lucide-react**, renderizados via o componente
`DynamicIcon` (`src/components/dynamic-icon.tsx`), que recebe o nome
do ícone como string (ex.: `"DollarSign"`, `"ShoppingCart"`) — isso
permite guardar o nome do ícone no banco (categorias, subcategorias,
KPIs) e resolvê-lo dinamicamente em runtime. Se o nome não existir,
cai no ícone `Circle` como fallback.

```tsx
<DynamicIcon name="DollarSign" size={20} style={{ color: "#1464F4" }} />
```

## Fundo, cards e bordas

Classe utilitária base (`globals.css`):

```css
.nord-card {
  background: var(--nord-card);
  border: 1px solid var(--nord-border);
  border-radius: 14px;
}
```

Todo bloco de conteúdo (seções, tabelas, cards de KPI, modais) parte
de `.nord-card`. Padding interno padrão: `p-4` (cards/seções) ou `p-3`
a `p-6` dependendo do contexto.

Scrollbars customizadas (`.nord-scrollbar` + regras `::-webkit-scrollbar`)
usam `--nord-panel` de trilho e `--nord-border` de thumb, com hover em
`--nord-blue`.

## Botões

```css
.btn-primary   /* fundo --nord-blue, texto branco, hover --nord-blue-light */
.btn-outline   /* borda --nord-border, texto --nord-gray, hover borda/texto azul-branco */
```

Botões de ação primária no dia a dia também aparecem "soltos" com essas
classes Tailwind equivalentes:

```tsx
className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs
  bg-nord-blue hover:bg-nord-blue-light text-white font-medium"
```

**Botão de destaque na barra superior — "Atalhos rápidos"**
(`src/components/topbar/quick-actions-menu.tsx`): azul preenchido
(`bg-nord-blue hover:bg-nord-blue-light`, ícone/texto brancos), mais forte
que o "Bugs e Melhorias" do centro da barra (que é azul só no texto).
Alvo de toque de 44px de altura (`h-11`) abaixo de `xl`, com o texto
"Atalhos rápidos" ao lado do ícone só de `md` a `lg` (tablet em pé);
celular e `lg`..`xl` mostram só o ícone (44x44). De `xl` pra cima, cada
atalho vira um ícone azul de 40x40px com tooltip — mas **nunca mais de 3
botões no total**: com mais de 3 atalhos, ficam 2 ícones + um botão
"Mais" (reticências, 40x40px, mesmo azul, `aria-label="Mais atalhos"`)
que abre o MESMO painel completo, ancorado nele. O anel de foco
(`focus-visible`) dos botões azuis é um contorno branco de 2px com
`outline-offset-2`.

### Atalhos rápidos por pessoa (pacotes) — barra superior e Início

Cada pessoa recebe "pacotes" de atalhos escolhidos na tela **Usuários**
(`User.atalhosSetores`, lista oficial em `ATALHO_SETORES`,
`src/lib/atalhos-setores.ts`). O conteúdo de cada pacote fica em
`src/components/topbar/quick-actions.ts` (`QUICK_ACTION_PACKAGES`); o
resolvedor único `resolveQuickActionGroups`
(`src/components/topbar/resolve-quick-actions.ts`, roda no servidor) junta
as duas coisas e devolve os atalhos **agrupados por pacote**, já filtrados
por permissão do módulo e, quando a tela de destino exige, por cargo —
nenhum atalho que levaria a um "acesso negado" chega ao navegador. Lista
vazia = comportamento de sempre (só o pacote "Produção"). Atalho é **só
navegação**: nunca autoriza nada.

**Painel da barra superior** (`quick-actions-menu.tsx`): largura 256px,
`.nord-card` ancorado no botão que o abriu, rolagem interna
(`overflow-y-auto`) se a tela for baixa. Cabeçalho "ATALHOS RÁPIDOS"
(`text-[11px] uppercase text-nord-gray`); com **2 ou mais pacotes**, cada
pacote ganha um subcabeçalho (`text-[11px] font-semibold uppercase
text-nord-blue-light`) separado por uma linha `border-nord-border`. Cada
atalho: ícone 16px azul + rótulo (`text-sm text-white`, `truncate` com
`title`), altura mínima 44px abaixo de `xl` e 40px de `xl` pra cima.
Fecha com `Esc`, clique fora ou clique num atalho.

**Bloco "Atalhos rápidos" da tela de Início**
(`src/app/portal/inicio/atalhos-rapidos-inicio.tsx`): primeiro bloco da
tela, logo abaixo do título, **igual nos dois tipos de Início** (gerencial
e clássico). Só aparece quando a pessoa tem ao menos um pacote marcado e
sobrou ao menos um atalho visível — com lista vazia a tela fica como
sempre foi (sem espaço vazio). É um `Section` ("Atalhos rápidos") com uma
grade de botões grandes, o cartão inteiro é o link:

- Grade: `grid-cols-2` (celular) → `md:grid-cols-3` → `xl:grid-cols-6`,
  `gap-3`. Com 2+ pacotes, cada um ganha um subtítulo
  (`text-xs font-semibold uppercase text-nord-gray`) e a própria grade.
- Botão: `rounded-xl border border-nord-border bg-nord-panel`, altura
  mínima 96px (`min-h-24`), ícone grande (caixa `h-11 w-11 rounded-xl
  bg-nord-blue/15`, ícone 24px `text-nord-blue-light`) + nome
  (`text-sm font-medium text-white`, até 2 linhas) centralizados.
- Estados: hover = borda `nord-blue` + fundo `nord-blue/10` + caixa do
  ícone preenchida de azul; active = fundo `nord-blue/20` e leve
  encolhida (`motion-safe:active:scale-[0.98]`); foco por teclado =
  contorno `nord-blue-light` de 2px com `outline-offset-2`.
- Não sobrepõe nada que já existia no Início (tiles do clássico, "Ação
  rápida" do gerencial, card de Produção seguem como estavam).

Ao criar um pacote/atalho novo: confira o nome do ícone em
`node_modules/lucide-react` (o `DynamicIcon` cai num círculo em silêncio
se o nome não existir), mantenha o rótulo com até ~22 caracteres e copie
a mesma guarda (módulo e cargo) da `page.tsx` da tela de destino.

**Seção "Atalhos rápidos" no formulário de Usuários**
(`usuarios-client.tsx`): um `fieldset` com uma caixinha por pacote
(`accent-nord-blue`, borda `nord-blue` quando marcado, nome do pacote em
`text-xs text-white` e a lista dos atalhos em `text-[11px]
text-nord-gray`), com o texto de ajuda: "Marque as áreas que esta pessoa
mais usa. Isso só escolhe quais atalhos aparecem na barra superior e na
tela de Início — não libera nem bloqueia o acesso a nenhuma tela."

## Inputs / formulários

```css
.input {
  background: var(--nord-panel);
  border: 1px solid var(--nord-border);
  border-radius: 8px;
  padding: 8px 12px;
  color: white;
  font-size: 13px;
}
.input:focus { border-color: var(--nord-blue); }
```

## Componentes compartilhados (`src/components/ui/stat-card.tsx`)

### `StatCard` — card de KPI (o card padrão de indicador numérico)

- `.nord-card` + borda superior colorida de 2px (`border-t-2`, cor via
  prop `color`, padrão `#1464F4`).
- Ícone à **esquerda** do label: badge `40x40px` (`w-10 h-10 rounded-xl`),
  fundo = cor do card a 13% de opacidade (`${color}22`), ícone 20px na
  cor cheia.
- Label ao lado do ícone: `text-sm text-white` (customizável via
  `labelClassName`).
- Valor: `text-2xl font-semibold tracking-tight text-white`.
- Delta (variação %) opcional: pill `bg-nord-success/15 text-nord-success`
  (positivo) ou `bg-nord-danger/15 text-nord-danger` (negativo), com
  ícone `TrendingUp`/`TrendingDown` 12px + texto "vs. período anterior".
- `hint` opcional substitui o delta quando não há variação a mostrar.
- `action` opcional: elemento pequeno e clicável (ex.: botão de ícone)
  renderizado ao lado do valor — usado para ações rápidas por card, como
  revelar/ocultar um dado sensível (ex.: botão de olho no card "Salário
  Fixo" da ficha do colaborador). Evite combinar com `href` no mesmo card
  sem necessidade (o clique na `action` já tem `stopPropagation` para não
  disparar a navegação do card-link, mas o ideal é usar um ou outro).

```tsx
<StatCard label="Faturamento do mês" value="R$ 42.000" icon="DollarSign"
  delta={12.4} color="#1464F4" />
```

### `SortableStatCards` (`src/components/ui/sortable-stat-cards.tsx`)

Grade de `StatCard`s com **drag-and-drop** para reordenar (dnd-kit),
persistindo a ordem escolhida pelo usuário em `localStorage` (chave
única por página via prop `storageKey`). É o padrão usado em **todas**
as telas com múltiplos KPIs — não usar `StatCard` solto em grid manual
quando há 2+ cards.

```tsx
<SortableStatCards
  storageKey="inicio-kpi-order"
  className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4"
  cards={[{ key: "faturamento-mes", label: "Faturamento do mês", value: "R$ 42.000", icon: "DollarSign" }]}
/>
```

### `Section` — bloco de conteúdo com título

`.nord-card p-4`, título `text-white font-medium text-sm` + slot de
ação opcional (ex.: link "Ver todas") alinhado à direita. Prop opcional
`titleClassName` soma classes extras ao título (ex.: `"capitalize"`
quando o título embute um nome de mês em minúsculo vindo de
`periodoLabel()`, como no card "Metas de [próximo mês]" da Reunião
Gerente) sem alterar o padrão dos demais usos.

### `Badge` — etiqueta de status

Pílula (`rounded-full`, `text-[11px] font-medium`, `px-2 py-0.5`) com
5 tons:

| tone | classes |
|---|---|
| `default` | `bg-white/10 text-nord-gray` |
| `success` | `bg-nord-success/15 text-nord-success` |
| `warning` | `bg-nord-warning/15 text-nord-warning` |
| `danger` | `bg-nord-danger/15 text-nord-danger` |
| `info` | `bg-nord-blue/15 text-nord-blue-light` |

### `ProgressBar`

Barra `h-2 rounded-full bg-nord-border`, preenchimento na cor passada
(padrão `--nord-blue`), largura = `percent` (0–100, clamped).

## Modal (`src/components/ui/modal.tsx`)

- Overlay: `bg-black/70 backdrop-blur-sm`.
- Painel: `.nord-card`, `shadow-2xl`, `max-h-[90vh] overflow-y-auto`.
- Cabeçalho fixo (`sticky top-0`) com título `text-white font-semibold
  text-base` e botão de fechar (ícone `X`) à direita.
- Fecha com `Esc` ou clique no overlay.
- `FormError`: banner de erro em formulário — `bg-red-950/40
  border border-red-900`, ícone `AlertTriangle`, texto `text-red-300`.

## Menu lateral (`src/components/sidebar/sidebar.tsx`)

- Categoria **ativa**: fundo sólido `bg-nord-blue`, borda `border-nord-blue`,
  texto e ícone brancos.
- Categoria **inativa**: sem fundo, texto `text-nord-gray` (hover:
  `text-white` + `bg-white/5`), ícone na cor própria da categoria
  (`cat.color`).
- Subcategorias seguem o mesmo padrão, com o ícone também herdando a
  cor da categoria-pai quando ativa é branca, senão a cor da categoria.
- Reordenação de categorias/subcategorias via drag handle (dnd-kit),
  visível só para admins.
- Categoria/subcategoria desativada (`active: false`): opacidade
  reduzida (`opacity-45`).
- **Subcategoria desativada só aparece pra admin/gestor** (esmaecida,
  igual acima, pra saber que existe e poder reativar/excluir pelo menu
  "⋮") — pra qualquer outro cargo ela é removida da lista (não aparece
  nem esmaecida), porque a rota dela normalmente já não existe mais no
  mapa de páginas e um usuário sem acesso ao toggle "Ativar/Desativar"
  não teria como fazer nada além de cair num 404 clicando nela.

## Página / Topbar (`src/components/page-container.tsx`)

Toda página autenticada usa `PageContainer`, que renderiza a `Topbar`
(título, subtítulo opcional, atalhos rápidos, sino, busca, relógio e menu
do usuário) e o conteúdo dentro de
`main.flex-1.p-6.space-y-6.max-w-[1600px].mx-auto` — ou seja,
**conteúdo centralizado, largura máxima 1600px, espaçamento vertical
de 24px (`space-y-6`) entre blocos**.

**O nome da loja ativa nunca aparece na `Topbar`** (nem no título, nem no
subtítulo): ele fica só no seletor de loja do menu lateral (canto superior
esquerdo, `store-switcher.tsx`). Não passe `ctx.empresa.name` nem "Grupo
Nord" como `title`/`subtitle` do `PageContainer`.

## Regra de subcategorias (organização, não visual)

Toda "subcategoria" nova de um módulo deve ser cadastrada **apenas no
menu lateral** (`Category`/`Subcategory` no `prisma/schema.prisma` +
seed em `prisma/seed.ts`, renderizado por `sidebar.tsx`) — nunca
duplicada como aba no menu superior interno do módulo (ex.:
`finance-tabs.tsx`). Ver `CLAUDE.md` para o histórico dessa regra.

**Atenção operacional:** alterações em `prisma/seed.ts` e em
`prisma/migrations/` só entram em vigor no código — não são aplicadas
sozinhas ao banco de produção. Confirme que a migration foi de fato
aplicada (hoje via `scripts/migrate-deploy.sh` no build) antes de
remover qualquer atalho de navegação que dependa dela.
