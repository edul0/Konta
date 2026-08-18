# Contexto do projeto Konta

Atualizado em: 18 de agosto de 2026  
Versão atual: `1.0.0-beta.15` (`versionCode 15`)

## O que é a Konta

A Konta é um aplicativo de controle de gastos pessoais. Ela ajuda o usuário a registrar, importar, organizar e analisar a própria vida financeira. A Konta não é banco, não mantém conta bancária, não guarda dinheiro e não movimenta recursos.

Princípios do produto:

- trabalhar somente com dados reais cadastrados ou importados pelo usuário;
- nunca gerar saldos, transações ou previsões fictícias;
- distinguir dinheiro disponível, cartão de crédito e reserva da Caixinha;
- explicar cálculos e permitir corrigir, desfazer ou excluir informações;
- manter a experiência simples no Android, iPhone/PWA e computador;
- proteger dados financeiros com isolamento por usuário e coleta mínima.

## Estado atual

A Beta 15 tornou os lembretes locais mais confiáveis. Parcelas e cobranças podem gerar avisos com 7, 3 e 1 dia de antecedência e no vencimento, sem repetir alertas imediatos várias vezes no mesmo dia. A Central de Pendências, acessível pelo menu **Mais**, reúne e prioriza:

- parcelas e compromissos vencidos ou próximos do vencimento;
- lançamentos pendentes de confirmação;
- contas sem conciliação recente;
- importações bancárias que possuem avisos.

Quando não existe uma ação necessária, a central mostra o estado **Tudo em ordem**. Os itens são calculados a partir dos dados da conta do usuário, sem exemplos artificiais.

## Funcionalidades existentes

- cadastro, login, confirmação de e-mail e recuperação de senha;
- perfil do usuário, tema claro/escuro, logout, limpeza de dados e exclusão da conta;
- lançamentos de recebimentos e gastos, com edição e exclusão;
- parcelas, assinaturas, obrigações mensais e pagamentos com opção de desfazer;
- contas, transferências, cartões, faturas e conciliação de saldo;
- importação de extratos OFX e CSV, incluindo formatos usados por Nubank e Bradesco;
- prévia de importação, identificação de direção e prevenção de duplicidades;
- Caixinha separada do saldo disponível, com aportes, retiradas e histórico próprios;
- metas, orçamentos por categoria e sugestões baseadas no histórico;
- relatórios, gráficos, recorrências, previsões e simulação **Se eu gastar**;
- chat da Konta para perguntas financeiras e registro de lançamentos;
- notificações locais no Android;
- verificação de atualização e apresentação das novidades da versão;
- política de privacidade, termos de uso e histórico de aceite;
- histórico de auditoria financeira e diagnóstico técnico privado.

## Regras financeiras essenciais

1. O saldo disponível não inclui a Caixinha.
2. A Caixinha aparece somente na área própria e não é tratada como dinheiro livre.
3. O patrimônio pode apresentar reservas separadamente, mas deve explicar sua composição.
4. Pagamento de fatura não deve contar novamente como despesa de consumo.
5. Transferências entre contas próprias não são receita nem gasto real.
6. Uma mesma movimentação importada de dois bancos não pode ser duplicada.
7. Valores importados devem preservar valor, direção, conta e data originais.
8. Conciliação ajusta a referência da conta sem inventar histórico anterior.
9. Simulações não alteram os dados e sempre usam o saldo disponível atual.
10. Previsões devem declarar as premissas usadas.

## Arquitetura

- Interface: React 19 e Vite 6.
- Aplicativo móvel: Capacitor 8 para Android e iOS.
- Gráficos: Recharts.
- Ícones: Lucide React.
- Autenticação, banco e sincronização: Supabase.
- Hospedagem web e distribuição do APK: Vercel.
- Repositório e releases: GitHub, `edul0/Konta`.
- Site público: <https://konta-sable.vercel.app/>.
- Identificador Android: `br.com.nexo.financas`.

O núcleo visual está concentrado em `app/page.jsx`. Regras testáveis ficam em `src/lib/`. Mudanças de banco ficam em `supabase/migrations/`.

## Dados e Supabase

O frontend usa apenas a URL pública e a chave publicável do Supabase. Chaves administrativas, `service_role`, senhas, chaves Gemini e credenciais de assinatura nunca devem entrar no frontend, no Git ou neste arquivo.

Requisitos permanentes:

- todas as tabelas privadas devem usar RLS;
- cada usuário só pode ler e alterar suas próprias linhas;
- operações financeiras sensíveis devem validar `auth.uid()` no banco;
- exclusão da conta deve remover ou anonimizar os dados conforme a política vigente;
- descrições, valores e dados bancários não devem aparecer em telemetria ou diagnóstico;
- migrações já aplicadas não devem ser reescritas; correções usam uma nova migração.

O projeto Supabase usado pelo app possui referência pública `xdnaspntufxmhggksziq`. Isso identifica o endpoint, mas não concede privilégios administrativos.

## Segurança real, sem promessas exageradas

Já existem:

- HTTPS na hospedagem e nas conexões com Supabase;
- RLS e políticas de acesso por usuário;
- endurecimento contra acesso anônimo;
- suporte a MFA/TOTP;
- cabeçalhos de segurança e bloqueio de conteúdo misto no Android;
- APK de produção assinado, minificado e com redução de recursos;
- hash SHA-256 no manifesto de atualização;
- bloqueio de build release quando as credenciais de assinatura não estão presentes.

Não declarar “segurança absoluta”, “impossível de invadir” ou criptografia ponta a ponta dos dados financeiros. HTTPS protege dados em trânsito; a proteção no banco depende das políticas, credenciais e infraestrutura do Supabase. Toda alegação pública deve corresponder ao que foi tecnicamente verificado.

## IA Konta

A assistente se chama **Konta**. Ela deve conversar em português natural, ser objetiva e explicar o raciocínio financeiro sem se passar por banco, contadora ou consultora de investimentos.

Regras:

- usar apenas dados autorizados do usuário;
- pedir confirmação antes de gravar uma interpretação ambígua;
- exibir descrição, valor, tipo, categoria, conta e data antes de registrar;
- não enviar ao provedor de IA mais dados do que o necessário;
- não expor chaves do provedor no cliente;
- cálculos determinísticos devem ser feitos pelo aplicativo, não confiados ao modelo;
- falha da IA não pode criar ou alterar uma movimentação;
- recomendações devem ser tratadas como apoio educacional, não garantia financeira.

A integração direta com WhatsApp não está ativa. Atualmente o fluxo conversacional ocorre dentro do próprio aplicativo.

## Build, testes e entrega

Comandos principais:

```bash
npm run dev
npm test
npm run build
npm run check
```

Antes de entregar uma atualização:

1. executar `npm run check`;
2. testar visualmente desktop e celular, nos temas claro e escuro;
3. validar login, lançamentos, edição, exclusão, importação e cálculos afetados;
4. aumentar a versão em `package.json`, Android, `src/lib/release-info.mjs` e `public/app-update.json`;
5. gerar o APK release com a assinatura oficial;
6. atualizar o SHA-256 no manifesto;
7. confirmar que o APK publicado tem o mesmo hash do arquivo gerado;
8. fazer commit com a identidade Git configurada do proprietário;
9. enviar ao GitHub e criar um release com notas claras;
10. validar o deploy no Vercel antes de anunciar a versão.

O APK atual é publicado em:

<https://konta-sable.vercel.app/downloads/Konta-latest.apk>

O manifesto de atualização fica em:

<https://konta-sable.vercel.app/app-update.json>

Atualizações Android não podem ser instaladas silenciosamente pelo próprio app. O aplicativo pode detectar a nova versão, baixar o APK e abrir a confirmação do Android; a instalação final depende da autorização do usuário e das regras do sistema.

## iPhone e PWA

Sem uma conta paga do Apple Developer, a distribuição pública simples de um IPA assinado não é viável. A opção gratuita e estável é instalar a versão web como PWA pelo Safari. Links de instalação devem usar somente o domínio oficial no Vercel, sem referências a domínios do ChatGPT.

## Próximas prioridades recomendadas

- dividir `app/page.jsx` em componentes e domínios menores;
- criar testes de integração dos fluxos críticos com uma conta de teste isolada;
- revisar acessibilidade, foco, contraste e áreas de toque no celular;
- tornar cálculos financeiros compartilhados entre telas uma única fonte de verdade;
- adicionar exportação e restauração de backup com validação;
- ampliar explicações de saldo, patrimônio, fatura e Caixinha;
- monitorar falhas sem coletar conteúdo financeiro;
- revisar periodicamente dependências, RLS e políticas de privacidade.

## Critério para considerar uma função pronta

Uma função não está pronta apenas por aparecer na interface. Ela precisa:

- usar dados reais e persistir corretamente;
- ter estados de carregamento, vazio, sucesso e erro;
- funcionar em celular e computador;
- respeitar tema claro e escuro;
- permitir correção ou desfazer quando aplicável;
- respeitar isolamento e privacidade do usuário;
- possuir teste proporcional ao risco;
- não quebrar saldos, relatórios ou importações existentes.
