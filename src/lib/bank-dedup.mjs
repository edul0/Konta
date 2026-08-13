export function normalizeBankDescription(value) {
  return String(value || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
    .replace(/\b(pix|ted|doc|transferencia|pagamento|recebido|enviado)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim().replace(/\s+/g, " ")
    .slice(0, 160);
}

function dateKey(value) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : String(value || "").slice(0, 10);
}

function signature(entry) {
  return [
    dateKey(entry.occurred_at || entry.date),
    entry.direction || (Number(entry.signed) > 0 ? "income" : "expense"),
    Math.round(Math.abs(Number(entry.amount ?? entry.signed ?? 0)) * 100),
    normalizeBankDescription(entry.description)
  ].join("|");
}

export function analyzeBankImport(payload = [], existingTransactions = [], accountId = null) {
  const existingCounts = new Map();
  for (const entry of existingTransactions) {
    if (accountId && entry.account_id !== accountId) continue;
    const key = signature(entry);
    existingCounts.set(key, (existingCounts.get(key) || 0) + 1);
  }

  const incomingCounts = new Map();
  let duplicateRows = 0;
  for (const entry of payload) {
    const key = signature(entry);
    const ordinal = (incomingCounts.get(key) || 0) + 1;
    incomingCounts.set(key, ordinal);
    if ((existingCounts.get(key) || 0) >= ordinal) duplicateRows += 1;
  }

  const otherAccounts = existingTransactions.filter((entry) => entry.account_id && entry.account_id !== accountId && entry.movement_type !== "transfer");
  const possibleTransferRows = payload.filter((incoming) => otherAccounts.some((existing) => {
    const opposite = existing.direction !== incoming.direction;
    const sameAmount = Math.round(Number(existing.amount) * 100) === Math.round(Number(incoming.amount) * 100);
    const days = Math.abs(new Date(existing.occurred_at).getTime() - new Date(incoming.occurred_at).getTime()) / 86400000;
    return opposite && sameAmount && days <= 2;
  })).length;

  return { totalRows: payload.length, newRows: payload.length - duplicateRows, duplicateRows, possibleTransferRows };
}
