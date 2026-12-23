"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Zap } from "lucide-react";
import { DynamicIcon } from "@/components/dynamic-icon";
import type { QuickAction } from "./quick-actions";

const PANEL_WIDTH = 220;
const PANEL_MARGIN = 8;

/**
 * Visual de destaque dos atalhos rápidos: botão azul PREENCHIDO (cor de marca do Design System,
 * `bg-nord-blue` -> `hover:bg-nord-blue-light`, ícone/texto brancos) — de propósito mais forte que
 * o botão "Bugs e Melhorias" do centro da barra (`topbar.tsx`), que é azul só no texto/ícone com
 * fundo translúcido no hover. Pedido do Matheus (uso no tablet): o funcionário precisa achar o
 * atalho de bate-pronto, e um ícone cinza de 32px passava despercebido.
 */
const HIGHLIGHT_CLASSES =
  "bg-nord-blue hover:bg-nord-blue-light active:bg-nord-blue text-white shadow-md shadow-nord-blue/25 transition";

/**
 * Atalhos rápidos do setor do usuário logado (ver `quick-actions.ts`) — recebidos já
 * resolvidos via prop (calculados no servidor, dentro de `PageContainer`). Dois formatos,
 * mesma lista:
 *
 * - `xl:` (1280px) pra cima: um ícone azul por atalho, lado a lado (40x40px, alvo de toque
 *   confortável pro tablet deitado), com tooltip (`title`/`aria-label`).
 * - abaixo de `xl` (celular, tablet em pé e tablet deitado de 1024 a 1279px): os ícones
 *   individuais apertariam o cabeçalho (título + menu + sino + relógio + avatar já disputam o
 *   pouco espaço — ver comentário em `topbar.tsx`), então colapsam num único botão azul de 44px
 *   de altura "Atalhos rápidos" que abre um menu com ícone + texto de cada atalho (mesmo padrão
 *   de painel em portal já usado por `NotificationBell`/`UserMenu` — texto sempre visível aqui,
 *   já que num touchscreen não existe hover pra mostrar tooltip). O botão tem o TEXTO "Atalhos
 *   rápidos" ao lado do ícone só de `md` (768px) até antes de `lg` (1024px) — tablet em pé; em
 *   celular (< `md`) e de `lg` pra cima mostra só o ícone, pelo motivo abaixo.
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
export function QuickActionsMenu({ actions }: { actions: QuickAction[] }) {
  const [open, setOpen] = useState(false);
  const [panelPos, setPanelPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  function computePanelPos() {
    const rect = btnRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(PANEL_WIDTH, window.innerWidth - PANEL_MARGIN * 2);
    const left = Math.min(Math.max(PANEL_MARGIN, rect.right - width), window.innerWidth - width - PANEL_MARGIN);
    const top = rect.bottom + 4;
    setPanelPos({ top, left });
  }

  function toggleOpen() {
    setOpen((v) => {
      const next = !v;
      if (next) computePanelPos();
      return next;
    });
  }

  useEffect(() => {
    if (!open) return;
    function onResize() {
      computePanelPos();
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [open]);

  if (actions.length === 0) return null;

  return (
    <>
      {/* Ícones individuais — só a partir de `xl` (telas com espaço de sobra de verdade, ver
          comentário acima do motivo deste breakpoint). Mesmo azul de destaque do botão único. */}
      <div className="hidden xl:flex items-center gap-1.5 shrink-0">
        {actions.map((action) => (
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
      </div>

      {/* Menu suspenso único — celular, tablet e notebook pequeno (abaixo de `xl`). Botão de 44px
          de altura (alvo de toque confortável); `w-11` = quadrado só com o ícone (celular e
          `lg`..`xl`), `md:w-auto md:px-3` = pílula com o texto ao lado (tablet em pé), voltando
          a quadrado em `lg:w-11 lg:px-0` — ver comentário acima. */}
      <div className="xl:hidden relative shrink-0">
        <button
          ref={btnRef}
          onClick={toggleOpen}
          aria-label="Atalhos rápidos"
          aria-expanded={open}
          title="Atalhos rápidos"
          className={`h-11 w-11 md:w-auto md:px-3 lg:w-11 lg:px-0 rounded-lg flex items-center justify-center gap-2 ${HIGHLIGHT_CLASSES}`}
        >
          <Zap size={20} className="shrink-0 fill-current" />
          <span className="hidden md:inline lg:hidden text-sm font-semibold whitespace-nowrap">Atalhos rápidos</span>
        </button>

        {open &&
          panelPos &&
          createPortal(
            <>
              <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
              <div
                className="fixed z-50 nord-card bg-nord-card shadow-xl py-1.5"
                style={{ top: panelPos.top, left: panelPos.left, width: Math.min(PANEL_WIDTH, window.innerWidth - PANEL_MARGIN * 2) }}
              >
                <div className="px-3 py-1.5">
                  <p className="text-[10px] uppercase tracking-wide text-nord-gray/70">Atalhos rápidos</p>
                </div>
                {actions.map((action) => (
                  <Link
                    key={action.key}
                    href={action.href}
                    onClick={() => setOpen(false)}
                    className="flex items-center gap-2.5 px-3 py-2 text-sm text-white hover:bg-white/5 transition"
                  >
                    <DynamicIcon name={action.icon} size={16} className="text-nord-blue-light shrink-0" />
                    {action.label}
                  </Link>
                ))}
              </div>
            </>,
            document.body
          )}
      </div>
    </>
  );
}
