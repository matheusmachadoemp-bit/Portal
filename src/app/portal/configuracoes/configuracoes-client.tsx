"use client";

import { useActionState, useState } from "react";
import { Section, Badge } from "@/components/ui/stat-card";
import { changePasswordAction } from "@/app/actions/account";
import { format } from "date-fns";
import { GOAL_CATEGORY_LABEL, type GoalCategoryKey } from "@/lib/goals";

type ChecklistNotifTemplate = {
  id: string;
  name: string;
  empresaNome: string;
  setor: string;
  categoria: string | null;
  turno: string | null;
  cobrancaAtiva: boolean;
  avisoAntesMinutos: number;
  avisoAtrasoResponsavelMinutos: number;
  alertaCriticoMinutos: number;
  naoRealizadoMinutos: number;
};

type ChecklistNotifRow = {
  id: string;
  name: string;
  empresaNome: string;
  setor: string;
  turno: string | null;
  cobrancaAtiva: boolean;
  avisoAntesMinutos: string;
  avisoAtrasoResponsavelMinutos: string;
  alertaCriticoMinutos: string;
  naoRealizadoMinutos: string;
  saving: boolean;
  message: string | null;
};

function toChecklistNotifRow(t: ChecklistNotifTemplate): ChecklistNotifRow {
  return {
    id: t.id,
    name: t.name,
    empresaNome: t.empresaNome,
    setor: t.setor,
    turno: t.turno,
    cobrancaAtiva: t.cobrancaAtiva,
    avisoAntesMinutos: String(t.avisoAntesMinutos),
    avisoAtrasoResponsavelMinutos: String(t.avisoAtrasoResponsavelMinutos),
    alertaCriticoMinutos: String(t.alertaCriticoMinutos),
    naoRealizadoMinutos: String(t.naoRealizadoMinutos),
    saving: false,
    message: null,
  };
}

const INTEGRATIONS = [
  { name: "iFood", webhook: "/api/webhooks/ifood", status: "Aguardando configuração" },
  { name: "99Food", webhook: "/api/webhooks/99food", status: "Aguardando configuração" },
  { name: "Site próprio", webhook: "/api/webhooks/site", status: "Aguardando configuração" },
  { name: "Google Ads", webhook: "/api/webhooks/google-ads", status: "Aguardando configuração" },
];

export function ConfiguracoesClient({
  userName,
  userEmail,
  userRole,
  isAdmin,
  auditLogs,
  taxaIfoodPadrao,
  empresaNome,
  metasCmv,
  activeEmpresaId,
  canEditMetaCmv,
  checklistTemplates,
  showChecklistEmpresaColumn,
  canEditChecklistNotificacoes,
  saipos,
  metaAds,
  cardapioWeb,
}: {
  userName: string;
  userEmail: string;
  userRole: string;
  isAdmin: boolean;
  auditLogs: { id: string; action: string; entityType: string; entityId: string | null; createdAt: string; userName: string }[];
  taxaIfoodPadrao: number | null;
  empresaNome: string | null;
  metasCmv: { id: string; name: string; metaCmvPercent: number }[];
  activeEmpresaId: string | null;
  canEditMetaCmv: boolean;
  checklistTemplates: ChecklistNotifTemplate[];
  showChecklistEmpresaColumn: boolean;
  canEditChecklistNotificacoes: boolean;
  saipos: { lojaId: string | null; syncEnabled: boolean; hasToken: boolean; lastSyncAt: string | null } | null;
  metaAds: {
    adAccountId: string | null;
    adAccountName: string | null;
    graphVersion: string;
    instagramAccountId: string | null;
    instagramUsername: string | null;
    syncEnabled: boolean;
    hasToken: boolean;
    lastSyncAt: string | null;
  } | null;
  cardapioWeb: {
    establishmentId: string | null;
    syncEnabled: boolean;
    hasSecret: boolean;
    lastSyncAt: string | null;
    lastTestAt: string | null;
    lastTestResult: string | null;
  } | null;
}) {
  const [state, formAction, pending] = useActionState(changePasswordAction, {});
  const [ifoodValue, setIfoodValue] = useState(taxaIfoodPadrao !== null ? String(taxaIfoodPadrao) : "");
  const [ifoodSaving, setIfoodSaving] = useState(false);
  const [ifoodMessage, setIfoodMessage] = useState<string | null>(null);

  const activeMetaCmv = metasCmv.find((e) => e.id === activeEmpresaId);
  const [metaCmvValue, setMetaCmvValue] = useState(activeMetaCmv ? String(activeMetaCmv.metaCmvPercent) : "");
  const [metaCmvList, setMetaCmvList] = useState(metasCmv);
  const [metaCmvSaving, setMetaCmvSaving] = useState(false);
  const [metaCmvMessage, setMetaCmvMessage] = useState<string | null>(null);

  async function saveMetaCmv() {
    setMetaCmvSaving(true);
    setMetaCmvMessage(null);
    const valor = Number(metaCmvValue);
    if (!Number.isFinite(valor) || valor <= 0 || valor >= 100) {
      setMetaCmvSaving(false);
      setMetaCmvMessage("Informe uma meta válida entre 0 e 100.");
      return;
    }
    const res = await fetch("/api/configuracoes/meta-cmv", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ metaCmvPercent: valor }),
    });
    const data = await res.json().catch(() => ({}));
    setMetaCmvSaving(false);
    if (res.ok) {
      setMetaCmvList((prev) => prev.map((e) => (e.id === activeEmpresaId ? { ...e, metaCmvPercent: valor } : e)));
      setMetaCmvMessage("Meta de CMV atualizada com sucesso.");
    } else {
      setMetaCmvMessage(data.error ?? "Não foi possível salvar a meta de CMV.");
    }
  }

  const [checklistRows, setChecklistRows] = useState<ChecklistNotifRow[]>(() => checklistTemplates.map(toChecklistNotifRow));

  // `message: null` vem ANTES de `...patch` (não depois) de propósito: o objetivo é limpar a
  // mensagem antiga sempre que algum campo muda (ex.: usuário editando um input depois de ver um
  // erro) — mas `saveChecklistNotif` reaproveita esta mesma função pra MOSTRAR um erro de
  // validação (`updateChecklistRow(id, { message: "..." })`), e com `message: null` depois do
  // spread, esse valor explícito era sobrescrito no mesmo golpe e a mensagem nunca aparecia.
  function updateChecklistRow(id: string, patch: Partial<ChecklistNotifRow>) {
    setChecklistRows((rows) => rows.map((r) => (r.id === id ? { ...r, message: null, ...patch } : r)));
  }

  async function saveChecklistNotif(id: string) {
    const row = checklistRows.find((r) => r.id === id);
    if (!row) return;

    const avisoAntes = Number(row.avisoAntesMinutos);
    const avisoAtraso = Number(row.avisoAtrasoResponsavelMinutos);
    const alertaCritico = Number(row.alertaCriticoMinutos);
    const naoRealizado = Number(row.naoRealizadoMinutos);
    const valores = [avisoAntes, avisoAtraso, alertaCritico, naoRealizado];
    if (!valores.every((n) => Number.isInteger(n) && n >= 0)) {
      updateChecklistRow(id, { message: "Informe minutos válidos (números inteiros, 0 ou mais)." });
      return;
    }
    if (avisoAtraso > alertaCritico || alertaCritico > naoRealizado) {
      updateChecklistRow(id, {
        message: "Os prazos precisam seguir esta ordem: cobrança do responsável ≤ alerta crítico ≤ não realizado.",
      });
      return;
    }

    setChecklistRows((rows) => rows.map((r) => (r.id === id ? { ...r, saving: true, message: null } : r)));
    const res = await fetch(`/api/configuracoes/checklist-notificacoes/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        cobrancaAtiva: row.cobrancaAtiva,
        avisoAntesMinutos: avisoAntes,
        avisoAtrasoResponsavelMinutos: avisoAtraso,
        alertaCriticoMinutos: alertaCritico,
        naoRealizadoMinutos: naoRealizado,
      }),
    });
    const data = await res.json().catch(() => ({}));
    setChecklistRows((rows) =>
      rows.map((r) =>
        r.id === id
          ? { ...r, saving: false, message: res.ok ? "Salvo com sucesso." : data.error ?? "Não foi possível salvar." }
          : r
      )
    );
  }

  const [saiposToken, setSaiposToken] = useState("");
  const [saiposLojaId, setSaiposLojaId] = useState(saipos?.lojaId ?? "");
  const [saiposSyncEnabled, setSaiposSyncEnabled] = useState(saipos?.syncEnabled ?? false);
  const [saiposHasToken, setSaiposHasToken] = useState(saipos?.hasToken ?? false);
  const [saiposSaving, setSaiposSaving] = useState(false);
  const [saiposSyncing, setSaiposSyncing] = useState(false);
  const [saiposMessage, setSaiposMessage] = useState<string | null>(null);

  async function saveSaiposConfig() {
    setSaiposSaving(true);
    setSaiposMessage(null);
    const res = await fetch("/api/configuracoes/saipos", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ apiToken: saiposToken, lojaId: saiposLojaId, syncEnabled: saiposSyncEnabled }),
    });
    const data = await res.json().catch(() => ({}));
    setSaiposSaving(false);
    if (res.ok && saiposToken) setSaiposHasToken(true);
    setSaiposToken("");
    setSaiposMessage(res.ok ? "Configuração da Saipos salva com sucesso." : data.error ?? "Não foi possível salvar.");
  }

  async function syncSaiposNow() {
    setSaiposSyncing(true);
    setSaiposMessage(null);
    const res = await fetch("/api/integracoes/saipos/sync", { method: "POST" });
    const data = await res.json().catch(() => ({}));
    setSaiposSyncing(false);
    setSaiposMessage(
      res.ok ? `Sincronização concluída: ${data.recordsSynced} venda(s) importada(s).` : data.error ?? "Falha ao sincronizar."
    );
  }

  const [metaToken, setMetaToken] = useState("");
  const [metaAdAccountId, setMetaAdAccountId] = useState(metaAds?.adAccountId ?? "");
  const [metaGraphVersion, setMetaGraphVersion] = useState(metaAds?.graphVersion ?? "v21.0");
  const [metaSyncEnabled, setMetaSyncEnabled] = useState(metaAds?.syncEnabled ?? false);
  const [metaHasToken, setMetaHasToken] = useState(metaAds?.hasToken ?? false);
  const [metaAdAccountName, setMetaAdAccountName] = useState(metaAds?.adAccountName ?? "");
  const [metaInstagramAccountId, setMetaInstagramAccountId] = useState(metaAds?.instagramAccountId ?? "");
  const [metaInstagramUsername, setMetaInstagramUsername] = useState(metaAds?.instagramUsername ?? "");
  const [metaSaving, setMetaSaving] = useState(false);
  const [metaSyncing, setMetaSyncing] = useState(false);
  const [metaSyncingFull, setMetaSyncingFull] = useState(false);
  const [metaMessage, setMetaMessage] = useState<string | null>(null);

  async function saveMetaAdsConfig() {
    setMetaSaving(true);
    setMetaMessage(null);
    const res = await fetch("/api/configuracoes/meta-ads", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        accessToken: metaToken,
        adAccountId: metaAdAccountId,
        graphVersion: metaGraphVersion,
        instagramAccountId: metaInstagramAccountId,
        syncEnabled: metaSyncEnabled,
      }),
    });
    const data = await res.json().catch(() => ({}));
    setMetaSaving(false);
    if (res.ok) {
      if (metaToken) setMetaHasToken(true);
      if (data.adAccountName) setMetaAdAccountName(data.adAccountName);
      setMetaInstagramUsername(metaInstagramAccountId ? data.instagramUsername ?? "" : "");
    }
    setMetaToken("");
    setMetaMessage(res.ok ? "Configuração do Meta Ads salva com sucesso." : data.error ?? "Não foi possível salvar.");
  }

  async function syncMetaAdsNow() {
    setMetaSyncing(true);
    setMetaMessage(null);
    const res = await fetch("/api/integracoes/meta-ads/sync", { method: "POST" });
    const data = await res.json().catch(() => ({}));
    setMetaSyncing(false);
    setMetaMessage(
      res.ok ? `Sincronização concluída: ${data.recordsSynced} registro(s) importado(s).` : data.error ?? "Falha ao sincronizar."
    );
  }

  async function syncMetaAdsFullHistory() {
    setMetaSyncingFull(true);
    setMetaMessage(null);

    // Busca em pedaços de 30 dias, um de cada vez, chamando a API várias
    // vezes em sequência a partir do navegador — uma única chamada com 36
    // meses de uma vez estoura tanto o limite de dados da Graph API quanto
    // o tempo de execução da função no servidor.
    const HISTORY_MONTHS = 36;
    const CHUNK_DAYS = 30;
    const oldestStart = new Date();
    oldestStart.setMonth(oldestStart.getMonth() - HISTORY_MONTHS);

    let chunkEnd = new Date();
    let totalRecords = 0;
    let chunkNumber = 0;
    const totalChunks = Math.ceil((HISTORY_MONTHS * 30) / CHUNK_DAYS);

    while (chunkEnd > oldestStart) {
      chunkNumber++;
      const chunkStart = new Date(Math.max(chunkEnd.getTime() - CHUNK_DAYS * 24 * 60 * 60 * 1000, oldestStart.getTime()));
      setMetaMessage(`Sincronizando histórico... período ${chunkNumber} de ~${totalChunks}.`);

      let res: Response;
      try {
        res = await fetch(
          `/api/integracoes/meta-ads/sync?start=${chunkStart.toISOString()}&end=${chunkEnd.toISOString()}`,
          { method: "POST" }
        );
      } catch {
        setMetaSyncingFull(false);
        setMetaMessage(
          `Falha de conexão ao sincronizar o histórico (parou no período ${chunkNumber} de ~${totalChunks}). ${totalRecords} registro(s) já foram salvos — pode clicar em "Sincronizar histórico completo" de novo para continuar de onde parou.`
        );
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMetaSyncingFull(false);
        setMetaMessage(
          `${data.error ?? "Falha ao sincronizar"} (parou no período ${chunkNumber} de ~${totalChunks}). ${totalRecords} registro(s) já foram salvos.`
        );
        return;
      }
      totalRecords += data.recordsSynced ?? 0;
      chunkEnd = new Date(chunkStart.getTime() - 24 * 60 * 60 * 1000);
    }

    setMetaSyncingFull(false);
    setMetaMessage(`Histórico completo sincronizado: ${totalRecords} registro(s) importado(s) em ${chunkNumber} período(s).`);
  }

  const [cwEstablishmentId, setCwEstablishmentId] = useState(cardapioWeb?.establishmentId ?? "");
  const [cwSecret, setCwSecret] = useState("");
  const [cwSyncEnabled, setCwSyncEnabled] = useState(cardapioWeb?.syncEnabled ?? false);
  const [cwHasSecret, setCwHasSecret] = useState(cardapioWeb?.hasSecret ?? false);
  const [cwSaving, setCwSaving] = useState(false);
  const [cwTesting, setCwTesting] = useState(false);
  const [cwMessage, setCwMessage] = useState<string | null>(null);
  const [cwTestResult, setCwTestResult] = useState<string | null>(cardapioWeb?.lastTestResult ?? null);

  async function saveCardapioWebConfig() {
    setCwSaving(true);
    setCwMessage(null);
    const res = await fetch("/api/configuracoes/cardapio-web", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ establishmentId: cwEstablishmentId, secret: cwSecret, syncEnabled: cwSyncEnabled }),
    });
    const data = await res.json().catch(() => ({}));
    setCwSaving(false);
    if (res.ok && cwSecret) setCwHasSecret(true);
    setCwSecret("");
    setCwMessage(res.ok ? "Configuração do Cardápio Web salva com sucesso." : data.error ?? "Não foi possível salvar.");
  }

  async function testCardapioWebNow() {
    setCwTesting(true);
    setCwMessage(null);
    const res = await fetch("/api/integracoes/cardapio-web/test", { method: "POST" });
    const data = await res.json().catch(() => ({}));
    setCwTesting(false);
    if (res.ok) {
      setCwTestResult(JSON.stringify(data, null, 2));
      setCwMessage("Teste concluído — veja o resultado detalhado abaixo.");
    } else {
      setCwMessage(data.error ?? "Falha ao testar a conexão.");
    }
  }

  async function saveIfoodRate() {
    setIfoodSaving(true);
    setIfoodMessage(null);
    const res = await fetch("/api/configuracoes/ifood", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taxaIfoodPadrao: ifoodValue }),
    });
    setIfoodSaving(false);
    setIfoodMessage(res.ok ? "Taxa atualizada com sucesso." : "Não foi possível atualizar a taxa.");
  }

  return (
    <div className="space-y-6">
      <Section title="Minha conta">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-5">
          <div>
            <p className="text-xs text-nord-gray">Nome</p>
            <p className="text-white text-sm">{userName}</p>
          </div>
          <div>
            <p className="text-xs text-nord-gray">E-mail</p>
            <p className="text-white text-sm">{userEmail}</p>
          </div>
          <div>
            <p className="text-xs text-nord-gray">Nível de acesso</p>
            <Badge tone="info">{userRole}</Badge>
          </div>
        </div>

        <form action={formAction} className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end max-w-2xl">
          <label className="block">
            <span className="block text-xs text-nord-gray mb-1">Senha atual</span>
            <input name="currentPassword" type="password" required className="input" />
          </label>
          <label className="block">
            <span className="block text-xs text-nord-gray mb-1">Nova senha</span>
            <input name="newPassword" type="password" required className="input" />
          </label>
          <button
            type="submit"
            disabled={pending}
            className="bg-nord-blue hover:bg-nord-blue-light disabled:opacity-50 text-white text-sm font-medium rounded-lg py-2.5"
          >
            Alterar senha
          </button>
        </form>
        {state?.error && <p className="text-sm text-nord-danger mt-2">{state.error}</p>}
        {state?.message && <p className="text-sm text-nord-success mt-2">{state.message}</p>}
      </Section>

      {isAdmin && (
        <Section title="Ficha Técnica — Taxa iFood padrão">
          {taxaIfoodPadrao === null ? (
            <p className="text-xs text-nord-warning bg-nord-warning/10 border border-nord-warning/30 rounded-lg px-3 py-2">
              Você está no modo Grupo Nord (consolidado). Selecione uma loja específica no menu lateral para
              configurar a taxa iFood padrão.
            </p>
          ) : (
            <div className="flex items-end gap-3 max-w-md">
              <label className="block flex-1">
                <span className="block text-xs text-nord-gray mb-1">Taxa iFood padrão para {empresaNome} (%)</span>
                <input
                  type="number"
                  value={ifoodValue}
                  onChange={(e) => setIfoodValue(e.target.value)}
                  className="input"
                />
              </label>
              <button
                onClick={saveIfoodRate}
                disabled={ifoodSaving}
                className="bg-nord-blue hover:bg-nord-blue-light disabled:opacity-50 text-white text-sm font-medium rounded-lg py-2.5 px-4"
              >
                Salvar
              </button>
            </div>
          )}
          {ifoodMessage && <p className="text-xs text-nord-success mt-2">{ifoodMessage}</p>}
          <p className="text-xs text-nord-gray mt-3">
            Usada para calcular o preço sugerido no iFood em cada ficha técnica. Pode ser sobrescrita
            individualmente em cada produto.
          </p>
        </Section>
      )}

      {isAdmin && (
        <Section title="Metas de CMV por loja">
          <div className="overflow-x-auto nord-scrollbar">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-nord-gray border-b border-nord-border">
                  <th className="py-2 pr-4">Loja</th>
                  <th className="py-2 pr-4">Meta de CMV</th>
                </tr>
              </thead>
              <tbody>
                {metaCmvList.map((e) => (
                  <tr key={e.id} className="border-b border-nord-border/50">
                    <td className="py-2.5 pr-4 text-white">{e.name}</td>
                    <td className="py-2.5 pr-4 text-nord-gray">{e.metaCmvPercent}%</td>
                  </tr>
                ))}
                {metaCmvList.length === 0 && (
                  <tr>
                    <td colSpan={2} className="py-4 text-center text-nord-gray">
                      Nenhuma loja encontrada.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {activeEmpresaId === null ? (
            <p className="text-xs text-nord-warning bg-nord-warning/10 border border-nord-warning/30 rounded-lg px-3 py-2 mt-4">
              Você está no modo Grupo Nord (consolidado). Selecione uma loja específica no menu lateral para
              editar a meta de CMV dela.
            </p>
          ) : canEditMetaCmv ? (
            <div className="flex items-end gap-3 max-w-md mt-4">
              <label className="block flex-1">
                <span className="block text-xs text-nord-gray mb-1">Meta de CMV para {activeMetaCmv?.name} (%)</span>
                <input
                  type="number"
                  value={metaCmvValue}
                  onChange={(e) => setMetaCmvValue(e.target.value)}
                  className="input"
                />
              </label>
              <button
                onClick={saveMetaCmv}
                disabled={metaCmvSaving}
                className="bg-nord-blue hover:bg-nord-blue-light disabled:opacity-50 text-white text-sm font-medium rounded-lg py-2.5 px-4"
              >
                {metaCmvSaving ? "Salvando..." : "Salvar"}
              </button>
            </div>
          ) : null}
          {metaCmvMessage && (
            <p className={`text-xs mt-2 ${metaCmvMessage.includes("sucesso") ? "text-nord-success" : "text-nord-danger"}`}>
              {metaCmvMessage}
            </p>
          )}
          <p className="text-xs text-nord-gray mt-3">
            Usada como referência de comparação em CMV → Comparativo Real x Teórico, CMV Real, CMV Teórico e na
            Visão Geral do Estoque.
          </p>
        </Section>
      )}

      {isAdmin && (
        <Section title="Notificações de checklist">
          <p className="text-xs text-nord-gray mb-4">
            Controla, por checklist, quando avisar sobre atraso e cobrar os responsáveis. O aviso de
            conclusão (no prazo ou com atraso) já é automático e não depende de nenhuma configuração
            aqui. A verificação de atraso roda em segundo plano a cada poucos minutos — o horário de
            chegada do aviso pode variar alguns minutos em relação ao limiar configurado abaixo, e se
            mais de um limiar vencer de uma vez (ex.: o checklist ficou muito tempo sem verificação),
            cada destinatário recebe só um aviso, o mais severo entre os vencidos — nunca uma rajada.
          </p>
          <div className="overflow-x-auto nord-scrollbar">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-nord-gray border-b border-nord-border">
                  <th className="py-2 pr-4">Checklist</th>
                  {showChecklistEmpresaColumn && <th className="py-2 pr-4">Loja</th>}
                  <th className="py-2 pr-4">Setor / turno</th>
                  <th className="py-2 pr-4" title="Liga/desliga a cobrança automática deste checklist">
                    Cobrança
                  </th>
                  <th className="py-2 pr-4">Avisar antes do prazo (min)</th>
                  <th className="py-2 pr-4">Cobrar responsável após (min)</th>
                  <th className="py-2 pr-4">Alerta crítico após (min)</th>
                  <th className="py-2 pr-4">Não realizado após (min)</th>
                  <th className="py-2 pr-4" />
                </tr>
              </thead>
              <tbody>
                {checklistRows.map((row) => (
                  <tr key={row.id} className="border-b border-nord-border/50 align-top">
                    <td className="py-2.5 pr-4 text-white">{row.name}</td>
                    {showChecklistEmpresaColumn && <td className="py-2.5 pr-4 text-nord-gray">{row.empresaNome}</td>}
                    <td className="py-2.5 pr-4 text-nord-gray whitespace-nowrap">
                      {GOAL_CATEGORY_LABEL[row.setor as GoalCategoryKey] ?? row.setor}
                      {row.turno ? ` · ${row.turno}` : ""}
                    </td>
                    <td className="py-2.5 pr-4">
                      <input
                        type="checkbox"
                        checked={row.cobrancaAtiva}
                        disabled={!canEditChecklistNotificacoes}
                        onChange={(e) => updateChecklistRow(row.id, { cobrancaAtiva: e.target.checked })}
                        title="Cobrança automática ativa"
                      />
                    </td>
                    <td className="py-2.5 pr-4">
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={row.avisoAntesMinutos}
                        disabled={!canEditChecklistNotificacoes}
                        onChange={(e) => updateChecklistRow(row.id, { avisoAntesMinutos: e.target.value })}
                        className="input input-sm w-20"
                      />
                    </td>
                    <td className="py-2.5 pr-4">
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={row.avisoAtrasoResponsavelMinutos}
                        disabled={!canEditChecklistNotificacoes}
                        onChange={(e) => updateChecklistRow(row.id, { avisoAtrasoResponsavelMinutos: e.target.value })}
                        className="input input-sm w-20"
                      />
                    </td>
                    <td className="py-2.5 pr-4">
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={row.alertaCriticoMinutos}
                        disabled={!canEditChecklistNotificacoes}
                        onChange={(e) => updateChecklistRow(row.id, { alertaCriticoMinutos: e.target.value })}
                        className="input input-sm w-20"
                      />
                    </td>
                    <td className="py-2.5 pr-4">
                      <input
                        type="number"
                        min={0}
                        step={1}
                        value={row.naoRealizadoMinutos}
                        disabled={!canEditChecklistNotificacoes}
                        onChange={(e) => updateChecklistRow(row.id, { naoRealizadoMinutos: e.target.value })}
                        className="input input-sm w-20"
                      />
                    </td>
                    <td className="py-2.5 pr-4">
                      {canEditChecklistNotificacoes && (
                        <button
                          onClick={() => saveChecklistNotif(row.id)}
                          disabled={row.saving}
                          className="bg-nord-blue hover:bg-nord-blue-light disabled:opacity-50 text-white text-xs font-medium rounded-lg py-1.5 px-3 whitespace-nowrap"
                        >
                          {row.saving ? "Salvando..." : "Salvar"}
                        </button>
                      )}
                      {row.message && (
                        <p
                          className={`text-[11px] mt-1 ${row.message.includes("sucesso") ? "text-nord-success" : "text-nord-danger"}`}
                        >
                          {row.message}
                        </p>
                      )}
                    </td>
                  </tr>
                ))}
                {checklistRows.length === 0 && (
                  <tr>
                    <td colSpan={showChecklistEmpresaColumn ? 9 : 8} className="py-4 text-center text-nord-gray">
                      Nenhum checklist cadastrado ainda.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {!canEditChecklistNotificacoes && checklistRows.length > 0 && (
            <p className="text-xs text-nord-warning bg-nord-warning/10 border border-nord-warning/30 rounded-lg px-3 py-2 mt-4">
              Seu perfil de permissão não permite editar estas configurações — somente visualização.
            </p>
          )}
        </Section>
      )}

      {isAdmin && (
        <Section title="Integração Saipos — vendas">
          {saipos === null ? (
            <p className="text-xs text-nord-warning bg-nord-warning/10 border border-nord-warning/30 rounded-lg px-3 py-2">
              Você está no modo Grupo Nord (consolidado). Selecione uma loja específica no menu lateral para
              configurar a integração com a Saipos.
            </p>
          ) : (
            <>
              <p className="text-xs text-nord-gray mb-4">
                Conecta o Portal à API de Dados da Saipos para importar vendas automaticamente
                (endpoint <code>search_sales</code>). O token é armazenado de forma criptografada.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 max-w-3xl">
                <label className="block">
                  <span className="block text-xs text-nord-gray mb-1">Token da API (Bearer)</span>
                  <input
                    type="password"
                    value={saiposToken}
                    onChange={(e) => setSaiposToken(e.target.value)}
                    placeholder={saiposHasToken ? "•••••••• (configurado)" : "Cole o token aqui"}
                    className="input"
                  />
                </label>
                <label className="block">
                  <span className="block text-xs text-nord-gray mb-1">ID da loja na Saipos (opcional)</span>
                  <input
                    type="text"
                    value={saiposLojaId}
                    onChange={(e) => setSaiposLojaId(e.target.value)}
                    className="input"
                  />
                </label>
                <label className="flex items-center gap-2 mt-5">
                  <input
                    type="checkbox"
                    checked={saiposSyncEnabled}
                    onChange={(e) => setSaiposSyncEnabled(e.target.checked)}
                  />
                  <span className="text-xs text-nord-gray">Sincronização automática diária ativa</span>
                </label>
              </div>
              <div className="flex items-center gap-3 mt-3">
                <button
                  onClick={saveSaiposConfig}
                  disabled={saiposSaving}
                  className="bg-nord-blue hover:bg-nord-blue-light disabled:opacity-50 text-white text-sm font-medium rounded-lg py-2 px-4"
                >
                  {saiposSaving ? "Salvando..." : "Salvar configuração"}
                </button>
                <button
                  onClick={syncSaiposNow}
                  disabled={saiposSyncing || !saiposHasToken}
                  className="bg-nord-panel border border-nord-border hover:border-nord-blue disabled:opacity-50 text-white text-sm font-medium rounded-lg py-2 px-4"
                >
                  {saiposSyncing ? "Sincronizando..." : "Sincronizar agora"}
                </button>
                {saipos.lastSyncAt && (
                  <span className="text-xs text-nord-gray">
                    Última sincronização: {format(new Date(saipos.lastSyncAt), "dd/MM/yyyy HH:mm")}
                  </span>
                )}
              </div>
              {saiposMessage && <p className="text-xs text-nord-success mt-2">{saiposMessage}</p>}
            </>
          )}
        </Section>
      )}

      {isAdmin && (
        <Section title="Integração Meta Ads — tráfego pago">
          {metaAds === null ? (
            <p className="text-xs text-nord-warning bg-nord-warning/10 border border-nord-warning/30 rounded-lg px-3 py-2">
              Você está no modo Grupo Nord (consolidado). Selecione uma loja específica no menu lateral para
              configurar a integração com o Meta Ads.
            </p>
          ) : (
            <>
              <p className="text-xs text-nord-gray mb-4">
                Conecta o Portal à Graph API da Meta para importar investimento, alcance, impressões e
                resultados de campanhas automaticamente, preenchendo o lançamento mensal de{" "}
                <strong>Tráfego Pago</strong>. Também busca o número de seguidores do Instagram, se o ID da
                conta for informado. O token é armazenado de forma criptografada e precisa da permissão{" "}
                <code>ads_read</code>.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 max-w-4xl">
                <label className="block">
                  <span className="block text-xs text-nord-gray mb-1">Token de acesso (Graph API)</span>
                  <input
                    type="password"
                    value={metaToken}
                    onChange={(e) => setMetaToken(e.target.value)}
                    placeholder={metaHasToken ? "•••••••• (configurado)" : "Cole o token aqui"}
                    className="input"
                  />
                </label>
                <label className="block">
                  <span className="block text-xs text-nord-gray mb-1">ID da conta de anúncios</span>
                  <input
                    type="text"
                    value={metaAdAccountId}
                    onChange={(e) => setMetaAdAccountId(e.target.value)}
                    placeholder="Ex: 3975948865839697"
                    className="input"
                  />
                </label>
                <label className="block">
                  <span className="block text-xs text-nord-gray mb-1">Versão da Graph API</span>
                  <input
                    type="text"
                    value={metaGraphVersion}
                    onChange={(e) => setMetaGraphVersion(e.target.value)}
                    placeholder="v21.0"
                    className="input"
                  />
                </label>
                <label className="flex items-center gap-2 mt-5">
                  <input
                    type="checkbox"
                    checked={metaSyncEnabled}
                    onChange={(e) => setMetaSyncEnabled(e.target.checked)}
                  />
                  <span className="text-xs text-nord-gray">Sincronização automática diária ativa</span>
                </label>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 max-w-4xl mt-3">
                <label className="block">
                  <span className="block text-xs text-nord-gray mb-1">ID da conta do Instagram (opcional)</span>
                  <input
                    type="text"
                    value={metaInstagramAccountId}
                    onChange={(e) => setMetaInstagramAccountId(e.target.value)}
                    placeholder="Ex: 17841452307575010"
                    className="input"
                  />
                </label>
              </div>
              {metaAdAccountName && (
                <p className="text-xs text-nord-gray mt-2">
                  Conta de anúncios conectada: <span className="text-white">{metaAdAccountName}</span>
                </p>
              )}
              {metaInstagramUsername && (
                <p className="text-xs text-nord-gray mt-1">
                  Instagram conectado: <span className="text-white">@{metaInstagramUsername}</span>
                </p>
              )}
              <div className="flex items-center gap-3 mt-3">
                <button
                  onClick={saveMetaAdsConfig}
                  disabled={metaSaving}
                  className="bg-nord-blue hover:bg-nord-blue-light disabled:opacity-50 text-white text-sm font-medium rounded-lg py-2 px-4"
                >
                  {metaSaving ? "Salvando..." : "Salvar configuração"}
                </button>
                <button
                  onClick={syncMetaAdsNow}
                  disabled={metaSyncing || metaSyncingFull || !metaHasToken}
                  className="bg-nord-panel border border-nord-border hover:border-nord-blue disabled:opacity-50 text-white text-sm font-medium rounded-lg py-2 px-4"
                >
                  {metaSyncing ? "Sincronizando..." : "Sincronizar agora"}
                </button>
                <button
                  onClick={syncMetaAdsFullHistory}
                  disabled={metaSyncing || metaSyncingFull || !metaHasToken}
                  title="Busca todos os meses com campanhas desde o início da conta, um mês de cada vez (pode levar alguns minutos)"
                  className="bg-nord-panel border border-nord-border hover:border-nord-blue disabled:opacity-50 text-white text-sm font-medium rounded-lg py-2 px-4"
                >
                  {metaSyncingFull ? "Sincronizando histórico..." : "Sincronizar histórico completo"}
                </button>
                {metaAds.lastSyncAt && (
                  <span className="text-xs text-nord-gray">
                    Última sincronização: {format(new Date(metaAds.lastSyncAt), "dd/MM/yyyy HH:mm")}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-nord-gray mt-2">
                &quot;Sincronizar histórico completo&quot; busca todos os dados de campanhas desde até 36 meses atrás
                (o máximo permitido pelo Meta), não só os últimos 30 dias. Ela busca um mês de cada vez e mostra
                o progresso — não feche esta página enquanto estiver rodando. Se parar no meio por algum motivo,
                o que já foi sincronizado fica salvo; é só clicar de novo (ela recomeça do mês mais recente e
                segue voltando no tempo).
              </p>
              {metaMessage && <p className="text-xs text-nord-success mt-2">{metaMessage}</p>}
            </>
          )}
        </Section>
      )}

      {isAdmin && (
        <Section title="Integração Cardápio Web — status de pedidos (Open Delivery)">
          {cardapioWeb === null ? (
            <p className="text-xs text-amber-400 bg-amber-950/20 border border-amber-900/40 rounded-lg px-3 py-2">
              Você está no modo Grupo Nord (consolidado). Selecione uma loja específica no menu lateral para
              configurar a integração com o Cardápio Web.
            </p>
          ) : (
            <>
              <p className="text-xs text-nord-gray mb-4">
                Conecta o Portal à API Open Delivery do Cardápio Web (Configurações → Integrações → API Open
                Delivery, dentro do painel do Cardápio Web) para trazer o status de produção dos pedidos em tempo
                real. O segredo é armazenado de forma criptografada. Essa integração ainda está em teste — use o
                botão &quot;Testar conexão&quot; para verificar o resultado bruto antes de ativar.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 max-w-3xl">
                <label className="block">
                  <span className="block text-xs text-nord-gray mb-1">Id do Estabelecimento</span>
                  <input
                    type="text"
                    value={cwEstablishmentId}
                    onChange={(e) => setCwEstablishmentId(e.target.value)}
                    className="input"
                  />
                </label>
                <label className="block">
                  <span className="block text-xs text-nord-gray mb-1">Segredo do Estabelecimento</span>
                  <input
                    type="password"
                    value={cwSecret}
                    onChange={(e) => setCwSecret(e.target.value)}
                    placeholder={cwHasSecret ? "•••••••• (configurado)" : "Cole o segredo aqui"}
                    className="input"
                  />
                </label>
                <label className="flex items-center gap-2 mt-5">
                  <input type="checkbox" checked={cwSyncEnabled} onChange={(e) => setCwSyncEnabled(e.target.checked)} />
                  <span className="text-xs text-nord-gray">Sincronização automática ativa</span>
                </label>
              </div>
              <div className="flex items-center gap-3 mt-3">
                <button
                  onClick={saveCardapioWebConfig}
                  disabled={cwSaving}
                  className="bg-nord-blue hover:bg-nord-blue-light disabled:opacity-50 text-white text-sm font-medium rounded-lg py-2 px-4"
                >
                  {cwSaving ? "Salvando..." : "Salvar configuração"}
                </button>
                <button
                  onClick={testCardapioWebNow}
                  disabled={cwTesting || (!cwHasSecret && !cwSecret)}
                  className="bg-nord-panel border border-nord-border hover:border-nord-blue disabled:opacity-50 text-white text-sm font-medium rounded-lg py-2 px-4"
                >
                  {cwTesting ? "Testando..." : "Testar conexão"}
                </button>
                {cardapioWeb.lastTestAt && (
                  <span className="text-xs text-nord-gray">
                    Último teste: {format(new Date(cardapioWeb.lastTestAt), "dd/MM/yyyy HH:mm")}
                  </span>
                )}
              </div>
              {cwMessage && <p className="text-xs text-emerald-400 mt-2">{cwMessage}</p>}
              {cwTestResult && (
                <details className="mt-3" open>
                  <summary className="text-xs text-nord-gray cursor-pointer">Resultado detalhado do teste</summary>
                  <pre className="mt-2 text-[11px] text-nord-gray bg-nord-panel border border-nord-border rounded-lg p-3 overflow-x-auto whitespace-pre-wrap">
                    {cwTestResult}
                  </pre>
                </details>
              )}
            </>
          )}
        </Section>
      )}

      <Section title="Integrações e webhooks (em preparação)">
        <p className="text-xs text-nord-gray mb-4">
          O Portal Nord está preparado para receber dados automaticamente destas plataformas.
          As credenciais e o mapeamento de campos podem ser configurados assim que os
          convênios forem liberados.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {INTEGRATIONS.map((i) => (
            <div key={i.name} className="flex items-center justify-between bg-nord-panel border border-nord-border rounded-lg px-3 py-2.5">
              <div>
                <p className="text-sm text-white">{i.name}</p>
                <p className="text-xs text-nord-gray font-mono">{i.webhook}</p>
              </div>
              <Badge tone="warning">{i.status}</Badge>
            </div>
          ))}
        </div>
      </Section>

      {isAdmin && (
        <Section title="Auditoria — últimas alterações no sistema">
          <div className="overflow-x-auto nord-scrollbar">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-nord-gray border-b border-nord-border">
                  <th className="py-2 pr-4">Usuário</th>
                  <th className="py-2 pr-4">Ação</th>
                  <th className="py-2 pr-4">Entidade</th>
                  <th className="py-2 pr-4">Data</th>
                </tr>
              </thead>
              <tbody>
                {auditLogs.map((l) => (
                  <tr key={l.id} className="border-b border-nord-border/50">
                    <td className="py-2 pr-4 text-white">{l.userName}</td>
                    <td className="py-2 pr-4 text-nord-gray">{l.action}</td>
                    <td className="py-2 pr-4 text-nord-gray">{l.entityType}</td>
                    <td className="py-2 pr-4 text-nord-gray">{format(new Date(l.createdAt), "dd/MM/yyyy HH:mm")}</td>
                  </tr>
                ))}
                {auditLogs.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-4 text-center text-nord-gray">
                      Nenhum registro de auditoria ainda.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Section>
      )}

    </div>
  );
}
