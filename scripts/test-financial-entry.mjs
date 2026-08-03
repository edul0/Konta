import assert from "node:assert/strict";
import { understandFinancialEntry } from "../src/lib/financial-entry.js";

const reference = new Date("2026-08-03T12:00:00.000Z");
const cases = [
  ["Registrar lanche de R$ 25", { description: "Lanche", direction: "expense", amount: 25, category: "Alimentação" }],
  ["Comprei um lanche por 18,50 ontem", { description: "Lanche", direction: "expense", amount: 18.5, category: "Alimentação" }],
  ["Paguei R$ 120 de internet", { description: "Internet", direction: "expense", amount: 120, category: "Moradia" }],
  ["Adicionar uma despesa de R$ 40 com café", { description: "Café", direction: "expense", amount: 40, category: "Alimentação" }],
  ["Recebi salário de R$ 2.500", { description: "Salário", direction: "income", amount: 2500, category: "Receita" }],
  ["Registrar salário 3000", { description: "Salário", direction: "income", amount: 3000, category: "Receita" }]
];

for (const [message, expected] of cases) {
  const actual = understandFinancialEntry(message, reference);
  for (const [field, value] of Object.entries(expected)) {
    assert.equal(actual?.[field], value, `${message}: campo ${field}`);
  }
}

assert.equal(understandFinancialEntry("Quanto gastei este mês?", reference), null);
console.log(`${cases.length + 1} interpretações financeiras validadas.`);
