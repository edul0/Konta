import { lazy, Suspense, useEffect, useState } from "react";
import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import { requestPasswordRecovery, supabase } from "../src/lib/supabase";
import { decodeBankFile, inspectBankFile, parseBankFile, summarizeBankImport } from "../src/lib/bank-import.mjs";
import { categoryForDescription } from "../src/lib/category-rules.mjs";
import { parseBrazilianNumber, understandFinancialEntry } from "../src/lib/financial-entry";
import { calculateBalances, simulatePurchase } from "../src/lib/financial-simulation";
import { buildCreditCardSummary } from "../src/lib/credit-card.mjs";
import { analyzeBankImport } from "../src/lib/bank-dedup.mjs";
import { buildActionCenter, summarizeActionCenter } from "../src/lib/action-center.mjs";
import { planFinancialNotifications } from "../src/lib/notification-planner.mjs";
import { buildFinancialForecast, calculateFinancialHealth, detectRecurringCandidates, explainReconciliation, normalizedMerchant, suggestMonthlyBudgets } from "../src/lib/financial-intelligence.mjs";
import {
  ArrowDownLeft, ArrowUpRight, Bell, Bot, CalendarRange, ChevronDown, ChevronRight,
  CheckCircle2, CircleDollarSign, CreditCard, Eye, EyeOff, Home, Landmark, LayoutGrid,
  Fingerprint, History, LockKeyhole, Mail, MessageCircle, MoreHorizontal, PiggyBank,
  Download, FileUp, Moon, Pencil, Plus, Search, Send, Settings, ShieldCheck, Sparkles, Sun, Target, TrendingUp,
  Trash2, Wallet, X
} from "lucide-react";

const FinancialCharts = lazy(() => import("../src/components/FinancialCharts.jsx"));

const AUTH_CALLBACK_URL = "nexofinancas://auth/callback";
const WEB_APP_URL = "https://konta-sable.vercel.app";
const VISTALL_URL = "https://vistall.com.br";
const WEB_AUTH_CALLBACK_URL = `${WEB_APP_URL}/auth/callback`;
const LEGAL_VERSION = "4 de agosto de 2026";
const AI_POLICY_VERSION = "2026-08-03-v2";
const AI_CONSENT_NOTICE = "Autorizo a Konta a enviar ao Google Gemini minha pergunta, até 10 mensagens recentes e somente o contexto financeiro necessário: resumos, categorias, valores e, quando indispensáveis, descrições recentes. No plano gratuito, o Google pode usar o conteúdo para melhorar seus produtos. Posso revogar esta autorização quando quiser.";
const getNativeAuthCallbackUrl = (recovery = false) =>
  recovery ? `${AUTH_CALLBACK_URL}?type=recovery` : AUTH_CALLBACK_URL;

function money(value) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
}

const auditEntityLabels = {
  transactions: "Movimentação", financial_accounts: "Conta", financial_goals: "Meta",
  recurring_obligations: "Compromisso recorrente", monthly_budgets: "Orçamento",
  installment_plans: "Parcelamento", installments: "Parcela", bank_imports: "Importação bancária",
  income_profiles: "Renda e benefícios"
};
const auditActionLabels = { created: "criado", updated: "alterado", deleted: "excluído" };

async function sha256(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return `sha256:${Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

function importedTransactionCategory(description, signed) {
  const text = String(description || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (/open[\s-]?finance|pix|ted|doc|transfer/.test(text)) return signed > 0 ? "Transferência recebida" : "Transferência enviada";
  if (/salario|pagamento.*salario|folha/.test(text)) return "Salário";
  if (/ifood|restaurante|lanch|mercado|supermercado|padaria/.test(text)) return "Alimentação";
  if (/uber|99app|posto|combust|transporte/.test(text)) return "Transporte";
  if (/netflix|spotify|amazon prime|assinatura/.test(text)) return "Assinatura";
  if (/energia|luz|agua|telefone|internet|boleto/.test(text)) return "Boletos";
  return "Importado";
}

function prepareImportedTransactions(rows, accountId, fileType, institution, accountLabel, categoryRules = []) {
  const occurrences = new Map();
  return rows.map((row) => {
    const direction = row.signed > 0 ? "income" : "expense";
    const amountInCents = Math.round(Math.abs(row.signed) * 100);
    const normalizedDescription = String(row.description || "")
      .trim().toLocaleLowerCase("pt-BR").replace(/\s+/g, " ").replaceAll("|", " ").slice(0, 240);
    const dedupeSignature = `${row.date.slice(0, 10)}|${direction}|${amountInCents}|${normalizedDescription}`;
    const hasStableOfxId = fileType === "ofx" && row.ref && !/^ofx-\d+$/.test(row.ref);
    const identityBase = hasStableOfxId
      ? `ofx|${String(row.ref).trim().replaceAll("|", " ").slice(0, 180)}`
      : dedupeSignature;
    const duplicateOrdinal = (occurrences.get(identityBase) || 0) + 1;
    occurrences.set(identityBase, duplicateOrdinal);
    return {
      direction,
      amount: Math.abs(row.signed),
      description: row.description.slice(0, 240),
      category: categoryForDescription(row.description, importedTransactionCategory(row.description, row.signed), categoryRules),
      occurred_at: row.date,
      external_ref: `bank:v2:${accountId}|${identityBase}|${duplicateOrdinal}`,
      duplicate_ordinal: duplicateOrdinal,
      metadata: {
        registered_via: "bank_import", institution, account_label: accountLabel,
        file_type: fileType, import_key_version: 2,
        ...(hasStableOfxId ? { bank_transaction_id: String(row.ref).slice(0, 180) } : {})
      }
    };
  });
}

function monthlyDate(firstDate, offset) {
  const [year, month, day] = firstDate.split("-").map(Number);
  const lastDay = new Date(year, month + offset, 0).getDate();
  return new Date(year, month - 1 + offset, Math.min(day, lastDay)).toISOString().slice(0, 10);
}

function buildFinancialAlerts(data) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const alerts = [];
  const addDueAlert = (kind, item, dueValue, title) => {
    const due = new Date(`${dueValue}T00:00:00`);
    const days = Math.ceil((due - today) / 86400000);
    if (!dueValue || Number.isNaN(due.getTime()) || days > 7) return;
    const overdue = days < 0;
    alerts.push({
      key: `${kind}:${item.id}:${dueValue}`,
      type: overdue ? "danger" : days === 0 ? "warning" : "info",
      title: overdue ? `${title} em atraso` : days === 0 ? `${title} vence hoje` : `${title} vence em ${days} dias`,
      body: `${item.title || "Compromisso"} · ${money(Number(item.amount || 0))}`,
      reminderTitle: `${title}: ${item.title || "Compromisso"}`,
      date: dueValue,
      target: "Planejamento"
    });
  };
  (data.obligations || []).forEach((item) => addDueAlert("obligation", item, item.next_due_date, "Cobrança"));
  (data.installments || []).filter((item) => !["paid", "cancelled"].includes(item.status))
    .forEach((item) => addDueAlert("installment", { ...item, title: `Parcela ${item.installment_number}` }, item.due_date, "Parcela"));
  const monthExpenses = (data.transactions || []).filter((entry) => {
    const date = new Date(entry.occurred_at);
    return entry.direction === "expense" && entry.movement_type !== "transfer"
      && entry.status !== "cancelled" && entry.status !== "pending" && !entry.pending
      && date.getMonth() === now.getMonth() && date.getFullYear() === now.getFullYear();
  });
  for (const budget of data.budgets || []) {
    const spent = monthExpenses.filter((entry) =>
      (entry.category || "Outros").toLocaleLowerCase("pt-BR") === budget.category.toLocaleLowerCase("pt-BR")
    ).reduce((sum, entry) => sum + Number(entry.amount), 0);
    const percentage = Number(budget.limit_amount) > 0 ? Math.round(spent / Number(budget.limit_amount) * 100) : 0;
    if (percentage >= 80) alerts.push({
      key: `budget:${budget.id}:${now.getFullYear()}-${now.getMonth() + 1}`,
      type: percentage >= 100 ? "danger" : "warning",
      title: percentage >= 100 ? `Limite de ${budget.category} ultrapassado` : `Atenção ao orçamento de ${budget.category}`,
      body: `${percentage}% usado · ${money(spent)} de ${money(Number(budget.limit_amount))}`,
      target: "Orçamento"
    });
  }
  const nextThirtyDays = new Date(today);
  nextThirtyDays.setDate(nextThirtyDays.getDate() + 30);
  const upcomingObligations = (data.obligations || []).filter((item) => {
    const due = new Date(`${item.next_due_date}T00:00:00`);
    return item.status === "active" && due >= today && due <= nextThirtyDays;
  }).reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const upcomingInstallments = (data.installments || []).filter((item) => {
    const due = new Date(`${item.due_date}T00:00:00`);
    return !["paid", "cancelled"].includes(item.status) && due >= today && due <= nextThirtyDays;
  }).reduce((sum, item) => sum + Number(item.amount || 0), 0);
  if ((data.accounts || []).length) {
    const registeredBalance = calculateBalances(data).availableBalance;
    const projectedBalance = registeredBalance - upcomingObligations - upcomingInstallments;
    if (projectedBalance < 0) alerts.push({
      key: `negative-projection:${today.toISOString().slice(0, 10)}`,
      type: "danger",
      title: "Risco de saldo negativo nos próximos 30 dias",
      body: `Projeção de ${money(projectedBalance)} após ${money(upcomingObligations + upcomingInstallments)} em compromissos`,
      target: "Planejamento"
    });
  }
  const seenTransactions = new Map();
  for (const entry of data.transactions || []) {
    if (entry.status === "cancelled" || entry.movement_type === "transfer") continue;
    const description = String(entry.description || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
    const key = `${String(entry.occurred_at).slice(0, 10)}|${entry.direction}|${Number(entry.amount).toFixed(2)}|${description}`;
    const previous = seenTransactions.get(key);
    if (previous) {
      alerts.push({ key: `possible-duplicate:${previous.id}:${entry.id}`, type: "warning", title: "Possível lançamento duplicado", body: `${entry.description} · ${money(Number(entry.amount))}`, target: "Transações" });
      break;
    }
    seenTransactions.set(key, entry);
  }
  const priority = { danger: 0, warning: 1, info: 2 };
  return alerts.sort((a, b) => priority[a.type] - priority[b.type] || String(a.date || "").localeCompare(String(b.date || ""))).slice(0, 30);
}

export default function Dashboard() {
  const [authenticated, setAuthenticated] = useState(false);
  const [onboarded, setOnboarded] = useState(false);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [profile, setProfile] = useState(null);
  const [profileName, setProfileName] = useState("");
  const [profileSaving, setProfileSaving] = useState(false);
  const [authMode, setAuthMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [authMessage, setAuthMessage] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [publicView, setPublicView] = useState(() => {
    if (Capacitor.isNativePlatform()) return "auth";
    if (window.location.pathname === "/privacidade") return "privacy";
    if (window.location.pathname === "/termos") return "terms";
    return "landing";
  });
  const [hidden, setHidden] = useState(false);
  const [period, setPeriod] = useState("Este mês");
  const [active, setActive] = useState("Início");
  const [chat, setChat] = useState(false);
  const [input, setInput] = useState("");
  const [pendingEntry, setPendingEntry] = useState(null);
  const [messages, setMessages] = useState([
    { from: "ai", text: "Olá! Eu sou a Konta. Posso registrar receitas e despesas, explicar seus números e ajudar você a decidir com mais clareza usando somente os dados reais da sua conta." }
  ]);
  const [aiThinking, setAiThinking] = useState(false);
  const [aiConsent, setAiConsent] = useState(false);
  const [aiConsentLoaded, setAiConsentLoaded] = useState(false);
  const [aiConsentSaving, setAiConsentSaving] = useState(false);
  const [mfaChallengeRequired, setMfaChallengeRequired] = useState(false);
  const [mfaFactorId, setMfaFactorId] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [mfaError, setMfaError] = useState("");
  const [mfaLoading, setMfaLoading] = useState(false);
  const [mfaEnrollment, setMfaEnrollment] = useState(null);
  const [mfaEnabled, setMfaEnabled] = useState(false);
  const [liveData, setLiveData] = useState({ accounts: [], transactions: [], goals: [], obligations: [], imports: [], plans: [], installments: [], budgets: [], reconciliations: [], rules: [], savingsContributions: [] });
  const [dataLoading, setDataLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const [incomeProfile, setIncomeProfile] = useState(null);
  const [incomeSaving, setIncomeSaving] = useState(false);
  const [dataVersion, setDataVersion] = useState(0);
  const [importing, setImporting] = useState(false);
  const [organizingImports, setOrganizingImports] = useState(false);
  const [importForm, setImportForm] = useState({ institution: "", account: "", file: null });
  const [importPreview, setImportPreview] = useState(null);
  const [installmentSaving, setInstallmentSaving] = useState(false);
  const [installmentPaymentSaving, setInstallmentPaymentSaving] = useState(null);
  const [manualEntrySaving, setManualEntrySaving] = useState(false);
  const [manualEntry, setManualEntry] = useState({ direction: "income", amount: "", description: "", category: "", account_id: "", date: new Date().toISOString().slice(0, 10), status: "settled" });
  const [editingEntry, setEditingEntry] = useState(null);
  const [editEntrySaving, setEditEntrySaving] = useState(false);
  const [goalModal, setGoalModal] = useState(false);
  const [goalSaving, setGoalSaving] = useState(false);
  const [goalForm, setGoalForm] = useState({ title: "", target: "", current: "", date: "" });
  const [recurringSaving, setRecurringSaving] = useState(false);
  const [recurringForm, setRecurringForm] = useState({ title: "", category: "Assinatura", amount: "", dueDay: "" });
  const [simulation, setSimulation] = useState({ amount: "", installments: 1 });
  const [budgetSaving, setBudgetSaving] = useState(false);
  const [budgetForm, setBudgetForm] = useState({ category: "Alimentação", limit: "" });
  const [budgetSuggestions, setBudgetSuggestions] = useState([]);
  const [budgetPlanning, setBudgetPlanning] = useState(false);
  const [transactionSearch, setTransactionSearch] = useState("");
  const [transactionDirection, setTransactionDirection] = useState("all");
  const [transactionTool, setTransactionTool] = useState(null);
  const [categoryRuleForm, setCategoryRuleForm] = useState({ pattern: "", category: "Alimentação", applyPast: true });
  const [categoryRuleSaving, setCategoryRuleSaving] = useState(false);
  const [applyingCategoryRules, setApplyingCategoryRules] = useState(false);
  const [transferSaving, setTransferSaving] = useState(false);
  const [transferForm, setTransferForm] = useState({ from: "", to: "", amount: "", description: "Transferência entre contas", date: new Date().toISOString().slice(0, 10) });
  const [selectedSavingsId, setSelectedSavingsId] = useState("");
  const [savingsAction, setSavingsAction] = useState("contribution");
  const [savingsTransfer, setSavingsTransfer] = useState({ accountId: "", amount: "", date: new Date().toISOString().slice(0, 10) });
  const [savingsTransferSaving, setSavingsTransferSaving] = useState(false);
  const [accountSaving, setAccountSaving] = useState(false);
  const [accountFormOpen, setAccountFormOpen] = useState(false);
  const [editingAccountId, setEditingAccountId] = useState(null);
  const [reconcilingAccount, setReconcilingAccount] = useState(null);
  const [reconcileBalance, setReconcileBalance] = useState("");
  const [reconcileNote, setReconcileNote] = useState("");
  const [reconcileSaving, setReconcileSaving] = useState(false);
  const [selectedCard, setSelectedCard] = useState(null);
  const [cardPaymentAccountId, setCardPaymentAccountId] = useState("");
  const [cardPaymentAmount, setCardPaymentAmount] = useState("");
  const [cardPaymentSaving, setCardPaymentSaving] = useState(false);
  const [accountForm, setAccountForm] = useState({ institution: "", label: "", type: "checking", balance: "", credit_limit: "", closing_day: "", due_day: "" });
  const [recurringAccountId, setRecurringAccountId] = useState("");
  const [notificationCenter, setNotificationCenter] = useState(false);
  const [clearDataModal, setClearDataModal] = useState(false);
  const [clearDataConfirmation, setClearDataConfirmation] = useState("");
  const [clearDataSaving, setClearDataSaving] = useState(false);
  const [deleteAccountModal, setDeleteAccountModal] = useState(false);
  const [deleteAccountConfirmation, setDeleteAccountConfirmation] = useState("");
  const [deleteAccountPassword, setDeleteAccountPassword] = useState("");
  const [deleteAccountSaving, setDeleteAccountSaving] = useState(false);
  const [theme, setTheme] = useState(() => {
    if (typeof window === "undefined") return "light";
    return localStorage.getItem("konta-theme-preference") === "dark" ? "dark" : "light";
  });
  const [notificationPermission, setNotificationPermission] = useState(Capacitor.isNativePlatform() ? "prompt" : "web");
  const [insightVisible, setInsightVisible] = useState(true);
  const [privacyScreen, setPrivacyScreen] = useState(false);
  const [iosInstallGuide, setIosInstallGuide] = useState(false);
  const [legalAccepted, setLegalAccepted] = useState(false);
  const [auditHistory, setAuditHistory] = useState([]);
  const [auditHistoryLoading, setAuditHistoryLoading] = useState(false);
  const [legalAcceptanceRecord, setLegalAcceptanceRecord] = useState(null);
  const [legalReturnView, setLegalReturnView] = useState(() => Capacitor.isNativePlatform() ? "auth" : "landing");
  const [installmentForm, setInstallmentForm] = useState({ title: "", category: "", total: "", count: 2, firstDueDate: "" });
  const [budgetFormOpen, setBudgetFormOpen] = useState(false);
  const [incomeForm, setIncomeForm] = useState({
    employment_type: "clt", gross_salary: "", net_salary: "", payday: 5,
    workdays_per_month: 22, onsite_days_per_month: 22, outbound_fare: "",
    return_fare: "", meal_benefit_daily: "", food_benefit_monthly: "",
    other_benefits_monthly: ""
  });

  const displayMoney = (n) => hidden || privacyScreen ? "R$ ••••••" : money(n);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    localStorage.setItem("konta-theme-preference", theme);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#0d1713" : "#f6f8f6");
  }, [theme]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("instalar") === "ios" && !Capacitor.isNativePlatform()) {
      setPublicView("landing");
      setIosInstallGuide(true);
    }
  }, []);

  useEffect(() => {
    if (Capacitor.isNativePlatform()) return undefined;
    const syncPublicRoute = () => {
      if (window.location.pathname === "/privacidade") setPublicView("privacy");
      else if (window.location.pathname === "/termos") setPublicView("terms");
      else if (!authenticated) setPublicView("landing");
    };
    window.addEventListener("popstate", syncPublicRoute);
    return () => window.removeEventListener("popstate", syncPublicRoute);
  }, [authenticated]);

  useEffect(() => {
    if (!authenticated || active !== "Configurações" || !supabase) return;
    let mounted = true;
    setAuditHistoryLoading(true);
    Promise.all([
      supabase.from("financial_audit_events")
        .select("id,entity_type,entity_id,action,occurred_at")
        .order("occurred_at", { ascending: false }).limit(20),
      supabase.from("legal_acceptances")
        .select("terms_version,privacy_version,source,accepted_at")
        .order("accepted_at", { ascending: false }).limit(1).maybeSingle()
    ]).then(([historyResult, legalResult]) => {
      if (!mounted) return;
      setAuditHistory(historyResult.error ? [] : historyResult.data || []);
      setLegalAcceptanceRecord(legalResult.error ? null : legalResult.data);
      setAuditHistoryLoading(false);
    });
    return () => { mounted = false; };
  }, [authenticated, active, dataVersion]);

  useEffect(() => {
    if (!authenticated || !supabase) return;
    const recordAcceptance = async () => {
      const { data: userData } = await supabase.auth.getUser();
      if (!userData.user) return;
      const pending = localStorage.getItem("konta-legal-acceptance-pending") === LEGAL_VERSION;
      const existing = await supabase.from("legal_acceptances").select("id")
        .eq("terms_version", LEGAL_VERSION).eq("privacy_version", LEGAL_VERSION).maybeSingle();
      if (!existing.data && pending) {
        await supabase.from("legal_acceptances").insert({
          user_id: userData.user.id, terms_version: LEGAL_VERSION, privacy_version: LEGAL_VERSION,
          source: Capacitor.isNativePlatform() ? (Capacitor.getPlatform() === "ios" ? "ios" : "android") : "web"
        });
      }
      localStorage.removeItem("konta-legal-acceptance-pending");
    };
    recordAcceptance();
  }, [authenticated]);

  useEffect(() => {
    const protectWhenHidden = () => setPrivacyScreen(document.visibilityState !== "visible");
    document.addEventListener("visibilitychange", protectWhenHidden);
    let appStateListener;
    if (Capacitor.isNativePlatform()) {
      CapacitorApp.addListener("appStateChange", ({ isActive }) => setPrivacyScreen(!isActive))
        .then((listener) => { appStateListener = listener; });
    }
    return () => {
      document.removeEventListener("visibilitychange", protectWhenHidden);
      appStateListener?.remove();
    };
  }, []);

  useEffect(() => {
    if (!authenticated || !supabase) return undefined;
    let lastActivity = Date.now();
    const markActivity = () => { lastActivity = Date.now(); };
    const events = ["pointerdown", "keydown", "touchstart"];
    events.forEach((eventName) => window.addEventListener(eventName, markActivity, { passive: true }));
    const timer = window.setInterval(async () => {
      if (Date.now() - lastActivity < 30 * 60 * 1000) return;
      window.clearInterval(timer);
      await supabase.auth.signOut({ scope: "local" }).catch(() => {});
      setNotice("Sessão encerrada após 30 minutos sem atividade.");
    }, 60 * 1000);
    return () => {
      window.clearInterval(timer);
      events.forEach((eventName) => window.removeEventListener(eventName, markActivity));
    };
  }, [authenticated]);

  useEffect(() => {
    if (!authenticated || !supabase) {
      setAiConsent(false);
      setAiConsentLoaded(false);
      return undefined;
    }
    let mounted = true;
    supabase.from("user_consents")
      .select("policy_version,scopes,expires_at")
      .eq("kind", "ai_processing")
      .is("revoked_at", null)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!mounted) return;
        const expired = data?.expires_at && new Date(data.expires_at) <= new Date();
        setAiConsent(Boolean(!error && data && !expired && data.policy_version === AI_POLICY_VERSION && data.scopes?.includes("financial_summary")));
        setAiConsentLoaded(true);
      });
    return () => { mounted = false; };
  }, [authenticated]);

  async function syncNativeNotifications(data, askPermission = false) {
    if (!Capacitor.isNativePlatform()) return false;
    let permission = await LocalNotifications.checkPermissions();
    if (askPermission && permission.display !== "granted") permission = await LocalNotifications.requestPermissions();
    setNotificationPermission(permission.display);
    if (permission.display !== "granted") return false;
    await LocalNotifications.createChannel({
      id: "financial-alerts",
      name: "Avisos financeiros",
      description: "Vencimentos, parcelas e limites do orçamento",
      importance: 4,
      visibility: 1,
      vibration: true
    });
    const pending = await LocalNotifications.getPending();
    const owned = pending.notifications.filter((item) => ["nexo", "konta"].includes(item.extra?.source));
    if (owned.length) await LocalNotifications.cancel({ notifications: owned.map(({ id }) => ({ id })) });
    const plan = planFinancialNotifications(buildFinancialAlerts(data), new Date(), {
      alreadyNotified: (key) => Boolean(localStorage.getItem(key))
    });
    const scheduled = plan.notifications.map((notification) => ({
        id: notification.id,
        title: notification.title,
        body: notification.body,
        channelId: "financial-alerts",
        schedule: { at: notification.at, allowWhileIdle: true },
        extra: { source: "konta", target: notification.target }
      }));
    if (scheduled.length) {
      await LocalNotifications.schedule({ notifications: scheduled });
      plan.immediateKeys.forEach((key) => localStorage.setItem(key, "1"));
    }
    return true;
  }

  const enableNotifications = async () => {
    if (!Capacitor.isNativePlatform()) {
      setNotificationCenter(true);
      setNotice("No computador, seus avisos ficam disponíveis no sino. No Android, também aparecem como notificações do sistema.");
      return;
    }
    try {
      const enabled = await syncNativeNotifications(liveData, true);
      setNotice(enabled ? "Notificações financeiras ativadas no aparelho." : "Permissão de notificações não concedida.");
    } catch {
      setNotice("Não foi possível configurar as notificações neste aparelho.");
    }
  };

  const grantAiConsent = async () => {
    if (!supabase || aiConsentSaving) return;
    setAiConsentSaving(true);
    const { data: userData } = await supabase.auth.getUser();
    const userId = userData.user?.id;
    if (!userId) {
      setAiConsentSaving(false);
      setNotice("Sua sessão expirou. Entre novamente.");
      return;
    }
    const now = new Date().toISOString();
    await supabase.from("user_consents").update({ revoked_at: now })
      .eq("kind", "ai_processing").is("revoked_at", null);
    const evidenceHash = await sha256(`${AI_POLICY_VERSION}\n${AI_CONSENT_NOTICE}`);
    const { error } = await supabase.from("user_consents").insert({
      user_id: userId,
      kind: "ai_processing",
      purpose: "Responder perguntas financeiras no chat usando contexto minimizado",
      scopes: ["financial_summary", "chat_history", "recent_descriptions_when_needed"],
      policy_version: AI_POLICY_VERSION,
      evidence_hash: evidenceHash
    });
    setAiConsentSaving(false);
    if (error) {
      setNotice("Não foi possível registrar sua autorização. Nenhum dado foi enviado à IA.");
      return;
    }
    setAiConsent(true);
    setNotice("IA externa autorizada. Você pode revogar o acesso a qualquer momento.");
  };

  const revokeAiConsent = async () => {
    if (!supabase || aiConsentSaving) return;
    setAiConsentSaving(true);
    const { error } = await supabase.from("user_consents").update({ revoked_at: new Date().toISOString() })
      .eq("kind", "ai_processing").is("revoked_at", null);
    setAiConsentSaving(false);
    if (error) {
      setNotice("Não foi possível revogar agora. Tente novamente.");
      return;
    }
    setAiConsent(false);
    setNotice("Acesso da IA externa revogado. Registros e simulações locais continuam funcionando.");
  };

  const send = async (text = input) => {
    if (!text.trim() || aiThinking) return;
    setMessages((m) => [...m, { from: "user", text }]);
    setInput("");
    if (!supabase) {
      setMessages((m) => [...m, { from: "ai", text: "Conecte sua conta para consultar seus dados financeiros." }]);
      return;
    }
    const answer = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    if (/\b(e se|simula|simular|quanto sobra|quanto vai sobrar)\b/.test(answer) && /\b(gastar|comprar|pagar|parcela)/.test(answer)) {
      const amountMatch = answer.match(/(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?|\d+(?:\.\d{1,2})?)/);
      const installmentMatch = answer.match(/(?:em\s*)?(\d{1,3})\s*(?:x|vezes|parcelas)/);
      const total = parseBrazilianNumber(amountMatch?.[1]);
      const count = Math.max(1, Number(installmentMatch?.[1] || 1));
      const monthlyIncome = Number(incomeProfile?.net_salary || 0);
      const today = new Date();
      const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0, 23, 59, 59);
      const recurringTotal = liveData.obligations.filter((item) =>
        item.status === "active" && new Date(`${item.next_due_date}T12:00:00`) <= monthEnd
      ).reduce((sum, item) => sum + Number(item.amount || 0), 0);
      const pendingInstallments = liveData.installments.filter((item) => {
        const due = new Date(`${item.due_date}T12:00:00`);
        return item.status !== "paid" && due.getMonth() === today.getMonth() && due.getFullYear() === today.getFullYear();
      }).reduce((sum, item) => sum + Number(item.amount || 0), 0);
      const currentBalance = calculateBalances(liveData).availableBalance;
      if (total <= 0) setMessages((m) => [...m, { from: "ai", text: "Diga o valor da compra. Exemplo: “E se eu gastar R$ 1.200 em 6 vezes?”" }]);
      else {
        const scenario = simulatePurchase({ currentBalance, purchaseAmount: total, installments: count, pendingCommitments: recurringTotal + pendingInstallments });
        const installmentValue = scenario.installmentAmount;
        const remaining = scenario.projectedBalance;
        const monthlyCapacity = monthlyIncome > 0 ? monthlyIncome - recurringTotal - pendingInstallments - installmentValue : null;
        setMessages((m) => [...m, { from: "ai", text: `Seu saldo atual cadastrado é ${money(currentBalance)}. ${count > 1 ? `Em ${count}x, cada parcela seria de ${money(installmentValue)}.` : `A compra sairia por ${money(total)}.`} Reservando também ${money(recurringTotal + pendingInstallments)} para compromissos pendentes deste mês, sobrariam aproximadamente ${money(remaining)}. ${monthlyCapacity === null ? "Cadastre sua renda líquida para eu comparar também com sua capacidade mensal." : `Pela sua renda mensal, a folga estimada seria ${money(monthlyCapacity)}.`} ${remaining < 0 ? "Esse cenário deixaria o saldo projetado negativo." : "Gastos variáveis futuros ainda não estão incluídos."}` }]);
      }
      return;
    }
    if (pendingEntry) {
      if (/^(sim|s|confirmar|confirma|pode|ok)$/.test(answer)) {
        const { data: userData } = await supabase.auth.getUser();
        const resolvedPendingEntry = {
          ...pendingEntry,
          category: categoryForDescription(pendingEntry.description, pendingEntry.category, liveData.rules)
        };
        const { error } = await supabase.from("transactions").insert({
          ...resolvedPendingEntry, user_id: userData.user?.id, source: "manual", pending: false,
          metadata: { registered_via: "app_chat" }
        });
        if (error) {
          setMessages((m) => [...m, { from: "ai", text: "Não consegui salvar essa movimentação. Confira sua conexão e tente novamente." }]);
        } else {
          setMessages((m) => [...m, { from: "ai", text: `Pronto! ${pendingEntry.direction === "income" ? "Receita" : "Despesa"} de ${money(pendingEntry.amount)} registrada em ${resolvedPendingEntry.category}.` }]);
          setDataVersion((version) => version + 1);
        }
        setPendingEntry(null);
        return;
      }
      if (/^(nao|n|cancelar|cancela)$/.test(answer)) {
        setPendingEntry(null);
        setMessages((m) => [...m, { from: "ai", text: "Tudo bem, não registrei nada." }]);
        return;
      }
      setMessages((m) => [...m, { from: "ai", text: "Responda “sim” para registrar ou “não” para cancelar." }]);
      return;
    }
    const understoodEntry = understandFinancialEntry(text);
    if (understoodEntry) {
      setPendingEntry(understoodEntry);
      const date = new Date(understoodEntry.occurred_at).toLocaleDateString("pt-BR");
      setMessages((m) => [...m, { from: "ai", text: `Entendi: ${understoodEntry.direction === "income" ? "receita" : "despesa"} de ${money(understoodEntry.amount)}, categoria ${understoodEntry.category}, em ${date}. Posso registrar? Responda “sim” ou “não”.` }]);
      return;
    }
    const history = messages.slice(-10).map((message) => ({
      role: message.from === "ai" ? "model" : "user",
      text: message.text
    }));
    if (!aiConsent) {
      setMessages((m) => [...m, { from: "ai", text: "Essa pergunta precisa da análise externa do Gemini. Primeiro leia e autorize o processamento no aviso de privacidade do chat. Nenhum dado foi enviado." }]);
      return;
    }
    setAiThinking(true);
    try {
      const { data, error } = await supabase.functions.invoke("financial-ai", {
        body: { question: text, history }
      });
      const reply = error
        ? "Não consegui analisar seus dados agora. Tente novamente em alguns instantes."
        : data?.answer || "Não encontrei dados suficientes para responder com segurança.";
      setMessages((m) => [...m, {
        from: "ai", text: reply,
        basis: !error && Array.isArray(data?.basis) ? `Base consultada em ${new Date(`${data.referenceDate}T12:00:00`).toLocaleDateString("pt-BR")}: ${data.basis.join(" · ")}` : ""
      }]);
    } catch {
      setMessages((m) => [...m, { from: "ai", text: "Perdi a conexão durante a análise. Confira sua internet e tente de novo." }]);
    } finally {
      setAiThinking(false);
    }
  };

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined;
    let actionListener;
    LocalNotifications.addListener("localNotificationActionPerformed", (event) => {
      const target = event.notification.extra?.target;
      if (target) setActive(target);
      setNotificationCenter(true);
    }).then((listener) => { actionListener = listener; });
    LocalNotifications.checkPermissions().then((permission) => setNotificationPermission(permission.display));
    return () => actionListener?.remove();
  }, []);

  const evaluateMfaSession = async (session) => {
    if (!session) {
      setAuthenticated(false);
      setMfaChallengeRequired(false);
      setMfaEnabled(false);
      return;
    }
    const [assurance, factors] = await Promise.all([
      supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
      supabase.auth.mfa.listFactors()
    ]);
    if (assurance.error || factors.error) {
      setAuthenticated(false);
      setAuthError("Não foi possível validar a segurança da sessão.");
      return;
    }
    const verifiedFactor = factors.data?.totp?.find((factor) => factor.status === "verified");
    setMfaEnabled(Boolean(verifiedFactor));
    if (verifiedFactor && assurance.data?.currentLevel !== "aal2" && assurance.data?.nextLevel === "aal2") {
      setMfaFactorId(verifiedFactor.id);
      setMfaChallengeRequired(true);
      setAuthenticated(false);
      return;
    }
    setMfaChallengeRequired(false);
    setAuthenticated(true);
  };

  const verifyMfaLogin = async (event) => {
    event.preventDefault();
    if (!/^\d{6}$/.test(mfaCode)) {
      setMfaError("Digite o código de 6 números do seu aplicativo autenticador.");
      return;
    }
    setMfaLoading(true);
    setMfaError("");
    const challenge = await supabase.auth.mfa.challenge({ factorId: mfaFactorId });
    if (challenge.error) {
      setMfaLoading(false);
      setMfaError("Não foi possível iniciar a verificação. Tente novamente.");
      return;
    }
    const verification = await supabase.auth.mfa.verify({
      factorId: mfaFactorId,
      challengeId: challenge.data.id,
      code: mfaCode
    });
    setMfaLoading(false);
    if (verification.error) {
      setMfaError("Código inválido ou expirado. Confira o autenticador.");
      return;
    }
    setMfaCode("");
    const verifiedSession = verification.data?.session || (await supabase.auth.getSession()).data.session;
    await evaluateMfaSession(verifiedSession);
  };

  useEffect(() => {
    if (!supabase) return;
    const handleAuthCallback = async (url) => {
      if (!url) return;
      let parsedUrl;
      try {
        parsedUrl = new URL(url);
      } catch {
        setAuthError("O link de autenticação recebido é inválido.");
        return;
      }
      const fragmentParams = new URLSearchParams(parsedUrl.hash.replace(/^#/, ""));
      const queryParams = new URLSearchParams(parsedUrl.search);
      const params = new URLSearchParams(queryParams);
      fragmentParams.forEach((value, key) => params.set(key, value));
      const hasAuthPayload = ["access_token", "refresh_token", "code", "error_description"]
        .some((key) => params.has(key));
      const isNativeCallback = url.startsWith(AUTH_CALLBACK_URL);
      const isWebCallback = !Capacitor.isNativePlatform()
        && (parsedUrl.pathname === "/auth/callback" || (parsedUrl.pathname === "/" && hasAuthPayload));
      if (!isNativeCallback && !isWebCallback) return;
      const errorDescription = params.get("error_description");
      if (errorDescription) {
        setAuthError(decodeURIComponent(errorDescription.replace(/\+/g, " ")));
        return;
      }
      const accessToken = params.get("access_token");
      const refreshToken = params.get("refresh_token");
      const authorizationCode = params.get("code");
      let sessionError = null;
      if (authorizationCode) {
        const result = await supabase.auth.exchangeCodeForSession(authorizationCode);
        sessionError = result.error;
      } else if (accessToken && refreshToken) {
        const result = await supabase.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken
        });
        sessionError = result.error;
      } else {
        setAuthError("O link de confirmação é inválido ou expirou. Solicite um novo e-mail.");
        return;
      }
      if (sessionError) {
        setAuthError("Não foi possível confirmar o e-mail. Solicite um novo link.");
        return;
      }
      setAuthError("");
      setPublicView("auth");
      if (params.get("type") === "recovery") {
        setAuthMode("reset");
        if (isWebCallback) window.history.replaceState({}, "", "/");
        return;
      }
      const currentSession = await supabase.auth.getSession();
      await evaluateMfaSession(currentSession.data.session);
      if (isWebCallback) window.history.replaceState({}, "", "/");
    };

    supabase.auth.getSession().then(({ data }) => evaluateMfaSession(data.session));
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") setAuthMode("reset");
      if (event === "SIGNED_OUT") {
        setProfile(null);
        setOnboarded(false);
        setProfileLoaded(false);
        setMfaChallengeRequired(false);
        setMfaEnabled(false);
      }
      window.setTimeout(() => evaluateMfaSession(session), 0);
    });
    let appUrlListener;
    if (Capacitor.isNativePlatform()) {
      CapacitorApp.addListener("appUrlOpen", ({ url }) => handleAuthCallback(url))
        .then((listenerHandle) => { appUrlListener = listenerHandle; });
      CapacitorApp.getLaunchUrl().then((launch) => handleAuthCallback(launch?.url));
    } else {
      handleAuthCallback(window.location.href);
    }
    return () => {
      listener.subscription.unsubscribe();
      appUrlListener?.remove();
    };
  }, []);

  useEffect(() => {
    if (!authenticated || !supabase) return;
    let mounted = true;
    const loadFinancialData = async () => {
      setDataLoading(true);
      const monthStart = new Date();
      monthStart.setDate(1);
      const budgetMonth = monthStart.toISOString().slice(0, 10);
      const [accounts, entries, goals, obligations, income, imports, plans, installments, profileResult, budgets, reconciliations, rules, savingsContributions] = await Promise.all([
        supabase.from("financial_accounts").select("*").order("created_at"),
        supabase.from("transactions").select("*").order("occurred_at", { ascending: false }).limit(1000),
        supabase.from("financial_goals").select("*").order("created_at", { ascending: false }),
        supabase.from("recurring_obligations").select("*").eq("status", "active").order("next_due_date"),
        supabase.from("income_profiles").select("*").maybeSingle(),
        supabase.from("bank_imports").select("*").order("imported_at", { ascending: false }).limit(10),
        supabase.from("installment_plans").select("*").order("created_at", { ascending: false }),
        supabase.from("installments").select("*").order("due_date"),
        supabase.from("profiles").select("*").maybeSingle(),
        supabase.from("monthly_budgets").select("*").eq("month", budgetMonth).order("category"),
        supabase.from("account_reconciliations").select("*").order("reconciled_at", { ascending: false }).limit(50),
        supabase.from("category_rules").select("*").order("priority", { ascending: false }).order("created_at"),
        supabase.rpc("get_savings_contribution_summary")
      ]);
      const incomeData = income.data;
      const today = new Date();
      const monthKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
      const salaryReference = `salary:${monthKey}`;
      const lastDayOfMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
      const effectivePayday = Math.min(Number(incomeData?.payday || 0), lastDayOfMonth);
      const salaryAlreadyRegistered = (entries.data || []).some((entry) => entry.external_ref === salaryReference);
      if (incomeData && Number(incomeData.net_salary) > 0 && effectivePayday > 0
        && today.getDate() >= effectivePayday && !salaryAlreadyRegistered) {
        const salaryDate = new Date(today.getFullYear(), today.getMonth(), effectivePayday, 12);
        const { data: userData } = await supabase.auth.getUser();
        const salaryInsert = await supabase.from("transactions").insert({
          user_id: userData.user?.id,
          direction: "income",
          amount: Number(incomeData.net_salary),
          description: "Salário mensal",
          category: "Salário",
          occurred_at: salaryDate.toISOString(),
          pending: false,
          source: "manual",
          external_ref: salaryReference,
          metadata: { registered_via: "automatic_salary", income_profile_id: incomeData.id }
        });
        if (!salaryInsert.error) {
          entries.data = [{
            user_id: userData.user?.id, direction: "income", amount: Number(incomeData.net_salary),
            description: "Salário mensal", category: "Salário", occurred_at: salaryDate.toISOString(),
            pending: false, source: "manual", external_ref: salaryReference
          }, ...(entries.data || [])];
        }
      }
      if (mounted) {
        const nextData = {
          accounts: accounts.data || [],
          transactions: entries.data || [],
          goals: goals.data || [],
          obligations: obligations.data || [],
          imports: imports.data || [],
          plans: plans.data || [],
          installments: installments.data || [],
        budgets: budgets.data || [], reconciliations: reconciliations.data || [], rules: rules.data || [],
        savingsContributions: savingsContributions.data || []
        };
        setLiveData(nextData);
        syncNativeNotifications(nextData).catch(() => {});
        setIncomeProfile(income.data || null);
        setProfile(profileResult.data || null);
        setProfileName(profileResult.data?.display_name || "");
        setOnboarded(Boolean(profileResult.data));
        setProfileLoaded(true);
        if (income.data) setIncomeForm({
          employment_type: income.data.employment_type,
          gross_salary: String(income.data.gross_salary),
          net_salary: String(income.data.net_salary),
          payday: income.data.payday,
          workdays_per_month: income.data.workdays_per_month,
          onsite_days_per_month: income.data.onsite_days_per_month,
          outbound_fare: String(income.data.outbound_fare),
          return_fare: String(income.data.return_fare),
          meal_benefit_daily: String(income.data.meal_benefit_daily),
          food_benefit_monthly: String(income.data.food_benefit_monthly),
          other_benefits_monthly: String(income.data.other_benefits_monthly)
        });
        setDataLoading(false);
      }
    };
    loadFinancialData();
    const realtime = supabase.channel("nexo-live-data")
      .on("postgres_changes", { event: "*", schema: "public", table: "financial_accounts" }, loadFinancialData)
      .on("postgres_changes", { event: "*", schema: "public", table: "transactions" }, loadFinancialData)
      .on("postgres_changes", { event: "*", schema: "public", table: "financial_goals" }, loadFinancialData)
      .on("postgres_changes", { event: "*", schema: "public", table: "recurring_obligations" }, loadFinancialData)
      .on("postgres_changes", { event: "*", schema: "public", table: "income_profiles" }, loadFinancialData)
      .on("postgres_changes", { event: "*", schema: "public", table: "bank_imports" }, loadFinancialData)
      .on("postgres_changes", { event: "*", schema: "public", table: "installment_plans" }, loadFinancialData)
      .on("postgres_changes", { event: "*", schema: "public", table: "installments" }, loadFinancialData)
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, loadFinancialData)
      .on("postgres_changes", { event: "*", schema: "public", table: "monthly_budgets" }, loadFinancialData)
      .on("postgres_changes", { event: "*", schema: "public", table: "category_rules" }, loadFinancialData)
      .subscribe();
    return () => { mounted = false; supabase.removeChannel(realtime); };
  }, [authenticated, dataVersion]);

  const authenticate = async (event) => {
    event.preventDefault();
    if (authMode === "signup" && !legalAccepted) {
      setAuthError("Leia e aceite os Termos de Uso e a Política de Privacidade para criar sua conta.");
      return;
    }
    const invalidPassword = authMode === "signup" ? password.length < 6 : authMode === "login" ? !password : false;
    if (!email.includes("@") || invalidPassword) {
      setAuthError(authMode === "signup"
        ? "Informe um e-mail válido e crie uma senha com pelo menos 6 caracteres."
        : "Informe um e-mail válido e sua senha.");
      return;
    }
    setAuthError("");
    setAuthMessage("");
    if (!supabase) {
      setAuthError("O serviço de autenticação não está configurado. Nenhum acesso de demonstração é permitido.");
      return;
    }
    setAuthLoading(true);
    if (authMode === "recovery") {
      const recoveryRedirect = Capacitor.isNativePlatform()
        ? getNativeAuthCallbackUrl(true)
        : `${WEB_AUTH_CALLBACK_URL}?type=recovery`;
      const { error } = await requestPasswordRecovery(email, recoveryRedirect);
      setAuthLoading(false);
      if (error) setAuthError(error.message);
      else setAuthMessage("Enviamos um link seguro. Use somente o e-mail mais recente para criar uma nova senha.");
      return;
    }
    if (authMode === "signup") localStorage.setItem("konta-legal-acceptance-pending", LEGAL_VERSION);
    const result = authMode === "login"
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: Capacitor.isNativePlatform() ? getNativeAuthCallbackUrl() : WEB_AUTH_CALLBACK_URL,
            data: {
              accepted_terms_version: LEGAL_VERSION,
              accepted_privacy_version: LEGAL_VERSION,
              legal_acceptance_source: Capacitor.isNativePlatform() ? (Capacitor.getPlatform() === "ios" ? "ios" : "android") : "web"
            }
          }
        });
    setAuthLoading(false);
    if (result.error) {
      if (authMode === "signup") localStorage.removeItem("konta-legal-acceptance-pending");
      setAuthError(result.error.message);
      return;
    }
    if (authMode === "signup" && !result.data.session) {
      setAuthMessage("Conta criada. Confirme o e-mail para entrar com segurança.");
      return;
    }
    await evaluateMfaSession(result.data.session);
  };

  const updatePassword = async (event) => {
    event.preventDefault();
    if (newPassword.length < 6) {
      setAuthError("A nova senha precisa ter pelo menos 6 caracteres.");
      return;
    }
    setAuthLoading(true);
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    setAuthLoading(false);
    if (error) {
      setAuthError(error.message);
      return;
    }
    setNewPassword("");
    setAuthError("");
    setAuthMode("login");
    const currentSession = await supabase.auth.getSession();
    await evaluateMfaSession(currentSession.data.session);
  };

  const saveIncomeProfile = async (event) => {
    event.preventDefault();
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) return;
    setIncomeSaving(true);
    const numericFields = ["gross_salary","net_salary","payday","workdays_per_month","onsite_days_per_month","outbound_fare","return_fare","meal_benefit_daily","food_benefit_monthly","other_benefits_monthly"];
    const payload = { ...incomeForm, user_id: userData.user.id };
    numericFields.forEach(field => { payload[field] = Number(payload[field] || 0); });
    const { data, error } = await supabase.from("income_profiles").upsert(payload, { onConflict: "user_id" }).select().single();
    setIncomeSaving(false);
    if (error) {
      setNotice("Não foi possível salvar sua renda. Confira os valores.");
      return;
    }
    setIncomeProfile(data);
    setNotice("Renda e benefícios atualizados com segurança.");
  };

  const saveManualEntry = async (event) => {
    event.preventDefault();
    const amount = parseBrazilianNumber(manualEntry.amount);
    if (amount <= 0 || !manualEntry.description.trim() || !manualEntry.date) {
      setNotice("Preencha o valor, a descrição e a data do lançamento.");
      return;
    }
    setManualEntrySaving(true);
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) {
      setManualEntrySaving(false);
      setAuthError("Sua sessão expirou. Entre novamente.");
      return;
    }
    const { error } = await supabase.from("transactions").insert({
      user_id: userData.user.id,
      direction: manualEntry.direction,
      amount,
      account_id: manualEntry.account_id || null,
      description: manualEntry.description.trim(),
      category: categoryForDescription(
        manualEntry.description,
        manualEntry.category.trim() || (manualEntry.direction === "income" ? "Receita" : "Outros"),
        liveData.rules
      ),
      occurred_at: new Date(`${manualEntry.date}T12:00:00`).toISOString(),
      pending: manualEntry.status === "pending",
      status: manualEntry.status,
      movement_type: "regular",
      source: "manual",
      metadata: { registered_via: "quick_entry" }
    });
    setManualEntrySaving(false);
    if (error) {
      setNotice("Não foi possível salvar o lançamento. Tente novamente.");
      return;
    }
    const wasIncome = manualEntry.direction === "income";
    setManualEntry({ direction: manualEntry.direction, amount: "", description: "", category: "", account_id: manualEntry.account_id, date: new Date().toISOString().slice(0, 10), status: "settled" });
    setTransactionTool(null);
    setDataVersion((version) => version + 1);
    setNotice(`${wasIncome ? "Recebimento" : "Gasto"} registrado com sucesso.`);
  };

  const createTransfer = async (event) => {
    event.preventDefault();
    const amount = parseBrazilianNumber(transferForm.amount);
    if (!transferForm.from || !transferForm.to || transferForm.from === transferForm.to || amount <= 0) {
      setNotice("Escolha duas contas diferentes e informe um valor maior que zero.");
      return;
    }
    setTransferSaving(true);
    const { error } = await supabase.rpc("create_account_transfer", {
      p_from_account_id: transferForm.from,
      p_to_account_id: transferForm.to,
      p_amount: amount,
      p_description: transferForm.description.trim() || "Transferência entre contas",
      p_occurred_at: new Date(`${transferForm.date}T12:00:00`).toISOString()
    });
    setTransferSaving(false);
    if (error) { setNotice("Não foi possível realizar a transferência. Confira as contas e tente novamente."); return; }
    setTransferForm({ from: "", to: "", amount: "", description: "Transferência entre contas", date: new Date().toISOString().slice(0, 10) });
    setTransactionTool(null);
    setDataVersion((version) => version + 1);
    setNotice("Transferência registrada sem alterar receitas ou despesas.");
  };

  const createSavingsTransfer = async (event) => {
    event.preventDefault();
    const reserveId = selectedSavingsId || savingsAccounts[0]?.id;
    const amount = parseBrazilianNumber(savingsTransfer.amount);
    if (!reserveId || !savingsTransfer.accountId || reserveId === savingsTransfer.accountId || amount <= 0) {
      setNotice("Escolha uma conta do dia a dia e informe um valor maior que zero.");
      return;
    }
    const contribution = savingsAction === "contribution";
    setSavingsTransferSaving(true);
    const { error } = await supabase.rpc("create_account_transfer", {
      p_from_account_id: contribution ? savingsTransfer.accountId : reserveId,
      p_to_account_id: contribution ? reserveId : savingsTransfer.accountId,
      p_amount: amount,
      p_description: contribution ? "Aporte na Caixinha" : "Retirada da Caixinha",
      p_occurred_at: new Date(`${savingsTransfer.date}T12:00:00`).toISOString()
    });
    setSavingsTransferSaving(false);
    if (error) { setNotice("Não foi possível registrar a movimentação da Caixinha."); return; }
    setSavingsTransfer((value) => ({ ...value, amount: "" }));
    setDataVersion((version) => version + 1);
    setNotice(contribution ? "Aporte registrado sem alterar receitas ou despesas." : "Retirada registrada sem alterar receitas ou despesas.");
  };

  const openEntryEditor = (entry) => setEditingEntry({
    id: entry.id,
    direction: entry.direction,
    amount: String(entry.amount),
    description: entry.description,
    category: entry.category || "",
    account_id: entry.account_id || "",
    date: new Date(entry.occurred_at).toISOString().slice(0, 10),
    status: entry.status || (entry.pending ? "pending" : "settled"),
    originalCategory: entry.category || "",
    learnCategory: true
  });

  const updateEntry = async (event) => {
    event.preventDefault();
    const amount = parseBrazilianNumber(editingEntry?.amount);
    if (!editingEntry || amount <= 0 || !editingEntry.description.trim() || !editingEntry.date) {
      setNotice("Preencha valor, descrição e data para salvar a correção.");
      return;
    }
    setEditEntrySaving(true);
    const { error } = await supabase.from("transactions").update({
      direction: editingEntry.direction,
      amount,
      account_id: editingEntry.account_id || null,
      description: editingEntry.description.trim(),
      category: editingEntry.category.trim() || (editingEntry.direction === "income" ? "Receita" : "Outros"),
      occurred_at: new Date(`${editingEntry.date}T12:00:00`).toISOString(),
      status: editingEntry.status,
      pending: editingEntry.status === "pending",
      updated_at: new Date().toISOString()
    }).eq("id", editingEntry.id);
    if (error) { setEditEntrySaving(false); setNotice("Não foi possível editar essa movimentação."); return; }
    let learned = false;
    if (editingEntry.learnCategory && editingEntry.category.trim() && editingEntry.category.trim() !== editingEntry.originalCategory) {
      const pattern = normalizedMerchant(editingEntry.description).split(" ").slice(0, 5).join(" ").slice(0, 80);
      if (pattern.length >= 3) {
        const { data: userData } = await supabase.auth.getUser();
        const existing = await supabase.from("category_rules").select("id").ilike("pattern", pattern).maybeSingle();
        const ruleResult = existing.data
          ? await supabase.from("category_rules").update({ category: editingEntry.category.trim(), active: true, updated_at: new Date().toISOString() }).eq("id", existing.data.id)
          : await supabase.from("category_rules").insert({ user_id: userData.user?.id, pattern, category: editingEntry.category.trim(), priority: 150, active: true });
        learned = !ruleResult.error;
      }
    }
    setEditEntrySaving(false);
    setEditingEntry(null);
    setDataVersion((version) => version + 1);
    setNotice(learned ? "Movimentação corrigida. A Konta aprendeu essa categoria para as próximas vezes." : "Movimentação corrigida com sucesso.");
  };

  const deleteEntry = async (entry) => {
    const isTransfer = entry.movement_type === "transfer" && entry.transfer_group_id;
    if (!window.confirm(isTransfer ? "Excluir os dois lados desta transferência?" : `Excluir “${entry.description}”? Essa ação não pode ser desfeita.`)) return;
    const query = supabase.from("transactions").delete();
    const { error } = isTransfer ? await query.eq("transfer_group_id", entry.transfer_group_id) : await query.eq("id", entry.id);
    if (error) { setNotice("Não foi possível excluir essa movimentação."); return; }
    setDataVersion((version) => version + 1);
    setNotice("Movimentação excluída.");
  };

  const createGoal = async (event) => {
    event.preventDefault();
    const targetAmount = parseBrazilianNumber(goalForm.target);
    const currentAmount = parseBrazilianNumber(goalForm.current);
    if (!goalForm.title.trim() || targetAmount <= 0 || currentAmount < 0 || currentAmount > targetAmount) {
      setNotice("Informe o nome, uma meta maior que zero e um valor inicial válido.");
      return;
    }
    setGoalSaving(true);
    const { data: userData } = await supabase.auth.getUser();
    const { error } = await supabase.from("financial_goals").insert({
      user_id: userData.user?.id,
      title: goalForm.title.trim(),
      target_amount: targetAmount,
      current_amount: currentAmount,
      target_date: goalForm.date || null,
      status: "active"
    });
    setGoalSaving(false);
    if (error) { setNotice("Não foi possível criar a meta."); return; }
    setGoalForm({ title: "", target: "", current: "", date: "" });
    setGoalModal(false);
    setDataVersion((version) => version + 1);
    setNotice("Meta criada e salva com sucesso.");
  };

  const createRecurringExpense = async (event) => {
    event.preventDefault();
    const amount = parseBrazilianNumber(recurringForm.amount);
    const dueDay = Number(recurringForm.dueDay);
    if (!recurringForm.title.trim() || amount <= 0 || dueDay < 1 || dueDay > 31) {
      setNotice("Preencha o nome, o valor e um dia de vencimento entre 1 e 31.");
      return;
    }
    setRecurringSaving(true);
    const { data: userData } = await supabase.auth.getUser();
    const today = new Date();
    const lastDay = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
    let nextDue = new Date(today.getFullYear(), today.getMonth(), Math.min(dueDay, lastDay), 12);
    if (nextDue < today) {
      const nextLastDay = new Date(today.getFullYear(), today.getMonth() + 2, 0).getDate();
      nextDue = new Date(today.getFullYear(), today.getMonth() + 1, Math.min(dueDay, nextLastDay), 12);
    }
    const { error } = await supabase.from("recurring_obligations").insert({
      user_id: userData.user?.id,
      title: recurringForm.title.trim(),
      category: recurringForm.category.trim() || "Assinatura",
      amount,
      frequency: "monthly",
      next_due_date: nextDue.toISOString().slice(0, 10),
      source: "manual",
      status: "active"
    });
    setRecurringSaving(false);
    if (error) { setNotice("Não foi possível salvar esse gasto mensal."); return; }
    setRecurringForm({ title: "", category: "Assinatura", amount: "", dueDay: "" });
    setDataVersion((version) => version + 1);
    setNotice("Gasto mensal salvo e incluído nas simulações.");
  };

  const acceptRecurringCandidate = async (candidate) => {
    setRecurringSaving(true);
    const { data: userData } = await supabase.auth.getUser();
    const { error } = await supabase.from("recurring_obligations").insert({
      user_id: userData.user?.id,
      account_id: candidate.accountId,
      title: candidate.title,
      category: candidate.category || "Assinatura",
      amount: candidate.amount,
      frequency: "monthly",
      next_due_date: candidate.nextDueDate,
      source: "detected",
      status: "active"
    });
    setRecurringSaving(false);
    if (error) { setNotice("Não foi possível confirmar essa recorrência."); return; }
    setDataVersion((version) => version + 1);
    setNotice("Recorrência confirmada e incluída nas previsões futuras.");
  };

  const saveBudget = async (event) => {
    event.preventDefault();
    const category = budgetForm.category.trim();
    const limitAmount = parseBrazilianNumber(budgetForm.limit);
    if (!category || limitAmount <= 0) {
      setNotice("Informe uma categoria e um limite maior que zero.");
      return;
    }
    setBudgetSaving(true);
    const { data: userData } = await supabase.auth.getUser();
    const month = new Date();
    month.setDate(1);
    const { error } = await supabase.from("monthly_budgets").upsert({
      user_id: userData.user?.id,
      month: month.toISOString().slice(0, 10),
      category,
      limit_amount: limitAmount,
      updated_at: new Date().toISOString()
    }, { onConflict: "user_id,month,category" });
    setBudgetSaving(false);
    if (error) { setNotice("Não foi possível salvar esse limite."); return; }
    setBudgetForm({ category: "Alimentação", limit: "" });
    setBudgetFormOpen(false);
    setDataVersion((version) => version + 1);
    setNotice("Limite mensal atualizado.");
  };

  const deleteBudget = async (budget) => {
    if (!window.confirm(`Remover o limite de ${budget.category}?`)) return;
    const { error } = await supabase.from("monthly_budgets").delete().eq("id", budget.id);
    if (error) { setNotice("Não foi possível remover esse limite."); return; }
    setDataVersion((version) => version + 1);
    setNotice("Limite removido.");
  };

  const upsertBudgetRows = async (rows, successMessage) => {
    if (!rows.length) return;
    setBudgetPlanning(true);
    const { data: userData } = await supabase.auth.getUser();
    const month = new Date();
    month.setDate(1);
    const payload = rows.map((item) => ({
      user_id: userData.user?.id,
      month: month.toISOString().slice(0, 10),
      category: item.category,
      limit_amount: Number(item.limit),
      updated_at: new Date().toISOString()
    }));
    const { error } = await supabase.from("monthly_budgets").upsert(payload, { onConflict: "user_id,month,category" });
    setBudgetPlanning(false);
    if (error) { setNotice("Não foi possível aplicar o planejamento."); return; }
    setBudgetSuggestions([]);
    setDataVersion((version) => version + 1);
    setNotice(successMessage);
  };

  const generateBudgetSuggestions = async () => {
    setBudgetPlanning(true);
    const start = new Date();
    start.setMonth(start.getMonth() - 3, 1);
    const { data, error } = await supabase.from("transactions")
      .select("direction,amount,category,occurred_at,pending,status,movement_type")
      .gte("occurred_at", start.toISOString()).order("occurred_at", { ascending: false }).limit(2000);
    setBudgetPlanning(false);
    if (error) { setNotice("Não foi possível analisar o histórico agora."); return; }
    const suggestions = suggestMonthlyBudgets(data || [], new Date());
    setBudgetSuggestions(suggestions);
    setNotice(suggestions.length ? "Sugestões calculadas. Revise antes de aplicar." : "Ainda não há histórico suficiente para sugerir limites.");
  };

  const copyPreviousMonthBudgets = async () => {
    const previous = new Date();
    previous.setMonth(previous.getMonth() - 1, 1);
    setBudgetPlanning(true);
    const { data, error } = await supabase.from("monthly_budgets").select("category,limit_amount")
      .eq("month", previous.toISOString().slice(0, 10)).order("category");
    setBudgetPlanning(false);
    if (error) { setNotice("Não foi possível consultar o mês anterior."); return; }
    if (!data?.length) { setNotice("O mês anterior não possui limites para copiar."); return; }
    if (!window.confirm(`Copiar ${data.length} limite(s) do mês anterior? Categorias iguais serão atualizadas.`)) return;
    await upsertBudgetRows(data.map((item) => ({ category: item.category, limit: Number(item.limit_amount) })), "Planejamento do mês anterior copiado.");
  };

  const openCardStatement = (card) => {
    const summary = buildCreditCardSummary(card, liveData.transactions, new Date());
    const firstBankAccount = liveData.accounts.find((account) => account.account_type !== "credit");
    setSelectedCard(card);
    setCardPaymentAccountId(firstBankAccount?.id || "");
    setCardPaymentAmount(summary.current.remaining ? String(summary.current.remaining.toFixed(2)).replace(".", ",") : "");
  };

  const payCardStatement = async (event) => {
    event.preventDefault();
    if (!selectedCardSummary || !cardPaymentAccountId) { setNotice("Escolha a conta usada no pagamento."); return; }
    const amount = parseBrazilianNumber(cardPaymentAmount);
    if (amount <= 0 || amount > selectedCardSummary.current.remaining) {
      setNotice("Informe um valor maior que zero e não superior ao saldo da fatura.");
      return;
    }
    setCardPaymentSaving(true);
    const { error } = await supabase.rpc("pay_credit_card_statement", {
      p_card_account_id: selectedCard.id,
      p_bank_account_id: cardPaymentAccountId,
      p_amount: amount,
      p_statement_close: selectedCardSummary.current.close.toISOString().slice(0, 10)
    });
    setCardPaymentSaving(false);
    if (error) { setNotice("Não foi possível registrar o pagamento da fatura."); return; }
    setDataVersion((version) => version + 1);
    setCardPaymentAmount("");
    setNotice("Pagamento registrado sem duplicar suas despesas.");
  };

  const saveAccount = async (event) => {
    event.preventDefault();
    const currentBalance = parseBrazilianNumber(accountForm.balance);
    if (!accountForm.institution.trim() || !accountForm.label.trim()) {
      setNotice("Informe a instituição e um nome para a conta.");
      return;
    }
    setAccountSaving(true);
    const { data: userData } = await supabase.auth.getUser();
    const payload = {
      user_id: userData.user?.id,
      institution_name: accountForm.institution.trim(),
      account_label: accountForm.label.trim(),
      account_type: accountForm.type,
      credit_limit: accountForm.type === "credit" ? parseBrazilianNumber(accountForm.credit_limit) : null,
      statement_closing_day: accountForm.type === "credit" ? Number(accountForm.closing_day || 1) : null,
      statement_due_day: accountForm.type === "credit" ? Number(accountForm.due_day || 10) : null,
      connection_status: "manual",
      updated_at: new Date().toISOString()
    };
    if (!editingAccountId) {
      payload.current_balance = currentBalance;
      payload.balance_updated_at = new Date().toISOString();
    }
    const request = editingAccountId
      ? supabase.from("financial_accounts").update(payload).eq("id", editingAccountId)
      : supabase.from("financial_accounts").insert(payload);
    const { error } = await request;
    setAccountSaving(false);
    if (error) { setNotice("Não foi possível salvar essa conta."); return; }
    const wasEditing = Boolean(editingAccountId);
    setAccountForm({ institution: "", label: "", type: "checking", balance: "", credit_limit: "", closing_day: "", due_day: "" });
    setEditingAccountId(null);
    setAccountFormOpen(false);
    setDataVersion((version) => version + 1);
    setNotice(wasEditing ? "Conta reconciliada com o saldo informado." : "Conta criada com sucesso.");
  };

  const editAccount = (account) => {
    setAccountForm({
      institution: account.institution_name,
      label: account.account_label,
      type: account.account_type,
      balance: String(calculateBalances({ accounts: [account], transactions: liveData.transactions }).total),
      credit_limit: String(account.credit_limit || ""),
      closing_day: String(account.statement_closing_day || ""),
      due_day: String(account.statement_due_day || "")
    });
    setEditingAccountId(account.id);
    setAccountFormOpen(true);
  };

  const openReconciliation = (account) => {
    setReconcilingAccount(account);
    setReconcileBalance(String(calculatedAccountBalance(account)));
    setReconcileNote("");
  };

  const reconcileAccount = async (event) => {
    event.preventDefault();
    const informedBalance = parseBrazilianNumber(reconcileBalance);
    if (!reconcilingAccount || reconcileBalance.trim() === "") {
      setNotice("Informe o saldo que aparece no banco."); return;
    }
    setReconcileSaving(true);
    const { data, error } = await supabase.rpc("reconcile_financial_account", {
      p_account_id: reconcilingAccount.id,
      p_informed_balance: informedBalance,
      p_note: reconcileNote.trim() || null
    });
    setReconcileSaving(false);
    if (error) { setNotice("Não foi possível conferir esse saldo. Nenhum dado foi alterado."); return; }
    const result = Array.isArray(data) ? data[0] : data;
    setReconcilingAccount(null);
    setDataVersion((version) => version + 1);
    setNotice(`Saldo conferido. Diferença registrada: ${money(Number(result?.difference || 0))}.`);
  };

  const deleteAccount = async (account) => {
    if (!window.confirm(`Excluir a conta “${account.account_label}”? Os lançamentos serão mantidos sem vínculo com a conta.`)) return;
    const { error } = await supabase.from("financial_accounts").delete().eq("id", account.id);
    if (error) { setNotice("Não foi possível excluir essa conta."); return; }
    if (recurringAccountId === account.id) setRecurringAccountId("");
    setDataVersion((version) => version + 1);
    setNotice("Conta removida; o histórico financeiro foi preservado.");
  };

  const payRecurringObligation = async (obligation) => {
    if (!window.confirm(`Confirmar pagamento de ${money(Number(obligation.amount))} para “${obligation.title}”?`)) return;
    const { error } = await supabase.rpc("pay_recurring_obligation", {
      p_obligation_id: obligation.id,
      p_account_id: recurringAccountId || null
    });
    if (error) { setNotice("Não foi possível registrar esse pagamento."); return; }
    setDataVersion((version) => version + 1);
    setNotice("Pagamento registrado e próximo vencimento atualizado.");
  };

  const saveUserProfile = async () => {
    const displayName = profileName.trim();
    if (displayName.length < 2) {
      setNotice("Informe seu nome com pelo menos 2 caracteres.");
      return;
    }
    setProfileSaving(true);
    const { data: userData } = await supabase.auth.getUser();
    if (!userData.user) {
      setProfileSaving(false);
      setAuthError("Sua sessão expirou. Entre novamente.");
      return;
    }
    const { data, error } = await supabase.from("profiles").upsert({
      user_id: userData.user.id, display_name: displayName, updated_at: new Date().toISOString()
    }, { onConflict: "user_id" }).select().single();
    setProfileSaving(false);
    if (error) {
      setNotice("Não foi possível salvar seu perfil.");
      return;
    }
    setProfile(data);
    setOnboarded(true);
    setNotice("Perfil atualizado com segurança.");
  };

  const startMfaEnrollment = async () => {
    if (mfaLoading) return;
    setMfaLoading(true);
    setMfaError("");
    const factors = await supabase.auth.mfa.listFactors();
    const staleFactors = [...(factors.data?.totp || [])].filter((factor) => factor.status !== "verified");
    for (const factor of staleFactors) await supabase.auth.mfa.unenroll({ factorId: factor.id }).catch(() => {});
    const enrollment = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "Konta" });
    setMfaLoading(false);
    if (enrollment.error) {
      setNotice("Não foi possível iniciar a verificação em duas etapas.");
      return;
    }
    setMfaCode("");
    setMfaEnrollment({ factorId: enrollment.data.id, qrCode: enrollment.data.totp.qr_code, secret: enrollment.data.totp.secret });
  };

  const confirmMfaEnrollment = async (event) => {
    event.preventDefault();
    if (!mfaEnrollment || !/^\d{6}$/.test(mfaCode)) {
      setMfaError("Digite o código de 6 números do autenticador.");
      return;
    }
    setMfaLoading(true);
    setMfaError("");
    const challenge = await supabase.auth.mfa.challenge({ factorId: mfaEnrollment.factorId });
    const verification = challenge.error ? { error: challenge.error } : await supabase.auth.mfa.verify({
      factorId: mfaEnrollment.factorId,
      challengeId: challenge.data.id,
      code: mfaCode
    });
    if (verification.error) {
      setMfaLoading(false);
      setMfaError("Código inválido ou expirado. Gere um novo código e tente novamente.");
      return;
    }
    const { data: verifiedUser } = await supabase.auth.getUser();
    const profileUpdate = verifiedUser.user
      ? await supabase.from("profiles").update({ mfa_required: true, updated_at: new Date().toISOString() }).eq("user_id", verifiedUser.user.id)
      : { error: new Error("SESSION_EXPIRED") };
    setMfaLoading(false);
    if (profileUpdate.error) {
      await supabase.auth.mfa.unenroll({ factorId: mfaEnrollment.factorId }).catch(() => {});
      setNotice("A proteção não pôde ser vinculada aos seus dados e foi cancelada com segurança.");
      return;
    }
    setMfaEnrollment(null);
    setMfaCode("");
    setMfaEnabled(true);
    setProfile((current) => current ? { ...current, mfa_required: true } : current);
    setNotice("Verificação em duas etapas ativada. Seus dados agora exigem senha e autenticador.");
  };

  const disableMfa = async () => {
    if (!window.confirm("Desativar a verificação em duas etapas reduz a proteção da sua conta. Deseja continuar?")) return;
    setMfaLoading(true);
    const factors = await supabase.auth.mfa.listFactors();
    const verifiedFactor = factors.data?.totp?.find((factor) => factor.status === "verified");
    const { data: currentUser } = await supabase.auth.getUser();
    const profileUpdate = currentUser.user
      ? await supabase.from("profiles").update({ mfa_required: false, updated_at: new Date().toISOString() }).eq("user_id", currentUser.user.id)
      : { error: new Error("SESSION_EXPIRED") };
    const unenrollment = profileUpdate.error || !verifiedFactor
      ? { error: profileUpdate.error || new Error("FACTOR_NOT_FOUND") }
      : await supabase.auth.mfa.unenroll({ factorId: verifiedFactor.id });
    setMfaLoading(false);
    if (unenrollment.error) {
      setNotice("Não foi possível desativar a verificação. A proteção continua ativa.");
      return;
    }
    setMfaEnabled(false);
    setProfile((current) => current ? { ...current, mfa_required: false } : current);
    setNotice("Verificação em duas etapas desativada.");
  };

  const logout = async () => {
    const { error } = await supabase.auth.signOut({ scope: "global" });
    if (error) { setNotice("Não foi possível sair da conta. Tente novamente."); return; }
    setAuthenticated(false);
    setProfile(null);
    setOnboarded(false);
    setProfileLoaded(false);
    setProfileName("");
    setPublicView(Capacitor.isNativePlatform() ? "auth" : "landing");
  };

  const clearFinancialData = async (event) => {
    event.preventDefault();
    if (clearDataConfirmation !== "LIMPAR") {
      setNotice("Digite LIMPAR exatamente como aparece para confirmar.");
      return;
    }
    if (!window.confirm("Esta limpeza é permanente. Deseja realmente apagar todos os seus dados financeiros?")) return;
    setClearDataSaving(true);
    const { data, error } = await supabase.rpc("clear_user_financial_data", { p_confirmation: clearDataConfirmation });
    setClearDataSaving(false);
    if (error) { setNotice("Não foi possível limpar os dados. Nada foi removido parcialmente."); return; }
    setLiveData({ accounts: [], transactions: [], goals: [], obligations: [], imports: [], plans: [], installments: [], budgets: [], reconciliations: [], rules: [], savingsContributions: [] });
    setIncomeProfile(null);
    setIncomeForm({ employment_type: "clt", gross_salary: "", net_salary: "", payday: 5, workdays_per_month: 22, onsite_days_per_month: 22, outbound_fare: "", return_fare: "", meal_benefit_daily: "", food_benefit_monthly: "", other_benefits_monthly: "" });
    setMessages([{ from: "ai", text: "Seus dados financeiros foram limpos. Quando quiser, posso ajudar você a começar um novo controle." }]);
    setClearDataConfirmation("");
    setClearDataModal(false);
    setActive("Início");
    setDataVersion((version) => version + 1);
    setNotice(`${Number(data || 0)} registros financeiros foram removidos. Seu login e perfil continuam ativos.`);
  };

  const deleteUserAccount = async (event) => {
    event.preventDefault();
    if (deleteAccountConfirmation !== "EXCLUIR MINHA CONTA") {
      setNotice("Digite EXCLUIR MINHA CONTA exatamente como aparece.");
      return;
    }
    if (!deleteAccountPassword) {
      setNotice("Informe sua senha atual para confirmar sua identidade.");
      return;
    }
    setDeleteAccountSaving(true);
    try {
      const { data: userData, error: userError } = await supabase.auth.getUser();
      const userEmail = userData.user?.email;
      if (userError || !userEmail) throw new Error("SESSION_EXPIRED");
      const reauthentication = await supabase.auth.signInWithPassword({ email: userEmail, password: deleteAccountPassword });
      if (reauthentication.error) throw new Error("INVALID_PASSWORD");
      const { data, error } = await supabase.functions.invoke("delete-account", {
        body: { confirmation: deleteAccountConfirmation }
      });
      if (error || !data?.deleted) throw new Error("DELETE_FAILED");
      if (Capacitor.isNativePlatform()) {
        const pending = await LocalNotifications.getPending().catch(() => ({ notifications: [] }));
        const owned = pending.notifications.filter((item) => ["nexo", "konta"].includes(item.extra?.source));
        if (owned.length) await LocalNotifications.cancel({ notifications: owned.map(({ id }) => ({ id })) }).catch(() => {});
      }
      await supabase.auth.signOut({ scope: "local" }).catch(() => {});
      setDeleteAccountModal(false);
      setDeleteAccountConfirmation("");
      setDeleteAccountPassword("");
      setProfile(null);
      setOnboarded(false);
      setProfileLoaded(false);
      setAuthenticated(false);
      setAuthMode("login");
      setAuthMessage("Sua conta e seus dados foram excluídos permanentemente.");
    } catch (error) {
      if (error?.message === "INVALID_PASSWORD") setNotice("Senha atual incorreta. A conta não foi excluída.");
      else if (error?.message === "SESSION_EXPIRED") setNotice("Sua sessão expirou. Entre novamente antes de excluir a conta.");
      else setNotice("Não foi possível excluir a conta. Nenhuma nova tentativa será feita automaticamente.");
    } finally {
      setDeleteAccountSaving(false);
    }
  };

  const applyCategoryRulesToHistory = async () => {
    setApplyingCategoryRules(true);
    const { data, error } = await supabase.rpc("apply_category_rules");
    setApplyingCategoryRules(false);
    if (error) {
      setNotice("Não foi possível aplicar as regras aos lançamentos antigos.");
      return null;
    }
    const changed = Number(data || 0);
    setDataVersion((version) => version + 1);
    setNotice(changed ? `${changed} lançamentos antigos foram reorganizados.` : "Os lançamentos já estão organizados pelas regras atuais.");
    return changed;
  };

  const saveCategoryRule = async (event) => {
    event.preventDefault();
    const pattern = categoryRuleForm.pattern.trim();
    const category = categoryRuleForm.category.trim();
    if (pattern.length < 2 || !category) {
      setNotice("Informe pelo menos 2 caracteres e escolha uma categoria.");
      return;
    }
    setCategoryRuleSaving(true);
    const { data: userData } = await supabase.auth.getUser();
    const { error } = await supabase.from("category_rules").insert({
      user_id: userData.user?.id, pattern, category, priority: 100, active: true
    });
    if (error) {
      setCategoryRuleSaving(false);
      setNotice(error.code === "23505" ? "Já existe uma regra com esse texto." : "Não foi possível salvar a regra.");
      return;
    }
    setCategoryRuleForm({ pattern: "", category, applyPast: categoryRuleForm.applyPast });
    setDataVersion((version) => version + 1);
    if (categoryRuleForm.applyPast) await applyCategoryRulesToHistory();
    else setNotice("Regra salva. Ela será usada nos próximos lançamentos e extratos.");
    setCategoryRuleSaving(false);
  };

  const deleteCategoryRule = async (rule) => {
    if (!window.confirm(`Excluir a regra “${rule.pattern}”? As categorias já aplicadas serão preservadas.`)) return;
    const { error } = await supabase.from("category_rules").delete().eq("id", rule.id);
    if (error) {
      setNotice("Não foi possível excluir a regra.");
      return;
    }
    setDataVersion((version) => version + 1);
    setNotice("Regra excluída. Os lançamentos existentes não foram alterados.");
  };

  const importBankStatement = async (event) => {
    event.preventDefault();
    if (!importForm.file || !importForm.institution.trim() || !importForm.account.trim()) {
      setNotice("Escolha um arquivo e identifique o banco e a conta."); return;
    }
    const extension = importForm.file.name.split(".").pop()?.toLowerCase();
    if (!["csv", "ofx"].includes(extension)) { setNotice("Use um extrato no formato OFX ou CSV."); return; }
    setImporting(true);
    try {
      const fileBuffer = await importForm.file.arrayBuffer();
      const text = decodeBankFile(fileBuffer);
      const digest = await crypto.subtle.digest("SHA-256", fileBuffer);
      const fingerprint = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
      const rows = parseBankFile(text, extension, importForm.institution);
      if (!rows.length) throw new Error("Não encontrei data, descrição e valor válidos no arquivo.");
      if (!importPreview) {
        const matchedAccount = liveData.accounts.find((item) =>
          item.institution_name.toLowerCase() === importForm.institution.trim().toLowerCase()
          && item.account_label.toLowerCase() === importForm.account.trim().toLowerCase()
        );
        const previewPayload = prepareImportedTransactions(rows, matchedAccount?.id || "preview", extension, importForm.institution.trim(), importForm.account.trim(), liveData.rules);
        setImportPreview({ rows, fingerprint, extension, summary: summarizeBankImport(rows), inspection: inspectBankFile(text, extension, importForm.institution, rows), dedup: analyzeBankImport(previewPayload, liveData.transactions, matchedAccount?.id || null) });
        setNotice("Prévia pronta. Confira entradas, saídas e datas antes de confirmar.");
        return;
      }
      const { data: userData } = await supabase.auth.getUser();
      const user = userData.user;
      if (!user) throw new Error("Sua sessão expirou. Entre novamente.");
      const duplicate = await supabase.from("bank_imports").select("id").eq("file_fingerprint", fingerprint).maybeSingle();
      if (duplicate.data) throw new Error("Este mesmo extrato já foi importado.");
      let account = liveData.accounts.find((item) =>
        item.institution_name.toLowerCase() === importForm.institution.trim().toLowerCase()
        && item.account_label.toLowerCase() === importForm.account.trim().toLowerCase()
      );
      if (!account) {
        const created = await supabase.from("financial_accounts").insert({
          user_id: user.id, institution_name: importForm.institution.trim(), account_label: importForm.account.trim(),
          account_type: "checking", current_balance: 0, currency: "BRL", connection_status: "manual"
        }).select().single();
        if (created.error) throw created.error;
        account = created.data;
      }
      const payload = prepareImportedTransactions(
        rows, account.id, extension, importForm.institution.trim(), importForm.account.trim(), liveData.rules
      );
      const imported = await supabase.rpc("import_bank_transactions_without_duplicates", {
        p_account_id: account.id,
        p_transactions: payload
      });
      if (imported.error) throw imported.error;
      const importResult = Array.isArray(imported.data) ? imported.data[0] : imported.data;
      const importedRows = Number(importResult?.imported_rows || 0);
      const skippedRows = Number(importResult?.skipped_rows || 0);
      const organized = await supabase.rpc("organize_imported_bank_transfers");
      const organizedPairs = organized.error ? 0 : Number(organized.data || 0);
      const summary = importPreview.summary;
      const warnings = [
        ...(importPreview.inspection?.warnings || []),
        ...(skippedRows ? [`${skippedRows} possível(is) duplicidade(s) ignorada(s)`] : []),
        ...(organizedPairs ? [`${organizedPairs} transferência(s) interna(s) organizada(s)`] : [])
      ];
      const registered = await supabase.from("bank_imports").insert({
        user_id: user.id, account_id: account.id, file_type: extension, file_fingerprint: fingerprint,
        imported_rows: importedRows, skipped_rows: skippedRows,
        institution_name: importForm.institution.trim(), account_label: importForm.account.trim(),
        period_start: summary.firstDate.slice(0, 10), period_end: summary.lastDate.slice(0, 10),
        incoming_rows: summary.incomingCount, outgoing_rows: summary.outgoingCount,
        incoming_total: summary.incomingTotal, outgoing_total: summary.outgoingTotal,
        organized_transfer_pairs: organizedPairs, warnings
      });
      if (registered.error) throw registered.error;
      setImportForm({ institution: "", account: "", file: null });
      setImportPreview(null);
      setTransactionTool(null);
      setDataVersion((version) => version + 1);
      setNotice(`${importedRows} movimentações importadas${skippedRows ? ` e ${skippedRows} duplicadas ignoradas` : ""}${organizedPairs ? `; ${organizedPairs} transferências entre contas foram organizadas` : ""}. O arquivo original não foi armazenado.`);
    } catch (error) {
      window.reportKontaError?.("BANK_IMPORT_FAILED", "bank_import", { fileType: extension || "unknown", operation: "import" });
      setNotice(error?.message || "Não foi possível importar o extrato.");
    } finally { setImporting(false); }
  };

  const organizeImportedTransfers = async () => {
    setOrganizingImports(true);
    const { data, error } = await supabase.rpc("organize_imported_bank_transfers");
    setOrganizingImports(false);
    if (error) { setNotice("Não foi possível revisar as transferências importadas."); return; }
    setDataVersion((version) => version + 1);
    const pairs = Number(data || 0);
    setNotice(pairs ? `${pairs} transferências entre suas contas foram organizadas e retiradas de receitas e gastos.` : "Nenhum novo par seguro de transferência foi encontrado.");
  };

  const openPublicAuth = (mode) => {
    setAuthMode(mode);
    setAuthError("");
    setAuthMessage("");
    if (!Capacitor.isNativePlatform() && window.location.pathname !== "/") window.history.pushState({}, "", "/");
    setPublicView("auth");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const openLegalPage = (page) => {
    const path = page === "privacy" ? "/privacidade" : "/termos";
    if (publicView !== "privacy" && publicView !== "terms") setLegalReturnView(publicView);
    if (!Capacitor.isNativePlatform()) window.history.pushState({}, "", path);
    setPublicView(page);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const closeLegalPage = () => {
    if (!Capacitor.isNativePlatform()) window.history.pushState({}, "", "/");
    setPublicView(legalReturnView);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const createInstallmentPlan = async (event) => {
    event.preventDefault();
    const total = parseBrazilianNumber(installmentForm.total);
    const count = Number(installmentForm.count);
    if (!installmentForm.title.trim() || total <= 0 || count < 2 || !installmentForm.firstDueDate) {
      setNotice("Preencha nome, valor, quantidade e primeira data de vencimento."); return;
    }
    setInstallmentSaving(true);
    try {
      const { data: userData } = await supabase.auth.getUser();
      const user = userData.user;
      if (!user) throw new Error("Sua sessão expirou. Entre novamente.");
      const created = await supabase.from("installment_plans").insert({
        user_id: user.id, title: installmentForm.title.trim(), category: installmentForm.category.trim() || null,
        total_amount: total, total_installments: count, first_due_date: installmentForm.firstDueDate
      }).select().single();
      if (created.error) throw created.error;
      const totalCents = Math.round(total * 100);
      const baseCents = Math.floor(totalCents / count);
      const remainder = totalCents % count;
      const rows = Array.from({ length: count }, (_, index) => ({
        user_id: user.id, plan_id: created.data.id, installment_number: index + 1,
        due_date: monthlyDate(installmentForm.firstDueDate, index),
        amount: (baseCents + (index < remainder ? 1 : 0)) / 100
      }));
      const result = await supabase.from("installments").insert(rows);
      if (result.error) {
        await supabase.from("installment_plans").delete().eq("id", created.data.id);
        throw result.error;
      }
      setInstallmentForm({ title: "", category: "", total: "", count: 2, firstDueDate: "" });
      setDataVersion((version) => version + 1);
      setNotice("Parcelamento criado e salvo em tempo real.");
    } catch (error) {
      setNotice(error?.message || "Não foi possível criar o parcelamento.");
    } finally { setInstallmentSaving(false); }
  };

  const toggleInstallmentPaid = async (installment) => {
    const paid = installment.status === "paid";
    if (paid && !window.confirm("Desfazer o pagamento desta parcela? Ela voltará para pendente.")) return;
    setInstallmentPaymentSaving(installment.id);
    const result = await supabase.rpc("set_installment_payment_status", {
      p_installment_id: installment.id,
      p_paid: !paid
    });
    setInstallmentPaymentSaving(null);
    if (result.error) { setNotice("Não foi possível atualizar a parcela."); return; }
    setDataVersion((version) => version + 1);
    setNotice(paid ? "Pagamento desfeito. A parcela voltou para pendente." : "Parcela marcada como paga. Você pode desfazer se precisar.");
  };

  if (authMode === "reset") {
    return (
      <main className="auth-shell">
        <section className="auth-brand">
          <div className="auth-brand-inner">
            <div className="brand auth-logo"><span className="brand-mark"><img src="/konta-mark.png" alt=""/></span><span>konta</span></div>
            <span className="auth-kicker"><ShieldCheck size={16}/> Recuperação protegida</span>
            <h1>Crie uma nova senha.</h1>
            <p>Use uma senha exclusiva para manter seus dados financeiros protegidos.</p>
          </div>
        </section>
        <section className="auth-form-wrap">
          <form className="auth-form" onSubmit={updatePassword}>
            <p className="eyebrow">NOVA SENHA</p>
            <h2>Recupere seu acesso</h2>
            <label>Nova senha</label>
            <div className="field"><LockKeyhole size={18}/><input type="password" value={newPassword} onChange={e=>setNewPassword(e.target.value)} placeholder="Mínimo de 6 caracteres" autoComplete="new-password"/></div>
            {authError && <div className="auth-error">{authError}</div>}
            <button className="auth-submit" type="submit" disabled={authLoading}>{authLoading ? "Salvando..." : "Salvar nova senha"}</button>
          </form>
        </section>
      </main>
    );
  }

  if (mfaChallengeRequired) {
    return (
      <main className="auth-shell">
        <section className="auth-brand">
          <div className="auth-brand-inner">
            <div className="brand auth-logo"><span className="brand-mark"><img src="/konta-mark.png" alt=""/></span><span>konta</span></div>
            <span className="auth-kicker"><Fingerprint size={16}/> Segunda etapa de segurança</span>
            <h1>Confirme que é você.</h1>
            <p>Sua senha foi aceita. Seus dados continuam bloqueados até a confirmação pelo aplicativo autenticador.</p>
          </div>
        </section>
        <section className="auth-form-wrap">
          <form className="auth-form" onSubmit={verifyMfaLogin}>
            <p className="eyebrow">VERIFICAÇÃO EM DUAS ETAPAS</p>
            <h2>Digite o código temporário</h2>
            <p className="auth-subtitle">Abra seu autenticador e informe o código de 6 números.</p>
            <label>Código de segurança</label>
            <div className="field"><LockKeyhole size={18}/><input inputMode="numeric" autoComplete="one-time-code" maxLength="6" value={mfaCode} onChange={(event)=>setMfaCode(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="000000"/></div>
            {mfaError && <div className="auth-error">{mfaError}</div>}
            <button className="auth-submit" disabled={mfaLoading}>{mfaLoading ? "Verificando…" : "Liberar meus dados"}</button>
            <button className="mfa-cancel" type="button" onClick={async()=>{await supabase.auth.signOut({scope:"global"});setMfaChallengeRequired(false);setPublicView(Capacitor.isNativePlatform()?"auth":"landing");}}>Cancelar e sair</button>
          </form>
        </section>
      </main>
    );
  }

  if (!authenticated && (publicView === "privacy" || publicView === "terms")) {
    const privacy = publicView === "privacy";
    return <main className="legal-shell">
      <nav className="legal-nav"><button className="lp-brand" onClick={closeLegalPage}><span><img src="/konta-mark.png" alt=""/></span><b>konta</b></button><button className="legal-back" onClick={closeLegalPage}>← Voltar</button></nav>
      <article className="legal-document">
        <p className="eyebrow">DOCUMENTO PÚBLICO</p>
        <h1>{privacy ? "Política de Privacidade" : "Termos de Uso"}</h1>
        <p className="legal-updated">Versão atualizada em {LEGAL_VERSION}.</p>
        {privacy ? <>
          <section><h2>1. Sobre esta política</h2><p>Esta política explica como a Konta trata informações quando você cria uma conta e usa os recursos de organização financeira. A Konta é uma ferramenta de finanças pessoais e não é banco, instituição de pagamento, consultoria de investimentos ou participante do Open Finance.</p></section>
          <section><h2>2. Dados tratados</h2><p>Tratamos dados de cadastro e autenticação, como e-mail e identificadores técnicos de sessão; perfil escolhido pelo usuário; contas financeiras cadastradas manualmente; transações, categorias, parcelas, assinaturas, metas, orçamentos e informações de renda; preferências do aplicativo; registros técnicos necessários para segurança e funcionamento.</p></section>
          <section><h2>3. Importação de extratos</h2><p>Arquivos CSV e OFX são processados para extrair e normalizar data, descrição, valor, instituição e conta. O aplicativo não solicita senha bancária. O arquivo original não é mantido pela Konta após o processamento normal no dispositivo; os lançamentos confirmados são armazenados na conta do usuário.</p></section>
          <section><h2>4. Inteligência artificial</h2><p>O chat usa o Google Gemini somente após consentimento específico. Para responder, a Konta pode enviar ao provedor a pergunta, mensagens recentes e o contexto financeiro estritamente necessário. O conteúdo enviado fica sujeito também aos termos e à política do Google. Não envie senhas, documentos, números completos de cartão ou outros segredos pelo chat.</p></section>
          <section><h2>5. Finalidades e bases</h2><p>Os dados são usados para autenticar o usuário, entregar os recursos solicitados, sincronizar registros, calcular relatórios e projeções, prevenir abuso, manter segurança e cumprir obrigações legais. O consentimento é usado quando exigido, inclusive para o envio de contexto ao serviço de IA.</p></section>
          <section><h2>6. Operadores e armazenamento</h2><p>O Supabase fornece autenticação, banco de dados e funções de servidor. A Vercel hospeda a aplicação web. O Google processa as solicitações enviadas ao Gemini. Esses fornecedores podem processar dados fora do Brasil conforme seus contratos e mecanismos legais aplicáveis.</p></section>
          <section><h2>7. Segurança e limites</h2><p>A comunicação usa HTTPS/TLS e o banco aplica isolamento de registros por usuário. A Konta não afirma oferecer criptografia ponta a ponta nem criptografia individual de todos os campos financeiros. Nenhum sistema é invulnerável; mantenha sua senha protegida e ative a verificação em duas etapas quando disponível.</p></section>
          <section><h2>8. Retenção, controle e direitos</h2><p>Os registros permanecem enquanto a conta estiver ativa ou pelo prazo necessário às finalidades informadas e obrigações legais. No perfil, você pode corrigir informações, limpar dados e solicitar a exclusão da conta. Também pode revogar o consentimento da IA. Algumas cópias residuais podem permanecer temporariamente em backups técnicos.</p></section>
          <section><h2>9. Crianças e alterações</h2><p>A Konta não foi projetada para menores de 18 anos. Esta política pode mudar para refletir melhorias, novos fornecedores ou exigências legais; alterações relevantes serão informadas no aplicativo e terão nova data de versão.</p></section>
        </> : <>
          <section><h2>1. Aceitação e finalidade</h2><p>Ao criar uma conta, você concorda com estes Termos e com a Política de Privacidade. A Konta oferece ferramentas de registro, importação, organização, relatório, simulação e assistência por inteligência artificial para finanças pessoais.</p></section>
          <section><h2>2. O que a Konta não é</h2><p>A Konta não movimenta dinheiro, não acessa contas por Open Finance, não armazena senhas bancárias e não substitui orientação contábil, jurídica, tributária ou de investimentos. Cálculos, previsões e respostas da IA são estimativas baseadas nos dados fornecidos pelo usuário.</p></section>
          <section><h2>3. Conta e segurança</h2><p>Você deve fornecer informações corretas, proteger sua senha, manter acesso ao e-mail cadastrado e comunicar qualquer uso não autorizado. A conta é pessoal e não deve ser compartilhada. Podemos limitar sessões ou acessos quando houver risco de fraude ou abuso.</p></section>
          <section><h2>4. Responsabilidade pelos dados</h2><p>Você é responsável por revisar lançamentos importados ou criados pelo chat, categorias, saldos, vencimentos e simulações antes de tomar decisões. A Konta pode identificar duplicidades, mas não garante que todo arquivo bancário será interpretado sem erros.</p></section>
          <section><h2>5. Uso permitido</h2><p>É proibido tentar acessar dados de terceiros, contornar controles de segurança, explorar falhas, sobrecarregar o serviço, usar automação abusiva ou inserir conteúdo ilegal. O acesso pode ser suspenso para proteger usuários e a infraestrutura.</p></section>
          <section><h2>6. Inteligência artificial</h2><p>As respostas da Konta podem conter imprecisões. A IA não toma decisões nem executa transações bancárias. O usuário deve confirmar valores e consequências. O envio de contexto financeiro ao Gemini depende de consentimento revogável.</p></section>
          <section><h2>7. Disponibilidade e preço</h2><p>O serviço está em acesso antecipado e atualmente não realiza cobranças. Recursos podem mudar, ficar temporariamente indisponíveis ou receber limites técnicos. Qualquer plano pago futuro será apresentado previamente e dependerá de contratação expressa.</p></section>
          <section><h2>8. Exclusão e encerramento</h2><p>Você pode limpar seus registros ou excluir a conta pelo perfil. O acesso poderá ser encerrado em caso de violação destes Termos, risco à segurança ou descontinuação do serviço, respeitados os direitos aplicáveis.</p></section>
          <section><h2>9. Limitação e legislação</h2><p>Na extensão permitida pela lei, a Konta não responde por decisões financeiras tomadas exclusivamente com base em estimativas, falhas de arquivos fornecidos pelo usuário ou indisponibilidade de terceiros. Aplicam-se as leis brasileiras, inclusive o Código de Defesa do Consumidor e a Lei Geral de Proteção de Dados quando cabíveis.</p></section>
        </>}
        <div className="legal-actions"><button onClick={()=>openLegalPage(privacy ? "terms" : "privacy")}>{privacy ? "Ler Termos de Uso" : "Ler Política de Privacidade"}</button><button onClick={()=>openPublicAuth("signup")}>Criar conta</button></div>
      </article>
    </main>;
  }

  if (!authenticated && !Capacitor.isNativePlatform() && publicView === "landing") {
    return <main className="landing-shell landing-premium">
      <nav className="lp-nav">
        <button className="lp-brand" onClick={()=>window.scrollTo({top:0,behavior:"smooth"})} aria-label="Konta — início"><span><img src="/konta-mark.png" alt=""/></span><b>konta</b></button>
        <div className="lp-links"><a href="#recursos">Recursos</a><a href="#como-funciona">Como funciona</a><a href="#seguranca">Segurança</a><a href="#planos">Planos</a></div>
        <div className="lp-actions"><button className="lp-install-link" onClick={()=>setIosInstallGuide(true)} aria-label="Instalar a Konta no iPhone" title="Instalar no iPhone"><Download size={18}/></button><button className="lp-theme" onClick={()=>setTheme(theme === "dark" ? "light" : "dark")} aria-label={theme === "dark" ? "Ativar modo claro" : "Ativar modo noturno"}>{theme === "dark" ? <Sun size={18}/> : <Moon size={18}/>}</button><button className="lp-login" onClick={()=>openPublicAuth("login")}>Entrar</button><button className="lp-primary lp-nav-cta" onClick={()=>openPublicAuth("signup")}>Criar conta <ArrowUpRight size={16}/></button></div>
      </nav>

      {iosInstallGuide && <div className="modal-overlay ios-install-overlay" role="dialog" aria-modal="true" aria-labelledby="ios-install-title" onClick={()=>setIosInstallGuide(false)}><section className="connect-modal ios-install-card" onClick={event=>event.stopPropagation()}><button className="modal-close" type="button" onClick={()=>setIosInstallGuide(false)} aria-label="Fechar"><X size={18}/></button><div className="ios-install-icon"><img src="/konta-icon.png" alt=""/></div><span className="lp-kicker"><i/> APP PARA IPHONE</span><h2 id="ios-install-title">Instale a Konta sem pagar nada</h2><p className="modal-copy">Abra este link no <b>Safari</b>. Depois, conclua em três passos:</p><ol className="ios-install-steps"><li><span>1</span><p>Toque no botão <b>Compartilhar</b> do Safari.</p></li><li><span>2</span><p>Escolha <b>Adicionar à Tela de Início</b>.</p></li><li><span>3</span><p>Ative <b>Abrir como App da Web</b> e toque em <b>Adicionar</b>.</p></li></ol><p className="ios-install-note"><ShieldCheck size={16}/> O login e seus dados continuam sincronizados com a mesma conta.</p><button className="auth-submit" type="button" onClick={()=>setIosInstallGuide(false)}>Entendi, vou instalar</button></section></div>}

      <div className="ecosystem-bar"><span>KONTA / UM PRODUTO VISTALL</span><a href={VISTALL_URL} target="_blank" rel="noopener noreferrer">Conheça a Vistall <ArrowUpRight size={14}/></a></div>
      <section className="lp-hero">
        <div className="lp-hero-copy"><span className="lp-kicker"><i/> CONTROLE FINANCEIRO, SEM RUÍDO</span><h1>Dinheiro organizado.<br/><em>Decisões mais leves.</em></h1><p>Registre, importe e entenda sua vida financeira em um só lugar. A Konta transforma seus próprios dados em uma visão clara do presente e do que vem depois.</p><div className="lp-cta"><button className="lp-primary" onClick={()=>openPublicAuth("signup")}>Começar gratuitamente <ArrowUpRight size={18}/></button><button className="lp-secondary" onClick={()=>document.querySelector("#recursos")?.scrollIntoView({behavior:"smooth"})}>Conhecer a Konta <ChevronDown size={17}/></button></div><div className="lp-trust"><span><ShieldCheck size={16}/> Acesso com MFA</span><span><LockKeyhole size={16}/> Dados isolados por usuário</span><span><EyeOff size={16}/> Sem senha bancária</span></div></div>
        <div className="lp-demo" aria-label="Exemplo ilustrativo do painel da Konta"><div className="lp-demo-top"><div className="lp-demo-brand"><img src="/konta-mark.png" alt=""/><b>konta</b></div><span>Exemplo ilustrativo</span><div className="lp-demo-avatar">EL</div></div><div className="lp-demo-body"><div className="lp-demo-heading"><span><small>VISÃO DO MÊS</small><b>Olá, Eduardo</b></span><button><Bell size={16}/></button></div><article className="lp-balance-card"><small>SALDO ATUAL CADASTRADO</small><strong>R$ 4.280,40</strong><span><TrendingUp size={14}/> R$ 1.120 livres após compromissos</span><div className="lp-bars"><i/><i/><i/><i/><i/><i/><i/></div><div className="lp-months"><span>FEV</span><span>MAR</span><span>ABR</span><span>MAI</span><span>JUN</span><span>JUL</span><span>AGO</span></div></article><div className="lp-demo-grid"><article className="lp-activity"><div><small>MOVIMENTAÇÕES</small><b>Recentes</b></div><ul><li><span className="lp-income"><ArrowDownLeft size={15}/></span><p><b>Salário</b><small>Recebimento</small></p><strong>+ R$ 3.200</strong></li><li><span><CreditCard size={15}/></span><p><b>Mercado</b><small>Alimentação</small></p><strong>− R$ 184,90</strong></li><li><span><CalendarRange size={15}/></span><p><b>Internet</b><small>Assinatura mensal</small></p><strong>− R$ 99,90</strong></li></ul></article><article className="lp-chat"><div className="lp-chat-title"><span><img src="/konta-mark.png" alt=""/></span><p><b>Konta</b><small>Assistente financeira</small></p></div><div className="lp-question">E se eu gastar R$ 600 agora?</div><div className="lp-answer">Depois da compra e dos compromissos, seu saldo projetado seria <b>R$ 520,40.</b></div><small>Baseado nos dados cadastrados</small></article></div></div></div>
      </section>

      <section className="lp-capability"><span>UMA ROTINA FINANCEIRA COMPLETA</span><div><b>Entradas e saídas</b><i/><b>Parcelas</b><i/><b>Assinaturas</b><i/><b>Metas</b><i/><b>IA com consentimento</b></div></section>

      <section className="lp-section" id="recursos"><header className="lp-section-head"><div><span className="lp-kicker"><i/> FEITA PARA A VIDA REAL</span><h2>Do extrato à decisão,<br/>sem perder o contexto.</h2></div><p>Não é só um lugar para anotar gastos. É uma estrutura para entender o mês, corrigir registros e planejar antes de comprar.</p></header><div className="lp-bento"><article className="lp-bento-wide"><span className="lp-number">01</span><div className="lp-icon"><LayoutGrid size={23}/></div><h3>Veja o mês inteiro</h3><p>Saldo atual, entradas, saídas e compromissos futuros reunidos em uma leitura direta.</p><div className="lp-mini-report"><span><i className="food"/>Alimentação <b>38%</b></span><span><i className="bills"/>Contas <b>31%</b></span><span><i className="other"/>Outros <b>31%</b></span></div></article><article className="lp-bento-chat"><span className="lp-number">02</span><div className="lp-icon"><MessageCircle size={23}/></div><h3>Pergunte antes de gastar</h3><p>Simule compras à vista ou parceladas considerando saldo e despesas mensais cadastradas.</p><div className="lp-dialog"><span>Quanto sobra se eu parcelar em 4x?</span><b>A Konta calcula o impacto mês a mês.</b></div></article><article><span className="lp-number">03</span><div className="lp-icon"><FileUp size={23}/></div><h3>Importe sem bagunçar</h3><p>Arquivos OFX e CSV são organizados por conta, com detecção de possíveis duplicidades e transferências internas.</p></article><article><span className="lp-number">04</span><div className="lp-icon"><Target size={23}/></div><h3>Metas que acompanham você</h3><p>Crie objetivos, atualize o progresso e entenda quanto precisa guardar para chegar lá.</p></article></div></section>

      <section className="lp-process" id="como-funciona"><div className="lp-process-copy"><span className="lp-kicker"><i/> COMO FUNCIONA</span><h2>Você registra.<br/>A Konta conecta os pontos.</h2><p>Controle manual quando quiser, importação quando precisar e inteligência para transformar registros em próximos passos.</p></div><ol><li><span>01</span><div><b>Traga sua realidade</b><p>Cadastre renda e gastos ou importe extratos bancários em OFX e CSV.</p></div></li><li><span>02</span><div><b>Revise e organize</b><p>Edite, exclua, desfaça ações e mantenha contas e categorias consistentes.</p></div></li><li><span>03</span><div><b>Decida com contexto</b><p>Consulte relatórios, acompanhe compromissos e simule cenários no chat.</p></div></li></ol></section>

      <section className="lp-security" id="seguranca"><div className="lp-security-copy"><span className="lp-kicker lp-kicker-light"><i/> SEGURANÇA SEM LETRAS MIÚDAS</span><h2>Proteção real.<br/>Promessas honestas.</h2><p>A Konta protege a comunicação e separa os dados de cada conta. Não prometemos criptografia ponta a ponta ou proteção que o produto ainda não implementa.</p><button className="lp-security-link" onClick={()=>openPublicAuth("signup")}>Criar uma conta protegida <ArrowUpRight size={17}/></button></div><div className="lp-security-grid"><article><ShieldCheck size={22}/><b>HTTPS/TLS</b><p>Protege os dados durante a comunicação com o serviço.</p></article><article><Fingerprint size={22}/><b>MFA por aplicativo</b><p>Uma segunda etapa de acesso usando código TOTP.</p></article><article><LockKeyhole size={22}/><b>Isolamento por usuário</b><p>Políticas de banco restringem cada registro ao seu dono.</p></article><article><Trash2 size={22}/><b>Controle dos dados</b><p>Opções para limpar informações ou excluir a conta.</p></article></div></section>

      <section className="lp-plan" id="planos"><div><span className="lp-kicker"><i/> ACESSO ANTECIPADO</span><h2>Use agora. Decidiremos os planos com transparência.</h2><p>A Konta ainda não realiza cobranças. Se uma assinatura for criada no futuro, preço e benefícios serão apresentados antes de qualquer contratação.</p></div><aside><span>DISPONÍVEL HOJE</span><h3>Conta pessoal</h3><strong>R$ 0 <small>neste momento</small></strong><ul><li><CheckCircle2 size={16}/> Dashboard e relatórios</li><li><CheckCircle2 size={16}/> Importação OFX e CSV</li><li><CheckCircle2 size={16}/> Chat com IA mediante consentimento</li><li><CheckCircle2 size={16}/> Metas, parcelas e assinaturas</li></ul><button className="lp-primary" onClick={()=>openPublicAuth("signup")}>Criar minha conta <ArrowUpRight size={18}/></button><small>Sem cartão. Nenhuma cobrança ativa.</small></aside></section>
      <section className="lp-final"><div className="lp-brand lp-brand-light"><span><img src="/konta-mark.png" alt=""/></span><b>konta</b></div><h2>Seu próximo mês começa<br/>com uma visão mais clara.</h2><p>Comece com o que você já sabe. Organize o restante no seu ritmo.</p><button onClick={()=>openPublicAuth("signup")}>Começar gratuitamente <ArrowUpRight size={18}/></button></section>
      <footer className="lp-footer"><div className="lp-brand"><span><img src="/konta-mark.png" alt=""/></span><b>konta</b></div><p>Organização financeira pessoal com inteligência e privacidade.</p><div><button onClick={()=>openLegalPage("privacy")}>Privacidade</button><button onClick={()=>openLegalPage("terms")}>Termos</button><button onClick={()=>openPublicAuth("login")}>Entrar</button><button onClick={()=>openPublicAuth("signup")}>Criar conta</button></div></footer>
    </main>;
  }

  if (false && !authenticated && !Capacitor.isNativePlatform() && publicView === "landing") {
    const landingFeatures = [
      { icon: MessageCircle, title: "Converse com a Konta", text: "Pergunte quanto gastou, simule uma compra ou registre uma movimentação usando linguagem natural." },
      { icon: FileUp, title: "Importe seus extratos", text: "Organize arquivos OFX e CSV por banco e conta, com proteção contra lançamentos duplicados." },
      { icon: CalendarRange, title: "Antecipe compromissos", text: "Acompanhe parcelas, assinaturas, vencimentos e o impacto deles nos próximos meses." },
      { icon: Target, title: "Transforme planos em metas", text: "Defina objetivos financeiros e acompanhe o progresso com base no que você realmente registra." }
    ];
    return <main className="landing-shell">
      <nav className="landing-nav">
        <button className="landing-brand" onClick={()=>window.scrollTo({top:0,behavior:"smooth"})} aria-label="Konta — início"><span className="brand-mark"><img src="/konta-mark.png" alt=""/></span><b>konta</b></button>
        <div className="landing-links"><a href="#recursos">Recursos</a><a href="#como-funciona">Como funciona</a><a href="#seguranca">Segurança</a><a href="#futuro">Planos</a></div>
        <div className="landing-actions"><button className="landing-theme" onClick={()=>setTheme(theme === "dark" ? "light" : "dark")} aria-label={theme === "dark" ? "Ativar modo claro" : "Ativar modo noturno"}>{theme === "dark" ? <Sun size={18}/> : <Moon size={18}/>}</button><button className="landing-login" onClick={()=>openPublicAuth("login")}>Entrar</button><button className="landing-signup" onClick={()=>openPublicAuth("signup")}>Criar conta</button></div>
      </nav>

      <section className="landing-hero">
        <div className="landing-hero-copy">
          <span className="landing-pill"><Sparkles size={15}/> Finanças pessoais com clareza e IA</span>
          <h1>Seu dinheiro faz mais sentido quando tudo se conecta.</h1>
          <p>A Konta reúne o que você registra, organiza sua rotina financeira e transforma números em respostas simples para ajudar nas decisões do dia a dia.</p>
          <div className="landing-cta"><button onClick={()=>openPublicAuth("signup")}>Começar gratuitamente <ChevronRight size={18}/></button><button onClick={()=>openPublicAuth("login")}>Já tenho uma conta</button></div>
          <div className="landing-assurances"><span><ShieldCheck size={15}/> Dados separados por usuário</span><span><LockKeyhole size={15}/> Nenhuma senha bancária armazenada</span></div>
        </div>
        <div className="landing-product" aria-label="Apresentação das funções da Konta">
          <div className="product-window-head"><span/><span/><span/><b>Visão financeira organizada</b></div>
          <div className="product-window-body">
            <article className="product-balance"><small>ENTENDA O AGORA</small><h2>Entradas, saídas e compromissos</h2><p>Uma visão clara do que aconteceu e do que ainda vem pela frente.</p><div><span>Recebimentos</span><i/><span>Gastos</span><i className="expense"/><span>Planejado</span><i className="planned"/></div></article>
            <article className="product-ai"><div><img src="/konta-mark.png" alt=""/></div><span><small>KONTA IA</small><b>“E se eu parcelar esta compra?”</b><p>Simulações usam seu saldo cadastrado e seus compromissos mensais.</p></span></article>
            <div className="product-mini-grid"><article><Wallet size={19}/><b>Contas organizadas</b><small>Banco e conta identificados</small></article><article><CalendarRange size={19}/><b>Próximos meses</b><small>Parcelas e assinaturas</small></article></div>
          </div>
        </div>
      </section>

      <section className="landing-proof"><span>CONTROLE FINANCEIRO SEM COMPLICAÇÃO</span><div><b>Registre</b><i/> <b>Organize</b><i/> <b>Entenda</b><i/> <b>Planeje</b></div></section>

      <section className="landing-section" id="recursos">
        <div className="landing-section-head"><p>RECURSOS ESSENCIAIS</p><h2>Mais do que anotar gastos.<br/>Uma visão completa da sua rotina.</h2><span>As ferramentas trabalham juntas para você não precisar montar seu controle em vários lugares.</span></div>
        <div className="landing-feature-grid">{landingFeatures.map(({icon:Icon,title,text}, index)=><article key={title}><span>0{index+1}</span><div><Icon size={22}/></div><h3>{title}</h3><p>{text}</p></article>)}</div>
      </section>

      <section className="landing-how" id="como-funciona">
        <div><p>DO REGISTRO À DECISÃO</p><h2>Uma rotina simples para enxergar melhor.</h2><span>Você mantém o controle. A Konta organiza e explica.</span></div>
        <ol><li><span>1</span><div><b>Cadastre ou importe</b><p>Adicione recebimentos, gastos, contas e extratos bancários.</p></div></li><li><span>2</span><div><b>A Konta organiza</b><p>Categorias, transferências internas, parcelas e recorrências ficam conectadas.</p></div></li><li><span>3</span><div><b>Pergunte e planeje</b><p>Consulte seus dados e simule decisões antes de comprometer seu orçamento.</p></div></li></ol>
      </section>

      <section className="landing-security" id="seguranca">
        <div className="landing-security-icon"><ShieldCheck size={35}/></div><div><p>PRIVACIDADE COMO BASE</p><h2>Seus dados financeiros continuam sendo seus.</h2><span>Login protegido, acesso individual aos registros e exclusão definitiva da conta pelo próprio aplicativo.</span></div><ul><li><CheckCircle2 size={17}/> Tráfego protegido por HTTPS/TLS</li><li><CheckCircle2 size={17}/> Dados isolados por usuário</li><li><CheckCircle2 size={17}/> Extrato original não armazenado</li><li><CheckCircle2 size={17}/> Controle para limpar ou excluir</li></ul>
      </section>

      <section className="landing-future" id="futuro">
        <div><span>ACESSO ANTECIPADO</span><h2>Comece agora. A assinatura vem depois, com calma e transparência.</h2><p>A Konta ainda não realiza cobranças. Estamos preparando a base para futuros planos e benefícios, que serão definidos e apresentados antes de qualquer assinatura.</p></div><aside><small>DISPONÍVEL AGORA</small><h3>Conta pessoal Konta</h3><ul><li><CheckCircle2 size={16}/> Dashboard e relatórios</li><li><CheckCircle2 size={16}/> Importação de extratos</li><li><CheckCircle2 size={16}/> Chat com IA</li><li><CheckCircle2 size={16}/> Metas, parcelas e assinaturas</li></ul><button onClick={()=>openPublicAuth("signup")}>Criar minha conta <ChevronRight size={17}/></button><p>Nenhuma cobrança ativa neste momento.</p></aside>
      </section>

      <section className="landing-final"><img src="/konta-mark.png" alt=""/><p>COMECE PELO QUE VOCÊ JÁ SABE</p><h2>Clareza financeira começa com o primeiro registro.</h2><button onClick={()=>openPublicAuth("signup")}>Experimentar a Konta <ChevronRight size={18}/></button></section>
      <footer className="landing-footer"><div className="landing-brand"><span className="brand-mark"><img src="/konta-mark.png" alt=""/></span><b>konta</b></div><p>Organização financeira pessoal com inteligência e privacidade.</p><div><button onClick={()=>openPublicAuth("login")}>Entrar</button><button onClick={()=>openPublicAuth("signup")}>Criar conta</button></div></footer>
    </main>;
  }

  if (!authenticated) {
    return (
      <main className="auth-shell">
        <section className="auth-brand">
          <div className="auth-brand-inner">
            <div className="brand auth-logo"><span className="brand-mark"><img src="/konta-mark.png" alt=""/></span><span>konta</span></div>
            <a className="auth-vistall" href={VISTALL_URL} target="_blank" rel="noopener noreferrer">Um produto Vistall <ArrowUpRight size={14}/></a><span className="auth-kicker"><ShieldCheck size={16}/> Segurança desde o primeiro acesso</span>
            <h1>Seu dinheiro.<br/>Sob seu controle.</h1>
            <p>Renda, benefícios e inteligência artificial para organizar sua vida financeira com privacidade.</p>
            <div className="security-points">
              <span><LockKeyhole size={17}/> Comunicação protegida por HTTPS/TLS</span>
              <span><Fingerprint size={17}/> Sessão protegida neste aparelho</span>
              <span><EyeOff size={17}/> Nenhuma senha bancária armazenada</span>
            </div>
          </div>
        </section>
        <section className="auth-form-wrap">
          <form className="auth-form" onSubmit={authenticate}>
            {!Capacitor.isNativePlatform() && <button type="button" className="back-to-landing" onClick={()=>setPublicView("landing")}>← Voltar para apresentação</button>}
            <div className="mobile-auth-logo"><span className="brand-mark"><img src="/konta-mark.png" alt=""/></span><b>konta</b></div>
            <p className="eyebrow">{authMode === "login" ? "BOAS-VINDAS DE VOLTA" : authMode === "recovery" ? "RECUPERE SEU ACESSO" : "COMECE AGORA"}</p>
            <h2>{authMode === "login" ? "Entre na sua conta" : authMode === "recovery" ? "Esqueceu sua senha?" : "Crie sua conta"}</h2>
            <p className="auth-subtitle">{authMode === "login" ? "Acesse sua vida financeira em um só lugar." : authMode === "recovery" ? "Enviaremos um link seguro para o seu e-mail." : "Leva menos de dois minutos."}</p>
            <label>E-mail</label>
            <div className="field"><Mail size={18}/><input type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="voce@email.com" autoComplete="email"/></div>
            {authMode !== "recovery" && <>
              <div className="password-row"><label>Senha</label>{authMode === "login" && <button type="button" onClick={()=>{setAuthMode("recovery");setAuthError("")}}>Esqueci minha senha</button>}</div>
              <div className="field"><LockKeyhole size={18}/><input type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder={authMode === "signup" ? "Mínimo de 6 caracteres" : "Sua senha"} autoComplete={authMode === "login" ? "current-password" : "new-password"}/></div>
            </>}
            {authError && <div className="auth-error">{authError}</div>}
            {authMessage && <div className="auth-message">{authMessage}</div>}
            {authMode === "signup" && <label className="legal-consent"><input type="checkbox" checked={legalAccepted} onChange={event=>setLegalAccepted(event.target.checked)}/><span>Li e aceito os <button type="button" onClick={()=>openLegalPage("terms")}>Termos de Uso</button> e a <button type="button" onClick={()=>openLegalPage("privacy")}>Política de Privacidade</button>.</span></label>}
            <button className="auth-submit" type="submit" disabled={authLoading}>{authLoading ? "Validando..." : authMode === "login" ? "Entrar com segurança" : authMode === "recovery" ? "Enviar link de recuperação" : "Criar conta segura"}</button>
            <div className="auth-divider"><span>ou</span></div>
            <p className="switch-auth">{authMode === "login" ? "Ainda não tem uma conta?" : "Já possui uma conta?"} <button type="button" onClick={()=>{setAuthMode(authMode === "login" ? "signup" : "login");setAuthError("")}}>{authMode === "login" ? "Criar conta" : "Entrar"}</button></p>
            <small className="privacy-note"><ShieldCheck size={13}/> O acesso só é liberado após uma sessão válida do Supabase Auth.</small>
          </form>
        </section>
      </main>
    );
  }

  if (authenticated && !profileLoaded) {
    return <main className="profile-loading"><div className="brand"><span className="brand-mark"><img src="/konta-mark.png" alt=""/></span><span>konta</span></div><span className="loading-spinner"/><p>Carregando seu perfil protegido...</p><button onClick={logout}>Sair da conta</button></main>;
  }

  if (!onboarded) {
    const features = [
      { icon: MessageCircle, color: "green", title: "Seu dinheiro fala a sua língua", text: "Converse naturalmente com a Konta. Ela transforma suas perguntas em respostas claras, números e próximos passos." },
      { icon: Landmark, color: "blue", title: "Sua rotina financeira organizada", text: "Cadastre sua renda, benefícios, contas e extratos. A Konta organiza tudo para você entender quanto entra, quanto sai e quanto pode guardar." },
      { icon: CalendarRange, color: "orange", title: "Menos surpresas no fim do mês", text: "Antecipe compromissos, reconheça gastos recorrentes e identifique movimentações incomuns antes que elas atrapalhem seus planos." },
      { icon: Target, color: "purple", title: "Planos que viram progresso", text: "Conte onde você quer chegar. A Konta calcula o caminho, acompanha cada avanço e ajuda a ajustar o ritmo quando a vida mudar." }
    ];
    return (
      <main className="onboarding">
        <header className="onboarding-header">
          <div className="mobile-auth-logo onboarding-logo"><span className="brand-mark"><img src="/konta-mark.png" alt=""/></span><b>konta</b></div>
          <div className="onboarding-header-actions"><span><ShieldCheck size={15}/> Seus dados continuam sob seu controle</span><button onClick={logout}><LockKeyhole size={15}/> Sair da conta</button></div>
        </header>
        <section className="onboarding-hero">
          <p className="eyebrow">CLAREZA PARA ESCOLHER MELHOR</p>
          <h1>Enxergue seu presente.<br/>Construa o que vem depois.</h1>
          <p className="onboarding-subtitle">A Konta reúne os dados que você cadastrar e transforma registros reais em decisões práticas pelo chat do aplicativo.</p>
        </section>
        <section className="feature-grid">
          {features.map(({icon: Icon, color, title, text}, index) => (
            <article className="feature-card" key={title}>
              <div className={`feature-icon ${color}`}><Icon size={23}/></div><span>0{index + 1}</span>
              <h2>{title}</h2><p>{text}</p>
            </article>
          ))}
        </section>
        <section className="onboarding-actions">
          <label className="profile-name-field">Como você quer ser chamado?
            <input value={profileName} onChange={(event)=>setProfileName(event.target.value)} placeholder="Seu nome" maxLength="120"/>
          </label>
          <button onClick={saveUserProfile} disabled={profileSaving}>{profileSaving ? "Salvando perfil..." : "Criar meu perfil"} <ChevronRight size={18}/></button>
          <small>Você escolhe quais informações cadastrar e pode apagar seus dados quando quiser.</small>
        </section>
      </main>
    );
  }

  const now = new Date();
  const effectiveTransactions = liveData.transactions.filter((entry) =>
    entry.status !== "cancelled" && entry.status !== "pending" && !entry.pending
  );
  const cashFlowTransactions = effectiveTransactions.filter((entry) => !["transfer", "card_payment"].includes(entry.movement_type));
  const monthEntries = cashFlowTransactions.filter((entry) => {
    const date = new Date(entry.occurred_at);
    return date.getMonth() === now.getMonth() && date.getFullYear() === now.getFullYear();
  });
  const income = monthEntries.filter(e => e.direction === "income").reduce((sum, e) => sum + Number(e.amount), 0);
  const expenses = monthEntries.filter(e => e.direction === "expense").reduce((sum, e) => sum + Number(e.amount), 0);
  const { availableAccountsBalance, availableBalance, unassignedBalance } = calculateBalances(liveData);
  const balance = availableBalance;
  const calculatedAccountBalance = (account) => calculateBalances({ accounts: [account], transactions: liveData.transactions }).total;
  const calculatedCardUsage = (account) => buildCreditCardSummary(account, liveData.transactions, now).usedLimit;
  const selectedCardSummary = selectedCard ? buildCreditCardSummary(selectedCard, liveData.transactions, now) : null;
  const savingsAccounts = liveData.accounts.filter((account) => ["savings", "investment"].includes(account.account_type));
  const savingsAccount = savingsAccounts.find((account) => account.id === selectedSavingsId) || savingsAccounts[0];
  const dailyAccounts = liveData.accounts.filter((account) => !["savings", "investment"].includes(account.account_type));
  const savingsSummary = liveData.savingsContributions.find((item) => item.account_id === savingsAccount?.id);
  const savingsTransactions = effectiveTransactions.filter((entry) => entry.account_id === savingsAccount?.id);
  const recentSavingsTransactions = savingsTransactions.slice(0, 12);
  const selectedSavingsBalance = savingsAccount ? calculatedAccountBalance(savingsAccount) : 0;
  const secondarySections = ["Pendências", "Contas", "Orçamento", "Relatórios", "Renda", "Configurações"];
  const openTransactionWorkspace = (tool, direction) => {
    if (direction) setManualEntry((entry) => ({ ...entry, direction }));
    setTransactionTool(tool);
    setActive("Transações");
  };
  const recentEntries = liveData.transactions.slice(0, 4).map((entry) => ({
    id: entry.id,
    raw: entry,
    icon: entry.direction === "income" ? "💼" : "💳",
    name: entry.description,
    category: entry.category || (entry.direction === "income" ? "Receita" : "Outros"),
    date: new Date(entry.occurred_at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }),
    value: entry.direction === "income" ? Number(entry.amount) : -Number(entry.amount),
    color: entry.direction === "income" ? "#eef5ff" : "#edf7ef"
  }));
  const salaryBase = Number(incomeProfile?.gross_salary || 0);
  const onsiteDays = Number(incomeProfile?.onsite_days_per_month || 0);
  const transportRequired = onsiteDays * (
    Number(incomeProfile?.outbound_fare || 0) + Number(incomeProfile?.return_fare || 0)
  );
  const transportDiscountLimit = salaryBase * 0.06;
  const employeeTransportShare = Math.min(transportRequired, transportDiscountLimit);
  const employerTransportShare = Math.max(0, transportRequired - employeeTransportShare);
  const mealBenefit = onsiteDays * Number(incomeProfile?.meal_benefit_daily || 0);
  const totalBenefits = transportRequired + mealBenefit
    + Number(incomeProfile?.food_benefit_monthly || 0)
    + Number(incomeProfile?.other_benefits_monthly || 0);
  const savedThisMonth = income - expenses;
  const savingsRate = income > 0 ? Math.max(0, Math.round(savedThisMonth / income * 100)) : 0;
  const monthlyRecurringTotal = liveData.obligations.reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
  const pendingRecurringThisMonth = liveData.obligations.filter((item) =>
    item.status === "active" && new Date(`${item.next_due_date}T12:00:00`) <= monthEnd
  ).reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const monthlyPendingInstallments = liveData.installments.filter((item) => {
    const due = new Date(`${item.due_date}T12:00:00`);
    return item.status !== "paid" && due.getMonth() === now.getMonth() && due.getFullYear() === now.getFullYear();
  }).reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const simulatedTotal = parseBrazilianNumber(simulation.amount);
  const simulatedCount = Math.max(1, Number(simulation.installments || 1));
  const pendingCommitmentsThisMonth = pendingRecurringThisMonth + monthlyPendingInstallments;
  const simulatedScenario = simulatePurchase({ currentBalance: balance, purchaseAmount: simulatedTotal, installments: simulatedCount, pendingCommitments: pendingCommitmentsThisMonth });
  const simulatedMonthly = simulatedScenario.installmentAmount;
  const simulatedImmediateImpact = simulatedScenario.immediateImpact;
  const simulatedBalanceAfterPurchase = simulatedScenario.balanceAfterPurchase;
  const simulatedRemaining = simulatedScenario.projectedBalance;
  const monthlyChartData = Array.from({ length: 6 }, (_, offset) => {
    const date = new Date(now.getFullYear(), now.getMonth() - 5 + offset, 1);
    const entries = cashFlowTransactions.filter((entry) => {
      const occurred = new Date(entry.occurred_at);
      return occurred.getMonth() === date.getMonth() && occurred.getFullYear() === date.getFullYear();
    });
    const value = entries.reduce((sum, entry) =>
      sum + (entry.direction === "income" ? Number(entry.amount) : -Number(entry.amount)), 0);
    return { name: date.toLocaleDateString("pt-BR", { month: "short" }).replace(".", ""), value };
  });
  const weeklyChartData = Array.from({ length: 5 }, (_, offset) => {
    const startDay = 1 + offset * 7;
    const endDay = Math.min(startDay + 6, new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate());
    const entries = monthEntries.filter((entry) => {
      const day = new Date(entry.occurred_at).getDate();
      return day >= startDay && day <= endDay;
    });
    return {
      name: `${String(startDay).padStart(2, "0")}–${String(endDay).padStart(2, "0")}`,
      value: entries.reduce((sum, entry) => sum + (entry.direction === "income" ? Number(entry.amount) : -Number(entry.amount)), 0)
    };
  }).filter((item, index) => index * 7 + 1 <= new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate());
  const chartData = period === "Este mês" ? weeklyChartData : monthlyChartData;
  const reportExpenses = cashFlowTransactions.filter((entry) => entry.direction === "expense");
  const expenseTotal = reportExpenses.reduce((sum, entry) => sum + Number(entry.amount), 0);
  const categoryMap = reportExpenses.reduce((map, entry) => {
    const category = entry.category?.trim() || "Outros";
    map[category] = (map[category] || 0) + Number(entry.amount);
    return map;
  }, {});
  const categoryColors = ["#168b61", "#4f86d9", "#e18a45", "#8b68bd", "#df6e5b", "#54a8a1", "#c5a43b", "#77827c"];
  const categoryReportData = Object.entries(categoryMap).map(([name, value], index) => ({
    name, value, color: categoryColors[index % categoryColors.length],
    percentage: expenseTotal > 0 ? Math.round(value / expenseTotal * 100) : 0
  })).sort((a, b) => b.value - a.value);
  const monthlyReportData = Array.from({ length: 6 }, (_, offset) => {
    const date = new Date(now.getFullYear(), now.getMonth() - 5 + offset, 1);
    const entries = cashFlowTransactions.filter((entry) => {
      const occurred = new Date(entry.occurred_at);
      return occurred.getMonth() === date.getMonth() && occurred.getFullYear() === date.getFullYear();
    });
    return {
      name: date.toLocaleDateString("pt-BR", { month: "short" }).replace(".", ""),
      receitas: entries.filter((entry) => entry.direction === "income").reduce((sum, entry) => sum + Number(entry.amount), 0),
      despesas: entries.filter((entry) => entry.direction === "expense").reduce((sum, entry) => sum + Number(entry.amount), 0)
    };
  });
  const topExpenses = [...reportExpenses].sort((a, b) => Number(b.amount) - Number(a.amount)).slice(0, 6);
  const averageExpense = reportExpenses.length ? expenseTotal / reportExpenses.length : 0;
  const monthExpenseByCategory = monthEntries.filter((entry) => entry.direction === "expense").reduce((map, entry) => {
    const category = entry.category?.trim() || "Outros";
    map[category.toLocaleLowerCase("pt-BR")] = (map[category.toLocaleLowerCase("pt-BR")] || 0) + Number(entry.amount);
    return map;
  }, {});
  const budgetRows = liveData.budgets.map((budget) => {
    const spent = monthExpenseByCategory[budget.category.toLocaleLowerCase("pt-BR")] || 0;
    const limit = Number(budget.limit_amount);
    return { ...budget, spent, limit, remaining: limit - spent, percentage: limit > 0 ? Math.round(spent / limit * 100) : 0 };
  });
  const budgetLimitTotal = budgetRows.reduce((sum, item) => sum + item.limit, 0);
  const budgetSpentTotal = budgetRows.reduce((sum, item) => sum + item.spent, 0);
  const budgetRemainingTotal = budgetLimitTotal - budgetSpentTotal;
  const elapsedMonthRatio = now.getDate() / new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const projectedExpense = elapsedMonthRatio > 0 ? expenses / elapsedMonthRatio : expenses;
  const committedThisMonth = monthlyRecurringTotal + monthlyPendingInstallments;
  const safeToSpend = Math.max(0, Number(incomeProfile?.net_salary || income) - expenses - committedThisMonth);
  const budgetHealth = !budgetRows.length ? null : Math.max(0, Math.min(100, Math.round(100 - budgetRows.reduce((score, item) => score + Math.max(0, item.percentage - 100), 0) / budgetRows.length)));
  const recurringCandidates = detectRecurringCandidates(liveData.transactions, liveData.obligations, now)
    .filter((candidate) => candidate.direction === "expense").slice(0, 5);
  const financialForecast = buildFinancialForecast({
    currentBalance: balance, transactions: liveData.transactions, obligations: liveData.obligations,
    installments: liveData.installments, incomeProfile, months: 6, referenceDate: now
  });
  const overdueCommitments = liveData.installments.filter((item) => !["paid", "cancelled"].includes(item.status) && new Date(`${item.due_date}T23:59:59`) < now).length
    + liveData.obligations.filter((item) => item.status === "active" && new Date(`${item.next_due_date}T23:59:59`) < now).length;
  const financialHealth = calculateFinancialHealth({
    balance, monthlyIncome: Number(incomeProfile?.net_salary || income), monthlyExpenses: expenses + committedThisMonth,
    recurringTotal: monthlyRecurringTotal, overdueCount: overdueCommitments,
    hasEmergencyReserve: Boolean(savingsAccount && calculatedAccountBalance(savingsAccount) > 0)
  });
  const reconciliationInsight = reconcilingAccount && reconcileBalance.trim() !== "" ? explainReconciliation({
    calculatedBalance: calculatedAccountBalance(reconcilingAccount),
    informedBalance: parseBrazilianNumber(reconcileBalance),
    unassignedTransactions: liveData.transactions.filter((entry) => !entry.account_id && entry.status !== "cancelled"),
    pendingTransactions: liveData.transactions.filter((entry) => entry.account_id === reconcilingAccount.id && (entry.pending || entry.status === "pending")),
    recentImports: liveData.imports.filter((item) => item.account_id === reconcilingAccount.id)
  }) : null;
  const matchedTransactions = liveData.transactions.filter((entry) => {
    const matchesDirection = transactionDirection === "all" || entry.direction === transactionDirection;
    const query = transactionSearch.trim().toLocaleLowerCase("pt-BR");
    const account = liveData.accounts.find((item) => item.id === entry.account_id);
    const matchesSearch = !query || `${entry.description} ${entry.category || ""} ${account?.institution_name || ""} ${account?.account_label || ""}`.toLocaleLowerCase("pt-BR").includes(query);
    return matchesDirection && matchesSearch;
  });
  const displayedTransferGroups = new Set();
  const filteredTransactions = matchedTransactions.reduce((visible, entry) => {
    if (entry.movement_type !== "transfer" || !entry.transfer_group_id) {
      visible.push(entry);
      return visible;
    }
    if (displayedTransferGroups.has(entry.transfer_group_id)) return visible;
    displayedTransferGroups.add(entry.transfer_group_id);
    const pair = liveData.transactions.find((item) =>
      item.transfer_group_id === entry.transfer_group_id && item.id !== entry.id
    );
    const source = [entry, pair].find((item) => item?.direction === "expense") || entry;
    const destination = [entry, pair].find((item) => item?.direction === "income") || pair;
    visible.push({ ...entry, _transferSource: source, _transferDestination: destination });
    return visible;
  }, []);
  const financialAlerts = buildFinancialAlerts(liveData);
  const actionCenterItems = buildActionCenter(liveData, now);
  const actionCenterSummary = summarizeActionCenter(actionCenterItems);
  const openActionCenterItem = (item) => {
    if (item.kind === "account") { openReconciliation(item.source); return; }
    if (item.kind === "transaction") { openEntryEditor(item.source); return; }
    if (item.kind === "import") { setTransactionTool("import"); setActive("Transações"); return; }
    setActive(item.target);
  };
  const displayName = profile?.display_name || "Usuário";
  const initials = displayName.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  const manualEntryPanel = (
    <form className={`panel quick-entry ${manualEntry.direction}`} onSubmit={saveManualEntry}>
      <div className="quick-entry-intro">
        <p className="eyebrow">LANÇAMENTO RÁPIDO</p>
        <h2>O dinheiro entrou ou saiu?</h2>
        <p>Registre aqui. O saldo e os resumos são atualizados automaticamente.</p>
      </div>
      <div className="entry-type-switch" role="group" aria-label="Tipo do lançamento">
        <button type="button" className={manualEntry.direction === "income" ? "selected" : ""} onClick={()=>setManualEntry({...manualEntry,direction:"income"})}>
          <ArrowDownLeft size={20}/><span><b>Recebi dinheiro</b><small>Salário, PIX, venda...</small></span>
        </button>
        <button type="button" className={manualEntry.direction === "expense" ? "selected" : ""} onClick={()=>setManualEntry({...manualEntry,direction:"expense"})}>
          <ArrowUpRight size={20}/><span><b>Gastei dinheiro</b><small>Compra, conta, pagamento...</small></span>
        </button>
      </div>
      <div className="quick-entry-fields">
        <label>Valor (R$)<input inputMode="decimal" value={manualEntry.amount} onChange={e=>setManualEntry({...manualEntry,amount:e.target.value})} placeholder="0,00"/></label>
        <label>Descrição<input value={manualEntry.description} onChange={e=>setManualEntry({...manualEntry,description:e.target.value})} placeholder={manualEntry.direction === "income" ? "Ex.: Salário" : "Ex.: Mercado"}/></label>
        <label>Categoria<input value={manualEntry.category} onChange={e=>setManualEntry({...manualEntry,category:e.target.value})} placeholder={manualEntry.direction === "income" ? "Ex.: Trabalho" : "Ex.: Alimentação"}/></label>
        <label>Conta<select value={manualEntry.account_id} onChange={e=>setManualEntry({...manualEntry,account_id:e.target.value})}><option value="">Sem conta</option>{liveData.accounts.map((account)=><option value={account.id} key={account.id}>{account.account_label}</option>)}</select></label>
        <label>Data<input type="date" value={manualEntry.date} onChange={e=>setManualEntry({...manualEntry,date:e.target.value})}/></label>
        <label>Situação<select value={manualEntry.status} onChange={e=>setManualEntry({...manualEntry,status:e.target.value})}><option value="settled">Pago/recebido</option><option value="pending">Pendente</option></select></label>
        <button className="quick-entry-submit" disabled={manualEntrySaving}>{manualEntrySaving ? "Salvando..." : manualEntry.direction === "income" ? "Adicionar recebimento" : "Adicionar gasto"}</button>
      </div>
    </form>
  );

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark"><img src="/konta-mark.png" alt=""/></span><span>konta</span></div>
        <nav>
          {[
            ["Início", "Início", Home], ["Transações", "Movimentações", CreditCard],
            ["Caixinha", "Caixinha", PiggyBank], ["Planejamento", "Planejar", Target]
          ].map(([target, label, Icon]) => (
            <button key={target} className={active === target ? "nav-item active" : "nav-item"} onClick={() => setActive(target)}>
              <Icon size={19}/><span>{label}</span>
            </button>
          ))}
          <button className={active === "Mais" || secondarySections.includes(active) ? "nav-item active" : "nav-item"} onClick={()=>setActive("Mais")}><MoreHorizontal size={19}/><span>Mais</span></button>
        </nav>
        <div className="sidebar-spacer"/>
        <a className="vistall-sidebar-link" href={VISTALL_URL} target="_blank" rel="noopener noreferrer"><span>Um produto Vistall</span><ArrowUpRight size={16}/></a>
        <div className="ai-card">
          <div className="ai-icon"><Sparkles size={18}/></div>
          <b>Konta</b>
          <p>Sua parceira financeira: clara, atenta e sem julgamentos.</p>
          <button onClick={() => setChat(true)}>Conversar agora <ChevronRight size={15}/></button>
        </div>
        <div className="profile">
          <div className="avatar">{initials}</div>
          <div><b>{displayName}</b><small>Conta pessoal</small></div>
          <MoreHorizontal size={18}/>
        </div>
      </aside>

      <section className="content">
        <header>
          <div><p className="eyebrow">{active === "Início" ? "VISÃO GERAL" : active.toUpperCase()}</p><h1>{active === "Início" ? <>Olá, {displayName}! <span>👋</span></> : active}</h1><p className="subtitle">{active === "Início" ? "Aqui estão somente os dados registrados na sua conta." : "Dados protegidos e atualizados na sua conta."}</p></div>
          <div className="header-actions">
            <button className="icon-btn theme-toggle" onClick={()=>setTheme(theme === "dark" ? "light" : "dark")} aria-label={theme === "dark" ? "Ativar modo claro" : "Ativar modo noturno"}>{theme === "dark" ? <Sun size={19}/> : <Moon size={19}/>}</button>
            <button className="icon-btn mobile-settings" onClick={()=>setActive("Configurações")} aria-label="Abrir configurações"><Settings size={19}/></button>
            <button className="icon-btn" onClick={()=>setActive("Transações")} aria-label="Buscar transações"><Search size={19}/></button>
            <button className="icon-btn notification" onClick={()=>setNotificationCenter(true)} aria-label="Abrir avisos"><Bell size={19}/>{financialAlerts.length > 0 && <i/>}</button>
            <button className="connect" onClick={() => openTransactionWorkspace("entry", "expense")}><Plus size={18}/> Novo lançamento</button>
          </div>
        </header>

        {notice && <div className="app-notice"><CheckCircle2 size={17}/><span>{notice}</span><button onClick={()=>setNotice("")}><X size={15}/></button></div>}
        {active === "Início" ? <>
        <div className="security-strip"><ShieldCheck size={15}/><span>Ambiente protegido · acesso individual</span><b>Seus dados sob controle</b></div>
        <section className="home-quick-actions" aria-label="Ações rápidas">
          <button onClick={()=>openTransactionWorkspace("entry","expense")}><span className="expense"><ArrowUpRight size={19}/></span><b>Registrar gasto</b><small>Dinheiro que saiu</small></button>
          <button onClick={()=>openTransactionWorkspace("entry","income")}><span className="income"><ArrowDownLeft size={19}/></span><b>Registrar entrada</b><small>Dinheiro que entrou</small></button>
          <button onClick={()=>openTransactionWorkspace("transfer")}><span><ArrowUpRight size={19}/></span><b>Registrar transferência</b><small>Somente para controle</small></button>
          <button onClick={()=>openTransactionWorkspace("import")}><span><FileUp size={19}/></span><b>Importar extrato</b><small>OFX ou CSV</small></button>
          <button onClick={()=>setChat(true)}><span><MessageCircle size={19}/></span><b>Falar com a Konta</b><small>Registre ou pergunte</small></button>
        </section>
        <div className="balance-card">
          <div>
            <p>Saldo cadastrado disponível <button className="eye" onClick={() => setHidden(!hidden)}>{hidden ? <EyeOff size={16}/> : <Eye size={16}/>}</button></p>
            <h2>{displayMoney(balance)}</h2>
            <span className="muted">Estimativa baseada nos dados que você registrou</span>
          </div>
          <div className="balance-breakdown">
            <div><span className="dot green"/><p>Disponível registrado</p><b>{displayMoney(availableAccountsBalance)}</b></div>
            <div><span className="dot blue"/><p>Sem conta vinculada</p><b>{displayMoney(unassignedBalance)}</b></div>
          </div>
          <button className="period" onClick={() => setPeriod(period === "Este mês" ? "Últimos 6 meses" : "Este mês")}>{period} <ChevronDown size={16}/></button>
        </div>

        <div className="grid">
          <section className="panel chart-panel">
            <div className="panel-head"><div><h3>Fluxo financeiro</h3><p>{period === "Este mês" ? "Resultado líquido por semana neste mês" : "Receitas menos despesas nos últimos 6 meses"}</p></div></div>
            <div className="chart-wrap"><Suspense fallback={<div className="chart-loading">Carregando gráfico…</div>}><FinancialCharts kind="cashflow" data={chartData}/></Suspense></div>
          </section>

          <section className="panel month-panel">
            <div className="panel-head"><div><h3>Resumo do mês</h3><p>{now.toLocaleDateString("pt-BR",{month:"long",year:"numeric"})}</p></div></div>
            <div className="income-row">
              <div><span className="money-icon incoming"><ArrowDownLeft size={18}/></span><p>Receitas</p><b>{displayMoney(income)}</b></div>
              <div><span className="money-icon outgoing"><ArrowUpRight size={18}/></span><p>Despesas</p><b>{displayMoney(expenses)}</b></div>
            </div>
            <div className="economy"><div><p>Resultado do mês</p><b>{displayMoney(savedThisMonth)}</b></div><div className="donut" style={{background:`conic-gradient(var(--green) ${savingsRate}%,#edf2ef 0)`}}><span>{savingsRate}%</span></div></div>
            <div className="progress"><i style={{width:`${Math.min(100,savingsRate)}%`}}/></div>
            <small>{income > 0 ? `${savingsRate}% da renda permaneceu disponível` : "Cadastre receitas para calcular sua economia"}</small>
          </section>
        </div>

        <div className="grid lower">
          <section className="panel transactions">
            <div className="panel-head"><div><h3>Transações recentes</h3><p>Movimentações de todas as suas contas</p></div><button className="text-btn" onClick={() => setActive("Transações")}>Ver todas <ChevronRight size={15}/></button></div>
            {recentEntries.map((t) => (
              <div className="transaction" key={t.id}>
                <span className="transaction-icon" style={{background:t.color}}>{t.icon}</span>
                <div className="transaction-name"><b>{t.name}</b><small>{t.category} · {t.date}</small></div>
                <b className={t.value > 0 ? "value positive" : "value"}>{t.value > 0 ? "+ " : ""}{displayMoney(t.value)}</b>
                <div className="transaction-actions"><button onClick={()=>openEntryEditor(t.raw)} aria-label={`Editar ${t.name}`}><Pencil size={14}/></button><button onClick={()=>deleteEntry(t.raw)} aria-label={`Excluir ${t.name}`}><Trash2 size={14}/></button></div>
              </div>
            ))}
            {!dataLoading && recentEntries.length === 0 && <div className="empty-state">Nenhuma movimentação real registrada ainda.</div>}
          </section>

          <section className="panel goals">
            <div className="panel-head"><div><h3>Suas metas</h3><p>Continue no caminho certo</p></div><button className="round-plus" onClick={()=>setGoalModal(true)} aria-label="Criar nova meta"><Plus size={17}/></button></div>
            {liveData.goals.slice(0,2).map((goal) => {
              const progress = Math.min(100, Math.round(Number(goal.current_amount) / Number(goal.target_amount) * 100));
              return <div className="goal" key={goal.id}><div className="goal-top"><span className="goal-icon">🎯</span><div><b>{goal.title}</b><small>{goal.target_date ? new Date(`${goal.target_date}T12:00:00`).toLocaleDateString("pt-BR") : "Sem prazo"}</small></div><strong>{progress}%</strong></div><div className="progress goal-progress dynamic-progress"><i style={{width:`${progress}%`}}/></div><div className="goal-values"><span>{displayMoney(Number(goal.current_amount))}</span><span>de {displayMoney(Number(goal.target_amount))}</span></div></div>;
            })}
            {!dataLoading && liveData.goals.length === 0 && <div className="empty-state">Nenhuma meta real cadastrada.</div>}
          </section>
        </div>

        {insightVisible && <div className="insight">
          <div className="insight-icon"><Bot size={22}/></div>
          <div><span>KONTA IA</span><b>{monthEntries.length ? "Seu resumo está pronto para análise." : "Ainda não há movimentações suficientes para gerar um insight."}</b><p>{monthEntries.length ? `Neste mês foram registradas ${monthEntries.length} movimentações reais.` : "Registre uma despesa pelo chat ou importe um extrato para começar."}</p></div>
          <button onClick={() => setChat(true)}>Ver sugestão <ChevronRight size={16}/></button>
          <button className="close-insight" onClick={()=>setInsightVisible(false)} aria-label="Fechar resumo"><X size={17}/></button>
        </div>}
        </> : <section className="section-page">
          {active === "Contas" && <>
            <div className="section-toolbar"><div><h2>Minhas contas</h2><p>Contas e cartões cadastrados para controle. A reserva registrada aparece somente na aba Caixinha.</p></div><div className="toolbar-actions"><span className="result-count">{dailyAccounts.length} contas</span><button className="section-action" onClick={()=>{setEditingAccountId(null);setAccountForm({institution:"",label:"",type:"checking",balance:"",credit_limit:"",closing_day:"",due_day:""});setAccountFormOpen((open)=>!open);}}><Plus size={16}/>{accountFormOpen && !editingAccountId ? "Fechar" : "Adicionar conta"}</button></div></div>
            {accountFormOpen && <form className="panel account-form" onSubmit={saveAccount}>
              <div className="panel-head"><div><h3>{editingAccountId ? "Editar conta" : "Adicionar conta"}</h3><p>{editingAccountId ? "Altere somente a identificação e as características da conta." : "O saldo informado vira o ponto de partida; novos lançamentos atualizam o valor automaticamente."}</p></div><Landmark size={21}/></div>
              <div className="account-form-fields">
                <label>Instituição<input value={accountForm.institution} onChange={(event)=>setAccountForm({...accountForm,institution:event.target.value})} placeholder="Ex.: Nubank"/></label>
                <label>Nome da conta<input value={accountForm.label} onChange={(event)=>setAccountForm({...accountForm,label:event.target.value})} placeholder="Ex.: Conta principal"/></label>
                <label>Tipo<select value={accountForm.type} onChange={(event)=>setAccountForm({...accountForm,type:event.target.value})}><option value="checking">Conta corrente</option><option value="savings">Poupança</option><option value="wallet">Carteira</option><option value="investment">Investimento</option><option value="credit">Cartão</option></select></label>
                {accountForm.type === "credit" ? <>
                  <label>Limite do cartão<input inputMode="decimal" value={accountForm.credit_limit} onChange={(event)=>setAccountForm({...accountForm,credit_limit:event.target.value})} placeholder="0,00"/></label>
                  <label>Dia do fechamento<input type="number" min="1" max="31" value={accountForm.closing_day} onChange={(event)=>setAccountForm({...accountForm,closing_day:event.target.value})} placeholder="3"/></label>
                  <label>Dia do vencimento<input type="number" min="1" max="31" value={accountForm.due_day} onChange={(event)=>setAccountForm({...accountForm,due_day:event.target.value})} placeholder="10"/></label>
                </> : !editingAccountId && <label>Saldo inicial (R$)<input inputMode="decimal" value={accountForm.balance} onChange={(event)=>setAccountForm({...accountForm,balance:event.target.value})} placeholder="0,00"/> </label>}
                <button className="auth-submit import-button" disabled={accountSaving}>{accountSaving ? "Salvando..." : editingAccountId ? "Salvar alterações" : "Criar conta"}</button>
                <button type="button" className="secondary-form-button" onClick={()=>{setEditingAccountId(null);setAccountFormOpen(false);setAccountForm({institution:"",label:"",type:"checking",balance:"",credit_limit:"",closing_day:"",due_day:""});}}>Cancelar</button>
              </div>
            </form>}
            <div className="account-grid">
              {dailyAccounts.map(account => { const lastReconciliation = liveData.reconciliations.find((item)=>item.account_id === account.id); return <article className="account-card" key={account.id}>
                <span>{account.account_type === "credit" ? <CreditCard size={20}/> : <Wallet size={20}/>}</span><small>{account.institution_name}</small><b>{account.account_label}</b><strong>{account.account_type === "credit" ? displayMoney(calculatedCardUsage(account)) : displayMoney(calculatedAccountBalance(account))}</strong>
                {account.account_type === "credit" && <small>Limite usado · disponível {displayMoney(buildCreditCardSummary(account, liveData.transactions, now).availableLimit)}</small>}
                {account.account_type !== "credit" && <small>{lastReconciliation ? `Conferido em ${new Date(lastReconciliation.reconciled_at).toLocaleDateString("pt-BR")} · diferença ${displayMoney(Number(lastReconciliation.difference))}` : "Saldo ainda não conferido"}</small>}
                <em>{account.connection_status === "manual" ? "manual" : account.connection_status}</em>
                <div className="account-actions">{account.account_type === "credit" ? <button onClick={()=>openCardStatement(account)} aria-label={`Ver fatura de ${account.account_label}`} title="Ver fatura"><CreditCard size={14}/></button> : <button onClick={()=>openReconciliation(account)} aria-label={`Conferir saldo de ${account.account_label}`} title="Conferir saldo"><CheckCircle2 size={14}/></button>}<button onClick={()=>editAccount(account)} aria-label={`Editar ${account.account_label}`}><Pencil size={14}/></button><button onClick={()=>deleteAccount(account)} aria-label={`Excluir ${account.account_label}`}><Trash2 size={14}/></button></div>
              </article>})}
              {dailyAccounts.length === 0 && <div className="empty-state wide">Cadastre sua primeira conta do dia a dia acima ou importe um extrato OFX/CSV.</div>}
            </div>
          </>}
          {active === "Caixinha" && <div className="savings-page">
            <div className="section-toolbar"><div><h2>Minha Caixinha</h2><p>Controle separadamente a reserva que você registrou. A Konta não guarda nem movimenta esse dinheiro.</p></div><div className="toolbar-actions"><span className="result-count">{savingsTransactions.length} movimentações</span>{savingsAccounts.length > 1 && <select className="savings-selector" value={savingsAccount?.id || ""} onChange={(event)=>setSelectedSavingsId(event.target.value)}>{savingsAccounts.map((account)=><option value={account.id} key={account.id}>{account.account_label}</option>)}</select>}</div></div>
            {!savingsAccount ? <div className="empty-feature"><PiggyBank size={38}/><h2>Crie sua Caixinha</h2><p>Cadastre uma conta do tipo Poupança ou Investimento para acompanhar o dinheiro guardado neste menu.</p><button className="section-action" onClick={()=>setActive("Contas")}><Plus size={16}/>Adicionar em Contas</button></div> : <>
              <div className="savings-hero">
                <div><span><PiggyBank size={25}/></span><small>{savingsAccount.account_label.toUpperCase()}</small><strong>{displayMoney(selectedSavingsBalance)}</strong><p>Fora do saldo disponível · {savingsAccount.institution_name}</p></div>
                <div className="savings-metrics">
                  <article><small>Total colocado</small><b>{displayMoney(Number(savingsSummary?.total_contributed || 0))}</b><span>Sem contar juros e rendimentos</span></article>
                  <article><small>Aportes identificados</small><b>{Number(savingsSummary?.contribution_count || 0)}</b><span>Entradas destinadas à reserva</span></article>
                  <article><small>Último aporte</small><b>{savingsSummary?.last_contribution_at ? new Date(savingsSummary.last_contribution_at).toLocaleDateString("pt-BR") : "—"}</b><span>Data mais recente identificada</span></article>
                </div>
              </div>
              <form className="panel savings-action-panel" onSubmit={createSavingsTransfer}>
                <div className="panel-head"><div><h3>Movimentar no controle</h3><p>Transferência interna: não conta como receita nem despesa.</p></div><PiggyBank size={20}/></div>
                <div className="savings-action-tabs"><button type="button" className={savingsAction === "contribution" ? "active" : ""} onClick={()=>setSavingsAction("contribution")}><ArrowDownLeft size={16}/>Fazer aporte</button><button type="button" className={savingsAction === "withdrawal" ? "active" : ""} onClick={()=>setSavingsAction("withdrawal")}><ArrowUpRight size={16}/>Registrar retirada</button></div>
                <div className="savings-action-fields"><label>{savingsAction === "contribution" ? "Sai da conta" : "Entra na conta"}<select value={savingsTransfer.accountId} onChange={(event)=>setSavingsTransfer({...savingsTransfer,accountId:event.target.value})}><option value="">Selecione</option>{dailyAccounts.filter((account)=>account.account_type !== "credit").map((account)=><option value={account.id} key={account.id}>{account.account_label}</option>)}</select></label><label>Valor<input inputMode="decimal" value={savingsTransfer.amount} onChange={(event)=>setSavingsTransfer({...savingsTransfer,amount:event.target.value})} placeholder="0,00"/></label><label>Data<input type="date" value={savingsTransfer.date} onChange={(event)=>setSavingsTransfer({...savingsTransfer,date:event.target.value})}/></label><button className="auth-submit" disabled={savingsTransferSaving || !dailyAccounts.some((account)=>account.account_type !== "credit")}>{savingsTransferSaving ? "Salvando…" : savingsAction === "contribution" ? "Confirmar aporte" : "Confirmar retirada"}</button></div>
              </form>
              <section className="panel savings-history">
                <div className="panel-head"><div><h3>Histórico da Caixinha</h3><p>Entradas e retiradas recentes desta reserva.</p></div><History size={20}/></div>
                <div>{recentSavingsTransactions.map((entry)=><article key={entry.id}><span className={entry.direction}><ArrowDownLeft size={16}/></span><div><b>{entry.description}</b><small>{entry.category || "Sem categoria"} · {new Date(entry.occurred_at).toLocaleDateString("pt-BR")}</small></div><strong className={entry.direction === "income" ? "positive" : "negative"}>{entry.direction === "income" ? "+" : "−"}{displayMoney(Number(entry.amount))}</strong></article>)}</div>
                {recentSavingsTransactions.length === 0 && <div className="empty-state">Ainda não há movimentações vinculadas à Caixinha.</div>}
              </section>
            </>}
          </div>}
          {active === "Transações" && <>
            <div className="section-toolbar"><div><h2>Histórico de transações</h2><p>Pesquise, filtre e corrija suas movimentações em um só lugar.</p></div><div className="toolbar-actions"><span className="result-count">{liveData.transactions.length} registros</span><button className={`section-action ${transactionTool === "entry" ? "active" : ""}`} onClick={()=>setTransactionTool(transactionTool === "entry" ? null : "entry")}><Plus size={16}/>Nova movimentação</button><button className={`section-action secondary ${transactionTool === "transfer" ? "active" : ""}`} onClick={()=>setTransactionTool(transactionTool === "transfer" ? null : "transfer")}><ArrowUpRight size={16}/>Transferir</button><button className={`section-action secondary ${transactionTool === "import" ? "active" : ""}`} onClick={()=>setTransactionTool(transactionTool === "import" ? null : "import")}><FileUp size={16}/>Importar extrato</button><button className={`section-action secondary ${transactionTool === "rules" ? "active" : ""}`} onClick={()=>setTransactionTool(transactionTool === "rules" ? null : "rules")}><Sparkles size={16}/>Regras automáticas</button></div></div>
            {transactionTool === "entry" && <div className="transaction-tool">{manualEntryPanel}</div>}
            {transactionTool === "transfer" && <form className="panel transfer-panel transaction-tool" onSubmit={createTransfer}>
              <div className="panel-head"><div><h3>Transferência entre contas</h3><p>Move o dinheiro sem contar como receita ou gasto.</p></div><ArrowUpRight size={21}/></div>
              <div className="transfer-fields">
                <label>Conta de origem<select value={transferForm.from} onChange={(event)=>setTransferForm({...transferForm,from:event.target.value})}><option value="">Selecione</option>{liveData.accounts.filter((account)=>account.account_type !== "credit").map((account)=><option value={account.id} key={account.id}>{account.account_label}</option>)}</select></label>
                <label>Conta de destino<select value={transferForm.to} onChange={(event)=>setTransferForm({...transferForm,to:event.target.value})}><option value="">Selecione</option>{liveData.accounts.filter((account)=>account.account_type !== "credit").map((account)=><option value={account.id} key={account.id}>{account.account_label}</option>)}</select></label>
                <label>Valor<input inputMode="decimal" value={transferForm.amount} onChange={(event)=>setTransferForm({...transferForm,amount:event.target.value})} placeholder="0,00"/></label>
                <label>Descrição<input value={transferForm.description} onChange={(event)=>setTransferForm({...transferForm,description:event.target.value})}/></label>
                <label>Data<input type="date" value={transferForm.date} onChange={(event)=>setTransferForm({...transferForm,date:event.target.value})}/></label>
                <button className="auth-submit import-button" disabled={transferSaving || liveData.accounts.filter((account)=>account.account_type !== "credit").length < 2}>{transferSaving ? "Transferindo..." : "Registrar transferência"}</button>
              </div>
              {liveData.accounts.filter((account)=>account.account_type !== "credit").length < 2 && <small className="privacy-line">Cadastre pelo menos duas contas para transferir.</small>}
            </form>}
            {transactionTool === "import" && <form className="panel import-panel transaction-tool" onSubmit={importBankStatement}>
              <div className="panel-head"><div><h3>Importar extrato bancário</h3><p>OFX ou CSV processado no aparelho. O arquivo original não é enviado nem armazenado.</p></div><FileUp size={21}/></div>
              <div className="import-fields">
                <label>Banco<input value={importForm.institution} onChange={(event)=>{setImportPreview(null);setImportForm({...importForm,institution:event.target.value})}} placeholder="Ex.: Nubank"/></label>
                <label>Nome da conta<input value={importForm.account} onChange={(event)=>{setImportPreview(null);setImportForm({...importForm,account:event.target.value})}} placeholder="Ex.: Conta principal"/></label>
                <label className="file-field">Arquivo OFX/CSV<input type="file" accept=".ofx,.csv,text/csv,application/x-ofx" onChange={(event)=>{setImportPreview(null);setImportForm({...importForm,file:event.target.files?.[0] || null})}}/><span>{importForm.file?.name || "Selecionar arquivo"}</span></label>
                <button className="auth-submit import-button" disabled={importing}>{importing ? "Processando..." : importPreview ? "Confirmar e importar" : "Revisar extrato"}</button>
              </div>
              {importPreview && <section className="import-preview" aria-label="Prévia do extrato">
                <div className="import-preview-head"><div><b>Nada foi salvo ainda</b><small>{importPreview.summary.total} movimentações · {new Date(importPreview.summary.firstDate).toLocaleDateString("pt-BR")} a {new Date(importPreview.summary.lastDate).toLocaleDateString("pt-BR")}</small></div><button type="button" onClick={()=>setImportPreview(null)}>Cancelar prévia</button></div>
                <div className="import-inspection"><span><ShieldCheck size={14}/>{importPreview.inspection.profile} · confiança {importPreview.inspection.confidence}</span>{importPreview.inspection.warnings.map((warning)=><p key={warning}>{warning}</p>)}</div>
                <div className="import-preview-summary"><span className="income"><small>Entradas ({importPreview.summary.incomingCount})</small><strong>{money(importPreview.summary.incomingTotal)}</strong></span><span className="expense"><small>Saídas ({importPreview.summary.outgoingCount})</small><strong>{money(importPreview.summary.outgoingTotal)}</strong></span></div>
                <div className="import-dedup-summary"><span><small>Novos</small><b>{importPreview.dedup?.newRows ?? importPreview.rows.length}</b></span><span><small>Já registrados</small><b>{importPreview.dedup?.duplicateRows || 0}</b></span><span><small>Possíveis transferências</small><b>{importPreview.dedup?.possibleTransferRows || 0}</b></span></div>
                <div className="import-preview-list">{importPreview.rows.slice(0, 8).map((row, index)=><div key={`${row.ref}-${index}`}><span><b>{row.description}</b><small>{new Date(row.date).toLocaleDateString("pt-BR")}</small></span><strong className={row.signed > 0 ? "positive" : "negative"}>{row.signed > 0 ? "+" : "−"}{money(Math.abs(row.signed))}</strong></div>)}</div>
                {importPreview.rows.length > 8 && <small className="privacy-line">Mais {importPreview.rows.length - 8} movimentações serão importadas após a confirmação.</small>}
              </section>}
              <small className="privacy-line"><ShieldCheck size={13}/> Somente data, descrição e valor normalizados são salvos na sua conta.</small>
              <button type="button" className="organize-imports" disabled={organizingImports} onClick={organizeImportedTransfers}>{organizingImports ? "Revisando extratos..." : "Organizar transferências já importadas"}</button>
              {liveData.imports.length > 0 && <div className="import-history"><b>Últimas importações</b>{liveData.imports.slice(0, 5).map((item)=><article key={item.id}><span><strong>{item.institution_name || "Banco"} · {item.account_label || "Conta"}</strong><small>{item.period_start && item.period_end ? `${new Date(`${item.period_start}T12:00:00`).toLocaleDateString("pt-BR")} a ${new Date(`${item.period_end}T12:00:00`).toLocaleDateString("pt-BR")}` : new Date(item.imported_at).toLocaleDateString("pt-BR")}</small></span><span><strong>{item.imported_rows} importadas</strong><small>{item.skipped_rows} duplicadas · {item.organized_transfer_pairs || 0} transferências</small></span></article>)}</div>}
            </form>}
            {transactionTool === "rules" && <section className="panel category-rules-panel transaction-tool">
              <div className="panel-head"><div><h3>Regras automáticas de categoria</h3><p>Exemplo: quando a descrição contiver “iFood”, usar “Alimentação”.</p></div><Sparkles size={21}/></div>
              <form className="category-rule-form" onSubmit={saveCategoryRule}>
                <label>Descrição contém<input value={categoryRuleForm.pattern} onChange={(event)=>setCategoryRuleForm({...categoryRuleForm,pattern:event.target.value})} placeholder="Ex.: iFood, farmácia, academia" maxLength={80}/></label>
                <label>Usar categoria<input value={categoryRuleForm.category} onChange={(event)=>setCategoryRuleForm({...categoryRuleForm,category:event.target.value})} placeholder="Ex.: Alimentação" maxLength={80}/></label>
                <label className="rule-checkbox"><input type="checkbox" checked={categoryRuleForm.applyPast} onChange={(event)=>setCategoryRuleForm({...categoryRuleForm,applyPast:event.target.checked})}/><span>Aplicar também aos lançamentos antigos</span></label>
                <button className="auth-submit" disabled={categoryRuleSaving}>{categoryRuleSaving ? "Salvando..." : "Criar regra"}</button>
              </form>
              <div className="category-rule-list">
                {liveData.rules.map((rule)=><div className="category-rule-row" key={rule.id}><span><b>Contém “{rule.pattern}”</b><small>Categoria: {rule.category}</small></span><button type="button" onClick={()=>deleteCategoryRule(rule)} aria-label={`Excluir regra ${rule.pattern}`}><Trash2 size={15}/></button></div>)}
                {!dataLoading && liveData.rules.length === 0 && <div className="empty-state">Nenhuma regra criada. A categorização padrão continua ativa.</div>}
              </div>
              {liveData.rules.length > 0 && <button type="button" className="organize-imports" disabled={applyingCategoryRules} onClick={applyCategoryRulesToHistory}>{applyingCategoryRules ? "Reorganizando..." : "Reaplicar regras aos lançamentos antigos"}</button>}
            </section>}
            <div className="transaction-filters panel">
              <label><Search size={16}/><input value={transactionSearch} onChange={(event)=>setTransactionSearch(event.target.value)} placeholder="Buscar por descrição ou categoria"/></label>
              <div role="group" aria-label="Filtrar transações">
                {[["all","Todas"],["income","Recebimentos"],["expense","Gastos"]].map(([value,label])=><button key={value} className={transactionDirection === value ? "active" : ""} onClick={()=>setTransactionDirection(value)}>{label}</button>)}
              </div>
              <span>{filteredTransactions.length} encontrados</span>
            </div>
            <div className="panel transactions transaction-list">
              {filteredTransactions.map(entry => {
                const value = entry.movement_type === "transfer" ? Number(entry.amount) : entry.direction === "income" ? Number(entry.amount) : -Number(entry.amount);
                const account = liveData.accounts.find((item)=>item.id === entry.account_id);
                const sourceAccount = liveData.accounts.find((item)=>item.id === entry._transferSource?.account_id);
                const destinationAccount = liveData.accounts.find((item)=>item.id === entry._transferDestination?.account_id);
                const accountDescription = entry.movement_type === "transfer" && sourceAccount && destinationAccount
                  ? `${sourceAccount.institution_name} / ${sourceAccount.account_label} → ${destinationAccount.institution_name} / ${destinationAccount.account_label}`
                  : account ? `${account.institution_name} / ${account.account_label}` : "Sem conta";
                return <div className={`transaction ${entry.status === "pending" || entry.pending ? "is-pending" : entry.status === "cancelled" ? "is-cancelled" : ""}`} key={entry.id}><span className="transaction-icon">{entry.movement_type === "transfer" ? "⇄" : entry.direction === "income" ? "↙" : "↗"}</span><div className="transaction-name"><b>{entry.movement_type === "transfer" ? "Transferência entre suas contas" : entry.description}</b><small>{entry.category || "Outros"} · {accountDescription} · {new Date(entry.occurred_at).toLocaleDateString("pt-BR")}</small></div>{entry.movement_type === "transfer" && <span className="transaction-status transfer">transferência</span>}{(entry.status === "pending" || entry.pending) && <span className="transaction-status pending">pendente</span>}<b className={entry.movement_type !== "transfer" && value > 0 ? "value positive" : "value"}>{displayMoney(value)}</b><div className="transaction-actions">{entry.movement_type !== "transfer" && <button onClick={()=>openEntryEditor(entry)} aria-label={`Editar ${entry.description}`}><Pencil size={14}/></button>}<button onClick={()=>deleteEntry(entry)} aria-label={`Excluir ${entry.description}`}><Trash2 size={14}/></button></div></div>
              })}
              {!dataLoading && filteredTransactions.length === 0 && <div className="empty-state">Nenhuma transação encontrada.</div>}
            </div>
          </>}
          {active === "Orçamento" && <div className="budget-page">
            <div className="section-toolbar"><div><h2>Orçamento do mês</h2><p>Acompanhe primeiro o resumo e abra o cadastro apenas quando quiser criar um limite.</p></div><div className="toolbar-actions"><span className="result-count">{now.toLocaleDateString("pt-BR",{month:"long",year:"numeric"})}</span><button className="section-action secondary" disabled={budgetPlanning} onClick={copyPreviousMonthBudgets}><History size={16}/>Copiar anterior</button><button className="section-action secondary" disabled={budgetPlanning} onClick={generateBudgetSuggestions}><Sparkles size={16}/>{budgetPlanning ? "Analisando..." : "Sugerir limites"}</button><button className="section-action" onClick={()=>setBudgetFormOpen((open)=>!open)}><Plus size={16}/>{budgetFormOpen ? "Fechar" : "Novo limite"}</button></div></div>
            <div className="budget-summary-grid">
              <article className="budget-summary primary"><small>Livre para gastar</small><strong>{displayMoney(safeToSpend)}</strong><span>Após gastos, assinaturas e parcelas pendentes</span></article>
              <article className="budget-summary"><small>Limites definidos</small><strong>{displayMoney(budgetLimitTotal)}</strong><span>{budgetRows.length} categorias acompanhadas</span></article>
              <article className="budget-summary"><small>Consumido dos limites</small><strong>{budgetLimitTotal ? Math.round(budgetSpentTotal / budgetLimitTotal * 100) : 0}%</strong><span>{displayMoney(budgetSpentTotal)} utilizados</span></article>
              <article className="budget-summary"><small>Projeção de gastos</small><strong>{displayMoney(projectedExpense)}</strong><span>Ritmo atual até o fim do mês</span></article>
            </div>
            {budgetFormOpen && <form className="panel budget-form" onSubmit={saveBudget}>
              <div className="panel-head"><div><h3>Novo limite mensal</h3><p>Se a categoria já existir, o valor será atualizado.</p></div><PiggyBank size={21}/></div>
              <div className="budget-form-fields">
                <label>Categoria<input list="budget-categories" value={budgetForm.category} onChange={(event)=>setBudgetForm({...budgetForm,category:event.target.value})}/><datalist id="budget-categories"><option value="Alimentação"/><option value="Transporte"/><option value="Moradia"/><option value="Saúde"/><option value="Lazer"/><option value="Assinatura"/><option value="Eletrônicos"/><option value="Boletos"/><option value="Outros"/></datalist></label>
                <label>Limite do mês (R$)<input inputMode="decimal" value={budgetForm.limit} onChange={(event)=>setBudgetForm({...budgetForm,limit:event.target.value})} placeholder="0,00"/></label>
                <button className="auth-submit import-button" disabled={budgetSaving}>{budgetSaving ? "Salvando..." : "Definir limite"}</button>
              </div>
            </form>}
            {budgetSuggestions.length > 0 && <section className="panel budget-suggestions">
              <div className="panel-head"><div><h3>Planejamento sugerido</h3><p>Média dos três meses anteriores com 10% de margem. Nada é salvo sem sua confirmação.</p></div><button className="section-action" disabled={budgetPlanning} onClick={()=>upsertBudgetRows(budgetSuggestions, "Limites sugeridos aplicados ao mês atual.")}>Aplicar todos</button></div>
              <div className="suggestion-list">{budgetSuggestions.map((item)=><article key={item.category}><div><b>{item.category}</b><small>Média {displayMoney(item.average)} · confiança {item.confidence}</small></div><strong>{displayMoney(item.limit)}</strong><button disabled={budgetPlanning} onClick={()=>upsertBudgetRows([item], `Limite de ${item.category} aplicado.`)}>Aplicar</button></article>)}</div>
              <button className="text-button" onClick={()=>setBudgetSuggestions([])}>Descartar sugestões</button>
            </section>}
            <section className="panel budget-control">
              <div className="panel-head"><div><h3>Controle por categoria</h3><p>Comparação entre gasto real e limite planejado.</p></div>{budgetHealth !== null && <span className={`budget-health ${budgetHealth < 70 ? "warning" : ""}`}>Saúde {budgetHealth}/100</span>}</div>
              <div className="budget-list">{budgetRows.map((item)=><article className="budget-row" key={item.id}>
                <div className="budget-row-title"><span>{item.category.slice(0,1).toUpperCase()}</span><div><b>{item.category}</b><small>{displayMoney(item.spent)} de {displayMoney(item.limit)}</small></div><strong className={item.remaining < 0 ? "negative" : ""}>{item.remaining < 0 ? `${displayMoney(Math.abs(item.remaining))} acima` : `${displayMoney(item.remaining)} livres`}</strong><button onClick={()=>deleteBudget(item)} aria-label={`Remover limite de ${item.category}`}><Trash2 size={14}/></button></div>
                <div className="budget-progress"><i className={item.percentage >= 100 ? "danger" : item.percentage >= 80 ? "warning" : ""} style={{width:`${Math.min(100,item.percentage)}%`}}/></div>
                <small>{item.percentage}% utilizado</small>
              </article>)}</div>
              {!budgetRows.length && <div className="empty-state">Crie seu primeiro limite para começar a controlar o mês.</div>}
            </section>
          </div>}
          {active === "Relatórios" && <div className="reports-page">
            <div className="section-toolbar"><div><h2>Relatórios financeiros</h2><p>Entenda para onde seu dinheiro está indo com base nas movimentações reais.</p></div><span className="result-count">{reportExpenses.length} gastos analisados</span></div>
            <div className="report-summary-grid">
              <article className="report-summary"><small>Total gasto</small><strong>{displayMoney(expenseTotal)}</strong><span>Em todo o histórico registrado</span></article>
              <article className="report-summary"><small>Gasto médio</small><strong>{displayMoney(averageExpense)}</strong><span>Por movimentação de saída</span></article>
              <article className="report-summary"><small>Maior categoria</small><strong>{categoryReportData[0]?.name || "—"}</strong><span>{categoryReportData[0] ? displayMoney(categoryReportData[0].value) : "Sem gastos"}</span></article>
              <article className="report-summary primary"><small>Saldo cadastrado disponível</small><strong>{displayMoney(balance)}</strong><span>Estimativa sem a Caixinha</span></article>
            </div>
            <div className="financial-intelligence-grid">
              <section className="panel health-diagnostic">
                <div className="panel-head"><div><h3>Saúde financeira</h3><p>Diagnóstico explicável usando somente seus dados cadastrados.</p></div><span className={`health-score ${financialHealth.score < 50 ? "danger" : financialHealth.score < 75 ? "warning" : "good"}`}>{financialHealth.score}/100</span></div>
                <div className="health-findings">{financialHealth.findings.map((finding)=><div className={finding.level} key={finding.text}><span/>{finding.text}</div>)}</div>
                <small>{financialHealth.commitmentRatio === null ? "Comprometimento indisponível sem renda." : `${Math.round(financialHealth.commitmentRatio)}% da renda comprometida com gastos recorrentes.`}</small>
              </section>
              <section className="panel forecast-panel">
                <div className="panel-head"><div><h3>Previsão dos próximos 6 meses</h3><p>Renda, média variável, assinaturas e parcelas já conhecidas.</p></div><TrendingUp size={20}/></div>
                <div className="forecast-chart"><Suspense fallback={<div className="chart-loading">Carregando previsão…</div>}><FinancialCharts kind="forecast" data={financialForecast.rows}/></Suspense></div>
                <div className="forecast-caption"><span>Média variável <b>{displayMoney(financialForecast.averageVariableExpense)}</b></span><span>Saldo em 6 meses <b className={financialForecast.endingBalance < 0 ? "negative" : "positive"}>{displayMoney(financialForecast.endingBalance)}</b></span></div>
              </section>
            </div>
            <div className="report-grid">
              <section className="panel category-chart-panel">
                <div className="panel-head"><div><h3>Gastos por categoria</h3><p>Comida, eletrônicos, boletos e outras categorias</p></div><LayoutGrid size={20}/></div>
                {categoryReportData.length ? <div className="category-report-content">
                  <div className="pie-wrap"><Suspense fallback={<div className="chart-loading">Carregando categorias…</div>}><FinancialCharts kind="categories" data={categoryReportData}/></Suspense><div><b>{categoryReportData.length}</b><small>categorias</small></div></div>
                  <div className="category-legend">{categoryReportData.map((item)=><div key={item.name}><i style={{background:item.color}}/><span>{item.name}<small>{item.percentage}% do total</small></span><b>{displayMoney(item.value)}</b></div>)}</div>
                </div> : <div className="empty-state">Registre gastos com categorias para gerar este gráfico.</div>}
              </section>
              <section className="panel evolution-chart-panel">
                <div className="panel-head"><div><h3>Receitas x despesas</h3><p>Evolução dos últimos seis meses</p></div></div>
                <div className="report-bar-chart"><Suspense fallback={<div className="chart-loading">Carregando evolução…</div>}><FinancialCharts kind="monthly" data={monthlyReportData}/></Suspense></div>
                <div className="chart-key"><span><i className="income-key"/>Receitas</span><span><i className="expense-key"/>Despesas</span></div>
              </section>
            </div>
            <section className="panel top-expenses-panel">
              <div className="panel-head"><div><h3>Maiores gastos</h3><p>As movimentações que mais pesaram no orçamento</p></div></div>
              {topExpenses.map((entry,index)=><div className="expense-ranking" key={entry.id}><span>{index+1}</span><div><b>{entry.description}</b><small>{entry.category || "Outros"} · {new Date(entry.occurred_at).toLocaleDateString("pt-BR")}</small></div><strong>{displayMoney(Number(entry.amount))}</strong><div className="expense-share"><i style={{width:`${expenseTotal ? Number(entry.amount)/expenseTotal*100 : 0}%`}}/></div></div>)}
              {!topExpenses.length && <div className="empty-state">Nenhum gasto registrado para analisar.</div>}
            </section>
          </div>}
          {active === "Planejamento" && <>
            <div className="section-toolbar"><div><h2>Parcelas e compromissos</h2><p>Acompanhe o que foi pago, o que está pendente e o que já venceu.</p></div></div>
            <div className="planning-tools">
              <form className="panel recurring-form" onSubmit={createRecurringExpense}>
                <div className="panel-head"><div><h3>Assinaturas e gastos mensais</h3><p>Netflix, internet, academia, aluguel e outras cobranças fixas.</p></div><CalendarRange size={20}/></div>
                <div className="recurring-fields">
                  <label>Nome<input value={recurringForm.title} onChange={e=>setRecurringForm({...recurringForm,title:e.target.value})} placeholder="Ex.: Netflix"/></label>
                  <label>Categoria<input value={recurringForm.category} onChange={e=>setRecurringForm({...recurringForm,category:e.target.value})}/></label>
                  <label>Valor mensal<input inputMode="decimal" value={recurringForm.amount} onChange={e=>setRecurringForm({...recurringForm,amount:e.target.value})} placeholder="0,00"/></label>
                  <label>Dia do vencimento<input type="number" min="1" max="31" value={recurringForm.dueDay} onChange={e=>setRecurringForm({...recurringForm,dueDay:e.target.value})} placeholder="10"/></label>
                </div>
                <button className="auth-submit" disabled={recurringSaving}>{recurringSaving ? "Salvando..." : "Adicionar gasto mensal"}</button>
              </form>
              <section className="panel scenario-simulator">
                <div className="panel-head"><div><h3>E se eu gastar?</h3><p>Simule usando seu saldo disponível agora.</p></div><Sparkles size={20}/></div>
                <div className="simulator-fields">
                  <label>Valor da compra<input inputMode="decimal" value={simulation.amount} onChange={e=>setSimulation({...simulation,amount:e.target.value})} placeholder="0,00"/></label>
                  <label>Parcelas<input type="number" min="1" max="240" value={simulation.installments} onChange={e=>setSimulation({...simulation,installments:e.target.value})}/></label>
                </div>
                <div className="simulation-result">
                  <span>Disponível cadastrado<b>{money(balance)}</b></span>
                  <span>{simulatedCount > 1 ? "Primeira parcela" : "Impacto da compra"}<b>{money(simulatedImmediateImpact)}</b></span>
                  <span>Compromissos pendentes<b>{money(pendingCommitmentsThisMonth)}</b></span>
                  <span className={simulatedRemaining < 0 ? "negative" : "remaining"}>Saldo projetado<b>{money(simulatedRemaining)}</b></span>
                </div>
                <small>Após a compra: {money(simulatedBalanceAfterPurchase)}. A Caixinha não entra nesta simulação. {simulatedCount > 1 ? `Ainda ficarão ${simulatedCount - 1} parcelas de ${money(simulatedMonthly)} nos meses seguintes. ` : ""}A projeção reserva cobranças e parcelas pendentes até o fim deste mês; gastos variáveis futuros não estão incluídos.</small>
              </section>
            </div>
            {recurringCandidates.length > 0 && <section className="panel recurring-detection">
              <div className="panel-head"><div><h3>Recorrências encontradas</h3><p>A Konta comparou datas e valores semelhantes. Nada será criado sem sua confirmação.</p></div><Sparkles size={20}/></div>
              <div className="recurring-candidate-list">{recurringCandidates.map((candidate)=><article key={`${candidate.merchant}-${candidate.amount}`}>
                <span><CalendarRange size={18}/></span><div><b>{candidate.title}</b><small>{candidate.occurrences} ocorrências · próxima estimativa {new Date(`${candidate.nextDueDate}T12:00:00`).toLocaleDateString("pt-BR")} · confiança {candidate.confidence}%</small></div><strong>{displayMoney(candidate.amount)}</strong><button type="button" disabled={recurringSaving} onClick={()=>acceptRecurringCandidate(candidate)}>Confirmar mensal</button>
              </article>)}</div>
            </section>}
            <form className="panel installment-form" onSubmit={createInstallmentPlan}>
              <div className="panel-head"><div><h3>Novo parcelamento</h3><p>O valor total é dividido em centavos exatos, sem diferença no fechamento.</p></div><Plus size={20}/></div>
              <div className="installment-fields">
                <label>Descrição<input value={installmentForm.title} onChange={(event)=>setInstallmentForm({...installmentForm,title:event.target.value})} placeholder="Ex.: Notebook"/></label>
                <label>Categoria<input value={installmentForm.category} onChange={(event)=>setInstallmentForm({...installmentForm,category:event.target.value})} placeholder="Ex.: Eletrônicos"/></label>
                <label>Valor total<input inputMode="decimal" value={installmentForm.total} onChange={(event)=>setInstallmentForm({...installmentForm,total:event.target.value})} placeholder="0,00"/></label>
                <label>Parcelas<input type="number" min="2" max="240" value={installmentForm.count} onChange={(event)=>setInstallmentForm({...installmentForm,count:event.target.value})}/></label>
                <label>Primeiro vencimento<input type="date" value={installmentForm.firstDueDate} onChange={(event)=>setInstallmentForm({...installmentForm,firstDueDate:event.target.value})}/></label>
                <button className="auth-submit import-button" disabled={installmentSaving}>{installmentSaving ? "Criando..." : "Criar parcelas"}</button>
              </div>
            </form>
            <div className="installment-plans">
              {liveData.plans.map((plan) => {
                const planInstallments = liveData.installments.filter((item) => item.plan_id === plan.id);
                const paidCount = planInstallments.filter((item) => item.status === "paid").length;
                const overdueCount = planInstallments.filter((item) => item.status !== "paid" && item.status !== "cancelled" && new Date(`${item.due_date}T23:59:59`) < new Date()).length;
                return <article className="panel installment-plan" key={plan.id}>
                  <div className="installment-plan-head"><div><h3>{plan.title}</h3><p>{plan.category || "Sem categoria"} · {paidCount} de {plan.total_installments} pagas</p></div><strong>{displayMoney(Number(plan.total_amount))}</strong></div>
                  <div className="installment-statuses"><span className="paid">{paidCount} pagas</span><span>{plan.total_installments - paidCount - overdueCount} pendentes</span>{overdueCount > 0 && <span className="overdue">{overdueCount} atrasadas</span>}</div>
                  <div className="installment-list">{planInstallments.map((item) => {
                    const overdue = item.status !== "paid" && new Date(`${item.due_date}T23:59:59`) < new Date();
                    return <div className={`installment-row ${item.status === "paid" ? "is-paid" : overdue ? "is-overdue" : ""}`} key={item.id}>
                      <div><b>Parcela {item.installment_number}/{plan.total_installments}</b><small>{new Date(`${item.due_date}T12:00:00`).toLocaleDateString("pt-BR")}{overdue ? " · atrasada" : item.status === "paid" ? " · paga" : " · pendente"}</small></div>
                      <strong>{displayMoney(Number(item.amount))}</strong>
                      <button type="button" className={`installment-action ${item.status === "paid" ? "undo" : ""}`} disabled={installmentPaymentSaving === item.id} onClick={()=>toggleInstallmentPaid(item)}>{installmentPaymentSaving === item.id ? "Salvando..." : item.status === "paid" ? "Desfazer pagamento" : "Marcar como paga"}</button>
                    </div>;
                  })}</div>
                </article>;
              })}
              {!dataLoading && liveData.plans.length === 0 && <div className="empty-state">Nenhum parcelamento cadastrado.</div>}
            </div>
            <div className="planning-grid">
              <div className="panel">
                <div className="panel-head"><div><h3>Agenda financeira</h3><p>Registre o pagamento e avance o vencimento.</p></div><CalendarRange size={20}/></div>
                <label className="payment-account-select">Conta usada no pagamento<select value={recurringAccountId} onChange={(event)=>setRecurringAccountId(event.target.value)}><option value="">Sem conta vinculada</option>{liveData.accounts.map((account)=><option value={account.id} key={account.id}>{account.account_label}</option>)}</select></label>
                {liveData.obligations.map(item => <div className="obligation" key={item.id}><span>{new Date(`${item.next_due_date}T12:00:00`).toLocaleDateString("pt-BR",{day:"2-digit",month:"short"})}</span><div><b>{item.title}</b><small>{item.category || item.frequency}</small></div><strong>{displayMoney(Number(item.amount))}</strong><button onClick={()=>payRecurringObligation(item)}>Pagar</button></div>)}
                {liveData.obligations.length === 0 && <div className="empty-state">Nenhum compromisso recorrente cadastrado.</div>}
              </div>
              <div className="panel">
                <div className="panel-head"><div><h3>Metas financeiras</h3><p>Progresso salvo em tempo real</p></div><button className="round-plus" onClick={()=>setGoalModal(true)} aria-label="Criar nova meta"><Plus size={17}/></button></div>
                {liveData.goals.map(goal => {
                  const progress = Math.min(100, Math.round(Number(goal.current_amount) / Number(goal.target_amount) * 100));
                  return <div className="goal" key={goal.id}><div className="goal-top"><span className="goal-icon">🎯</span><div><b>{goal.title}</b><small>{goal.target_date ? new Date(`${goal.target_date}T12:00:00`).toLocaleDateString("pt-BR") : "Sem prazo"}</small></div><strong>{progress}%</strong></div><div className="progress dynamic-progress"><i style={{width:`${progress}%`}}/></div><div className="goal-values"><span>{displayMoney(Number(goal.current_amount))}</span><span>de {displayMoney(Number(goal.target_amount))}</span></div></div>
                })}
                {liveData.goals.length === 0 && <div className="empty-state">Crie sua primeira meta para acompanhar o progresso.</div>}
              </div>
            </div>
          </>}
          {active === "Renda" && <div className="income-layout">
            <form className="panel income-form" onSubmit={saveIncomeProfile}>
              <div className="panel-head"><div><h3>Minha renda e benefícios</h3><p>Informe uma vez; você poderá atualizar quando algo mudar.</p></div><CircleDollarSign size={22}/></div>
              <div className="form-grid">
                <label>Tipo de trabalho<select value={incomeForm.employment_type} onChange={event=>setIncomeForm({...incomeForm,employment_type:event.target.value})}><option value="clt">CLT</option><option value="pj">PJ</option><option value="autonomous">Autônomo</option><option value="public_servant">Servidor público</option><option value="other">Outro</option></select></label>
                <label>Dia do pagamento<input type="number" min="1" max="31" value={incomeForm.payday} onChange={event=>setIncomeForm({...incomeForm,payday:event.target.value})}/></label>
                <label>Salário-base<input type="number" min="0" step="0.01" value={incomeForm.gross_salary} onChange={event=>setIncomeForm({...incomeForm,gross_salary:event.target.value})} placeholder="0,00"/></label>
                <label>Salário líquido<input type="number" min="0" step="0.01" value={incomeForm.net_salary} onChange={event=>setIncomeForm({...incomeForm,net_salary:event.target.value})} placeholder="0,00"/></label>
                <label>Dias trabalhados/mês<input type="number" min="0" max="31" value={incomeForm.workdays_per_month} onChange={event=>setIncomeForm({...incomeForm,workdays_per_month:event.target.value})}/></label>
                <label>Dias presenciais/mês<input type="number" min="0" max="31" value={incomeForm.onsite_days_per_month} onChange={event=>setIncomeForm({...incomeForm,onsite_days_per_month:event.target.value})}/></label>
                <label>Passagem de ida<input type="number" min="0" step="0.01" value={incomeForm.outbound_fare} onChange={event=>setIncomeForm({...incomeForm,outbound_fare:event.target.value})} placeholder="0,00"/></label>
                <label>Passagem de volta<input type="number" min="0" step="0.01" value={incomeForm.return_fare} onChange={event=>setIncomeForm({...incomeForm,return_fare:event.target.value})} placeholder="0,00"/></label>
                <label>VR por dia<input type="number" min="0" step="0.01" value={incomeForm.meal_benefit_daily} onChange={event=>setIncomeForm({...incomeForm,meal_benefit_daily:event.target.value})} placeholder="0,00"/></label>
                <label>VA mensal<input type="number" min="0" step="0.01" value={incomeForm.food_benefit_monthly} onChange={event=>setIncomeForm({...incomeForm,food_benefit_monthly:event.target.value})} placeholder="0,00"/></label>
                <label>Outros benefícios<input type="number" min="0" step="0.01" value={incomeForm.other_benefits_monthly} onChange={event=>setIncomeForm({...incomeForm,other_benefits_monthly:event.target.value})} placeholder="0,00"/></label>
              </div>
              <button className="auth-submit" disabled={incomeSaving}>{incomeSaving ? "Salvando..." : "Salvar minha renda"}</button>
            </form>
            <div className="income-results">
              <article className="income-summary primary"><small>Entrada mensal esperada</small><strong>{displayMoney(Number(incomeProfile?.net_salary || 0))}</strong><span>Pagamento previsto para o dia {incomeProfile?.payday || "—"}</span></article>
              <article className="income-summary"><small>Vale-transporte necessário</small><strong>{displayMoney(transportRequired)}</strong><span>{onsiteDays} dias presenciais</span></article>
              <article className="income-summary"><small>Desconto máximo estimado</small><strong>{displayMoney(employeeTransportShare)}</strong><span>Menor valor entre o custo e 6% do salário-base</span></article>
              <article className="income-summary"><small>Parte estimada da empresa</small><strong>{displayMoney(employerTransportShare)}</strong><span>Valor que excede sua participação</span></article>
              <article className="income-summary"><small>Benefícios previstos</small><strong>{displayMoney(totalBenefits)}</strong><span>VT, VR, VA e outros benefícios cadastrados</span></article>
              <p className="legal-note">Estimativa informativa. Regras de convenções coletivas e da sua empresa podem ser mais favoráveis.</p>
            </div>
          </div>}
          {active === "Mais" && <div className="more-page">
            <div className="section-toolbar"><div><h2>Ferramentas</h2><p>Contas, orçamento, planejamento e ajustes reunidos em um só lugar.</p></div></div>
            <div className="more-grid">
              {[
                ["Pendências", CheckCircle2, "Central de pendências", "Atrasos, confirmações e revisões em uma fila."],
                ["Contas", Wallet, "Contas e cartões", "Saldos, bancos, cartões e conferência."],
                ["Orçamento", PiggyBank, "Orçamento", "Limites mensais por categoria."],
                ["Relatórios", LayoutGrid, "Relatórios", "Gráficos e análise dos seus gastos."],
                ["Renda", CircleDollarSign, "Renda e benefícios", "Salário, vale-transporte e benefícios."],
                ["Configurações", Settings, "Configurações", "Perfil, segurança, aparência e seus dados."]
              ].map(([target,Icon,title,description])=><button key={target} onClick={()=>setActive(target)}><span><Icon size={22}/></span><div><b>{title}</b><small>{description}</small></div><ChevronRight size={18}/></button>)}
            </div>
          </div>}
          {active === "Pendências" && <div className="action-center-page">
            <div className="section-toolbar"><div><h2>O que precisa da sua atenção</h2><p>Somente pendências encontradas nos seus dados. A Konta não cria cobranças nem movimentações.</p></div><span className="result-count">{actionCenterItems.length} itens</span></div>
            <div className="action-summary-grid"><article className="danger"><small>Em atraso</small><strong>{actionCenterSummary.overdue}</strong><span>Prioridade máxima</span></article><article className="warning"><small>Urgentes</small><strong>{actionCenterSummary.urgent}</strong><span>Vencem logo ou aguardam confirmação</span></article><article><small>Para revisar</small><strong>{actionCenterSummary.review}</strong><span>Saldos e importações</span></article><article className="primary"><small>Compromissos listados</small><strong>{displayMoney(actionCenterSummary.totalAmount)}</strong><span>Parcelas e cobranças desta fila</span></article></div>
            {actionCenterItems.length ? <section className="panel action-center-list">{actionCenterItems.map((item)=><button key={item.id} className={`priority-${item.priority}`} onClick={()=>openActionCenterItem(item)}><span className="action-priority"/><div><b>{item.title}</b><small>{item.description}</small></div>{item.amount !== null && <strong>{displayMoney(item.amount)}</strong>}<em>{item.kind === "account" ? "Conferir" : item.kind === "transaction" ? "Revisar" : "Abrir"}<ChevronRight size={15}/></em></button>)}</section> : <div className="empty-feature"><CheckCircle2 size={38}/><h2>Tudo em ordem</h2><p>Não encontramos vencimentos próximos, atrasos ou dados aguardando revisão.</p></div>}
          </div>}
          {active === "Configurações" && <div className="settings-grid">
            <article className="panel settings-card profile-settings"><Fingerprint size={24}/><div><h3>Meu perfil</h3><p>Este nome aparece somente na sua área autenticada.</p><input value={profileName} onChange={(event)=>setProfileName(event.target.value)} maxLength="120"/><button onClick={saveUserProfile} disabled={profileSaving}>{profileSaving ? "Salvando..." : "Salvar perfil"}</button></div></article>
            <article className="panel settings-card"><ShieldCheck size={24}/><div><h3>Privacidade</h3><p>Seus registros usam acesso individual no banco. O aplicativo não solicita senha bancária. HTTPS/TLS protege o tráfego; não oferecemos criptografia ponta a ponta nem criptografia individual de cada campo financeiro neste momento.</p><b>Proteção por usuário ativa</b></div></article>
            <article className="panel settings-card"><Bot size={24}/><div><h3>IA externa e seus dados</h3><p>{AI_CONSENT_NOTICE}</p><b>{aiConsent ? "Autorização ativa" : aiConsentLoaded ? "Nenhum dado será enviado sem autorização" : "Verificando autorização…"}</b><button disabled={!aiConsentLoaded || aiConsentSaving} onClick={aiConsent ? revokeAiConsent : grantAiConsent}>{aiConsentSaving ? "Salvando…" : aiConsent ? "Revogar acesso da IA" : "Autorizar IA gratuita"}</button></div></article>
            <article className="panel settings-card"><CircleDollarSign size={24}/><div><h3>Renda e benefícios</h3><p>Atualize salário, transporte e benefícios sempre que sua rotina mudar.</p><button onClick={()=>setActive("Renda")}>Editar minha renda</button></div></article>
            <article className="panel settings-card"><Bell size={24}/><div><h3>Avisos importantes</h3><p>{Capacitor.isNativePlatform() ? "Receba alertas de vencimentos, parcelas atrasadas e limites do orçamento." : "Consulte vencimentos, atrasos e limites pela central do sino."}</p><button onClick={enableNotifications}>{Capacitor.isNativePlatform() && notificationPermission === "granted" ? "Reprogramar avisos" : Capacitor.isNativePlatform() ? "Ativar notificações" : "Abrir central de avisos"}</button></div></article>
            <article className="panel settings-card"><ShieldCheck size={24}/><div><h3>Diagnóstico técnico privado</h3><p>Erros são registrados apenas com código, área, plataforma e versão. Nunca enviamos saldo, valor, descrição, extrato, e-mail ou senha.</p><b>Monitoramento seguro ativo</b></div></article>
            {Capacitor.isNativePlatform() && <article className="panel settings-card"><Sparkles size={24}/><div><h3>Versão e novidades</h3><p>Consulte as melhorias da versão instalada e saiba o que mudou na Konta.</p><b>Versão 1.0.0-beta.15</b><button onClick={()=>window.dispatchEvent(new Event("konta:show-release-notes"))}>Ver o que há de novo</button></div></article>}
            <article className="panel settings-card"><span className="settings-theme-icon">{theme === "dark" ? <Moon size={24}/> : <Sun size={24}/>}</span><div><h3>Aparência</h3><p>Use a Konta com conforto à noite. Sua escolha fica salva neste aparelho.</p><button onClick={()=>setTheme(theme === "dark" ? "light" : "dark")}>{theme === "dark" ? "Usar modo claro" : "Ativar modo noturno"}</button></div></article>
            <article className="panel settings-card"><LayoutGrid size={24}/><div><h3>Konta + Vistall</h3><p>A Konta faz parte da Vistall. Conheça nossos sites e sistemas web.</p><a className="vistall-settings-link" href={VISTALL_URL} target="_blank" rel="noopener noreferrer">Abrir plataforma Vistall <ArrowUpRight size={16}/></a></div></article>
            <article className="panel settings-card"><Fingerprint size={24}/><div><h3>Verificação em duas etapas</h3><p>Use um código temporário do Google Authenticator, Microsoft Authenticator, Authy ou gerenciador compatível. O recurso TOTP é gratuito.</p><b>{mfaEnabled ? "Proteção reforçada ativa" : "Recomendado para dados financeiros"}</b><button disabled={mfaLoading} onClick={mfaEnabled ? disableMfa : startMfaEnrollment}>{mfaLoading ? "Processando…" : mfaEnabled ? "Desativar verificação" : "Ativar gratuitamente"}</button></div></article>
            <article className="panel settings-card"><LockKeyhole size={24}/><div><h3>Segurança da conta</h3><p>Sessões protegidas pelo Supabase Auth, encerramento após 30 minutos sem atividade e saída global quando solicitada.</p><button onClick={logout}>Sair de todos os aparelhos</button></div></article>
            <article className="panel settings-card audit-history-card"><History size={24}/><div><h3>Histórico de segurança</h3><p>Registro somente para leitura das alterações financeiras feitas na sua conta.</p>
              {legalAcceptanceRecord && <div className="legal-proof"><ShieldCheck size={15}/><span><b>Termos e privacidade aceitos</b><small>Versão {legalAcceptanceRecord.terms_version} · {new Date(legalAcceptanceRecord.accepted_at).toLocaleString("pt-BR")} · {legalAcceptanceRecord.source}</small></span></div>}
              {auditHistoryLoading ? <div className="audit-empty">Carregando histórico protegido…</div> : <div className="audit-history-list">{auditHistory.map((event)=><div key={event.id}><span className={`audit-action ${event.action}`}>{event.action === "created" ? <Plus size={13}/> : event.action === "deleted" ? <Trash2 size={13}/> : <Pencil size={13}/>}</span><span><b>{auditEntityLabels[event.entity_type] || event.entity_type} {auditActionLabels[event.action] || event.action}</b><small>{new Date(event.occurred_at).toLocaleString("pt-BR")}</small></span></div>)}{!auditHistory.length && <div className="audit-empty">Nenhuma alteração financeira registrada ainda.</div>}</div>}
            </div></article>
            <article className="panel settings-card danger-settings"><Trash2 size={24}/><div><h3>Limpar dados financeiros</h3><p>Apaga contas, movimentações, parcelas, metas, orçamentos, renda, importações e histórico da IA. Seu login e nome são preservados.</p><button onClick={()=>{setClearDataConfirmation("");setClearDataModal(true);}}>Iniciar limpeza</button></div></article>
            <article className="panel settings-card danger-settings delete-account-card"><Trash2 size={24}/><div><h3>Excluir minha conta</h3><p>Remove definitivamente seu login, perfil e todos os dados vinculados. Esta ação não pode ser desfeita.</p><button onClick={()=>{setDeleteAccountConfirmation("");setDeleteAccountPassword("");setDeleteAccountModal(true);}}>Excluir conta do aplicativo</button></div></article>
          </div>}
        </section>}
      </section>

      <button className="floating-chat" onClick={() => setChat(true)} aria-label="Abrir assistente"><MessageCircle size={24}/></button>

      {selectedCard && selectedCardSummary && <div className="modal-overlay" onClick={()=>!cardPaymentSaving && setSelectedCard(null)}>
        <section className="connect-modal card-statement-modal" onClick={(event)=>event.stopPropagation()}>
          <button type="button" className="modal-close" disabled={cardPaymentSaving} onClick={()=>setSelectedCard(null)} aria-label="Fechar fatura"><X size={18}/></button>
          <div className="modal-icon"><CreditCard size={23}/></div>
          <p className="eyebrow">CARTÃO DE CRÉDITO</p>
          <h2>{selectedCard.account_label}</h2>
          <p className="modal-copy">Compras entram na fatura pelo dia de fechamento. O pagamento reduz a conta bancária, mas não duplica o gasto nos relatórios.</p>
          <div className="card-limit-summary"><span><small>Limite usado</small><strong>{displayMoney(selectedCardSummary.usedLimit)}</strong></span><span><small>Disponível</small><strong>{displayMoney(selectedCardSummary.availableLimit)}</strong></span></div>
          <div className="statement-grid">
            <article><small>Fatura atual</small><strong>{displayMoney(selectedCardSummary.current.remaining)}</strong><span>Fecha {selectedCardSummary.current.close.toLocaleDateString("pt-BR")} · vence {selectedCardSummary.current.due.toLocaleDateString("pt-BR")}</span><em>{displayMoney(selectedCardSummary.current.paid)} já pagos</em></article>
            <article><small>Próxima fatura</small><strong>{displayMoney(selectedCardSummary.next.remaining)}</strong><span>Fecha {selectedCardSummary.next.close.toLocaleDateString("pt-BR")} · vence {selectedCardSummary.next.due.toLocaleDateString("pt-BR")}</span><em>{selectedCardSummary.next.purchases.length} compra(s)</em></article>
          </div>
          <div className="statement-purchases"><b>Compras da fatura atual</b>{selectedCardSummary.current.purchases.map((entry)=><div key={entry.id || `${entry.occurred_at}-${entry.description}`}><span><b>{entry.description}</b><small>{new Date(entry.occurred_at).toLocaleDateString("pt-BR")} · {entry.category || "Outros"}</small></span><strong>{displayMoney(Number(entry.amount))}</strong></div>)}{!selectedCardSummary.current.purchases.length && <div className="empty-state">Nenhuma compra nesta fatura.</div>}</div>
          {selectedCardSummary.current.remaining > 0 && <form className="card-payment-form" onSubmit={payCardStatement}>
            <label>Conta para pagamento<select value={cardPaymentAccountId} onChange={(event)=>setCardPaymentAccountId(event.target.value)}><option value="">Selecione</option>{liveData.accounts.filter((account)=>account.account_type !== "credit").map((account)=><option key={account.id} value={account.id}>{account.institution_name} · {account.account_label}</option>)}</select></label>
            <label>Valor a pagar<input inputMode="decimal" value={cardPaymentAmount} onChange={(event)=>setCardPaymentAmount(event.target.value)} placeholder="0,00"/></label>
            <button className="auth-submit" disabled={cardPaymentSaving || !cardPaymentAccountId}>{cardPaymentSaving ? "Registrando..." : "Registrar pagamento"}</button>
          </form>}
          {selectedCardSummary.current.remaining === 0 && <div className="statement-paid"><CheckCircle2 size={18}/>Fatura atual paga</div>}
        </section>
      </div>}

      {reconcilingAccount && <div className="modal-overlay" onClick={()=>!reconcileSaving && setReconcilingAccount(null)}>
        <form className="connect-modal reconciliation-modal" onSubmit={reconcileAccount} onClick={(event)=>event.stopPropagation()}>
          <button type="button" className="modal-close" disabled={reconcileSaving} onClick={()=>setReconcilingAccount(null)} aria-label="Fechar conciliação"><X size={18}/></button>
          <div className="modal-icon"><CheckCircle2 size={23}/></div>
          <p className="eyebrow">CONFERÊNCIA DE SALDO</p>
          <h2>{reconcilingAccount.account_label}</h2>
          <p className="modal-copy">Compare o valor calculado pela Konta com o saldo que aparece no banco. A diferença ficará registrada; nenhum lançamento artificial será criado.</p>
          <div className="reconciliation-current"><span><small>Saldo calculado pela Konta</small><strong>{displayMoney(calculatedAccountBalance(reconcilingAccount))}</strong></span><span><small>Diferença encontrada</small><strong className={parseBrazilianNumber(reconcileBalance) - calculatedAccountBalance(reconcilingAccount) === 0 ? "positive" : "negative"}>{displayMoney(parseBrazilianNumber(reconcileBalance) - calculatedAccountBalance(reconcilingAccount))}</strong></span></div>
          <label>Saldo exibido no banco<input inputMode="decimal" value={reconcileBalance} onChange={(event)=>setReconcileBalance(event.target.value)} placeholder="0,00"/></label>
          <label>Observação opcional<input value={reconcileNote} maxLength="240" onChange={(event)=>setReconcileNote(event.target.value)} placeholder="Ex.: conferido pelo aplicativo do banco"/></label>
          {reconciliationInsight && <div className="reconciliation-explanation"><b>Por que pode existir essa diferença?</b>{reconciliationInsight.causes.map((cause)=><p key={cause}>{cause}</p>)}</div>}
          <div className="reconciliation-safety"><ShieldCheck size={16}/><span><b>Sem lançamento artificial</b><small>A confirmação apenas estabelece este saldo como novo ponto de partida e guarda a diferença no histórico de conferências.</small></span></div>
          {liveData.reconciliations.some((item)=>item.account_id === reconcilingAccount.id) && <div className="reconciliation-history"><b>Últimas conferências</b>{liveData.reconciliations.filter((item)=>item.account_id === reconcilingAccount.id).slice(0,3).map((item)=><span key={item.id}><small>{new Date(item.reconciled_at).toLocaleDateString("pt-BR")}</small><strong>{displayMoney(Number(item.informed_balance))}</strong><em className={Math.abs(Number(item.difference)) < 0.01 ? "positive" : "negative"}>{Number(item.difference) > 0 ? "+" : ""}{displayMoney(Number(item.difference))}</em></span>)}</div>}
          <button className="auth-submit" disabled={reconcileSaving}>{reconcileSaving ? "Conferindo…" : "Confirmar saldo e registrar diferença"}</button>
          <small className="secure-caption"><ShieldCheck size={12}/> Saldo e histórico são gravados juntos ou a operação é cancelada.</small>
        </form>
      </div>}

      {notificationCenter && <div className="modal-overlay" onClick={()=>setNotificationCenter(false)}>
        <section className="connect-modal notification-center" onClick={(event)=>event.stopPropagation()}>
          <button type="button" className="modal-close" onClick={()=>setNotificationCenter(false)} aria-label="Fechar avisos"><X size={18}/></button>
          <div className="modal-icon"><Bell size={22}/></div>
          <p className="eyebrow">CENTRAL DE AVISOS</p>
          <h2>O que precisa da sua atenção</h2>
          <p className="modal-copy">Avisos calculados agora com seus vencimentos, parcelas e limites reais.</p>
          <div className="notification-list">
            {financialAlerts.map((alert)=><button key={alert.key} className={`notification-item ${alert.type}`} onClick={()=>{setActive(alert.target);setNotificationCenter(false);}}>
              <span><Bell size={15}/></span><div><b>{alert.title}</b><small>{alert.body}</small></div><ChevronRight size={16}/>
            </button>)}
            {!financialAlerts.length && <div className="empty-state">Nenhum aviso importante neste momento.</div>}
          </div>
          {Capacitor.isNativePlatform() && <button className="auth-submit" onClick={enableNotifications}>{notificationPermission === "granted" ? "Atualizar notificações do aparelho" : "Ativar notificações no aparelho"}</button>}
        </section>
      </div>}

      {mfaEnrollment && <div className="modal-overlay">
        <form className="connect-modal mfa-enrollment" onSubmit={confirmMfaEnrollment}>
          <button type="button" className="modal-close" onClick={async()=>{await supabase.auth.mfa.unenroll({factorId:mfaEnrollment.factorId}).catch(()=>{});setMfaEnrollment(null);setMfaCode("");setMfaError("");}} aria-label="Cancelar configuração"><X size={18}/></button>
          <div className="modal-icon"><Fingerprint size={23}/></div>
          <p className="eyebrow">PROTEÇÃO GRATUITA TOTP</p>
          <h2>Conecte seu autenticador</h2>
          <p className="modal-copy">Escaneie o QR code com um aplicativo autenticador. Depois digite o código de 6 números para confirmar.</p>
          <img className="mfa-qr" src={mfaEnrollment.qrCode} alt="QR code para configurar o autenticador"/>
          <label>Chave manual<input className="mfa-secret" readOnly value={mfaEnrollment.secret}/></label>
          <label>Código de confirmação<input inputMode="numeric" autoComplete="one-time-code" maxLength="6" value={mfaCode} onChange={(event)=>setMfaCode(event.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="000000"/></label>
          {mfaError && <div className="auth-error">{mfaError}</div>}
          <p className="mfa-warning">Guarde a chave em local seguro. Se perder o autenticador e a chave, será necessário recuperar o acesso administrativamente.</p>
          <button className="auth-submit" disabled={mfaLoading}>{mfaLoading ? "Confirmando…" : "Ativar proteção em duas etapas"}</button>
        </form>
      </div>}

      {clearDataModal && <div className="modal-overlay" onClick={()=>!clearDataSaving && setClearDataModal(false)}>
        <form className="connect-modal clear-data-modal" onSubmit={clearFinancialData} onClick={(event)=>event.stopPropagation()}>
          <button type="button" className="modal-close" disabled={clearDataSaving} onClick={()=>setClearDataModal(false)} aria-label="Fechar limpeza"><X size={18}/></button>
          <div className="modal-icon danger"><Trash2 size={22}/></div>
          <p className="eyebrow">ZONA DE PERIGO</p>
          <h2>Limpar meus dados?</h2>
          <p className="modal-copy">Esta ação apaga permanentemente todos os registros financeiros e conversas da Konta. Seu login e perfil não serão excluídos.</p>
          <ul className="clear-data-list"><li>Contas e movimentações</li><li>Parcelas, assinaturas e metas</li><li>Orçamentos, renda e importações</li><li>Histórico de conversas com a IA</li></ul>
          <label>Digite <b>LIMPAR</b> para confirmar<input value={clearDataConfirmation} onChange={(event)=>setClearDataConfirmation(event.target.value)} autoComplete="off" placeholder="LIMPAR"/></label>
          <button className="danger-submit" disabled={clearDataSaving || clearDataConfirmation !== "LIMPAR"}>{clearDataSaving ? "Limpando com segurança..." : "Apagar dados permanentemente"}</button>
          <button type="button" className="secondary-form-button" disabled={clearDataSaving} onClick={()=>setClearDataModal(false)}>Cancelar</button>
        </form>
      </div>}

      {deleteAccountModal && <div className="modal-overlay" onClick={()=>!deleteAccountSaving && setDeleteAccountModal(false)}>
        <form className="connect-modal clear-data-modal delete-account-modal" onSubmit={deleteUserAccount} onClick={(event)=>event.stopPropagation()}>
          <button type="button" className="modal-close" disabled={deleteAccountSaving} onClick={()=>setDeleteAccountModal(false)} aria-label="Fechar exclusão de conta"><X size={18}/></button>
          <div className="modal-icon danger"><Trash2 size={22}/></div>
          <p className="eyebrow">EXCLUSÃO DEFINITIVA</p>
          <h2>Excluir sua conta Konta?</h2>
          <p className="modal-copy">Seu acesso será encerrado e todos os dados associados serão apagados permanentemente.</p>
          <ul className="clear-data-list"><li>Login e perfil pessoal</li><li>Contas, movimentações e extratos importados</li><li>Parcelas, assinaturas, metas e orçamentos</li><li>Renda e histórico de conversas com a Konta</li></ul>
          <label>Digite <b>EXCLUIR MINHA CONTA</b><input value={deleteAccountConfirmation} onChange={(event)=>setDeleteAccountConfirmation(event.target.value)} autoComplete="off" placeholder="EXCLUIR MINHA CONTA"/></label>
          <label>Confirme sua senha atual<input type="password" value={deleteAccountPassword} onChange={(event)=>setDeleteAccountPassword(event.target.value)} autoComplete="current-password" placeholder="Sua senha"/></label>
          <button className="danger-submit" disabled={deleteAccountSaving || deleteAccountConfirmation !== "EXCLUIR MINHA CONTA" || !deleteAccountPassword}>{deleteAccountSaving ? "Excluindo conta com segurança..." : "Excluir conta permanentemente"}</button>
          <button type="button" className="secondary-form-button" disabled={deleteAccountSaving} onClick={()=>setDeleteAccountModal(false)}>Cancelar e manter minha conta</button>
        </form>
      </div>}

      {editingEntry && <div className="modal-overlay" onClick={()=>setEditingEntry(null)}>
        <form className="connect-modal entry-editor" onSubmit={updateEntry} onClick={event=>event.stopPropagation()}>
          <button type="button" className="modal-close" onClick={()=>setEditingEntry(null)} aria-label="Fechar edição"><X size={18}/></button>
          <p className="eyebrow">CORRIGIR MOVIMENTAÇÃO</p><h2>Editar lançamento</h2>
          <div className="entry-type-switch" role="group" aria-label="Tipo da movimentação">
            <button type="button" className={editingEntry.direction === "income" ? "selected income-choice" : ""} onClick={()=>setEditingEntry({...editingEntry,direction:"income"})}><ArrowDownLeft size={18}/><span><b>Recebimento</b><small>Dinheiro que entrou</small></span></button>
            <button type="button" className={editingEntry.direction === "expense" ? "selected expense-choice" : ""} onClick={()=>setEditingEntry({...editingEntry,direction:"expense"})}><ArrowUpRight size={18}/><span><b>Gasto</b><small>Dinheiro que saiu</small></span></button>
          </div>
          <div className="edit-entry-fields">
            <label>Valor (R$)<input inputMode="decimal" value={editingEntry.amount} onChange={e=>setEditingEntry({...editingEntry,amount:e.target.value})}/></label>
            <label>Descrição<input value={editingEntry.description} onChange={e=>setEditingEntry({...editingEntry,description:e.target.value})}/></label>
            <label>Categoria<input value={editingEntry.category} onChange={e=>setEditingEntry({...editingEntry,category:e.target.value})}/></label>
            <label>Conta<select value={editingEntry.account_id} onChange={e=>setEditingEntry({...editingEntry,account_id:e.target.value})}><option value="">Sem conta</option>{liveData.accounts.map((account)=><option value={account.id} key={account.id}>{account.account_label}</option>)}</select></label>
            <label>Data<input type="date" value={editingEntry.date} onChange={e=>setEditingEntry({...editingEntry,date:e.target.value})}/></label>
            <label>Situação<select value={editingEntry.status} onChange={e=>setEditingEntry({...editingEntry,status:e.target.value})}><option value="settled">Pago/recebido</option><option value="pending">Pendente</option><option value="cancelled">Cancelado</option></select></label>
          </div>
          <label className="learn-category-check"><input type="checkbox" checked={editingEntry.learnCategory} onChange={e=>setEditingEntry({...editingEntry,learnCategory:e.target.checked})}/><span>Aprender esta categoria para descrições parecidas no futuro</span></label>
          <button className="auth-submit" disabled={editEntrySaving}>{editEntrySaving ? "Salvando..." : "Salvar correção"}</button>
        </form>
      </div>}

      {goalModal && <div className="modal-overlay" onClick={()=>setGoalModal(false)}>
        <form className="connect-modal goal-editor" onSubmit={createGoal} onClick={event=>event.stopPropagation()}>
          <button type="button" className="modal-close" onClick={()=>setGoalModal(false)} aria-label="Fechar criação de meta"><X size={18}/></button>
          <div className="modal-icon"><Target size={23}/></div>
          <p className="eyebrow">NOVA META</p><h2>O que você quer conquistar?</h2>
          <p className="modal-copy">Defina o valor e acompanhe o progresso automaticamente na página inicial.</p>
          <div className="edit-entry-fields goal-fields">
            <label className="goal-title-field">Nome da meta<input value={goalForm.title} onChange={e=>setGoalForm({...goalForm,title:e.target.value})} placeholder="Ex.: Viagem, reserva, quitar dívida"/></label>
            <label>Valor desejado (R$)<input inputMode="decimal" value={goalForm.target} onChange={e=>setGoalForm({...goalForm,target:e.target.value})} placeholder="0,00"/></label>
            <label>Já tenho (R$)<input inputMode="decimal" value={goalForm.current} onChange={e=>setGoalForm({...goalForm,current:e.target.value})} placeholder="0,00"/></label>
            <label>Prazo opcional<input type="date" value={goalForm.date} onChange={e=>setGoalForm({...goalForm,date:e.target.value})}/></label>
          </div>
          <button className="auth-submit" disabled={goalSaving}>{goalSaving ? "Criando..." : "Criar minha meta"}</button>
        </form>
      </div>}

      {chat && <div className="chat-overlay" onClick={() => setChat(false)}>
        <div className="chat" onClick={(e) => e.stopPropagation()}>
          <div className="chat-header">
            <div className="bot-avatar"><img src="/konta-mark.png" alt="Konta"/></div>
            <div><b>Konta</b><small><i/> sua assistente financeira</small></div>
            <button onClick={() => setChat(false)}><X size={20}/></button>
          </div>
          <div className="chat-body">
            <div className="whatsapp-note">Chat seguro dentro do aplicativo</div>
            {!aiConsent && <div className="ai-consent-card">
              <b>A IA externa está bloqueada</b>
              <p>{AI_CONSENT_NOTICE}</p>
              <button disabled={!aiConsentLoaded || aiConsentSaving} onClick={grantAiConsent}>{aiConsentSaving ? "Salvando…" : aiConsentLoaded ? "Li e autorizo a IA gratuita" : "Verificando…"}</button>
              <small>Registrar gastos e fazer simulações simples continuam locais e não precisam dessa autorização.</small>
            </div>}
            {messages.map((m, i) => <div key={i} className={`bubble ${m.from}`}>{m.text}{m.basis && <em className="ai-basis"><ShieldCheck size={12}/>{m.basis}</em>}<small>Agora</small></div>)}
            {aiThinking && <div className="bubble ai typing-bubble">Analisando seus dados com segurança…<small>Agora</small></div>}
            <div className="quick-replies">
              {["Registrar lanche de R$ 25", "Analisar meus gastos", "Simular minha meta"].map(q => <button key={q} disabled={aiThinking} onClick={() => send(q)}>{q}</button>)}
            </div>
          </div>
          <div className="chat-input"><input value={input} disabled={aiThinking} onChange={e=>setInput(e.target.value)} onKeyDown={e=>e.key==="Enter"&&send()} placeholder={aiThinking ? "Analisando…" : "Pergunte sobre suas finanças..."}/><button disabled={aiThinking || !input.trim()} onClick={()=>send()} aria-label="Enviar mensagem"><Send size={18}/></button></div>
        </div>
      </div>}
    </main>
  );
}
