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

test("não duplica movimentações sem conta no patrimônio conciliado", () => {
  const result = calculateBalances({
    accounts: [
      { id: "bradesco", account_type: "checking", current_balance: 80.10, balance_updated_at: "2026-08-10T10:00:00Z" },
      { id: "nubank", account_type: "checking", current_balance: 0.17, balance_updated_at: "2026-08-10T10:00:00Z" },
      { id: "caixinha", account_type: "savings", current_balance: 502.12, balance_updated_at: "2026-08-10T10:00:00Z" }
    ],
    transactions: [
      { account_id: null, direction: "expense", amount: 55, status: "settled", pending: false },
      { account_id: null, direction: "expense", amount: 390.04, status: "settled", pending: false }
    ]
  });
  assert.equal(result.accountsBalance, 582.39);
  assert.equal(result.availableBalance, 80.27);
  assert.equal(result.reservedBalance, 502.12);
  assert.equal(result.unassignedBalance, -445.04);
  assert.equal(result.total, 582.39);
});

test("mantém a caixinha fora do saldo disponível", () => {
  const result = calculateBalances({
    accounts: [
      { id: "conta", account_type: "checking", current_balance: 100 },
      { id: "reserva", account_type: "savings", current_balance: 500 }
    ],
    transactions: [
      { account_id: "reserva", direction: "income", amount: 50, status: "settled", occurred_at: "2026-08-10T12:00:00Z" }
    ]
  });
  assert.equal(result.availableBalance, 100);
  assert.equal(result.reservedBalance, 550);
  assert.equal(result.total, 650);
});

test("transferência interna move saldo sem alterar o patrimônio", () => {
  const result = calculateBalances({
    accounts: [
      { id: "origem", account_type: "checking", current_balance: 300 },
      { id: "destino", account_type: "checking", current_balance: 100 }
    ],
    transactions: [
      { account_id: "origem", direction: "expense", amount: 80, movement_type: "transfer", status: "settled", occurred_at: "2026-08-13T12:00:00Z" },
      { account_id: "destino", direction: "income", amount: 80, movement_type: "transfer", status: "settled", occurred_at: "2026-08-13T12:00:00Z" }
    ]
  });
  assert.equal(result.availableBalance, 400);
  assert.equal(result.total, 400);
});

test("não soma novamente lançamentos que já existiam na conciliação", () => {
  const result = calculateBalances({
    accounts: [{ id: "a", account_type: "checking", current_balance: 582.39, balance_updated_at: "2026-08-10T10:51:00Z" }],
    transactions: [{
      account_id: "a", direction: "expense", amount: 110.62, status: "settled", pending: false,
      occurred_at: "2026-08-10T12:00:00Z", created_at: "2026-08-10T10:40:00Z"
    }]
  });
  assert.equal(result.total, 582.39);
});

test("simula parcelas e compromissos sem descontar a compra inteira no primeiro mês", () => {
  const result = simulatePurchase({ currentBalance: 2000, purchaseAmount: 1200, installments: 6, pendingCommitments: 500 });
  assert.equal(result.installmentAmount, 200);
  assert.equal(result.projectedBalance, 1300);
  assert.equal(result.futureInstallmentsTotal, 1000);
});
