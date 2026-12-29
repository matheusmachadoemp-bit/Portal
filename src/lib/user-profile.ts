import { auth } from "@/auth";
import { readAtalhosSetores } from "@/lib/atalhos-setores";

/**
 * Retorna o perfil do usuário logado a partir da sessão (JWT), sem consultar
 * o banco — usado pelo menu de perfil no topo da tela, que é renderizado em
 * praticamente toda navegação, então uma consulta extra aqui pesa no tempo
 * de carregamento de todo o portal. Nome/e-mail/cargo/foto ficam gravados no
 * token no login (ver `auth.ts`/`auth.config.ts`) e só atualizam na próxima
 * vez que o usuário entrar de novo (ou a cada 8h, quando a sessão expira) —
 * uma pequena defasagem aceitável em troca de não bater no banco a cada
 * clique no menu. Não lança erro quando não há sessão: retorna `null`.
 *
 * `atalhosSetores`: pacotes de atalhos rápidos da pessoa (`User.atalhosSetores`, só NAVEGAÇÃO —
 * nunca autoriza nada, ver `@/lib/atalhos-setores`). Diferente de nome/e-mail, vem fresco do
 * banco em toda requisição: o callback `jwt` de `src/auth.ts` já consulta o usuário a cada
 * `auth()` (para `active`/`role`/`avatarUrl`) e regrava este campo no token na mesma consulta —
 * então uma mudança feita na tela de Usuários vale na requisição seguinte, sem sair e entrar.
 * `[]` quando a pessoa não tem nenhum pacote definido (= comportamento padrão).
 */
export async function getCurrentUserProfile(): Promise<{
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  role: string;
  atalhosSetores: string[];
} | null> {
  const session = await auth();
  if (!session?.user?.id) return null;

  return {
    id: session.user.id,
    name: session.user.name ?? "",
    email: session.user.email ?? "",
    avatarUrl: session.user.avatarUrl,
    role: session.user.role,
    atalhosSetores: readAtalhosSetores(session.user.atalhosSetores),
  };
}
