import test from "node:test";
import assert from "node:assert/strict";
import { buildCreditCardSummary, creditCardCycle } from "./credit-card.mjs";

const card = { id: "card-1", credit_limit: 1000, statement_closing_day: 3, statement_due_day: 10 };

test("mantém a fatura fechada como atual até o vencimento", () => {
  const cycle = creditCardCycle(card, new Date("2026-08-10T10:00:00"));
  assert.equal(cycle.current.close.toISOString().slice(0, 10), "2026-08-03");
  assert.equal(cycle.current.due.toISOString().slice(0, 10), "2026-08-10");
});

test("separa fatura atual da próxima e desconta pagamento vinculado", () => {
  const transactions = [
    { account_id: "card-1", direction: "expense", amount: 300, occurred_at: "2026-07-20T12:00:00", status: "settled", movement_type: "regular" },
    { account_id: "card-1", direction: "expense", amount: 80, occurred_at: "2026-08-05T12:00:00", status: "settled", movement_type: "regular" },
    { account_id: "card-1", direction: "income", amount: 100, occurred_at: "2026-08-08T12:00:00", status: "settled", movement_type: "card_payment", metadata: { statement_close: "2026-08-03" } }
  ];
  const summary = buildCreditCardSummary(card, transactions, new Date("2026-08-10T10:00:00"));
  assert.equal(summary.current.remaining, 200);
  assert.equal(summary.next.remaining, 80);
  assert.equal(summary.usedLimit, 280);
  assert.equal(summary.availableLimit, 720);
});
