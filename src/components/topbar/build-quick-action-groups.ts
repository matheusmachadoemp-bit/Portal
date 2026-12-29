import { ATALHO_SETORES, readAtalhosSetores, type AtalhoSetorKey } from "@/lib/atalhos-setores";
import { QUICK_ACTION_PACKAGES, type QuickActionGroup } from "./quick-actions";

/**
 * Miolo PURO (sem banco, sem sessão) do resolvedor de atalhos — separado de
 * `resolve-quick-actions.ts` só para poder ser testado sem Prisma (`build-quick-action-groups.test.ts`).
 * Quem usa no dia a dia é `resolveQuickActionGroups` (`resolve-quick-actions.ts`), que injeta aqui a
 * checagem real de permissão (`hasModulePermission`).
 *
 * Atalho é SÓ NAVEGAÇÃO: o que sai daqui nunca autoriza nada — só evita mostrar um botão que levaria
 * a um "acesso negado".
 */

export type QuickActionViewer = {
  /** Cargo da pessoa (`User.role`) — usado só nos atalhos que a tela de destino restringe por cargo. */
  role: string;
  /** Pacotes marcados na tela Usuários (`User.atalhosSetores`). Qualquer valor inválido é ignorado. */
  atalhosSetores: unknown;
};

/**
 * Quais pacotes a pessoa recebe, sempre na ordem oficial de `ATALHO_SETORES`:
 * - lista vazia (padrão de quem nunca foi configurado) = comportamento de antes, só "producao";
 * - lista com itens = SÓ esses pacotes.
 */
export function packageKeysForViewer(atalhosSetores: unknown): AtalhoSetorKey[] {
  const chosen = readAtalhosSetores(atalhosSetores);
  return chosen.length > 0 ? chosen : ["producao"];
}

/**
 * Monta os grupos de atalhos da pessoa: pacotes que ela recebe -> cada atalho filtrado por permissão
 * do módulo (`canViewModule`) e, quando exigido, por cargo -> grupo sem nenhum atalho visível some.
 * Devolve só dados simples (sem a regra de visibilidade), prontos para atravessar Server -> Client.
 */
export async function buildQuickActionGroups(
  viewer: QuickActionViewer,
  canViewModule: (moduleKey: string) => Promise<boolean>
): Promise<QuickActionGroup[]> {
  const packageKeys = packageKeysForViewer(viewer.atalhosSetores);

  // Cada módulo é consultado uma vez só, mesmo que vários atalhos dependam dele.
  const moduleKeys = new Set<string>();
  for (const key of packageKeys) {
    for (const def of QUICK_ACTION_PACKAGES[key]) moduleKeys.add(def.moduleKey);
  }
  const moduleList = [...moduleKeys];
  const allowed = await Promise.all(moduleList.map((moduleKey) => canViewModule(moduleKey)));
  const canView = new Map(moduleList.map((moduleKey, i) => [moduleKey, allowed[i]]));

  const groups: QuickActionGroup[] = [];
  for (const key of packageKeys) {
    const actions = QUICK_ACTION_PACKAGES[key]
      .filter((def) => canView.get(def.moduleKey) === true)
      .filter((def) => !def.roles || def.roles.includes(viewer.role))
      .map(({ key: actionKey, label, href, icon }) => ({ key: actionKey, label, href, icon }));
    if (actions.length === 0) continue;
    const label = ATALHO_SETORES.find((s) => s.key === key)?.label ?? key;
    groups.push({ key, label, actions });
  }
  return groups;
}
