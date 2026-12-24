# Identidade física e dialeto por hub/agente

Toda comunicação com bases de negócio segue **MCP → plug_server → plug_agente →
banco**. O MCP abre apenas seu banco de controle. Não recebe DSN, host, porta ou
credenciais do GDBR. A conexão ODBC e os SELECTs de metadados pertencem ao agente.

O contrato aditivo de desenvolvimento do hub 1.6.0 inclui `sql.describeSource` v1
em `POST /api/v1/agents/commands`. Ainda não foi publicado; não pressupor esse RPC
na instalação pública. A extensão `sourceDiscovery: 1` deve ser negociada na
sessão autenticada do agente, revalidada antes do envio. Agentes antigos são
recusados para cadastro/execução v2, sem fallback para o dialeto informado pela IA.

Entrada: `contractVersion: 1`, `database` obrigatório e `client_token` técnico da
fonte. JWT Client e ClientAgentAccess continuam obrigatórios no hub. O agente
confere token vigente, vínculo ao agentId e banco obrigatório da policy; revalida
token e configuração após a descoberta. Não há SQL fornecido pelo consumidor,
consulta de dados de negócio, DML, DDL ou concessão implícita de leitura.

A prévia de cadastro de gestão compara o Client observado ao esperado antes de
gravar. Tipos e exemplos estão em
[interfaces P00](../features/gestao-plug-server/interfaces.md). Identidade física
igual não autoriza trocar a conta. M04 implementa a verificação.

Saída estrita: `contractVersion`, `database`, `dialect`, `identityHash`,
`identityKind`, `engineVersion`, `verifiedAt`. O motor vem dos metadados DBMS da
conexão, não do nome do driver configurado. Dialeto desconhecido é recusado.

| Motor        | Metadados fixos na conexão real                                       | Estado                                         |
| ------------ | --------------------------------------------------------------------- | ---------------------------------------------- |
| PostgreSQL   | current_database, system_identifier de pg_control_system, OID da base | native; requer acesso aos metadados            |
| SQL Server   | DB_NAME, MachineName/ServerName, database_guid/recovery_fork_guid     | native; metadados incompletos são recusados    |
| Firebird 4+  | MON$DATABASE_NAME, MON$GUID, MON$FILE_ID                              | native; motores sem esses campos são recusados |
| SQL Anywhere | DB_NAME, UUID/version de DBA.se7e_source_identity                     | provisioned; exige provisionamento DBA manual  |

O hash SHA-256 combina versão, motor, endpoint da configuração e identificadores
nativos ou UUID provisionado. Metadados brutos de caminhos/servidor não saem do agente. O nome é
conferido exatamente; somente caminhos Windows absolutos do Firebird permitem
normalizar caixa/separador. Credenciais não entram no hash. Nome e caminho não
constituem uma identidade durável no SQL Anywhere; não usar propriedade reservada
como garantia. A exceção DV2-007 admite UUID provisionado pelo DBA, com os
limites abaixo; não estabelece uma identidade nativa desse motor.

No cadastro, o MCP compara banco/dialeto e exige `identityKind: native`, exceto
`provisioned` exclusivamente no SQL Anywhere. `locator` é sempre recusado. Persiste
hash e horário de confirmação. A chave física interna combina origem do hub com
hash admitido, permitindo vínculos entre personas sem compartilhar credenciais
ou resultados, nem conceder acesso automático a treinamento. Reuso estrutural exige
[catálogo autorizado e compatibilidade](shared-knowledge.md), conforme DV2-008.
Aliases de endpoint diferentes podem gerar chaves distintas;
não se promete reconhecimento universal de todas as rotas até a mesma base.

Consultas verificam novamente a prova antes do dispatch e da entrega; operações
verificam antes da preparação/execução. Prova válida incompatível desativa os
vínculos conhecidos dessa identidade física, incrementa autorização/revisão de
cache e suspende publicações locais e dependências transitivas. A mutação local
é transacional, com personas bloqueadas em ordem estável. Não reassociar
automaticamente a base nova ao treino antigo. Falha de transporte não prova
substituição, mas impede execução/entrega. Consulta do journal não abre banco de
negócio nem depende de uma nova descoberta; suas permissões continuam obrigatórias.

`verificar_fonte` mantém `sqlExecuted: false` para SQL de negócio e informa
`metadataSqlExecuted: true`. Sucesso não publica skills nem concede acesso a dados.
A migração `0005` suspende fontes anteriores sem prova nativa e suas dependências,
sem apagar treinamento, reescrever snapshots ou importar cadastros legados.

O responsável pode revisar suspensão manual, recuperação da mesma identidade ou
substituição por outro vínculo no [console](onboarding.md#suspensão-recuperação-e-substituição-de-fontes).
Recuperação repete a prova pelo hub/agente, sem atualizar a identidade admitida;
não remove suspensões de publicações. Substituição conserva o vínculo anterior e
exige novas publicações/concessões. Journal e operações incertas permanecem
preservados; nenhum desses fluxos autoriza reexecução.

## Prova na própria conexão executora

O MCP v2 envia `expectedSource: {version: 1, dialect, identityHash}` obtido no
cadastro. Exige `sourceIdentity: 1` na consulta de capacidades e o hub verifica
novamente a sessão viva antes do dispatch, também em batches. O agente recusa
essa execução se a extensão não estiver negociada. Campo ausente permanece
compatível com contratos antigos do hub/agente, mas nunca é fallback do MCP v2.

`sql.execute` verificado usa uma conexão dedicada no agente, sem pool, reconexão,
retry ou cache de resultados. Confere a prova admitida nessa conexão antes do SELECT
e novamente antes de entregar o resultado. Policy vigente com banco obrigatório
continua exigida mesmo com a flag legada de autorização desligada; decisões de
cache não substituem essa checagem. O caminho é materializado, limitado a 16 MiB;
stream nativo, idempotency_key e múltiplos resultados são recusados. Paginação usa
o motor comprovado; Firebird recebe apenas a paginação SQL já treinada no MCP.

`sql.operation.execute` confere o hash/dialeto admitidos na conexão dedicada antes
de abrir a transação e executar qualquer etapa de negócio. A prova substitui o
SELECT anterior de nome, mantendo um comando interno no teto de 32. A conexão
não se reconecta. SQL treinado não pode trocar de banco/conexão. O hash de conteúdo
calculado pelo agente inclui expectedSource; o namespace do journal inclui a prova
esperada, token e vínculo. O identificador físico novo combina origem do hub e
hash admitido. `get/cancel` preservam essa referência sem consultar o banco de negócio.

Identidade divergente antes da transação termina sem lançamento; uma chamada
duplicada devolve o estado durável e não reexecuta, mesmo após correção do destino.
Isso não elimina incerteza de commit nem autoriza retry. Não altera a garantia
limitada de identidade em clones/restaurações descrita abaixo.

## SQL Anywhere: UUID provisionado pelo DBA

Exceção [DV2-007](decisions.md#dv2-007--uuid-provisionado-no-sql-anywhere), aprovada
em 2026-10-11. O agente consulta `DBA.se7e_source_identity`: exatamente uma linha,
versão `1` e UUID v4 canônico. Hash inclui namespace `source-discovery-provisioned-v1`,
motor, endpoint, nome da base, UUID e versão. Não inclui senha, caminho do arquivo
nem propriedades reservadas. Apenas hash/tipo/horário saem do agente.

O script revisável `plug_agente/tool/sql_anywhere_source_identity.sql` é executado
**somente pelo DBA**, em manutenção e após confirmar o destino e o backup. Ele
cria singleton com UUID e trigger que recusa INSERT/UPDATE/DELETE posteriores;
tabela já existente deve causar parada, nunca sobrescrita de identidade. O DBA
confere a versão e concede somente SELECT sobre essa tabela ao principal técnico
do agente. Não conceder DBA, alteração de schema/trigger ou escrita no marcador.
Permissões de negócio são separadas e continuam limitadas pela policy/skill/token.

Descoberta, cadastro, consulta e DML nunca criam/reparam o marcador. Ausência,
permissão insuficiente, versão desconhecida ou metadados incompletos bloqueiam uso.
O marcador é reservado: não pode ser treinado como tabela consultável ou gravável,
e o guard do agente recusa referências em operações. A prova é conferida antes e
depois de SELECT e antes da transação DML na própria conexão, sem reconnect.

Procedimento operacional obrigatório:

1. Reinício da mesma base conserva UUID. Não reenrolar por falha de transporte.
2. Cópia destinada a **outra fonte** conserva o UUID no backup: mantê-la isolada do
   agente e provisionar novo UUID em manutenção DBA antes de cadastrar. Nunca
   associar automaticamente treino ou permissões da original. Encerrar conexões
   durante a manutenção e repetir descoberta/cadastro explícitos.
3. Restauração da **mesma fonte** conserva UUID. Suspender o acesso durante o restore,
   revisar schema/treinamento e operações pendentes após voltar. Um journal externo
   pode registrar lançamentos que o backup não contém; conciliar negócio antes de
   liberar. Não apagar journal, reenviar operações incertas ou inferir rollback.
4. UUID ausente/alterado ou identidade incompatível exige intervenção e revisão
   explícitas. A aplicação não recupera o valor antigo nem repara a tabela.

Uma cópia que mantenha UUID, nome e endpoint observáveis é indistinguível pelo
contrato. Esse limite exige o procedimento DBA, não uma promessa de detectar todo
restore/clone. Aliases de endpoint também podem gerar hashes físicos diferentes.

Homologação isolada: `scripts/run-sql-anywhere-identity-homologation.ps1` exige raiz
temporária nova `se7e_persona_<12 hex>_test`; não usa `.env`, DSN existente ou fonte
cadastrada. Cria/provisiona apenas essa fixture e testa permissões, reinício e
substituição homônima. Executar o runner não autoriza provisionar bases do usuário.

## Limitações que ainda bloqueiam aceite

Identificadores nativos também têm limites em clones/restaurações que preservam
metadados, e no reuso eventual de OIDs. Não se promete detectar substituição
byte a byte que preserve toda a identidade observável. Políticas operacionais de
restauração/reenrolamento precisam integrar a solução final. Ainda falta homologar
o RPC novo numa instalação completa de hub/agente, incluindo permissões mínimas,
troca real por base homônima, timeout e configuração alterada durante dispatch.
Essas pendências continuam abertas para o aceite integral de clientes.
O [deploy de teste](first-test-deploy.md) preserva as exigências de identidade.
