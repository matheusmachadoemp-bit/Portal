import Link from "next/link";
import { Section } from "@/components/ui/stat-card";
import { DynamicIcon } from "@/components/dynamic-icon";
import { getCurrentUserProfile } from "@/lib/user-profile";
import { resolveQuickActionGroups } from "@/components/topbar/resolve-quick-actions";

/**
 * Bloco "Atalhos rápidos" da tela de Início — pedido do Matheus: quem entra no portal já enxerga,
 * logo no topo da tela inicial, botões grandes para as telas que mais usa (ex.: a pessoa do
 * Financeiro/RH chega em Contas a Pagar, Conciliação bancária, Ponto eletrônico, Colaboradores,
 * Financeiro do RH e Histórico de Contagem com um toque). É o MESMO componente nos dois tipos de
 * Início (gerencial e clássico), no mesmo lugar: primeiro bloco, logo abaixo do título.
 *
 * Quando aparece: só se a pessoa tem ao menos um pacote marcado na tela Usuários
 * (`User.atalhosSetores`) E sobrou ao menos um atalho que ela consegue abrir. Com a lista vazia
 * (quem nunca foi configurado) devolve `null` — o Início fica exatamente como era, sem bloco novo
 * e sem espaço vazio. (A barra superior, em compensação, segue mostrando o pacote "Produção" para
 * quem não tem lista — ver `resolveQuickActionGroups`.)
 *
 * Os atalhos vêm do MESMO resolvedor da barra superior (`resolveQuickActionGroups`, no servidor):
 * cada um já é filtrado por permissão do módulo e, quando a tela de destino exige, por cargo —
 * nunca leva a um "acesso negado". Atalho é só navegação: nada aqui autoriza nada.
 *
 * Cada atalho é um botão grande (o cartão inteiro é o link, altura mínima de 96px, ícone de 24px
 * + nome em até 2 linhas) — alvo de toque confortável pro tablet e pro celular. Grade: 2 colunas
 * no celular, 3 a partir de `md` (768px) e 6 a partir de `xl` (1280px, onde os 6 atalhos do
 * pacote Financeiro / RH cabem numa linha só). Com 2 ou mais pacotes, cada um ganha um subtítulo.
 */
export async function AtalhosRapidosInicio() {
  const user = await getCurrentUserProfile();
  if (!user || user.atalhosSetores.length === 0) return null;

  const groups = await resolveQuickActionGroups({
    userId: user.id,
    role: user.role,
    atalhosSetores: user.atalhosSetores,
  });
  if (groups.length === 0) return null;

  const showGroupTitles = groups.length >= 2;

  return (
    <Section title="Atalhos rápidos">
      <div className="space-y-4">
        {groups.map((group) => (
          <div key={group.key}>
            {showGroupTitles && (
              <h4 className="text-xs font-semibold uppercase tracking-wide text-nord-gray mb-2">{group.label}</h4>
            )}
            <ul className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
              {group.actions.map((action) => (
                <li key={action.key} className="min-w-0">
                  <Link
                    href={action.href}
                    title={action.label}
                    className="group flex h-full min-h-24 flex-col items-center justify-center gap-2 rounded-xl border border-nord-border bg-nord-panel px-3 py-3 text-center transition hover:border-nord-blue hover:bg-nord-blue/10 active:bg-nord-blue/20 motion-safe:active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-nord-blue-light"
                  >
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-nord-blue/15 text-nord-blue-light transition group-hover:bg-nord-blue group-hover:text-white">
                      <DynamicIcon name={action.icon} size={24} />
                    </span>
                    <span className="line-clamp-2 text-sm font-medium leading-tight text-white">{action.label}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Section>
  );
}
