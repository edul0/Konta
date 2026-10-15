import test from "node:test";
import assert from "node:assert/strict";
import { readAiFailure } from "./ai-response.mjs";

test("explica limite e consentimento retornados pelo backend", async () => {
  const limited = await readAiFailure({ context: new Response(JSON.stringify({ code: "RATE_LIMITED" }), { status: 429 }) });
  assert.match(limited.text, /um minuto/);
  const consent = await readAiFailure(null, { code: "AI_CONSENT_REQUIRED" });
  assert.equal(consent.code, "AI_CONSENT_REQUIRED");
});

test("trata sessão expirada e erro de rede sem expor erro interno", async () => {
  assert.match((await readAiFailure({ context: new Response("", { status: 401 }) })).text, /sessão expirou/);
  assert.match((await readAiFailure(new Error("secret provider message"))).text, /conexão/);
});
