import test from "node:test";
import assert from "node:assert/strict";
import { buildActionCenter, summarizeActionCenter } from "./action-center.mjs";

const now = new Date("2026-08-14T12:00:00-03:00");

test("prioriza atrasos, pendências e contas sem conferência", () => {
  const items = buildActionCenter({
    installments: [{ id: "p1", installment_number: 2, amount: 50, due_date: "2026-08-12", status: "pending" }],
    obligations: [{ id: "o1", title: "Internet", amount: 100, next_due_date: "2026-08-16", status: "active" }],
    transactions: [{ id: "t1", description: "Mercado", amount: 20, pending: true }],
    accounts: [{ id: "a1", account_label: "Nubank", account_type: "checking" }],
    reconciliations: [], imports: []
  }, now);
  assert.equal(items[0].kind, "installment");
  assert.equal(items.length, 4);
  assert.deepEqual(summarizeActionCenter(items), { overdue: 1, urgent: 2, review: 1, totalAmount: 150 });
});

test("ignora compromissos distantes, pagos e conta conferida recentemente", () => {
  const items = buildActionCenter({
    installments: [{ id: "p1", due_date: "2026-09-20", status: "pending" }, { id: "p2", due_date: "2026-08-10", status: "paid" }],
    obligations: [], transactions: [],
    accounts: [{ id: "a1", account_label: "Bradesco", account_type: "checking" }],
    reconciliations: [{ account_id: "a1", reconciled_at: "2026-08-10T12:00:00Z" }], imports: []
  }, now);
  assert.equal(items.length, 0);
});
