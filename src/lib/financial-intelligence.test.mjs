import test from "node:test";
import assert from "node:assert/strict";
import { buildFinancialForecast, calculateFinancialHealth, detectRecurringCandidates, explainReconciliation, suggestMonthlyBudgets } from "./financial-intelligence.mjs";

test("detecta assinatura mensal por intervalo e valor semelhantes", () => {
  const candidates = detectRecurringCandidates([
    { id: "1", direction: "expense", description: "NETFLIX.COM", amount: 39.9, occurred_at: "2026-05-10", status: "settled" },
    { id: "2", direction: "expense", description: "Pagamento Netflix", amount: 39.9, occurred_at: "2026-06-10", status: "settled" },
    { id: "3", direction: "expense", description: "NETFLIX", amount: 39.9, occurred_at: "2026-07-10", status: "settled" }
  ], [], new Date("2026-07-20T12:00:00"));
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].amount, 39.9);
  assert.ok(candidates[0].confidence >= 80);
});
test("projeta saldo mês a mês com renda, recorrências e parcelas", () => {
  const forecast = buildFinancialForecast({
    currentBalance: 1000,
    incomeProfile: { net_salary: 3000 },
    transactions: [{ direction: "expense", amount: 600, occurred_at: "2026-07-05", status: "settled" }],
    obligations: [{ status: "active", amount: 500, next_due_date: "2026-08-10" }],
    installments: [{ status: "pending", amount: 200, due_date: "2026-08-15" }],
    months: 2,
    referenceDate: new Date("2026-08-10T12:00:00")
  });
  assert.equal(forecast.rows[0].balance, 2700);
  assert.equal(forecast.rows[1].balance, 4600);
});

test("gera diagnóstico financeiro explicável", () => {
  const health = calculateFinancialHealth({ balance: -10, monthlyIncome: 2000, monthlyExpenses: 2300, recurringTotal: 1200, overdueCount: 2, hasEmergencyReserve: false });
  assert.ok(health.score < 40);
  assert.ok(health.findings.some((item) => item.level === "danger"));
});

test("explica diferença de conciliação sem inventar lançamentos", () => {
  const result = explainReconciliation({ calculatedBalance: 80, informedBalance: 100, unassignedTransactions: [{ direction: "income", amount: 20 }], pendingTransactions: [], recentImports: [{}] });
  assert.equal(result.difference, 20);
  assert.match(result.causes[0], /sem conta/);
});

test("sugere limites mensais usando somente meses anteriores", () => {
  const transactions = [
    { direction: "expense", amount: 100, category: "Alimentação", occurred_at: "2026-05-10T12:00:00Z" },
    { direction: "expense", amount: 200, category: "Alimentação", occurred_at: "2026-06-10T12:00:00Z" },
    { direction: "expense", amount: 300, category: "Alimentação", occurred_at: "2026-07-10T12:00:00Z" },
    { direction: "expense", amount: 999, category: "Alimentação", occurred_at: "2026-08-01T12:00:00Z" }
  ];
  const [suggestion] = suggestMonthlyBudgets(transactions, new Date("2026-08-10T12:00:00Z"));
  assert.equal(suggestion.average, 200);
  assert.equal(suggestion.limit, 230);
  assert.equal(suggestion.confidence, "alta");
});
