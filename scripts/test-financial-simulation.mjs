import assert from "node:assert/strict";
import { calculateBalances, simulatePurchase } from "../src/lib/financial-simulation.js";

const data = {
  accounts: [
    { id: "account-1", account_type: "checking", current_balance: 1000, balance_updated_at: "2026-08-01T12:00:00.000Z" },
    { id: "account-2", account_type: "savings", current_balance: 500, balance_updated_at: "2026-08-01T12:00:00.000Z" },
    { id: "card-1", account_type: "credit", current_balance: 9000, balance_updated_at: "2026-08-01T12:00:00.000Z" }
  ],
  transactions: [
    { account_id: "account-1", direction: "income", amount: 200, occurred_at: "2026-08-02T12:00:00.000Z" },
    { account_id: "account-1", direction: "expense", amount: 50, occurred_at: "2026-08-03T12:00:00.000Z" },
    { account_id: null, direction: "expense", amount: 30, occurred_at: "2026-08-03T12:00:00.000Z" },
    { account_id: "account-1", direction: "expense", amount: 100, status: "pending", pending: true, occurred_at: "2026-08-03T12:00:00.000Z" },
    { account_id: "account-1", direction: "expense", amount: 80, status: "cancelled", occurred_at: "2026-08-03T12:00:00.000Z" },
    { account_id: "account-1", direction: "expense", amount: 120, movement_type: "transfer", occurred_at: "2026-08-03T12:00:00.000Z" },
    { account_id: "account-2", direction: "income", amount: 120, movement_type: "transfer", occurred_at: "2026-08-03T12:00:00.000Z" },
    { account_id: "card-1", direction: "expense", amount: 400, occurred_at: "2026-08-03T12:00:00.000Z" }
  ]
};

assert.deepEqual(calculateBalances(data), { accountsBalance: 1650, unassignedBalance: -30, total: 1620 });
assert.deepEqual(simulatePurchase({ currentBalance: 1120, purchaseAmount: 600, installments: 3, pendingCommitments: 300 }), {
  installments: 3,
  installmentAmount: 200,
  immediateImpact: 200,
  balanceAfterPurchase: 920,
  projectedBalance: 620,
  futureInstallmentsTotal: 400
});
assert.equal(simulatePurchase({ currentBalance: 1120, purchaseAmount: 600, installments: 1, pendingCommitments: 300 }).projectedBalance, 220);
console.log("Simulação com saldo atual validada.");
