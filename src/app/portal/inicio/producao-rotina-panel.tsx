"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { ListChecks, ClipboardCheck, ChefHat, PackageCheck, TriangleAlert, ArrowRight } from "lucide-react";
import { Section, Badge } from "@/components/ui/stat-card";
import { FormError } from "@/components/ui/modal";

// ---------------------------------------------------------------------------
// Card "Produção" da Tela de Início clássica (Tarefas + Checklist + Produção
// + Recebimento + Desperdício) — GET /api/inicio/rotina-producao?empresaId=X.
// Só renderizado quando `perms.producao` libera (ver `InicioClassico`, em
// src/app/portal/inicio/page.tsx). Mesmo padrão client-fetched do
// `RotinaPanel` (painel Gerencial, ./rotina-panel.tsx): sem parâmetro de
// período, sempre "agora" — só refaz a busca quando a loja ativa muda.
//
// Os mesmos ícones já usados para estas 5 subcategorias no menu lateral
// (ver prisma/seed.ts) — mantém a leitura visual consistente entre o menu e
// este card.
// ---------------------------------------------------------------------------

type RotinaProducaoItemKey = "tarefas" | "checklist" | "producao" | "recebimento" | "desperdicio";

type RotinaProducaoItem = {
  key: RotinaProducaoItemKey;
  label: string;
  quantidade: number;
  /**
   * `null` só em "desperdicio": é um log histórico de perdas já registradas,
   * não uma fila de trabalho — não existe "perda pendente", então esta linha
   * nunca mostra o mesmo badge de urgência das outras 4 (ver `isLog` abaixo).
   */
  temPendencia: boolean | null;
  atrasado: boolean;
  actionHref: string;
};

const ITEM_ICON: Record<RotinaProducaoItemKey, LucideIcon> = {
  tarefas: ListChecks,
  checklist: ClipboardCheck,
  producao: ChefHat,
  recebimento: PackageCheck,
  desperdicio: TriangleAlert,
};

// Ordem fixa (a mesma que a rota sempre devolve) — usada só para desenhar o
// skeleton de carregamento antes da resposta chegar.
const SKELETON_KEYS: RotinaProducaoItemKey[] = ["tarefas", "checklist", "producao", "recebimento", "desperdicio"];

function quantidadeDescricao(item: RotinaProducaoItem): string {
  if (item.key === "desperdicio") {
    return item.quantidade === 1 ? "1 registro hoje" : `${item.quantidade} registros hoje`;
  }
  if (item.quantidade === 0) return "Nenhuma pendência";
  return item.quantidade === 1 ? "1 pendente" : `${item.quantidade} pendentes`;
}

function RowSkeleton() {
  return (
    <div className="flex items-center gap-3 p-3 rounded-xl border border-nord-border animate-pulse">
      <div className="w-9 h-9 rounded-lg bg-white/5 shrink-0" />
      <div className="flex-1 space-y-2 py-0.5">
        <div className="h-3 w-24 bg-white/5 rounded" />
        <div className="h-2.5 w-16 bg-white/5 rounded" />
      </div>
      <div className="w-16 h-5 bg-white/5 rounded-full shrink-0" />
    </div>
  );
}

export function ProducaoRotinaPanel({ empresaId }: { empresaId: string }) {
  const [itens, setItens] = useState<RotinaProducaoItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/inicio/rotina-producao?empresaId=${encodeURIComponent(empresaId)}`);
      if (!res.ok) {
        // 403 pode acontecer se o acesso ao módulo "producao" mudar entre o
        // carregamento da página e esta busca (ex.: permissão revogada em
        // outra aba) — não é um erro para mostrar ao usuário, só não há mais
        // nada a exibir neste card (ver retorno `null` abaixo).
        setError(res.status === 403 ? null : "Não foi possível carregar o resumo de produção. Tente novamente em instantes.");
        setItens(null);
        return;
      }
      const data = await res.json();
      setItens(data.itens);
    } catch {
      setError("Não foi possível carregar o resumo de produção. Tente novamente em instantes.");
      setItens(null);
    } finally {
      setLoading(false);
    }
  }, [empresaId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- busca o resumo ao montar e sempre que a loja ativa muda
    load();
  }, [load]);

  // Terminou de carregar, não há itens e também não há erro para mostrar
  // (caso do 403 tratado acima) — nada a renderizar, sem quebrar a tela.
  if (!loading && itens === null && !error) return null;

  return (
    <Section
      title="Produção"
      action={loading && itens ? <span className="text-xs text-nord-gray animate-pulse">Atualizando...</span> : undefined}
    >
      <FormError message={error} />

      {itens === null ? (
        loading ? (
          <div className="space-y-2">
            {SKELETON_KEYS.map((key) => (
              <RowSkeleton key={key} />
            ))}
          </div>
        ) : null
      ) : (
        <div className="space-y-2">
          {itens.map((item) => {
            const Icon = ITEM_ICON[item.key];
            const isLog = item.key === "desperdicio";
            return (
              <Link
                key={item.key}
                href={item.actionHref}
                className="flex items-center gap-3 p-3 rounded-xl border border-nord-border hover:border-nord-blue/40 transition group"
              >
                <div
                  className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                    isLog ? "bg-white/5 text-nord-gray" : "bg-nord-blue/15 text-nord-blue-light"
                  }`}
                >
                  <Icon size={18} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-white font-medium truncate">{item.label}</p>
                  <p className="text-xs text-nord-gray mt-0.5">{quantidadeDescricao(item)}</p>
                </div>
                {/* Desperdício nunca mostra badge de urgência — é só um log histórico, sem "pendente"/"atrasado" possível. */}
                {!isLog &&
                  (item.atrasado ? (
                    <Badge tone="danger">Atrasado</Badge>
                  ) : item.temPendencia ? (
                    <Badge tone="warning">Pendente</Badge>
                  ) : (
                    <Badge tone="success">Em dia</Badge>
                  ))}
                <ArrowRight size={14} className="text-nord-gray shrink-0 group-hover:translate-x-0.5 transition" />
              </Link>
            );
          })}
        </div>
      )}
    </Section>
  );
}
