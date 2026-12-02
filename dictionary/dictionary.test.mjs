import { test } from "node:test";
import assert from "node:assert/strict";
import { lookupDictionary, normalizeDictionaryKey } from "./dictionary.mjs";

const input = { apiKey: "example-test-credential", term: "  moss  ", language: "zh" };
const entry = {
  found: true, headword: "moss", pronunciation: "/mɒs/",
  senses: [{ partOfSpeech: "名词", definition: "苔藓" }],
};
const response = (content, reason = "stop") => Response.json({ choices: [{ finish_reason: reason, message: { content } }] });

test("uses the fixed DeepSeek endpoint and keeps the key out of the lookup body", async () => {
  const actual = await lookupDictionary(input, { send: async (url, request) => {
    assert.equal(url, "https://api.deepseek.com/chat/completions");
    assert.equal(request.headers.authorization, "Bearer " + input.apiKey);
    assert.equal(request.method, "POST");
    assert.equal(request.redirect, "error");
    assert.equal(request.credentials, "omit");
    assert.equal(request.referrerPolicy, "no-referrer");
    assert.ok(!request.body.includes(input.apiKey));
    const payload = JSON.parse(request.body);
    assert.equal(payload.model, "deepseek-flash");
    assert.deepEqual(payload.thinking, { type: "disabled" });
    assert.equal(payload.max_tokens, 240);
    assert.deepEqual(payload.response_format, { type: "json_object" });
    assert.match(payload.messages[0].content, /Simplified Chinese/);
    assert.deepEqual(JSON.parse(payload.messages[1].content), { term: "moss" });
    return response(JSON.stringify(entry));
  } });
  assert.deepEqual(actual, { ok: true, entry });
});

test("maps HTTP errors without carrying provider bodies", async () => {
  for (const [status, error] of [[401, "auth"], [402, "balance"], [429, "rateLimit"], [503, "service"]]) {
    const result = await lookupDictionary(input, { send: async () => new Response("upstream detail", { status }) });
    assert.deepEqual(result, { ok: false, error });
  }
});

test("uses Gemini's fixed endpoint, header and structured output contract", async () => {
  const keyword = { ...input, apiKey: "example-gemini-credential", provider: "gemini" };
  const actual = await lookupDictionary(keyword, { send: async (url, request) => {
    assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent");
    assert.equal(request.headers["x-goog-api-key"], keyword.apiKey);
    assert.equal(request.headers.authorization, undefined);
    assert.ok(!request.body.includes(keyword.apiKey));
    const payload = JSON.parse(request.body);
    assert.equal(payload.generationConfig.responseMimeType, "application/json");
    assert.equal(payload.generationConfig.responseJsonSchema.properties.senses.maxItems, 2);
    assert.deepEqual(payload.generationConfig.responseJsonSchema.properties.senses.items.required, ["partOfSpeech", "definition"]);
    assert.deepEqual(payload.generationConfig.thinkingConfig, { thinkingLevel: "MINIMAL" });
    assert.deepEqual(JSON.parse(payload.contents[0].parts[0].text), { term: "moss" });
    return Response.json({ candidates: [{
      finishReason: "STOP",
      content: { parts: [{ thought: true, text: "internal summary" }, { text: JSON.stringify(entry) }] },
    }] });
  } });
  assert.deepEqual(actual, { ok: true, entry });
});

test("requests usage separately with both providers and validates optional content", async () => {
  const usage = { example: "Moss grows on rocks.", translation: "苔藓长在岩石上。", collocations: ["a layer of moss"], note: "常作不可数名词。" };
  const content = JSON.stringify(usage);
  const deepseek = await lookupDictionary({ ...input, mode: "usage" }, { send: async (_url, options) => {
    const payload = JSON.parse(options.body);
    assert.equal(payload.max_tokens, 320);
    assert.match(payload.messages[0].content, /Do not repeat the definition/);
    return response(content);
  } });
  assert.deepEqual(deepseek, { ok: true, usage });

  const gemini = await lookupDictionary({ ...input, mode: "usage", provider: "gemini" }, { send: async (_url, options) => {
    const { generationConfig } = JSON.parse(options.body);
    assert.equal(generationConfig.responseJsonSchema.properties.collocations.maxItems, 3);
    assert.equal(generationConfig.responseJsonSchema.properties.senses, undefined);
    return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: content }] } }] });
  } });
  assert.deepEqual(gemini, { ok: true, usage });
  assert.deepEqual(await lookupDictionary({ ...input, mode: "usage" }, {
    send: async () => response('{"collocations":[],"example":"","translation":"","note":""}'),
  }), { ok: false, error: "invalidResponse" });
});

test("recognizes Gemini key rejection and blocked prompts", async () => {
  const request = { ...input, provider: "gemini" };
  const auth = await lookupDictionary(request, { send: async () => Response.json({
    error: { message: "upstream detail", details: [{ reason: "API_KEY_INVALID" }] },
  }, { status: 400 }) });
  assert.deepEqual(auth, { ok: false, error: "auth" });
  const permission = await lookupDictionary(request, { send: async () => Response.json({
    error: { status: "PERMISSION_DENIED", details: [{ reason: "API_KEY_SERVICE_BLOCKED" }] },
  }, { status: 403 }) });
  assert.deepEqual(permission, { ok: false, error: "permission" });
  const blocked = await lookupDictionary(request, {
    send: async () => Response.json({ promptFeedback: { blockReason: "SAFETY" } }),
  });
  assert.deepEqual(blocked, { ok: false, error: "unavailable" });
});

test("both providers accept a sentence only in context mode and return one contextual sense", async () => {
  const sentence = "She charged her phone.";
  const context = { found: true, meaning: "充电", clue: "宾语 her phone 指需要充电的设备。" };
  const keyword = { ...input, mode: "context", term: "charge", sentence: " " + sentence + " " };
  const deepseek = await lookupDictionary(keyword, { send: async (_url, options) => {
    const payload = JSON.parse(options.body);
    assert.match(payload.messages[0].content, /Accept inflections/);
    assert.deepEqual(JSON.parse(payload.messages[1].content), { term: "charge", sentence });
    return response(JSON.stringify(context));
  } });
  assert.deepEqual(deepseek, { ok: true, context });
  const gemini = await lookupDictionary({ ...keyword, provider: "gemini" }, { send: async (_url, options) => {
    const payload = JSON.parse(options.body);
    assert.deepEqual(payload.generationConfig.responseJsonSchema.required, ["found", "meaning", "clue"]);
    assert.deepEqual(JSON.parse(payload.contents[0].parts[0].text), { term: "charge", sentence });
    return Response.json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(context) }] } }] });
  } });
  assert.deepEqual(gemini, { ok: true, context });

  for (const request of [{ ...input, sentence }, { ...keyword, sentence: " " }, { ...keyword, sentence: "x".repeat(601) }]) {
    assert.deepEqual(await lookupDictionary(request, { send: () => assert.fail("fetch should not run") }), {
      ok: false, error: "invalidInput",
    });
  }
  assert.deepEqual(await lookupDictionary(keyword, { send: async () => response('{"found":false}') }), {
    ok: true, context: { found: false },
  });
  assert.deepEqual(await lookupDictionary(keyword, { send: async () => response('{"found":true,"meaning":""}') }), {
    ok: false, error: "invalidResponse",
  });
});

test("handles not-found entries and rejects incomplete or oversized model output", async () => {
  const result = await lookupDictionary(input, { send: async () => response('{"found":false}') });
  assert.deepEqual(result, { ok: true, entry: { found: false, headword: "moss", pronunciation: "", senses: [] } });
  for (const sample of [" ", "{}", '{"found":true,"headword":"moss","senses":[{"definition":[]}]}']) {
    assert.deepEqual(await lookupDictionary(input, { send: async () => response(sample) }), { ok: false, error: "invalidResponse" });
  }
  assert.deepEqual(await lookupDictionary(input, { send: async () => response(JSON.stringify(entry), "length") }), { ok: false, error: "invalidResponse" });
  assert.deepEqual(await lookupDictionary(input, { send: async () => response("x".repeat(49 * 1024)) }), { ok: false, error: "invalidResponse" });
});

test("rejects arbitrary destinations or invalid inputs and propagates cancellation", async () => {
  const send = () => assert.fail("fetch should not run");
  assert.deepEqual(await lookupDictionary({ ...input, url: "https://example.com/" }, { send }), { ok: false, error: "invalidInput" });
  assert.deepEqual(await lookupDictionary({ ...input, provider: "invalid" }, { send }), { ok: false, error: "invalidInput" });
  assert.deepEqual(await lookupDictionary({ ...input, term: "a".repeat(121) }, { send }), { ok: false, error: "invalidInput" });
  assert.equal(normalizeDictionaryKey("a\nb"), "");
  const controller = new AbortController();
  controller.abort();
  const result = await lookupDictionary(input, {
    signal: controller.signal,
    send: async (_url, options) => options.signal.throwIfAborted(),
  });
  assert.deepEqual(result, { ok: false, error: "cancelled" });
});
