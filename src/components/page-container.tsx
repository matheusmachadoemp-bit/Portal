import { Topbar } from "@/components/topbar/topbar";
import { ReactNode } from "react";
import { getCurrentUserProfile } from "@/lib/user-profile";
import { resolveQuickActionGroups } from "@/components/topbar/resolve-quick-actions";
import { BackButton } from "@/components/ui/back-button";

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
  // Atalhos rápidos da barra superior: a permissão é checada aqui, no Server Component (mesmo
  // padrão do menu lateral, `sidebar.tsx`), e o resultado pronto desce via prop pro Topbar
  // (client) — nunca um fetch/Context no client pra isso. Mesmo resolvedor dos blocos da tela de
  // Início (ver `resolveQuickActionGroups`).
  const quickActionGroups = user
    ? await resolveQuickActionGroups({ userId: user.id, role: user.role, atalhosSetores: user.atalhosSetores })
    : [];

  return (
    <>
      <Topbar title={title} subtitle={subtitle} user={user} quickActionGroups={quickActionGroups} />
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
