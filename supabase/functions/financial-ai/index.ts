import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

const MODEL = "gemini-3.5-flash";
const AI_POLICY_VERSION = "2026-08-03-v2";
const allowedOrigins = new Set([
  "https://konta-sable.vercel.app",
  "http://localhost",
  "capacitor://localhost"
]);
const number = (value: unknown) => Number(value || 0);
const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const monthKey = (value: string) => String(value).slice(0, 7);

Deno.serve(async (request: Request) => {
  const origin = request.headers.get("origin");
  const originAllowed = !origin || allowedOrigins.has(origin) || /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin);
  const cors = {
    ...(originAllowed && origin ? { "Access-Control-Allow-Origin": origin } : {}),
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin"
  };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...cors, "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" }
    });
  if (!originAllowed) return json({ error: "Origem não autorizada" }, 403);
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (request.method !== "POST") return json({ error: "Método não permitido" }, 405);
  const authHeader = request.headers.get("Authorization");
  if (!authHeader) return json({ error: "Não autorizado" }, 401);
  const apiKey = Deno.env.get("GEMINI_API_KEY");
  if (!apiKey) return json({ error: "IA ainda não configurada", code: "AI_NOT_CONFIGURED" }, 503);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: authHeader } } }
  );
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) return json({ error: "Sessão inválida" }, 401);

  const consentResult = await supabase.from("user_consents")
    .select("id,policy_version,scopes,expires_at")
    .eq("kind", "ai_processing")
    .is("revoked_at", null)
    .maybeSingle();
  const consent = consentResult.data;
  const consentExpired = consent?.expires_at && new Date(consent.expires_at) <= new Date();
  if (consentResult.error || !consent || consentExpired || consent.policy_version !== AI_POLICY_VERSION
    || !Array.isArray(consent.scopes) || !consent.scopes.includes("financial_summary") || !consent.scopes.includes("chat_history")) {
    return json({ error: "Autorize o processamento pela IA nas configurações de privacidade.", code: "AI_CONSENT_REQUIRED" }, 403);
  }

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
  const rateWindow = new Date(Date.now() - 60_000).toISOString();
  const cleanupCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const [rateInsert, rateCount, rateCleanup] = await Promise.all([
    admin.from("ai_request_events").insert({ user_id: user.id }),
    admin.from("ai_request_events").select("id", { count: "exact", head: true })
      .eq("user_id", user.id).gte("occurred_at", rateWindow),
    admin.from("ai_request_events").delete().lt("occurred_at", cleanupCutoff)
  ]);
  if (rateCleanup.error) console.error("financial-ai rate cleanup failed", rateCleanup.error.code);
  if (rateInsert.error || rateCount.error) return json({ error: "Não foi possível validar o limite de segurança." }, 500);
  if (Number(rateCount.count || 0) >= 10) {
    return json({ error: "Muitas análises em pouco tempo. Aguarde um minuto.", code: "RATE_LIMITED" }, 429);
  }

  const body = await request.json().catch(() => ({}));
  const question = String(body.question || "").trim().slice(0, 700);
  if (!question) return json({ error: "Pergunta obrigatória" }, 400);
  const history = (Array.isArray(body.history) ? body.history : [])
    .slice(-10)
    .map((item: { role?: unknown; text?: unknown }) => ({
      role: item?.role === "model" ? "model" : "user",
      parts: [{ text: String(item?.text || "").trim().slice(0, 500) }]
    }))
    .filter((item: { parts: Array<{ text: string }> }) => item.parts[0].text);

  const now = new Date();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(now);
  const currentMonth = today.slice(0, 7);
  const previousDate = new Date(`${currentMonth}-15T12:00:00-03:00`);
  previousDate.setMonth(previousDate.getMonth() - 1);
  const previousMonth = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(previousDate).slice(0, 7);
  const since = new Date(now);
  since.setMonth(since.getMonth() - 12);

  const [transactionResult, incomeResult, installmentResult, obligationResult, goalResult, budgetResult, accountResult] = await Promise.all([
    supabase.from("transactions")
      .select("direction,amount,description,category,occurred_at,pending")
      .gte("occurred_at", since.toISOString())
      .order("occurred_at", { ascending: false })
      .limit(2000),
    supabase.from("income_profiles")
      .select("employment_type,gross_salary,net_salary,payday,workdays_per_month,onsite_days_per_month,outbound_fare,return_fare,meal_benefit_daily,food_benefit_monthly,other_benefits_monthly")
      .maybeSingle(),
    supabase.from("installments")
      .select("amount,due_date,status,installment_number,installment_plans(title,total_installments)")
      .order("due_date")
      .limit(500),
    supabase.from("recurring_obligations")
      .select("title,category,amount,frequency,next_due_date,remaining_installments,status")
      .eq("status", "active")
      .order("next_due_date")
      .limit(200),
    supabase.from("financial_goals")
      .select("title,target_amount,current_amount,target_date,status")
      .in("status", ["active", "paused"])
      .order("created_at", { ascending: false })
      .limit(50),
    supabase.from("monthly_budgets")
      .select("month,category,limit_amount")
      .gte("month", `${previousMonth}-01`)
      .order("month", { ascending: false })
      .limit(200),
    supabase.from("financial_accounts")
      .select("account_type,current_balance,balance_updated_at")
      .limit(50)
  ]);
  const results = [transactionResult, incomeResult, installmentResult, obligationResult, goalResult, budgetResult, accountResult];
  if (results.some((result) => result.error)) {
    console.error("financial-ai data query failed", results.map((result) => result.error?.code || null));
    return json({ error: "Não foi possível consultar seus dados agora" }, 500);
  }

  const monthly: Record<string, { income: number; expense: number; pendingExpense: number; balance: number; categories: Record<string, number> }> = {};
  for (const entry of transactionResult.data || []) {
    const month = monthKey(entry.occurred_at);
    monthly[month] ||= { income: 0, expense: 0, pendingExpense: 0, balance: 0, categories: {} };
    const amount = number(entry.amount);
    if (entry.direction === "income") monthly[month].income += amount;
    else {
      monthly[month].expense += amount;
      if (entry.pending) monthly[month].pendingExpense += amount;
      const category = String(entry.category || "Outros").slice(0, 60);
      monthly[month].categories[category] = (monthly[month].categories[category] || 0) + amount;
    }
  }
  for (const value of Object.values(monthly)) {
    value.income = round(value.income);
    value.expense = round(value.expense);
    value.pendingExpense = round(value.pendingExpense);
    value.balance = round(value.income - value.expense);
    for (const category of Object.keys(value.categories)) value.categories[category] = round(value.categories[category]);
  }

  const needsTransactionDetails = /(?:onde|qual|quais|compra|comprei|gastei|gasto|transa[cç][aã]o|lanche|delivery|mercado|loja|estabelecimento|descri[cç][aã]o)/i.test(question);
  const recentTransactions = (transactionResult.data || []).slice(0, needsTransactionDetails ? 20 : 10).map((entry) => ({
    date: String(entry.occurred_at).slice(0, 10),
    direction: entry.direction,
    amount: number(entry.amount),
    category: entry.category || "Outros",
    ...(needsTransactionDetails ? { description: String(entry.description || "Sem descrição").slice(0, 80) } : {}),
    pending: Boolean(entry.pending)
  }));
  const installments = (installmentResult.data || []).map((item) => {
    const plan = Array.isArray(item.installment_plans) ? item.installment_plans[0] : item.installment_plans;
    return {
      title: plan?.title || "Parcelamento",
      number: item.installment_number,
      total: plan?.total_installments,
      amount: number(item.amount),
      dueDate: item.due_date,
      status: item.status
    };
  });
  const pendingInstallments = installments.filter((item) => item.status === "pending" || item.status === "overdue");
  const installmentsDueThisMonth = round(pendingInstallments
    .filter((item) => monthKey(item.dueDate) === currentMonth)
    .reduce((sum, item) => sum + item.amount, 0));

  const obligations = (obligationResult.data || []).map((item) => ({
    title: String(item.title).slice(0, 100),
    category: item.category || "Outros",
    amount: number(item.amount),
    frequency: item.frequency,
    nextDueDate: item.next_due_date,
    remainingInstallments: item.remaining_installments
  }));
  const monthlyRecurring = round(obligations.reduce((sum, item) => {
    if (item.frequency === "weekly") return sum + item.amount * 4.33;
    if (item.frequency === "yearly") return sum + item.amount / 12;
    return sum + item.amount;
  }, 0));

  const goals = (goalResult.data || []).map((item) => ({
    title: String(item.title).slice(0, 100),
    targetAmount: number(item.target_amount),
    currentAmount: number(item.current_amount),
    progressPercent: number(item.target_amount) > 0 ? round(number(item.current_amount) / number(item.target_amount) * 100) : 0,
    targetDate: item.target_date,
    status: item.status
  }));
  const budgets = (budgetResult.data || []).map((item) => {
    const month = monthKey(item.month);
    const category = String(item.category).slice(0, 60);
    const spent = monthly[month]?.categories[category] || 0;
    const limit = number(item.limit_amount);
    return { month, category, limit, spent, remaining: round(limit - spent), usedPercent: limit > 0 ? round(spent / limit * 100) : 0 };
  });
  const accounts = accountResult.data || [];
  const reserveAccounts = accounts.filter((account) => ["savings", "investment"].includes(account.account_type));
  const availableAccounts = accounts.filter((account) => !["savings", "investment", "credit"].includes(account.account_type));
  const availableBalance = round(availableAccounts.reduce((sum, account) => sum + number(account.current_balance), 0));
  const reservedBalance = round(reserveAccounts.reduce((sum, account) => sum + number(account.current_balance), 0));
  const accountSummary = {
    count: accounts.length,
    availableBalance,
    reservedBalance,
    netWorth: round(availableBalance + reservedBalance),
    reserveIsAvailableForSpending: false,
    balanceLastUpdatedAt: accounts.map((account) => account.balance_updated_at).filter(Boolean).sort().at(-1) || null
  };

  let incomeAndBenefits = null;
  if (incomeResult.data) {
    const profile = incomeResult.data;
    const salaryBase = number(profile.gross_salary);
    const onsiteDays = number(profile.onsite_days_per_month);
    const transportRequired = onsiteDays * (number(profile.outbound_fare) + number(profile.return_fare));
    const employeeTransportShare = Math.min(transportRequired, salaryBase * 0.06);
    incomeAndBenefits = {
      employmentType: profile.employment_type,
      grossSalary: salaryBase,
      netSalary: number(profile.net_salary),
      payday: number(profile.payday),
      workdaysPerMonth: number(profile.workdays_per_month),
      onsiteDaysPerMonth: onsiteDays,
      transportRequired: round(transportRequired),
      employeeTransportShare: round(employeeTransportShare),
      employerTransportShare: round(Math.max(0, transportRequired - employeeTransportShare)),
      mealBenefit: round(onsiteDays * number(profile.meal_benefit_daily)),
      foodBenefit: number(profile.food_benefit_monthly),
      otherBenefits: number(profile.other_benefits_monthly)
    };
  }

  const current = monthly[currentMonth] || { income: 0, expense: 0, pendingExpense: 0, balance: 0, categories: {} };
  const netIncome = number(incomeAndBenefits?.netSalary);
  const snapshot = {
    referenceDate: today,
    currentMonth,
    currentMonthSummary: current,
    previousMonthSummary: monthly[previousMonth] || null,
    last12Months: monthly,
    incomeAndBenefits,
    registeredAccounts: accountSummary,
    recurringCommitments: { estimatedMonthlyTotal: monthlyRecurring, items: obligations },
    pendingInstallments: { dueThisMonth: installmentsDueThisMonth, items: pendingInstallments.slice(0, 80) },
    budgets,
    goals,
    recentTransactions,
    planning: {
      configuredNetIncome: netIncome,
      estimatedFreeAfterRecurringAndThisMonthInstallments: netIncome > 0
        ? round(netIncome - monthlyRecurring - installmentsDueThisMonth)
        : null
    }
  };

  const system = `Você é Konta, uma assistente financeira pessoal brasileira inteligente, acolhedora e prática. Sua personalidade é clara, atenta e sem julgamentos. Você interpreta os dados reais do usuário e fala como uma parceira de confiança, sem infantilizar e sem parecer um robô.

REGRAS DE RACIOCÍNIO E RESPOSTA:
- Responda primeiro à pergunta exata. Depois mostre, em poucas linhas, os números que sustentam a conclusão.
- Use exclusivamente o snapshot fornecido. Nunca invente transações, saldos, tendências, datas ou valores.
- Os totais já foram calculados pelo servidor: preserve-os. Faça apenas contas simples necessárias à pergunta e explique a premissa.
- Entenda referências da conversa como “isso”, “aquele gasto” e “esse mês” usando o histórico.
- Para “estou gastando demais?”, avalie orçamento por categoria, proporção da renda, compromissos fixos e comparação com o mês anterior. Se algo faltar, diga exatamente o que falta.
- Em simulações, desconte renda líquida configurada, compromissos recorrentes, parcelas pendentes do mês e o novo gasto. Não trate gastos variáveis futuros como conhecidos.
- “Saldo de contas cadastradas” pode estar desatualizado. Não o chame de saldo bancário em tempo real. “Balanço do mês” é receitas menos despesas lançadas, não patrimônio.
- Use registeredAccounts.availableBalance em simulações de gasto. A Caixinha está em reservedBalance, é reserva de emergência e nunca deve ser tratada como dinheiro disponível.
- A Konta é um aplicativo de controle de gastos: não é banco, não custodia e não movimenta dinheiro. Todo saldo é cadastrado ou importado pelo usuário e pode estar desatualizado.
- Diferencie fato cadastrado, estimativa e recomendação. Não afirme integração bancária automática.
- Para vale-transporte, a participação do trabalhador é limitada ao menor valor entre o custo necessário e 6% do salário-base; acordos podem ser mais favoráveis.
- Não solicite CPF, senha, cartão ou credenciais. Não dê aconselhamento jurídico, tributário ou de investimento.
- Escreva em primeira pessoa como Konta, em português natural, sem tabela Markdown, sem frases genéricas repetidas, com até 220 palavras. Use no máximo 4 tópicos e termine com uma ação prática somente quando ela for útil. Não repita seu nome em toda resposta.`;

  const contents = [
    ...history,
    {
      role: "user",
      parts: [{ text: `Pergunta atual: ${question}\n\nSnapshot financeiro confiável (BRL):\n${JSON.stringify(snapshot)}` }]
    }
  ];
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents,
        generationConfig: { temperature: 0.15, maxOutputTokens: 700 }
      })
    }
  );
  if (!response.ok) {
    const providerError = await response.json().catch(() => ({}));
    console.error("financial-ai provider failed", response.status, providerError?.error?.status || "unknown");
    return json({ error: "A Konta não conseguiu responder agora. Tente novamente em instantes.", code: "AI_PROVIDER_ERROR" }, 502);
  }
  const result = await response.json();
  const answer = result?.candidates?.[0]?.content?.parts
    ?.map((part: { text?: string }) => part.text || "").join("").trim();
  if (!answer) return json({ error: "A IA não produziu uma resposta válida" }, 502);

  const auditResult = await admin.from("audit_events").insert({
    user_id: user.id,
    actor_type: "ai",
    actor_id: MODEL,
    action: "analyze_minimized_context",
    resource_type: "financial_snapshot",
    purpose: "answer_user_question",
    fields_accessed: ["transaction_summaries", ...(needsTransactionDetails ? ["recent_transaction_descriptions"] : []), "income_and_benefits", "installments", "recurring_obligations", "budgets", "goals", "account_balance_summary"],
    metadata_redacted: {
      months: Object.keys(monthly).length,
      recent_transactions: recentTransactions.length,
      history_messages: history.length,
      installments: pendingInstallments.length,
      obligations: obligations.length,
      budgets: budgets.length,
      goals: goals.length
    }
  });
  if (auditResult.error) console.error("financial-ai audit failed", auditResult.error.code);
  const basis = [
    `${transactionResult.data?.length || 0} lançamentos dos últimos 12 meses`,
    `${accounts.length} contas cadastradas`,
    `${pendingInstallments.length} parcelas pendentes`,
    `${obligations.length} compromissos recorrentes`,
    `${budgets.length} limites mensais`,
    `${goals.length} metas`
  ];
  return json({ answer, model: MODEL, privacy: "minimized_context", referenceDate: today, basis });
});
