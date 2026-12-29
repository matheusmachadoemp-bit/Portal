-- Pacotes de atalhos rápidos por pessoa ("producao", "financeiro-rh"...): lista dos setores cujos
-- atalhos a pessoa recebe na barra superior. Serve SÓ para navegação — nunca autoriza nada (quem
-- decide o acesso continua sendo a permissão do módulo e o cargo de cada tela). Lista vazia (padrão)
-- = comportamento de antes (só o pacote "producao"). Migration ADITIVA: uma coluna nova, sem backfill
-- e sem tocar em nenhum dado existente — todo usuário que já existe passa a ter lista vazia.

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "atalhosSetores" TEXT[] DEFAULT ARRAY[]::TEXT[];
