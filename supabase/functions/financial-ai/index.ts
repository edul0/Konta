import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type"
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "content-type": "application/json", "cache-control": "no-store" }
  });

Deno.serve(async (request: Request) => {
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

  const body = await request.json().catch(() => ({}));
  let question = String(body.question || "").trim().slice(0, 500);
  if (!question) return json({ error: "Pergunta obrigatória" }, 400);

  const since = new Date();
  since.setMonth(since.getMonth() - 12);
  const [transactionResult, incomeResult, installmentResult] = await Promise.all([
    supabase.from("transactions")
      .select("direction,amount,category,occurred_at,pending")
      .gte("occurred_at", since.toISOString())
      .order("occurred_at", { ascending: false })
      .limit(2000),
    supabase.from("income_profiles")
      .select("employment_type,gross_salary,net_salary,payday,workdays_per_month,onsite_days_per_month,outbound_fare,return_fare,meal_benefit_daily,food_benefit_monthly,other_benefits_monthly")
      .maybeSingle(),
    supabase.from("installments")
      .select("amount,due_date,status,installment_number,installment_plans(title,total_installments)")
      .order("due_date")
      .limit(500)
  ]);
  if (transactionResult.error || incomeResult.error || installmentResult.error) {
    return json({ error: "Não foi possível consultar os dados autorizados" }, 500);
  }

  const installments = (installmentResult.data || []).map((item) => ({
    title: item.installment_plans?.title || "Parcelamento",
    number: item.installment_number,
    total: item.installment_plans?.total_installments,
    amount: Number(item.amount),
    dueDate: item.due_date,
    status: item.status
  }));
  question += `\nResumo de parcelas cadastradas: ${JSON.stringify(installments)}`;

  const monthlyTransactions: Record<string, { income: number; expense: number; categories: Record<string, number> }> = {};
  for (const entry of transactionResult.data || []) {
    const month = String(entry.occurred_at).slice(0, 7);
    monthlyTransactions[month] ||= { income: 0, expense: 0, categories: {} };
    const amount = Number(entry.amount);
    if (entry.direction === "income") monthlyTransactions[month].income += amount;
    else {
      monthlyTransactions[month].expense += amount;
      const category = String(entry.category || "Outros").slice(0, 40);
      monthlyTransactions[month].categories[category] =
        (monthlyTransactions[month].categories[category] || 0) + amount;
    }
  }

  let incomeAndBenefits = null;
  if (incomeResult.data) {
    const profile = incomeResult.data;
    const salaryBase = Number(profile.gross_salary);
    const onsiteDays = Number(profile.onsite_days_per_month);
    const transportRequired = onsiteDays * (
      Number(profile.outbound_fare) + Number(profile.return_fare)
    );
    const employeeTransportShare = Math.min(transportRequired, salaryBase * 0.06);
    const employerTransportShare = Math.max(0, transportRequired - employeeTransportShare);
    const mealBenefit = onsiteDays * Number(profile.meal_benefit_daily);
    incomeAndBenefits = {
      employmentType: profile.employment_type,
      grossSalary: salaryBase,
      netSalary: Number(profile.net_salary),
      payday: Number(profile.payday),
      workdaysPerMonth: Number(profile.workdays_per_month),
      onsiteDaysPerMonth: onsiteDays,
      transportRequired,
      employeeTransportShare,
      employerTransportShare,
      mealBenefit,
      foodBenefit: Number(profile.food_benefit_monthly),
      otherBenefits: Number(profile.other_benefits_monthly)
    };
  }

  const system = `Você é a Nexo IA, assistente financeira brasileira cuidadosa e objetiva. Responda somente com base nos resumos agregados fornecidos. Nunca invente valores. Diferencie dados cadastrados, cálculos estimados e sugestões. Para vale-transporte, explique que o custo necessário depende das tarifas e dias presenciais e que a participação do trabalhador é limitada ao menor valor entre o custo e 6% do salário-base; convenções coletivas podem ser mais favoráveis. Não dê aconselhamento jurídico ou tributário. Se faltarem dados, diga claramente. Valores estão em BRL. Não solicite senha bancária, CPF, cartão ou credenciais. Responda em português natural, com no máximo 180 palavras e uma ação prática opcional.`;
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{
          role: "user",
          parts: [{
            text: `Pergunta: ${question}\nResumo de renda e benefícios: ${JSON.stringify(incomeAndBenefits)}\nResumo mensal de transações dos últimos 12 meses: ${JSON.stringify(monthlyTransactions)}`
          }]
        }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 500 }
      })
    }
  );
  if (!response.ok) return json({ error: "Serviço de IA indisponível", code: "AI_PROVIDER_ERROR" }, 502);
  const result = await response.json();
  const answer = result?.candidates?.[0]?.content?.parts
    ?.map((part: { text?: string }) => part.text || "").join("").trim();
  if (!answer) return json({ error: "A IA não produziu uma resposta válida" }, 502);

  await supabase.from("audit_events").insert({
    user_id: user.id,
    actor_type: "ai",
    actor_id: "gemini-3.5-flash",
    action: "analyze_aggregates",
    resource_type: "financial_summary",
    purpose: "answer_user_question",
    fields_accessed: ["monthly_transactions", "income_and_benefits_summary", "installments_summary"],
    metadata_redacted: {
      months: Object.keys(monthlyTransactions).length,
      has_income_profile: Boolean(incomeAndBenefits),
      installments: installments.length
    }
  });
  return json({ answer, model: "gemini-3.5-flash", privacy: "aggregated_only" });
});
