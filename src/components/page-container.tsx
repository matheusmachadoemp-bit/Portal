import { Topbar } from "@/components/topbar/topbar";
import { ReactNode } from "react";
import { getCurrentUserProfile } from "@/lib/user-profile";
import { hasModulePermission } from "@/lib/authz";
import { QUICK_ACTION_SETS, type QuickAction } from "@/components/topbar/quick-actions";
import { BackButton } from "@/components/ui/back-button";

/**
 * Resolve, pro usuário logado, quais "conjuntos de atalhos rápidos" (ver
 * `@/components/topbar/quick-actions`) aparecem na Topbar — mesmo padrão já usado pelo menu
 * lateral (`sidebar.tsx`): a permissão é checada aqui, no Server Component, e o resultado
 * pronto desce via prop pro Topbar (client), nunca um fetch/Context no client pra isso.
 */
async function resolveQuickActions(userId: string | undefined): Promise<QuickAction[]> {
  if (!userId) return [];
  const sets = await Promise.all(
    QUICK_ACTION_SETS.map(async (set) => ((await hasModulePermission(userId, set.moduleKey, "canView")) ? set.actions : []))
  );
  return sets.flat();
}

export async function PageContainer({
  title,
  subtitle,
  backHref,
  backLabel,
  children,
}: {
  title: string;
  subtitle?: string;
  backHref?: string;
  backLabel?: string;
  children: ReactNode;
}) {
  const user = await getCurrentUserProfile();
  const quickActions = await resolveQuickActions(user?.id);

  return (
    <>
      <Topbar title={title} subtitle={subtitle} user={user} quickActions={quickActions} />
      {/* `id`/`tabIndex={-1}` são o alvo do skip link ("Pular para o
          conteúdo") renderizado em `src/app/portal/layout.tsx`: permitem
          mover o foco pra cá via `href="#main-content"` mesmo este `<main>`
          não sendo naturalmente focável. `outline-none` só tira o contorno
          padrão do navegador ao redor do container inteiro quando o foco
          chega por aqui — o link em si já mostra o próprio indicador visual
          de foco antes de ser ativado. */}
      <main
        id="main-content"
        tabIndex={-1}
        className="flex-1 p-6 space-y-6 max-w-[1600px] w-full mx-auto outline-none"
      >
        {backHref && <BackButton href={backHref} label={backLabel} />}
        {children}
      </main>
    </>
  );
}
