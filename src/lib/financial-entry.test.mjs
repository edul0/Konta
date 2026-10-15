import test from "node:test";
import assert from "node:assert/strict";
import { cleanFinancialDescription, parseBrazilianNumber, understandFinancialEntry } from "./financial-entry.js";

test("interpreta valores brasileiros sem trocar milhar por decimal", () => {
  assert.equal(parseBrazilianNumber("R$ 1.234,56"), 1234.56);
  assert.equal(parseBrazilianNumber("25,90"), 25.9);
});

test("prepara uma despesa do chat sem gravá-la automaticamente", () => {
  const reference = new Date("2026-08-10T12:00:00.000Z");
  const entry = understandFinancialEntry("registre um lanche de R$ 25 ontem", reference);
  assert.equal(entry.direction, "expense");
  assert.equal(entry.amount, 25);
  assert.match(entry.description, /lanche/i);
  assert.equal(entry.occurred_at.slice(0, 10), "2026-08-09");
});

test("não interpreta uma pergunta como ordem de lançamento", () => {
  assert.equal(understandFinancialEntry("quanto gastei com delivery este mês?"), null);
});

test("remove o verbo de comando da descrição", () => {
  assert.equal(cleanFinancialDescription("registrar lanche de R$ 25"), "Lanche");
});

test("prioriza valor monetário quando a descrição contém números", () => {
  const entry = understandFinancialEntry("Registrar corrida 99 de R$ 25,90");
  assert.equal(entry.amount, 25.9);
  assert.match(entry.description, /99/);
  assert.doesNotMatch(entry.description, /25/);
});

test("não propõe registro ao analisar valores ou compras hipotéticas", () => {
  for (const question of ["Quanto gastei dos R$ 500?", "Recebi R$ 3000, como organizar?", "E se eu comprar um lanche de R$ 25?", "Posso gastar R$ 200?"]) {
    assert.equal(understandFinancialEntry(question), null);
  }
});
