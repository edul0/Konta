const amountPattern = /(?:r\$\s*)?(?:\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?|\d+(?:\.\d{1,2})?)/i;

const normalizeText = (value) => String(value || "")
  .toLowerCase()
  .normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "");

export function parseBrazilianNumber(value) {
  const clean = String(value || "").replace(/[R$\s]/g, "");
  const normalized = clean.includes(",")
    ? clean.replace(/\./g, "").replace(",", ".")
    : /^\d{1,3}(?:\.\d{3})+$/.test(clean) ? clean.replace(/\./g, "") : clean;
  const number = Number(normalized);
  return Number.isFinite(number) ? number : 0;
}

export function cleanFinancialDescription(message) {
  const cleaned = String(message || "")
    .replace(/r\$\s*\d/i.test(message) ? /r\$\s*(?:\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/i : amountPattern, " ")
    .replace(/\b(hoje|ontem|anteontem)\b/gi, " ")
    .replace(/^\s*(?:por\s+favor[,\s]*)?(?:eu\s+)?(?:quero\s+)?(?:registre|registrar|registra|anote|anotar|adicione|adicionar|lance|lançar|comprei|gastei|paguei|custou|recebi|ganhei|caiu|depositaram)\b\s*/i, "")
    .replace(/^\s*(?:(?:um|uma|o|a)\s+)?(?:despesa|gasto|receita|recebimento|entrada|lançamento)\b\s*/i, "")
    .replace(/^\s*(?:um|uma|o|a)\s+/i, "")
    .replace(/^\s*(?:(?:de|do|da|em|no|na|com|por)\s+)+/i, "")
    .replace(/(?:\s+(?:de|do|da|em|no|na|com|por))+\s*$/i, "")
    .replace(/\s+/g, " ")
    .replace(/^[,;:.-]+|[,;:.-]+$/g, "")
    .trim();
  return cleaned ? cleaned.charAt(0).toLocaleUpperCase("pt-BR") + cleaned.slice(1) : "";
}

export function understandFinancialEntry(message, referenceDate = new Date()) {
  const normalized = normalizeText(message);
  // Questions and hypothetical purchases must never become record proposals.
  if (/\?|\b(quanto|qual|quais|como|e se|se eu|posso|sera|simular|simula)\b/.test(normalized)) return null;
  const hasIncomeWord = /\b(recebi|ganhei|caiu|depositaram|salario|renda|receita|recebimento|entrada)\b/.test(normalized);
  const hasExpenseWord = /\b(comprei|gastei|paguei|custou|despesa|gasto|lanche|delivery)\b/.test(normalized);
  const wantsRecord = /\b(registre|registrar|registra|anote|anotar|adicione|adicionar|lance|lancar)\b/.test(normalized);
  const isIncome = hasIncomeWord;
  const isExpense = !isIncome && (hasExpenseWord || wantsRecord);
  if (!isIncome && !isExpense) return null;

  const currencyMatch = normalized.match(/r\$\s*(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/);
  const amountMatch = currencyMatch || normalized.match(/(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?|\d+(?:\.\d{1,2})?)/);
  const amount = parseBrazilianNumber(amountMatch?.[1]);
  if (amount <= 0) return null;

  const categories = [
    ["Alimentação", /\b(lanche|comida|delivery|restaurante|almoco|jantar|cafe|mercado)\b/],
    ["Transporte", /\b(uber|99|onibus|metro|gasolina|combustivel|transporte)\b/],
    ["Moradia", /\b(aluguel|condominio|energia|luz|agua|internet)\b/],
    ["Saúde", /\b(remedio|farmacia|medico|consulta|saude)\b/],
    ["Lazer", /\b(cinema|show|jogo|passeio|lazer)\b/]
  ];
  const category = categories.find(([, pattern]) => pattern.test(normalized))?.[0] || (isIncome ? "Receita" : "Outros");
  const occurredAt = new Date(referenceDate);
  if (/\bontem\b/.test(normalized)) occurredAt.setDate(occurredAt.getDate() - 1);
  if (/\banteontem\b/.test(normalized)) occurredAt.setDate(occurredAt.getDate() - 2);
  const description = cleanFinancialDescription(message);

  return {
    direction: isIncome ? "income" : "expense",
    amount,
    category,
    description: (description || (isIncome ? "Receita informada no chat" : "Despesa informada no chat")).slice(0, 160),
    occurred_at: occurredAt.toISOString()
  };
}
