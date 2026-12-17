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
 * Atalhos rápidos do setor do usuário logado (ver `quick-actions.ts`) — recebidos já
 * resolvidos via prop (calculados no servidor, dentro de `PageContainer`). Dois formatos,
 * mesma lista:
 *
 * - `xl:` pra cima: um ícone por atalho, lado a lado, com tooltip (`title`/`aria-label`).
 * - abaixo de `xl` (celular, tablet e até notebook pequeno): os 3 ícones juntos apertariam o
 *   cabeçalho (título + menu + sino + avatar já disputam o pouco espaço — ver comentário em
 *   `topbar.tsx`), então colapsam num único botão "Atalhos rápidos" que abre um menu com
 *   ícone + texto de cada atalho (mesmo padrão de painel em portal já usado por
 *   `NotificationBell`/`UserMenu` — texto sempre visível aqui, já que num touchscreen não
 *   existe hover pra mostrar tooltip).
 *
 * Por que `xl` (1280px) e não `sm`/`lg`: o grupo direito do cabeçalho (`topbar.tsx`) já tem
 * um `max-w` calibrado para caber exatamente sino + busca + relógio + avatar dentro da metade
 * da largura disponível (ver comentário lá) — testado ao vivo, a combinação mais apertada
 * (saudação longa da Tela de Início Gerencial, ex. "Bem-vindo(a) de volta, Gerente", + 1024px
 * de largura) já usa 100% dessa margem SEM nenhum atalho novo. Acrescentar os 3 ícones lado a
 * lado nessa mesma faixa (`sm`/`md`/`lg`) estourava o cabeçalho (confirmado ao vivo: o avatar
 * chegava a ficar cortado na borda da tela em 1024px). Um único botão (mesma largura do botão
 * de notificações) cabe em qualquer largura que já comportava o cabeçalho antes desta tarefa;
 * só a partir de `xl` (telas de sobra real) os 3 ícones individuais aparecem com segurança.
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
          comentário acima do motivo deste breakpoint). */}
      <div className="hidden xl:flex items-center gap-1 shrink-0">
        {actions.map((action) => (
          <Link
            key={action.key}
            href={action.href}
            title={action.label}
            aria-label={action.label}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-nord-gray hover:text-white hover:bg-white/5 transition"
          >
            <DynamicIcon name={action.icon} size={17} />
          </Link>
        ))}
      </div>

      {/* Menu suspenso único — celular, tablet e notebook pequeno (abaixo de `xl`). */}
      <div className="xl:hidden relative shrink-0">
        <button
          ref={btnRef}
          onClick={toggleOpen}
          aria-label="Atalhos rápidos"
          title="Atalhos rápidos"
          className="w-8 h-8 rounded-lg flex items-center justify-center text-nord-gray hover:text-white hover:bg-white/5 transition"
        >
          <Zap size={17} />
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
