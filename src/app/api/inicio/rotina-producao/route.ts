import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { getUserEmpresas } from "@/lib/empresa";
import { hasModulePermission } from "@/lib/authz";
import { loadRotinaProducao } from "@/lib/inicio";

/**
 * Card de Produção da Tela de Início clássica (Tarefas + Checklist +
 * Produção + Recebimento + Desperdício) — mesmo padrão client-fetched de
 * `GET /api/inicio/rotina` (consumida pelo `RotinaPanel` do painel
 * Gerencial): a tela clássica (`src/app/portal/inicio/page.tsx`) hoje busca
 * a maior parte dos próprios dados direto no Server Component, mas "Minha
 * rotina de hoje"/este card são os dois únicos pontos dessa tela com dado
 * "por usuário, de hoje" que fica melhor servido por rota — mesmo valor
 * "agora" buscado de novo sem precisar re-renderizar a página inteira.
 *
 * Diferente de `GET /api/inicio/rotina` (que qualquer perfil logado pode
 * chamar — cada um só vê o que está atribuído a si), esta rota é restrita
 * ao módulo "producao" (`hasModulePermission(userId, "producao",
 * "canView")`, mesmo portão que já libera `/portal/producao/*`): sem esse
 * acesso, nem chega a chamar `loadRotinaProducao` (5 consultas), retorna
 * 403 direto — "sem desperdiçar query pra quem não tem acesso ao módulo".
 */
export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const empresaId = searchParams.get("empresaId");
  if (!empresaId) {
    return NextResponse.json({ error: "Parâmetro empresaId é obrigatório." }, { status: 400 });
  }

  if (!(await hasModulePermission(session.user.id, "producao", "canView"))) {
    return NextResponse.json({ error: "Sem acesso ao módulo de Produção." }, { status: 403 });
  }

  // Mesma checagem de GET /api/inicio/rotina: nunca confiar cegamente no
  // empresaId da query string — precisa ser uma loja que este usuário pode
  // acessar.
  const empresasPermitidas = await getUserEmpresas(session.user.id, session.user.role);
  const empresa = empresasPermitidas.find((e) => e.id === empresaId);
  if (!empresa) {
    return NextResponse.json({ error: "Loja inválida ou sem permissão." }, { status: 403 });
  }

  const userId = session.user.id;
  const nomeUsuario = session.user.name ?? "";

  const itens = await loadRotinaProducao(empresaId, userId, empresa.name, nomeUsuario);

  return NextResponse.json({ itens });
}
