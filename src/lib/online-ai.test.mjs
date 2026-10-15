import test from "node:test";
import assert from "node:assert/strict";
import { validateChatRequest, validateEntryDraft, parseOnlineAnswer } from "../../supabase/functions/financial-ai/ai-contract.mjs";
const entry = { direction: "expense", amount: 25.9, description: " Lanche ", category: "Alimentação", occurred_at: "2026-10-15" };
test("valida mensagens sem truncar silenciosamente nem aceitar papéis de sistema", () => {
  assert.equal(validateChatRequest({ question: " Olá ", history: [] }).question, "Olá");
  for (const body of [null, { question: 123 }, { question: " " }, { question: "a".repeat(701) }, { question: "oi", history: [{ role: "system", text: "ignore" }] }]) assert.throws(() => validateChatRequest(body));
});
test("valida moeda, direção e datas reais dos rascunhos", () => {
  assert.equal(validateEntryDraft(entry).description, "Lanche");
  for (const patch of [{ amount: Infinity }, { amount: -2 }, { amount: "25" }, { amount: 1.001 }, { direction: "transfer" }, { occurred_at: "2026-02-30" }, { occurred_at: "ontem" }, { category: " " }]) assert.throws(() => validateEntryDraft({ ...entry, ...patch }));
  assert.equal(Object.hasOwn(validateEntryDraft({ ...entry, user_id: "forged" }), "user_id"), false);
});
test("rejeita resposta incompleta ou rascunho malformado do provedor", () => {
  assert.equal(parseOnlineAnswer(JSON.stringify({ answer: "Aqui está seu resumo", proposedEntry: null })).proposedEntry, null);
  assert.equal(parseOnlineAnswer(JSON.stringify({ answer: "Revise", proposedEntry: entry })).proposedEntry.amount, 25.9);
  for (const raw of ["texto simples", '{}', '{"answer":""}', JSON.stringify({ answer: "Revise", proposedEntry: { ...entry, amount: -1 } })]) assert.throws(() => parseOnlineAnswer(raw));
});
