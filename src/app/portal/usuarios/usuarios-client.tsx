"use client";

import { useEffect, useState } from "react";
import { Plus, Pencil, Trash2, Eye, EyeOff, ChevronDown, ChevronRight, AlertCircle } from "lucide-react";
import { Section, Badge } from "@/components/ui/stat-card";
import { Modal, ConfirmDialog } from "@/components/ui/modal";
import { format } from "date-fns";
import { ATALHO_SETORES } from "@/lib/atalhos-setores";
import { QUICK_ACTION_PACKAGES } from "@/components/topbar/quick-actions";

type UserDTO = {
  id: string;
  name: string;
  email: string;
  role: string;
  active: boolean;
  phone: string | null;
  lastLoginAt: string | null;
  lastActivityAt: string | null;
  createdAt: string;
  pushSubscriptionsCount: number;
  permissions: { moduleKey: string; level: string }[];
  empresaIds: string[];
  canViewGrupoNord: boolean;
  defaultEmpresaId: string | null;
  permissionProfileId: string | null;
  employeeId: string | null;
  /** Pacotes de atalhos rápidos marcados para a pessoa (`User.atalhosSetores`, só navegação). */
  atalhosSetores: string[];
};

type EmployeeOption = {
  id: string;
  name: string;
  cargo: string;
  status: string;
  empresa: { name: string };
};

const ROLES = ["ADMINISTRADOR", "GESTOR", "GERENTE", "SUPERVISOR", "COLABORADOR"];
// Papéis OPERACIONAIS — espelha `OPERATIONAL_ROLES` de `src/app/api/usuarios/route.ts` (qualquer
// mudança lá precisa ser replicada aqui). Só na CRIAÇÃO (nunca ao editar, ver `submit()`): exige
// vínculo com ficha de RH (`employeeId`) desde o nascimento do usuário, pra RH/Universidade/
// Checklist nunca contarem a mesma pessoa como gente diferente por falta desse vínculo.
const OPERATIONAL_ROLES = ["GERENTE", "SUPERVISOR", "COLABORADOR"];
const ROLE_TONE: Record<string, "default" | "success" | "warning" | "danger" | "info"> = {
  ADMINISTRADOR: "danger",
  GESTOR: "info",
  GERENTE: "info",
  SUPERVISOR: "warning",
  COLABORADOR: "default",
};

// Rótulo dos status de ficha de RH que não sejam "ativo" — ajuda a evitar vincular por engano
// uma ficha de alguém que já saiu ou está afastado (mesmo vocabulário de colaboradores-client.tsx).
const EMPLOYEE_STATUS_LABEL: Record<string, string> = {
  FERIAS: "Férias",
  AFASTADO: "Afastado",
  DESLIGADO: "Desligado",
};

// "Último acesso" exibido na tabela abaixo é o MAIOR entre `lastLoginAt` (só o instante
// exato do login, ver `authorize` em `src/auth.ts`) e `lastActivityAt` (atualizado, com
// throttle de ~5min, a cada página carregada enquanto logado — ver callback `jwt` no mesmo
// arquivo). Precisa comparar os dois porque, nos primeiros minutos depois de um login, o
// `jwt` pode ainda não ter rodado de novo (throttle) — nesse intervalo `lastLoginAt` é
// momentaneamente a informação mais recente disponível. Depois da primeira requisição
// seguinte ao login, `lastActivityAt` passa a ser sempre ≥ `lastLoginAt` (todo login já
// dispara o `jwt` na sequência), mas calcular o maior dos dois cobre os dois casos sem
// depender de qual aconteceu por último.
function lastAccessAt(u: Pick<UserDTO, "lastLoginAt" | "lastActivityAt">): string | null {
  if (!u.lastLoginAt) return u.lastActivityAt;
  if (!u.lastActivityAt) return u.lastLoginAt;
  return new Date(u.lastActivityAt) > new Date(u.lastLoginAt) ? u.lastActivityAt : u.lastLoginAt;
}

const emptyForm = {
  name: "",
  email: "",
  password: "",
  role: "COLABORADOR",
  phone: "",
  active: true,
  canViewGrupoNord: false,
  defaultEmpresaId: "",
  permissionProfileId: "",
  employeeId: "",
};

export function UsuariosClient({
  initialUsers,
  modules,
  currentUserId,
  currentUserRole,
  empresas,
  profiles,
}: {
  initialUsers: UserDTO[];
  modules: readonly { key: string; label: string; subcategories?: { key: string; label: string }[] }[];
  currentUserId: string;
  currentUserRole: string;
  empresas: { id: string; name: string }[];
  profiles: { id: string; name: string }[];
}) {
  const availableRoles = currentUserRole === "ADMINISTRADOR" ? ROLES : ROLES.filter((r) => r !== "ADMINISTRADOR");
  const [users, setUsers] = useState(initialUsers);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<UserDTO | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [permissions, setPermissions] = useState<Record<string, string>>({});
  const [expandedModules, setExpandedModules] = useState<Record<string, boolean>>({});
  const [empresaIds, setEmpresaIds] = useState<string[]>([]);
  // Pacotes de atalhos rápidos marcados no formulário (chaves de `ATALHO_SETORES`). É um Set para
  // o valor enviado ao servidor ser sempre uma lista de chaves DISTINTAS. Só navegação: nunca
  // libera nem bloqueia o acesso a nenhuma tela.
  const [atalhosSetores, setAtalhosSetores] = useState<Set<string>>(new Set());
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [showFormPassword, setShowFormPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [employeesError, setEmployeesError] = useState<string | null>(null);

  // Carrega a lista de fichas de RH uma vez (reaproveita GET /api/rh/employees, já usada pela
  // tela de Colaboradores/Ocorrências) para popular o campo "Ficha de funcionário (RH)" do
  // formulário — tanto no criar quanto no editar.
  useEffect(() => {
    fetch("/api/rh/employees")
      .then(async (res) => {
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data?.error ?? "Não foi possível carregar a lista de fichas de RH.");
        }
        return res.json();
      })
      .then((data) => setEmployees(data.employees ?? []))
      .catch((err) =>
        setEmployeesError(err instanceof Error ? err.message : "Não foi possível carregar a lista de fichas de RH.")
      );
  }, []);

  // Fichas já vinculadas a OUTRO usuário (não conta o vínculo atual de quem está sendo editado):
  // a API já bloqueia a troca com uma mensagem clara, mas indicar aqui evita que o admin escolha
  // uma opção que vai falhar.
  const linkedEmployeeIds = new Set(
    users.filter((u) => u.employeeId && u.id !== editing?.id).map((u) => u.employeeId as string)
  );
  // A lista de fichas vem filtrada pela loja ativa no seletor do topo (ou todas, no modo Grupo
  // Nord — ver GET /api/rh/employees). Só mostra o nome da loja em cada opção quando há mais de
  // uma entre as fichas carregadas, pra não poluir a lista no caso comum (loja única).
  const showEmpresaHint = new Set(employees.map((emp) => emp.empresa.name)).size > 1;
  // Só na criação: ficha de RH obrigatória para papel operacional — ver OPERATIONAL_ROLES e a
  // checagem equivalente em `submit()`. Usado só pra indicação visual (label/borda/texto de
  // ajuda) — a validação de verdade (que bloqueia o envio) é a de `submit()`.
  const employeeRequired = !editing && OPERATIONAL_ROLES.includes(form.role);

  function setPermission(key: string, level: string) {
    setPermissions((p) => ({ ...p, [key]: level }));
  }

  function clearPermission(key: string) {
    setPermissions((p) => {
      const next = { ...p };
      delete next[key];
      return next;
    });
  }

  function toggleEmpresa(id: string) {
    setEmpresaIds((prev) => (prev.includes(id) ? prev.filter((e) => e !== id) : [...prev, id]));
  }

  function toggleAtalhoSetor(key: string) {
    setAtalhosSetores((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function refresh() {
    const res = await fetch("/api/usuarios");
    const data = await res.json();
    setUsers(data.users);
  }

  function openNew() {
    setEditing(null);
    setForm(emptyForm);
    setPermissions({});
    setExpandedModules({});
    setEmpresaIds([]);
    setAtalhosSetores(new Set());
    setShowFormPassword(false);
    setFormError(null);
    setShowForm(true);
  }

  function openEdit(u: UserDTO) {
    setFormError(null);
    setEditing(u);
    setForm({
      name: u.name,
      email: u.email,
      password: "",
      role: u.role,
      phone: u.phone ?? "",
      active: u.active,
      canViewGrupoNord: u.canViewGrupoNord,
      defaultEmpresaId: u.defaultEmpresaId ?? "",
      permissionProfileId: u.permissionProfileId ?? "",
      employeeId: u.employeeId ?? "",
    });
    const perm: Record<string, string> = {};
    u.permissions.forEach((p) => (perm[p.moduleKey] = p.level));
    setPermissions(perm);
    const expanded: Record<string, boolean> = {};
    u.permissions.forEach((p) => {
      const [moduleKey, subKey] = p.moduleKey.split(":");
      if (subKey) expanded[moduleKey] = true;
    });
    setExpandedModules(expanded);
    setEmpresaIds(u.empresaIds);
    // Abre com o que está GRAVADO para a pessoa (vem de `page.tsx`/`GET /api/usuarios`) — nunca
    // vazio por omissão, senão salvar outro campo apagaria os atalhos dela.
    setAtalhosSetores(new Set(u.atalhosSetores));
    setShowFormPassword(false);
    setShowForm(true);
  }

  async function submit() {
    if (submitting) return;
    setFormError(null);
    if (!form.name.trim()) {
      setFormError("Informe o nome do usuário.");
      return;
    }
    if (!form.email.trim()) {
      setFormError("Informe o e-mail do usuário.");
      return;
    }
    // Só na criação (nunca ao editar — ver comentário de OPERATIONAL_ROLES acima e o motivo em
    // src/app/api/usuarios/[id]/route.ts): papel operacional sem ficha de RH vinculada não entra.
    if (!editing && OPERATIONAL_ROLES.includes(form.role) && !form.employeeId) {
      setFormError(
        "Para o nível de acesso Gerente, Supervisor ou Colaborador, selecione a ficha de funcionário (RH) deste usuário."
      );
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        ...form,
        defaultEmpresaId: form.defaultEmpresaId || empresaIds[0] || null,
        permissions: Object.entries(permissions).map(([moduleKey, level]) => ({ moduleKey, level })),
        empresaIds,
        // Sempre a lista corrente (inclusive no PATCH) e sem repetição — o servidor valida de novo.
        atalhosSetores: Array.from(atalhosSetores),
      };
      const res = editing
        ? await fetch(`/api/usuarios/${editing.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          })
        : await fetch("/api/usuarios", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setFormError(data?.error ?? "Não foi possível salvar o usuário.");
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
    setDeleteError(null);
    const res = await fetch(`/api/usuarios/${confirmDeleteId}`, { method: "DELETE" });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setDeleteError(data.error ?? "Não foi possível excluir o usuário.");
      return;
    }
    setConfirmDeleteId(null);
    refresh();
  }

  return (
    <Section
      title="Usuários do portal"
      action={
        <div className="flex items-center gap-2">
          <button
            onClick={openNew}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs bg-nord-blue hover:bg-nord-blue-light text-white font-medium"
          >
            <Plus size={13} /> Novo usuário
          </button>
        </div>
      }
    >
      <div className="overflow-x-auto nord-scrollbar">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-nord-gray border-b border-nord-border">
              <th className="py-2 pr-4">Nome</th>
              <th className="py-2 pr-4">E-mail</th>
              <th className="py-2 pr-4">Nível</th>
              <th className="py-2 pr-4">Status</th>
              <th className="py-2 pr-4">Notificações</th>
              <th className="py-2 pr-4">Último acesso</th>
              <th className="py-2 pr-4"></th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => {
              const accessAt = lastAccessAt(u);
              return (
                <tr key={u.id} className="border-b border-nord-border/50 hover:bg-white/5">
                  <td className="py-2.5 pr-4 text-white">{u.name}</td>
                  <td className="py-2.5 pr-4 text-nord-gray">{u.email}</td>
                  <td className="py-2.5 pr-4">
                    <Badge tone={ROLE_TONE[u.role]}>{u.role}</Badge>
                  </td>
                  <td className="py-2.5 pr-4">
                    <Badge tone={u.active ? "success" : "danger"}>{u.active ? "Ativo" : "Inativo"}</Badge>
                  </td>
                  <td className="py-2.5 pr-4">
                    <div className="flex items-center gap-1.5 whitespace-nowrap">
                      <Badge tone={u.pushSubscriptionsCount > 0 ? "success" : "default"}>
                        {u.pushSubscriptionsCount > 0 ? "Ativas" : "Desativadas"}
                      </Badge>
                      {u.pushSubscriptionsCount > 0 && (
                        <span className="text-[11px] text-nord-gray">
                          {u.pushSubscriptionsCount} dispositivo{u.pushSubscriptionsCount > 1 ? "s" : ""}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-2.5 pr-4 text-nord-gray">
                    {accessAt ? format(new Date(accessAt), "dd/MM/yyyy HH:mm") : "Nunca acessou"}
                  </td>
                  <td className="py-2.5 pr-4">
                    <div className="flex items-center gap-2 justify-end">
                      <button onClick={() => openEdit(u)} className="text-nord-gray hover:text-white">
                        <Pencil size={14} />
                      </button>
                      {u.id !== currentUserId && (
                        <button onClick={() => setConfirmDeleteId(u.id)} className="text-nord-gray hover:text-nord-danger">
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <Modal open={showForm} onClose={() => setShowForm(false)} title={editing ? "Editar usuário" : "Novo usuário"} widthClass="max-w-xl">
        {formError && <p className="text-xs text-nord-danger mb-3">{formError}</p>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Nome">
            <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="input" />
          </Field>
          <Field label="E-mail">
            <input required type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="input" />
          </Field>
          <Field label={editing ? "Nova senha (opcional)" : "Senha inicial"}>
            <div className="relative">
              <input
                type={showFormPassword ? "text" : "password"}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                className="input pr-8"
                placeholder={editing ? "Deixe em branco para manter a atual" : "Defina uma senha inicial"}
              />
              <button
                type="button"
                onClick={() => setShowFormPassword((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-nord-gray hover:text-white"
                tabIndex={-1}
              >
                {showFormPassword ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
          </Field>
          <Field label="Telefone">
            <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="input" />
          </Field>
          <Field label="Nível de acesso">
            <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} className="input">
              {availableRoles.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Status">
            <select
              value={form.active ? "1" : "0"}
              onChange={(e) => setForm({ ...form, active: e.target.value === "1" })}
              className="input"
            >
              <option value="1">Ativo</option>
              <option value="0">Inativo</option>
            </select>
          </Field>
          <Field label="Perfil de permissão">
            <select
              value={form.permissionProfileId}
              onChange={(e) => setForm({ ...form, permissionProfileId: e.target.value })}
              className="input"
            >
              <option value="">— nenhum selecionado (usa o perfil padrão do Nível de acesso) —</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={employeeRequired ? "Ficha de funcionário (RH) *" : "Ficha de funcionário (RH)"}>
            <select
              value={form.employeeId}
              onChange={(e) => setForm({ ...form, employeeId: e.target.value })}
              required={employeeRequired}
              className={`input ${employeeRequired && !form.employeeId ? "border-nord-danger/70" : ""}`}
            >
              <option value="">Nenhuma</option>
              {form.employeeId && !employees.some((emp) => emp.id === form.employeeId) && (
                <option value={form.employeeId}>Ficha atual (detalhes indisponíveis no momento)</option>
              )}
              {employees.map((emp) => {
                const linkedToOther = linkedEmployeeIds.has(emp.id);
                const empresaNote = showEmpresaHint ? ` · ${emp.empresa.name}` : "";
                const statusNote = emp.status !== "ATIVO" ? ` · ${EMPLOYEE_STATUS_LABEL[emp.status] ?? emp.status}` : "";
                return (
                  <option key={emp.id} value={emp.id} disabled={linkedToOther}>
                    {emp.name} — {emp.cargo}
                    {empresaNote}
                    {statusNote}
                    {linkedToOther ? " · já vinculada a outro usuário" : ""}
                  </option>
                );
              })}
            </select>
            {employeesError ? (
              <p className="text-[11px] text-nord-warning mt-1">{employeesError}</p>
            ) : employeeRequired ? (
              <p className="text-[11px] text-nord-warning mt-1">
                Obrigatório para o nível de acesso Gerente, Supervisor ou Colaborador — é o que permite computar
                pontuação, conquistas e os dados de RH/Universidade/Checklist deste colaborador como uma pessoa
                só, além de ser necessário pra preencher o Fechamento do Dia (Gerente, Chef de Salão ou Chef de
                Cozinha). A lista mostra as fichas da loja ativa no seletor do topo (ou de todas, no modo Grupo
                Nord).
              </p>
            ) : (
              <p className="text-[11px] text-nord-gray mt-1">
                Opcional para Administrador/Gestor. Necessário também pra quem vai preencher o Fechamento do Dia
                (Gerente, Chef de Salão ou Chef de Cozinha). Deixe em &quot;Nenhuma&quot; se este usuário não tem
                ficha de RH. A lista mostra as fichas da loja ativa no seletor do topo (ou de todas, no modo
                Grupo Nord).
              </p>
            )}
          </Field>
        </div>

        <fieldset className="mt-5">
          <legend className="text-sm text-white font-medium mb-1">Atalhos rápidos</legend>
          <p className="text-[11px] text-nord-gray mb-2">
            Marque as áreas que esta pessoa mais usa. Isso só escolhe quais atalhos aparecem na barra superior e
            na tela de Início — não libera nem bloqueia o acesso a nenhuma tela.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {ATALHO_SETORES.map((setor) => {
              const checked = atalhosSetores.has(setor.key);
              const titleId = `atalho-setor-${setor.key}-titulo`;
              const descId = `atalho-setor-${setor.key}-descricao`;
              return (
                <label
                  key={setor.key}
                  className={`flex items-start gap-2 bg-nord-panel border rounded-lg px-3 py-2 cursor-pointer transition has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-nord-blue-light ${
                    checked ? "border-nord-blue" : "border-nord-border"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleAtalhoSetor(setor.key)}
                    aria-labelledby={titleId}
                    aria-describedby={descId}
                    className="accent-nord-blue mt-0.5 shrink-0"
                  />
                  <span className="min-w-0">
                    <span id={titleId} className="block text-xs text-white font-medium">
                      {setor.label}
                    </span>
                    <span id={descId} className="block text-[11px] text-nord-gray mt-0.5">
                      {QUICK_ACTION_PACKAGES[setor.key].map((a) => a.label).join(", ")}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        {form.role !== "ADMINISTRADOR" && form.role !== "GESTOR" && (
          <div className="mt-5">
            <h4 className="text-sm text-white font-medium mb-2">Acesso às lojas</h4>
            <div className="grid grid-cols-2 gap-2">
              {empresas.map((e) => (
                <label
                  key={e.id}
                  className="flex items-center gap-2 bg-nord-panel border border-nord-border rounded-lg px-3 py-2 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={empresaIds.includes(e.id)}
                    onChange={() => toggleEmpresa(e.id)}
                    className="accent-nord-blue"
                  />
                  <span className="text-xs text-nord-gray">{e.name}</span>
                </label>
              ))}
            </div>
            {empresaIds.length > 0 && (
              <div className="mt-2">
                <Field label="Loja padrão ao entrar">
                  <select
                    value={form.defaultEmpresaId}
                    onChange={(e) => setForm({ ...form, defaultEmpresaId: e.target.value })}
                    className="input"
                  >
                    <option value="">Primeira loja com acesso</option>
                    {empresas
                      .filter((e) => empresaIds.includes(e.id))
                      .map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.name}
                        </option>
                      ))}
                  </select>
                </Field>
              </div>
            )}
            <label className="flex items-center gap-2 mt-2">
              <input
                type="checkbox"
                checked={form.canViewGrupoNord}
                onChange={(e) => setForm({ ...form, canViewGrupoNord: e.target.checked })}
                className="accent-nord-blue"
              />
              <span className="text-xs text-nord-gray">
                Pode visualizar o Grupo Nord (consolidado entre lojas)
              </span>
            </label>
          </div>
        )}

        {form.role !== "ADMINISTRADOR" && (
          <div className="mt-5">
            <h4 className="text-sm text-white font-medium mb-1">Permissões personalizadas por módulo</h4>
            <p className="text-[11px] text-nord-gray mb-2">
              Deixe em branco para seguir o perfil de permissão. Ajuste aqui só o que precisa ser diferente para
              este usuário — inclusive por subcategoria, clicando na seta para abrir a lista de telas do módulo.
            </p>
            <div className="grid grid-cols-2 gap-2">
              {modules.map((m) => {
                const subs = m.subcategories ?? [];
                const expanded = !!expandedModules[m.key];
                return (
                  <div key={m.key} className="bg-nord-panel border border-nord-border rounded-lg px-3 py-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1 min-w-0">
                        {subs.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setExpandedModules((e) => ({ ...e, [m.key]: !e[m.key] }))}
                            className="text-nord-gray hover:text-white shrink-0"
                          >
                            {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                          </button>
                        )}
                        <span className="text-xs text-nord-gray truncate">{m.label}</span>
                      </div>
                      <select
                        value={permissions[m.key] ?? ""}
                        onChange={(e) =>
                          e.target.value ? setPermission(m.key, e.target.value) : clearPermission(m.key)
                        }
                        className="perm-select bg-transparent text-xs text-white outline-none shrink-0"
                      >
                        <option value="">Igual ao perfil</option>
                        <option value="NENHUM">Sem acesso</option>
                        <option value="VISUALIZAR">Visualizar</option>
                        <option value="EXECUTAR">Executar</option>
                        <option value="EDITAR">Editar</option>
                        <option value="TOTAL">Total</option>
                      </select>
                    </div>
                    {(m.key === "rh" || m.key === "financeiro") && form.role === "COLABORADOR" && (
                      <p className="mt-1.5 flex items-start gap-1 text-[10px] text-nord-warning">
                        <AlertCircle size={11} className="shrink-0 mt-[1px]" />
                        <span>
                          Também exige Nível de acesso Supervisor ou maior em parte das telas deste módulo — com
                          Colaborador, este ajuste sozinho não libera o acesso.
                        </span>
                      </p>
                    )}
                    {expanded && subs.length > 0 && (
                      <div className="mt-2 pl-4 space-y-1.5 border-l border-nord-border">
                        {subs.map((sub) => {
                          const key = `${m.key}:${sub.key}`;
                          return (
                            <div key={key} className="flex items-center justify-between gap-2">
                              <span className="text-[11px] text-nord-gray truncate">{sub.label}</span>
                              <select
                                value={permissions[key] ?? ""}
                                onChange={(e) =>
                                  e.target.value ? setPermission(key, e.target.value) : clearPermission(key)
                                }
                                className="perm-select bg-transparent text-[11px] text-white outline-none shrink-0"
                              >
                                <option value="">Igual à categoria</option>
                                <option value="NENHUM">Sem acesso</option>
                                <option value="VISUALIZAR">Visualizar</option>
                                <option value="EXECUTAR">Executar</option>
                                <option value="EDITAR">Editar</option>
                                <option value="TOTAL">Total</option>
                              </select>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <button
          onClick={submit}
          disabled={submitting}
          className="w-full mt-4 bg-nord-blue hover:bg-nord-blue-light disabled:opacity-50 text-white text-sm font-medium rounded-lg py-2.5"
        >
          {submitting ? "Salvando..." : "Salvar usuário"}
        </button>
      </Modal>

      <ConfirmDialog
        open={!!confirmDeleteId}
        title="Excluir usuário"
        message={
          deleteError ?? "Tem certeza que deseja excluir este usuário? Ele perderá acesso ao portal imediatamente."
        }
        onConfirm={doDelete}
        onCancel={() => {
          setConfirmDeleteId(null);
          setDeleteError(null);
        }}
        confirmLabel={deleteError ? "Tentar novamente" : "Excluir"}
        danger
      />

      <style jsx global>{`
        .perm-select {
          color-scheme: dark;
        }
      `}</style>
    </Section>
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
