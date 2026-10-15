# E-mail de confirmação Desaperta

Assunto: **Confirme seu e-mail e comece a desapertar**

No projeto Supabase `xdnaspntufxmhggksziq`, abra Authentication → Email Templates → Confirm signup. Use o assunto acima e o conteúdo de `confirmation.html` no corpo. Salve e confira a prévia.

Preserve `{{ .ConfirmationURL }}`: o Supabase gera o link individual de confirmação e o redirecionamento. Não substitua por uma URL fixa do site. O modelo não altera as configurações de confirmação, SMTP ou permissões.

Um remetente em `@vistall.com.br` exige configuração separada de SMTP e verificação do domínio no provedor de envio. A personalização do HTML, sozinha, não muda o endereço remetente.

Documentação: https://supabase.com/docs/guides/auth/auth-email-templates
