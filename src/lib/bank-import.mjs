import { parseBrazilianNumber } from "./financial-entry.js";

const DAY_MS = 86_400_000;

export function decodeBankFile(buffer) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder("windows-1252").decode(buffer);
  }
}

function parseCsvLine(line, delimiter) {
  const fields = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"' && line[index + 1] === '"') { value += '"'; index += 1; }
    else if (char === '"') quoted = !quoted;
    else if (char === delimiter && !quoted) { fields.push(value.trim()); value = ""; }
    else value += char;
  }
  fields.push(value.trim());
  return fields;
}

function normalizeHeader(value) {
  return String(value || "")
    .replace(/^\uFEFF/, "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function normalizeDate(value) {
  const raw = String(value || "").replace(/^['"]|['"]$/g, "").trim();
  const br = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})(?!\d)/);
  if (br) {
    const year = br[3].length === 2 ? 2000 + Number(br[3]) : Number(br[3]);
    return `${year}-${String(br[2]).padStart(2, "0")}-${String(br[1]).padStart(2, "0")}T12:00:00.000Z`;
  }
  const iso = raw.match(/^(\d{4})(\d{2})(\d{2})|^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[1] ? `${iso[1]}-${iso[2]}-${iso[3]}T12:00:00.000Z` : `${iso[4]}-${iso[5]}-${iso[6]}T12:00:00.000Z`;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function bankNumber(value) {
  const raw = String(value || "").trim();
  if (!raw || raw === "-") return 0;
  const negative = /^\(.*\)$/.test(raw) || /-$/.test(raw) || /^D\s/i.test(raw);
  const clean = raw.replace(/[()]/g, "").replace(/-$/, "").replace(/^[CD]\s*/i, "");
  const parsed = parseBrazilianNumber(clean);
  return negative ? -Math.abs(parsed) : parsed;
}

function findHeader(headers, names, exact = false) {
  return headers.findIndex((header) => names.some((name) => exact ? header === name : header === name || header.includes(name)));
}

function locateCsvHeader(lines) {
  let best = null;
  for (const [lineIndex, line] of lines.slice(0, 30).entries()) {
    for (const delimiter of [";", ",", "\t"]) {
      const headers = parseCsvLine(line, delimiter).map(normalizeHeader);
      if (headers.length < 2) continue;
      const score = headers.reduce((total, header) => total + (/^(data|date)$|descricao|historico|lancamento|title|memo|valor|amount|credito|debito/.test(header) ? 1 : 0), 0);
      if (!best || score > best.score || (score === best.score && headers.length > best.headers.length)) {
        best = { lineIndex, delimiter, headers, score };
      }
    }
  }
  return best?.score >= 2 ? best : null;
}

function parseCsv(text, institution) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim());
  const located = locateCsvHeader(lines);
  if (!located) return [];
  const { lineIndex, delimiter, headers } = located;
  const dateIndex = findHeader(headers, ["data", "date"], true);
  const descriptionIndex = findHeader(headers, ["descricao", "historico", "lancamento", "title", "titulo", "memo", "detalhes", "estabelecimento"]);
  const amountIndex = findHeader(headers, ["valor", "amount", "quantia"]);
  const creditIndex = findHeader(headers, ["credito", "credit"]);
  const debitIndex = findHeader(headers, ["debito", "debit"]);
  const typeIndex = findHeader(headers, ["tipo", "natureza", "d c", "dc"], true);
  if (dateIndex < 0 || descriptionIndex < 0 || (amountIndex < 0 && creditIndex < 0 && debitIndex < 0)) return [];

  const nubankCardFormat = normalizeHeader(institution).includes("nubank") && headers.includes("title") && headers.includes("amount");
  return lines.slice(lineIndex + 1).map((line, index) => {
    const fields = parseCsvLine(line, delimiter);
    const credit = creditIndex >= 0 ? Math.abs(bankNumber(fields[creditIndex])) : 0;
    const debit = debitIndex >= 0 ? Math.abs(bankNumber(fields[debitIndex])) : 0;
    let signed = credit || debit ? credit - debit : bankNumber(fields[amountIndex]);
    const movementType = normalizeHeader(fields[typeIndex]);
    if (signed > 0 && /^(d|debito|saida)$/.test(movementType)) signed *= -1;
    if (signed < 0 && /^(c|credito|entrada)$/.test(movementType)) signed *= -1;
    if (nubankCardFormat) signed *= -1;
    return {
      date: normalizeDate(fields[dateIndex]),
      description: String(fields[descriptionIndex] || "Movimentação bancária").trim().slice(0, 240),
      signed,
      ref: `csv-${lineIndex + index + 1}`
    };
  }).filter((row) => row.date && row.description && row.signed !== 0);
}

function parseOfx(text) {
  return [...text.matchAll(/<STMTTRN>([\s\S]*?)(?=<STMTTRN>|<\/STMTTRN>|<\/BANKTRANLIST>|$)/gi)].map((match, index) => {
    const tag = (name) => match[1].match(new RegExp(`<${name}>\\s*([^<\\r\\n]+)`, "i"))?.[1]?.trim();
    return {
      date: normalizeDate(tag("DTPOSTED")),
      description: tag("NAME") || tag("MEMO") || "Movimentação bancária",
      signed: bankNumber(tag("TRNAMT")),
      ref: tag("FITID") || `ofx-${index}`
    };
  }).filter((row) => row.date && row.signed !== 0);
}

export function parseBankFile(text, extension, institution = "") {
  return extension === "ofx" ? parseOfx(text) : parseCsv(text, institution);
}

export function summarizeBankImport(rows) {
  const summary = rows.reduce((result, row) => {
    const amount = Number(row.signed || 0);
    if (amount > 0) { result.incomingCount += 1; result.incomingTotal += amount; }
    if (amount < 0) { result.outgoingCount += 1; result.outgoingTotal += Math.abs(amount); }
    return result;
  }, { incomingCount: 0, outgoingCount: 0, incomingTotal: 0, outgoingTotal: 0 });
  const dates = rows.map((row) => row.date).filter(Boolean).sort();
  return { ...summary, total: rows.length, firstDate: dates[0] || null, lastDate: dates.at(-1) || null };
}

export function inspectBankFile(text, extension, institution, rows, referenceDate = new Date()) {
  const normalizedText = normalizeHeader(String(text || "").slice(0, 4000));
  const declared = normalizeHeader(institution);
  const detectedInstitution = /bradesco|banco bradesco/.test(normalizedText) ? "Bradesco"
    : /nubank|nu pagamentos/.test(normalizedText) || declared.includes("nubank") ? "Nubank"
    : institution.trim() || "Banco não identificado";
  const cardFormat = extension === "csv" && /(^| )title( |$)/.test(normalizedText) && /(^| )amount( |$)/.test(normalizedText);
  const warnings = [];
  const futureRows = rows.filter((row) => new Date(row.date) > new Date(referenceDate.getTime() + 2 * DAY_MS));
  if (futureRows.length) warnings.push(`${futureRows.length} movimentação(ões) têm data futura; confira o ano antes de importar.`);
  if (/saldo/.test(normalizedText)) warnings.push("A coluna de saldo do banco serve apenas para conferência e não vira movimentação.");
  if (declared && normalizeHeader(detectedInstitution) !== declared && detectedInstitution !== "Banco não identificado") warnings.push(`O arquivo parece ser do ${detectedInstitution}, mas você informou ${institution.trim()}.`);
  return {
    detectedInstitution,
    profile: extension === "ofx" ? "OFX bancário" : cardFormat ? "Cartão Nubank" : detectedInstitution === "Bradesco" ? "Conta Bradesco CSV" : detectedInstitution === "Nubank" ? "Conta Nubank CSV" : "CSV bancário genérico",
    confidence: extension === "ofx" || detectedInstitution !== "Banco não identificado" ? "alta" : "moderada",
    warnings
  };
}
