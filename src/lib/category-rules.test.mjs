import test from "node:test";
import assert from "node:assert/strict";
import { categoryForDescription, matchCategoryRule } from "./category-rules.mjs";

test("matches category rules ignoring case and accents", () => {
  const rule = matchCategoryRule("Pagamento no CAFÉ Central", [
    { id: "1", pattern: "cafe", category: "Alimentação", active: true, priority: 100 }
  ]);
  assert.equal(rule?.category, "Alimentação");
});

test("uses priority before specificity", () => {
  const category = categoryForDescription("IFOOD MERCADO", "Importado", [
    { id: "1", pattern: "ifood mercado", category: "Mercado", active: true, priority: 100 },
    { id: "2", pattern: "ifood", category: "Delivery", active: true, priority: 200 }
  ]);
  assert.equal(category, "Delivery");
});

test("uses longest pattern and ignores inactive rules", () => {
  const category = categoryForDescription("PIX UBER TRIP", "Transporte", [
    { id: "1", pattern: "uber", category: "Transporte por app", active: true, priority: 100 },
    { id: "2", pattern: "pix uber", category: "Corridas", active: true, priority: 100 },
    { id: "3", pattern: "pix uber trip", category: "Ignorar", active: false, priority: 999 }
  ]);
  assert.equal(category, "Corridas");
});
