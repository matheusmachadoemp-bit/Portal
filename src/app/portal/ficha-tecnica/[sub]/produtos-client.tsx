"use client";

import { useEffect, useMemo, useState } from "react";
import Image from "next/image";
import { Plus, Pencil, Trash2, X, GripVertical, ImagePlus, AlertTriangle, Search, FlaskConical } from "lucide-react";
import { upload } from "@vercel/blob/client";
import { sanitizeFileName } from "@/lib/upload";
import { DndContext, DragEndEvent, closestCenter } from "@dnd-kit/core";
import { useDndSensors } from "@/lib/use-dnd-sensors";
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Section, Badge } from "@/components/ui/stat-card";
import { Modal, ConfirmDialog, FormError } from "@/components/ui/modal";
import { formatCurrency, formatPercent } from "@/lib/calc";
import {
  cmvPercent,
  ingredientCostPerUnit,
  lucroIfoodEstimado,
  margemContribuicao,
  precoIfoodSugerido,
  productTotalCost,
  receitaCostPerUnit,
} from "@/lib/ficha";
import { normalizeProductName } from "@/lib/ficha-nome";
import { differenceInCalendarDays } from "date-fns";

/** Mesmo critério do painel de qualidade (bucket "Desatualizadas" removido dali): ficha sem edição há mais de 90 dias. */
const DIAS_DESATUALIZADA = 90;

type IngredientOption = {
  id: string;
  name: string;
  unidade: string;
  precoAtual: number;
  quantidadeEmbalagem: number;
};

/**
 * Receita (semi-preparado, categoria `Product.category === "RECEITA"`) disponível para ser usada
 * como ingrediente de QUALQUER outro produto. `custoPorUnidade` é sempre o custo de 1 unidade de
 * `unidadeRendimento` (ex.: R$/kg) — já calculado (via `receitaCostPerUnit`, @/lib/ficha), nunca
 * recalculado aqui a partir de zero pra esta tela não precisar reimplementar o rateio.
 */
type ComponentProductOption = {
  id: string;
  name: string;
  pesoFinal: number | null;
  unidadeRendimento: string | null;
  custoPorUnidade: number;
};

/** Forma mínima de um produto RECEITA devolvido por `GET /api/ficha-tecnica/produtos?category=RECEITA`. */
type RawReceitaProduct = {
  id: string;
  name: string;
  pesoFinal: number | null;
  unidadeRendimento: string | null;
  ingredients: {
    quantidadeUsada: number;
    percentualPerda: number;
    ingredient: { precoAtual: number; quantidadeEmbalagem: number } | null;
  }[];
};

type ProductDTO = {
  id: string;
  name: string;
  code: string;
  category: string;
  photoUrl: string | null;
  taxaIfood: number | null;
  description: string | null;
  rendimento: string | null;
  tamanho: string | null;
  pesoFinal: number | null;
  /** Só relevante pra categoria RECEITA (unidade do rendimento, ex. "kg") — `null` nas demais. */
  unidadeRendimento: string | null;
  precoVenda: number;
  modoPreparo: string | null;
  tempoPreparo: number | null;
  validade: string | null;
  responsavel: string | null;
  updatedAt: string;
  ingredients: {
    id: string;
    quantidadeUsada: number;
    percentualPerda: number;
    /** Diz qual dos dois campos abaixo está preenchido, sem precisar adivinhar (ver page.tsx). */
    kind: "INSUMO" | "RECEITA";
    ingredient: IngredientOption | null;
    componentProduct: (ComponentProductOption & {
      ingredients: { quantidadeUsada: number; percentualPerda: number; ingredient: { precoAtual: number; quantidadeEmbalagem: number } | null }[];
    }) | null;
    componentProductId: string | null;
  }[];
};

type IngredientLine = {
  key: string;
  /** Qual dos dois seletores esta linha está usando — decide se `ingredientId` ou
   * `componentProductId` é o que vale (o outro fica vazio, nunca os dois preenchidos). */
  kind: "INSUMO" | "RECEITA";
  ingredientId: string;
  componentProductId: string;
  quantidadeUsada: string;
  percentualPerda: string;
};

/** Junta as Receitas já conhecidas (vindas dos próprios produtos carregados) num mapa por id —
 * usado para ter algo pra exibir/calcular ANTES da lista completa (`GET .../produtos?category=
 * RECEITA`) terminar de carregar, e como fallback se essa busca falhar. */
function collectComponentOptions(products: ProductDTO[]): ComponentProductOption[] {
  const map = new Map<string, ComponentProductOption>();
  for (const p of products) {
    for (const pi of p.ingredients) {
      if (pi.kind === "RECEITA" && pi.componentProduct) {
        map.set(pi.componentProduct.id, {
          id: pi.componentProduct.id,
          name: pi.componentProduct.name,
          pesoFinal: pi.componentProduct.pesoFinal,
          unidadeRendimento: pi.componentProduct.unidadeRendimento,
          custoPorUnidade: pi.componentProduct.custoPorUnidade,
        });
      }
    }
  }
  return [...map.values()];
}

function toComponentOption(raw: RawReceitaProduct): ComponentProductOption {
  return {
    id: raw.id,
    name: raw.name,
    pesoFinal: raw.pesoFinal,
    unidadeRendimento: raw.unidadeRendimento,
    custoPorUnidade: receitaCostPerUnit({ pesoFinal: raw.pesoFinal, ingredients: raw.ingredients }),
  };
}

/**
 * Forma "crua" de um `ProductIngredient` como `GET /api/ficha-tecnica/produtos` devolve (sem a
 * normalização feita em `[sub]/page.tsx` pra carga inicial da página — `kind`/`custoPorUnidade`
 * calculado) — usada só por `refresh()` (chamada depois de criar/editar/excluir um produto, sem
 * recarregar a página inteira). `normalizeProduct` abaixo deixa no mesmo formato de `ProductDTO`.
 */
type RawProductIngredient = {
  id: string;
  quantidadeUsada: number;
  percentualPerda: number;
  ingredientId: string | null;
  ingredient: IngredientOption | null;
  componentProductId: string | null;
  componentProduct: {
    id: string;
    name: string;
    pesoFinal: number | null;
    unidadeRendimento: string | null;
    ingredients: { quantidadeUsada: number; percentualPerda: number; ingredient: { precoAtual: number; quantidadeEmbalagem: number } | null }[];
  } | null;
};

type RawProduct = Omit<ProductDTO, "ingredients"> & { ingredients: RawProductIngredient[] };

function normalizeProduct(raw: RawProduct): ProductDTO {
  return {
    ...raw,
    ingredients: raw.ingredients.map((pi) => ({
      id: pi.id,
      quantidadeUsada: pi.quantidadeUsada,
      percentualPerda: pi.percentualPerda,
      kind: pi.ingredientId ? "INSUMO" : "RECEITA",
      ingredient: pi.ingredient,
      componentProductId: pi.componentProductId,
      componentProduct: pi.componentProduct
        ? {
            id: pi.componentProduct.id,
            name: pi.componentProduct.name,
            pesoFinal: pi.componentProduct.pesoFinal,
            unidadeRendimento: pi.componentProduct.unidadeRendimento,
            custoPorUnidade: receitaCostPerUnit({ pesoFinal: pi.componentProduct.pesoFinal, ingredients: pi.componentProduct.ingredients }),
            ingredients: pi.componentProduct.ingredients,
          }
        : null,
    })),
  };
}

/**
 * Custo de UMA linha de ingrediente: quantidade na unidade do insumo × preço de 1 unidade × (1 + perda).
 * Mesma fórmula do servidor (`productIngredientCost` em @/lib/ficha — `precoAtual` já é o preço de 1
 * `unidade`, ver `ingredientCostPerUnit` em @/lib/estoque). A coluna "Custo" de cada linha e o
 * "Custo total" usam esta função: a soma das linhas bate com o total (a diferença de 1 centavo que
 * às vezes aparece vem só do arredondamento de EXIBIÇÃO de cada linha; o total soma sem arredondar,
 * igual ao servidor e ao CMV).
 */
/** Preço de 1 unidade do insumo: com até 4 casas quando é baixo (0,0329/g), senão o R$ normal (32,90/kg). */
function formatUnitPrice(price: number): string {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(price);
}

/** Mesma fórmula do servidor (`productIngredientCost` em @/lib/ficha) pras duas origens possíveis
 * de custo de uma linha: preço por unidade do Insumo OU `custoPorUnidade` da Receita escolhida. */
function lineCost(line: IngredientLine, ing: IngredientOption | undefined, receita: ComponentProductOption | undefined): number {
  const perda = 1 + (Number(line.percentualPerda) || 0) / 100;
  if (line.kind === "RECEITA") {
    if (!receita) return 0;
    return receita.custoPorUnidade * (Number(line.quantidadeUsada) || 0) * perda;
  }
  if (!ing) return 0;
  return ingredientCostPerUnit(ing) * (Number(line.quantidadeUsada) || 0) * perda;
}

// Sugestões de unidade de rendimento mais comuns pra uma Receita (semi-preparado) — mesmo padrão
// de select + "Outro (digitar)" já usado pra "Unidade de medida" do Insumo (ver insumos-client.tsx).
const UNIDADE_RENDIMENTO_SUGESTOES = ["kg", "g", "l", "ml", "un"];
const UNIDADE_RENDIMENTO_OUTRO = "__outro__";

const emptyForm = {
  name: "",
  code: "",
  category: "",
  photoUrl: "",
  taxaIfood: "",
  description: "",
  rendimento: "",
  tamanho: "",
  pesoFinal: "",
  unidadeRendimento: "",
  precoVenda: "",
  modoPreparo: "",
  tempoPreparo: "",
  validade: "",
  responsavel: "",
};

function newLineKey() {
  return Math.random().toString(36).slice(2);
}

const INSUMO_PREFIX = "ing:";
const RECEITA_PREFIX = "rec:";

/** Valor do `<select>` combinado (Insumos + Receitas) de uma linha — ver `IngredientRow`. */
function lineSelectValue(line: IngredientLine): string {
  return line.kind === "RECEITA" ? `${RECEITA_PREFIX}${line.componentProductId}` : `${INSUMO_PREFIX}${line.ingredientId}`;
}

export function ProdutosClient({
  initialProducts,
  ingredientOptions,
  category,
  categoryOptions,
  canCreate = true,
  isGrupoNordMode = true,
  taxaIfoodPadrao,
}: {
  initialProducts: ProductDTO[];
  ingredientOptions: IngredientOption[];
  category: string;
  /** Categorias que o dropdown "Categoria" do formulário pode oferecer — já filtradas pela loja
   * ativa (ver cálculo em `[sub]/page.tsx`, a partir de `FICHA_TECNICA_SUB_MAP`). Nunca inclui
   * categoria de uma loja diferente da atual. */
  categoryOptions: { value: string; label: string }[];
  canCreate?: boolean;
  /** Diferencia por que `canCreate` é falso: modo Grupo Nord (consolidado) ou permissão do perfil numa loja específica. */
  isGrupoNordMode?: boolean;
  taxaIfoodPadrao: number;
}) {
  const [products, setProducts] = useState(initialProducts);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<ProductDTO | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [lines, setLines] = useState<IngredientLine[]>([]);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  // Busca por nome do produto (mesmo critério da busca de Insumos): ignora maiúscula/minúscula e
  // acento; várias palavras digitadas = todas precisam aparecer no nome, em qualquer ordem.
  const [search, setSearch] = useState("");
  // Receitas disponíveis pra usar como ingrediente em QUALQUER produto (menos outra Receita — ver
  // efeito abaixo). Começa com o que já dá pra saber pelos próprios produtos já carregados nesta
  // aba (`collectComponentOptions`) — assim uma Receita já usada aparece certo mesmo antes da
  // busca completa (`GET /api/ficha-tecnica/produtos?category=RECEITA`) terminar ou se ela falhar.
  const [receitaOptions, setReceitaOptions] = useState<ComponentProductOption[]>(() => collectComponentOptions(initialProducts));

  const sensors = useDndSensors();

  // Uma Receita nunca pode usar outra Receita como ingrediente (regra validada no servidor, ver
  // src/lib/ficha-ingrediente-linhas.ts) — mas essa restrição depende da Categoria ESCOLHIDA NO
  // FORMULÁRIO (`isReceita`, calculado mais abaixo), não da aba atual: o usuário pode abrir "Novo
  // produto" na aba Receitas e trocar a Categoria do formulário pra outra coisa (ou vice-versa),
  // então a lista precisa estar sempre disponível, igual em qualquer outra aba — é só na hora de
  // montar o `<select>` de ingrediente (`isReceita ? [] : receitaOptions`, mais abaixo) que o grupo
  // "Receitas" é escondido quando a Categoria atual do formulário é RECEITA.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/ficha-tecnica/produtos?category=RECEITA`);
        if (!res.ok || cancelled) return;
        const data: { products: RawReceitaProduct[] } = await res.json();
        if (cancelled) return;
        setReceitaOptions(data.products.map(toComponentOption));
      } catch {
        // Falha de rede: mantém o que já tinha (as Receitas vistas nos produtos já carregados) em
        // vez de travar o formulário — não é um dado crítico pra abrir/editar um produto.
      }
    })();
    return () => {
      cancelled = true;
    };
    // Roda só 1x ao montar: nada dentro do efeito depende de `category`/`form.category` (a
    // condição de mostrar ou não o grupo "Receitas" no `<select>` é aplicada depois, só na hora de
    // montar as opções — ver comentário acima).
  }, []);

  const searchWords = useMemo(() => normalizeProductName(search).split(" ").filter(Boolean), [search]);
  const searching = searchWords.length > 0;
  const filteredProducts = useMemo(() => {
    if (searchWords.length === 0) return products;
    return products.filter((p) => {
      const text = normalizeProductName(p.name);
      return searchWords.every((w) => text.includes(w));
    });
  }, [products, searchWords]);

  async function refresh() {
    const res = await fetch(`/api/ficha-tecnica/produtos?category=${category}`);
    const data: { products: RawProduct[] } = await res.json();
    setProducts(data.products.map(normalizeProduct));
  }

  function openNew() {
    setEditing(null);
    setForm({ ...emptyForm, category, unidadeRendimento: category === "RECEITA" ? UNIDADE_RENDIMENTO_SUGESTOES[0] : "" });
    setLines([{ key: newLineKey(), kind: "INSUMO", ingredientId: ingredientOptions[0]?.id ?? "", componentProductId: "", quantidadeUsada: "", percentualPerda: "0" }]);
    setFormError(null);
    setShowForm(true);
  }

  function openEdit(p: ProductDTO) {
    setEditing(p);
    setForm({
      name: p.name,
      code: p.code,
      category: p.category,
      photoUrl: p.photoUrl ?? "",
      taxaIfood: p.taxaIfood !== null ? String(p.taxaIfood) : "",
      description: p.description ?? "",
      rendimento: p.rendimento ?? "",
      tamanho: p.tamanho ?? "",
      pesoFinal: p.pesoFinal ? String(p.pesoFinal) : "",
      unidadeRendimento: p.unidadeRendimento ?? "",
      precoVenda: String(p.precoVenda),
      modoPreparo: p.modoPreparo ?? "",
      tempoPreparo: p.tempoPreparo ? String(p.tempoPreparo) : "",
      validade: p.validade ?? "",
      responsavel: p.responsavel ?? "",
    });
    // Linhas de Receita aparecem igual às de Insumo (editáveis, sem nenhum mecanismo de "linha
    // oculta") — `kind` já vem calculado por produto (ver `page.tsx`/`normalizeProduct`).
    setLines(
      p.ingredients.map((pi) => ({
        key: newLineKey(),
        kind: pi.kind,
        ingredientId: pi.ingredient?.id ?? "",
        componentProductId: pi.componentProductId ?? "",
        quantidadeUsada: String(pi.quantidadeUsada),
        percentualPerda: String(pi.percentualPerda),
      }))
    );
    setFormError(null);
    setShowForm(true);
  }

  function addLine() {
    setLines((l) => [
      ...l,
      { key: newLineKey(), kind: "INSUMO", ingredientId: ingredientOptions[0]?.id ?? "", componentProductId: "", quantidadeUsada: "", percentualPerda: "0" },
    ]);
  }

  function removeLine(key: string) {
    setLines((l) => l.filter((line) => line.key !== key));
  }

  function updateLine(key: string, patch: Partial<IngredientLine>) {
    setLines((l) => l.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  function handleLineDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    setLines((prev) => {
      const oldIndex = prev.findIndex((l) => l.key === active.id);
      const newIndex = prev.findIndex((l) => l.key === over.id);
      return arrayMove(prev, oldIndex, newIndex);
    });
  }

  async function handlePhotoUpload(file: File) {
    setUploading(true);
    setUploadError(null);
    try {
      const blob = await upload(sanitizeFileName(file.name), file, { access: "public", handleUploadUrl: "/api/upload" });
      setForm((f) => ({ ...f, photoUrl: blob.url }));
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Falha ao enviar a foto.");
    } finally {
      setUploading(false);
    }
  }

  const previewCost = useMemo(() => {
    return lines.reduce((acc, line) => {
      const ing = ingredientOptions.find((o) => o.id === line.ingredientId);
      const receita = receitaOptions.find((o) => o.id === line.componentProductId);
      return acc + lineCost(line, ing, receita);
    }, 0);
  }, [lines, ingredientOptions, receitaOptions]);

  const isReceita = form.category === "RECEITA";
  // Mesmo critério do select+"Outro (digitar)" de "Unidade de medida" do Insumo
  // (insumos-client.tsx): se o valor salvo não bate com nenhuma sugestão (ex. receita antiga com
  // unidade digitada livre), o select mostra "Outro (digitar)" e revela o campo de texto abaixo.
  const unidadeRendimentoEhSugestao = UNIDADE_RENDIMENTO_SUGESTOES.includes(form.unidadeRendimento);

  const previewPrecoVenda = Number(form.precoVenda) || 0;
  const previewTaxaIfood = form.taxaIfood ? Number(form.taxaIfood) : taxaIfoodPadrao;
  const previewPrecoIfood = precoIfoodSugerido(previewPrecoVenda, previewTaxaIfood);

  async function submit() {
    if (submitting) return;
    if (!form.name.trim()) {
      setFormError("Informe o nome do produto.");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      // `form.category` já viaja dentro do spread abaixo (o campo "Categoria" do formulário —
      // ver <select> mais abaixo) — não force de volta a categoria da aba atual aqui, senão a
      // troca de categoria nunca seria salva.
      // O código é gerado pelo servidor e não muda: não vai no payload.
      const { code: _code, ...formWithoutCode } = form;
      void _code;
      // Cada linha manda OU `ingredientId` OU `componentProductId` (nunca os dois), conforme o
      // seletor escolhido nela (ver `IngredientRow`/`lineSelectValue`) — nunca os dois no mesmo
      // payload (validado de novo no servidor, ver src/lib/ficha-ingrediente-linhas.ts).
      const payload = {
        ...formWithoutCode,
        // Só relevante pra categoria RECEITA — nas demais, nunca manda o texto livre que possa
        // ter ficado no campo (ex.: se a categoria foi trocada de volta no mesmo formulário).
        unidadeRendimento: form.category === "RECEITA" ? form.unidadeRendimento : null,
        ingredients: lines
          .filter((l) => (l.kind === "RECEITA" ? l.componentProductId : l.ingredientId) && l.quantidadeUsada)
          .map((l) => ({
            ingredientId: l.kind === "INSUMO" ? l.ingredientId : null,
            componentProductId: l.kind === "RECEITA" ? l.componentProductId : null,
            quantidadeUsada: l.quantidadeUsada,
            percentualPerda: l.percentualPerda,
          })),
      };
      const res = editing
        ? await fetch(`/api/ficha-tecnica/produtos/${editing.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          })
        : await fetch("/api/ficha-tecnica/produtos", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setFormError(data.error ?? "Não foi possível salvar a ficha técnica.");
        return;
      }
      setShowForm(false);
      refresh();
    } finally {
      setSubmitting(false);
    }
  }

  async function doDelete() {
    if (!confirmDeleteId) return;
    const res = await fetch(`/api/ficha-tecnica/produtos/${confirmDeleteId}`, { method: "DELETE" });
    setConfirmDeleteId(null);
    if (!res.ok) {
      // Mesmo padrão de exclusão bloqueada já usado em insumos-client.tsx: o 400 mais comum aqui é
      // tentar excluir uma Receita que está em uso como ingrediente de outro produto (ver DELETE
      // /api/ficha-tecnica/produtos/[id] — `onDelete: Restrict` em `componentProductId`). Sem isso,
      // o clique em "Excluir" falhava em silêncio (o dialog fechava e nada acontecia).
      const data = await res.json().catch(() => ({}));
      setDeleteError(data.error ?? "Não foi possível excluir este produto.");
      return;
    }
    setDeleteError(null);
    refresh();
  }

  return (
    <Section
      title="Produtos cadastrados"
      action={
        canCreate ? (
          <button
            onClick={openNew}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs bg-nord-blue hover:bg-nord-blue-light text-white font-medium"
          >
            <Plus size={13} /> Novo produto
          </button>
        ) : undefined
      }
    >
      {!canCreate && (
        <p className="mb-4 text-xs text-nord-warning bg-nord-warning/10 border border-nord-warning/30 rounded-lg px-3 py-2">
          {isGrupoNordMode
            ? "Você está no modo Grupo Nord (consolidado). Selecione uma loja específica no menu lateral para cadastrar ou editar fichas técnicas."
            : "Seu perfil de permissão não permite cadastrar ou editar fichas técnicas neste módulo."}
        </p>
      )}
      {deleteError && (
        <div className="mb-4 flex items-start gap-2 p-3 rounded-lg bg-nord-danger/10 border border-nord-danger/30">
          <AlertTriangle size={14} className="text-nord-danger mt-0.5 shrink-0" />
          <p className="text-xs text-nord-danger">{deleteError}</p>
        </div>
      )}
      {products.length > 0 && (
        <div className="mb-4 relative w-full sm:max-w-sm">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-nord-gray pointer-events-none" />
          <input
            type="text"
            inputMode="search"
            autoComplete="off"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar produto..."
            aria-label="Buscar produto"
            className="input !pl-9 !pr-9"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Limpar busca"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-nord-gray hover:text-white"
            >
              <X size={14} />
            </button>
          )}
        </div>
      )}
      {searching && filteredProducts.length === 0 ? (
        <div className="nord-card p-8 text-center">
          <Search size={28} className="text-nord-gray mx-auto mb-3" />
          <p className="text-white text-sm font-medium mb-1">Nenhum produto encontrado para “{search.trim()}”</p>
          <p className="text-xs text-nord-gray mb-3">Confira a grafia ou tente só uma parte do nome.</p>
          <button
            onClick={() => setSearch("")}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-nord-blue hover:bg-nord-blue-light text-white"
          >
            Limpar busca
          </button>
        </div>
      ) : (
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {filteredProducts.map((p) => {
          const totalCost = productTotalCost(p.ingredients);
          const cmv = cmvPercent(totalCost, p.precoVenda);
          const margem = margemContribuicao(totalCost, p.precoVenda);
          const taxaIfood = p.taxaIfood ?? taxaIfoodPadrao;
          const precoIfood = precoIfoodSugerido(p.precoVenda, taxaIfood);
          const daysSinceUpdate = differenceInCalendarDays(new Date(), new Date(p.updatedAt));
          const desatualizada = daysSinceUpdate > DIAS_DESATUALIZADA;
          // Usa pelo menos uma Receita (semi-preparado) como ingrediente — ver ícone ao lado do nome.
          const usaReceita = p.ingredients.some((pi) => pi.kind === "RECEITA");
          return (
            <div key={p.id} className="nord-card p-4 flex flex-col gap-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  {p.photoUrl ? (
                    <Image src={p.photoUrl} alt={p.name} width={44} height={44} className="w-11 h-11 rounded-lg object-cover shrink-0" />
                  ) : (
                    <div className="w-11 h-11 rounded-lg bg-nord-panel flex items-center justify-center text-nord-gray shrink-0">
                      <ImagePlus size={16} />
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-white font-medium text-sm truncate flex items-center gap-1.5">
                      <span className="truncate">{p.name}</span>
                      {usaReceita && (
                        <span title="Esta ficha usa ao menos uma Receita como ingrediente" className="text-nord-blue-light shrink-0">
                          <FlaskConical size={12} />
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-nord-gray truncate">
                      {p.code} • {p.tamanho}
                    </p>
                  </div>
                </div>
                <Badge tone={cmv > 35 ? "danger" : cmv > 28 ? "warning" : "success"}>
                  CMV {formatPercent(cmv)}
                </Badge>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs text-nord-gray">
                <span>Custo: <span className="text-white">{formatCurrency(totalCost)}</span></span>
                <span>Preço venda: <span className="text-white">{formatCurrency(p.precoVenda)}</span></span>
                <span>Preço venda iFood: <span className="text-white">{formatCurrency(precoIfood)}</span></span>
                <span>Lucro: <span className="text-white">{formatCurrency(margem)}</span></span>
              </div>
              <div className={`flex items-center gap-2 pt-2 border-t border-nord-border/60 mt-1 ${!canCreate ? "hidden" : ""}`}>
                <button onClick={() => openEdit(p)} className="flex-1 flex items-center justify-center gap-1 text-xs text-nord-gray hover:text-white py-1.5">
                  <Pencil size={12} /> Editar
                </button>
                <span
                  title={desatualizada ? `Ficha desatualizada há ${daysSinceUpdate}d (mais de ${DIAS_DESATUALIZADA} dias sem atualizar)` : `Ficha atualizada há ${daysSinceUpdate}d`}
                  className={`shrink-0 ${desatualizada ? "text-nord-danger" : "text-nord-gray"}`}
                >
                  <AlertTriangle size={14} />
                </span>
                <button onClick={() => setConfirmDeleteId(p.id)} className="flex-1 flex items-center justify-center gap-1 text-xs text-nord-gray hover:text-nord-danger py-1.5">
                  <Trash2 size={12} /> Excluir
                </button>
              </div>
            </div>
          );
        })}
        {products.length === 0 && (
          <p className="text-sm text-nord-gray col-span-full text-center py-10">
            Nenhum produto cadastrado nesta categoria ainda.
          </p>
        )}
      </div>
      )}

      <Modal open={showForm} onClose={() => setShowForm(false)} title={editing ? "Editar produto" : "Novo produto"} widthClass="max-w-2xl">
        <div className="flex items-center gap-3 mb-4">
          {form.photoUrl ? (
            <Image src={form.photoUrl} alt="" width={64} height={64} className="w-16 h-16 rounded-lg object-cover shrink-0" />
          ) : (
            <div className="w-16 h-16 rounded-lg bg-nord-panel flex items-center justify-center text-nord-gray shrink-0">
              <ImagePlus size={20} />
            </div>
          )}
          <label className="text-xs text-nord-blue-light hover:text-white cursor-pointer">
            {uploading ? "Enviando..." : "Enviar foto do produto"}
            <input
              type="file"
              accept="image/*"
              className="hidden"
              disabled={uploading}
              onChange={(e) => e.target.files?.[0] && handlePhotoUpload(e.target.files[0])}
            />
          </label>
        </div>

        {uploadError && <p className="text-xs text-nord-danger mb-3">{uploadError}</p>}

        <FormError message={formError} />

        <div className="grid grid-cols-2 gap-3">
          <Field label="Nome do produto">
            <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="input" />
          </Field>
          <Field label="Código">
            <input
              value={editing ? form.code : "Gerado automaticamente ao salvar"}
              readOnly
              disabled
              title="O código identifica o produto e é gerado pelo sistema (não se repete e não muda)."
              className="input opacity-70 cursor-not-allowed"
            />
          </Field>
          <Field label="Categoria">
            <select
              value={form.category}
              onChange={(e) => {
                const value = e.target.value;
                setForm((f) => ({
                  ...f,
                  category: value,
                  // Ao trocar PRA Receita com a unidade ainda vazia, já sugere a primeira opção —
                  // evita cair no formError de "informe a unidade" só por nunca ter tocado o campo.
                  unidadeRendimento: value === "RECEITA" && !f.unidadeRendimento ? UNIDADE_RENDIMENTO_SUGESTOES[0] : f.unidadeRendimento,
                }));
              }}
              className="input"
            >
              {categoryOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Rendimento">
            <input value={form.rendimento} onChange={(e) => setForm({ ...form, rendimento: e.target.value })} className="input" />
          </Field>
          <Field label="Tamanho">
            <input value={form.tamanho} onChange={(e) => setForm({ ...form, tamanho: e.target.value })} className="input" />
          </Field>
          {/* Receita (semi-preparado): "Peso final (g)" vira "Rendimento total" (sem o "(g)" fixo,
              já que o campo "Unidade" ao lado é quem diz em que medida) — é o TOTAL que o preparo
              rende, usado pra ratear o custo quando esta Receita for usada como ingrediente de
              outro produto (ver `receitaCostPerUnit`, @/lib/ficha). Nada a ver com o campo
              "Rendimento" acima (texto livre, só descritivo, não entra em nenhum cálculo). */}
          <Field label={isReceita ? "Rendimento total" : "Peso final (g)"}>
            <input type="number" value={form.pesoFinal} onChange={(e) => setForm({ ...form, pesoFinal: e.target.value })} className="input" />
            {isReceita && <span className="block text-[10px] text-nord-gray mt-1">Quantidade total que esta receita rende — usada para calcular o custo quando ela for ingrediente de outro produto.</span>}
          </Field>
          {isReceita && (
            <Field label="Unidade do rendimento">
              <select
                value={unidadeRendimentoEhSugestao ? form.unidadeRendimento : UNIDADE_RENDIMENTO_OUTRO}
                onChange={(e) => {
                  const value = e.target.value;
                  setForm((f) => ({ ...f, unidadeRendimento: value === UNIDADE_RENDIMENTO_OUTRO ? "" : value }));
                }}
                className="input"
              >
                {UNIDADE_RENDIMENTO_SUGESTOES.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
                <option value={UNIDADE_RENDIMENTO_OUTRO}>Outro (digitar)</option>
              </select>
              {!unidadeRendimentoEhSugestao && (
                <input
                  value={form.unidadeRendimento}
                  onChange={(e) => setForm({ ...form, unidadeRendimento: e.target.value })}
                  placeholder="Digite a unidade (ex.: porções)"
                  autoComplete="off"
                  className="input mt-2"
                />
              )}
            </Field>
          )}
          <Field label="Preço de venda (R$)">
            <input type="number" value={form.precoVenda} onChange={(e) => setForm({ ...form, precoVenda: e.target.value })} className="input" />
          </Field>
          <Field label="Tempo de preparo (min)">
            <input type="number" value={form.tempoPreparo} onChange={(e) => setForm({ ...form, tempoPreparo: e.target.value })} className="input" />
          </Field>
          <Field label={`Taxa iFood (% — padrão ${formatPercent(taxaIfoodPadrao, 0)})`}>
            <input
              type="number"
              value={form.taxaIfood}
              onChange={(e) => setForm({ ...form, taxaIfood: e.target.value })}
              placeholder={String(taxaIfoodPadrao)}
              className="input"
            />
          </Field>
          <Field label="Validade">
            <input value={form.validade} onChange={(e) => setForm({ ...form, validade: e.target.value })} className="input" />
          </Field>
          <Field label="Responsável pela ficha">
            <input value={form.responsavel} onChange={(e) => setForm({ ...form, responsavel: e.target.value })} className="input" />
          </Field>
          <div className="col-span-2">
            <Field label="Descrição">
              <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="input min-h-12" />
            </Field>
          </div>
          <div className="col-span-2">
            <Field label="Modo de preparo">
              <textarea value={form.modoPreparo} onChange={(e) => setForm({ ...form, modoPreparo: e.target.value })} className="input min-h-16" />
            </Field>
          </div>
        </div>

        <div className="mt-5">
          <div className="flex items-center justify-between mb-2">
            <h4 className="text-sm text-white font-medium">Ingredientes</h4>
            <button onClick={addLine} className="text-xs text-nord-blue-light hover:underline">
              + adicionar ingrediente
            </button>
          </div>
          {/* Cabeçalho das colunas (item #7b, achado de revisão 02/10/2026): "Qtd." e "Custo"
              (antes "% perda", trocada a pedido do Matheus: mostrar o custo de cada ingrediente) —
              eram só placeholder DENTRO do campo — some assim que a pessoa digita um
              valor, e ninguém mais sabe o que aquele número representa. Este cabeçalho fica
              visível o tempo todo, alinhado com as mesmas colunas (grid-cols-12) de cada
              `IngredientRow` abaixo; os inputs também ganharam `aria-label` para quem usa leitor
              de tela. */}
          {lines.length > 0 && (
            <div className="grid grid-cols-12 gap-2 px-1 mb-1" aria-hidden="true">
              <span className="col-span-1" />
              <span className="col-span-4 text-[11px] text-nord-gray">{isReceita ? "Insumo" : "Insumo ou Receita"}</span>
              <span className="col-span-3 text-[11px] text-nord-gray">Qtd.</span>
              <span className="col-span-3 text-[11px] text-nord-gray">Custo</span>
              <span className="col-span-1" />
            </div>
          )}
          {/* Uma Receita nunca pode usar outra Receita como ingrediente — nesse caso (aba
              Receitas, `isReceita` true), `IngredientRow` recebe `receitaOptions={[]}` e só mostra
              Insumos, sem o grupo "Receitas" no seletor. */}
          {/* `id` fixo: só existe uma instância de DndContext nesta tela hoje (um modal de
              produto aberto por vez), mas fixar evita depender do contador automático do
              dnd-kit (compartilhado com outras telas), que pode divergir entre servidor e
              cliente — mesma causa do achado #186 (sortable-stat-cards.tsx). */}
          <DndContext id="ficha-tecnica-produto-ingredientes" sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleLineDragEnd}>
            <SortableContext items={lines.map((l) => l.key)} strategy={verticalListSortingStrategy}>
              <div className="space-y-2">
                {lines.map((line) => (
                  <IngredientRow
                    key={line.key}
                    line={line}
                    ingredientOptions={ingredientOptions}
                    receitaOptions={isReceita ? [] : receitaOptions}
                    custo={lineCost(
                      line,
                      ingredientOptions.find((o) => o.id === line.ingredientId),
                      receitaOptions.find((o) => o.id === line.componentProductId)
                    )}
                    onUpdate={(patch) => updateLine(line.key, patch)}
                    onRemove={() => removeLine(line.key)}
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>

          <div className="mt-3 grid grid-cols-2 md:grid-cols-3 gap-2 text-xs bg-nord-panel rounded-lg p-3 border border-nord-border">
            <span className="text-nord-gray">
              Custo total: <span className="text-white">{formatCurrency(previewCost)}</span>
            </span>
            <span className="text-nord-gray">
              CMV: <span className="text-white">{formatPercent(cmvPercent(previewCost, previewPrecoVenda))}</span>
            </span>
            <span className="text-nord-gray">
              Margem: <span className="text-white">{formatCurrency(margemContribuicao(previewCost, previewPrecoVenda))}</span>
            </span>
            <span className="text-nord-gray">
              Preço sugerido iFood: <span className="text-white">{formatCurrency(previewPrecoIfood)}</span>
            </span>
            <span className="text-nord-gray">
              Lucro estimado iFood: <span className="text-white">{formatCurrency(lucroIfoodEstimado(previewPrecoIfood, previewCost, previewTaxaIfood))}</span>
            </span>
          </div>
        </div>

        <button
          onClick={submit}
          disabled={submitting}
          className="w-full mt-4 bg-nord-blue hover:bg-nord-blue-light disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-medium rounded-lg py-2.5"
        >
          {submitting ? "Salvando..." : "Salvar ficha técnica"}
        </button>
      </Modal>

      <ConfirmDialog
        open={!!confirmDeleteId}
        title="Excluir produto"
        message="Tem certeza que deseja excluir esta ficha técnica?"
        onConfirm={doDelete}
        onCancel={() => setConfirmDeleteId(null)}
        confirmLabel="Excluir"
        danger
      />

    </Section>
  );
}

function IngredientRow({
  line,
  ingredientOptions,
  receitaOptions,
  custo,
  onUpdate,
  onRemove,
}: {
  line: IngredientLine;
  ingredientOptions: IngredientOption[];
  /** Receitas que podem ser escolhidas nesta linha — vazio quando o PRÓPRIO produto sendo editado
   * é uma Receita (uma Receita nunca pode usar outra Receita como ingrediente). */
  receitaOptions: ComponentProductOption[];
  custo: number;
  onUpdate: (patch: Partial<IngredientLine>) => void;
  onRemove: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: line.key });
  const style = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.5 : 1 };
  const ing = line.kind === "INSUMO" ? ingredientOptions.find((o) => o.id === line.ingredientId) : undefined;
  const receita = line.kind === "RECEITA" ? receitaOptions.find((o) => o.id === line.componentProductId) : undefined;
  const selecionado = !!ing || !!receita;
  const unidade = ing?.unidade ?? receita?.unidadeRendimento ?? "";
  const precoUnit = ing ? ingredientCostPerUnit(ing) : receita ? receita.custoPorUnidade : 0;
  const semPreco = selecionado && precoUnit <= 0;
  const perda = Number(line.percentualPerda) || 0;
  const perdaTexto = String(perda).replace(".", ",");
  const temQtd = (Number(line.quantidadeUsada) || 0) > 0;

  return (
    <div ref={setNodeRef} style={style} className="grid grid-cols-12 gap-2 items-center">
      <button {...attributes} {...listeners} className="col-span-1 text-nord-gray/60 hover:text-white cursor-grab">
        <GripVertical size={14} />
      </button>
      {/* Um único select combinado (grupos "Insumos"/"Receitas") em vez de um toggle + dois selects
          separados — mesma coluna de sempre, sem precisar de mais espaço na linha. Trocar o
          insumo/receita zera a perda da linha: a perda gravada era do ingrediente ANTERIOR e, sem
          o campo "% perda" nesta tela, não haveria como corrigi-la depois. */}
      <select
        value={lineSelectValue(line)}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw.startsWith(RECEITA_PREFIX)) {
            onUpdate({ kind: "RECEITA", componentProductId: raw.slice(RECEITA_PREFIX.length), ingredientId: "", percentualPerda: "0" });
          } else {
            onUpdate({ kind: "INSUMO", ingredientId: raw.slice(INSUMO_PREFIX.length), componentProductId: "", percentualPerda: "0" });
          }
        }}
        className="input col-span-4"
      >
        <optgroup label="Insumos">
          {ingredientOptions.map((o) => (
            <option key={`${INSUMO_PREFIX}${o.id}`} value={`${INSUMO_PREFIX}${o.id}`}>
              {o.name} ({o.unidade})
            </option>
          ))}
        </optgroup>
        {receitaOptions.length > 0 && (
          <optgroup label="Receitas">
            {receitaOptions.map((o) => (
              <option key={`${RECEITA_PREFIX}${o.id}`} value={`${RECEITA_PREFIX}${o.id}`}>
                {o.name} ({o.unidadeRendimento ?? "—"})
              </option>
            ))}
          </optgroup>
        )}
      </select>
      <input
        type="number"
        min="0"
        aria-label="Qtd."
        placeholder="Qtd."
        value={line.quantidadeUsada}
        onChange={(e) => onUpdate({ quantidadeUsada: e.target.value })}
        className="input col-span-3"
      />
      {/* Custo da linha (só leitura, sem fundo de campo para não parecer editável): quantidade ×
          preço de 1 unidade — do insumo OU, numa linha de Receita, o custo rateado por unidade de
          rendimento dela (`receita.custoPorUnidade`, já calculado — ver `receitaCostPerUnit`,
          @/lib/ficha). Embaixo, o preço por unidade (ex. "R$ 38,00/kg"), pra deixar claro em que
          medida o custo se baseia — uma etiqueta "Receita" aparece do lado pra diferenciar de uma
          linha de Insumo numa olhada rápida. A perda que já estava gravada continua entrando na
          conta e aparece aqui ("+5% perda", em linha própria no celular); este valor não é mais
          editável nesta tela. Sem preço/custo calculável mostra aviso. */}
      <div
        className="input col-span-3 flex flex-col justify-center leading-tight py-[3px] bg-transparent cursor-default"
        title={
          selecionado
            ? semPreco
              ? line.kind === "RECEITA"
                ? "Esta receita ainda não tem custo calculável (falta rendimento ou preço dos insumos dela), por isso o custo é R$ 0,00."
                : "Este insumo está sem preço cadastrado, por isso o custo é R$ 0,00."
              : `Custo = quantidade × ${formatUnitPrice(precoUnit)} por ${unidade}${perda !== 0 ? ` + ${perdaTexto}% de perda` : ""}`
            : undefined
        }
      >
        <span className={temQtd ? "text-white" : "text-nord-gray"}>
          <span className="sr-only">Custo do ingrediente: </span>
          {temQtd && selecionado ? formatCurrency(custo) : "—"}
        </span>
        {selecionado && (
          <span className={`text-[10px] ${semPreco ? "text-nord-warning" : "text-nord-gray"}`}>
            {semPreco ? "sem preço" : `${formatUnitPrice(precoUnit)}/${unidade}`}
            {line.kind === "RECEITA" && <span className="text-nord-blue-light"> · Receita</span>}
            {perda !== 0 && (
              <>
                <span className="hidden sm:inline"> · </span>
                <span className="block sm:inline">{`${perda > 0 ? "+" : ""}${perdaTexto}% perda`}</span>
              </>
            )}
          </span>
        )}
      </div>
      <button onClick={onRemove} className="col-span-1 text-nord-gray hover:text-nord-danger">
        <X size={14} />
      </button>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-xs text-nord-gray mb-1">{label}</span>
      {children}
    </label>
  );
}
