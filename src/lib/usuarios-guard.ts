// Regra de "quem pode mexer em QUEM" da gestão de usuários (`PATCH`/`DELETE
// /api/usuarios/[id]`). Arquivo puro (sem Prisma, sem sessão) de propósito, para a decisão ser
// testável sem banco (ver `usuarios-guard.test.ts`) — a rota só busca o cargo do alvo e chama
// `canActOnTargetUser`.
//
// Por que existe: a rota só conferia o cargo de QUEM CHAMA (Administrador ou Gestor, mais a
// permissão `usuarios` do perfil) e nunca o cargo de QUEM ESTÁ SENDO EDITADO. Como o Gestor tem
// nível "Editar" em todos os módulos por padrão, um Gestor conseguia trocar a senha/e-mail de um
// Administrador (tomando a conta), desativá-lo, mexer nas permissões/lojas dele ou excluí-lo.

/** Único cargo que pode alterar/excluir um usuário Administrador. */
export const TARGET_ADMIN_ROLE = "ADMINISTRADOR";

export const ADMIN_TARGET_FORBIDDEN_MESSAGE =
  "Apenas um Administrador pode alterar ou excluir um usuário Administrador.";

/**
 * `true` se quem chama (`callerRole`) pode alterar/excluir o usuário alvo (`targetRole`).
 *
 * - Alvo Administrador: só um Administrador pode (inclusive editar a si mesmo ou outro
 *   Administrador, como já era). Qualquer outro cargo — Gestor incluso — é negado, e cargo
 *   desconhecido/vazio também (nega por padrão).
 * - Qualquer outro alvo: não muda nada em relação ao comportamento anterior (a decisão de quem
 *   pode ou não editar usuários continua sendo do cargo + permissão `usuarios` conferidos na rota).
 *
 * Aplica-se a TODOS os campos do corpo do PATCH (e-mail, senha, ativo, cargo, telefone, nome,
 * ficha de RH, permissões, lojas, perfil de permissão...) e ao DELETE — não existe campo "seguro"
 * para um não-Administrador mexer num Administrador.
 */
export function canActOnTargetUser(callerRole: string, targetRole: string): boolean {
  if (targetRole !== TARGET_ADMIN_ROLE) return true;
  return callerRole === TARGET_ADMIN_ROLE;
}
