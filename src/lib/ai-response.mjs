const messages = {
  AI_CONSENT_REQUIRED: "Autorize a análise externa no aviso de privacidade do chat. Você pode continuar registrando gastos sem essa autorização.",
  RATE_LIMITED: "Você fez várias análises seguidas. Aguarde um minuto e envie sua pergunta novamente.",
  AI_NOT_CONFIGURED: "A análise externa ainda não está disponível. Registros e simulações continuam funcionando.",
  AI_TIMEOUT: "A análise demorou mais que o esperado. Tente novamente em instantes.",
  AI_PROVIDER_ERROR: "O serviço de IA está indisponível agora. Tente novamente em instantes."
};

export async function readAiFailure(error, data) {
  let payload = data;
  if (error?.context && typeof error.context.json === "function") {
    try { payload = await error.context.json(); } catch { /* Network errors may have no JSON body. */ }
  }
  const status = error?.context?.status;
  return {
    code: payload?.code || "",
    text: messages[payload?.code] || (status === 401
      ? "Sua sessão expirou. Entre novamente para continuar a conversa."
      : "Não consegui analisar seus dados agora. Confira sua conexão e tente novamente.")
  };
}
