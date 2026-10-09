import { normalizeText, roundMoney } from "../../supabase/functions/financial-ai/financial-engine.mjs";
import { calculateBalances } from "./financial-simulation.js";

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const dateKey = (value) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(value));
const shiftDay = (day, count) => { const date = new Date(`${day}T12:00:00-03:00`); date.setUTCDate(date.getUTCDate() + count); return dateKey(date); };

export function answerLocalQuestion(question, data, referenceDate = new Date()) {
  const text = normalizeText(question);
  const today = dateKey(referenceDate);
  const basis = "Cálculo no seu aparelho, sem envio ao Gemini. Considera os registros carregados; dados não cadastrados ficam fora.";
  if (/^(?:qual (?:e )?o |quanto (?:tenho de )?|meu )?saldo(?: disponivel| cadastrado)?\??$/.test(text) || /quanto tenho na caixinha/.test(text)) {
    const balance = calculateBalances(data);
    return { answer: text.includes("caixinha") ? `Sua Caixinha cadastrada tem ${money.format(balance.reservedBalance)} e fica separada do dinheiro para gastos.` : `Seu saldo disponível cadastrado é ${money.format(balance.availableBalance)}. A Caixinha de ${money.format(balance.reservedBalance)} fica separada. Esse saldo depende de você manter seus registros atualizados.`, basis };
  }
  const wantsIncome = /quanto (?:recebi|entrou)|minhas receitas/.test(text);
  const wantsSpending = /quanto.*(?:gastei|gasto|gastou)|(?:resumo|maiores gastos|onde mais gastei)/.test(text);
  if (!wantsIncome && !wantsSpending) return null;
  // Unsupported dates go to contextual analysis instead of silently using this month.
  if (/\b(ano|amanha|futuro|retrasado|desde|entre|comparar|compare|janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|passad[oa]s)\b|\b\d{4}\b|\d{1,2}\/\d{1,2}|semana passada|mais que|menos que/.test(text)) return null;
  const daysMatch = text.match(/ultimos\s+(\d{1,3})\s+dias/);
  if (/\bdias\b/.test(text) && !daysMatch) return null;
  let start = `${today.slice(0, 7)}-01`, end = today, label = "neste mês até hoje";
  if (daysMatch) {
    const days = Number(daysMatch[1]);
    if (days < 1 || days > 90) return null;
    start = shiftDay(today, -(days - 1)); label = `nos últimos ${days} dias, incluindo hoje`;
  } else if (/mes (?:passado|anterior)/.test(text)) {
    end = shiftDay(start, -1); start = `${end.slice(0, 7)}-01`; label = "no mês passado";
  } else if (/anteontem/.test(text)) { start = end = shiftDay(today, -2); label = "anteontem"; }
  else if (/ontem/.test(text)) { start = end = shiftDay(today, -1); label = "ontem"; }
  else if (/hoje/.test(text) && !/ate hoje/.test(text)) { start = end = today; label = "hoje"; }
  else if (/semana/.test(text)) {
    const weekday = new Date(`${today}T12:00:00-03:00`).getUTCDay();
    start = shiftDay(today, -((weekday + 6) % 7)); label = "nesta semana, desde segunda-feira";
  }
  const transactions = data.transactions || [];
  const direction = wantsIncome ? "income" : "expense";
  let entries = transactions.filter((entry) => {
    const day = String(entry.occurred_at).length === 10 ? entry.occurred_at : dateKey(entry.occurred_at);
    return day >= start && day <= end && entry.direction === direction && Number(entry.amount) > 0
      && entry.status !== "cancelled" && !["transfer", "card_payment"].includes(entry.movement_type);
  });
  const merchantGroups = {
    delivery: /\b(delivery|ifood|lanche)\b/,
    mercado: /\b(mercado|supermercado)\b/,
    uber: /\buber\b/,
    netflix: /\bnetflix\b/
  };
  const merchant = Object.keys(merchantGroups).find((name) => new RegExp(`\\b${name}\\b`).test(text));
  const categories = [...new Set(transactions.map((entry) => entry.category).filter(Boolean))];
  const category = categories.find((name) => text.includes(normalizeText(name)));
  if (merchant) entries = entries.filter((entry) => merchantGroups[merchant].test(normalizeText(entry.description)));
  else if (category) entries = entries.filter((entry) => entry.category === category);
  // Don't answer an unknown merchant/category as if the user asked for all spending.
  else if (/\b(?:com|no|na|em)\s+(?!este|esse|neste|nesse|mes|hoje|ontem|anteontem|esta|essa|semana)/.test(text)) return null;
  const settled = entries.filter((entry) => !entry.pending && entry.status !== "pending");
  const pending = entries.filter((entry) => entry.pending || entry.status === "pending");
  const sum = (items) => roundMoney(items.reduce((total, entry) => total + Number(entry.amount), 0));
  let answer = `Você ${wantsIncome ? "recebeu" : "gastou"} ${money.format(sum(settled))} ${label}${merchant || category ? ` em ${merchant || category}` : ""}, em ${settled.length} registro${settled.length === 1 ? "" : "s"}.`;
  if (!entries.length) answer = `Não encontrei ${wantsIncome ? "receitas" : "gastos"} cadastrados ${label}${merchant || category ? ` em ${merchant || category}` : ""}. Isso não significa que não houve movimentações fora do aplicativo.`;
  if (pending.length) answer += ` Há ainda ${money.format(sum(pending))} pendentes, fora do total pago/recebido.`;
  if (merchant) answer += " Busquei pelas descrições dos registros; descrições genéricas podem não identificar esse gasto.";
  if (!wantsIncome && /resumo|maiores|onde mais/.test(text)) {
    const groups = new Map();
    for (const entry of settled) groups.set(entry.category || "Outros", (groups.get(entry.category || "Outros") || 0) + Number(entry.amount));
    const top = [...groups].sort((a, b) => b[1] - a[1]).slice(0, 3);
    if (top.length) answer += `\n\nMaiores categorias:\n${top.map(([name, amount]) => `• ${name}: ${money.format(amount)}`).join("\n")}`;
  }
  return { answer, basis: `${basis} Período: ${start} a ${end}. Transferências e pagamentos de fatura não contam como novo gasto.` };
}
