import { test } from "node:test";
import assert from "node:assert/strict";
import { containsRiskKeyword, riskKeywordsForDisplay } from "@/lib/review-risk";

// ---------------------------------------------------------------------------
// Avaliações — Fase 1 (iFood). `containsRiskKeyword` é a 2ª rede de segurança da resposta
// automática (ver cabeçalho de `src/lib/review-risk.ts`): nunca deve deixar passar um comentário
// com indício de problema sério, e nunca deve disparar risco à toa num comentário inofensivo
// (isso bloquearia uma publicação automática segura sem necessidade). Os 3 casos de falso
// positivo marcados abaixo são REGRESSÕES já corrigidas uma vez (achado do Teulis) — nunca devem
// voltar a disparar.
// ---------------------------------------------------------------------------

test("containsRiskKeyword: null/undefined/vazio nunca é risco", () => {
  assert.equal(containsRiskKeyword(null), false);
  assert.equal(containsRiskKeyword(undefined), false);
  assert.equal(containsRiskKeyword(""), false);
});

test("containsRiskKeyword: comentário comum, sem nenhuma palavra de risco", () => {
  assert.equal(containsRiskKeyword("Pizza excelente, chegou rápido e quentinha!"), false);
  assert.equal(containsRiskKeyword("Atendimento ótimo, recomendo demais."), false);
});

test("containsRiskKeyword: categoria intoxicação alimentar / passar mal", () => {
  for (const comment of [
    "Minha família passou mal depois de comer",
    "Eu passei mal ontem à noite",
    "Passei muito mal depois do pedido",
    "Nós passamos mal com a comida",
    "Passamos muito mal",
    "Eles passaram mal após o jantar",
    "Passaram muito mal com a pizza",
    "Tive uma intoxicação alimentar",
    "Fiquei intoxicado depois de comer aqui",
    "Minha esposa ficou intoxicada",
    "Comecei a vomitar depois do pedido",
    "Tive muito vômito à noite",
    "Fiquei vomitando a noite toda",
    "Tive diarreia forte depois",
    "Achei que fui envenenado",
    "Parecia um envenenamento",
  ]) {
    assert.equal(containsRiskKeyword(comment), true, comment);
  }
});

test("containsRiskKeyword: categoria hospital / pronto-socorro", () => {
  for (const comment of [
    "Tive que ir ao hospital depois disso",
    "Fomos parar no pronto socorro",
    "Fomos parar no pronto-socorro",
    "Chamamos uma ambulancia",
    "Chamamos uma ambulância",
  ]) {
    assert.equal(containsRiskKeyword(comment), true, comment);
  }
});

test("containsRiskKeyword: categoria objeto estranho na comida (inseto/barata/cabelo/vidro)", () => {
  for (const comment of [
    "Veio um objeto estranho dentro da caixa",
    "Achei um corpo estranho na pizza",
    "Tinha um inseto dentro da embalagem",
    "Encontrei uma barata na comida",
    "Tinha uma larva no recheio",
    "Veio com uma mosca dentro",
    "Veio com cabelo dentro da pizza",
    "Tinha cabelo na massa",
    "Achei um cabelo no meu prato",
    "A pizza veio com vidro quebrado",
    "Tinha plastico na comida",
  ]) {
    assert.equal(containsRiskKeyword(comment), true, comment);
  }
});

test("containsRiskKeyword: categoria mofo/podre/validade", () => {
  for (const comment of [
    "O queijo veio com mofo",
    "O queijo veio mofado",
    "A carne estava podre",
    "Veio um ingrediente fora da validade",
  ]) {
    assert.equal(containsRiskKeyword(comment), true, comment);
  }
});

test("containsRiskKeyword: ACHADO (não corrigido, só documentado) — \"mofado\" (como substring) cobre o masculino plural \"mofados\" de graça, mas não cobre o feminino \"mofada\"/\"mofadas\"; diferente de \"alerg\" (tratado como raiz exatamente para evitar esse tipo de lacuna de flexão de gênero — ver comentário em review-risk.ts). Ver relatório final para detalhes.", () => {
  assert.equal(containsRiskKeyword("Os pães vieram mofados"), true); // plural masculino: funciona (prefixo de "mofado")
  assert.equal(containsRiskKeyword("A borda estava mofada"), false); // feminino: não funciona
  assert.equal(containsRiskKeyword("As bordas estavam mofadas"), false); // feminino plural: não funciona
});

test("containsRiskKeyword: categoria alergia (raiz sem terminação fixa cobre flexões)", () => {
  for (const comment of [
    "Tive uma alergia depois de comer",
    "Sou alergico a camarão e não fui avisado",
    "Fiquei com uma reação alérgica forte",
    "O produto é alergênico e não veio informado",
  ]) {
    assert.equal(containsRiskKeyword(comment), true, comment);
  }
});

test("containsRiskKeyword: categoria ameaça de ação judicial / Procon", () => {
  for (const comment of [
    "Vou entrar com um processo judicial",
    "Vou processar vocês por isso",
    "Vamos processar voces",
    "Vou processar a empresa",
    "Vou entrar com processo",
    "Já registrei no procon",
    "Vou abrir reclamação no Procon",
  ]) {
    assert.equal(containsRiskKeyword(comment), true, comment);
  }
});

test("containsRiskKeyword: normalização sem acento e case-insensitive", () => {
  assert.equal(containsRiskKeyword("FUI PARA O HOSPITAL"), true);
  assert.equal(containsRiskKeyword("Fui para o HoSpItAl"), true);
  assert.equal(containsRiskKeyword("tive uma reação alérgica"), true); // com acento
  assert.equal(containsRiskKeyword("tive uma reacao alergica"), true); // sem acento
  assert.equal(containsRiskKeyword("AMBULÂNCIA chegou rápido"), true);
  assert.equal(containsRiskKeyword("ambulancia chegou rapido"), true);
});

// ---------------------------------------------------------------------------
// Regressões — achado do Teulis: estes 3 termos, sozinhos (sem o contexto que de fato indica
// risco), são falsos positivos reais e foram removidos/restritos de propósito. Nunca devem voltar
// a disparar isoladamente.
// ---------------------------------------------------------------------------

test("containsRiskKeyword: REGRESSÃO — \"cabelo\" sozinho (sem contexto de comida) não é risco", () => {
  assert.equal(containsRiskKeyword("O atendente tinha o cabelo bem cuidado"), false);
  assert.equal(containsRiskKeyword("Gostei do corte de cabelo do entregador"), false);
  assert.equal(containsRiskKeyword("cabelo"), false);
});

test("containsRiskKeyword: REGRESSÃO — \"vencido\" sozinho não é risco (só produto fora da validade/mofado/podre)", () => {
  assert.equal(containsRiskKeyword("Meu cartão de crédito estava vencido na hora de pagar"), false);
  assert.equal(containsRiskKeyword("O boleto já tinha vencido"), false);
  assert.equal(containsRiskKeyword("vencido"), false);
});

test("containsRiskKeyword: REGRESSÃO — \"processar\" sozinho não é risco (só ameaça jurídica explícita)", () => {
  assert.equal(containsRiskKeyword("Demorou muito pra processar meu pedido"), false);
  assert.equal(containsRiskKeyword("O sistema deles demora pra processar o pagamento"), false);
  assert.equal(containsRiskKeyword("processar"), false);
});

test("containsRiskKeyword: comentário com várias palavras parecidas mas nenhuma de risco de verdade", () => {
  // Combina os 3 falsos-positivos no mesmo comentário — nenhuma palavra de risco real presente.
  assert.equal(
    containsRiskKeyword("O atendente, de cabelo cuidado, me avisou que meu cartão estava vencido e disse que ia processar o pagamento de novo"),
    false
  );
});

test("containsRiskKeyword: palavra de risco real some mesmo misturada com os falsos-positivos", () => {
  // "vencido"/"cabelo" sozinhos no texto não disparam, mas "mofo" no mesmo comentário dispara.
  assert.equal(containsRiskKeyword("O produto estava vencido e também tinha mofo"), true);
});

// ---------------------------------------------------------------------------
// riskKeywordsForDisplay
// ---------------------------------------------------------------------------

test("riskKeywordsForDisplay: devolve uma lista não vazia com termos conhecidos", () => {
  const list = riskKeywordsForDisplay();
  assert.ok(Array.isArray(list));
  assert.ok(list.length > 0);
  assert.ok(list.includes("hospital"));
  assert.ok(list.includes("procon"));
});

test("riskKeywordsForDisplay: devolve uma cópia — mutar o retorno não afeta chamadas seguintes nem o comportamento de containsRiskKeyword", () => {
  const list = riskKeywordsForDisplay();
  list.push("um-termo-qualquer-inventado-no-teste");
  list.length = 0; // esvazia a cópia também, por garantia
  const listDeNovo = riskKeywordsForDisplay();
  assert.ok(listDeNovo.length > 0);
  assert.ok(!listDeNovo.includes("um-termo-qualquer-inventado-no-teste"));
  // Garante que mexer na cópia não corrompeu a lista interna usada pelo matching de verdade.
  assert.equal(containsRiskKeyword("Fomos parar no pronto socorro"), true);
});
