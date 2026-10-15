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

test("consulta vencimentos locais excluindo parcelas pagas e datas distantes", () => {
  const reply = answerLocalQuestion("O que vence nos próximos dias?", { installments: [
    { id: 1, amount: 100, status: "pending", due_date: "2026-10-11", installment_number: 1 },
    { id: 2, amount: 999, status: "paid", due_date: "2026-10-11", installment_number: 2 },
    { id: 3, amount: 800, status: "pending", due_date: "2026-12-01", installment_number: 3 }
  ] }, now);
  assert.match(reply.answer, /100,00/);
  assert.doesNotMatch(reply.answer, /999,00|800,00/);
});

test("sugestão recorrente é hipótese e consulta metas não movimenta dinheiro", () => {
  const recurring = answerLocalQuestion("Quais são meus gastos recorrentes?", { transactions: [entry(30, "2026-08-08", { description: "Netflix" }), entry(30, "2026-09-08", { description: "Netflix" }), entry(30, "2026-10-08", { description: "Netflix" })] }, now);
  assert.match(recurring.answer, /Netflix/);
  assert.match(recurring.answer, /não assinaturas confirmadas/);
  const goals = answerLocalQuestion("Como estão minhas metas?", { goals: [{ title: "Viagem", current_amount: 200, target_amount: 1000, status: "active" }] }, now);
  assert.match(goals.answer, /Viagem/);
  assert.match(goals.answer, /nenhum dinheiro é transferido/);
});
