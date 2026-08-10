function safeDay(year, month, day) {
  return new Date(year, month, Math.min(Math.max(1, Number(day) || 1), new Date(year, month + 1, 0).getDate()), 12);
}

function dateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function creditCardCycle(card, referenceDate = new Date()) {
  const closingDay = Number(card?.statement_closing_day || 1);
  const dueDay = Number(card?.statement_due_day || 10);
  let close = safeDay(referenceDate.getFullYear(), referenceDate.getMonth(), closingDay);
  const dueForClose = (closing) => safeDay(closing.getFullYear(), closing.getMonth() + (dueDay <= closingDay ? 1 : 0), dueDay);
  if (referenceDate > dueForClose(close)) close = safeDay(referenceDate.getFullYear(), referenceDate.getMonth() + 1, closingDay);
  const previousClose = safeDay(close.getFullYear(), close.getMonth() - 1, closingDay);
  const nextClose = safeDay(close.getFullYear(), close.getMonth() + 1, closingDay);
  return {
    current: { start: new Date(previousClose.getFullYear(), previousClose.getMonth(), previousClose.getDate() + 1, 0), close, due: dueForClose(close) },
    next: { start: new Date(close.getFullYear(), close.getMonth(), close.getDate() + 1, 0), close: nextClose, due: dueForClose(nextClose) }
  };
}

function active(entry) {
  return entry && !entry.pending && !["pending", "cancelled"].includes(entry.status);
}

function statementTotal(transactions, cardId, cycle) {
  const purchases = transactions.filter(active).filter((entry) => {
    const date = new Date(entry.occurred_at);
    return entry.account_id === cardId && entry.direction === "expense" && entry.movement_type !== "card_payment"
      && date >= cycle.start && date <= cycle.close;
  });
  const paid = transactions.filter(active).filter((entry) =>
    entry.account_id === cardId && entry.direction === "income" && entry.movement_type === "card_payment"
    && entry.metadata?.statement_close === dateKey(cycle.close)
  ).reduce((sum, entry) => sum + Number(entry.amount || 0), 0);
  const purchasesTotal = purchases.reduce((sum, entry) => sum + Number(entry.amount || 0), 0);
  return { purchases, purchasesTotal, paid, remaining: Math.max(0, purchasesTotal - paid) };
}

export function buildCreditCardSummary(card, transactions = [], referenceDate = new Date()) {
  const cycles = creditCardCycle(card, referenceDate);
  const current = { ...cycles.current, ...statementTotal(transactions, card.id, cycles.current) };
  const next = { ...cycles.next, ...statementTotal(transactions, card.id, cycles.next) };
  const usedLimit = transactions.filter(active).filter((entry) => entry.account_id === card.id)
    .reduce((sum, entry) => sum + (entry.direction === "expense" ? Number(entry.amount || 0) : -Number(entry.amount || 0)), 0);
  const limit = Number(card.credit_limit || 0);
  return { current, next, usedLimit: Math.max(0, usedLimit), availableLimit: Math.max(0, limit - usedLimit), limit };
}
