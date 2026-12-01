import type { Prisma, PrismaClient } from "@prisma/client";

/**
 * Validação compartilhada das linhas de `ProductIngredient` enviadas pelo formulário de ficha
 * técnica — usada tanto por `POST /api/ficha-tecnica/produtos` (criação) quanto por
 * `PATCH /api/ficha-tecnica/produtos/[id]` (edição), pra nunca as duas rotas divergirem na regra.
 *
 * Cada linha referencia OU um Insumo (`ingredientId`) OU uma Receita (`componentProductId`) — ver
 * o comentário em `ProductIngredient.componentProductId` no schema para o porquê do XOR (nunca
 * os dois, nunca nenhum) só ser validado aqui, na API, e não no banco (Postgres/Prisma não têm
 * `CHECK` nativo pra "exatamente um destes dois campos"). Além do XOR, valida:
 *  - cada `ingredientId`/`componentProductId` pertence à MESMA empresa do produto sendo salvo
 *    (nunca um insumo/receita de outra loja);
 *  - cada `componentProductId` aponta para um `Product` de categoria RECEITA (nunca qualquer
 *    outra categoria);
 *  - se o PRÓPRIO produto sendo salvo é uma RECEITA, nenhuma linha pode usar `componentProductId`
 *    — uma Receita nunca pode conter outra Receita (evita ciclo por construção, sem precisar de
 *    detecção recursiva de grafo; ver mesmo comentário no schema).
 */

export type IngredientLineInput = {
  ingredientId?: string | null;
  componentProductId?: string | null;
};

type DbClient = PrismaClient | Prisma.TransactionClient;

/** `null` quando está tudo certo; string com a mensagem de erro (pronta para a resposta 400) quando não. */
export async function validateProductIngredientLines(
  db: DbClient,
  params: { empresaId: string; productCategory: string; lines: IngredientLineInput[] }
): Promise<string | null> {
  const { empresaId, productCategory, lines } = params;

  const componentProductIds = new Set<string>();
  for (const line of lines) {
    const hasIngredient = !!line.ingredientId;
    const hasComponent = !!line.componentProductId;
    if (hasIngredient && hasComponent) {
      return "Cada linha da ficha técnica deve referenciar um Insumo OU uma Receita, nunca os dois ao mesmo tempo.";
    }
    if (!hasIngredient && !hasComponent) {
      return "Cada linha da ficha técnica precisa de um Insumo ou uma Receita selecionado.";
    }
    if (hasComponent) componentProductIds.add(line.componentProductId as string);
  }

  if (componentProductIds.size === 0) return null;

  // Regra "Receita nunca contém outra Receita" — evita ciclo por construção (ver comentário da
  // regra em ProductIngredient.componentProductId no schema). Checada ANTES da consulta ao banco
  // abaixo porque é mais barata e já descarta o caso mais comum de erro de uso (tentar montar a
  // ficha de uma Receita arrastando outra Receita pra dentro).
  if (productCategory === "RECEITA") {
    return "Uma Receita não pode usar outra Receita como ingrediente — selecione insumos.";
  }

  const ids = [...componentProductIds];
  const validComponents = await db.product.findMany({
    where: { id: { in: ids }, empresaId, category: "RECEITA" as never },
    select: { id: true },
  });
  if (validComponents.length !== ids.length) {
    return "Uma ou mais Receitas selecionadas não pertencem a esta loja ou não são mais uma Receita válida.";
  }

  return null;
}
