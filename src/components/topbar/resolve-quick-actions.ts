import { hasModulePermission } from "@/lib/authz";
import { buildQuickActionGroups } from "./build-quick-action-groups";
import type { QuickActionGroup } from "./quick-actions";

/**
 * Resolvedor ÚNICO dos atalhos rápidos da pessoa logada — usado tanto pela barra superior
 * (`PageContainer` -> `Topbar`) quanto pelos blocos da tela de Início
 * (`src/app/portal/inicio/atalhos-rapidos-inicio.tsx`), para as duas telas nunca divergirem.
 *
 * Roda SEMPRE no servidor (Server Component): a permissão é checada aqui e só o que a pessoa de fato
 * consegue abrir desce pro navegador — mesmo padrão do menu lateral (`sidebar.tsx`). Nenhuma consulta
 * nova ao banco para os pacotes: `atalhosSetores` e `role` já vêm de `getCurrentUserProfile()`
 * (`@/lib/user-profile`), e `hasModulePermission` é memoizado por requisição (`@/lib/authz`), então
 * chamar nos dois lugares da mesma página não repete a ida ao banco.
 *
 * Atalho é SÓ NAVEGAÇÃO: este resolvedor nunca autoriza nada (quem protege cada tela é a própria
 * página). Regras e catálogo em `quick-actions.ts`; lógica pura (testada) em `build-quick-action-groups.ts`.
 */
export async function resolveQuickActionGroups(viewer: {
  userId: string;
  role: string;
  atalhosSetores: unknown;
}): Promise<QuickActionGroup[]> {
  return buildQuickActionGroups({ role: viewer.role, atalhosSetores: viewer.atalhosSetores }, (moduleKey) =>
    hasModulePermission(viewer.userId, moduleKey, "canView")
  );
}
