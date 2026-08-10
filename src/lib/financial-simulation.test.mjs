import test from "node:test";
import assert from "node:assert/strict";
import { calculateBalances, simulatePurchase } from "./financial-simulation.js";

test("calcula saldo usando apenas movimentações liquidadas", () => {
  const result = calculateBalances({
    accounts: [{ id: "a", account_type: "checking", current_balance: 1000, balance_updated_at: "2026-08-01T00:00:00Z" }],
    transactions: [
      { account_id: "a", direction: "income", amount: 500, occurred_at: "2026-08-02T00:00:00Z", status: "settled" },
      { account_id: "a", direction: "expense", amount: 100, occurred_at: "2026-08-03T00:00:00Z", status: "settled" },
      { account_id: "a", direction: "expense", amount: 900, occurred_at: "2026-08-04T00:00:00Z", status: "pending" }
    ]
  });
  assert.equal(result.total, 1400);
});

test("simula parcelas e compromissos sem descontar a compra inteira no primeiro mês", () => {
  const result = simulatePurchase({ currentBalance: 2000, purchaseAmount: 1200, installments: 6, pendingCommitments: 500 });
  assert.equal(result.installmentAmount, 200);
  assert.equal(result.projectedBalance, 1300);
  assert.equal(result.futureInstallmentsTotal, 1000);
});
