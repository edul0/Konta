import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowDownLeft, ArrowUpRight, Check, CreditCard, FileUp, LockKeyhole, Menu, MessageCircle, Moon, Pause, Play, Plus, ShieldCheck, Sparkles, Sun, Target, Wallet, X } from "lucide-react";
import "./konta-presentation.css";

const formatMoney = (value) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
const tabs = ["Visão geral", "Metas", "Assistente"];
const features = [
  { icon: FileUp, number: "01", title: "Seu extrato, sem o trabalho manual.", text: "Importe OFX ou CSV, revise os registros e encontre possíveis duplicidades antes de confirmar.", className: "import", tags: ["OFX", "CSV", "Revisão antes de importar"] },
  { icon: Target, number: "02", title: "Dê um destino aos seus planos.", text: "Defina uma meta, acompanhe o progresso e veja quanto falta para o próximo passo.", className: "goals", tags: ["Metas", "Caixinha", "Seu ritmo"] },
  { icon: MessageCircle, number: "03", title: "Uma conversa com contexto.", text: "Pergunte sobre seus gastos ou simule uma compra usando os dados que você cadastrou. A IA depende do seu consentimento.", className: "assistant", tags: ["Perguntas", "Simulações", "Consentimento"] },
];

function DemoPanel({ selected }) {
  return <div className="kp-demo-content" key={selected}>
    {selected === "Visão geral" ? <>
      <div className="kp-demo-balance"><span>Saldo cadastrado</span><strong>R$ 4.280<span>,40</span></strong><small><span className="kp-live-dot" /> Seu mês em uma visão</small><div className="kp-chart" aria-hidden="true">{[30, 49, 39, 62, 54, 80, 72, 96, 84, 110, 99, 130].map((height, index) => <i key={index} style={{ "--bar": `${height}px`, "--delay": `${index * 45}ms` }} />)}</div></div>
      <div className="kp-demo-transactions"><span>Últimas movimentações</span>{[["Salário", "Recebimento", "+ R$ 3.200", ArrowDownLeft], ["Mercado", "Alimentação", "− R$ 184,90", CreditCard]].map(([title, category, amount, Icon]) => <div key={title}><span className="kp-transaction-icon"><Icon size={17} /></span><p><b>{title}</b><small>{category}</small></p><strong>{amount}</strong></div>)}</div>
    </> : selected === "Metas" ? <div className="kp-demo-goals"><span className="kp-goal-symbol"><Target size={30} /></span><span>Seu próximo destino</span><h3>Uma viagem.<br />Muitas possibilidades.</h3><div className="kp-goal-track"><i /></div><div className="kp-goal-values"><b>R$ 2.400</b><span>de R$ 6.000</span></div><p>40% do caminho. Um passo de cada vez.</p><span className="kp-demo-pill"><Check size={14} /> Progresso baseado nos aportes</span></div> : <div className="kp-demo-assistant"><span className="kp-goal-symbol"><Sparkles size={28} /></span><span>Converse com a Desaperta</span><div className="kp-chat-question">E se eu gastar R$ 600 agora?</div><div className="kp-chat-answer">Neste exemplo, dos R$ 1.120 livres após compromissos, restariam <strong>R$ 520.</strong></div><p>Uma simulação ilustrativa. No aplicativo, o cálculo usa seus registros.</p><span className="kp-demo-pill"><LockKeyhole size={14} /> IA ativada com consentimento</span></div>}
  </div>;
}

export default function KontaPresentation({ theme, onTheme, onAuth, onLegal, onInstall, vistallUrl }) {
  const [selected, setSelected] = useState(tabs[0]);
  const [spending, setSpending] = useState(600);
  const [paused, setPaused] = useState(false);
  const [reduced, setReduced] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const root = useRef(null);
  const hero = useRef(null);
  const video = useRef(null);
  const pointerFrame = useRef(null);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    const player = video.current;
    if (!player) return;
    let inView = true;
    const sync = () => {
      if (paused || reduced !== false || document.hidden || !inView) player.pause();
      else player.play().catch(() => {});
    };
    const observer = new window.IntersectionObserver(([entry]) => { inView = entry.isIntersecting; sync(); });
    observer.observe(hero.current);
    document.addEventListener("visibilitychange", sync);
    sync();
    return () => { observer.disconnect(); document.removeEventListener("visibilitychange", sync); player.pause(); };
  }, [paused, reduced]);

  useEffect(() => {
    if (reduced !== false) return;
    const observer = new window.IntersectionObserver((entries) => entries.forEach((entry) => {
      if (entry.isIntersecting) { entry.target.classList.add("kp-revealed"); observer.unobserve(entry.target); }
    }), { threshold: .12 });
    root.current.querySelectorAll("[data-reveal]").forEach((element) => observer.observe(element));
    return () => { observer.disconnect(); if (pointerFrame.current !== null) window.cancelAnimationFrame(pointerFrame.current); };
  }, [reduced]);

  const movePointer = (event) => {
    if (paused || reduced !== false || event.pointerType === "touch") return;
    const box = hero.current.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width;
    const y = (event.clientY - box.top) / box.height;
    if (pointerFrame.current !== null) window.cancelAnimationFrame(pointerFrame.current);
    pointerFrame.current = window.requestAnimationFrame(() => {
      hero.current?.style.setProperty("--pointer-x", `${x * 100}%`);
      hero.current?.style.setProperty("--pointer-y", `${y * 100}%`);
      hero.current?.style.setProperty("--tilt-x", `${(y - .5) * -6}deg`);
      hero.current?.style.setProperty("--tilt-y", `${(x - .5) * 7}deg`);
    });
  };

  const resetPointer = () => {
    if (pointerFrame.current !== null) window.cancelAnimationFrame(pointerFrame.current);
    hero.current?.style.setProperty("--tilt-x", "0deg");
    hero.current?.style.setProperty("--tilt-y", "0deg");
  };
  const remaining = 1120 - spending;
  const motionStopped = paused || reduced !== false;

  return <main ref={root} className={`kp ${theme === "dark" ? "kp-night" : ""} ${motionStopped ? "kp-paused" : "kp-motion"}`}>
    <section className="kp-hero" ref={hero} onPointerMove={movePointer} onPointerLeave={resetPointer}>
      <div className="kp-film" aria-hidden="true"><video ref={video} src={reduced === false ? "/media/konta-flow.mp4" : undefined} poster="/media/konta-flow-poster.jpg" muted loop playsInline preload="none" tabIndex={-1} /><div className="kp-film-shade" /></div>
      <div className="kp-cursor-glow" aria-hidden="true" />
      <nav className="kp-nav" aria-label="Navegação principal"><a className="kp-brand" href="#konta-inicio" aria-label="Desaperta, início"><img src="/desaperta-mark.svg" alt="" />desaperta<span>•</span></a><div id="konta-mobile-menu" className={`kp-links ${menuOpen ? "kp-menu-open" : ""}`}><a href="#experimente" onClick={() => setMenuOpen(false)}>Experimente</a><a href="#recursos" onClick={() => setMenuOpen(false)}>Recursos</a><a href="#seguranca" onClick={() => setMenuOpen(false)}>Privacidade</a></div><div className="kp-nav-actions"><button className="kp-icon" onClick={onTheme} aria-label={theme === "dark" ? "Ativar modo claro" : "Ativar modo noturno"}>{theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}</button><button className="kp-signin" onClick={() => onAuth("login")}>Entrar</button><button className="kp-button kp-small" onClick={() => onAuth("signup")}>Criar conta <ArrowUpRight size={16} /></button><button className="kp-icon kp-menu-toggle" aria-expanded={menuOpen} aria-controls="konta-mobile-menu" aria-label={menuOpen ? "Fechar menu" : "Abrir menu"} onClick={() => setMenuOpen((open) => !open)}>{menuOpen ? <X size={19} /> : <Menu size={19} />}</button></div></nav>
      <div className="kp-hero-grid" id="konta-inicio"><div className="kp-hero-copy"><span className="kp-kicker"><span className="kp-live-dot" /> MAIS ESPAÇO PARA VIVER</span><h1>Seu dinheiro em ordem.<br />Sua vida com <span>mais fôlego.</span></h1><p>Um controle de gastos feito para te ajudar. Entenda seu mês, acompanhe despesas e abra espaço para seus planos.</p><div className="kp-hero-actions"><button className="kp-button" onClick={() => onAuth("signup")}>Começar a desapertar <ArrowUpRight size={19} /></button><a className="kp-text-link" href="#experimente">Explore por aqui <ArrowDown size={17} /></a></div><div className="kp-hero-notes"><span><Check size={15} /> Acesso antecipado gratuito</span><span><LockKeyhole size={14} /> Sem senha bancária</span></div></div>
      <div className="kp-stage"><div className="kp-orbit kp-orbit-one" aria-hidden="true" /><div className="kp-orbit kp-orbit-two" aria-hidden="true" /><div className="kp-floating kp-float-income"><span><ArrowDownLeft size={19} /></span><div><small>Dinheiro que entrou</small><b>+ R$ 3.200,00</b></div><Check size={15} /></div><div className="kp-glass"><div className="kp-glass-top"><div><img src="/desaperta-mark.svg" alt="" /><b>Meu mês</b></div><span>DEMONSTRAÇÃO</span></div><div className="kp-demo-tabs" role="tablist" aria-label="Explorar demonstração">{tabs.map((tab, index) => <button key={tab} id={`kp-tab-${index}`} role="tab" aria-selected={selected === tab} aria-controls="kp-demo-panel" tabIndex={selected === tab ? 0 : -1} onClick={() => setSelected(tab)} onKeyDown={(event) => { const current = tabs.indexOf(selected); const next = event.key === "ArrowRight" ? (current + 1) % tabs.length : event.key === "ArrowLeft" ? (current + tabs.length - 1) % tabs.length : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : null; if (next !== null) { event.preventDefault(); setSelected(tabs[next]); event.currentTarget.parentElement.children[next].focus(); } }}>{tab}</button>)}</div><div id="kp-demo-panel" role="tabpanel" aria-labelledby={`kp-tab-${tabs.indexOf(selected)}`} tabIndex={0}><DemoPanel selected={selected} /></div><div className="kp-glass-foot"><span className="kp-live-dot" /> Dados ilustrativos. Sua conta começa do zero.</div></div><div className="kp-floating kp-float-goal"><span><Target size={18} /></span><div><small>Seu próximo objetivo</small><b>Mais perto a cada mês.</b></div><div className="kp-mini-ring">40%</div></div></div></div>
      <div className="kp-hero-bottom"><a href={vistallUrl} target="_blank" rel="noopener noreferrer">UM PRODUTO VISTALL <ArrowUpRight size={12} /></a><span className="kp-film-label">DESAPERTA / EM MOVIMENTO</span><button className="kp-motion-control" onClick={() => setPaused((value) => !value)} aria-pressed={paused} disabled={reduced === true}>{motionStopped ? <Play size={13} /> : <Pause size={13} />}{reduced === true ? "Movimento reduzido" : paused ? "Reproduzir animações" : "Pausar animações"}</button></div>
    </section>

    <section className="kp-strip" aria-label="Recursos disponíveis"><span>MENOS APERTO. MAIS POSSIBILIDADES.</span><div><Wallet size={18} /> Movimentações<i /><Target size={18} /> Metas<i /><CreditCard size={18} /> Parcelas<i /><Sparkles size={18} /> Inteligência com contexto</div></section>

    <section className="kp-experiment kp-wrap" id="experimente" data-reveal><div className="kp-section-copy"><span className="kp-label">01 / EXPERIMENTE ANTES DE ENTRAR</span><h2>Um movimento.<br /><span>Outra perspectiva.</span></h2><p>Veja uma simulação simples: neste exemplo, há R$ 1.120 livres depois dos compromissos. Quanto sobraria após uma compra?</p><span className="kp-example-note"><Sparkles size={15} /> Exemplo interativo, sem usar seus dados.</span></div><div className="kp-simulator"><div className="kp-simulator-head"><span><span className="kp-live-dot" /> E SE EU COMPRAR?</span><span>SIMULAÇÃO</span></div><label htmlFor="kp-spending">Valor da compra<strong>{formatMoney(spending)}</strong></label><input id="kp-spending" type="range" min="0" max="1600" step="20" value={spending} onChange={(event) => setSpending(Number(event.target.value))} aria-valuetext={formatMoney(spending)} /><div className="kp-range-labels"><span>R$ 0</span><span>R$ 1.600</span></div><div className={`kp-simulator-result ${remaining < 0 ? "kp-shortfall" : ""}`}><div><span>{remaining < 0 ? "Faltaria neste cenário" : "Restaria neste cenário"}</span><output htmlFor="kp-spending" aria-live="polite">{formatMoney(Math.abs(remaining))}</output></div><div className="kp-result-orbit" aria-hidden="true"><span>{remaining < 0 ? "!" : <ArrowUpRight size={30} />}</span></div></div><p>R$ 1.120 disponíveis − {formatMoney(spending)} de compra.<br />No aplicativo, as simulações consideram os registros da sua conta.</p></div></section>

    <section className="kp-features kp-wrap" id="recursos"><div className="kp-section-heading" data-reveal><div><span className="kp-label">02 / MENOS TRABALHO. MAIS VISÃO.</span><h2>Feita para a vida<br /><span>fora da planilha.</span></h2></div><p>Do primeiro registro aos planos mais distantes,<br />cada coisa encontra seu lugar.</p></div><div className="kp-feature-grid">{features.map(({ icon: Icon, number, title, text, className, tags }) => <article className={`kp-feature kp-feature-${className}`} key={number} data-reveal><div className="kp-feature-head"><span><Icon size={23} /></span><small>{number} / DESAPERTA</small></div>{className === "import" ? <div className="kp-import-art" aria-hidden="true"><span>extrato.csv <Check size={15} /></span><span>PIX recebido <b>+ 250,00</b></span><span>Mercado <b>− 184,90</b></span><i><ArrowDown size={19} /></i></div> : className === "goals" ? <div className="kp-goals-art" aria-hidden="true"><div><span>d</span></div><small>PRÓXIMO PASSO</small><b>Seu plano ganha forma.</b></div> : <div className="kp-assistant-art" aria-hidden="true"><Sparkles size={34} /><span>“Como foi meu mês?”</span><i /><i /><i /></div>}<h3>{title}</h3><p>{text}</p><div className="kp-feature-tags">{tags.map((tag) => <span key={tag}>{tag}</span>)}</div></article>)}</div></section>

    <section className="kp-privacy" id="seguranca" data-reveal><div className="kp-wrap kp-privacy-grid"><div><span className="kp-label">03 / SUA VIDA FINANCEIRA É SUA</span><h2>Por trás do visual,<br /><span>controle de verdade.</span></h2><p>Você escolhe o que registrar e quando usar a inteligência artificial. Pode revisar seus dados, limpar informações ou excluir sua conta.</p><button className="kp-text-link" onClick={() => onLegal("privacy")}>Leia nossa política de privacidade <ArrowUpRight size={17} /></button></div><div className="kp-security-list">{[[ShieldCheck, "Comunicação protegida", "HTTPS/TLS durante a comunicação com o serviço."], [LockKeyhole, "Acesso em duas etapas", "Proteção adicional por aplicativo autenticador (TOTP)."], [Wallet, "Sem senha bancária", "Você cadastra registros ou importa arquivos do seu banco."]].map(([Icon, title, text]) => <article key={title}><span><Icon size={22} /></span><div><h3>{title}</h3><p>{text}</p></div><Check size={17} /></article>)}</div></div></section>

    <section className="kp-final kp-wrap" data-reveal><div className="kp-final-symbol" aria-hidden="true"><img src="/desaperta-mark.svg" alt="" /><div /><div /></div><span className="kp-label">O PRÓXIMO PASSO É SEU</span><h2>Mais clareza no dinheiro.<br /><span>Mais espaço para você.</span></h2><p>Controle de gastos pessoais. Não somos banco ou agência bancária e não movimentamos seu dinheiro.</p><button className="kp-button" onClick={() => onAuth("signup")}>Criar minha conta <Plus size={18} /></button><button className="kp-install" onClick={onInstall}>Quer usar no iPhone? Veja como instalar <ArrowUpRight size={14} /></button></section>
    <footer className="kp-footer kp-wrap"><div><a className="kp-brand" href="#konta-inicio"><img src="/desaperta-mark.svg" alt="" />desaperta<span>•</span></a><a className="kp-vistall" href={vistallUrl} target="_blank" rel="noopener noreferrer">Um produto Vistall <ArrowUpRight size={13} /></a></div><span>Mais fôlego para viver.</span><div><button onClick={() => onLegal("privacy")}>Privacidade</button><button onClick={() => onLegal("terms")}>Termos</button><button onClick={() => onAuth("login")}>Entrar</button></div></footer>
  </main>;
}
