// "Pacotes de atalhos rápidos" por pessoa (`User.atalhosSetores`, ver `prisma/schema.prisma`).
//
// IMPORTANTE — este campo é SÓ NAVEGAÇÃO. Ele decide apenas QUAIS atalhos aparecem na barra
// superior para a pessoa; NUNCA autoriza nada. Quem decide se a pessoa pode abrir/usar uma tela
// continua sendo `hasModulePermission` (`@/lib/authz`) e o cargo (`Role`) conferidos em cada
// página/rota/server action. Um atalho para uma tela sem permissão leva a pessoa a uma negação
// normal; a ausência de um atalho nunca esconde nem libera acesso a nada. Por isso nenhum código
// de autorização deve ler este campo.
//
// Arquivo puro (sem banco, sem sessão, sem import de Node) de propósito: a lista oficial de
// setores e a validação do que entra/sai do campo ficam testáveis sem banco
// (`atalhos-setores.test.ts`) e podem ser importadas tanto por rota de API quanto por componente.
//
// Para criar um setor novo (ex.: "compras", "marketing"): acrescente UMA linha em
// `ATALHO_SETORES` abaixo (a `key` fica gravada no banco, então nunca renomeie uma chave já em
// uso — crie outra) e cadastre as ações do pacote na parte visual (`quick-actions`). Nenhuma
// migration é necessária: o campo é uma lista de texto livre no banco, validada aqui.
//
// Semântica da lista gravada em `User.atalhosSetores`:
// - vazia (padrão) = comportamento de antes: só o pacote "producao", liberado pela permissão do
//   módulo (regra mantida na parte visual);
// - com itens = a pessoa recebe SÓ esses pacotes.

export const ATALHO_SETORES = [
  { key: "producao", label: "Produção" },
  { key: "financeiro-rh", label: "Financeiro / RH" },
] as const;

export type AtalhoSetorKey = (typeof ATALHO_SETORES)[number]["key"];

/** `true` se `value` é exatamente a chave de um setor da lista oficial (sem tolerância a espaço/caixa). */
export function isAtalhoSetorKey(value: unknown): value is AtalhoSetorKey {
  return typeof value === "string" && ATALHO_SETORES.some((s) => s.key === value);
}

export type NormalizeAtalhosSetoresResult =
  | { ok: true; value: AtalhoSetorKey[] }
  | { ok: false; error: string };

/**
 * Valida e normaliza o que chega do cliente (corpo de `POST`/`PATCH /api/usuarios`) para gravar em
 * `User.atalhosSetores`. Estrito de propósito — qualquer coisa fora do formato é erro (a rota
 * devolve 400), nunca é "consertada" em silêncio:
 *
 * - precisa ser um array (`null`, texto, objeto, número... são erro);
 * - no máximo `ATALHO_SETORES.length` itens (trava contra lista gigante; como duplicata é
 *   descartada abaixo, nunca existe motivo legítimo para mandar mais itens que setores);
 * - cada item precisa ser texto e uma chave da lista oficial (chave desconhecida é erro, não é
 *   ignorada — evita gravar lixo e acusa erro de digitação do cliente);
 * - duplicatas somem e o resultado sai SEMPRE na ordem da lista oficial (não na ordem recebida),
 *   então dois pedidos equivalentes gravam exatamente o mesmo valor.
 *
 * Lista vazia é válida (`[]` = "volta ao comportamento padrão"). A decisão de "campo ausente = não
 * altera nada" é da rota (ela nem chama esta função quando o campo não veio no corpo).
 */
export function normalizeAtalhosSetores(input: unknown): NormalizeAtalhosSetoresResult {
  if (!Array.isArray(input)) {
    return { ok: false, error: "Os atalhos do usuário precisam ser uma lista de setores." };
  }
  if (input.length > ATALHO_SETORES.length) {
    return {
      ok: false,
      error: `Lista de atalhos grande demais: há apenas ${ATALHO_SETORES.length} setores disponíveis.`,
    };
  }

  const wanted = new Set<string>();
  // `for...of` (e não `forEach`/`map`) para que "buracos" de array esparso (`[ , "x"]`) cheguem
  // aqui como `undefined` e caiam na checagem de tipo, em vez de serem pulados em silêncio.
  for (const item of input) {
    if (typeof item !== "string") {
      return { ok: false, error: "Cada atalho do usuário precisa ser o nome de um setor (texto)." };
    }
    if (!isAtalhoSetorKey(item)) {
      return { ok: false, error: `Setor de atalhos desconhecido: "${item.slice(0, 40)}".` };
    }
    wanted.add(item);
  }

  return { ok: true, value: ATALHO_SETORES.map((s) => s.key).filter((key) => wanted.has(key)) };
}

/**
 * Leitura TOLERANTE, para o que já está gravado/no token (nunca para entrada de cliente — para
 * isso use `normalizeAtalhosSetores`): aceita qualquer coisa, devolve só as chaves válidas, sem
 * duplicata e na ordem oficial, e `[]` para qualquer valor que não seja lista (ex.: token antigo
 * emitido antes do campo existir). Nunca lança. Uma chave que deixou de existir na lista oficial
 * simplesmente some da leitura em vez de quebrar a barra superior.
 */
export function readAtalhosSetores(raw: unknown): AtalhoSetorKey[] {
  if (!Array.isArray(raw)) return [];
  return ATALHO_SETORES.map((s) => s.key).filter((key) => raw.includes(key));
}
