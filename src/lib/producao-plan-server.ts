import { prisma } from "@/lib/prisma";
import {
  applyWeekdayWeight,
  computeQuantidadeSugerida,
  computeWeeklyAverage,
  computeWeeklyTotals,
  explodeProductForecastToIngredients,
  rollUpToProductionItems,
  type ProductForecast,
  type BomLine,
} from "@/lib/producao-forecast";
import { logProductionOrderHistory } from "@/lib/producao-server";

function dayBounds(date: Date): { dayStart: Date; dayEnd: Date } {
  const dayStart = new Date(date);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);
  return { dayStart, dayEnd };
}

/** Exportado para reuso por `aplicarListaProducaoAoDiaSeguinte` (@/lib/fechamento-server.ts) —
 * mesma regra de prazo padrão (horário limite do item, ou 15:00 se não cadastrado) usada aqui
 * pela geração automática. */
export function defaultPrazoFor(date: Date, horarioLimitePadrao: string | null): Date {
  const prazo = new Date(date);
  prazo.setHours(0, 0, 0, 0);
  const [hh, mm] = (horarioLimitePadrao ?? "15:00").split(":").map(Number);
  prazo.setHours(Number.isFinite(hh) ? hh : 15, Number.isFinite(mm) ? mm : 0, 0, 0);
  return prazo;
}

export type GenerateProductionPlanOptions = {
  /** Quando `true`, usa `ProductionSettings.margemFeriadoPercent` no lugar da
   * `margemSeguranca` individual de CADA item só para esta geração — não
   * sobrescreve o valor salvo no item (ver POST /api/producao/planejamento/gerar). */
  semanaFeriado?: boolean;
};

/**
 * Gera (ou atualiza) o plano de produção de uma loja para uma data.
 * Idempotente: uma ordem já iniciada, finalizada ou ajustada manualmente
 * nunca é sobrescrita — só ordens ainda PENDENTE e sem ajuste são
 * recalculadas, permitindo rodar de novo com segurança (cron + botão manual
 * usam a mesma função).
 */
export async function generateProductionPlan(
  empresaId: string,
  targetDate: Date,
  userId: string | null,
  options: GenerateProductionPlanOptions = {}
) {
  const { semanaFeriado = false } = options;
  const { dayStart } = dayBounds(targetDate);
  const weekday = dayStart.getDay();

  const [settings, weights, items, existingOrders] = await Promise.all([
    prisma.productionSettings.findUnique({ where: { empresaId } }),
    prisma.productionWeekdayWeight.findMany({ where: { empresaId } }),
    prisma.productionItem.findMany({ where: { empresaId, active: true }, include: { stock: true } }),
    prisma.productionOrder.findMany({ where: { empresaId, date: dayStart } }),
  ]);
  const semanasParaMedia = settings?.semanasParaMedia ?? 4;
  // Margem extra de feriado (seção "5" do pedido) — só entra na conta quando
  // `semanaFeriado` é true; fora disso, cada item mantém a própria margem
  // (`item.margemSeguranca`), igual já funcionava antes desta mudança.
  const margemFeriadoPercent = settings?.margemFeriadoPercent ?? 20;
  const existingByItemId = new Map(existingOrders.map((o) => [o.productionItemId, o]));

  const ingredientIds = items.map((i) => i.ingredientId).filter((id): id is string => !!id);

  // NOTA (tarefa "Receitas como componente de ficha técnica", ver ProductCategory.RECEITA em
  // prisma/schema.prisma): esta explosão só olha linhas de `ProductIngredient` com `ingredientId`
  // preenchido — uma ficha técnica que usa uma Receita como componente (`componentProductId`, ex.:
  // Pizza → Molho de Tomate) não tem, nela mesma, uma linha direta para os insumos DENTRO da
  // Receita (tomate, cebola...), então esses insumos NÃO entram na previsão de produção enquanto
  // essa ficha específica usar o componente em vez de listar os insumos crus direto. Gap conhecido,
  // fora do escopo desta tarefa (módulo de Produção é auto-contido e complexo demais pra tocar de
  // raspão aqui) — sinalizado no relatório final pro líder avaliar uma tarefa dedicada caso o
  // Matheus passe a usar Receita em fichas que alimentam este motor de previsão.
  const bomRows = ingredientIds.length
    ? await prisma.productIngredient.findMany({
        where: { ingredientId: { in: ingredientIds } },
        select: { productId: true, ingredientId: true, quantidadeUsada: true, percentualPerda: true },
      })
    : [];
  // `where: { ingredientId: { in: ingredientIds } } }` acima já garante ingredientId não-nulo em
  // toda linha retornada (Postgres nunca compara NULL como membro de IN) — este filtro só existe
  // para o TypeScript acompanhar essa garantia (o tipo gerado pelo Prisma não sabe disso
  // estaticamente, já que a coluna passou a ser opcional nesta tarefa para suportar linhas de
  // Receita/`componentProductId`).
  const bom: BomLine[] = bomRows.filter((b): b is BomLine => b.ingredientId !== null);
  const productIds = Array.from(new Set(bom.map((b) => b.productId)));

  const salesRows = productIds.length
    ? await prisma.importedSaleItem.findMany({
        where: { empresaId, productId: { in: productIds } },
        select: { productId: true, periodFrom: true, quantidade: true },
      })
    : [];
  const salesByProduct = new Map<string, { periodFrom: Date; quantidade: number }[]>();
  for (const row of salesRows) {
    if (!row.productId) continue;
    const list = salesByProduct.get(row.productId) ?? [];
    list.push({ periodFrom: row.periodFrom, quantidade: row.quantidade });
    salesByProduct.set(row.productId, list);
  }

  const productForecasts: ProductForecast[] = [];
  const forecastMetaByProduct = new Map<string, { mediaSemanal: number; weeksUsed: { weekStart: string; total: number }[] }>();
  for (const productId of productIds) {
    const rows = salesByProduct.get(productId) ?? [];
    const weeklyTotals = computeWeeklyTotals(rows.map((r) => ({ periodFrom: r.periodFrom, quantidade: r.quantidade })));
    const { mediaSemanal, weeksUsed } = computeWeeklyAverage(weeklyTotals, semanasParaMedia);
    const forecastQty = applyWeekdayWeight(mediaSemanal, weekday, weights);
    productForecasts.push({ productId, forecastQty });
    forecastMetaByProduct.set(productId, { mediaSemanal, weeksUsed });
  }

  const ingredientDemand = explodeProductForecastToIngredients(productForecasts, bom);
  const itemDemand = rollUpToProductionItems(
    ingredientDemand,
    items.map((i) => ({ id: i.id, ingredientId: i.ingredientId }))
  );

  // Cada item do laço só lê dado montado uma única vez ANTES do laço
  // (itemDemand/existingByItemId/bom/forecastMetaByProduct/weights — nada
  // disso é escrito dentro do laço) e só ESCREVE em linhas exclusivas suas:
  // `ProductionForecast` tem `@@unique([productionItemId, empresaId,
  // targetDate])` e `ProductionOrder` tem `@@unique([productionItemId,
  // empresaId, date])` — como `productionItemId` é sempre `item.id` (único
  // por item), dois itens nunca disputam a mesma linha. E dois itens também
  // nunca compartilham o mesmo insumo bruto: `ProductionItem.ingredientId`
  // é `@unique` no schema (ver prisma/schema.prisma), isto é, cada insumo
  // só pode estar ligado a NO MÁXIMO um item de produção — a hipótese de
  // dois itens dependerem um do outro por compartilhar `ingredientId` não
  // se sustenta (é uma relação 1:1, garantida pelo próprio banco). Só o
  // BOM (`bom`, buscado uma vez antes do laço) pode ter o mesmo insumo
  // referenciado por vários PRODUTOS vendáveis — mas isso é leitura
  // compartilhada e imutável, não escrita. Por isso é seguro paralelizar.
  const results = await Promise.all(
    items.map(async (item): Promise<"created" | "updated" | "skipped"> => {
      const necessidadePrevista = itemDemand.get(item.id) ?? 0;
      const estoqueProntoSnapshot = item.stock?.saldoAtual ?? 0;
      // Semana de feriado: usa a maior entre a margem de feriado e a do item, só para este
      // cálculo (o que fica salvo em `ProductionItem.margemSeguranca` nunca é alterado) — assim o
      // feriado nunca reduz a margem de um item que já tem uma maior.
      const margemSeguranca = semanaFeriado ? Math.max(margemFeriadoPercent, item.margemSeguranca) : item.margemSeguranca;
      const quantidadeSugerida = computeQuantidadeSugerida(necessidadePrevista, estoqueProntoSnapshot, {
        ...item,
        margemSeguranca,
      });

      const existing = existingByItemId.get(item.id);
      if (existing && (existing.ajusteEm || existing.status !== "PENDENTE")) {
        return "skipped";
      }

      let forecastId: string | null = null;
      if (item.ingredientId) {
        // Aponta pro produto vendável que gerou a necessidade (via ProductIngredient),
        // usado só pra guardar o "como chegamos nesse número" — pega o primeiro
        // produto do BOM que referencia esse ingrediente, suficiente pra explicar.
        const bomLine = bom.find((b) => b.ingredientId === item.ingredientId);
        const meta = bomLine ? forecastMetaByProduct.get(bomLine.productId) : null;
        if (meta) {
          const weight = weights.find((w) => w.weekday === weekday)?.percent ?? 100 / 7;
          const forecast = await prisma.productionForecast.upsert({
            where: { productionItemId_empresaId_targetDate: { productionItemId: item.id, empresaId, targetDate: dayStart } },
            update: {
              weekday,
              weekdayWeightUsed: weight,
              weeksUsed: JSON.stringify(meta.weeksUsed),
              mediaSemanal: meta.mediaSemanal,
              resultingQuantity: necessidadePrevista,
            },
            create: {
              productionItemId: item.id,
              empresaId,
              targetDate: dayStart,
              weekday,
              weekdayWeightUsed: weight,
              weeksUsed: JSON.stringify(meta.weeksUsed),
              mediaSemanal: meta.mediaSemanal,
              resultingQuantity: necessidadePrevista,
            },
          });
          forecastId = forecast.id;
        }
      }

      const prazo = defaultPrazoFor(dayStart, item.horarioLimitePadrao);

      if (existing) {
        await prisma.productionOrder.update({
          where: { id: existing.id },
          data: { necessidadePrevista, estoqueProntoSnapshot, quantidadeSugerida, forecastId, prazo, prioridade: item.prioridadePadrao },
        });
        return "updated";
      }

      const order = await prisma.productionOrder.create({
        data: {
          productionItemId: item.id,
          empresaId,
          date: dayStart,
          necessidadePrevista,
          estoqueProntoSnapshot,
          quantidadeSugerida,
          forecastId,
          prazo,
          prioridade: item.prioridadePadrao,
        },
      });
      await logProductionOrderHistory(order.id, userId, "CRIADO", "Plano gerado automaticamente.");
      return "created";
    })
  );

  const created = results.filter((r) => r === "created").length;
  const updated = results.filter((r) => r === "updated").length;
  const skipped = results.filter((r) => r === "skipped").length;

  return { created, updated, skipped, totalItens: items.length };
}
