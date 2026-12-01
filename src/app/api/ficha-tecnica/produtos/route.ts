import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { empresaIdsForContext, getActiveEmpresaContext, requireActiveSingleEmpresa } from "@/lib/empresa";
import { hasModulePermission } from "@/lib/authz";
import { isValidBlobUrl } from "@/lib/manutencao-server";
import { createWithAutoCode } from "@/lib/ficha-code";
import { isProductCategory } from "@/lib/ficha-code-core";
import { cleanProductName, normalizeProductName } from "@/lib/ficha-nome";
import { DuplicateProductNameError, withUniqueProductName } from "@/lib/ficha-nome-server";
import { autoLinkResaleIngredient } from "@/lib/ficha-autolink";
import { validateProductIngredientLines } from "@/lib/ficha-ingrediente-linhas";
import { PRODUCT_INGREDIENT_INCLUDE } from "@/lib/ficha";
import { capitalizeFirstLetter, sortByName } from "@/lib/text";

/** Ver comentário completo em `PRODUCT_INGREDIENT_INCLUDE`, @/lib/ficha.ts. */
const PRODUTO_INCLUDE = { ingredients: { include: PRODUCT_INGREDIENT_INCLUDE, orderBy: { order: "asc" as const } } };

// Checagem de cargo (MANAGER_ROLES) — sem ela, qualquer COLABORADOR com o Perfil de Permissão
// padrão "Funcionário" (ficha-tecnica:canView=true de fábrica) conseguia ver o custo/fornecedor
// de cada insumo via o `include` do Ingredient inteiro abaixo (achado ALTO do Jonas, auditoria de
// 2026-10-01). Bloqueio da tela inteira (não só do campo de preço): o preço não é só um campo a
// mais — ele alimenta "Custo"/"CMV %"/"Margem"/"Lucro", exibidos em TODO card de produto desta
// tela (src/app/portal/ficha-tecnica/[sub]/produtos-client.tsx, calculados no client a partir de
// `ingredient.precoAtual`), então ocultar só `precoAtual`/`fornecedor` da resposta quebraria
// visualmente esses 4 campos em cada card (ficariam NaN) sem de fato esconder o custo, já que o
// card principal da listagem é justamente isso. A composição de ingredientes do produto (o que
// um colaborador operacional poderia querer ver sem preço) já só é visível pra quem tem
// `canCreate` (botão "Editar", já escondido pra quem não tem) — colaborador comum não via isso
// mesmo antes desta mudança. Essa rota só serve as abas de categoria de produto (nunca "Insumos",
// que usa /api/ficha-tecnica/insumos — rota à parte, fora do escopo deste achado).
const MANAGER_ROLES = ["ADMINISTRADOR", "GESTOR", "GERENTE", "SUPERVISOR"];

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!(await hasModulePermission(session.user.id, "ficha-tecnica", "canView"))) {
    return NextResponse.json(
      { error: "Seu perfil de permissão não permite ver a Ficha Técnica." },
      { status: 403 }
    );
  }
  if (!MANAGER_ROLES.includes(session.user.role)) {
    return NextResponse.json(
      { error: "Essa listagem é restrita a Administrador, Gestor, Gerente ou Supervisor." },
      { status: 403 }
    );
  }

  const ctx = await getActiveEmpresaContext();
  if (!ctx) return NextResponse.json({ error: "Sem acesso a nenhuma loja." }, { status: 403 });

  const { searchParams } = new URL(req.url);
  const category = searchParams.get("category");

  const products = await prisma.product.findMany({
    where: {
      empresaId: { in: empresaIdsForContext(ctx) },
      ...(category ? { category: category as never } : {}),
    },
    // `orderBy: { name: "asc" }` do Prisma usa a colação padrão (case-sensitive) do Postgres —
    // deixado aqui só como ordenação de base; a ordenação alfabética de verdade (ignorando
    // maiúscula/minúscula, aplica a TODAS as categorias, inclusive Combos) acontece em
    // `sortByName` abaixo, depois da query. Ver src/lib/text.ts.
    orderBy: { name: "asc" },
    include: PRODUTO_INCLUDE,
  });

  return NextResponse.json({ products: sortByName(products) });
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!(await hasModulePermission(session.user.id, "ficha-tecnica", "canCreate"))) {
    return NextResponse.json(
      { error: "Seu perfil de permissão não permite cadastrar produtos." },
      { status: 403 }
    );
  }

  const empresa = await requireActiveSingleEmpresa();
  if (!empresa) {
    return NextResponse.json(
      { error: "Selecione uma loja específica (não é possível cadastrar no modo Grupo Nord)." },
      { status: 400 }
    );
  }

  const body = await req.json();

  // Primeira letra maiúscula automática (silenciosa) depois de limpar o nome — padrão definido
  // pro Matheus pra todo item criado em Insumos/Combos; aplicado aqui pra TODAS as categorias de
  // produto (não só Combos), já que é a mesma rota/tela pra todas as abas — ver relatório final
  // pra essa decisão de escopo. Ver src/lib/text.ts.
  const name = typeof body.name === "string" ? capitalizeFirstLetter(cleanProductName(body.name)) : "";
  if (!normalizeProductName(name)) {
    return NextResponse.json({ error: "Informe o nome do produto." }, { status: 400 });
  }
  // O código de identificação é sempre gerado pelo sistema (ver `createWithAutoCode`): um `code`
  // vindo no corpo da requisição é ignorado, pra nunca haver código digitado à mão nem repetido.
  if (body.photoUrl && !isValidBlobUrl(body.photoUrl)) {
    return NextResponse.json({ error: "URL de arquivo inválida." }, { status: 400 });
  }

  const ingredientIds = [
    ...new Set((body.ingredients || []).map((i: { ingredientId: string }) => i.ingredientId).filter(Boolean)),
  ] as string[];
  if (ingredientIds.length) {
    const validCount = await prisma.ingredient.count({ where: { id: { in: ingredientIds }, empresaId: empresa.id } });
    if (validCount !== ingredientIds.length) {
      return NextResponse.json({ error: "Um ou mais insumos informados não pertencem a esta loja." }, { status: 400 });
    }
  }

  if (!isProductCategory(body.category)) {
    return NextResponse.json({ error: "Selecione uma categoria válida para o produto." }, { status: 400 });
  }
  const category: string = body.category;

  // Linhas que referenciam uma Receita (`componentProductId`) em vez de um Insumo — ver
  // src/lib/ficha-ingrediente-linhas.ts para o XOR, a checagem de empresa/categoria e a regra
  // "Receita nunca contém outra Receita".
  const lineValidationError = await validateProductIngredientLines(prisma, {
    empresaId: empresa.id,
    productCategory: category,
    lines: body.ingredients || [],
  });
  if (lineValidationError) {
    return NextResponse.json({ error: lineValidationError }, { status: 400 });
  }

  // Rendimento da Receita: `pesoFinal` (quantidade) e `unidadeRendimento` (unidade, ex. "kg") são
  // obrigatórios pra categoria RECEITA — sem os dois não há como ratear o custo dela quando usada
  // como componente de outro produto (ver `receitaCostPerUnit` em src/lib/ficha.ts). Para as demais
  // categorias, `unidadeRendimento` não se aplica (sempre null, e `pesoFinal` continua opcional e
  // meramente informativo, como já era).
  if (category === "RECEITA") {
    if (!body.pesoFinal || !Number(body.pesoFinal)) {
      return NextResponse.json({ error: "Informe o rendimento total da receita (ex.: 5)." }, { status: 400 });
    }
    if (!body.unidadeRendimento || !String(body.unidadeRendimento).trim()) {
      return NextResponse.json({ error: "Informe a unidade do rendimento da receita (ex.: kg, L, un)." }, { status: 400 });
    }
  }

  let product;
  try {
    // `withUniqueProductName` recusa nome igual ao de outro produto desta loja e categoria (409) e, por
    // rodar numa transação com trava por loja, também barra dois salvamentos simultâneos.
    product = await createWithAutoCode(category, (code) =>
      withUniqueProductName(empresa.id, category, name, null, async (tx) => {
        const created = await tx.product.create({
          data: {
            empresaId: empresa.id,
            name,
            code,
            category: body.category,
            photoUrl: body.photoUrl || null,
            taxaIfood: body.taxaIfood !== undefined && body.taxaIfood !== "" ? Number(body.taxaIfood) : null,
            description: body.description || null,
            rendimento: body.rendimento || null,
            tamanho: body.tamanho || null,
            pesoFinal: body.pesoFinal ? Number(body.pesoFinal) : null,
            unidadeRendimento: category === "RECEITA" ? String(body.unidadeRendimento).trim() : null,
            precoVenda: Number(body.precoVenda) || 0,
            modoPreparo: body.modoPreparo || null,
            tempoPreparo: body.tempoPreparo ? Number(body.tempoPreparo) : null,
            validade: body.validade || null,
            responsavel: body.responsavel || null,
            createdById: session.user.id,
            ingredients: {
              create: (body.ingredients || []).map(
                (
                  i: {
                    ingredientId?: string | null;
                    componentProductId?: string | null;
                    quantidadeUsada: string;
                    percentualPerda: string;
                  },
                  idx: number
                ) => ({
                  ingredientId: i.ingredientId || null,
                  componentProductId: i.componentProductId || null,
                  quantidadeUsada: Number(i.quantidadeUsada) || 0,
                  percentualPerda: Number(i.percentualPerda) || 0,
                  order: idx,
                })
              ),
            },
          },
          include: PRODUTO_INCLUDE,
        });

        // Produto de revenda simples (ex.: lata de refrigerante): se foi criado sem nenhum
        // ingrediente informado e existe um Insumo com o mesmo nome nesta loja, auto-liga (ver
        // src/lib/ficha-autolink.ts para as regras completas e o porquê).
        if (created.ingredients.length === 0) {
          await autoLinkResaleIngredient(tx, {
            productId: created.id,
            productName: created.name,
            empresaId: empresa.id,
          });
          const ingredients = await tx.productIngredient.findMany({
            where: { productId: created.id },
            include: PRODUCT_INGREDIENT_INCLUDE,
            orderBy: { order: "asc" },
          });
          return { ...created, ingredients };
        }
        return created;
      })
    );
  } catch (e) {
    if (e instanceof DuplicateProductNameError) {
      return NextResponse.json({ error: e.message }, { status: 409 });
    }
    throw e;
  }

  return NextResponse.json({ product });
}
