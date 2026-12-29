"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Ellipsis, Zap } from "lucide-react";
import { DynamicIcon } from "@/components/dynamic-icon";
import type { QuickActionGroup } from "./quick-actions";

const PANEL_WIDTH = 256;
const PANEL_MARGIN = 8;
/** A partir de `xl` a barra mostra no máximo este número de botões de atalho no total. Com mais
 *  atalhos que isso, vira (este número - 1) ícones + 1 botão "Mais" que abre o painel completo. */
const XL_MAX_BUTTONS = 3;

type Anchor = "menu" | "more";
type PanelPos = { top: number; left: number; width: number; maxHeight: number };

/**
 * Visual de destaque dos atalhos rápidos: botão azul PREENCHIDO (cor de marca do Design System,
 * `bg-nord-blue` -> `hover:bg-nord-blue-light`, ícone/texto brancos) — de propósito mais forte que
 * o botão "Bugs e Melhorias" do centro da barra (`topbar.tsx`), que é azul só no texto/ícone com
 * fundo translúcido no hover. Pedido do Matheus (uso no tablet): o funcionário precisa achar o
 * atalho de bate-pronto, e um ícone cinza de 32px passava despercebido. O anel de foco branco
 * (`focus-visible`) só aparece para quem navega pelo teclado.
 */
const HIGHLIGHT_CLASSES =
  "bg-nord-blue hover:bg-nord-blue-light active:bg-nord-blue text-white shadow-md shadow-nord-blue/25 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

/**
 * Atalhos rápidos da pessoa logada (ver `quick-actions.ts`) — recebidos já resolvidos via prop,
 * AGRUPADOS por pacote (ex.: "Produção", "Financeiro / RH"), calculados e filtrados por
 * permissão no servidor (`resolveQuickActionGroups`, chamado por `PageContainer`). Atalho é só
 * navegação: nada aqui autoriza nada. Três formatos, mesma lista:
 *
 * - `xl:` (1280px) pra cima, até 3 atalhos no total: um ícone azul por atalho, lado a lado
 *   (40x40px, alvo de toque confortável pro tablet deitado), com tooltip (`title`/`aria-label`).
 * - `xl:` pra cima, MAIS de 3 atalhos (ex.: pacote Financeiro / RH, com 6): 2 ícones azuis + um
 *   botão "Mais" (reticências, 40x40px, mesmo estilo) que abre o MESMO painel completo abaixo,
 *   ancorado nele. Nunca passa de 3 botões na barra, pra não apertar o cabeçalho.
 * - abaixo de `xl` (celular, tablet em pé e tablet deitado de 1024 a 1279px): os ícones
 *   individuais apertariam o cabeçalho (título + menu + sino + relógio + avatar já disputam o
 *   pouco espaço — ver comentário em `topbar.tsx`), então colapsam num único botão azul de 44px
 *   de altura "Atalhos rápidos" que abre o painel com ícone + texto de cada atalho (mesmo padrão
 *   de painel em portal já usado por `NotificationBell`/`UserMenu` — texto sempre visível aqui,
 *   já que num touchscreen não existe hover pra mostrar tooltip). O botão tem o TEXTO "Atalhos
 *   rápidos" ao lado do ícone só de `md` (768px) até antes de `lg` (1024px) — tablet em pé; em
 *   celular (< `md`) e de `lg` pra cima mostra só o ícone, pelo motivo abaixo.
 *
 * O painel (256px de largura, ancorado no botão que o abriu, rolagem interna se a tela for
 * baixa) mostra um cabeçalho por pacote quando a pessoa tem 2 ou mais pacotes, e fecha com Esc,
 * clique fora ou clique num atalho.
 *
 * Por que o texto só entre `md` e `lg` (medido ao vivo em 360, 390, 640, 744, 768, 810, 820, 834,
 * 1024, 1180, 1194, 1280, 1366 e 1440px): o grupo direito do cabeçalho (`topbar.tsx`) tem `max-w`
 * calibrado pra nunca encostar no botão central "Bugs e Melhorias". Em 768px esse limite é de
 * 328px: o botão com texto (158px) + sino (32) + relógio (65) + avatar (34) + espaços (24) somam
 * 313px — cabe, mas só sem a busca (que por isso some nessa faixa, ver `topbar.tsx`). De `lg` pra
 * cima o menu lateral permanente ocupa 288px, e em 1024px o limite do grupo cai pra 244px — o
 * botão com texto (+114px sobre a versão só-ícone) estouraria; fica só o ícone (44x44, soma
 * 199px). A partir de `xl` voltam os ícones individuais acima.
 */
export function QuickActionsMenu({ groups }: { groups: QuickActionGroup[] }) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<Anchor>("menu");
  const [panelPos, setPanelPos] = useState<PanelPos | null>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  const actions = groups.flatMap((g) => g.actions);
  const collapseOnXl = actions.length > XL_MAX_BUTTONS;
  const xlIconActions = collapseOnXl ? actions.slice(0, XL_MAX_BUTTONS - 1) : actions;

  // Os dois botões que abrem o painel nunca aparecem juntos (um é `xl:hidden`, o outro só existe
  // de `xl` pra cima) — devolve o que está visível agora, preferindo o que abriu o painel. Se a
  // janela mudar de tamanho com o painel aberto (ex.: girar o tablet), o painel passa a ancorar
  // no botão que ficou visível.
  const visibleAnchorButton = useCallback((preferred: Anchor): HTMLButtonElement | null => {
    const order = preferred === "more" ? [moreBtnRef, menuBtnRef] : [menuBtnRef, moreBtnRef];
    for (const ref of order) {
      const el = ref.current;
      if (el && el.getBoundingClientRect().width > 0) return el;
    }
    return null;
  }, []);

  const computePanelPos = useCallback(
    (preferred: Anchor): boolean => {
      const el = visibleAnchorButton(preferred);
      if (!el) return false;
      const rect = el.getBoundingClientRect();
      const width = Math.min(PANEL_WIDTH, window.innerWidth - PANEL_MARGIN * 2);
      const left = Math.min(Math.max(PANEL_MARGIN, rect.right - width), window.innerWidth - width - PANEL_MARGIN);
      const top = rect.bottom + 4;
      setPanelPos({ top, left, width, maxHeight: Math.max(160, window.innerHeight - top - PANEL_MARGIN) });
      return true;
    },
    [visibleAnchorButton]
  );

  function toggle(from: Anchor) {
    if (open) {
      setOpen(false);
      return;
    }
    setAnchor(from);
    if (computePanelPos(from)) setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    function onResize() {
      if (!computePanelPos(anchor)) setOpen(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      setOpen(false);
      visibleAnchorButton(anchor)?.focus();
    }
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, anchor, computePanelPos, visibleAnchorButton]);

  if (actions.length === 0) return null;

  const showGroupHeaders = groups.length >= 2;

  return (
    <>
      {/* Ícones individuais — só a partir de `xl` (telas com espaço de sobra de verdade, ver
          comentário acima do motivo deste breakpoint). Mesmo azul de destaque do botão único.
          Com mais de 3 atalhos: 2 ícones + "Mais" (abre o mesmo painel completo). */}
      <div className="hidden xl:flex items-center gap-1.5 shrink-0">
        {xlIconActions.map((action) => (
          <Link
            key={action.key}
            href={action.href}
            title={action.label}
            aria-label={action.label}
            className={`w-10 h-10 rounded-lg flex items-center justify-center ${HIGHLIGHT_CLASSES}`}
          >
            <DynamicIcon name={action.icon} size={19} />
          </Link>
        ))}
        {collapseOnXl && (
          <button
            ref={moreBtnRef}
            type="button"
            onClick={() => toggle("more")}
            aria-label="Mais atalhos"
            aria-expanded={open}
            aria-controls={open ? panelId : undefined}
            title="Mais atalhos"
            className={`w-10 h-10 rounded-lg flex items-center justify-center ${HIGHLIGHT_CLASSES}`}
          >
            <Ellipsis size={20} />
          </button>
        )}
      </div>

      {/* Menu suspenso único — celular, tablet e notebook pequeno (abaixo de `xl`). Botão de 44px
          de altura (alvo de toque confortável); `w-11` = quadrado só com o ícone (celular e
          `lg`..`xl`), `md:w-auto md:px-3` = pílula com o texto ao lado (tablet em pé), voltando
          a quadrado em `lg:w-11 lg:px-0` — ver comentário acima. */}
      <div className="xl:hidden relative shrink-0">
        <button
          ref={menuBtnRef}
          type="button"
          onClick={() => toggle("menu")}
          aria-label="Atalhos rápidos"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          title="Atalhos rápidos"
          className={`h-11 w-11 md:w-auto md:px-3 lg:w-11 lg:px-0 rounded-lg flex items-center justify-center gap-2 ${HIGHLIGHT_CLASSES}`}
        >
          <Zap size={20} className="shrink-0 fill-current" />
          <span className="hidden md:inline lg:hidden text-sm font-semibold whitespace-nowrap">Atalhos rápidos</span>
        </button>
      </div>

      {open &&
        panelPos &&
        createPortal(
          <>
            <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
            <nav
              id={panelId}
              aria-label="Atalhos rápidos"
              className="fixed z-50 nord-card bg-nord-card shadow-xl py-1.5 overflow-y-auto nord-scrollbar overscroll-contain"
              style={{ top: panelPos.top, left: panelPos.left, width: panelPos.width, maxHeight: panelPos.maxHeight }}
            >
              <p className="px-3 py-1.5 text-[11px] font-medium uppercase tracking-wide text-nord-gray">
                Atalhos rápidos
              </p>
              {groups.map((group, index) => (
                <div key={group.key} className={index > 0 ? "mt-1 pt-1 border-t border-nord-border" : undefined}>
                  {showGroupHeaders && (
                    <p className="px-3 pt-1.5 pb-1 text-[11px] font-semibold uppercase tracking-wide text-nord-blue-light">
                      {group.label}
                    </p>
                  )}
                  {group.actions.map((action) => (
                    <Link
                      key={action.key}
                      href={action.href}
                      title={action.label}
                      onClick={() => setOpen(false)}
                      className="flex items-center gap-2.5 px-3 min-h-11 xl:min-h-10 text-sm text-white hover:bg-white/5 focus-visible:bg-white/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-nord-blue-light transition"
                    >
                      <DynamicIcon name={action.icon} size={16} className="text-nord-blue-light shrink-0" />
                      <span className="truncate">{action.label}</span>
                    </Link>
                  ))}
                </div>
              ))}
            </nav>
          </>,
          document.body
        )}
    </>
  );
}
