const DAY_MS = 86_400_000;

function dayDistance(value, referenceDate) {
  const date = new Date(`${String(value).slice(0, 10)}T12:00:00`);
  const today = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate(), 12);
  return Math.ceil((date - today) / DAY_MS);
}

function dueLabel(days) {
  if (days < 0) return `${Math.abs(days)} dia${Math.abs(days) === 1 ? "" : "s"} em atraso`;
  if (days === 0) return "Vence hoje";
  return `Vence em ${days} dia${days === 1 ? "" : "s"}`;
}

export function buildActionCenter(data = {}, referenceDate = new Date()) {
  const items = [];
  for (const installment of data.installments || []) {
    if (["paid", "cancelled"].includes(installment.status)) continue;
    const days = dayDistance(installment.due_date, referenceDate);
    if (days > 14) continue;
    items.push({ id: `installment:${installment.id}`, kind: "installment", priority: days < 0 ? 0 : days <= 3 ? 1 : 2, title: `Parcela ${installment.installment_number}`, description: dueLabel(days), amount: Number(installment.amount || 0), target: "Planejamento", source: installment });
  }
  for (const obligation of data.obligations || []) {
    if (obligation.status !== "active") continue;
    const days = dayDistance(obligation.next_due_date, referenceDate);
    if (days > 14) continue;
    items.push({ id: `obligation:${obligation.id}`, kind: "obligation", priority: days < 0 ? 0 : days <= 3 ? 1 : 2, title: obligation.title || "Cobrança recorrente", description: dueLabel(days), amount: Number(obligation.amount || 0), target: "Planejamento", source: obligation });
  }
  for (const transaction of data.transactions || []) {
    if (!(transaction.pending || transaction.status === "pending")) continue;
    items.push({ id: `transaction:${transaction.id}`, kind: "transaction", priority: 1, title: transaction.description || "Lançamento pendente", description: "Confirme, edite ou cancele este lançamento", amount: Number(transaction.amount || 0), target: "Transações", source: transaction });
  }
  for (const account of data.accounts || []) {
    if (account.account_type === "credit") continue;
    const last = (data.reconciliations || []).find((item) => item.account_id === account.id);
    const daysSince = last ? Math.floor((referenceDate - new Date(last.reconciled_at)) / DAY_MS) : Infinity;
    if (last && daysSince <= 30) continue;
    items.push({ id: `account:${account.id}`, kind: "account", priority: last ? 3 : 2, title: `Conferir ${account.account_label}`, description: last ? `Última conferência há ${daysSince} dias` : "Saldo nunca conferido", amount: null, target: "Contas", source: account });
  }
  for (const bankImport of data.imports || []) {
    const warnings = Array.isArray(bankImport.warnings) ? bankImport.warnings : [];
    if (!warnings.length) continue;
    items.push({ id: `import:${bankImport.id}`, kind: "import", priority: 3, title: `Revisar importação ${bankImport.institution_name || "bancária"}`, description: warnings[0], amount: null, target: "Transações", source: bankImport });
  }
  return items.sort((a, b) => a.priority - b.priority || a.title.localeCompare(b.title, "pt-BR"));
}

export function summarizeActionCenter(items = []) {
  return {
    overdue: items.filter((item) => item.priority === 0).length,
    urgent: items.filter((item) => item.priority === 1).length,
    review: items.filter((item) => item.priority >= 2).length,
    totalAmount: items.filter((item) => ["installment", "obligation"].includes(item.kind)).reduce((sum, item) => sum + Number(item.amount || 0), 0)
  };
}
