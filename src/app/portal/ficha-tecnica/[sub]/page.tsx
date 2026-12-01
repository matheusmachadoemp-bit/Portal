import { prisma } from "@/lib/prisma";
import { PageContainer } from "@/components/page-container";
import { StatCard } from "@/components/ui/stat-card";
import { redirect } from "next/navigation";
import { ProdutosClient } from "./produtos-client";
import { InsumosClient } from "./insumos-client";
import { QualidadePanel } from "./qualidade-panel";
import { empresaIdsForContext, getActiveEmpresaContext } from "@/lib/empresa";
import {
  productTotalCost,
  receitaCostPerUnit,
  cmvPercent,
  FICHA_TECNICA_SUB_MAP,
  defaultFichaTecnicaSub,
  PRODUCT_INGREDIENT_INCLUDE,
} from "@/lib/ficha";
import { formatPercent } from "@/lib/calc";
import { auth } from "@/auth";
import { hasModulePermission } from "@/lib/authz";
import { GenericModulePage } from "@/components/generic-module/generic-module-page";
import { sortByName } from "@/lib/text";

const SUB_MAP = FICHA_TECNICA_SUB_MAP;

// Checagem de cargo (MANAGER_ROLES) — ver comentário completo em
// src/app/api/ficha-tecnica/produtos/route.ts (achado ALTO do Jonas, auditoria de 2026-10-01).
// Aplicada a TODAS as abas desta página, incluindo "insumos" (tratada à parte logo abaixo, mas
// sujeita ao mesmo gate antes de chegar lá). Até esta tarefa, "insumos" ficava DELIBERADAMENTE
// fora deste bloqueio: o achado original só cobria as abas de categoria de produto, por escopo.
// O Teulis, revisando aquele PR, confirmou que "insumos" expõe o mesmo custo/fornecedor de um
// jeito ainda mais direto (coluna própria `precoAtual`/`fornecedorNome` em cada linha da tabela,
// não um cálculo derivado) e recomendou fechar isso como tarefa separada — esta é essa tarefa.
// O GET que alimenta o refresh client-side desta aba (`src/app/api/ficha-tecnica/insumos/route.ts`)
// recebeu o mesmo gate, pelo mesmo motivo.
const MANAGER_ROLES = ["ADMINISTRADOR", "GESTOR", "GERENTE", "SUPERVISOR"];

export default async function FichaTecnicaSubPage({ params }: { params: Promise<{ sub: string }> }) {
  const session = await auth();
  if (!session?.user || !(await hasModulePermission(session.user.id, "ficha-tecnica", "canView"))) {
    redirect("/portal/inicio");
  }

  const { sub } = await params;
  if (!MANAGER_ROLES.includes(session.user.role)) {
    redirect("/portal/inicio");
  }

  const ctx = await getActiveEmpresaContext();
  const empresaIds = ctx ? empresaIdsForContext(ctx) : [];
  const canManageFichaTecnica = await hasModulePermission(session.user.id, "ficha-tecnica", "canCreate");
  const canCreate = ctx?.mode === "single" && canManageFichaTecnica;

  if (sub === "insumos") {
    // (O card "CMV médio do cardápio" saiu desta aba a pedido do Matheus: o CMV por categoria de
    // produto continua nas abas de produto.)
    const [ingredients, categories, suppliers] = await Promise.all([
      prisma.ingredient.findMany({
        where: { empresaId: { in: empresaIds } },
        orderBy: { name: "asc" },
        include: {
          priceHistory: { orderBy: { createdAt: "desc" }, take: 10 },
          category: { select: { id: true, name: true, color: true, icon: true } },
          fornecedorPrincipal: { select: { id: true, nomeFantasia: true, razaoSocial: true } },
        },
      }),
      prisma.stockCategory.findMany({ where: { empresaId: { in: empresaIds }, active: true }, orderBy: { order: "asc" } }),
      prisma.supplier.findMany({ where: { empresaId: { in: empresaIds }, active: true }, orderBy: { razaoSocial: "asc" } }),
    ]);
    // Ordenação alfabética de verdade (ignorando maiúscula/minúscula) — o orderBy: { name: "asc" }
    // da query acima usa a colação padrão (case-sensitive) do Postgres. Ver src/lib/text.ts.
    const serialized = sortByName(ingredients).map((i) => ({
      ...i,
      lastPurchaseDate: i.lastPurchaseDate ? i.lastPurchaseDate.toISOString() : null,
      validade: i.validade ? i.validade.toISOString() : null,
      priceHistory: i.priceHistory.map((p) => ({ ...p, createdAt: p.createdAt.toISOString() })),
      fornecedorNome: i.fornecedorPrincipal?.nomeFantasia ?? i.fornecedorPrincipal?.razaoSocial ?? null,
    }));

    return (
      <PageContainer title="Ficha Técnica" subtitle="Insumos">
        <div className="space-y-6">
          <InsumosClient
            initialIngredients={serialized}
            categories={categories.map((c) => ({ id: c.id, name: c.name, color: c.color, icon: c.icon }))}
            suppliers={suppliers.map((s) => ({ id: s.id, name: s.nomeFantasia ?? s.razaoSocial }))}
            canCreate={canCreate}
            isGrupoNordMode={ctx?.mode !== "single"}
          />
        </div>
      </PageContainer>
    );
  }

  const info = SUB_MAP[sub];
  if (!info) {
    // `sub` não é uma aba hardcoded conhecida (FICHA_TECNICA_SUB_MAP) — antes de desistir
    // (notFound de verdade), tenta achar uma Subcategory cadastrada no banco com essa key dentro
    // da categoria "ficha-tecnica" (criada pela sidebar, sem mapa próprio ainda) e cair no
    // conteúdo genérico de fallback. `GenericModulePage`/`loadGenericContent` já fazem essa busca
    // e já chamam `notFound()` de verdade se nem isso bater — ver @/lib/generic-content. O gate de
    // cargo (MANAGER_ROLES) e de permissão de módulo acima desta linha já rodaram, então esta
    // chamada não abre nenhum acesso que a função já não tivesse liberado.
    return <GenericModulePage categoryKey="ficha-tecnica" subcategoryKey={sub} />;
  }
  // `sub` é uma aba válida (existe no SUB_MAP), mas pode ser de OUTRA loja (ex.: acessar
  // /portal/ficha-tecnica/pizzas-salgadas direto pela URL com a Zarki Sushi ativa) — nesse caso
  // redireciona pra aba padrão da loja ativa em vez de renderizar uma lista vazia sem explicação
  // (a query de produtos abaixo já é isolada por empresaId, então ficaria vazia mesmo se
  // deixássemos passar). Sem uma loja única ativa (modo Grupo Nord), não redireciona — não há
  // uma loja "errada" pra checar, e o sidebar já lista as abas das duas lojas nesse modo.
  if (ctx?.mode === "single" && info.empresaKey && info.empresaKey !== ctx.empresa.key) {
    redirect(`/portal/ficha-tecnica/${defaultFichaTecnicaSub(ctx.empresa.key)}`);
  }

  const [productsUnsorted, ingredientsUnsorted, qualityConfig] = await Promise.all([
    prisma.product.findMany({
      where: { empresaId: { in: empresaIds }, category: info.category as never },
      orderBy: { name: "asc" },
      include: { ingredients: { include: PRODUCT_INGREDIENT_INCLUDE, orderBy: { order: "asc" } } },
    }),
    prisma.ingredient.findMany({ where: { empresaId: { in: empresaIds } }, orderBy: { name: "asc" } }),
    ctx?.mode === "single"
      ? prisma.categoryQualityConfig.findUnique({
          where: { empresaId_category: { empresaId: ctx.empresa.id, category: info.category as never } },
        })
      : Promise.resolve(null),
  ]);
  // Ordenação alfabética de verdade (ignorando maiúscula/minúscula) — o orderBy: { name: "asc" }
  // das queries acima usa a colação padrão (case-sensitive) do Postgres. Vale pra TODAS as
  // categorias de produto desta página (inclusive Combos), já que é a mesma query pra todas as
  // abas. Ver src/lib/text.ts.
  const products = sortByName(productsUnsorted);
  const ingredients = sortByName(ingredientsUnsorted);

  // Card "CMV médio — <categoria>": média do CMV% só dos produtos DESTA categoria (reaproveita a
  // query `products` acima, já filtrada por `category: info.category`, em vez de somar o cardápio
  // inteiro — ver comentário equivalente no ramo "insumos"). Mesmo critério de antes pra produto
  // sem preço de venda cadastrado: excluído da média (não entra como "CMV 0%"), em vez de alterar
  // o filtro da query `products` em si (ela também alimenta `QualidadePanel`/`ProdutosClient`, que
  // precisam continuar vendo produtos com `precoVenda` zerado/ainda não preenchido).
  const cmvValues = products
    .filter((p) => p.precoVenda > 0)
    .map((p) => cmvPercent(productTotalCost(p.ingredients), p.precoVenda));
  const cmvMedioCategoria = cmvValues.length ? cmvValues.reduce((s, v) => s + v, 0) / cmvValues.length : 0;
  const cmvMedioCard = (
    <StatCard label={`CMV médio — ${info.label}`} value={formatPercent(cmvMedioCategoria)} icon="Calculator" />
  );

  const taxaIfoodPadrao = ctx?.mode === "single" ? ctx.empresa.taxaIfoodPadrao : 30;

  // Opções do dropdown "Categoria" no formulário de produto: reaproveita o mesmo
  // FICHA_TECNICA_SUB_MAP que já define as abas do menu lateral (prisma/seed.ts) em vez de listar
  // o enum ProductCategory inteiro — assim o formulário nunca oferece categoria de uma loja
  // diferente da ativa (ex.: Zarki Sushi nunca vê "Burgers", só de Nord Pizza). `empresaKey ===
  // undefined` = categoria compartilhada entre as duas lojas (Combos/Bebidas/Drinks),
  // sempre incluída junto com as específicas da loja ativa.
  const currentStoreKey = ctx?.mode === "single" ? ctx.empresa.key : undefined;
  const categoryOptions = Object.values(FICHA_TECNICA_SUB_MAP)
    .filter((subInfo) => subInfo.empresaKey === undefined || subInfo.empresaKey === currentStoreKey)
    .map((subInfo) => ({ value: subInfo.category, label: subInfo.label }));

  const serializedProducts = products.map((p) => ({
    ...p,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    // Cada linha agora referencia OU um Insumo (`ingredient`) OU uma Receita (`componentProduct`)
    // — nunca os dois, nunca nenhum (XOR validado na API, ver src/lib/ficha-ingrediente-linhas.ts).
    // `kind` poupa quem renderiza a linha de ter que adivinhar isso olhando qual campo está
    // preenchido. `componentProduct.custoPorUnidade` já vem calculado (via `receitaCostPerUnit`,
    // @/lib/ficha) para quem for construir a tela de seleção de Receita não precisar reimplementar
    // a lógica de rateio de custo.
    ingredients: p.ingredients.map((pi) => ({
      ...pi,
      kind: (pi.ingredientId ? "INSUMO" : "RECEITA") as "INSUMO" | "RECEITA",
      ingredient: pi.ingredient
        ? {
            ...pi.ingredient,
            lastPurchaseDate: pi.ingredient.lastPurchaseDate
              ? pi.ingredient.lastPurchaseDate.toISOString()
              : null,
            createdAt: pi.ingredient.createdAt.toISOString(),
            updatedAt: pi.ingredient.updatedAt.toISOString(),
          }
        : null,
      componentProduct: pi.componentProduct
        ? {
            id: pi.componentProduct.id,
            name: pi.componentProduct.name,
            pesoFinal: pi.componentProduct.pesoFinal,
            unidadeRendimento: pi.componentProduct.unidadeRendimento,
            custoPorUnidade: receitaCostPerUnit(pi.componentProduct),
            // `ingredients` (mínimo necessário, não o objeto Prisma inteiro) continua aqui —
            // mesmo formato de `ComponentProductForCalc` (@/lib/ficha) — pra quem receber este
            // produto continuar podendo chamar `productTotalCost`/`receitaCostPerUnit` de novo
            // (ex.: se recalcular ao vivo depois de editar uma linha), sem precisar buscar a
            // Receita de novo no servidor. `custoPorUnidade` acima já é o atalho pronto pra quem
            // só quer EXIBIR o valor sem recalcular nada.
            ingredients: pi.componentProduct.ingredients.map((ci) => ({
              quantidadeUsada: ci.quantidadeUsada,
              percentualPerda: ci.percentualPerda,
              ingredient: ci.ingredient
                ? { precoAtual: ci.ingredient.precoAtual, quantidadeEmbalagem: ci.ingredient.quantidadeEmbalagem }
                : null,
            })),
          }
        : null,
    })),
  }));

  const serializedIngredients = ingredients.map((i) => ({
    ...i,
    lastPurchaseDate: i.lastPurchaseDate ? i.lastPurchaseDate.toISOString() : null,
    createdAt: i.createdAt.toISOString(),
    updatedAt: i.updatedAt.toISOString(),
  }));

  return (
    <PageContainer title="Ficha Técnica" subtitle={info.label} backHref="/portal/ficha-tecnica" backLabel="Ficha Técnica">
      <div className="space-y-6">
        <QualidadePanel
          cmvMedioCard={cmvMedioCard}
          products={serializedProducts}
          category={info.category}
          initialConfig={{
            cmvMaximoPercent: qualityConfig?.cmvMaximoPercent ?? 35,
            diasDesatualizada: qualityConfig?.diasDesatualizada ?? 90,
          }}
          canEdit={canCreate}
        />
        <ProdutosClient
          initialProducts={serializedProducts}
          ingredientOptions={serializedIngredients}
          category={info.category}
          categoryOptions={categoryOptions}
          canCreate={canCreate}
          isGrupoNordMode={ctx?.mode !== "single"}
          taxaIfoodPadrao={taxaIfoodPadrao}
        />
      </div>
    </PageContainer>
  );
}
