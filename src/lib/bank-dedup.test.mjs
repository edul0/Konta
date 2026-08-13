import test from "node:test";
import assert from "node:assert/strict";
import { analyzeBankImport, normalizeBankDescription } from "./bank-dedup.mjs";

test("normaliza descrições bancárias equivalentes", () => {
  assert.equal(normalizeBankDescription("PIX enviado - João"), normalizeBankDescription("Transferência João"));
});

test("detecta sobreposição parcial sem remover lançamentos legítimos repetidos", () => {
  const existing = [{ account_id: "nubank", direction: "expense", amount: 25, description: "Lanche", occurred_at: "2026-08-10T12:00:00Z" }];
  const payload = [
    { direction: "expense", amount: 25, description: "Lanche", occurred_at: "2026-08-10T09:00:00Z" },
    { direction: "expense", amount: 25, description: "Lanche", occurred_at: "2026-08-10T10:00:00Z" }
  ];
  assert.deepEqual(analyzeBankImport(payload, existing, "nubank"), { totalRows: 2, newRows: 1, duplicateRows: 1, possibleTransferRows: 0 });
});

test("sinaliza possível transferência em outra conta sem tratá-la como duplicada", () => {
  const existing = [{ account_id: "bradesco", direction: "expense", amount: 80, description: "PIX", occurred_at: "2026-08-10T12:00:00Z" }];
  const payload = [{ direction: "income", amount: 80, description: "PIX recebido", occurred_at: "2026-08-10T15:00:00Z" }];
  assert.deepEqual(analyzeBankImport(payload, existing, "nubank"), { totalRows: 1, newRows: 1, duplicateRows: 0, possibleTransferRows: 1 });
});
