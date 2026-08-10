export function calculateBalances(data) {
  const transactions = (data?.transactions || []).filter((entry) =>
    entry.status !== "cancelled" && entry.status !== "pending" && !entry.pending
  );
  const assetAccounts = (data?.accounts || []).filter((account) => account.account_type !== "credit");
  const accountBalance = (account) => {
    const baseline = account.balance_updated_at ? new Date(account.balance_updated_at).getTime() : null;
    const movement = transactions.filter((entry) =>
      entry.account_id === account.id
      && (!baseline || new Date(entry.created_at || entry.occurred_at).getTime() > baseline)
    ).reduce((entrySum, entry) =>
      entrySum + (entry.direction === "income" ? Number(entry.amount) : -Number(entry.amount)), 0);
    return Number(account.current_balance || 0) + movement;
  };
  const reserveAccounts = assetAccounts.filter((account) => ["savings", "investment"].includes(account.account_type));
  const availableAccounts = assetAccounts.filter((account) => !["savings", "investment"].includes(account.account_type));
  const reservedBalance = reserveAccounts.reduce((sum, account) => sum + accountBalance(account), 0);
  const availableAccountsBalance = availableAccounts.reduce((sum, account) => sum + accountBalance(account), 0);
  const accountsBalance = availableAccountsBalance + reservedBalance;
  const unassignedBalance = transactions.filter((entry) => !entry.account_id && entry.movement_type !== "transfer").reduce((sum, entry) =>
    sum + (entry.direction === "income" ? Number(entry.amount) : -Number(entry.amount)), 0);
  // When accounts exist, their reconciled balances are the source of truth for
  // net worth. Unassigned entries remain available to reports, but adding them
  // here would count movements already reflected by the bank a second time.
  const total = assetAccounts.length > 0 ? accountsBalance : unassignedBalance;
  const availableBalance = availableAccounts.length > 0
    ? availableAccountsBalance
    : (assetAccounts.length > 0 ? 0 : unassignedBalance);
  return { accountsBalance, availableAccountsBalance, reservedBalance, availableBalance, unassignedBalance, total };
}

export function simulatePurchase({ currentBalance = 0, purchaseAmount = 0, installments = 1, pendingCommitments = 0 }) {
  const safeAmount = Math.max(0, Number(purchaseAmount) || 0);
  const safeInstallments = Math.max(1, Math.trunc(Number(installments) || 1));
  const installmentAmount = safeAmount / safeInstallments;
  const immediateImpact = safeAmount > 0 ? installmentAmount : 0;
  return {
    installments: safeInstallments,
    installmentAmount,
    immediateImpact,
    balanceAfterPurchase: Number(currentBalance || 0) - immediateImpact,
    projectedBalance: Number(currentBalance || 0) - Number(pendingCommitments || 0) - immediateImpact,
    futureInstallmentsTotal: Math.max(0, safeAmount - immediateImpact)
  };
}
