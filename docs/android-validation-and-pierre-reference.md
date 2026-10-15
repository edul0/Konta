# Validação Android e referência funcional

Data: 14 de outubro de 2026.

## Android

O APK distribuído em `public/downloads/Konta-latest.apk` corresponde à Beta 15. Seu SHA-256 confere com `public/app-update.json`: `61a4bb399562d92b6ce05491e9eacceca4876991a62b3d9978911f62a0b6049f`.

O pacote contém arquivos de assinatura, mas não foi verificada a assinatura criptográfica com apksigner. O JavaScript empacotado não contém a marca Desaperta, o editor de revisão do chat nem as consultas locais recentes. Atualizar o site não atualiza os arquivos embarcados nesse APK.

O APK antigo também contém outro APK em `assets/public/downloads/Konta-latest.apk`. A validação nativa remove os downloads da pasta de build antes da sincronização Capacitor para evitar empacotar instaladores dentro do instalador. O arquivo publicado no site permanece intacto.

O manifest mantém HTTPS, backup desativado, FileProvider não exportado e o callback `nexofinancas://auth/callback`. MainActivity bloqueia capturas e toques com janela sobreposta. A configuração e o nome visível foram corrigidos para Desaperta, mantendo o applicationId para preservar compatibilidade de atualizações. A função de IA passou a autorizar a origem nativa `https://localhost`; antes apenas `http://localhost` estava na lista, incompatível com androidScheme HTTPS.

Este ambiente não possui SDK Android/adb/emulador; somente Java 8 foi localizado no PATH. O Capacitor instalado compila com Java 21. A pipeline de validação foi ampliada para sincronizar os assets web, compilar debug, executar testes unitários e Android Lint no GitHub. Esse artefato é de validação, não uma nova release oficial assinada.

Resultado da execução GitHub Actions 38607948703: build web, 58 testes JavaScript, assembleDebug, testDebugUnitTest e lintDebug concluídos com sucesso no commit b88a19195ddb7ae104600c444eb187c2e222ced1. Artefato de teste disponível na execução: https://github.com/edul0/Konta/actions/runs/38607948703

O artefato foi baixado e inspecionado: o APK de validação contém a marca Desaperta e a revisão editável do chat; não contém outro APK dentro dos assets. SHA-256: `d20704a7fdcc8cd47651972cad57aa16e8a1aacbd275e1b2101de9ed1dd0a3c9`. Trata-se de debug, não de substituto da release pública. Não desinstale o aplicativo existente para forçar instalação desse pacote.

Antes de publicar uma release assinada, executar em Linux com SDK configurado: `node scripts/validate-android-release.mjs public/downloads/Konta-latest.apk CAMINHO_DO_APK_RELEASE`. O script usa apksigner e apkanalyzer para verificar assinaturas, mesmo certificado e applicationId, ausência de debuggable e versionCode crescente. Ainda não foi executado com uma nova release assinada, pois a chave original não foi localizada.

Pendências antes de aprovar uma release: assinatura com a mesma chave da versão instalada; incremento de versionCode; instalação/atualização em aparelho; cadastro/recuperação via deep link; teclado, navegação de retorno e notificações; chamada autenticada da IA na origem nativa HTTPS localhost. Depois disso, atualizar APK, hash e manifesto de atualização juntos. A correção CORS da IA está no código, mas a publicação Supabase foi negada por permissão em 14/10/2026; a função ativa ainda respondeu 403 ao preflight de https://localhost.

## Pierre como referência

Fonte pública: https://lp.pierre.finance/lp/converse. As funções abaixo são anunciadas pelo fornecedor; não foi feita validação de sua implementação interna ou descompilação.

| Função de referência | Situação no Desaperta | Próximo passo |
| --- | --- | --- |
| Conversa financeira | Gemini, cálculos locais e rascunhos com confirmação | Testar com conta autenticada |
| Vencimentos e recorrências | Planejamento, avisos, identificação de padrões; agora consultáveis no chat | Validar notificações no Android |
| Metas | Metas cadastradas e progresso; consulta no chat | Testar aportes e atualização de progresso |
| Categorias e relatórios | Categorias, regras, gráficos e importação OFX/CSV | Validar dados importados reais |
| Consolidação automática por Open Finance | Importação manual; integração automática não validada | Escolher provedor, credenciais e consentimento bancário |
| WhatsApp | Chat dentro do app | Configurar integração oficial e autenticação do remetente |
| Investimentos consolidados | Reservas e contas cadastradas | Fonte de dados e apresentação própria para investimentos |
| Alertas de cobranças fora do padrão | Deduplicação de importações e padrões recorrentes | Implementar anomalias explicáveis; não declarar fraude automaticamente |

A abordagem é especificar comportamento observável e desenvolver código próprio. Copiar uma interface ou descompilar um cliente não fornece acesso às APIs, aos dados bancários nem à infraestrutura de IA do outro serviço.

## Restrição de custo das integrações

Requisito confirmado pelo usuário: solução permanente com custo zero para Open Finance e WhatsApp. Não ativar testes temporários, franquias com excedentes, cobrança posterior nem planos comerciais para viabilizar essas funções. Uma oferta gratuita vigente de terceiros não prova permanência e não deve ser apresentada como solução definitiva.

A Pluggy documenta o conector MeuPluggy/200 como proxy gratuito para dados que o titular já conectou no portal pessoal, com onboarding externo, até cinco conexões ativas por titular e sem garantias comerciais. É uma alternativa a investigar e testar, não uma integração disponível no Desaperta. A oferta comercial para onboarding dentro do produto é paga. Fonte: https://www.pluggy.ai/precos

Sandboxes de fornecedores servem para demonstração e testes; não substituem acesso aos dados reais de usuários. Se não houver acesso gratuito elegível, manter importação OFX/CSV e registro manual, identificados como importação, sem anunciar sincronização Open Finance.

Para WhatsApp, verificar a tabela vigente da Meta, elegibilidade e eventual franquia antes de configurar automação. A API tem cobrança por mensagens e não se deve prometer uso ilimitado gratuito. Se a opção gratuita não for viável, manter conversa e lembretes no app/PWA; compartilhamento manual pelo usuário é uma alternativa separada e não representa um bot integrado. Fonte: https://whatsappbusiness.com/products/platform-pricing/

Base permanente escolhida enquanto não houver integração que cumpra o requisito: importação OFX/CSV e cadastro manual para entrada de dados, consultas locais no chat e notificações locais no Android. Não apresentar essa base como Open Finance automático nem como bot do WhatsApp. A análise opcional por Gemini é separada e depende de serviço externo; não prometer IA externa ilimitada gratuita. Hospedagem e backend existentes também possuem condições próprias, independentes do custo das integrações.
