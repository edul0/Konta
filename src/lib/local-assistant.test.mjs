import test from "node:test";
import assert from "node:assert/strict";
import { answerLocalQuestion } from "./local-assistant.mjs";

const now = new Date("2026-10-09T15:00:00Z");
const entry = (amount, day, extra = {}) => ({ amount, occurred_at: `${day}T15:00:00Z`, direction: "expense", category: "Alimentação", description: "Mercado", ...extra });
const data = { transactions: [entry(80, "2026-10-08"), entry(20, "2026-10-09", { description: "iFood delivery" }), entry(40, "2026-09-20"), entry(500, "2026-10-09", { movement_type: "transfer" }), entry(30, "2026-10-09", { pending: true }), entry(50, "2026-10-20")] };
test("consulta períodos sem misturar futuros, transferências e pendências", () => {
  assert.match(answerLocalQuestion("Quanto gastei este mês?", data, now).answer, /100,00/);
  assert.match(answerLocalQuestion("Quanto gastei mês passado?", data, now).answer, /40,00/);
  assert.match(answerLocalQuestion("Quanto gastei ontem?", data, now).answer, /80,00/);
  assert.match(answerLocalQuestion("Quanto gastei hoje?", data, now).answer, /20,00/);
  assert.match(answerLocalQuestion("Quanto gastei esta semana?", data, now).basis, /2026-10-05/);
  assert.match(answerLocalQuestion("Quanto gastei nos últimos 7 dias?", data, now).basis, /2026-10-03/);
});
test("busca delivery pelas descrições e não por toda alimentação", () => {
  assert.match(answerLocalQuestion("Quanto gastei com delivery?", data, now).answer, /20,00/);
  assert.match(answerLocalQuestion("Quanto gastei com Alimentação?", data, now).answer, /100,00/);
});
test("recusa período ou estabelecimento desconhecido e explica falta de registros", () => {
  assert.equal(answerLocalQuestion("Quanto gastei em agosto?", data, now), null);
  assert.equal(answerLocalQuestion("Quanto gastei na farmácia?", data, now), null);
  assert.equal(answerLocalQuestion("Quanto gastei em 2025?", data, now), null);
  assert.match(answerLocalQuestion("Quanto gastei hoje?", { transactions: [] }, now).answer, /Não encontrei/);
});
test("resumo mostra maiores categorias e receitas separadas", () => {
  assert.match(answerLocalQuestion("Resumo do meu mês", data, now).answer, /Maiores categorias/);
  assert.match(answerLocalQuestion("Quanto recebi este mês?", { transactions: [entry(2000, "2026-10-09", { direction: "income" })] }, now).answer, /2.000,00/);
});
