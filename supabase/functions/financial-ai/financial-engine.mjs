const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export const roundMoney = (value) => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;

export function normalizeText(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

export function isSettledConsumption(entry) {
  return entry && !entry.pending && !["pending", "cancelled"].includes(entry.status)
    && !["transfer", "card_payment"].includes(entry.movement_type);
}

export function buildMonthlySummary(transactions = []) {
  const monthly = {};
  for (const entry of transactions) {
    const month = String(entry.occurred_at || "").slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    monthly[month] ||= { income: 0, expense: 0, pendingIncome: 0, pendingExpense: 0, balance: 0, categories: {} };
    const amount = Number(entry.amount || 0);
    if (!(amount > 0) || entry.status === "cancelled" || ["transfer", "card_payment"].includes(entry.movement_type)) continue;
    const pending = Boolean(entry.pending) || entry.status === "pending";
    if (pending) {
      if (entry.direction === "income") monthly[month].pendingIncome += amount;
      else monthly[month].pendingExpense += amount;
      continue;
    }
    if (entry.direction === "income") monthly[month].income += amount;
    else {
      monthly[month].expense += amount;
      const category = String(entry.category || "Outros").slice(0, 60);
      monthly[month].categories[category] = (monthly[month].categories[category] || 0) + amount;
    }
  }
  for (const value of Object.values(monthly)) {
    for (const key of ["income", "expense", "pendingIncome", "pendingExpense"]) value[key] = roundMoney(value[key]);
    value.balance = roundMoney(value.income - value.expense);
    for (const category of Object.keys(value.categories)) value.categories[category] = roundMoney(value.categories[category]);
  }
  return monthly;
}

function mentionedAmount(question) {
  const match = normalizeText(question).match(/(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/);
  if (!match) return null;
  const value = match[1];
  return Number(value.includes(",") || /^\d{1,3}(?:\.\d{3})+$/.test(value) ? value.replace(/\./g, "").replace(",", ".") : value);
}

function categorySearch(question) {
  const text = normalizeText(question);
  const aliases = {
    delivery: ["delivery", "lanche", "ifood", "comida"],
    mercado: ["mercado", "supermercado"],
    transporte: ["transporte", "uber", "onibus", "gasolina", "combustivel"],
    assinatura: ["assinatura", "streaming", "netflix", "spotify"],
    eletronicos: ["eletronico", "eletronicos", "celular", "computador"]
  };
  return Object.entries(aliases).find(([, words]) => words.some((word) => text.includes(word)))?.[0] || null;
}

export function answerDeterministic(question, context) {
  const text = normalizeText(question);
  // This engine only has the current month; defer other periods and installments.
  if (/\b(ontem|anteontem|semana|passad[oa]|anterior|ano|janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b|\d{4}-\d{2}|\d+\s*(?:x|vezes|parcelas)\b/.test(text)) return null;
  const current = context.current || { income: 0, expense: 0, pendingExpense: 0, categories: {} };
  const basis = ["lançamentos liquidados", "saldos cadastrados", "compromissos dos próximos 30 dias"];

  if (/quanto.*(?:caixinha|reserva)|saldo.*(?:caixinha|reserva)/.test(text)) {
    return { intent: "reserved_balance", answer: `Sua Caixinha tem ${money.format(context.reservedBalance)}. Esse valor está separado e não entra no saldo disponível para gastos.`, basis };
  }
  if (/quanto.*(?:saldo|disponivel)|qual.*saldo|quanto.*(?:tenho|sobrou)/.test(text) && !text.includes("gaste")) {
    return { intent: "available_balance", answer: `Seu saldo disponível cadastrado é ${money.format(context.availableBalance)}. A Caixinha de ${money.format(context.reservedBalance)} fica separada. Os saldos podem estar desatualizados se ainda houver movimentações não importadas.`, basis };
  }
  const simulation = /e se eu|se eu gastar|posso gastar|comprar/.test(text) ? mentionedAmount(question) : null;
  if (simulation !== null && simulation > 0) {
    const afterPurchase = roundMoney(context.availableBalance - simulation);
    const afterCommitments = roundMoney(afterPurchase - context.upcoming30Total);
    const signal = afterCommitments < 0 ? "Isso deixaria uma projeção negativa." : "A projeção continuaria positiva.";
    return { intent: "spending_simulation", answer: `Se você gastar ${money.format(simulation)}, o saldo disponível cairá de ${money.format(context.availableBalance)} para ${money.format(afterPurchase)}. Considerando ainda ${money.format(context.upcoming30Total)} em parcelas e compromissos dos próximos 30 dias, restariam ${money.format(afterCommitments)}. ${signal} Não usei a Caixinha nesse cálculo.`, basis };
  }
  const category = categorySearch(question);
  if (/(?:quanto|o que).*(?:gastei|gasto)|gastei.*quanto/.test(text)) {
    if (category) {
      // A category total cannot identify merchants (e.g. groceries vs delivery).
      // Defer to contextual analysis rather than mislabel all food spending.
      if (["delivery", "mercado", "assinatura", "eletronicos"].includes(category)) return null;
      const amount = Object.entries(current.categories || {}).reduce((sum, [name, value]) => {
        const normalized = normalizeText(name);
        return sum + (normalized.includes(category) || (category === "delivery" && /aliment|lanche|delivery|restaurante/.test(normalized)) ? Number(value) : 0);
      }, 0);
      return { intent: "category_spending", answer: `Neste mês, você gastou ${money.format(amount)} com ${category}. Considerei somente lançamentos pagos/recebidos; pendências, transferências e pagamento de fatura ficaram fora.`, basis };
    }
    return { intent: "monthly_spending", answer: `Neste mês, você gastou ${money.format(current.expense)}. Há ainda ${money.format(current.pendingExpense)} em saídas pendentes. Transferências, lançamentos cancelados e pagamento de fatura não foram contados como novo gasto.`, basis };
  }
  return null;
}
