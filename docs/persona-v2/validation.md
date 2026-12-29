# Validação persona-v2 — índice de evidências

Cada relatório preserva a revisão, o ambiente, o resultado e os limites da própria
rodada. Falhas históricas e funcionalidades então pendentes não descrevem
automaticamente o código atual. Consulte o [estado](README.md), o
[plano restante](remaining-plan.md) e a [matriz de aceite](acceptance.md).

O escopo atual exige PostgreSQL, SQL Server e SQL Anywhere. Menções a Firebird e
quatro motores nos registros antigos são históricas. Não somar totais sobrepostos
nem reutilizar evidência de uma revisão para certificar outra.

## Busca, avaliação e treinamento — 29 de dezembro de 2026

O [relatório de IA01 a IA05](validation/2026-12-29-qualidade-ia.md) diferencia
testes do avaliador, recuperação lexical, ensaios do console e medição ainda
pendente com um modelo real.

## Reavaliação de produto — 22 de dezembro de 2026

Na revisão `cd2e22ed`, o controle v2 do servidor de teste tinha 41 skills,
todas de consulta. Das 39 com publicação atual sem suspensão, 12 tinham
registro de consulta concluída nessa versão nos 30 dias anteriores, 7 apenas
antes desse período, 8 apenas em versões anteriores e 12 em nenhuma versão
no histórico disponível. A leitura foi agregada, sem acesso a dados de negócio.

O [registro por publicação](../../src/application/persona-v2/consumer-catalog.ts)
pode gerar vários eventos para um mesmo pedido. Essas contagens orientam a
amostragem e não medem perguntas, adesão ou acertos. A saúde do servidor e a
descoberta OAuth passaram na rodada. A resposta de um modelo real e a jornada
autenticada após o deploy ficaram sem verificação nessa revisão.

## Relatórios PDF — novembro de 2026

O [registro por fase](pdf-reports.md#evidências-e-pendências-por-fase) reúne
as provas isoladas. A [habilitação no servidor de teste](pdf-reports.md#habilitação-experimental)
registra as verificações operacionais e os limites da evidência no ChatGPT.

## Agente 1.9.0+1 — 31 de outubro de 2026

A cadeia persistente passou nos 85 cenários, sem skips, com inventários estáveis. O [relatório por gate](validation/2026-10-31-agente-1-9-0.md) descreve as falhas corrigidas, o alcance das fixtures e as pendências de publicação. O [registro da rodada](validation/2026-10-31-agente-1-9-0.json) identifica as revisões, os hashes e os resultados.

## Registrar uma nova rodada

[Diagnóstico HTTP e observabilidade — 2026-11-08](validation/2026-11-08-observability.md).

[Consolidação de treinamento, diagnóstico e desempenho — 2026-11-08](validation/2026-11-08-consolidation.md).

[Desempenho de catálogo, grafo e anexos — 2026-11-08](validation/2026-11-08-performance.md).

[Qualidade do treinamento, semântica e avaliação sintética — 2026-10-30](validation/2026-10-30-training-quality.md).

[Detecção de deploy pendente — 2026-10-30](validation/2026-10-30-pending-deployment.md).

[Paginação e concorrência PostgreSQL — 2026-10-29](validation/2026-10-29-pagination-postgres-concurrency.md).

[Limites e diagnóstico de tokens — 2026-10-28](validation/2026-10-28-token-request-limits.md).

[Compatibilidade do plugin e composição editorial — 2026-10-26](validation/2026-10-26-plugin-improvements.md).

[Instruções editoriais do plugin — 2026-10-26](validation/2026-10-26-plugin-editorial-guidance.md).

[Importação direta de datasets para operação SQL — 2026-10-26](validation/2026-10-26-direct-operation-datasets.md).

[Recuperação do seletor editorial — 2026-10-26](validation/2026-10-26-dataset-selection-recovery.md).

[Datasets por fonte em cruzamentos — 2026-10-26](validation/2026-10-26-federation-datasets.md).

[Sementes editoriais de operações SQL — 2026-10-26](validation/2026-10-26-operation-datasets.md).

[Aparência, organização e recuperação do console — 2026-10-26](validation/2026-10-26-console-appearance.md).

[Primeiro deploy remoto de teste v2 — 2026-10-25](validation/2026-10-25-first-remote-test-deployment.md).

[Primeiro deploy de teste v2 — 2026-10-25](validation/2026-10-25-test-deployment.md).

Rodada de 24/10: [avaliador v2 e recuperação nativa](validation/2026-10-24-consumer-evaluation-recovery.md).

[Imagem exata do CI e cadeia persistente — 2026-10-24](validation/2026-10-24-exact-ci-image-chain.md).

[Orientações MCP de treinamento e histórico — 2026-10-23](validation/2026-10-23-training-guidance-contract.md).

[Fixture do plugin sob diretório build — 2026-10-23](validation/2026-10-23-plugin-fixture-build-ancestor.md).

[Troca de base no treinamento compartilhado — 2026-10-23](validation/2026-10-23-query-source-knowledge-reset.md).

[Adoção compartilhada e jornadas OAuth — 2026-10-23](validation/2026-10-23-shared-knowledge-journey-budget.md).

[Views regulares na cadeia persistente — 2026-10-23](validation/2026-10-23-native-view-chain.md).

[Tabela/view no editor de consultas — 2026-10-23](validation/2026-10-23-query-view-editor.md).

[Consolidação do candidato de treinamento — 2026-10-23](validation/2026-10-23-training-candidate-consolidated.md).

[Limpeza e treinamento de parâmetros — 2026-10-23](validation/2026-10-23-query-parameter-reset.md).

[Caminhos N:N no editor de consultas — 2026-10-23](validation/2026-10-23-query-relationship-paths.md).

[Casos e publicação pelo console com CLI real — 2026-10-23](validation/2026-10-23-manual-publication-console.md).

[Releitura protegida do treinamento de consulta — 2026-10-23](validation/2026-10-23-query-training-reload.md).

[Orientação e ensaio do treinamento manual — 2026-10-23](validation/2026-10-23-manual-training-guidance.md).

[Handoff e instalação isolada com UAC — 2026-10-23](validation/2026-10-23-installed-fixture-handoff.md).

[Bootstrap compilado e reinício com hub persistente — 2026-10-23](validation/2026-10-23-native-desktop-persistent.md).

[Aplicativo novo e pacote com runtime privado — 2026-10-23](validation/2026-10-23-agent-private-runtime-package.md).

[Prova do aplicativo no pacote privado — 2026-10-23](validation/2026-10-23-agent-package-source-binding.md).

[Montagem isolada do aplicativo do agente — 2026-10-23](validation/2026-10-23-agent-source-build.md).

[Payload e inspeção da fixture do agente — 2026-10-23](validation/2026-10-23-agent-fixture-payload.md).

[Proteção e repetição da sessão manual — 2026-10-22](validation/2026-10-22-manual-session-access.md).

[Sessão contínua isolada para treinamento manual — 2026-10-22](validation/2026-10-22-manual-training-session.md).

[Treinamento: gates locais e cadeia completa — 2026-10-22](validation/2026-10-22-training-full-gates.md).

[Escolha explícita de datasets nos casos — 2026-10-22](validation/2026-10-22-dataset-case-choice.md).

[Origem editorial dos casos de consulta — 2026-10-22](validation/2026-10-22-dataset-case-origin.md).

[Abertura do treinamento importado e regressão do console — 2026-10-22](validation/2026-10-22-template-draft-handoff.md).

[Sementes de dataset no editor e runner dos três motores — 2026-10-22](validation/2026-10-22-dataset-case-seeds.md).

[Candidata de treinamento: console, distribuição e cadeia completa — 2026-10-22](validation/2026-10-22-manual-training-candidate.md).

[Inspeção sem submissão duplicada e regressão de treinamento — 2026-10-22](validation/2026-10-22-inspection-submit.md).

[Instalação, reparo e atualização: isolamento do runner — 2026-10-22](validation/2026-10-22-agent-installer-isolation.md).

[Inventário dos três checkouts e revisão das pendências — 2026-10-22](validation/2026-10-22-chain-source-inventory.md).

[Cadeia completa com agente/cofre corrigido — 2026-10-20](validation/2026-10-20-candidate-vault-full-chain.md).

[Correção e regressão do cofre concorrente do agente — 2026-10-20](validation/2026-10-20-agent-vault-concurrency-fix.md).

[Falha reproduzida no cofre concorrente do agente — 2026-10-20](validation/2026-10-20-agent-vault-concurrency-failure.md).

Os dois registros do cofre descrevem a execução de outubro. A fixture Dart
e o executor PowerShell foram retirados do MCP. Para reproduzir essa rodada,
consulte a versão do repositório usada na época.

[Bootstrap desktop nativo recompilado — 2026-10-20](validation/2026-10-20-native-desktop-bootstrap.md).

[Correção da origem do hub na fixture candidata — 2026-10-20](validation/2026-10-20-candidate-hub-origin.md).

[Matriz completa da candidata: falhas abertas — 2026-10-20](validation/2026-10-20-candidate-full-chain-failures.md).

[Console completo após sincronização — 2026-10-20](validation/2026-10-20-console-full-corrected.md).

[Consolidação dos editores e correção de sincronização — 2026-10-20](validation/2026-10-20-console-editor-consolidation.md).

[Erros acessíveis de contratos externos — 2026-10-20](validation/2026-10-20-external-editor-errors.md).

[Erros locais nos editores SQL e cruzamento — 2026-10-20](validation/2026-10-20-operation-federation-errors.md).

[Candidata após importação delegada — 2026-10-20](validation/2026-10-20-candidate-external-import.md).

[Discovery MCP OAuth com hub persistente — 2026-10-20](validation/2026-10-20-external-discovery-persistent-oauth.md).

[Importação OpenAPI OAuth com hub persistente — 2026-10-20](validation/2026-10-20-external-import-persistent-oauth.md).

[Descoberta e importação delegadas — 2026-10-20](validation/2026-10-20-external-import-delegation.md).

[Consolidação após editor externo delegado — 2026-10-20](validation/2026-10-20-delegated-editor-consolidated.md).

[Publicação externa OAuth com hub persistente — 2026-10-20](validation/2026-10-20-external-publication-persistent-oauth.md).

[Rascunho externo delegado na cadeia persistente — 2026-10-20](validation/2026-10-20-external-editor-persistent.md).

[Treinamento externo delegado por MCP — 2026-10-20](validation/2026-10-20-external-editor-mcp.md).

[Editor externo delegado — 2026-10-20](validation/2026-10-20-external-editor-delegation.md).

[Gestão OAuth com hub persistente — 2026-10-20](validation/2026-10-20-integration-management-persistent-oauth.md).

[Gestão delegada de integrações com hub persistente — 2026-10-20](validation/2026-10-20-integration-management-persistent.md).

[Seleção de integrações administráveis no Chromium — 2026-10-20](validation/2026-10-20-integration-management-console.md).

[Consentimento OAuth para gestão de integrações — 2026-10-20](validation/2026-10-20-integration-management-oauth.md).

Crie relatório com data real e escopo no nome. Informe revisão/commit e hash do
candidato, motores/drivers, ambiente, comandos, resultados, omissões e limpeza.
Diferencie simulação, fixture persistente, imagem candidata e instalação final.
Adicione um único link neste índice. Relacione a evidência ao gate pertinente
sem copiar o relatório para os documentos de estado, plano e aceite.
Não sobrescreva rodadas anteriores nem publique segredos ou dados de negócio.

## Validação da manutenção documental

O relatório de manutenção documental está incluído na data correspondente.
docs:check verifica links, exemplos e estrutura; não comprova execução ou
autoridade. [Procedimento](../README.md#validação-automática).

## Rodadas preservadas

- [Transporte da gestão delegada de integrações — 2026-10-20](validation/2026-10-20-integration-management-transport.md).

- [Escopo administrativo de integrações — 2026-10-20](validation/2026-10-20-integration-management-scope.md).

- [Regressão PostgreSQL após retenção — 2026-10-20](validation/2026-10-20-postgres-retention-full.md).

- [Rotação concorrente com retenção da outbox — 2026-10-20](validation/2026-10-20-outbox-retention-rotation.md).

- [Upgrade da retenção da outbox — 2026-10-20](validation/2026-10-20-outbox-retention-upgrade.md).

- [Retenção dos metadados da outbox — 2026-10-20](validation/2026-10-20-outbox-retention.md).

- [Candidato com correções de cruzamento e autoridade — 2026-10-20](validation/2026-10-20-candidate-authority.md).

- [Revogação remota após leitura no cruzamento — 2026-10-20](validation/2026-10-20-federation-live-revocation.md).

Catálogo por data, com um link por relatório. Títulos são os dos próprios registros;
o alcance e as ressalvas devem ser lidos no documento original.

### Sem data individualizada

- [Negociação e transporte de lançamentos](validation/sem-data-transporte.md)
- [SQL adaptável e conciliação treinada](validation/sem-data-sql-adaptavel.md)
- [Publicação de operações e transporte REST](validation/sem-data-publicacao-operacoes.md)
- [Journal, RPC e executor do agente](validation/sem-data-journal.md)
- [Fundação e alcance inicial dos lançamentos](validation/sem-data-fundacao.md)

### 2026-10-20

- [Precisão e revogação no cruzamento](validation/2026-10-20-federation-precision-revocation.md)

- [Prazo após revalidação do cruzamento](validation/2026-10-20-federation-deadline.md)

- [Candidato com recuperação do console](validation/2026-10-20-candidate-console-recovery.md)

- [Erros acessíveis no treinamento](validation/2026-10-20-training-errors.md)

- [Alcance dos nomes qualificados nas operações](validation/2026-10-20-qualified-operation-audit.md)

- [Emissão sem confirmação](validation/2026-10-20-token-issuance-recovery.md)

- [Histórico misto e comparação por OAuth](validation/2026-10-20-mixed-knowledge-oauth.md)

- [Recuperação de confirmação de tokens](validation/2026-10-20-token-confirmation-recovery.md)

- [Imagem candidata local](validation/2026-10-20-candidate-packaged.md)

- [Cadeia persistente integral](validation/2026-10-20-persistent-chain-full.md)

- [Regressão completa do console](validation/2026-10-20-console-full.md)

- [Integração PostgreSQL persona-v2](validation/2026-10-20-v2-postgres-suite.md)

- [Integrações condicionais com fixtures](validation/2026-10-20-conditional-integration-fixtures.md)

- [Gates locais do candidato](validation/2026-10-20-local-candidate-gates.md)

- [Confirmação perdida no console](validation/2026-10-20-console-unconfirmed-response.md)

- [Retirada de concessão externa pelo console](validation/2026-10-20-external-token-edit.md)

- [Concessões externas no console](validation/2026-10-20-external-token-console.md)

- [Concessões SQL no console](validation/2026-10-20-sql-token-console.md)

- [Comparação mista e histórico paginado](validation/2026-10-20-mixed-knowledge-pagination.md)

- [Conhecimento de operações SQL por OAuth](validation/2026-10-20-operation-knowledge-oauth.md)

- [Histórico e comparação de operações SQL](validation/2026-10-20-operation-knowledge-history.md)

- [Comparação por OAuth na cadeia persistente](validation/2026-10-20-knowledge-comparison-persistent-oauth.md)

- [Comparação delegada de conhecimento](validation/2026-10-20-knowledge-comparison.md)

- [Histórico autorizado por OAuth](validation/2026-10-20-knowledge-history-oauth.md)

### 2026-10-19

- [Histórico compartilhado pela cadeia persistente](validation/2026-10-19-knowledge-history-persistent.md)

- [Histórico autorizado de versões compartilhadas](validation/2026-10-19-authorized-knowledge-history.md)

- [Inativação de exemplos por OAuth](validation/2026-10-19-example-inactivation-oauth.md)

- [Inativação delegada com hub persistente](validation/2026-10-19-example-inactivation-persistent.md)

- [Inativação editorial delegada de exemplos](validation/2026-10-19-delegated-example-inactivation.md)

- [Isolamento OAuth de propostas físicas próprias](validation/2026-10-19-physical-proposals-oauth.md)

- [Lista delegada de propostas físicas próprias — 2026-10-19](validation/2026-10-19-own-physical-proposals.md)

- [Lista de propostas próprias com hub persistente — 2026-10-19](validation/2026-10-19-own-proposals-persistent.md)

- [Lista editorial delegada de propostas próprias — 2026-10-19](validation/2026-10-19-own-proposals-list.md)

- [Releitura editorial de particularidades físicas — 2026-10-19](validation/2026-10-19-physical-editorial-read.md)

- [Releitura de propostas com hub persistente — 2026-10-19](validation/2026-10-19-shared-proposal-persistent.md)

- [Releitura editorial de propostas compartilhadas — 2026-10-19](validation/2026-10-19-shared-proposal-editorial-read.md)

- [Correção editorial delegada de exemplos SQL — 2026-10-19](validation/2026-10-19-delegated-example-replacement.md)

- [Administração editorial externa com hub persistente — 2026-10-19](validation/2026-10-19-external-delegation-persistent.md)

- [Casos externos com administração delegada — 2026-10-19](validation/2026-10-19-delegated-external-cases.md)

- [Saúde e parada do worker empacotado — 2026-10-19](validation/2026-10-19-worker-health.md)
- [Ordem de publicação e imagem testada — 2026-10-19](validation/2026-10-19-tested-image-ci.md)
- [Preparação SQL adaptável e confirmação perdida — 2026-10-19](validation/2026-10-19-sql-preparation-expanded.md)
- [Preparação SQL no console — 2026-10-19](validation/2026-10-19-sql-preparation-console.md)
- [Descoberta das capacidades ligadas — 2026-10-19](validation/2026-10-19-runtime-capabilities.md)
- [Identidade da imagem nas evidências de aceite — 2026-10-19](validation/2026-10-19-release-image-binding.md)
- [Verificação de evidências de liberação — 2026-10-19](validation/2026-10-19-release-evidence.md)
- [Painel de testes de consulta — 2026-10-19](validation/2026-10-19-query-tests-console.md)
- [Editor visual de casos de consulta — 2026-10-19](validation/2026-10-19-query-case-editor.md)
- [Comparação de perfis físicos — 2026-10-19](validation/2026-10-19-profile-comparison.md)
- [Preparação de configuração de produção — 2026-10-19](validation/2026-10-19-production-configuration.md)
- [Treinamento delegado no pacote privado — 2026-10-19](validation/2026-10-19-plugin-delegated-training.md)
- [Impacto de perfis físicos — 2026-10-19](validation/2026-10-19-physical-impact.md)
- [Regressão geral com infraestrutura — 2026-10-19](validation/2026-10-19-legacy-regressions.md)
- [Impacto de padrões publicados — 2026-10-19](validation/2026-10-19-knowledge-impact.md)
- [Gestão de integrações no console — 2026-10-19](validation/2026-10-19-integration-management.md)
- [Cadastro direto de integrações — 2026-10-19](validation/2026-10-19-integration-create.md)
- [Impacto por recurso estrutural — 2026-10-19](validation/2026-10-19-impact-resources.md)
- [Promoção da imagem aceita entre rodadas — 2026-10-19](validation/2026-10-19-image-promotion.md)
- [Referência do hub e repetição integral da cadeia — 2026-10-19](validation/2026-10-19-hub-chain-rerun.md)
- [Regressões gerais do candidato — 2026-10-19](validation/2026-10-19-general-regressions.md)
- [Preparação externa pelo console — 2026-10-19](validation/2026-10-19-external-preparation-console.md)
- [Descoberta MCP e importação OpenAPI — 2026-10-19](validation/2026-10-19-external-discovery-import.md)
- [Reset local de desenvolvimento — 2026-10-19](validation/2026-10-19-development-reset.md)
- [Revisão do reset — 2026-10-19](validation/2026-10-19-development-reset-review.md)
- [Recuperação da delegação no console — 2026-10-19](validation/2026-10-19-delegation-console-recovery.md)
- [Leitura editorial delegada de template — 2026-10-19](validation/2026-10-19-delegated-template-read.md)
- [Casos e relatórios de consultas por consumidor — 2026-10-19](validation/2026-10-19-delegated-query-reports.md)
- [Edição delegada de casos de consulta — 2026-10-19](validation/2026-10-19-delegated-query-case-edit.md)
- [Casos de cruzamento por OAuth — 2026-10-19](validation/2026-10-19-delegated-oauth-federation.md)
- [Casos e relatórios delegados — 2026-10-19](validation/2026-10-19-delegated-cases.md)
- [Regressão integral do console após correção de navegação — 2026-10-19](validation/2026-10-19-console-full-rerun.md)
- [Diagnóstico visual das fontes — 2026-10-19](validation/2026-10-19-connection-diagnosis.md)
- [Treinamento pela imagem candidata e cadeia persistente — 2026-10-19](validation/2026-10-19-candidate-training-chain.md)
- [Produtor CI da imagem candidata v2 — 2026-10-19](validation/2026-10-19-candidate-producer.md)
- [Distribuição candidata local — 2026-10-19](validation/2026-10-19-candidate-distribution.md)
- [Ciclo de vida da fixture Chromium — 2026-10-19](validation/2026-10-19-browser-lifecycle.md)
- [Backup e restauração de fixture v2 — 2026-10-19](validation/2026-10-19-backup-restore.md)

### 2026-10-17

- [Conhecimento visual em operações SQL — 2026-10-17](validation/2026-10-17-operation-knowledge-console.md)
- [Console — editor de skills de operação SQL — 2026-10-17](validation/2026-10-17-console-sql-operation-editor.md)
- [Editor de skills de cruzamento — 2026-10-17](validation/2026-10-17-console-federation-editor.md)
- [Editor de skills externas — 2026-10-17](validation/2026-10-17-console-external-editor.md)
- [Console: ações do consumidor — 2026-10-17](validation/2026-10-17-console-consumer-operations.md)

### 2026-10-16

- [Worker e outbox com duas instâncias — 2026-10-16](validation/2026-10-16-worker-outbox-multi-instance.md)
- [Rotação do cofre persona-v2 — 2026-10-16](validation/2026-10-16-vault-rotation.md)
- [Armazenamento compartilhado e recuperação de anexos — 2026-10-16](validation/2026-10-16-shared-attachments.md)
- [Redis e múltiplas instâncias MCP — 2026-10-16](validation/2026-10-16-redis-multi-instance.md)
- [Cache e singleflight persona-v2 — 2026-10-16](validation/2026-10-16-query-cache.md)
- [Retenção de operações — 2026-10-16](validation/2026-10-16-operation-retention.md)
- [Outbox e notificações externas — 2026-10-16](validation/2026-10-16-notification-outbox.md)
- [Pin revisado do hub e conexões OAuth — 2026-10-16](validation/2026-10-16-hub-pin-oauth-connections.md)
- [Referência aprovada do hub — 2026-10-16](validation/2026-10-16-hub-contract-pin.md)
- [Integrações PostgreSQL e manutenção temporária — 2026-10-16](validation/2026-10-16-ephemeral-worker.md)
- [Anexos binários pela cadeia persistente — 2026-10-16](validation/2026-10-16-binary-chain.md)
- [Anexos binários persona-v2 — 2026-10-16](validation/2026-10-16-binary-attachments.md)
- [Anexos JSON persona-v2 — 2026-10-16](validation/2026-10-16-attachments.md)

### 2026-10-15

- [Setup de rotação do token — 2026-10-15](validation/2026-10-15-token-rotation-setup.md)
- [Emissão limitada por setup — 2026-10-15](validation/2026-10-15-token-issuance-setup.md)
- [Prova SQL Anywhere 16 — 2026-10-15](validation/2026-10-15-sqlanywhere-constraints.md)
- [Runners genéricos de publicação — 2026-10-15](validation/2026-10-15-publication-runners.md)
- [Matriz dos runners: tipos, constraints e triggers — 2026-10-15](validation/2026-10-15-publication-matrix.md)
- [CHECK, cascatas e triggers UPDATE/DELETE — 2026-10-15](validation/2026-10-15-publication-effects.md)
- [Relacionamentos estruturais DML — 2026-10-15](validation/2026-10-15-operation-relationships.md)
- [Setups de credenciais de integrações — 2026-10-15](validation/2026-10-15-integration-credential-setup.md)
- [Referência do hub e console pela cadeia persistente — 2026-10-15](validation/2026-10-15-hub-pin-real-console.md)
- [Preparação HTTPS e conexão manual — 2026-10-15](validation/2026-10-15-https-manual.md)
- [Permissões por campo e finalidade — 2026-10-15](validation/2026-10-15-field-uses.md)
- [Runner externo e casos/relatórios — 2026-10-15](validation/2026-10-15-external-runner.md)
- [Conciliação externa e adapters isolados — 2026-10-15](validation/2026-10-15-external-reconciliation.md)
- [Adapters de consulta externa — 2026-10-15](validation/2026-10-15-external-adapters.md)
- [Referência do hub e ações externas — 2026-10-15](validation/2026-10-15-external-actions.md)
- [Limites redutíveis — 2026-10-15](validation/2026-10-15-execution-limits.md)

### 2026-10-14

- [Estrutura ampla na cadeia persistente — 2026-10-14](validation/2026-10-14-wide-structure.md)
- [Inspeções paginadas e descoberta estrutural do hub](validation/2026-10-14-structure-composition.md)
- [Adoção compartilhada de operações SQL — 2026-10-14](validation/2026-10-14-shared-sql-operation-adoption.md)
- [Templates e caminhos de relacionamento — 2026-10-14](validation/2026-10-14-relationship-paths.md)
- [Recursos qualificados nas operações SQL — 2026-10-14](validation/2026-10-14-qualified-sql-operations.md)
- [Prazo de publicação e worker de revisão — avanço parcial](validation/2026-10-14-publication-review-worker.md)
- [Curadoria de particularidades físicas — avanço parcial](validation/2026-10-14-physical-curation.md)
- [Transporte estrutural de lançamentos e contrato 1.14.0 — 2026-10-14](validation/2026-10-14-operation-structure-transport.md)
- [Biblioteca editorial — constraints inline — 2026-10-14](validation/2026-10-14-library-inline-constraints.md)
- [Importação editorial delegada e múltiplos exemplos — 2026-10-14](validation/2026-10-14-library-delegated-import.md)
- [Busca e grafo do conhecimento publicado — avanço parcial](validation/2026-10-14-knowledge-search-graph.md)
- [Biblioteca editorial e DDL estrutural — avanço parcial](validation/2026-10-14-knowledge-library.md)
- [Biblioteca editorial — revalidação e limites](validation/2026-10-14-knowledge-library-validation.md)
- [Feedback e calendário do conhecimento — avanço parcial](validation/2026-10-14-knowledge-feedback-review.md)
- [Motivo durável de operações SQL — 2026-10-14](validation/2026-10-14-durable-operation-reasons.md)
- [Dataset por formulário e importação UTF-8 — 2026-10-14](validation/2026-10-14-dataset-editor.md)
- [Fundação estrutural dos lançamentos no agente — 2026-10-14](validation/2026-10-14-agent-operation-structure.md)

### 2026-10-13

- [Administração por token e tetos delegados no hub](validation/2026-10-13-token-administration.md)
- [Inspeção estrutural e adoção inicial em consultas](validation/2026-10-13-structure-inspection.md)
- [Ciclo de fontes e bloqueio coordenado de release](validation/2026-10-13-source-lifecycle.md)
- [Curadoria e ferramentas MCP — avanço parcial](validation/2026-10-13-shared-curation-mcp.md)
- [Constraints e perfis físicos — avanço parcial](validation/2026-10-13-constraints-physical-profiles.md)
- [Console de inspeção e perfis físicos — avanço parcial](validation/2026-10-13-console-physical-knowledge.md)

### 2026-10-12

- [Fundação do conhecimento compartilhado — 2026-10-12](validation/2026-10-12-shared-knowledge.md)
- [Setups de fontes e delegação MCP/hub — 2026-10-12](validation/2026-10-12-setup-delegation.md)
- [Pacote privado e ciclo de vida — 2026-10-12](validation/2026-10-12-plugin-lifecycle.md)
- [Fluxo persistente MCP → hub → agente nos quatro motores](validation/2026-10-12-persistent-onboarding-chain.md)
- [OAuth v2 e candidato do plugin — 2026-10-12](validation/2026-10-12-oauth-plugin-v2.md)
- [Manutenção de persona e fontes — 2026-10-12](validation/2026-10-12-maintenance.md)
- [Console Se7e e cruzamentos publicados — 2026-10-12](validation/2026-10-12-console-se7e.md)
- [Melhorias de roteiro, conexão, publicação e histórico — 2026-10-12](validation/2026-10-12-console-improvements.md)
- [Cadeia real isolada nos quatro motores](validation/2026-10-12-chain-four-engines.md)
- [Cofre persistente e reinício do agente pela cadeia real](validation/2026-10-12-agent-vault-restart-chain.md)

### 2026-10-11

- [SQL Anywhere: UUID provisionado e validações](validation/2026-10-11-sql-anywhere-uuid.md)
- [Onboarding e consultas no console](validation/2026-10-11-onboarding.md)
- [Identidade nativa na conexão executora](validation/2026-10-11-identidade-nativa.md)
- [SELECT Firebird e saídas SQL Anywhere](validation/2026-10-11-firebird-sql-anywhere.md)
- [Validação documental automática — 2026-10-11](validation/2026-10-11-docs-ci.md)

### 2026-10-10

- [Drivers ODBC reais e runtime](validation/2026-10-10-odbc.md)

## Registros históricos incorporados

As notas abaixo permanecem no local original para conservar referências e contexto.
Não representam pendências atuais; critérios vigentes estão na matriz de aceite.

## Escopo e permissões mínimas — 2026-10-14

Firebird removido do suporte por decisão do produto. O candidato passa a exigir
PostgreSQL, SQL Server e SQL Anywhere; nenhum gate foi marcado completo.
O runner `plug_agente/tool/homologation/source_identity_permissions_test.dart`
passou 3/3 testes em fixture privada `se7e_persona_52383892c7b9_test`: identidade
com usuário restrito, leitura negada antes do grant, SELECT permitido após grant,
INSERT/UPDATE/DELETE/ALTER/DROP negados e SELECT negado após revoke. A identidade
permaneceu igual. PostgreSQL recebeu EXECUTE em pg_control_system; SQL Anywhere,
SELECT no marcador provisionado. SQL Server não recebeu role administrativa.
Isso não prova substituição de base, revogação em trânsito, restauração DBA,
publicação genérica ou aceite operacional. Produção permanece bloqueada.

A matriz ODBC de operações do mesmo candidato passou 57/57 casos nos três
motores, com SQL compilado pelo MCP, executor e journal reais: identidade e
estrutura na conexão, parâmetros/outputs, commit/rollback, duplicatas, revogação
e resultado incerto sem replay. É evidência do harness de operações, não do
runner genérico de publicação nem de aceite integral da cadeia.

## Publicação SQL genérica e células nulas — 2026-10-14

Coordenada com a frente de adoção compartilhada, sem execução Flutter concorrente.
Bases Git: agente `fdb44d86b2a36df85c0133cf72167217fc1bd16e`,
MCP `136b5bfc8f7104b753bbd3703c9ffda196fdd51f`,
hub `bfb40becd42c5452b19b0df13698d212a0238ddc`. Checkouts com alterações locais;
os hashes abaixo identificam os arquivos finais desta frente, não um release.

- Cadeia persistente completa: **35/35** em **182,40 s**, fixture
  `se7e_persona_7edc07edd7ac_test`; inclui os três cenários genéricos novos.
- Após identificar o runner no relatório e recusar `input.operationId` fixo:
  rodada dirigida final **3/3**, com **32 excluídos pelo filtro**, em **29,44 s**,
  fixture `se7e_persona_53bcdd6835f3_test`. Não somar essas rodadas.
- Verificação SQL de controle: seis invalidações preventivas e seis aprovações
  persistidas com `runner_id=persona-generic-sql-fixtures-v1`.
- Regressão MCP completa antes desses dois ajustes finais: **1.304 aprovados,
  91 opcionais não executados**. Regressão dirigida final de publicação genérica,
  isolamento e compatibilidade de relatórios de federação: **46/46**.
- Agente: **33/33** testes de saneamento/transporte/consulta verificada; análise
  estática dos arquivos Dart alterados sem problemas. TypeScript, lint e build
  MCP aprovados. Não foi iniciado o app desktop operacional; não havia app
  conectado para hot reload. O companion foi iniciado novo em cada rodada.

O comando equivalente na estrutura atual é
`scripts/with-project-node.ps1 node node_modules/vitest/vitest.mjs run --config tests/config/vitest.persona-chain.config.ts`,
com PERSONA_CHAIN_MANIFEST e FLUTTER_BIN explicitamente vinculados à fixture. Na rodada final dirigida foi
acrescentado `-t SQL.gen`. O wrapper operacional equivalente e os pré-requisitos
estão em [cadeia isolada](homologation-chain.md).

As tentativas anteriores recusaram fonte obtida da representação administrativa
em vez do vínculo persistido e depois detectaram perda de células SQL `null` no
saneamento do wire. O teste de nulidade falhou antes da correção; o envelope
nativo com row_count e os múltiplos resultados agora preservam essas células.
No diagnóstico nativo, as operações concluíam com duas linhas afetadas, mas o
campo marker nulo desaparecia na resposta. O rollback manteve ambas as tabelas.
Nenhum desses resultados reprovados foi tratado como aprovação.

Escopo comprovado: consultas parametrizadas com dados e vazias, Unicode,
inteiros, null, gravação em duas tabelas, rollback por versão divergente,
publicação pelo catálogo real, revalidação de pacote/fonte/casos e relatório.
Limites: dados sintéticos, usuário de fixture com DDL local, tabela privada
publication_*, sem certificação integral de tipos/collations/triggers,
SQL adaptável/conciliável genérico, adoção compartilhada pelo novo executor ou
composição operacional final. O enforcement desconhecido do SQL Anywhere
continua impedindo adoção de constraints. Nenhum gate foi concluído; ready=false
e completedGates vazio nos três projetos. Não autoriza instalador/appcast.

Hashes SHA-256 finais:

| Arquivo                                                               | SHA-256                                                            |
| --------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `plug_mcp/src/application/persona-v2/publication-cases.ts`            | `b1b1ad1e1950976abf7637c0d24cf4b06b1a90c4f95a116a7a5325e5e350e2af` |
| `plug_mcp/src/infrastructure/plug-server/bridge-publication-cases.ts` | `7f73244dbe9651057c593d0f2a59f32979da3597f29ce4b8d75eccc17edb4049` |
| `plug_mcp/tests/homologation/persona-chain.test.ts`                   | `62066e5c5338edd49ad5eea5bbe0f1441b83451b75b5254a1862fce18a773b92` |
| `plug_mcp/tests/helpers/persona-publication-cases.ts`                 | `f64bbdfb5fd83e089d2f4802066d521b143033620dd1d07488789a2e67350629` |
| `plug_agente/tool/homologation/persona_publication_fixture.dart`      | `cc31d45321aa7262e7a3dd04e2e75c3388b97e02cb93e9473e4eaab3eccde3bb` |
| `plug_agente/lib/core/utils/rpc_wire_map.dart`                        | `52e88fb849916ca31152e8f9a5782b0951834436e23dd6096c61ddcb211e6ced` |
