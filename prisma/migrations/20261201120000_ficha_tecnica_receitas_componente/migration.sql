-- Nova categoria de produto RECEITA (Ficha Técnica): permite cadastrar um semi-preparado
-- reutilizável (ex.: Molho de Tomate, Arroz para Sushi) UMA vez e usá-lo como componente dentro
-- da ficha técnica de QUALQUER outro produto (Pizza, Temaki etc.), com o custo entrando
-- automaticamente no cálculo em vez de recalcular o preparo toda vez — pedido do Matheus.
-- Não migra os registros existentes de "Molho de Tomate"/"Arroz para Sushi" (continuam como
-- Ingredient/Insumo) — é só a capacidade nova, em paralelo.

-- AlterEnum
-- IF NOT EXISTS por segurança, mesmo padrão já usado em
-- prisma/migrations/20260830210000_payment_method_novos_valores e
-- prisma/migrations/20261005120000_ficha_tecnica_modalidade_sushi, para o caso de a migration ser
-- reaplicada.
ALTER TYPE "ProductCategory" ADD VALUE IF NOT EXISTS 'RECEITA';

-- AlterTable
-- `unidadeRendimento`: unidade (texto livre, ex. "kg", "L", "un") do rendimento de uma Receita —
-- só relevante/obrigatório (validado na API) quando `category = 'RECEITA'`; `NULL` para as
-- demais categorias. A QUANTIDADE do rendimento reaproveita `pesoFinal` (já existia, não usado em
-- nenhum cálculo de custo até aqui).
ALTER TABLE "Product" ADD COLUMN     "unidadeRendimento" TEXT;

-- AlterTable
-- `ingredientId` passa a ser opcional: uma linha de `ProductIngredient` agora pode, em vez de
-- referenciar um Insumo, referenciar uma Receita via `componentProductId` (nova coluna abaixo).
-- Exatamente um dos dois precisa estar preenchido — XOR validado na camada de aplicação (POST/
-- PATCH de /api/ficha-tecnica/produtos), não há constraint de banco pra isso.
ALTER TABLE "ProductIngredient" ADD COLUMN     "componentProductId" TEXT,
ALTER COLUMN "ingredientId" DROP NOT NULL;

-- CreateIndex
-- Acelera a checagem de "esta Receita está em uso?" feita antes de excluir um Product (ver
-- DELETE /api/ficha-tecnica/produtos/[id]) — sem índice, seria Seq Scan na tabela inteira a cada
-- tentativa de exclusão de Receita.
CREATE INDEX "ProductIngredient_componentProductId_idx" ON "ProductIngredient"("componentProductId");

-- AddForeignKey
-- `onDelete: Restrict` de propósito (mesmo padrão já usado pela FK de `ingredientId`, que
-- continua intocada por esta migration): nunca permitir excluir uma Receita que está em uso, nem
-- silenciosamente nem em cascata.
ALTER TABLE "ProductIngredient" ADD CONSTRAINT "ProductIngredient_componentProductId_fkey" FOREIGN KEY ("componentProductId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ============================================================================
-- Dado (não só schema): mesmo racional já documentado em
-- prisma/migrations/20261005120000_ficha_tecnica_modalidade_sushi — scripts/migrate-deploy.sh só
-- roda `prisma migrate deploy`, nunca `npm run db:seed`, então em produção (onde o seed já rodou
-- no passado) só atualizar prisma/seed.ts NÃO seria suficiente pra criar a aba nova no menu
-- lateral. prisma/seed.ts já está atualizado pra banco novo do zero; o INSERT abaixo é ADICIONAL,
-- só pra cobrir banco já populado.
--
-- "order" = 20: maior valor já usado nas subcategorias de "ficha-tecnica" em produção é 19
-- (rodizio, desta mesma migration citada acima) — 20 garante que "Receitas" entra no FIM da lista
-- em produção, sem precisar renumerar nenhuma subcategoria existente. Isso diverge da posição que
-- esta mesma subcategoria recebe num banco novo do zero (antes de "insumos", pelo índice no array
-- `subs` de prisma/seed.ts) — divergência sem efeito prático, mesmo caso já aceito e documentado
-- no comentário de "sobremesas"/"delivery" em prisma/seed.ts: cada lado só precisa ficar
-- consistente com ele mesmo.
--
-- Sem `empresaId` (NULL) = subcategoria compartilhada entre as duas lojas, igual Combos/Bebidas/
-- Drinks — molho e arroz servem tanto a Nord Pizza quanto a Zarki Sushi. ON CONFLICT DO NOTHING:
-- idempotente, não duplica se esta migration rodar num banco onde `db:seed` já tiver criado essa
-- mesma linha primeiro (banco novo do zero + seed).
INSERT INTO "Subcategory" ("id", "categoryId", "key", "name", "icon", "color", "order", "active", "isSystem", "empresaId", "createdAt", "updatedAt")
SELECT 'sub-ficha-tecnica-receitas', c."id", 'receitas', 'Receitas', 'ChefHat', '#2952E3', 20, true, true, NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Category" c WHERE c."key" = 'ficha-tecnica'
ON CONFLICT ("categoryId", "key") DO NOTHING;
