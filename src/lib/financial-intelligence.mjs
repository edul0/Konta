const DAY_MS = 86_400_000;

export function normalizedMerchant(description) {
  return String(description || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\b(pix|qr code|debito|credito|pagamento|compra|recebido|enviado)\b/g, " ")
    .replace(/\b(com|com br|br|ltda|eireli|sa)\b/g, " ")
    .replace(/\b\d{3,}\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim().replace(/\s+/g, " ")
    .slice(0, 80);
}

function activeTransaction(entry) {
  return entry && !entry.pending && !["pending", "cancelled"].includes(entry.status)
    && entry.movement_type !== "transfer";
}

export function detectRecurringCandidates(transactions, existingObligations = [], referenceDate = new Date()) {
  const groups = new Map();
  for (const entry of transactions.filter(activeTransaction)) {
    const merchant = normalizedMerchant(entry.description);
    if (merchant.length < 3) continue;
    const key = `${entry.direction}|${merchant}`;
    const list = groups.get(key) || [];
    list.push({ ...entry, date: new Date(entry.occurred_at), amountValue: Number(entry.amount || 0) });
    groups.set(key, list);
  }
  const existing = new Set(existingObligations.map((item) => normalizedMerchant(item.title)));
  const candidates = [];
  for (const [key, entries] of groups) {
    if (entries.length < 2) continue;
    entries.sort((a, b) => a.date - b.date);
    const intervals = entries.slice(1).map((entry, index) => Math.round((entry.date - entries[index].date) / DAY_MS));
    const monthlyIntervals = intervals.filter((days) => days >= 20 && days <= 40);
    if (!monthlyIntervals.length || monthlyIntervals.length < intervals.length * 0.6) continue;
    const average = entries.reduce((sum, entry) => sum + entry.amountValue, 0) / entries.length;
    if (average <= 0) continue;
    const maxDeviation = Math.max(...entries.map((entry) => Math.abs(entry.amountValue - average) / average));
    if (maxDeviation > 0.25) continue;
    const merchant = key.split("|").slice(1).join("|");
    if (existing.has(merchant)) continue;
    const last = entries.at(-1);
    const next = new Date(last.date);
    next.setMonth(next.getMonth() + 1);
    const overdueCycles = Math.max(0, Math.floor((referenceDate - next) / (30 * DAY_MS)));
    next.setMonth(next.getMonth() + overdueCycles);
    candidates.push({
      merchant,
      title: String(last.description || merchant).trim().slice(0, 160),
      direction: last.direction,
      category: last.category || (last.direction === "income" ? "Recebimento recorrente" : "Assinatura"),
      amount: Math.round(average * 100) / 100,
      occurrences: entries.length,
      confidence: Math.min(99, Math.round(65 + monthlyIntervals.length * 8 - maxDeviation * 40)),
      nextDueDate: next.toISOString().slice(0, 10),
      accountId: last.account_id || null
    });
  }
  return candidates.sort((a, b) => b.confidence - a.confidence || b.amount - a.amount);
}

function monthKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

export function buildFinancialForecast({ currentBalance = 0, transactions = [], obligations = [], installments = [], incomeProfile = null, months = 6, referenceDate = new Date() }) {
  const settled = transactions.filter(activeTransaction);
  const historicalMonths = new Map();
  for (const entry of settled) {
    const date = new Date(entry.occurred_at);
    if (!Number.isFinite(date.getTime()) || date > referenceDate) continue;
    const key = monthKey(date);
    const item = historicalMonths.get(key) || { income: 0, variableExpense: 0 };
    if (entry.direction === "income") item.income += Number(entry.amount || 0);
    else if (!/recurring_payment|installment_payment/.test(entry.metadata?.registered_via || "")) item.variableExpense += Number(entry.amount || 0);
    historicalMonths.set(key, item);
  }
  const recent = [...historicalMonths.entries()].sort(([a], [b]) => b.localeCompare(a)).slice(0, 3).map(([, value]) => value);
  const averageIncome = recent.length ? recent.reduce((sum, item) => sum + item.income, 0) / recent.length : 0;
  const averageVariableExpense = recent.length ? recent.reduce((sum, item) => sum + item.variableExpense, 0) / recent.length : 0;
  const expectedIncome = Number(incomeProfile?.net_salary || 0) || averageIncome;
  let runningBalance = Number(currentBalance || 0);
  const rows = [];
  for (let offset = 0; offset < Math.max(1, Math.min(12, months)); offset += 1) {
    const start = new Date(referenceDate.getFullYear(), referenceDate.getMonth() + offset, 1);
    const end = new Date(referenceDate.getFullYear(), referenceDate.getMonth() + offset + 1, 0, 23, 59, 59);
    const recurring = obligations.filter((item) => item.status === "active" && new Date(`${item.next_due_date}T12:00:00`) <= end)
      .reduce((sum, item) => sum + Number(item.amount || 0), 0);
    const installmentTotal = installments.filter((item) => !["paid", "cancelled"].includes(item.status))
      .filter((item) => { const due = new Date(`${item.due_date}T12:00:00`); return due >= start && due <= end; })
      .reduce((sum, item) => sum + Number(item.amount || 0), 0);
    const expenses = recurring + installmentTotal + averageVariableExpense;
    runningBalance += expectedIncome - expenses;
    rows.push({
      key: monthKey(start),
      label: start.toLocaleDateString("pt-BR", { month: "short", year: "2-digit" }).replace(" de ", "/"),
      income: Math.round(expectedIncome * 100) / 100,
      recurring: Math.round(recurring * 100) / 100,
      installments: Math.round(installmentTotal * 100) / 100,
      variableExpense: Math.round(averageVariableExpense * 100) / 100,
      expenses: Math.round(expenses * 100) / 100,
      balance: Math.round(runningBalance * 100) / 100
    });
  }
  return { rows, averageIncome, averageVariableExpense, expectedIncome, endingBalance: rows.at(-1)?.balance || currentBalance };
}

export function calculateFinancialHealth({ balance = 0, monthlyIncome = 0, monthlyExpenses = 0, recurringTotal = 0, overdueCount = 0, hasEmergencyReserve = false }) {
  const income = Number(monthlyIncome || 0);
  const expenses = Number(monthlyExpenses || 0);
  const commitmentRatio = income > 0 ? (Number(recurringTotal || 0) / income) * 100 : null;
  const savingsRate = income > 0 ? ((income - expenses) / income) * 100 : null;
  let score = 100;
  const findings = [];
  if (income <= 0) { score -= 20; findings.push({ level: "warning", text: "Cadastre sua renda líquida para melhorar o diagnóstico." }); }
  if (balance < 0) { score -= 30; findings.push({ level: "danger", text: "O saldo cadastrado está negativo." }); }
  if (overdueCount > 0) { score -= Math.min(25, overdueCount * 8); findings.push({ level: "danger", text: `${overdueCount} compromisso${overdueCount > 1 ? "s" : ""} em atraso.` }); }
  if (commitmentRatio !== null && commitmentRatio > 50) { score -= 20; findings.push({ level: "warning", text: `${Math.round(commitmentRatio)}% da renda está comprometida com gastos fixos.` }); }
  else if (commitmentRatio !== null && commitmentRatio > 35) { score -= 10; findings.push({ level: "warning", text: "Os gastos fixos já consomem mais de 35% da renda." }); }
  if (savingsRate !== null && savingsRate < 0) { score -= 20; findings.push({ level: "danger", text: "As despesas do mês superam a renda." }); }
  else if (savingsRate !== null && savingsRate < 10) { score -= 10; findings.push({ level: "warning", text: "A margem mensal para imprevistos está abaixo de 10%." }); }
  if (!hasEmergencyReserve) { score -= 8; findings.push({ level: "info", text: "Crie uma caixinha de reserva para emergências." }); }
  if (!findings.length) findings.push({ level: "good", text: "Seus indicadores cadastrados estão equilibrados neste momento." });
  return { score: Math.max(0, Math.min(100, Math.round(score))), commitmentRatio, savingsRate, findings };
}

export function explainReconciliation({ calculatedBalance = 0, informedBalance = 0, unassignedTransactions = [], pendingTransactions = [], recentImports = [] }) {
  const difference = Math.round((Number(informedBalance) - Number(calculatedBalance)) * 100) / 100;
  const causes = [];
  const unassignedNet = unassignedTransactions.reduce((sum, entry) => sum + (entry.direction === "income" ? Number(entry.amount) : -Number(entry.amount)), 0);
  if (unassignedTransactions.length) causes.push(`${unassignedTransactions.length} movimentação(ões) sem conta somam ${unassignedNet.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}.`);
  if (pendingTransactions.length) causes.push(`${pendingTransactions.length} movimentação(ões) pendentes ainda não entram no saldo calculado.`);
  if (!recentImports.length) causes.push("Nenhum extrato recente foi importado para esta conta.");
  if (!causes.length && Math.abs(difference) >= 0.01) causes.push("Pode haver movimentações ainda não registradas ou um saldo inicial incorreto.");
  if (Math.abs(difference) < 0.01) causes.push("Os saldos conferem; nenhuma diferença foi encontrada.");
  return { difference, causes };
}

export function suggestMonthlyBudgets(transactions = [], referenceDate = new Date(), bufferRate = 0.1) {
  const start = new Date(referenceDate.getFullYear(), referenceDate.getMonth() - 3, 1);
  const end = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), 1);
  const categories = new Map();
  for (const entry of transactions.filter(activeTransaction)) {
    const date = new Date(entry.occurred_at);
    if (entry.direction !== "expense" || !Number.isFinite(date.getTime()) || date < start || date >= end) continue;
    const category = String(entry.category || "Outros").trim() || "Outros";
    const key = category.toLocaleLowerCase("pt-BR");
    const current = categories.get(key) || { category, months: new Map(), occurrences: 0 };
    const month = monthKey(date);
    current.months.set(month, (current.months.get(month) || 0) + Number(entry.amount || 0));
    current.occurrences += 1;
    categories.set(key, current);
  }
  return [...categories.values()].map((item) => {
    const values = [...item.months.values()];
    const average = values.reduce((sum, value) => sum + value, 0) / values.length;
    const buffered = average * (1 + Math.max(0, Math.min(0.5, bufferRate)));
    return {
      category: item.category,
      average: Math.round(average * 100) / 100,
      limit: Math.max(10, Math.ceil(buffered / 10) * 10),
      months: values.length,
      occurrences: item.occurrences,
      confidence: values.length >= 3 ? "alta" : values.length === 2 ? "média" : "inicial"
    };
  }).filter((item) => item.average > 0)
    .sort((a, b) => b.average - a.average);
}
