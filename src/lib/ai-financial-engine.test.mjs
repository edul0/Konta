import test from "node:test";
import assert from "node:assert/strict";
import { answerDeterministic, buildMonthlySummary } from "../../supabase/functions/financial-ai/financial-engine.mjs";

test("simulação preserva centavos e valores de quatro dígitos", () => {
  const context = { current: {}, availableBalance: 2000, reservedBalance: 0, upcoming30Total: 0 };
  assert.match(answerDeterministic("E se eu gastar R$ 1200?", context).answer, /800,00/);
  assert.match(answerDeterministic("E se eu gastar R$ 25.90?", context).answer, /1.974,10/);
});

test("não responde sobre outro período usando totais deste mês", () => {
  for (const question of ["Quanto gastei mês passado?", "Quanto gastei ontem?", "Quanto gastei em agosto?", "E se eu comprar R$ 1200 em 6 vezes?"]) {
    assert.equal(answerDeterministic(question, {}), null);
  }
});

test("não confunde toda alimentação com gastos em delivery ou mercado", () => {
  const context = { current: { categories: { Alimentação: 900 } } };
  assert.equal(answerDeterministic("Quanto gastei com delivery?", context), null);
  assert.equal(answerDeterministic("Quanto gastei no mercado?", context), null);
});

test("totais da IA ignoram pendências, cancelamentos, transferências e pagamentos de cartão", () => {
  const monthly = buildMonthlySummary([
    { direction: "income", amount: 1000, occurred_at: "2026-08-01", status: "settled", movement_type: "regular" },
    { direction: "expense", amount: 100, category: "Alimentação", occurred_at: "2026-08-02", status: "settled", movement_type: "regular" },
    { direction: "expense", amount: 80, occurred_at: "2026-08-03", status: "pending", movement_type: "regular" },
    { direction: "expense", amount: 60, occurred_at: "2026-08-04", status: "cancelled", movement_type: "regular" },
    { direction: "expense", amount: 300, occurred_at: "2026-08-05", status: "settled", movement_type: "transfer" },
    { direction: "income", amount: 100, occurred_at: "2026-08-06", status: "settled", movement_type: "card_payment" }
  ]);
  assert.deepEqual(monthly["2026-08"], { income: 1000, expense: 100, pendingIncome: 0, pendingExpense: 80, balance: 900, categories: { Alimentação: 100 } });
});

test("simulação usa saldo disponível, próximos compromissos e exclui Caixinha", () => {
  const result = answerDeterministic("E se eu gastar R$ 200?", {
    current: {}, availableBalance: 500, reservedBalance: 1000, upcoming30Total: 150
  });
  assert.equal(result.intent, "spending_simulation");
  assert.match(result.answer, /R\$\s*150,00/);
  assert.match(result.answer, /Não usei a Caixinha/);
});

test("pergunta de gasto mensal informa quitado e pendente separadamente", () => {
  const result = answerDeterministic("Quanto gastei esse mês?", {
    current: { expense: 250, pendingExpense: 40, categories: {} }, availableBalance: 0, reservedBalance: 0, upcoming30Total: 0
  });
  assert.equal(result.intent, "monthly_spending");
  assert.match(result.answer, /R\$\s*250,00/);
  assert.match(result.answer, /R\$\s*40,00/);
});
