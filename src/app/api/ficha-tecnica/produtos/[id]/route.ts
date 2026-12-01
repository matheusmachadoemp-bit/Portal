import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { assertEmpresaAccess } from "@/lib/empresa";
import { hasModulePermission } from "@/lib/authz";
import { isValidBlobUrl } from "@/lib/manutencao-server";
import { isProductCategory } from "@/lib/ficha-code-core";
import { cleanProductName, normalizeProductName } from "@/lib/ficha-nome";
import { DuplicateProductNameError, withUniqueProductName } from "@/lib/ficha-nome-server";
import { autoLinkResaleIngredientLocked } from "@/lib/ficha-autolink";
import { validateProductIngredientLines } from "@/lib/ficha-ingrediente-linhas";
import { PRODUCT_INGREDIENT_INCLUDE } from "@/lib/ficha";
import { capitalizeFirstLetter } from "@/lib/text";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const existing = await prisma.product.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: "Não encontrado." }, { status: 404 });
  if (!(await assertEmpresaAccess(session.user.id, session.user.role, existing.empresaId))) {
    return NextResponse.json({ error: "Sem acesso a essa loja." }, { status: 403 });
  }
  if (!(await hasModulePermission(session.user.id, "ficha-tecnica", "canEdit"))) {
    return NextResponse.json(
      { error: "Seu perfil de permissão não permite editar produtos." },
      { status: 403 }
    );
  }
  const body = await req.json();

  let name: string | undefined;
  if (body.name !== undefined) {
    // Primeira letra maiúscula automática — mesmo padrão da criação (ver POST em
    // src/app/api/ficha-tecnica/produtos/route.ts e src/lib/text.ts).
    name = typeof body.name === "string" ? capitalizeFirstLetter(cleanProductName(body.name)) : "";
    if (!normalizeProductName(name)) {
      return NextResponse.json({ error: "Informe o nome do produto." }, { status: 400 });
    }
    // O formulário reenvia o nome mesmo quando a pessoa só mexeu no preço: nesse caso NÃO regrava
    // o nome (nem "limpa" espaços de um cadastro antigo — a importação de vendas casa por nome).
    if (body.name === existing.name || body.name.trim() === existing.name) name = undefined;
  }
  // O código de identificação é gerado pelo sistema na criação e NÃO muda por edição (serve pra
  // localizar o produto): `body.code` é ignorado de propósito.
  if (body.category !== undefined && !isProductCategory(body.category)) {
    return NextResponse.json({ error: "Categoria inválida." }, { status: 400 });
  }
  if (body.photoUrl && !isValidBlobUrl(body.photoUrl)) {
    return NextResponse.json({ error: "URL de arquivo inválida." }, { status: 400 });
  }

  if (body.ingredients) {
    const ingredientIds = [
      ...new Set((body.ingredients as { ingredientId: string }[]).map((i) => i.ingredientId).filter(Boolean)),
    ];
    if (ingredientIds.length) {
      const validCount = await prisma.ingredient.count({
        where: { id: { in: ingredientIds }, empresaId: existing.empresaId },
      });
      if (validCount !== ingredientIds.length) {
        return NextResponse.json({ error: "Um ou mais insumos informados não pertencem a esta loja." }, { status: 400 });
      }
    }
  }

  const targetCategory: string = body.category ?? existing.category;
  const categoryChanged = targetCategory !== existing.category;

  // Linhas que referenciam uma Receita (`componentProductId`) em vez de um Insumo — ver
  // src/lib/ficha-ingrediente-linhas.ts. Validado contra `targetCategory` (não `existing.category`):
  // a mudança de categoria e a troca de ingredientes podem vir na MESMA requisição.
  if (body.ingredients) {
    const lineValidationError = await validateProductIngredientLines(prisma, {
      empresaId: existing.empresaId,
      productCategory: targetCategory,
      lines: body.ingredients,
    });
    if (lineValidationError) {
      return NextResponse.json({ error: lineValidationError }, { status: 400 });
    }
  }

  // Rendimento da Receita: mesma exigência da criação (ver POST em
  // src/app/api/ficha-tecnica/produtos/route.ts) — `pesoFinal` (quantidade) e `unidadeRendimento`
  // (unidade) são obrigatórios pra categoria RECEITA. Usa o valor EFETIVO (o que esta edição vai
  // gravar, calculado como "o que veio no body, senão o que já existia") porque esta rota aceita
  // atualização parcial — mudar só a categoria para RECEITA sem reenviar rendimento/unidade deve
  // falhar se o produto nunca teve esses campos preenchidos antes.
  if (targetCategory === "RECEITA") {
    const effectivePesoFinal = body.pesoFinal !== undefined ? Number(body.pesoFinal) : existing.pesoFinal;
    const effectiveUnidadeRendimento =
      body.unidadeRendimento !== undefined ? body.unidadeRendimento : existing.unidadeRendimento;
    if (!effectivePesoFinal) {
      return NextResponse.json({ error: "Informe o rendimento total da receita (ex.: 5)." }, { status: 400 });
    }
    if (!effectiveUnidadeRendimento || !String(effectiveUnidadeRendimento).trim()) {
      return NextResponse.json({ error: "Informe a unidade do rendimento da receita (ex.: kg, L, un)." }, { status: 400 });
    }
  }

  const data = {
    name: name ?? undefined,
    // Só grava a categoria quando ela MUDA (e aí passa pela trava abaixo): reenviar a mesma categoria
    // num salvamento simples poderia desfazer, sem checagem, uma mudança feita ao mesmo tempo por outra pessoa.
    category: categoryChanged ? body.category : undefined, // `body.category` já foi validado por isProductCategory
    photoUrl: body.photoUrl !== undefined ? body.photoUrl || null : undefined,
    taxaIfood: body.taxaIfood !== undefined ? (body.taxaIfood === "" || body.taxaIfood === null ? null : Number(body.taxaIfood)) : undefined,
    description: body.description ?? undefined,
    rendimento: body.rendimento ?? undefined,
    tamanho: body.tamanho ?? undefined,
    pesoFinal: body.pesoFinal !== undefined ? Number(body.pesoFinal) : undefined,
    unidadeRendimento: body.unidadeRendimento ?? undefined,
    precoVenda: body.precoVenda !== undefined ? Number(body.precoVenda) : undefined,
    modoPreparo: body.modoPreparo ?? undefined,
    tempoPreparo: body.tempoPreparo !== undefined ? Number(body.tempoPreparo) : undefined,
    validade: body.validade ?? undefined,
    responsavel: body.responsavel ?? undefined,
  };

  // O nome é único por loja E categoria (a mesma aba): o mesmo prato pode existir em categorias
  // diferentes (uma ficha por modalidade, prato e combo...). Por isso só confere quando o nome vai
  // ser gravado OU quando o produto muda de categoria (não pode cair numa categoria onde já existe
  // um com o mesmo nome). Produtos antigos já repetidos continuam editáveis (preço, ingredientes...)
  // até alguém renomear/mover um deles. A transação com trava por loja relê tudo na hora de gravar.
  try {
    if (name !== undefined || categoryChanged) {
      await withUniqueProductName(existing.empresaId, targetCategory, name ?? existing.name, id, (tx) =>
        tx.product.update({ where: { id }, data })
      );
    } else {
      await prisma.product.update({ where: { id }, data });
    }
  } catch (e) {
    if (e instanceof DuplicateProductNameError) {
      return NextResponse.json({ error: e.message }, { status: 409 });
    }
    throw e;
  }

  if (body.ingredients) {
    await prisma.productIngredient.deleteMany({ where: { productId: id } });
    await prisma.productIngredient.createMany({
      data: body.ingredients.map(
        (
          i: {
            ingredientId?: string | null;
            componentProductId?: string | null;
            quantidadeUsada: string;
            percentualPerda: string;
          },
          idx: number
        ) => ({
          productId: id,
          ingredientId: i.ingredientId || null,
          componentProductId: i.componentProductId || null,
          quantidadeUsada: Number(i.quantidadeUsada) || 0,
          percentualPerda: Number(i.percentualPerda) || 0,
          order: idx,
        })
      ),
    });
  }

  // Produto de revenda simples (ex.: lata de refrigerante): se, depois desta edição, o produto
  // ficou sem NENHUM ingrediente (seja porque `body.ingredients` nem foi enviado e ele já estava
  // assim, seja porque a edição limpou a lista de propósito) e existe um Insumo com o mesmo nome
  // nesta loja, auto-liga — a verificação da contagem de ingredientes acontece dentro da própria
  // chamada, então é seguro chamar sempre aqui. Usa a variante com trava por produto (não a versão
  // "nua" usada dentro da transação do POST) porque, diferente da criação, esta rota não roda numa
  // transação própria: sem a trava, duas edições do mesmo produto ao mesmo tempo poderiam criar
  // dois `ProductIngredient` para o mesmo Insumo e dobrar o custo calculado (ver
  // src/lib/ficha-autolink.ts).
  await autoLinkResaleIngredientLocked({
    productId: id,
    productName: name ?? existing.name,
    empresaId: existing.empresaId,
  });

  const product = await prisma.product.findUnique({
    where: { id },
    include: { ingredients: { include: PRODUCT_INGREDIENT_INCLUDE, orderBy: { order: "asc" } } },
  });

  return NextResponse.json({ product });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const existing = await prisma.product.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: "Não encontrado." }, { status: 404 });
  if (!(await assertEmpresaAccess(session.user.id, session.user.role, existing.empresaId))) {
    return NextResponse.json({ error: "Sem acesso a essa loja." }, { status: 403 });
  }
  if (!(await hasModulePermission(session.user.id, "ficha-tecnica", "canDelete"))) {
    return NextResponse.json(
      { error: "Seu perfil de permissão não permite excluir produtos." },
      { status: 403 }
    );
  }
  try {
    await prisma.product.delete({ where: { id } });
  } catch (e) {
    // `ProductIngredient.componentProductId` usa `onDelete: Restrict` de propósito (ver
    // comentário no schema): nunca deixar excluir uma Receita que está em uso, nem
    // silenciosamente nem em cascata. Mesmo padrão de catch de erro P2003 já usado em
    // `excluirIngredientSeNaoEmUso` (src/lib/ficha-tecnica-server.ts) para a exclusão de Insumo.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003") {
      const usedBy = await prisma.product.findMany({
        where: { ingredients: { some: { componentProductId: id } } },
        select: { name: true },
      });
      const detail = usedBy.length
        ? ` Ele está sendo usado como Receita na ficha técnica de: ${usedBy.map((p) => p.name).join(", ")}.`
        : "";
      return NextResponse.json(
        {
          error: `Não é possível excluir "${existing.name}" porque ele está vinculado a outros registros do sistema.${detail} Remova-o dessas fichas técnicas antes de excluir.`,
        },
        { status: 400 }
      );
    }
    throw e;
  }
  return NextResponse.json({ ok: true });
}
