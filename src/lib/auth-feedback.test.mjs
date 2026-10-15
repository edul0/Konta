import test from "node:test";
import assert from "node:assert/strict";
import { authErrorMessage, signupNotice } from "./auth-feedback.mjs";

test("cadastro repetido não afirma que criou uma nova conta", () => {
  const notice = signupNotice({ user: { identities: [] } });
  assert.match(notice, /não altera a senha/);
  assert.doesNotMatch(notice, /Conta criada/);
});
test("erros de login e reinício do banco orientam a próxima ação", () => {
  assert.match(authErrorMessage({ code: "invalid_credentials" }), /Esqueci minha senha/);
  assert.match(authErrorMessage({ code: "unexpected_failure", status: 500 }), /temporariamente indisponível/);
  assert.match(authErrorMessage({ code: "email_not_confirmed" }), /Confirme/);
});
