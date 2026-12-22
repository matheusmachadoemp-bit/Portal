import { test } from "node:test";
import assert from "node:assert/strict";
import Anthropic, {
  APIConnectionError,
  APIConnectionTimeoutError,
  AuthenticationError,
  InternalServerError,
  RateLimitError,
} from "@anthropic-ai/sdk";
import {
  generateReviewReply,
  REVIEW_AI_NOT_CONFIGURED_MESSAGE,
  IFOOD_REPLY_MIN_LENGTH,
  IFOOD_REPLY_MAX_LENGTH,
  type ReviewReplyInput,
} from "@/lib/review-ai";

// ---------------------------------------------------------------------------
// `generateReviewReply` chama a API real da Anthropic (`client.messages.create`) por baixo dos
// panos. Para não gastar chamada real nem depender de rede, os testes abaixo trocam
// temporariamente `Anthropic.Messages.prototype.create` (método compartilhado por TODAS as
// instâncias de `Anthropic` — ver `Anthropic.Messages = messages_1.Messages` em
// node_modules/@anthropic-ai/sdk/client.js) por um dublê, e restauram o original ao final de
// cada teste (sempre em `finally`, mesmo se a asserção falhar). Isso NÃO mexe em nenhum arquivo
// de produção: é só um "espião" no método do SDK de terceiro, de fora.
//
// Tentativas alternativas que NÃO funcionaram com o `tsx --test` deste projeto, então não foram
// usadas: `node:test`'s `mock.module()` (o mock não é observado pelo `import()` seguinte — o
// loader próprio do tsx parece não repassar pelo hook de mock do Node) e mutar o objeto de
// namespace de um `import * as ns` de fora (mutação não propaga para as referências locais
// usadas DENTRO do próprio módulo mockado).
// ---------------------------------------------------------------------------

type CreateFn = typeof Anthropic.Messages.prototype.create;

async function withMockedCreate<T>(mockCreate: CreateFn, run: () => Promise<T>): Promise<T> {
  const original = Anthropic.Messages.prototype.create;
  Anthropic.Messages.prototype.create = mockCreate;
  try {
    return await run();
  } finally {
    Anthropic.Messages.prototype.create = original;
  }
}

function withEnv<T>(vars: Record<string, string | undefined>, run: () => Promise<T>): Promise<T> {
  const originals: Record<string, string | undefined> = {};
  for (const key of Object.keys(vars)) originals[key] = process.env[key];
  for (const [key, value] of Object.entries(vars)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return run().finally(() => {
    for (const [key, value] of Object.entries(originals)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

function textMessage(text: string): Anthropic.Message {
  return { content: [{ type: "text", text, citations: [] }] } as unknown as Anthropic.Message;
}

const baseInput: ReviewReplyInput = {
  empresaName: "Pizzaria Nord",
  rating: 5,
  comment: "Pizza maravilhosa, chegou rápido!",
  customerName: "Maria",
};

// ---------------------------------------------------------------------------
// NOT_CONFIGURED
// ---------------------------------------------------------------------------

test("generateReviewReply: sem ANTHROPIC_API_KEY devolve NOT_CONFIGURED com a mensagem padrão, sem chamar a API", () =>
  withEnv({ ANTHROPIC_API_KEY: undefined }, async () => {
    let called = false;
    const result = await withMockedCreate(
      (async () => {
        called = true;
        return textMessage("não deveria chegar aqui");
      }) as unknown as CreateFn,
      () => generateReviewReply(baseInput)
    );
    assert.equal(called, false);
    assert.deepEqual(result, { ok: false, reason: "NOT_CONFIGURED", message: REVIEW_AI_NOT_CONFIGURED_MESSAGE });
  }));

// ---------------------------------------------------------------------------
// Caminho feliz: texto gerado, aspas removidas, modelo/parâmetros corretos
// ---------------------------------------------------------------------------

test("generateReviewReply: devolve ok:true com o texto gerado, sem aspas nas pontas", () =>
  withEnv({ ANTHROPIC_API_KEY: "sk-ant-fake-key-para-teste" }, async () => {
    const result = await withMockedCreate(
      (async () => textMessage('"Olá, Maria! Que bom que você gostou da nossa pizza, volte sempre!"')) as unknown as CreateFn,
      () => generateReviewReply(baseInput)
    );
    assert.deepEqual(result, {
      ok: true,
      reply: "Olá, Maria! Que bom que você gostou da nossa pizza, volte sempre!",
    });
  }));

test("generateReviewReply: remove aspas curvas (“ ”) das pontas também", () =>
  withEnv({ ANTHROPIC_API_KEY: "sk-ant-fake" }, async () => {
    const result = await withMockedCreate(
      (async () => textMessage("“Obrigado pelo carinho, volte sempre!”")) as unknown as CreateFn,
      () => generateReviewReply(baseInput)
    );
    assert.equal(result.ok, true);
    assert.equal((result as { ok: true; reply: string }).reply, "Obrigado pelo carinho, volte sempre!");
  }));

test("generateReviewReply: junta vários blocos de texto com quebra de linha, ignorando blocos que não são texto", () =>
  withEnv({ ANTHROPIC_API_KEY: "sk-ant-fake" }, async () => {
    const message = {
      content: [
        { type: "text", text: "Primeira parte da resposta," },
        { type: "tool_use", id: "x", name: "y", input: {} },
        { type: "text", text: "segunda parte da resposta." },
      ],
    } as unknown as Anthropic.Message;
    const result = await withMockedCreate((async () => message) as unknown as CreateFn, () => generateReviewReply(baseInput));
    assert.equal(result.ok, true);
    assert.equal(
      (result as { ok: true; reply: string }).reply,
      "Primeira parte da resposta,\nsegunda parte da resposta."
    );
  }));

test("generateReviewReply: usa o modelo padrão e max_tokens=220 quando ANTHROPIC_MODEL não está definido", () =>
  withEnv({ ANTHROPIC_API_KEY: "sk-ant-fake", ANTHROPIC_MODEL: undefined }, async () => {
    let capturedParams: Anthropic.MessageCreateParamsNonStreaming | null = null;
    await withMockedCreate(
      (async function (this: unknown, params: Anthropic.MessageCreateParamsNonStreaming) {
        capturedParams = params;
        return textMessage("Resposta válida de teste com mais de dez caracteres.");
      }) as unknown as CreateFn,
      () => generateReviewReply(baseInput)
    );
    assert.ok(capturedParams);
    assert.equal((capturedParams as unknown as { model: string }).model, "claude-sonnet-5-5");
    assert.equal((capturedParams as unknown as { max_tokens: number }).max_tokens, 220);
    assert.equal((capturedParams as unknown as { messages: { role: string }[] }).messages[0].role, "user");
  }));

test("generateReviewReply: ANTHROPIC_MODEL, quando definido, sobrepõe o padrão (com espaços nas pontas removidos)", () =>
  withEnv({ ANTHROPIC_API_KEY: "sk-ant-fake", ANTHROPIC_MODEL: "  claude-outro-modelo  " }, async () => {
    let capturedModel: string | null = null;
    await withMockedCreate(
      (async function (params: Anthropic.MessageCreateParamsNonStreaming) {
        capturedModel = params.model;
        return textMessage("Resposta válida de teste com mais de dez caracteres.");
      }) as unknown as CreateFn,
      () => generateReviewReply(baseInput)
    );
    assert.equal(capturedModel, "claude-outro-modelo");
  }));

test("generateReviewReply: ANTHROPIC_MODEL vazio/só espaço cai no padrão (não manda modelo vazio pra API)", () =>
  withEnv({ ANTHROPIC_API_KEY: "sk-ant-fake", ANTHROPIC_MODEL: "   " }, async () => {
    let capturedModel: string | null = null;
    await withMockedCreate(
      (async function (params: Anthropic.MessageCreateParamsNonStreaming) {
        capturedModel = params.model;
        return textMessage("Resposta válida de teste com mais de dez caracteres.");
      }) as unknown as CreateFn,
      () => generateReviewReply(baseInput)
    );
    assert.equal(capturedModel, "claude-sonnet-5-5");
  }));

test("generateReviewReply: monta o prompt citando a nota, o comentário e o nome do cliente quando informados", () =>
  withEnv({ ANTHROPIC_API_KEY: "sk-ant-fake" }, async () => {
    let capturedPrompt = "";
    await withMockedCreate(
      (async function (params: Anthropic.MessageCreateParamsNonStreaming) {
        capturedPrompt = String(
          (params.messages[0] as { content: string }).content
        );
        return textMessage("Resposta válida de teste com mais de dez caracteres.");
      }) as unknown as CreateFn,
      () => generateReviewReply({ empresaName: "Pizzaria Nord", rating: 2, comment: "Demorou muito", customerName: "João" })
    );
    assert.match(capturedPrompt, /Pizzaria Nord/);
    assert.match(capturedPrompt, /2 de 5 estrelas/);
    assert.match(capturedPrompt, /Demorou muito/);
    assert.match(capturedPrompt, /João/);
  }));

test("generateReviewReply: sem nome de cliente, o prompt instrui a não inventar nome; sem comentário, avisa que só há nota", () =>
  withEnv({ ANTHROPIC_API_KEY: "sk-ant-fake" }, async () => {
    let capturedPrompt = "";
    await withMockedCreate(
      (async function (params: Anthropic.MessageCreateParamsNonStreaming) {
        capturedPrompt = String((params.messages[0] as { content: string }).content);
        return textMessage("Resposta válida de teste com mais de dez caracteres.");
      }) as unknown as CreateFn,
      () => generateReviewReply({ empresaName: "Pizzaria Nord", rating: 5, comment: null, customerName: null })
    );
    assert.match(capturedPrompt, /não invente um nome/);
    assert.match(capturedPrompt, /não deixou nenhum comentário/);
  }));

// ---------------------------------------------------------------------------
// Truncamento no limite de 300 caracteres (IFOOD_REPLY_MAX_LENGTH)
// ---------------------------------------------------------------------------

test("generateReviewReply: resposta maior que 300 caracteres é truncada sem cortar palavra no meio, quando há espaço disponível", () =>
  withEnv({ ANTHROPIC_API_KEY: "sk-ant-fake" }, async () => {
    // Palavras de 4 letras + espaço => corte em múltiplo de 5 cai exatamente numa borda de
    // palavra; usamos um tamanho que FORÇA o corte a cair no meio de uma palavra se fosse um
    // slice ingênuo, para confirmar que o algoritmo recua até o último espaço.
    const longText = Array.from({ length: 70 }, (_, i) => `pal${i}`).join(" "); // bem > 300 chars
    assert.ok(longText.length > IFOOD_REPLY_MAX_LENGTH);
    const result = await withMockedCreate((async () => textMessage(longText)) as unknown as CreateFn, () =>
      generateReviewReply(baseInput)
    );
    assert.equal(result.ok, true);
    const reply = (result as { ok: true; reply: string }).reply;
    assert.ok(reply.length <= IFOOD_REPLY_MAX_LENGTH, `tamanho ${reply.length} excede o limite`);
    // Nunca termina no meio de uma palavra "palNN" cortada (ex. "pal4" virando "pal" sozinho sem o
    // número, ou um número pela metade) — o corte deve coincidir com uma borda de palavra inteira
    // do texto original.
    assert.ok(longText.startsWith(reply), "o texto truncado deve ser um prefixo exato do texto original");
    assert.ok(!longText[reply.length] || longText[reply.length] === " ", "o caractere seguinte ao corte deve ser espaço (ou fim do texto)");
  }));

test("generateReviewReply: sem espaço algum na faixa truncável, corta mesmo no meio (comportamento aceito, não há alternativa)", () =>
  withEnv({ ANTHROPIC_API_KEY: "sk-ant-fake" }, async () => {
    const longWordNoSpaces = "a".repeat(400); // uma só "palavra" gigante, sem espaço nenhum
    const result = await withMockedCreate((async () => textMessage(longWordNoSpaces)) as unknown as CreateFn, () =>
      generateReviewReply(baseInput)
    );
    assert.equal(result.ok, true);
    const reply = (result as { ok: true; reply: string }).reply;
    assert.equal(reply.length, IFOOD_REPLY_MAX_LENGTH);
    assert.equal(reply, "a".repeat(IFOOD_REPLY_MAX_LENGTH));
  }));

test("generateReviewReply: resposta com exatamente 300 caracteres não é truncada nem alterada", () =>
  withEnv({ ANTHROPIC_API_KEY: "sk-ant-fake" }, async () => {
    const exact = "x".repeat(IFOOD_REPLY_MAX_LENGTH);
    const result = await withMockedCreate((async () => textMessage(exact)) as unknown as CreateFn, () => generateReviewReply(baseInput));
    assert.equal(result.ok, true);
    assert.equal((result as { ok: true; reply: string }).reply, exact);
  }));

// ---------------------------------------------------------------------------
// Validações de tamanho mínimo / resposta vazia
// ---------------------------------------------------------------------------

test("generateReviewReply: resposta mais curta que o mínimo (10) vira INVALID_LENGTH, com a contagem certa na mensagem", () =>
  withEnv({ ANTHROPIC_API_KEY: "sk-ant-fake" }, async () => {
    const result = await withMockedCreate((async () => textMessage("Oi!")) as unknown as CreateFn, () => generateReviewReply(baseInput));
    assert.equal(result.ok, false);
    assert.equal((result as { ok: false; reason: string }).reason, "INVALID_LENGTH");
    assert.match((result as { ok: false; message: string }).message, /3 caractere/);
    assert.match((result as { ok: false; message: string }).message, new RegExp(String(IFOOD_REPLY_MIN_LENGTH)));
  }));

test("generateReviewReply: resposta vazia (só espaços/aspas) vira ERROR, nunca lança exceção", () =>
  withEnv({ ANTHROPIC_API_KEY: "sk-ant-fake" }, async () => {
    const result = await withMockedCreate((async () => textMessage('   ""   ')) as unknown as CreateFn, () => generateReviewReply(baseInput));
    assert.equal(result.ok, false);
    assert.equal((result as { ok: false; reason: string }).reason, "ERROR");
    assert.match((result as { ok: false; message: string }).message, /não gerou nenhum texto/);
  }));

test("generateReviewReply: nenhum bloco de texto no content (só blocos de outro tipo) vira ERROR", () =>
  withEnv({ ANTHROPIC_API_KEY: "sk-ant-fake" }, async () => {
    const message = { content: [{ type: "tool_use", id: "x", name: "y", input: {} }] } as unknown as Anthropic.Message;
    const result = await withMockedCreate((async () => message) as unknown as CreateFn, () => generateReviewReply(baseInput));
    assert.equal(result.ok, false);
    assert.equal((result as { ok: false; reason: string }).reason, "ERROR");
  }));

// ---------------------------------------------------------------------------
// Erros do SDK — cada `instanceof` do `describeReviewAiError` precisa continuar batendo com a
// classe REAL exportada pelo `@anthropic-ai/sdk` (não uma classe inventada no teste).
// ---------------------------------------------------------------------------

test("generateReviewReply: AuthenticationError (401) vira mensagem sobre chave inválida, nunca lança", () =>
  withEnv({ ANTHROPIC_API_KEY: "sk-ant-fake-invalida" }, async () => {
    const result = await withMockedCreate(
      (async () => {
        throw new AuthenticationError(
          401,
          { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } },
          "invalid x-api-key",
          new Headers()
        );
      }) as unknown as CreateFn,
      () => generateReviewReply(baseInput)
    );
    assert.equal(result.ok, false);
    assert.equal((result as { ok: false; reason: string }).reason, "ERROR");
    assert.match((result as { ok: false; message: string }).message, /chave de IA configurada não é válida/);
  }));

test("generateReviewReply: RateLimitError (429) vira mensagem sobre muitas solicitações", () =>
  withEnv({ ANTHROPIC_API_KEY: "sk-ant-fake" }, async () => {
    const result = await withMockedCreate(
      (async () => {
        throw new RateLimitError(
          429,
          { type: "error", error: { type: "rate_limit_error", message: "rate limited" } },
          "rate limited",
          new Headers()
        );
      }) as unknown as CreateFn,
      () => generateReviewReply(baseInput)
    );
    assert.equal(result.ok, false);
    assert.match((result as { ok: false; message: string }).message, /muitas solicitações/);
  }));

test("generateReviewReply: APIConnectionTimeoutError vira mensagem de demora, SEM ser confundida com APIConnectionError genérico", () =>
  withEnv({ ANTHROPIC_API_KEY: "sk-ant-fake" }, async () => {
    const result = await withMockedCreate(
      (async () => {
        throw new APIConnectionTimeoutError({ message: "Request timed out." });
      }) as unknown as CreateFn,
      () => generateReviewReply(baseInput)
    );
    assert.equal(result.ok, false);
    assert.match((result as { ok: false; message: string }).message, /demorou demais/);
    // Garantia extra: já que APIConnectionTimeoutError É um APIConnectionError (herança), a
    // checagem mais específica precisa vir primeiro em describeReviewAiError — confirmando que a
    // mensagem NÃO é a genérica de conexão.
    assert.doesNotMatch((result as { ok: false; message: string }).message, /Não foi possível conectar/);
  }));

test("generateReviewReply: APIConnectionError (sem ser timeout) vira mensagem de falha de conexão", () =>
  withEnv({ ANTHROPIC_API_KEY: "sk-ant-fake" }, async () => {
    const result = await withMockedCreate(
      (async () => {
        throw new APIConnectionError({ message: "fetch failed", cause: new Error("ECONNREFUSED") });
      }) as unknown as CreateFn,
      () => generateReviewReply(baseInput)
    );
    assert.equal(result.ok, false);
    assert.match((result as { ok: false; message: string }).message, /Não foi possível conectar/);
  }));

test("generateReviewReply: erro genérico da API (ex. 500 InternalServerError) vira mensagem genérica de erro do provedor", () =>
  withEnv({ ANTHROPIC_API_KEY: "sk-ant-fake" }, async () => {
    const result = await withMockedCreate(
      (async () => {
        throw new InternalServerError(
          500,
          { type: "error", error: { type: "api_error", message: "internal server error" } },
          "internal server error",
          new Headers()
        );
      }) as unknown as CreateFn,
      () => generateReviewReply(baseInput)
    );
    assert.equal(result.ok, false);
    assert.match((result as { ok: false; message: string }).message, /retornou um erro inesperado/);
  }));

test("generateReviewReply: erro totalmente alheio ao SDK (ex. bug interno) vira a mensagem genérica de 'erro inesperado', nunca lança", () =>
  withEnv({ ANTHROPIC_API_KEY: "sk-ant-fake" }, async () => {
    const result = await withMockedCreate(
      (async () => {
        throw new Error("algo deu errado que não é nem do SDK");
      }) as unknown as CreateFn,
      () => generateReviewReply(baseInput)
    );
    assert.equal(result.ok, false);
    assert.match((result as { ok: false; message: string }).message, /Ocorreu um erro inesperado ao gerar a resposta com IA\./);
  }));
