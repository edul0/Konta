# Assistente exclusivamente online

Atualização de 15 de outubro de 2026, substituindo o desenho anterior de respostas locais.

O chat não utiliza answerLocalQuestion, understandFinancialEntry nem simulações locais. Mensagens de análise, simulação e interpretação de registros são enviadas à função autenticada financial-ai, após consentimento. A função consulta os dados do usuário sob RLS e solicita ao Gemini uma resposta JSON estruturada. Não há resposta financeira alternativa no aparelho nem resposta determinística do servidor no fluxo da assistente.

Os totais do snapshot continuam calculados no servidor para fundamentar a IA. Formulários, gráficos e validações de interface continuam com suas funções normais; não são motores de resposta da assistente. Uma proposta de registro permanece um rascunho até confirmação explícita. A gravação exige sessão válida e passa pelas políticas do banco.

## Validação

- Mensagem de 1 a 700 caracteres; histórico de até 10 mensagens com papéis user/model.
- Direção income/expense, valor positivo finito em reais com até dois decimais, descrição e categoria limitadas, data de calendário válida.
- JSON incompleto ou inválido do Gemini é rejeitado; IDs e metadados não são aceitos no rascunho.
- Bloqueio de envios concorrentes e verificação de conexão, sessão e consentimento.
- O protocolo online-v2 impede que uma versão antiga da função seja apresentada como nova IA online.

## Ordem de publicação

1. Reconectar a integração Supabase à conta proprietária do projeto xdnaspntufxmhggksziq. A conexão verificada nesta sessão só lista ERP GIA e não autoriza a publicação no Desaperta.
2. Publicar financial-ai com index.ts, financial-engine.mjs e ai-contract.mjs, mantendo verify_jwt=true e GEMINI_API_KEY no servidor. GEMINI_MODEL é opcional; o padrão existente foi preservado.
3. Com usuário autenticado e consentimento ativo, testar pergunta, simulação, rascunho, confirmação, erro do provedor e origem Android https://localhost. Não enviar dados financeiros de outra pessoa para teste.
4. Publicar o frontend compatível somente após a função retornar protocolVersion online-v2. Publicar antes disso bloquearia a conversa para usuários da função antiga.

O backend e o frontend novos não foram ativados em produção enquanto o acesso ao projeto correto estiver bloqueado. O aplicativo instalado também necessita uma nova release assinada para incorporar este fluxo.

Referências: https://supabase.com/docs/guides/functions/cors e https://ai.google.dev/api/generate-content
