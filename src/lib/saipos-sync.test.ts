import { test } from "node:test";
import assert from "node:assert/strict";
import { looksLikeJwt, stripBearerPrefix } from "@/lib/saipos-sync";

test("looksLikeJwt: aceita o formato de 3 partes separadas por ponto (mesmo com conteúdo fake)", () => {
  assert.equal(looksLikeJwt("eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.4sM-fakeSignature"), true);
  assert.equal(looksLikeJwt("a.b.c"), true);
});

test("looksLikeJwt: rejeita valores sem o formato básico de JWT", () => {
  for (const bad of [
    "",
    "não-é-um-token",
    "um-valor-qualquer-sem-ponto",
    "só.duas.partes.demais", // 4 partes
    "só-uma.parte",
    "parte1..parte3", // parte do meio vazia
    ".parte2.parte3", // primeira parte vazia
    "parte1.parte2.", // última parte vazia
    "..",
  ]) {
    assert.equal(looksLikeJwt(bad), false, bad);
  }
});

test("stripBearerPrefix: remove 'Bearer ' (qualquer caixa, qualquer quantidade de espaço depois)", () => {
  assert.equal(stripBearerPrefix("Bearer eyJhbGciOiJIUzI1NiJ9.a.b"), "eyJhbGciOiJIUzI1NiJ9.a.b");
  assert.equal(stripBearerPrefix("bearer eyJ.a.b"), "eyJ.a.b");
  assert.equal(stripBearerPrefix("BEARER   eyJ.a.b"), "eyJ.a.b"); // vários espaços
  assert.equal(stripBearerPrefix("  Bearer eyJ.a.b  "), "eyJ.a.b"); // espaços nas pontas
});

test("stripBearerPrefix: não mexe em valores que já não têm o prefixo", () => {
  assert.equal(stripBearerPrefix("eyJ.a.b"), "eyJ.a.b");
  assert.equal(stripBearerPrefix(""), "");
  assert.equal(stripBearerPrefix("Bearerismo.a.b"), "Bearerismo.a.b"); // "Bearer" sem espaço depois não conta
});

test("fluxo combinado: token salvo com prefixo Bearer embutido é limpo antes de validar o formato", () => {
  // Nota: como o prefixo "Bearer " não adiciona nenhum ponto, looksLikeJwt já
  // devolveria true mesmo SEM a limpeza (a checagem de formato, sozinha, não
  // detecta esse caso — por isso a limpeza do prefixo é uma correção
  // separada, não substituível pela checagem de formato). O que importa aqui
  // é que stripBearerPrefix remove o prefixo de verdade, pra nunca duplicar
  // "Bearer" no header Authorization montado por fetchSaiposSales.
  const salvoComPrefixo = "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.4sM-fakeSignature";
  const limpo = stripBearerPrefix(salvoComPrefixo);
  assert.equal(limpo, "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.4sM-fakeSignature");
  assert.ok(!limpo.toLowerCase().startsWith("bearer"));
  assert.equal(looksLikeJwt(limpo), true);
});

test("fluxo combinado: valor realmente inválido continua inválido mesmo depois de limpar o prefixo", () => {
  const invalido = "Bearer um-valor-qualquer-sem-formato-de-jwt";
  assert.equal(looksLikeJwt(stripBearerPrefix(invalido)), false);
});
