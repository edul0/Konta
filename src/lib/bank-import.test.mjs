import test from "node:test";
import assert from "node:assert/strict";
import { decodeBankFile, inspectBankFile, parseBankFile, summarizeBankImport } from "./bank-import.mjs";

test("importa CSV de conta do Nubank", () => {
  const csv = "Data,Valor,Identificador,Descrição\n2026-08-01,-25.50,abc,Lanche\n2026-08-02,3200.00,def,Salário";
  const rows = parseBankFile(csv, "csv", "Nubank");
  assert.deepEqual(rows.map(({ signed, description }) => ({ signed, description })), [
    { signed: -25.5, description: "Lanche" },
    { signed: 3200, description: "Salário" }
  ]);
});

test("preserva o ano com quatro dígitos em datas brasileiras do Nubank", () => {
  const csv = "Data,Valor,Identificador,Descrição\n10/08/2026,-6.00,abc,PIX QR CODE ESTATICO";
  const rows = parseBankFile(csv, "csv", "Nubank");
  assert.equal(rows[0].date, "2026-08-10T12:00:00.000Z");
});

test("importa CSV de cartão do Nubank como despesa", () => {
  const rows = parseBankFile("date,title,amount\n2026-08-01,Lanche,25.50", "csv", "Nubank");
  assert.equal(rows[0].signed, -25.5);
});

test("importa CSV do Bradesco com crédito e débito separados", () => {
  const csv = "Bradesco;Extrato de conta\nData;Lançamento;Dcto.;Crédito (R$);Débito (R$);Saldo (R$)\n01/08/2026;PIX RECEBIDO;1;1.234,56;;2.000,00\n02/08/2026;SUPERMERCADO;2;;184,90;1.815,10";
  const rows = parseBankFile(csv, "csv", "Bradesco");
  assert.deepEqual(rows.map(({ signed }) => signed), [1234.56, -184.9]);
});

test("lê CSV do Bradesco em Windows-1252", () => {
  const bytes = Uint8Array.from([...Buffer.from("Data;Hist"), 0xf3, ...Buffer.from("rico;Credito (R$);Debito (R$)\n01/08/2026;PIX;10,00;")]);
  const rows = parseBankFile(decodeBankFile(bytes), "csv", "Bradesco");
  assert.equal(rows[0].signed, 10);
});

test("importa OFX com tags fechadas", () => {
  const ofx = "<BANKTRANLIST><STMTTRN><DTPOSTED>20260801120000<TRNAMT>-42.90<FITID>1<NAME>Compra</STMTTRN></BANKTRANLIST>";
  const rows = parseBankFile(ofx, "ofx", "Nubank");
  assert.equal(rows[0].signed, -42.9);
});

test("resume entradas, saídas e intervalo antes da importação", () => {
  const summary = summarizeBankImport([
    { signed: 2500, date: "2026-08-01T12:00:00.000Z" },
    { signed: -25, date: "2026-08-03T12:00:00.000Z" },
    { signed: -75, date: "2026-08-02T12:00:00.000Z" }
  ]);
  assert.deepEqual(summary, {
    total: 3, incomingCount: 1, outgoingCount: 2, incomingTotal: 2500, outgoingTotal: 100,
    firstDate: "2026-08-01T12:00:00.000Z", lastDate: "2026-08-03T12:00:00.000Z"
  });
});

test("identifica perfil Bradesco e avisa sobre saldo ignorado", () => {
  const text = "Bradesco;Extrato de conta\nData;Lançamento;Crédito;Débito;Saldo";
  const inspection = inspectBankFile(text, "csv", "Bradesco", [{ date: "2026-08-01" }], new Date("2026-08-10"));
  assert.equal(inspection.profile, "Conta Bradesco CSV");
  assert.equal(inspection.confidence, "alta");
  assert.match(inspection.warnings[0], /saldo/);
});

test("avisa quando o arquivo bancário possui data futura", () => {
  const inspection = inspectBankFile("date,title,amount", "csv", "Nubank", [{ date: "2027-08-01" }], new Date("2026-08-10"));
  assert.ok(inspection.warnings.some((warning) => /data futura/.test(warning)));
});
