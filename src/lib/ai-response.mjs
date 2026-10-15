const messages = {
  AI_CONSENT_REQUIRED: "Autorize a IA online no aviso de privacidade do chat para continuar a conversa.",
  RATE_LIMITED: "Você fez várias análises seguidas. Aguarde um minuto e envie sua pergunta novamente.",
  AI_NOT_CONFIGURED: "A IA online ainda não está configurada. Tente novamente após a configuração do serviço.",
  INVALID_REQUEST: "A mensagem ou o histórico são inválidos. Use até 700 caracteres e tente novamente.",
  AI_INVALID_RESPONSE: "A IA retornou uma resposta incompleta ou um registro inválido. Reformule sua mensagem; nada foi registrado.",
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
