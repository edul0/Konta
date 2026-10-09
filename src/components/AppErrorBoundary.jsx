import React from "react";

export default class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    window.reportKontaError?.("REACT_RENDER_ERROR", "app_shell", { screen: "error_recovery" });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <main className="app-error-fallback" role="alert">
      <img src="/desaperta-mark.svg" alt="Desaperta"/>
      <p className="eyebrow">RECUPERAÇÃO SEGURA</p>
      <h1>A Desaperta não conseguiu abrir esta tela.</h1>
      <p>Seus dados não foram apagados. Toque abaixo para reiniciar o aplicativo.</p>
      <button type="button" onClick={() => window.location.reload()}>Reabrir a Desaperta</button>
    </main>;
  }
}
