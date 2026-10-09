export function authErrorMessage(error) {
  const code = error?.code;
  if (code === "invalid_credentials" || /invalid login credentials/i.test(error?.message || "")) return "E-mail ou senha incorretos. Se você já criou a conta, use “Esqueci minha senha” para recuperar o acesso.";
  if (code === "email_not_confirmed") return "Confirme seu e-mail antes de entrar. Confira também a pasta de spam.";
  if (["over_email_send_rate_limit", "over_request_rate_limit"].includes(code)) return "Muitas tentativas em pouco tempo. Aguarde alguns minutos antes de tentar novamente.";
  if (code === "user_already_exists") return "Não foi possível cadastrar com esse e-mail. Tente entrar ou recuperar sua senha.";
  if (code === "weak_password") return "A senha não atende aos requisitos de segurança. Use uma senha mais forte e tente novamente.";
  if (Number(error?.status) >= 500 || code === "unexpected_failure") return "O serviço de acesso está temporariamente indisponível. Aguarde um instante e tente novamente; não é necessário criar outra conta.";
  return error?.message || "Não foi possível concluir. Confira sua conexão e tente novamente.";
}

export function signupNotice(data) {
  if (Array.isArray(data?.user?.identities) && data.user.identities.length === 0) {
    return "Se este e-mail já tem uma conta, entre com sua senha ou use “Esqueci minha senha”. Um novo cadastro não altera a senha existente.";
  }
  return "Solicitação recebida. Confira seu e-mail para confirmar o cadastro. Se já tiver uma conta, entre ou recupere sua senha.";
}
