import { useEffect, useState } from "react";
import { App as CapacitorApp } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import { isSupabaseConfigured, supabase } from "../src/lib/supabase";
import {
  ArrowDownLeft, ArrowUpRight, Bell, Bot, CalendarRange, ChevronDown, ChevronRight,
  CheckCircle2, CircleDollarSign, CreditCard, Eye, EyeOff, Home, Landmark, LayoutGrid,
  Fingerprint, LockKeyhole, Mail, MessageCircle, MoreHorizontal, PiggyBank,
  Plus, RefreshCw, Search, Send, Settings, ShieldCheck, Sparkles, Target, TrendingUp,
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
  const [liveData, setLiveData] = useState({ accounts: [], transactions: [], goals: [], connections: [], obligations: [] });
  const [dataLoading, setDataLoading] = useState(false);
  const [connectModal, setConnectModal] = useState(false);
  const [ofName, setOfName] = useState("");
  const [ofCpf, setOfCpf] = useState("");
  const [ofConsent, setOfConsent] = useState(false);
  const [ofLoading, setOfLoading] = useState(false);
  const [ofError, setOfError] = useState("");
  const [notice, setNotice] = useState("");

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
    const handleAppUrl = async (url) => {
      if (url?.startsWith("nexofinancas://open-finance/")) {
        await Browser.close().catch(() => {});
        setConnectModal(false);
        if (url.includes("/success")) {
          setNotice("Consentimento recebido. A primeira sincronização pode levar alguns minutos.");
        } else if (url.includes("/error")) {
          setNotice("O banco não concluiu a conexão. Tente novamente sem VPN e com o app do banco atualizado.");
        }
        return;
      }
      await handleAuthCallback(url);
    };

    supabase.auth.getSession().then(({ data }) => setAuthenticated(Boolean(data.session)));
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") setAuthMode("reset");
      setAuthenticated(Boolean(session));
    });
    let appUrlListener;
    CapacitorApp.addListener("appUrlOpen", ({ url }) => handleAppUrl(url))
      .then((listenerHandle) => { appUrlListener = listenerHandle; });
    CapacitorApp.getLaunchUrl().then((launch) => handleAppUrl(launch?.url));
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
      const [accounts, entries, goals, connections, obligations] = await Promise.all([
        supabase.from("financial_accounts").select("*").order("created_at"),
        supabase.from("transactions").select("*").order("occurred_at", { ascending: false }).limit(100),
        supabase.from("financial_goals").select("*").order("created_at", { ascending: false }),
        supabase.from("open_finance_connections").select("*").order("created_at", { ascending: false }),
        supabase.from("recurring_obligations").select("*").eq("status", "active").order("next_due_date")
      ]);
      if (mounted) {
        setLiveData({
          accounts: accounts.data || [],
          transactions: entries.data || [],
          goals: goals.data || [],
          connections: connections.data || [],
          obligations: obligations.data || []
        });
        setDataLoading(false);
      }
    };
    loadFinancialData();
    const realtime = supabase.channel("nexo-live-data")
      .on("postgres_changes", { event: "*", schema: "public", table: "financial_accounts" }, loadFinancialData)
      .on("postgres_changes", { event: "*", schema: "public", table: "transactions" }, loadFinancialData)
      .on("postgres_changes", { event: "*", schema: "public", table: "financial_goals" }, loadFinancialData)
      .on("postgres_changes", { event: "*", schema: "public", table: "open_finance_connections" }, loadFinancialData)
      .on("postgres_changes", { event: "*", schema: "public", table: "recurring_obligations" }, loadFinancialData)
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

  const startOpenFinance = async (event) => {
    event.preventDefault();
    setOfError("");
    if (!ofConsent) {
      setOfError("Confirme que você leu e autoriza o compartilhamento solicitado.");
      return;
    }
    setOfLoading(true);
    const { data, error } = await supabase.functions.invoke("open-finance-token", {
      body: { fullName: ofName, cpf: ofCpf }
    });
    setOfLoading(false);
    if (error || !data?.widgetUrl) {
      const code = data?.error;
      setOfError(code === "OPEN_FINANCE_NOT_CONFIGURED"
        ? "O ambiente seguro está pronto, mas as credenciais do parceiro Open Finance ainda não foram configuradas."
        : code === "INVALID_IDENTITY"
          ? "Confira o nome completo e o CPF."
          : "Não foi possível iniciar a conexão agora. Tente novamente.");
      return;
    }
    setOfCpf("");
    await Browser.open({ url: data.widgetUrl, presentationStyle: "popover" });
  };

  const removeConnection = async (id) => {
    const { error } = await supabase.from("open_finance_connections").delete().eq("id", id);
    setNotice(error ? "Não foi possível remover a conexão." : "Conexão removida do aplicativo.");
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
            <p>Open Finance e inteligência artificial para organizar sua vida financeira com privacidade.</p>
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
      { icon: Landmark, color: "blue", title: "Uma visão completa da sua vida financeira", text: "Reúna contas, cartões e investimentos com Open Finance. A Nexo organiza tudo para você enxergar o todo sem abrir vários aplicativos." },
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
          <small>Dados bancários reais só serão acessados após seu consentimento no ambiente oficial do Open Finance.</small>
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

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">n</span><span>nexo</span></div>
        <nav>
          {[
            ["Início", Home], ["Contas", Wallet], ["Transações", CreditCard],
            ["Planejamento", Target], ["Investimentos", TrendingUp]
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
            <button className="connect" onClick={() => setConnectModal(true)}><Plus size={18}/> Conectar instituição</button>
          </div>
        </header>

        {notice && <div className="app-notice"><CheckCircle2 size={17}/><span>{notice}</span><button onClick={()=>setNotice("")}><X size={15}/></button></div>}
        {active === "Início" ? <>
        <div className="security-strip"><ShieldCheck size={15}/><span>Ambiente protegido · dados demonstrativos</span><b>Open Finance seguro</b></div>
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
            <div className="section-toolbar"><div><h2>Instituições conectadas</h2><p>O modo gratuito usa apenas o sandbox Open Finance. Nenhuma senha bancária é armazenada.</p></div><button className="connect" onClick={()=>setConnectModal(true)}><Plus size={17}/> Nova conexão</button></div>
            <div className="connection-grid">
              {liveData.connections.map(connection => <article className="connection-card" key={connection.id}>
                <div className="institution-mark"><Landmark size={22}/></div>
                <div><b>{connection.institution_name || "Conexão Open Finance"}</b><small>{connection.provider === "belvo" ? "Sandbox Belvo" : connection.provider}</small></div>
                <span className={`status-pill ${connection.status}`}>{connection.status}</span>
                <button className="danger-icon" onClick={()=>removeConnection(connection.id)} title="Remover conexão"><Trash2 size={16}/></button>
              </article>)}
              {liveData.connections.length === 0 && <div className="empty-state wide">Nenhuma instituição conectada. Use o sandbox gratuito para testar a jornada.</div>}
            </div>
            <div className="account-grid">
              {liveData.accounts.map(account => <article className="account-card" key={account.id}>
                <span><Wallet size={20}/></span><small>{account.institution_name}</small><b>{account.account_label}</b><strong>{displayMoney(Number(account.current_balance || 0))}</strong>
                <em>{account.connection_status}</em>
              </article>)}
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
          {active === "Investimentos" && <div className="empty-feature"><PiggyBank size={40}/><h2>Carteira de investimentos</h2><p>O módulo está estruturado para receber dados do Open Finance. No modo gratuito, use o sandbox para validar a experiência.</p><button className="connect" onClick={()=>setConnectModal(true)}>Testar no sandbox</button></div>}
          {active === "Configurações" && <div className="settings-grid">
            <article className="panel settings-card"><ShieldCheck size={24}/><div><h3>Privacidade e consentimentos</h3><p>Revise ou revogue autorizações Open Finance no portal oficial do parceiro.</p><a href="https://meuportal.belvo.com/?mode=landing" target="_blank" rel="noreferrer">Gerenciar consentimentos</a></div></article>
            <article className="panel settings-card"><RefreshCw size={24}/><div><h3>Sincronização</h3><p>O modo atual é sandbox gratuito e trabalha apenas com dados fictícios.</p><b>Ambiente: desenvolvimento</b></div></article>
            <article className="panel settings-card"><LockKeyhole size={24}/><div><h3>Segurança da conta</h3><p>Sessões protegidas pelo Supabase Auth e políticas de acesso por usuário.</p><button onClick={()=>supabase.auth.signOut()}>Sair da conta</button></div></article>
          </div>}
        </section>}
      </section>

      <button className="floating-chat" onClick={() => setChat(true)}><MessageCircle size={24}/><span>1</span></button>

      {connectModal && <div className="modal-overlay" onClick={()=>setConnectModal(false)}>
        <form className="connect-modal" onSubmit={startOpenFinance} onClick={event=>event.stopPropagation()}>
          <button className="modal-close" type="button" onClick={()=>setConnectModal(false)}><X size={19}/></button>
          <span className="modal-icon"><Landmark size={24}/></span>
          <p className="eyebrow">OPEN FINANCE · SANDBOX GRATUITO</p>
          <h2>Teste a conexão bancária</h2>
          <p className="modal-copy">Você será direcionado ao ambiente de testes do parceiro. Os dados bancários são fictícios e o sandbox não gera cobrança.</p>
          <label>Nome completo</label>
          <div className="field"><input value={ofName} onChange={event=>setOfName(event.target.value)} placeholder="Como consta no banco" autoComplete="name"/></div>
          <label>CPF para o teste</label>
          <div className="field"><input value={ofCpf} onChange={event=>setOfCpf(event.target.value)} placeholder="000.000.000-00" inputMode="numeric" autoComplete="off"/></div>
          <label className="consent-check"><input type="checkbox" checked={ofConsent} onChange={event=>setOfConsent(event.target.checked)}/><span>Autorizo o uso temporário do nome e CPF para iniciar o consentimento e compartilhar contas e transações. Esses campos não serão armazenados pela Nexo.</span></label>
          {ofError && <div className="auth-error">{ofError}</div>}
          <button className="auth-submit" type="submit" disabled={ofLoading}>{ofLoading ? "Abrindo ambiente seguro..." : "Continuar no sandbox"}</button>
          <small className="secure-caption"><ShieldCheck size={13}/> Nunca informe a senha do banco dentro da Nexo.</small>
        </form>
      </div>}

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
