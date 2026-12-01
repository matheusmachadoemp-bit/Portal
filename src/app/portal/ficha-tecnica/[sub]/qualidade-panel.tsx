"use client";

import { useMemo, useState, type ReactNode } from "react";
import { Settings2 } from "lucide-react";
import { Section, StatCard, Badge } from "@/components/ui/stat-card";
import { SortableCardGrid } from "@/components/ui/sortable-stat-cards";
import { Modal } from "@/components/ui/modal";
import { formatPercent } from "@/lib/calc";
import { cmvPercent, productTotalCost } from "@/lib/ficha";
import { differenceInCalendarDays } from "date-fns";

type ProductForQuality = {
  id: string;
  name: string;
  precoVenda: number;
  updatedAt: string;
  ingredients: {
    quantidadeUsada: number;
    percentualPerda: number;
    // `null` quando a linha referencia uma Receita em vez de um Insumo — ver `componentProduct`
    // abaixo e o comentário de `ProductIngredientForCalc` em @/lib/ficha. `productTotalCost`
    // (import abaixo) já sabe somar o custo das duas origens sozinho.
    ingredient: { precoAtual: number; quantidadeEmbalagem: number } | null;
    componentProduct?: {
      pesoFinal: number | null;
      ingredients: { quantidadeUsada: number; percentualPerda: number; ingredient: { precoAtual: number; quantidadeEmbalagem: number } | null }[];
    } | null;
  }[];
};

export function QualidadePanel({
  products,
  category,
  initialConfig,
  canEdit,
  cmvMedioCard,
}: {
  products: ProductForQuality[];
  category: string;
  initialConfig: { cmvMaximoPercent: number; diasDesatualizada: number };
  canEdit: boolean;
  /** Card "CMV médio — <categoria>", exibido como primeiro card do painel (no lugar do antigo "Fichas incompletas"). */
  cmvMedioCard: ReactNode;
}) {
  const [config, setConfig] = useState(initialConfig);
  const [showConfig, setShowConfig] = useState(false);
  const [form, setForm] = useState({ cmvMaximoPercent: String(initialConfig.cmvMaximoPercent), diasDesatualizada: String(initialConfig.diasDesatualizada) });
  const [openBucket, setOpenBucket] = useState<"cmvAlto" | "ok" | null>(null);

  const evaluated = useMemo(() => {
    const now = new Date();
    return products.map((p) => {
      const totalCost = productTotalCost(p.ingredients);
      const cmv = cmvPercent(totalCost, p.precoVenda);
      const daysSinceUpdate = differenceInCalendarDays(now, new Date(p.updatedAt));
      const desatualizada = daysSinceUpdate > config.diasDesatualizada;
      const cmvAlto = cmv > config.cmvMaximoPercent;
      return { ...p, cmv, desatualizada, cmvAlto, daysSinceUpdate };
    });
  }, [products, config]);

  const buckets = {
    cmvAlto: evaluated.filter((p) => p.cmvAlto),
    // "OK" = ficha com ingredientes e preço de venda, atualizada e com CMV dentro do padrão (ficha sem
    // ingredientes/preço tem CMV 0% e não deve contar como "OK" só por isso).
    ok: evaluated.filter((p) => !p.desatualizada && !p.cmvAlto && p.ingredients.length > 0 && p.precoVenda > 0),
  };

  const total = products.length;

  async function saveConfig() {
    const res = await fetch("/api/ficha-tecnica/qualidade", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category, cmvMaximoPercent: form.cmvMaximoPercent, diasDesatualizada: form.diasDesatualizada }),
    });
    if (res.ok) {
      setConfig({ cmvMaximoPercent: Number(form.cmvMaximoPercent), diasDesatualizada: Number(form.diasDesatualizada) });
      setShowConfig(false);
    }
  }

  // Sem produtos não há o que avaliar: só o card de CMV médio (que fica zerado), sem o painel.
  if (total === 0) return <div className="grid grid-cols-1 md:grid-cols-3 gap-4">{cmvMedioCard}</div>;

  return (
    <Section
      title="Painel de qualidade das fichas"
      action={
        canEdit ? (
          <button onClick={() => setShowConfig(true)} className="flex items-center gap-1.5 text-xs text-nord-gray hover:text-white">
            <Settings2 size={13} /> Configurar padrões
          </button>
        ) : undefined
      }
    >
      <SortableCardGrid
        storageKey="ficha-tecnica-qualidade-kpi-order"
        className="grid grid-cols-1 md:grid-cols-3 gap-4"
        items={[
          { key: "cmv-medio", content: cmvMedioCard },
          {
            key: "cmv-alto",
            content: (
              <button onClick={() => setOpenBucket("cmvAlto")} className="text-left w-full">
                <StatCard
                  label={`CMV acima do padrão (${formatPercent(config.cmvMaximoPercent, 0)})`}
                  value={`${buckets.cmvAlto.length} de ${total}`}
                  icon="TrendingUp"
                  color="#ef4444"
                />
              </button>
            ),
          },
          {
            key: "fichas-ok",
            content: (
              <button onClick={() => setOpenBucket("ok")} className="text-left w-full">
                <StatCard label="Fichas OK" value={`${buckets.ok.length} de ${total}`} icon="CheckCircle2" color="#22c55e" />
              </button>
            ),
          },
        ]}
      />

      <Modal
        open={!!openBucket}
        onClose={() => setOpenBucket(null)}
        title={
          openBucket === "cmvAlto" ? "CMV acima do padrão" : "Fichas OK"
        }
        widthClass="max-w-lg"
      >
        <div className="space-y-2">
          {openBucket &&
            buckets[openBucket].map((p) => (
              <div key={p.id} className="flex items-center justify-between text-sm border-b border-nord-border/60 pb-2 last:border-0">
                <span className="text-white">{p.name}</span>
                <div className="flex items-center gap-2">
                  <Badge tone={p.cmvAlto ? "danger" : "default"}>CMV {formatPercent(p.cmv)}</Badge>
                  {p.desatualizada && <Badge tone="warning">{p.daysSinceUpdate}d sem atualizar</Badge>}
                </div>
              </div>
            ))}
          {openBucket && buckets[openBucket].length === 0 && <p className="text-sm text-nord-gray text-center py-4">Nenhum produto nesta condição.</p>}
        </div>
      </Modal>

      <Modal open={showConfig} onClose={() => setShowConfig(false)} title="Configurar padrões de qualidade" widthClass="max-w-sm">
        <div className="space-y-3">
          <label className="block">
            <span className="block text-xs text-nord-gray mb-1">Dias para considerar desatualizada</span>
            <input
              type="number"
              value={form.diasDesatualizada}
              onChange={(e) => setForm({ ...form, diasDesatualizada: e.target.value })}
              className="input"
            />
          </label>
          <label className="block">
            <span className="block text-xs text-nord-gray mb-1">CMV máximo recomendado (%)</span>
            <input
              type="number"
              value={form.cmvMaximoPercent}
              onChange={(e) => setForm({ ...form, cmvMaximoPercent: e.target.value })}
              className="input"
            />
          </label>
          <button onClick={saveConfig} className="w-full bg-nord-blue hover:bg-nord-blue-light text-white text-sm font-medium rounded-lg py-2.5">
            Salvar
          </button>
        </div>
      </Modal>

    </Section>
  );
}
