import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ATALHO_SETORES,
  isAtalhoSetorKey,
  normalizeAtalhosSetores,
  readAtalhosSetores,
} from "@/lib/atalhos-setores";

function ok(input: unknown): string[] {
  const result = normalizeAtalhosSetores(input);
  assert.equal(result.ok, true, JSON.stringify(input));
  if (!result.ok) throw new Error("inalcançável");
  return result.value;
}

function erro(input: unknown): string {
  const result = normalizeAtalhosSetores(input);
  assert.equal(result.ok, false, JSON.stringify(input));
  if (result.ok) throw new Error("inalcançável");
  assert.ok(result.error.length > 0);
  return result.error;
}

test("lista oficial: chaves únicas, não vazias, com nome de exibição", () => {
  const keys = ATALHO_SETORES.map((s) => s.key);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.includes("producao"));
  assert.ok(keys.includes("financeiro-rh"));
  for (const s of ATALHO_SETORES) {
    assert.ok(s.key.length > 0);
    assert.ok(s.label.length > 0);
  }
});

test("isAtalhoSetorKey: só aceita a chave exata de um setor oficial", () => {
  assert.equal(isAtalhoSetorKey("producao"), true);
  assert.equal(isAtalhoSetorKey("financeiro-rh"), true);
  for (const bad of ["", " producao", "producao ", "Producao", "FINANCEIRO-RH", "financeiro_rh", "compras", "__proto__", "toString"]) {
    assert.equal(isAtalhoSetorKey(bad), false, JSON.stringify(bad));
  }
  for (const bad of [null, undefined, 1, true, {}, [], ["producao"]]) {
    assert.equal(isAtalhoSetorKey(bad), false, String(bad));
  }
});

test("normalize: lista vazia é válida (volta ao comportamento padrão)", () => {
  assert.deepEqual(ok([]), []);
});

test("normalize: um setor válido passa como veio", () => {
  assert.deepEqual(ok(["financeiro-rh"]), ["financeiro-rh"]);
  assert.deepEqual(ok(["producao"]), ["producao"]);
});

test("normalize: duplicatas somem", () => {
  assert.deepEqual(ok(["financeiro-rh", "financeiro-rh"]), ["financeiro-rh"]);
  assert.deepEqual(ok(["producao", "producao"]), ["producao"]);
});

test("normalize: a saída sai sempre na ordem da lista oficial, não na ordem recebida", () => {
  const oficial = ATALHO_SETORES.map((s) => s.key);
  const invertida = [...oficial].reverse();
  assert.deepEqual(ok(invertida), oficial);
  assert.deepEqual(ok(oficial), oficial);
});

test("normalize: o resultado nunca é a mesma referência do que entrou", () => {
  const entrada = ["financeiro-rh"];
  const saida = ok(entrada);
  assert.notStrictEqual(saida, entrada);
  saida.push("producao");
  assert.deepEqual(entrada, ["financeiro-rh"]);
});

test("normalize: não é array -> erro", () => {
  for (const bad of [null, undefined, "financeiro-rh", "", 0, 1, true, false, {}, { 0: "financeiro-rh", length: 1 }, new Set(["financeiro-rh"])]) {
    erro(bad);
  }
});

test("normalize: item que não é texto -> erro", () => {
  for (const bad of [[1], [null], [undefined], [true], [{}], [["producao"]], ["producao", 2], [{ key: "producao" }]]) {
    erro(bad);
  }
});

test("normalize: array esparso (buraco) -> erro, não é pulado em silêncio", () => {
  erro([, "producao"]);
});

test("normalize: chave desconhecida -> erro (mesmo junto de uma válida), com grafia exata exigida", () => {
  erro(["compras"]);
  erro(["financeiro-rh", "compras"]);
  for (const bad of [[""], [" producao"], ["Producao"], ["FINANCEIRO-RH"], ["financeiro_rh"], ["__proto__"], ["constructor"]]) {
    erro(bad);
  }
});

test("normalize: mensagem de erro de chave desconhecida cita a chave, truncada", () => {
  assert.match(erro(["compras"]), /compras/);
  const longa = "x".repeat(500);
  const msg = erro([longa]);
  assert.ok(msg.length < 200, `mensagem longa demais (${msg.length})`);
});

test("normalize: mais itens que o número de setores -> erro (mesmo repetindo uma chave válida)", () => {
  const demais = Array.from({ length: ATALHO_SETORES.length + 1 }, () => "financeiro-rh");
  erro(demais);
  erro(Array.from({ length: 1000 }, () => "producao"));
});

test("normalize: exatamente o número de setores, todos distintos, passa", () => {
  assert.equal(ok(ATALHO_SETORES.map((s) => s.key)).length, ATALHO_SETORES.length);
});

test("readAtalhosSetores: valor que não é lista (token antigo/ausente) vira []", () => {
  for (const raw of [undefined, null, "financeiro-rh", 0, true, {}, { length: 1, 0: "producao" }]) {
    assert.deepEqual(readAtalhosSetores(raw), [], String(raw));
  }
});

test("readAtalhosSetores: descarta chave desconhecida/duplicata e devolve na ordem oficial", () => {
  assert.deepEqual(readAtalhosSetores(["financeiro-rh", "removida", "producao", "producao", 3, null]), [
    "producao",
    "financeiro-rh",
  ]);
  assert.deepEqual(readAtalhosSetores([]), []);
  assert.deepEqual(readAtalhosSetores(["financeiro-rh"]), ["financeiro-rh"]);
});
