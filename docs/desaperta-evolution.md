# Desaperta: evolução do produto

O Desaperta é um controle de gastos pessoais criado pela Vistall. Registra e organiza informações fornecidas pelo usuário. Não é banco ou agência bancária e não movimenta, recebe ou guarda dinheiro.

## Entregue nesta revisão

- Identidade interna em violeta, lima e azul escuro, com superfícies claras e modo noturno.
- Estilo compartilhado para painel, movimentações, planejamento, Caixinha, relatórios, configurações, formulários, modais e assistente.
- Navegação móvel com acesso visível a movimentações e rótulos acessíveis no menu.
- Cartão de revisão do lançamento no chat, com confirmação e cancelamento explícitos.
- Controles bloqueados durante o salvamento pelo chat; falha explícita mantém a revisão disponível. Em falha de conexão inesperada, orientar conferência dos registros antes de nova tentativa.
- Mensagens que distinguem registros e transferências no controle de operações bancárias.

## Próximas melhorias propostas, ainda não implementadas

### 1. Meu fôlego no mês

Reunir saldo registrado, compromissos pendentes e gastos variáveis num cartão explicável. Mostrar fórmula, período e data da última conferência. Usar “estimativa” e avisar quando faltam registros, sem afirmar quanto a pessoa pode gastar com segurança. Evitar duplicar cálculos existentes entre painel, simulação e IA.

### 2. Assistente com respostas verificáveis

Resposta estruturada: conclusão curta, cálculo, registros considerados e dados ausentes. Números calculados por funções determinísticas; IA explica os resultados. Acrescentar edição de valor, categoria, data e conta no cartão antes da confirmação. Implementar identificador de operação e proteção contra duplicidade no servidor antes de oferecer repetição automática de lançamentos.

### 3. Revisão semanal

Resumo de categorias que cresceram, assinaturas recorrentes e lançamentos sem categoria. Cada insight abre os registros que o justificam. Correções de categoria alimentam as regras já existentes; não inventar despesas ou receitas para fechar saldos.

### 4. Integração com a Vistall

Área de ajuda e novidades do produto, navegação entre as plataformas e documentação de importação. Contas e dados permanecem no Desaperta. Login compartilhado ou envio de registros para outros produtos exigem desenho separado e autorização explícita do usuário; não fazem parte da integração atual de marca e navegação.

### 5. Importação com revisão mais simples

Destacar origem, período, possíveis duplicidades e categorias sugeridas. Permitir corrigir itens antes da confirmação e mostrar resumo do que foi aceito. Os recursos existentes de OFX/CSV e detecção de duplicidade são a base, não uma conexão automática ao banco.

## Validação e limites

Lint, build e testes financeiros existentes. Prévia visual isolada com valores ilustrativos para desktop/celular e modo claro/escuro. Não valida uma sessão autenticada, uma gravação real nem a função externa de IA. Não houve publicação de backend nesta revisão.
