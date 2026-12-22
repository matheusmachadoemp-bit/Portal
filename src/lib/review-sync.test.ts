import { test } from "node:test";
import assert from "node:assert/strict";
import { syncEmpresaReviews, defaultReviewSyncRange, type ReviewSyncDeps, type ReviewSyncOutcome } from "@/lib/review-sync";
import type { IfoodReviewRecord } from "@/lib/ifood-client";
import type { ReviewReplyResult } from "@/lib/review-ai";

// ---------------------------------------------------------------------------
// `syncEmpresaReviews` é a orquestração completa do módulo de Avaliações (busca no iFood → gera
// resposta via IA → checa palavra-chave de risco → publica/marca status → grava no banco). Os
// testes abaixo usam o parâmetro `deps` (ver `ReviewSyncDeps` em `src/lib/review-sync.ts`,
// adicionado nesta tarefa especificamente para isso — ver relatório final) para trocar TODOS os
// pontos de I/O (iFood, IA, Prisma) por dublês determinísticos, sem bater em rede real nem gastar
// chamada de IA real. Nenhum comportamento de produção foi alterado: o valor padrão de `deps`
// continua chamando as implementações de sempre (ver chamadas em
// `src/app/api/integracoes/avaliacoes/ifood-sync/route.ts`, que nunca passam esse 4º argumento).
// ---------------------------------------------------------------------------

const empresa = {
  id: "empresa-1",
  name: "Pizzaria Nord",
  ifoodClientId: "client-id-x",
  ifoodClientSecretCipher: "cipher-blob-qualquer",
  ifoodMerchantId: "merchant-1",
};

const range = { start: new Date("2026-12-01T00:00:00Z"), end: new Date("2026-12-10T00:00:00Z") };

function mkReview(overrides: Partial<IfoodReviewRecord> = {}): IfoodReviewRecord {
  return {
    id: "rev-1",
    createdAt: "2026-12-05T12:00:00Z",
    score: 3,
    comment: "Comentário qualquer sem nada de especial",
    customerName: "Cliente Teste",
    status: "NOT_REPLIED",
    ...overrides,
  };
}

type Call = { name: string; args: unknown[] };

/** Builda um `ReviewSyncDeps` com dublês previsíveis; cada chamada é registrada em `calls` para asserção. */
function mkDeps(overrides: Partial<ReviewSyncDeps> = {}) {
  const calls: Call[] = [];
  const upserts: { where: unknown; update: unknown; create: unknown }[] = [];

  const deps: ReviewSyncDeps = {
    decryptSecret: (cipher: string) => {
      calls.push({ name: "decryptSecret", args: [cipher] });
      return "clientSecret-decifrado";
    },
    getIfoodAccessToken: async (clientId, clientSecret) => {
      calls.push({ name: "getIfoodAccessToken", args: [clientId, clientSecret] });
      return { ok: true, accessToken: "access-token-fake", expiresInSeconds: 21600 };
    },
    fetchIfoodReviews: async (accessToken, merchantId) => {
      calls.push({ name: "fetchIfoodReviews", args: [accessToken, merchantId] });
      return { ok: true, reviews: [mkReview()] };
    },
    postIfoodReviewAnswer: async (accessToken, merchantId, reviewId, text) => {
      calls.push({ name: "postIfoodReviewAnswer", args: [accessToken, merchantId, reviewId, text] });
      return { ok: true };
    },
    generateReviewReply: async (input) => {
      calls.push({ name: "generateReviewReply", args: [input] });
      return { ok: true, reply: "Obrigado pela avaliação, volte sempre à nossa pizzaria!" } satisfies ReviewReplyResult;
    },
    upsertReview: async (args) => {
      calls.push({ name: "upsertReview", args: [args] });
      upserts.push(args as { where: unknown; update: unknown; create: unknown });
      return {};
    },
    ...overrides,
  };

  return { deps, calls, upserts };
}

function callsOf(calls: Call[], name: string): Call[] {
  return calls.filter((c) => c.name === name);
}

async function expectOk(outcome: ReviewSyncOutcome): Promise<Extract<ReviewSyncOutcome, { ok: true }>> {
  assert.equal(outcome.ok, true, outcome.ok === false ? outcome.error : undefined);
  return outcome as Extract<ReviewSyncOutcome, { ok: true }>;
}

// ---------------------------------------------------------------------------
// Cenário 1 — sem palavra de risco, modo "real": publica sozinha
// ---------------------------------------------------------------------------

test("syncEmpresaReviews: avaliação NOT_REPLIED sem risco, modo real → publica sozinha, status RESPONDIDA", async () => {
  const { deps, calls, upserts } = mkDeps({
    fetchIfoodReviews: async () => ({ ok: true, reviews: [mkReview({ id: "rev-ok", comment: "Comida ótima, chegou rápido!" })] }),
  });
  const outcome = await expectOk(await syncEmpresaReviews(empresa, range, "real", deps));
  assert.deepEqual(
    { processed: outcome.processed, respondidas: outcome.respondidas, precisaRevisaoManual: outcome.precisaRevisaoManual, simuladas: outcome.simuladas, erros: outcome.erros },
    { processed: 1, respondidas: 1, precisaRevisaoManual: 0, simuladas: 0, erros: 0 }
  );
  assert.equal(callsOf(calls, "postIfoodReviewAnswer").length, 1);
  const postCall = callsOf(calls, "postIfoodReviewAnswer")[0];
  assert.deepEqual(postCall.args, ["access-token-fake", "merchant-1", "rev-ok", "Obrigado pela avaliação, volte sempre à nossa pizzaria!"]);
  assert.equal(upserts.length, 1);
  const fields = upserts[0].create as Record<string, unknown>;
  assert.equal(fields.status, "RESPONDIDA");
  assert.equal(fields.postedReply, "Obrigado pela avaliação, volte sempre à nossa pizzaria!");
  assert.equal(fields.generatedReply, "Obrigado pela avaliação, volte sempre à nossa pizzaria!");
  assert.ok(fields.repliedAt instanceof Date);
  assert.equal(fields.errorMessage, null);
});

// ---------------------------------------------------------------------------
// Cenário 2 — COM palavra de risco, modo "real": 2ª rede de segurança bloqueia mesmo com toggle ligado
// ---------------------------------------------------------------------------

test("syncEmpresaReviews: avaliação NOT_REPLIED COM palavra de risco, modo real → NÃO publica, PRECISA_REVISAO_MANUAL com rascunho salvo", async () => {
  const { deps, calls, upserts } = mkDeps({
    fetchIfoodReviews: async () => ({
      ok: true,
      reviews: [mkReview({ id: "rev-risco", comment: "Fiquei muito mal e tive que ir ao hospital depois de comer aqui" })],
    }),
  });
  const outcome = await expectOk(await syncEmpresaReviews(empresa, range, "real", deps));
  assert.deepEqual(
    { processed: outcome.processed, respondidas: outcome.respondidas, precisaRevisaoManual: outcome.precisaRevisaoManual },
    { processed: 1, respondidas: 0, precisaRevisaoManual: 1 }
  );
  // A 2ª rede de segurança bloqueia ANTES de qualquer tentativa de publicar — mesmo em modo real
  // com a geração da IA tendo funcionado normalmente.
  assert.equal(callsOf(calls, "postIfoodReviewAnswer").length, 0);
  assert.equal(callsOf(calls, "generateReviewReply").length, 1); // a IA gera o rascunho normalmente
  const fields = upserts[0].create as Record<string, unknown>;
  assert.equal(fields.status, "PRECISA_REVISAO_MANUAL");
  assert.equal(fields.generatedReply, "Obrigado pela avaliação, volte sempre à nossa pizzaria!"); // rascunho salvo
  assert.equal(fields.postedReply, null);
  assert.equal(fields.repliedAt, null);
});

// ---------------------------------------------------------------------------
// Cenário 3 — modo "simulate": nunca publica de verdade
// ---------------------------------------------------------------------------

test("syncEmpresaReviews: modo simulate SEM risco → nunca publica, status SIMULADA", async () => {
  const { deps, calls, upserts } = mkDeps({
    fetchIfoodReviews: async () => ({ ok: true, reviews: [mkReview({ id: "rev-sim", comment: "Tudo certo, gostei bastante" })] }),
  });
  const outcome = await expectOk(await syncEmpresaReviews(empresa, range, "simulate", deps));
  assert.equal(outcome.simuladas, 1);
  assert.equal(callsOf(calls, "postIfoodReviewAnswer").length, 0);
  const fields = upserts[0].create as Record<string, unknown>;
  assert.equal(fields.status, "SIMULADA");
  assert.equal(fields.postedReply, null);
  assert.equal(fields.generatedReply, "Obrigado pela avaliação, volte sempre à nossa pizzaria!");
});

test("syncEmpresaReviews: modo simulate COM risco → ainda assim nunca publica; status é PRECISA_REVISAO_MANUAL (a 2ª rede de segurança é checada ANTES do modo), não SIMULADA", async () => {
  // Nota: a checagem de risco roda antes da checagem de modo em `processNotRepliedReview` — ver
  // comentário no próprio `src/lib/review-sync.ts` ("no modo simulação, isso já é uma informação
  // útil por si só: mostra que o fluxo automático TAMBÉM reteria esta avaliação para revisão
  // manual"). O importante e invariável nos dois sub-casos de "simulate" é só "nunca publica de
  // verdade" — o status final difere de propósito (SIMULADA sem risco, PRECISA_REVISAO_MANUAL com
  // risco) para que o usuário veja, já na simulação, que aquela avaliação específica cairia em
  // revisão manual mesmo com o toggle ligado.
  const { deps, calls, upserts } = mkDeps({
    fetchIfoodReviews: async () => ({ ok: true, reviews: [mkReview({ id: "rev-sim-risco", comment: "Achei um inseto na pizza" })] }),
  });
  const outcome = await expectOk(await syncEmpresaReviews(empresa, range, "simulate", deps));
  assert.equal(outcome.simuladas, 0);
  assert.equal(outcome.precisaRevisaoManual, 1);
  assert.equal(callsOf(calls, "postIfoodReviewAnswer").length, 0);
  assert.equal((upserts[0].create as Record<string, unknown>).status, "PRECISA_REVISAO_MANUAL");
});

// ---------------------------------------------------------------------------
// Cenário 4 — erro ao gerar resposta: ERRO, errorMessage preenchido, lote continua
// ---------------------------------------------------------------------------

test("syncEmpresaReviews: falha ao gerar resposta (IA) → status ERRO com errorMessage, e NÃO trava o processamento das outras avaliações do lote", async () => {
  const { deps, calls, upserts } = mkDeps({
    fetchIfoodReviews: async () => ({
      ok: true,
      reviews: [
        mkReview({ id: "rev-falha-ia", comment: "Primeira avaliação do lote" }),
        mkReview({ id: "rev-ok-depois", comment: "Segunda avaliação do lote, sem problema" }),
      ],
    }),
    generateReviewReply: async (input) => {
      calls.push({ name: "generateReviewReply", args: [input] });
      if (input.comment === "Primeira avaliação do lote") {
        return { ok: false, reason: "NOT_CONFIGURED", message: "A chave de IA não está configurada." };
      }
      return { ok: true, reply: "Resposta gerada normalmente para a segunda avaliação." };
    },
  });
  const outcome = await expectOk(await syncEmpresaReviews(empresa, range, "real", deps));
  assert.equal(outcome.processed, 2);
  assert.equal(outcome.erros, 1);
  assert.equal(outcome.respondidas, 1); // a segunda avaliação foi processada normalmente
  assert.equal(callsOf(calls, "postIfoodReviewAnswer").length, 1); // só publicou a segunda

  const erroUpsert = upserts.find((u) => (u.create as Record<string, unknown>).errorMessage !== null);
  assert.ok(erroUpsert);
  const erroFields = erroUpsert!.create as Record<string, unknown>;
  assert.equal(erroFields.status, "ERRO");
  assert.equal(erroFields.errorMessage, "A chave de IA não está configurada.");
  assert.equal(erroFields.generatedReply, null);
});

// ---------------------------------------------------------------------------
// Cenário 5 — ciclo encerrado no iFood (REPLIED/PUBLISHED/DISCARDED/CREATED/UNKNOWN): nunca reprocessa
// ---------------------------------------------------------------------------

test("syncEmpresaReviews: avaliação PUBLISHED com resposta do parceiro já registrada → RESPONDIDA histórica, sem chamar IA nem publicar de novo", async () => {
  const { deps, calls, upserts } = mkDeps({
    fetchIfoodReviews: async () => ({
      ok: true,
      reviews: [
        mkReview({
          id: "rev-ja-respondida",
          status: "PUBLISHED",
          answer: { text: "Resposta antiga, dada direto no app do iFood", createdAt: "2026-12-02T10:00:00Z" },
        }),
      ],
    }),
  });
  const outcome = await expectOk(await syncEmpresaReviews(empresa, range, "real", deps));
  assert.equal(outcome.respondidas, 1);
  assert.equal(callsOf(calls, "generateReviewReply").length, 0);
  assert.equal(callsOf(calls, "postIfoodReviewAnswer").length, 0);
  const fields = upserts[0].create as Record<string, unknown>;
  assert.equal(fields.status, "RESPONDIDA");
  assert.equal(fields.postedReply, "Resposta antiga, dada direto no app do iFood");
  assert.equal(fields.generatedReply, null); // nunca atribui autoria deste módulo a uma resposta que pode ter vindo de outro canal
  assert.deepEqual(fields.repliedAt, new Date("2026-12-02T10:00:00Z"));
});

test("syncEmpresaReviews: PUBLISHED sem resposta — nota 5 vira AUTO_PUBLICADA_SEM_RESPOSTA; nota baixa sem resposta vira EXPIRADA", async () => {
  const { deps, upserts } = mkDeps({
    fetchIfoodReviews: async () => ({
      ok: true,
      reviews: [
        mkReview({ id: "rev-5-estrelas", status: "PUBLISHED", score: 5, comment: null }),
        mkReview({ id: "rev-nota-baixa-expirada", status: "PUBLISHED", score: 2, comment: "Não gostei" }),
      ],
    }),
  });
  const outcome = await expectOk(await syncEmpresaReviews(empresa, range, "real", deps));
  assert.equal(outcome.autoPublicadas, 1);
  assert.equal(outcome.expiradas, 1);
  const byId = Object.fromEntries(
    upserts.map((u) => [(u.where as { empresaId_platform_externalReviewId: { externalReviewId: string } }).empresaId_platform_externalReviewId.externalReviewId, u.create as Record<string, unknown>])
  );
  assert.equal(byId["rev-5-estrelas"].status, "AUTO_PUBLICADA_SEM_RESPOSTA");
  assert.equal(byId["rev-nota-baixa-expirada"].status, "EXPIRADA");
});

test("syncEmpresaReviews: DISCARDED/CREATED/UNKNOWN são ignoradas por completo — nem upsert acontece, nem conta como processada", async () => {
  const { deps, calls, upserts } = mkDeps({
    fetchIfoodReviews: async () => ({
      ok: true,
      reviews: [
        mkReview({ id: "rev-discarded", status: "DISCARDED", discarded: true }),
        mkReview({ id: "rev-created", status: "CREATED" }),
        mkReview({ id: "rev-unknown", status: "algo-que-o-ifood-nunca-documentou" }),
      ],
    }),
  });
  const outcome = await expectOk(await syncEmpresaReviews(empresa, range, "real", deps));
  assert.equal(outcome.processed, 0);
  assert.equal(upserts.length, 0);
  assert.equal(callsOf(calls, "generateReviewReply").length, 0);
  assert.equal(callsOf(calls, "upsertReview").length, 0);
});

// ---------------------------------------------------------------------------
// Dado malformado: não derruba o lote
// ---------------------------------------------------------------------------

test("syncEmpresaReviews: avaliação NOT_REPLIED sem id válido é ignorada (logada), sem derrubar o restante do lote", async () => {
  const originalConsoleError = console.error;
  const loggedMessages: unknown[][] = [];
  console.error = (...args: unknown[]) => {
    loggedMessages.push(args);
  };
  try {
    const { deps, upserts } = mkDeps({
      fetchIfoodReviews: async () => ({
        ok: true,
        reviews: [
          mkReview({ id: undefined }), // toReviewBaseData lança — sem id não dá pra identificar a avaliação
          mkReview({ id: "rev-boa", comment: "Essa aqui está ok" }),
        ],
      }),
    });
    const outcome = await expectOk(await syncEmpresaReviews(empresa, range, "real", deps));
    assert.equal(outcome.processed, 1); // só a avaliação válida conta
    assert.equal(upserts.length, 1);
    assert.equal((upserts[0].where as { empresaId_platform_externalReviewId: { externalReviewId: string } }).empresaId_platform_externalReviewId.externalReviewId, "rev-boa");
    assert.ok(loggedMessages.some((args) => String(args[0]).includes("avaliação do iFood ignorada por dado inválido")));
  } finally {
    console.error = originalConsoleError;
  }
});

// ---------------------------------------------------------------------------
// Credenciais ausentes / falhas de autenticação — nunca chega a buscar avaliação nenhuma
// ---------------------------------------------------------------------------

test("syncEmpresaReviews: credencial do iFood ausente (qualquer um dos 3 campos) → erro imediato, sem tentar nada", async () => {
  const { deps, calls } = mkDeps();
  for (const missing of ["ifoodClientId", "ifoodClientSecretCipher", "ifoodMerchantId"] as const) {
    const outcome = await syncEmpresaReviews({ ...empresa, [missing]: null }, range, "real", deps);
    assert.equal(outcome.ok, false);
    if (!outcome.ok) assert.match(outcome.error, /Credenciais do iFood não configuradas/);
  }
  assert.equal(calls.length, 0);
});

test("syncEmpresaReviews: decryptSecret lança (segredo corrompido) → erro amigável com detalhe técnico, sem tentar autenticar no iFood", async () => {
  const { deps, calls } = mkDeps({
    decryptSecret: () => {
      throw new Error("tag de autenticação inválida");
    },
  });
  const outcome = await syncEmpresaReviews(empresa, range, "real", deps);
  assert.equal(outcome.ok, false);
  if (!outcome.ok) {
    assert.match(outcome.error, /Não foi possível decifrar o clientSecret/);
    assert.match(outcome.error, /tag de autenticação inválida/);
  }
  assert.equal(callsOf(calls, "getIfoodAccessToken").length, 0);
});

test("syncEmpresaReviews: decryptSecret devolve string vazia → erro de formato inválido, sem tentar autenticar", async () => {
  const { deps, calls } = mkDeps({ decryptSecret: () => "" });
  const outcome = await syncEmpresaReviews(empresa, range, "real", deps);
  assert.equal(outcome.ok, false);
  if (!outcome.ok) assert.match(outcome.error, /formato inválido ou corrompido/);
  assert.equal(callsOf(calls, "getIfoodAccessToken").length, 0);
});

test("syncEmpresaReviews: falha ao obter token do iFood → propaga o erro, sem buscar avaliações", async () => {
  const { deps, calls } = mkDeps({
    getIfoodAccessToken: async () => ({ ok: false, error: "clientId ou clientSecret do iFood inválidos (ou expirados)." }),
  });
  const outcome = await syncEmpresaReviews(empresa, range, "real", deps);
  assert.equal(outcome.ok, false);
  if (!outcome.ok) assert.equal(outcome.error, "clientId ou clientSecret do iFood inválidos (ou expirados).");
  assert.equal(callsOf(calls, "fetchIfoodReviews").length, 0);
});

test("syncEmpresaReviews: falha ao buscar avaliações no iFood → propaga o erro", async () => {
  const { deps } = mkDeps({
    fetchIfoodReviews: async () => ({ ok: false, error: "Erro 500 na API de Avaliações do iFood." }),
  });
  const outcome = await syncEmpresaReviews(empresa, range, "real", deps);
  assert.equal(outcome.ok, false);
  if (!outcome.ok) assert.equal(outcome.error, "Erro 500 na API de Avaliações do iFood.");
});

// ---------------------------------------------------------------------------
// Falha ao publicar: conflito (409, já respondida por outro canal) vs. erro genérico
// ---------------------------------------------------------------------------

test("syncEmpresaReviews: publicação em conflito (409 — já respondida por outro canal) → EXPIRADA, com o rascunho gerado preservado", async () => {
  const { deps, upserts } = mkDeps({
    fetchIfoodReviews: async () => ({ ok: true, reviews: [mkReview({ id: "rev-conflito" })] }),
    postIfoodReviewAnswer: async () => ({
      ok: false,
      error: "A avaliação não está mais disponível para resposta (já foi respondida, publicada ou expirou).",
      conflict: true,
    }),
  });
  const outcome = await expectOk(await syncEmpresaReviews(empresa, range, "real", deps));
  assert.equal(outcome.expiradas, 1);
  const fields = upserts[0].create as Record<string, unknown>;
  assert.equal(fields.status, "EXPIRADA");
  assert.equal(fields.generatedReply, "Obrigado pela avaliação, volte sempre à nossa pizzaria!");
  assert.equal(fields.postedReply, null);
  assert.match(fields.errorMessage as string, /não está mais disponível/);
});

test("syncEmpresaReviews: publicação falha sem ser conflito (ex. 400) → ERRO, com o rascunho gerado preservado para revisão manual", async () => {
  const { deps, upserts } = mkDeps({
    fetchIfoodReviews: async () => ({ ok: true, reviews: [mkReview({ id: "rev-400" })] }),
    postIfoodReviewAnswer: async () => ({ ok: false, error: "O iFood rejeitou o texto da resposta (formato ou tamanho inválido)." }),
  });
  const outcome = await expectOk(await syncEmpresaReviews(empresa, range, "real", deps));
  assert.equal(outcome.erros, 1);
  const fields = upserts[0].create as Record<string, unknown>;
  assert.equal(fields.status, "ERRO");
  assert.equal(fields.generatedReply, "Obrigado pela avaliação, volte sempre à nossa pizzaria!");
  assert.match(fields.errorMessage as string, /rejeitou o texto/);
});

// ---------------------------------------------------------------------------
// Upsert por empresaId+platform+externalReviewId — chave estável entre execuções
// ---------------------------------------------------------------------------

test("syncEmpresaReviews: grava sempre pela chave empresaId+platform(IFOOD)+externalReviewId, igual nas duas execuções (seguro reexecutar sobre o mesmo período)", async () => {
  const { deps, upserts } = mkDeps({
    fetchIfoodReviews: async () => ({ ok: true, reviews: [mkReview({ id: "rev-estavel", comment: "Nada de especial" })] }),
  });
  await expectOk(await syncEmpresaReviews(empresa, range, "real", deps));
  await expectOk(await syncEmpresaReviews(empresa, range, "real", deps));
  assert.equal(upserts.length, 2);
  for (const u of upserts) {
    assert.deepEqual(u.where, {
      empresaId_platform_externalReviewId: { empresaId: "empresa-1", platform: "IFOOD", externalReviewId: "rev-estavel" },
    });
  }
});

// ---------------------------------------------------------------------------
// Falha inesperada em qualquer ponto do laço (ex. banco fora do ar no meio do lote): aborta e
// devolve erro — nunca lança para quem chamou (já documentado no próprio código: "nunca derruba o
// lote inteiro por um registro malformado" é só para dado malformado da avaliação em si; uma
// falha de infraestrutura genuína, como o `upsertReview` rejeitando, propaga pro catch externo de
// propósito — é um sinal de problema real, não um dado ruim esperado).
// ---------------------------------------------------------------------------

test("syncEmpresaReviews: exceção inesperada (ex. upsertReview falha) é capturada pelo catch externo e devolvida como erro, não propaga pra quem chamou", async () => {
  const { deps } = mkDeps({
    fetchIfoodReviews: async () => ({ ok: true, reviews: [mkReview({ id: "rev-qualquer" })] }),
    upsertReview: async () => {
      throw new Error("conexão com o banco caiu");
    },
  });
  const outcome = await syncEmpresaReviews(empresa, range, "real", deps);
  assert.equal(outcome.ok, false);
  if (!outcome.ok) assert.equal(outcome.error, "conexão com o banco caiu");
});

// ---------------------------------------------------------------------------
// Janela padrão de sincronização (7 dias)
// ---------------------------------------------------------------------------

test("defaultReviewSyncRange: janela de 7 dias terminando agora", () => {
  const before = Date.now();
  const { start, end } = defaultReviewSyncRange();
  const after = Date.now();
  assert.ok(end.getTime() >= before && end.getTime() <= after);
  assert.equal(end.getTime() - start.getTime(), 7 * 24 * 60 * 60 * 1000);
});
