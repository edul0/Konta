import { useEffect, useState } from "react";
import { App as CapacitorApp } from "@capacitor/app";
import { isSupabaseConfigured, supabase } from "../src/lib/supabase";
import {
  ArrowDownLeft, ArrowUpRight, Bell, Bot, CalendarRange, ChevronDown, ChevronRight,
  CheckCircle2, CircleDollarSign, CreditCard, Eye, EyeOff, Home, Landmark, LayoutGrid,
  Fingerprint, LockKeyhole, Mail, MessageCircle, MoreHorizontal, PiggyBank,
  Plus, Search, Send, Settings, ShieldCheck, Sparkles, Target, TrendingUp,
  Trash2, Wallet, X
} from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis } from "recharts";

const chartData = [
  { name: "Jan", value: 14500 }, { name: "Fev", value: 15800 },
  { name: "Mar", value: 15100 }, { name: "Abr", value: 17400 },
  { name: "Mai", value: 16800 }, { name: "Jun", value: 19200 }
];

const transactions = [
  { icon: "🛒", name: "Supermercado Verde", category: "Alimentação", date: "Hoje, 12:42", value: -184.32, color: "#edf7ef" },
  { icon: "💼", name: "Salário", category: "Receita", date: "Hoje, 08:15", value: 6250, color: "#eef5ff" },
  { icon: "🚗", name: "Posto Avenida", category: "Transporte", date: "Ontem, 19:20", value: -250, color: "#fff4e6" },
  { icon: "🎬", name: "Streamplay", category: "Assinaturas", date: "Ontem, 08:00", value: -39.9, color: "#f4efff" }
];

const AUTH_CALLBACK_URL = "nexofinancas://auth/callback";

function money(value) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
}

export default function Dashboard() {
  const [authenticated, setAuthenticated] = useState(false);
  const [onboarded, setOnboarded] = useState(false);
  const [authMode, setAuthMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [period, setPeriod] = useState("Este mês");
  const [active, setActive] = useState("Início");
  const [chat, setChat] = useState(false);
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState([
    { from: "ai", text: "Oi, Ana! 👋 Vi que você economizou R$ 620 este mês. Quer uma sugestão para chegar mais rápido na sua meta de viagem?" }
  ]);
  const [liveData, setLiveData] = useState({ accounts: [], transactions: [], goals: [], obligations: [] });
  const [dataLoading, setDataLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const [incomeProfile, setIncomeProfile] = useState(null);
  const [incomeSaving, setIncomeSaving] = useState(false);
  const [incomeForm, setIncomeForm] = useState({
    employment_type: "clt", gross_salary: "", net_salary: "", payday: 5,
    workdays_per_month: 22, onsite_days_per_month: 22, outbound_fare: "",
    return_fare: "", meal_benefit_daily: "", food_benefit_monthly: "",
    other_benefits_monthly: ""
  });

  const displayMoney = (n) => hidden ? "R$ ••••••" : money(n);
  const send = async (text = input) => {
    if (!text.trim()) return;
    setMessages((m) => [...m, { from: "user", text }]);
    setInput("");
    if (!supabase) {
      setMessages((m) => [...m, { from: "ai", text: "Conecte sua conta para consultar seus dados financeiros." }]);
      return;
    }
    const { data, error } = await supabase.functions.invoke("financial-ai", { body: { question: text } });
    const reply = error
      ? "A IA ainda não está disponível. Configure a chave gratuita do Gemini no backend para ativá-la."
      : data?.answer || "Não encontrei dados suficientes para responder com segurança.";
    setMessages((m) => [...m, { from: "ai", text: reply }]);
  };

  useEffect(() => {
    if (!supabase) return;
    const handleAuthCallback = async (url) => {
      if (!url?.startsWith(AUTH_CALLBACK_URL)) return;
      const fragment = url.includes("#") ? url.split("#")[1] : "";
      const query = url.includes("?") ? url.split("?")[1].split("#")[0] : "";
      const params = new URLSearchParams(fragment || query);
      const errorDescription = params.get("error_description");
      if (errorDescription) {
        setAuthError(decodeURIComponent(errorDescription.replace(/\+/g, " ")));
        return;
      }
      const accessToken = params.get("access_token");
      const refreshToken = params.get("refresh_token");
      if (!accessToken || !refreshToken) {
        setAuthError("O link de confirmação é inválido ou expirou. Solicite um novo e-mail.");
        return;
      }
      const { error } = await supabase.auth.setSession({
        access_token: accessToken,
        refresh_token: refreshToken
      });
      if (error) {
        setAuthError("Não foi possível confirmar o e-mail. Solicite um novo link.");
        return;
      }
      setAuthError("");
      if (params.get("type") === "recovery") {
        setAuthMode("reset");
        return;
      }
      setAuthenticated(true);
    };

    supabase.auth.getSession().then(({ data }) => setAuthenticated(Boolean(data.session)));
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") setAuthMode("reset");
      setAuthenticated(Boolean(session));
    });
    let appUrlListener;
    CapacitorApp.addListener("appUrlOpen", ({ url }) => handleAuthCallback(url))
      .then((listenerHandle) => { appUrlListener = listenerHandle; });
    CapacitorApp.getLaunchUrl().then((launch) => handleAuthCallback(launch?.url));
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
      const [accounts, entries, goals, obligations, income] = await Promise.all([
        supabase.from("financial_accounts").select("*").order("created_at"),
        supabase.from("transactions").select("*").order("occurred_at", { ascending: false }).limit(100),
        supabase.from("financial_goals").select("*").order("created_at", { ascending: false }),
        supabase.from("recurring_obligations").select("*").eq("status", "active").order("next_due_date"),
        supabase.from("income_profiles").select("*").maybeSingle()
      ]);
      if (mounted) {
        setLiveData({
          accounts: accounts.data || [],
          transactions: entries.data || [],
          goals: goals.data || [],
          obligations: obligations.data || []
        });
        setIncomeProfile(income.data || null);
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
      .subscribe();
    return () => { mounted = false; supabase.removeChannel(realtime); };
  }, [authenticated]);

  const authenticate = async (event) => {
    event.preventDefault();
    if (!email.includes("@") || (authMode !== "recovery" && password.length < 6)) {
      setAuthError("Informe um e-mail válido e uma senha com pelo menos 6 caracteres.");
      return;
    }
    setAuthError("");
    if (!isSupabaseConfigured) {
      setAuthenticated(true);
      return;
    }
    setAuthLoading(true);
    if (authMode === "recovery") {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: AUTH_CALLBACK_URL
      });
      setAuthLoading(false);
      setAuthError(error
        ? error.message
        : "Enviamos um link seguro para você criar uma nova senha.");
      return;
    }
    const result = authMode === "login"
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: AUTH_CALLBACK_URL }
        });
    setAuthLoading(false);
    if (result.error) {
      setAuthError(result.error.message);
      return;
    }
    if (authMode === "signup" && !result.data.session) {
      setAuthError("Conta criada. Confirme o e-mail para entrar com segurança.");
      return;
    }
    setAuthenticated(true);
  };

  const updatePassword = async (event) => {
    event.preventDefault();
    if (newPassword.length < 8) {
      setAuthError("A nova senha precisa ter pelo menos 8 caracteres.");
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
    setAuthenticated(true);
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

  if (authMode === "reset") {
    return (
      <main className="auth-shell">
        <section className="auth-brand">
          <div className="auth-brand-inner">
            <div className="brand auth-logo"><span className="brand-mark">n</span><span>nexo</span></div>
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
            <div className="field"><LockKeyhole size={18}/><input type="password" value={newPassword} onChange={e=>setNewPassword(e.target.value)} placeholder="Mínimo de 8 caracteres" autoComplete="new-password"/></div>
            {authError && <div className="auth-error">{authError}</div>}
            <button className="auth-submit" type="submit" disabled={authLoading}>{authLoading ? "Salvando..." : "Salvar nova senha"}</button>
          </form>
        </section>
      </main>
    );
  }

  if (!authenticated) {
    return (
      <main className="auth-shell">
        <section className="auth-brand">
          <div className="auth-brand-inner">
            <div className="brand auth-logo"><span className="brand-mark">n</span><span>nexo</span></div>
            <span className="auth-kicker"><ShieldCheck size={16}/> Segurança desde o primeiro acesso</span>
            <h1>Seu dinheiro.<br/>Sob seu controle.</h1>
            <p>Renda, benefícios e inteligência artificial para organizar sua vida financeira com privacidade.</p>
            <div className="security-points">
              <span><LockKeyhole size={17}/> Criptografia em todas as conexões</span>
              <span><Fingerprint size={17}/> Acesso protegido por biometria</span>
              <span><EyeOff size={17}/> Nenhuma senha bancária armazenada</span>
            </div>
          </div>
        </section>
        <section className="auth-form-wrap">
          <form className="auth-form" onSubmit={authenticate}>
            <div className="mobile-auth-logo"><span className="brand-mark">n</span><b>nexo</b></div>
            <p className="eyebrow">{authMode === "login" ? "BOAS-VINDAS DE VOLTA" : authMode === "recovery" ? "RECUPERE SEU ACESSO" : "COMECE AGORA"}</p>
            <h2>{authMode === "login" ? "Entre na sua conta" : authMode === "recovery" ? "Esqueceu sua senha?" : "Crie sua conta"}</h2>
            <p className="auth-subtitle">{authMode === "login" ? "Acesse sua vida financeira em um só lugar." : authMode === "recovery" ? "Enviaremos um link seguro para o seu e-mail." : "Leva menos de dois minutos."}</p>
            <label>E-mail</label>
            <div className="field"><Mail size={18}/><input type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="voce@email.com" autoComplete="email"/></div>
            {authMode !== "recovery" && <>
              <div className="password-row"><label>Senha</label>{authMode === "login" && <button type="button" onClick={()=>{setAuthMode("recovery");setAuthError("")}}>Esqueci minha senha</button>}</div>
              <div className="field"><LockKeyhole size={18}/><input type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Mínimo de 6 caracteres" autoComplete={authMode === "login" ? "current-password" : "new-password"}/></div>
            </>}
            {authError && <div className="auth-error">{authError}</div>}
            <button className="auth-submit" type="submit" disabled={authLoading}>{authLoading ? "Validando..." : authMode === "login" ? "Entrar com segurança" : authMode === "recovery" ? "Enviar link de recuperação" : "Criar conta segura"}</button>
            {authMode === "login" && <button className="biometric" type="button" onClick={()=>setAuthenticated(true)}><Fingerprint size={21}/> Entrar com biometria <small>demonstração</small></button>}
            <div className="auth-divider"><span>ou</span></div>
            <p className="switch-auth">{authMode === "login" ? "Ainda não tem uma conta?" : "Já possui uma conta?"} <button type="button" onClick={()=>{setAuthMode(authMode === "login" ? "signup" : "login");setAuthError("")}}>{authMode === "login" ? "Criar conta" : "Entrar"}</button></p>
            <small className="privacy-note"><ShieldCheck size={13}/> Este MVP usa dados demonstrativos. A autenticação de produção será validada exclusivamente no servidor.</small>
          </form>
        </section>
      </main>
    );
  }

  if (!onboarded) {
    const features = [
      { icon: MessageCircle, color: "green", title: "Seu dinheiro fala a sua língua", text: "Mande uma mensagem como você falaria com alguém de confiança. A Nexo transforma suas perguntas em respostas claras, números e próximos passos." },
      { icon: Landmark, color: "blue", title: "Sua rotina financeira organizada", text: "Cadastre sua renda, benefícios, contas e extratos. A Nexo organiza tudo para você entender quanto entra, quanto sai e quanto pode guardar." },
      { icon: CalendarRange, color: "orange", title: "Menos surpresas no fim do mês", text: "Antecipe compromissos, reconheça gastos recorrentes e identifique movimentações incomuns antes que elas atrapalhem seus planos." },
      { icon: Target, color: "purple", title: "Planos que viram progresso", text: "Conte onde você quer chegar. A Nexo calcula o caminho, acompanha cada avanço e ajuda a ajustar o ritmo quando a vida mudar." }
    ];
    return (
      <main className="onboarding">
        <header className="onboarding-header">
          <div className="mobile-auth-logo onboarding-logo"><span className="brand-mark">n</span><b>nexo</b></div>
          <span><ShieldCheck size={15}/> Seus dados continuam sob seu controle</span>
        </header>
        <section className="onboarding-hero">
          <p className="eyebrow">CLAREZA PARA ESCOLHER MELHOR</p>
          <h1>Enxergue seu presente.<br/>Construa o que vem depois.</h1>
          <p className="onboarding-subtitle">A Nexo reúne suas finanças, encontra padrões e transforma dados em decisões práticas — no aplicativo ou pelo WhatsApp.</p>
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
          <button onClick={()=>setOnboarded(true)}>Ver meu panorama financeiro <ChevronRight size={18}/></button>
          <small>Você escolhe quais informações cadastrar e pode apagar seus dados quando quiser.</small>
        </section>
      </main>
    );
  }

  const now = new Date();
  const monthEntries = liveData.transactions.filter((entry) => {
    const date = new Date(entry.occurred_at);
    return date.getMonth() === now.getMonth() && date.getFullYear() === now.getFullYear();
  });
  const income = monthEntries.filter(e => e.direction === "income").reduce((sum, e) => sum + Number(e.amount), 0);
  const expenses = monthEntries.filter(e => e.direction === "expense").reduce((sum, e) => sum + Number(e.amount), 0);
  const balance = liveData.accounts.reduce((sum, account) => sum + Number(account.current_balance || 0), 0);
  const recentEntries = liveData.transactions.slice(0, 4).map((entry) => ({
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

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">n</span><span>nexo</span></div>
        <nav>
          {[
            ["Início", Home], ["Contas", Wallet], ["Transações", CreditCard],
            ["Planejamento", Target], ["Renda", CircleDollarSign]
          ].map(([label, Icon]) => (
            <button key={label} className={active === label ? "nav-item active" : "nav-item"} onClick={() => setActive(label)}>
              <Icon size={19}/><span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-spacer"/>
        <div className="ai-card">
          <div className="ai-icon"><Sparkles size={18}/></div>
          <b>Nexo IA</b>
          <p>Seu dinheiro, explicado de um jeito simples.</p>
          <button onClick={() => setChat(true)}>Conversar agora <ChevronRight size={15}/></button>
        </div>
        <button className={active === "Configurações" ? "nav-item active" : "nav-item"} onClick={() => setActive("Configurações")}><Settings size={19}/><span>Configurações</span></button>
        <div className="profile">
          <div className="avatar">AM</div>
          <div><b>Ana Martins</b><small>Plano Essencial</small></div>
          <MoreHorizontal size={18}/>
        </div>
      </aside>

      <section className="content">
        <header>
          <div><p className="eyebrow">{active === "Início" ? "VISÃO GERAL" : active.toUpperCase()}</p><h1>{active === "Início" ? <>Olá! <span>👋</span></> : active}</h1><p className="subtitle">{active === "Início" ? "Aqui está o resumo da sua vida financeira." : "Dados protegidos e atualizados na sua conta."}</p></div>
          <div className="header-actions">
            <button className="icon-btn"><Search size={19}/></button>
            <button className="icon-btn notification"><Bell size={19}/><i/></button>
            <button className="connect" onClick={() => setActive("Renda")}><CircleDollarSign size={18}/> Configurar renda</button>
          </div>
        </header>

        {notice && <div className="app-notice"><CheckCircle2 size={17}/><span>{notice}</span><button onClick={()=>setNotice("")}><X size={15}/></button></div>}
        {active === "Início" ? <>
        <div className="security-strip"><ShieldCheck size={15}/><span>Ambiente protegido · acesso individual</span><b>Seus dados sob controle</b></div>
        <div className="balance-card">
          <div>
            <p>Patrimônio total <button className="eye" onClick={() => setHidden(!hidden)}>{hidden ? <EyeOff size={16}/> : <Eye size={16}/>}</button></p>
            <h2>{displayMoney(balance)}</h2>
            <span className="positive"><TrendingUp size={15}/> 8,4%</span><span className="muted"> nos últimos 30 dias</span>
          </div>
          <div className="balance-breakdown">
            <div><span className="dot green"/><p>Saldo em contas</p><b>{displayMoney(balance)}</b></div>
            <div><span className="dot blue"/><p>Instituições</p><b>{liveData.accounts.length}</b></div>
          </div>
          <button className="period" onClick={() => setPeriod(period === "Este mês" ? "Últimos 6 meses" : "Este mês")}>{period} <ChevronDown size={16}/></button>
        </div>

        <div className="grid">
          <section className="panel chart-panel">
            <div className="panel-head"><div><h3>Evolução do patrimônio</h3><p>Últimos 6 meses</p></div><button><MoreHorizontal/></button></div>
            <div className="chart-wrap">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 15, right: 5, bottom: 0, left: 5 }}>
                  <defs><linearGradient id="fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#1ca06e" stopOpacity={0.25}/><stop offset="100%" stopColor="#1ca06e" stopOpacity={0}/></linearGradient></defs>
                  <CartesianGrid vertical={false} stroke="#edf0ed"/>
                  <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{fill:"#88918b", fontSize:12}}/>
                  <Tooltip formatter={(v) => money(v)} contentStyle={{borderRadius:12,border:"1px solid #e6ebe7"}}/>
                  <Area type="monotone" dataKey="value" stroke="#159568" strokeWidth={3} fill="url(#fill)" dot={false}/>
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </section>

          <section className="panel month-panel">
            <div className="panel-head"><div><h3>Resumo do mês</h3><p>Julho de 2026</p></div><button><MoreHorizontal/></button></div>
            <div className="income-row">
              <div><span className="money-icon incoming"><ArrowDownLeft size={18}/></span><p>Receitas</p><b>{displayMoney(income)}</b></div>
              <div><span className="money-icon outgoing"><ArrowUpRight size={18}/></span><p>Despesas</p><b>{displayMoney(expenses)}</b></div>
            </div>
            <div className="economy"><div><p>Você economizou</p><b>{displayMoney(2615.2)}</b></div><div className="donut"><span>33%</span></div></div>
            <div className="progress"><i/></div>
            <small>33% da sua renda foi guardada este mês</small>
          </section>
        </div>

        <div className="grid lower">
          <section className="panel transactions">
            <div className="panel-head"><div><h3>Transações recentes</h3><p>Movimentações de todas as suas contas</p></div><button className="text-btn" onClick={() => setActive("Transações")}>Ver todas <ChevronRight size={15}/></button></div>
            {recentEntries.map((t) => (
              <div className="transaction" key={t.name}>
                <span className="transaction-icon" style={{background:t.color}}>{t.icon}</span>
                <div className="transaction-name"><b>{t.name}</b><small>{t.category} · {t.date}</small></div>
                <b className={t.value > 0 ? "value positive" : "value"}>{t.value > 0 ? "+ " : ""}{displayMoney(t.value)}</b>
              </div>
            ))}
            {!dataLoading && recentEntries.length === 0 && <div className="empty-state">Nenhuma movimentação real registrada ainda.</div>}
          </section>

          <section className="panel goals">
            <div className="panel-head"><div><h3>Suas metas</h3><p>Continue no caminho certo</p></div><button className="round-plus"><Plus size={17}/></button></div>
            <div className="goal">
              <div className="goal-top"><span className="goal-icon">✈️</span><div><b>Viagem para o Chile</b><small>Até dez. de 2026</small></div><strong>68%</strong></div>
              <div className="progress goal-progress"><i/></div>
              <div className="goal-values"><span>{displayMoney(6800)}</span><span>de {displayMoney(10000)}</span></div>
            </div>
            <div className="goal">
              <div className="goal-top"><span className="goal-icon purple">🛟</span><div><b>Reserva de emergência</b><small>Meta de 6 meses</small></div><strong>42%</strong></div>
              <div className="progress goal-progress purple-bar"><i/></div>
              <div className="goal-values"><span>{displayMoney(12600)}</span><span>de {displayMoney(30000)}</span></div>
            </div>
          </section>
        </div>

        <div className="insight">
          <div className="insight-icon"><Bot size={22}/></div>
          <div><span>INSIGHT DA NEXO IA</span><b>Seus gastos com delivery caíram 24% este mês.</b><p>Isso representa uma economia de R$ 186. Que tal direcionar esse valor para sua meta de viagem?</p></div>
          <button onClick={() => setChat(true)}>Ver sugestão <ChevronRight size={16}/></button>
          <button className="close-insight"><X size={17}/></button>
        </div>
        </> : <section className="section-page">
          {active === "Contas" && <>
            <div className="section-toolbar"><div><h2>Minhas contas</h2><p>Contas cadastradas manualmente ou criadas durante a importação de extratos.</p></div></div>
            <div className="account-grid">
              {liveData.accounts.map(account => <article className="account-card" key={account.id}>
                <span><Wallet size={20}/></span><small>{account.institution_name}</small><b>{account.account_label}</b><strong>{displayMoney(Number(account.current_balance || 0))}</strong>
                <em>{account.connection_status}</em>
              </article>)}
              {liveData.accounts.length === 0 && <div className="empty-state wide">Nenhuma conta cadastrada. A importação OFX/CSV será adicionada no próximo pacote.</div>}
            </div>
          </>}
          {active === "Transações" && <>
            <div className="section-toolbar"><div><h2>Histórico de transações</h2><p>Entradas e saídas consolidadas de todas as contas.</p></div><span className="result-count">{liveData.transactions.length} registros</span></div>
            <div className="panel transactions transaction-list">
              {liveData.transactions.map(entry => {
                const value = entry.direction === "income" ? Number(entry.amount) : -Number(entry.amount);
                return <div className="transaction" key={entry.id}><span className="transaction-icon">{entry.direction === "income" ? "↙" : "↗"}</span><div className="transaction-name"><b>{entry.description}</b><small>{entry.category || "Outros"} · {new Date(entry.occurred_at).toLocaleDateString("pt-BR")}</small></div><span className="source-pill">{entry.source}</span><b className={value > 0 ? "value positive" : "value"}>{displayMoney(value)}</b></div>
              })}
              {!dataLoading && liveData.transactions.length === 0 && <div className="empty-state">Nenhuma transação sincronizada.</div>}
            </div>
          </>}
          {active === "Planejamento" && <>
            <div className="section-toolbar"><div><h2>Próximos compromissos</h2><p>Assinaturas, parcelas e cobranças recorrentes identificadas.</p></div></div>
            <div className="planning-grid">
              <div className="panel">
                <div className="panel-head"><div><h3>Agenda financeira</h3><p>Valores previstos</p></div><CalendarRange size={20}/></div>
                {liveData.obligations.map(item => <div className="obligation" key={item.id}><span>{new Date(`${item.next_due_date}T12:00:00`).toLocaleDateString("pt-BR",{day:"2-digit",month:"short"})}</span><div><b>{item.title}</b><small>{item.frequency}</small></div><strong>{displayMoney(Number(item.amount))}</strong></div>)}
                {liveData.obligations.length === 0 && <div className="empty-state">Nenhum compromisso recorrente cadastrado.</div>}
              </div>
              <div className="panel">
                <div className="panel-head"><div><h3>Metas financeiras</h3><p>Progresso salvo em tempo real</p></div><Target size={20}/></div>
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
          {active === "Configurações" && <div className="settings-grid">
            <article className="panel settings-card"><ShieldCheck size={24}/><div><h3>Privacidade</h3><p>Seus registros usam acesso individual no banco. O aplicativo não solicita senha bancária.</p><b>Proteção por usuário ativa</b></div></article>
            <article className="panel settings-card"><CircleDollarSign size={24}/><div><h3>Renda e benefícios</h3><p>Atualize salário, transporte e benefícios sempre que sua rotina mudar.</p><button onClick={()=>setActive("Renda")}>Editar minha renda</button></div></article>
            <article className="panel settings-card"><LockKeyhole size={24}/><div><h3>Segurança da conta</h3><p>Sessões protegidas pelo Supabase Auth e políticas de acesso por usuário.</p><button onClick={()=>supabase.auth.signOut()}>Sair da conta</button></div></article>
          </div>}
        </section>}
      </section>

      <button className="floating-chat" onClick={() => setChat(true)}><MessageCircle size={24}/><span>1</span></button>

      {chat && <div className="chat-overlay" onClick={() => setChat(false)}>
        <div className="chat" onClick={(e) => e.stopPropagation()}>
          <div className="chat-header">
            <div className="bot-avatar"><Bot size={22}/></div>
            <div><b>Nexo IA</b><small><i/> online agora</small></div>
            <button onClick={() => setChat(false)}><X size={20}/></button>
          </div>
          <div className="chat-body">
            <div className="whatsapp-note">Experiência integrada ao WhatsApp</div>
            {messages.map((m, i) => <div key={i} className={`bubble ${m.from}`}>{m.text}<small>09:{42+i}</small></div>)}
            <div className="quick-replies">
              {["Como economizar mais?", "Analisar meus gastos", "Simular minha meta"].map(q => <button key={q} onClick={() => send(q)}>{q}</button>)}
            </div>
          </div>
          <div className="chat-input"><input value={input} onChange={e=>setInput(e.target.value)} onKeyDown={e=>e.key==="Enter"&&send()} placeholder="Pergunte sobre suas finanças..."/><button onClick={()=>send()}><Send size={18}/></button></div>
        </div>
      </div>}
    </main>
  );
}
