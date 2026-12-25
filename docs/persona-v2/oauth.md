# OAuth persona-v2 e conexão privada ChatGPT

## Edição de perfil e continuidade da conexão

A migration `0055_oauth_profile_context.sql` conserva a revisão CAS da persona
e registra `oauth_version_floor`, a revisão mínima aceita para atualizar contexto
OAuth. Alterações exclusivamente de nome, especialidade e orientações não exigem
reconexão: a próxima resolução do access ou rotação do refresh usa o perfil atual,
preservando concessão, limites e prazos. Salvar conteúdo idêntico é um no-op após
conferir autoridade e CAS. Não altera permissões nem renova o prazo da concessão.

Suspensão/recuperação e outras mudanças de autoridade avançam a barreira; token
alterado/revogado, grant revogado, expiração e replay continuam recusados. A
atualização ocorre somente na entrada OAuth: contexto já em execução mantém a
conferência exata da revisão antes de entregar dados ou efeitos. Sem a barreira
persistida, o comportamento é conservador. A migration inicia a barreira na
revisão atual e não recupera conexões anteriormente invalidadas.

Regressões em PostgreSQL isolado verificam edição, access, refresh, concessões
inalteradas, suspensão/recuperação e replay. Não equivalem a teste real no ChatGPT.

### Evidência real de refresh após edição — 2026-11-13

No destino `test-server`, com servidor e worker no commit `f7ffc72` e migration
0055 aplicada, a mesma conversa ChatGPT da Helena preservou a conexão após editar
somente as orientações. Horários abaixo em America/Cuiaba (UTC−04:00):

| Evidência                                    | Horário / resultado                                      |
| -------------------------------------------- | -------------------------------------------------------- |
| Edição das orientações                       | 16:47:16.383; revisão da persona 8 → 9, barreira OAuth 7 |
| Expiração natural do access anterior         | 16:56:51.953                                             |
| Nova chamada no mesmo chat                   | Enviada após 16:57:05, sem reconexão manual              |
| Consumo do refresh confirmado no controle v2 | 16:57:36.264                                             |
| Validade do novo access                      | Até 17:12:36.257                                         |
| Resposta no ChatGPT                          | Fonte e duas publicações financeiras retornadas; sem SQL |

A observação somente de metadados confirmou ausência de novo `oauth.connected`,
token na revisão 27 e concessão não revogada com prazo original preservado.
Hashes do token/permissões e das 29 publicações permaneceram iguais antes e
depois. Não foram copiados tokens, conteúdo cifrado, parâmetros ou resultados.
Os logs desde 16:47 até a conferência posterior à chamada não apresentaram erros,
avisos estruturados ou supportIds; as duas linhas não JSON eram avisos conhecidos
do SDK sobre notificações em `responseMode: json`. Os quatro ciclos do worker
concluíram sem erros.

Esta evidência comprova a continuidade e o refresh real desse cenário, sem reduzir
TTL nem modificar credenciais. Não certifica todos os fluxos OAuth, outros clientes
ou o aceite integral para clientes; os demais gates permanecem independentes.

A revisão de consentimento OAuth organiza concessões em grupos recolhíveis, com seleção explícita de todos/nenhum por grupo e contagens locais. Nenhum item começa selecionado; seleção em lote não inclui fontes/dependências de outros grupos nem amplia o token. Limites opcionais preservam valores ao recolher. Aprimoramento usa script estático autorizado por hash CSP, sem rede ou persistência; sem JavaScript a seleção individual continua disponível. Cancelar não exige validar limites opcionais.

Implementado na composição v2, separado do OAuth legado e habilitado explicitamente.
O [servidor de teste](first-test-deploy.md) tem imagem própria. Verificar
descoberta, consentimento e continuidade separadamente. A instalação de um
pacote específico e a qualidade das respostas exigem evidências próprias.
O [aceite para clientes](acceptance.md#oauth-and-console) continua pendente.

## Configuração e endpoints

[Anexos JSON/binários](attachments.md) fixam a concessão e o prazo do consumidor original.
Refresh da mesma concessão não estende o handle; outra conexão ou Bearer manual
não o utiliza. Downloads pela rota OAuth resolvem novamente o access token e
revalidam token originador, consentimento e publicações antes de entregar bytes.

`PERSONA_V2_OAUTH_ENABLED=false` por padrão. Ao habilitar, exigir PostgreSQL v2
dedicado, `PUBLIC_BASE_URL` HTTPS canônica sem path/query e
`PERSONA_V2_OAUTH_CLIENTS` com JSON de client IDs CIMD e redirects exatos.
A lista vazia `{}` permite descoberta pública para obter client ID e callback
reais, mas recusa toda autorização, troca de código, refresh e access.
Não herda clientes legados nem registra clientes automaticamente. Cadastre o par
exato após conferir o CIMD; descoberta 200/challenge 401 não comprovam conexão.
A allowlist legada `CHATGPT_OAUTH_CLIENTS` não habilita a v2.
Recusas na entrada MCP conservam `source: mcp`, `stage: authentication`,
`details.authenticationMode` (`bearer`/`oauth`) e `details.authorizationReason`,
correlacionados pelo mesmo supportId no corpo, header e log. O evento
`persona-v2 authentication failed` registra também `challengeType`: `none`,
`bearer`, `oauth_discovery` ou `oauth_invalid_token`. Ausência/formato de credencial
usa `credential_missing`/`credential_malformed`; motivo não classificado usa
`authorization_unknown`. Os motivos de expiração/revogação são preservados;
`oauth_client_unavailable` identifica a recusa de configuração do cliente.
Nenhum campo contém credencial, hash, URL de cliente ou mensagem nativa.
Falha temporária (`authentication_unavailable`) retorna 503 sem challenge e sem
pedir reconexão. Access expirado retorna 401 orientando refresh disponível;
refresh não recupera concessões revogadas nem amplia permissões. Registros antigos
sem esses campos não comprovam motivo ou pedido de reconexão pelo cliente.
Registrar somente URLs reais do ambiente autorizado; não incluir segredos.

| Interface                                           | Contrato                                                                 |
| --------------------------------------------------- | ------------------------------------------------------------------------ |
| `/mcp`                                              | Bearer manual de um token da persona; não aceita access OAuth            |
| `/mcp/chatgpt`                                      | Access OAuth obrigatório desde `initialize`; não aceita token manual     |
| `/.well-known/oauth-protected-resource/mcp/chatgpt` | Resource exato e authorization server configurado                        |
| `/.well-known/oauth-authorization-server`           | Endpoints v2, PKCE S256, CIMD e scope `se7e:persona`                     |
| `/oauth/persona-v2/authorize`                       | GET inicia transação de consentimento                                    |
| `/oauth/persona-v2/authenticate`                    | POST de navegador confere token manual sem persistir seu valor           |
| `/oauth/persona-v2/consent`                         | POST seleciona concessões ou cancela; retorna ao redirect validado       |
| `/oauth/persona-v2/token`                           | Troca código ou refresh; somente cliente público sem secret              |
| `/oauth/persona-v2/revoke`                          | Revoga a família do access/refresh apresentado; resposta idempotente     |
| `/api/admin/oauth`                                  | Disponibilidade e endereço no console; sessão Client e CSRF obrigatórios |

`/mcp/gestao` e `/mcp/gestao/chatgpt` com escopo `se7e:gestao` estão nomeados em
[interfaces P00](../features/gestao-plug-server/interfaces.md). M06 está ligado apenas na composição isolada. A opção de gestão web não habilita esse emissor.
Não sobrepor o recurso ou o issuer da persona. Token de gestão não acessa skills,
fontes ou SQL.

O issuer é `PUBLIC_BASE_URL`; resource/audience é exatamente seu
`/mcp/chatgpt`. Validar cliente e redirect via allowlist e documento CIMD HTTPS,
sem redirects de metadata, com classificação DNS, IP fixado, limite de resposta
e timeout. Cada runtime instancia seu próprio cache técnico de metadata.
Nenhuma chamada de rede ocorre dentro da transação PostgreSQL.

## Consentimento, prazos e autorização

Recusa de tool por permissão insuficiente não exige reconexão. Para
AUTHORIZATION_DENIED/STALE_AUTHORIZATION, o transporte reconfere o access atual:
somente autenticação inválida ou contexto OAuth obsoleto produz o challenge.
Indisponibilidade nessa conferência não é prova de token inválido. A operação
permanece recusada, com código e supportId originais, sem retry. Prazos, refresh,
revogação e validações de autoridade permanecem inalterados.

Downloads de anexos retornam 403 sem challenge quando a autenticação passou mas a leitura foi recusada. Access inválido retorna 401 e permite refresh pelo cliente.

Recusas de autenticação e tools retornam supportId e categoria segura
authorizationReason quando conhecida: token_expired, token_revoked,
authorization_changed, access_expired, grant_expired, grant_revoked,
identity_invalid, permission_denied ou authentication_unavailable. Logs usam
somente essa enumeração, nunca credenciais ou mensagens livres. permission_denied
significa operação recusada com autenticação vigente, não identifica a permissão
exata. Falha de infraestrutura não confirma expiração. Nenhum erro autoriza retry.

O console mostra health com lastRefreshedAt (último consumo de refresh),
accessExpiresAt (maior prazo de access registrado), tokenExpiresAt e reason local.
Datas ausentes permanecem null; refresh não altera fingerprint de revogação.
Access expirado isoladamente não bloqueia consentimento com refresh vigente.
Esses metadados não revelam tokens, não renovam conexões e não comprovam atividade
do cliente ou autoridade remota. O prazo do consentimento continua expiresAt.

O navegador recebe cookie `__Host-persona_oauth_v2`, Secure/HttpOnly/SameSite=Lax.
Host/Origin, nonce e CSRF são conferidos; CSP permite somente o próprio formulário
e o destino de retorno previamente validado. HTML é escapado e não reflete token.
Páginas e respostas usam `no-store`; o retorno não envia Referer.

O usuário informa o token somente no formulário protegido. Na revisão, seleciona
explicitamente fontes, skills e operações externas dentre as concessões existentes.
Cada seleção de skill conserva capacidades, comandos, aprovação e limites do token.
Sem seleção, a conexão entrega somente contexto da persona e guias comuns.
Selecionar uma skill sem suas fontes/dependências não habilita execução.

Administração por OAuth inclui setups de fontes com `gerenciar_fontes` e rotação
do token originador com `gerenciar_tokens`, seleção no consentimento e delegação
vigente do responsável no hub. Treinamento/publicação e manutenção delegada de
tokens seguem o alcance do [onboarding](onboarding.md#administração-delegada-por-consumidor).
Emissão limitada usa o setup descrito abaixo; credenciais de integrações usam o setup específico abaixo. Aprovação humana continua exclusiva
da sessão Client do responsável; consentimento não a substitui.
As [integrações externas](external-integrations.md#interfaces-de-consumo) dispõem
de transporte REST e MCP. O consentimento restringe o acesso a contratos
publicados e concedidos e preserva as exigências de aprovação de cada efeito.

| Registro                 | Prazo máximo                                    |
| ------------------------ | ----------------------------------------------- |
| Transação de autorização | 15 minutos                                      |
| Código                   | 60 segundos, uso único                          |
| Access token             | 15 minutos                                      |
| Concessão e refresh      | 30 dias, limitados pela expiração do originador |

PKCE exige S256 e verifier de 43–128 caracteres permitidos. Código, cliente,
redirect, resource e scope são vinculados. Refresh rotaciona a cada uso; replay
confirmado de código/refresh revoga apenas sua família, inclusive sucessor.
Bindings incorretos não consomem registro nem revogam uma conexão válida.
O access anterior pode permanecer válido até seu prazo, enquanto a família estiver
vigente. Não há sobreposição de refresh válido após rotação.

Toda autorização aplica a interseção entre token, consentimento, publicação,
dependências e portões remotos vigentes. Identidade OAuth passa pelos mesmos
serviços de tools/resources/consulta/operação da v2. Deadline do access é conferido
também nas transações e na entrega; diagnóstico não reserva autorização.
Edição, ampliação, redução, rotação ou revogação do token invalidam conservadoramente
as concessões anteriores. Suspensão da persona as revoga. Edição da persona torna
o contexto capturado obsoleto e exige nova conexão; recuperação não ressuscita grants.

## Persistência e concorrência

Usar exclusivamente `oauth_concessao_v2` e `oauth_registro_v2`. Identificadores
opacos têm 256 bits; persistir hashes e payloads cifrados com keyring MCP.
O envelope cifrado é validado contra hash, tipo, persona, concessão e prazos
relacionais. Não persistir token manual, access/refresh em claro, senha ou JWT.

Migration aditiva `0009_oauth_integrity.sql` acrescenta índices e proteções contra
alteração/restauração de grants e reuso de registros consumidos. Não altera
migrations aplicadas, importa grants legados ou executa DDL no startup.
Locks seguem persona → token → concessão → registro. Emissões, rotações,
consentimento, revogação e auditoria fazem commit/rollback juntos; replay revoga
em commit antes de retornar `invalid_grant`. Prazo/autoridade são revalidados
antes do commit de emissão. Auditoria registra somente metadados.

Registros consumidos de refresh devem permanecer disponíveis até expirar a
concessão para detectar replay. Limpeza/rotação operacional automatizadas são
pendências do worker v2; não apagar registro e permitir reexecução pela expiração.

## Cliente e pacote

### Delegação administrativa e setups temporários

O responsável cria, renova ou revoga a delegação em **Tokens e conexões**, com
sessão Client, CSRF e versão/CAS. O hub vincula a credencial opaca a `client.id`,
origem HTTPS canônica do MCP, persona e época das credenciais Client. Expira em
30 dias; bloqueio do Client, mudança de credenciais ou revogação impedem verificação.
Não é JWT, não acessa agentes e não aprova operações. O hub guarda SHA-256; o MCP
guarda somente a credencial cifrada, nunca senha ou JWT. Renovação revoga a anterior
antes da emissão. Falha de gravação local tenta compensação no hub; se falhar,
informa revogação manual ou expiração, sem autoridade local.
Antes de revogar no hub, a renovação reconfere na mesma leitura transacional a
versão esperada, a persona ativa, o responsável e o prazo da sessão. A leitura
anterior de status não reserva autoridade: uma renovação concorrente mais nova
gera conflito sem revogar sua credencial. Rede permanece fora dos locks; o CAS
final e a compensação da credencial recém-emitida continuam obrigatórios.

O contrato aditivo 1.8.0 inclui `administrative` na emissão e na prova. A seleção
fica persistida nos dois lados e deve coincidir; o consumidor não escolhe scopes
ao verificar a credencial. A omissão na emissão mantém somente `gerenciar_fontes`
por compatibilidade conservadora. Delegações existentes não ganham capacidades
novas. O consentimento oferece somente permissões implementadas presentes no
token e na delegação; nenhuma é selecionada automaticamente. Cada chamada
administrativa exige também o consentimento vigente. [Administração por consumidor](onboarding.md#administração-delegada-por-consumidor).

| Interface                                                                | Autorização e finalidade                                                |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| Hub `POST /api/v1/client-auth/persona-delegations`                       | JWT Client vigente; emite credencial uma vez                            |
| Hub `POST /api/v1/client-auth/persona-delegations/verify`                | Bearer opaco próprio; prova Client ativo e vínculo, sem emitir JWT      |
| Hub `DELETE /api/v1/client-auth/persona-delegations/:id`                 | JWT do mesmo Client; revogação idempotente                              |
| MCP `GET /api/admin/personas/:personaId/delegation`                      | Estado local e versão; não confirma disponibilidade remota              |
| MCP `POST /api/admin/personas/:personaId/delegation/create` ou `/revoke` | Responsável, CSRF e `expectedVersion`                                   |
| MCP `iniciar_cadastro_fonte`                                             | Objeto vazio; `gerenciar_fontes` e delegação vigente                    |
| MCP `iniciar_rotacao_credenciais_fonte`                                  | `fonteId`, `expectedVersion`; mesma autorização e fonte da persona      |
| `GET /app/setup/:code`                                                   | Formulário; nunca consome código nem devolve CSRF                       |
| `POST /app/setup/:code`                                                  | Origin exato, CSRF, reautenticação do responsável e concessões vigentes |

As tools são omitidas sem permissão/delegação; chamadas diretas continuam recusadas.
Recebem somente identificadores, nunca credenciais. Link tem código de 256 bits e
CSRF separado no fragmento, ambos por hash. Contexto, consumidor/concessão, finalidade,
versão da delegação e fonte/versão na rotação ficam em envelope cifrado. Compartilhe
o link integral somente com o responsável. O script retira o fragmento do histórico;
segredos ficam em memória e são descartados após tentativa, saída ou prazo, sem
armazenamento local. GET não consome.
Formulário usa Referrer-Policy same-origin para preservar o Origin nativo do POST;
retorno/erro usam no-referrer. Nenhuma referência é enviada a destinos externos.

Setup dura até 15 minutos, limitado também pelo access OAuth originador. O formulário
autentica novamente o responsável; a fonte pode usar outra conta Client. Motor e
identidade são confirmados pelo hub/agente. Credencial, consumo único e auditoria
fazem commit/rollback juntos; conclusões simultâneas não criam duas fontes. Rotação
exige a mesma identidade física e suspende dependências conforme contrato existente.
Cadastro não amplia concessões do consumidor; conceder acesso é outra ação.

O hub é verificado fora da transação MCP, novamente depois da verificação da fonte
e antes da gravação. Dentro dela, locks/CAS e revalidação protegem permissões, prazos
e versão local da delegação. Indisponibilidade bloqueia. Não há transação distribuída
hub/MCP: revogação remota posterior à última prova não possui garantia atômica conjunta.
A entrega da prova de delegação reconfere token, concessão OAuth, prazos e versões
locais após a resposta do hub, com locks da persona e do token. Revogação ou troca
de responsável durante a chamada impede a entrega; não dispara nova emissão,
retry ou reconexão automática.
Reautenticação humana permanece; administração autônoma ampla e homologação integral
continuam pendentes.

Migration MCP `0010_delegation_and_setup.sql` e migration aditiva do hub
`20261012120000_client_persona_delegations` preservam dados. Setups consumidos não
voltam a disponíveis. Auditoria transacional só registra metadados, sem códigos,
hashes ou segredos. Rotação de cofre, limpeza e worker continuam pendentes.

`get_profile` retorna ID opaco estável da persona e nome, sem identidade do
responsável. `obter_contexto_persona` continua sendo a orientação das skills.
`revogar_conexao_chatgpt` exige solicitação humana expressa e
`confirmadoPeloUsuario: true`; revoga somente a conexão atual e entrega comprovante
terminal. Não repetir a mutação após esse comprovante. Outras conexões e o token
originador permanecem intactos. Recusa OAuth usa challenge de reconexão;
falhas de hub/SQL preservam seu tratamento e não são convertidas em retry.

O console mostra disponibilidade e permite copiar endereço OAuth sem segredo.
Montagem ChatGPT v2 exige ID real da conexão privada de homologação;
`.app.json` não cria uma conexão. O catálogo da variante inclui perfil/revogação;
o portátil continua manual. [Empacotamento](plugin.md).

## Evidências e limites

### Homologação HTTPS e conexão manual

O comando `chatgpt:check` permanece **legado**. Para a v2 usar
`persona:https-check`, que não carrega `.env`, não abre banco, não recebe Bearer
e não inicia autorização ou consulta. Ele faz apenas GETs públicos e validação
local do pacote. A origem é explícita e restrita à homologação
`https://homolog-mcp.se7esistemassinop.com.br` ou ao deploy de teste autorizado por
DV2-017, `https://mcp.se7esistemassinop.com.br`. Não aceita localhost, outras
origens, credenciais, query, fragmento ou barra final. O check não habilita OAuth.

```powershell
npm run persona:https-check -- --stage=discovery --public-base-url=https://homolog-mcp.se7esistemassinop.com.br
npm run persona:https-check -- --stage=discovery --public-base-url=https://mcp.se7esistemassinop.com.br
```

Discovery exige resource/audience e issuer exatos, scope `se7e:persona`, endpoints
`/oauth/persona-v2/*`, PKCE S256 e challenge 401 de `/mcp/chatgpt`. Usa TLS nativo,
DNS público validado/IP fixado por conexão, timeout, limite de 64 KiB e nenhum
redirect. Não há opção para ignorar certificado. Erros retornam apenas códigos,
sem corpos externos, cookies ou parâmetros. Saída 0 comprova apenas os checks
executados; 1 indica falha e 2 argumentos inválidos.

A etapa `--stage=pilot` exige adicionalmente `--package`, `--connection-id`,
`--client-id` e `--redirect-uri`, todos explícitos. O pacote deve ser ChatGPT
persona-v2, com URL/ID/inventário correspondentes. O client ID deve ser a URL CIMD
real, e o redirect exato deve constar nela; neste verificador ambos precisam ser
HTTPS sem fragmento, query ou credenciais. A checagem CIMD não confirma que esses
valores estão cadastrados na allowlist do servidor. Só o consentimento real pode
demonstrar essa configuração. IDs existentes não comprovam o ambiente conectado.

O relatório conserva `chatGptConnection: not_verified`,
`infrastructureIsolation: not_verified` e `productionReleased: false`, mesmo
quando todos os checks passam. Não consulta ou altera o manifesto de release.

**Procedimento do operador, antes de conectar:**

1. Selecionar homologação isolada ou o [deploy de teste autorizado](first-test-deploy.md),
   com certificado público e serviço/porta loopback próprios, banco MCP dedicado,
   volumes/cofres separados e segredos novos. Não copiar `.env`, credenciais ou
   bancos legados. Registrar configurações redigidas e hashes, sem segredos.
2. Usar o runtime v2. No deploy de teste, selecionar `test-server` com
   `NODE_ENV=production` e configuração dedicada conforme o runbook.
   Aplicar migrations somente no banco v2 dedicado pelo procedimento explícito;
   startup verifica a geração e não converte o legado. O hub/agente de fixture
   precisam das versões/capabilities revisadas. Não apontar fontes ao ERP real.
3. Configurar proxy preservando Host/Origin canônicos, TLS e cookies Secure.
   Não registrar query strings, bodies, Authorization ou cookies; códigos OAuth
   podem aparecer no retorno. Não aplicar cache a `/oauth/`, `/api/`, `/app/setup/`
   ou `/mcp`. Conferir CSRF, limites, timeout e resposta de descoberta externamente.
4. Habilitar `PERSONA_V2_OAUTH_ENABLED` no ambiente escolhido e configurar
   `PERSONA_V2_OAUTH_CLIENTS` com CIMD/redirect reais e exatos. O cadastro manual
   de conector no ChatGPT descobre o cliente
   `https://chatgpt.com/oauth/client.json` e o redirect
   `https://chatgpt.com/connector_platform_oauth_redirect`. Esse par substitui o
   callback mostrado antes da descoberta. Criar persona,
   bases de fixture, treinamento/publicação e token restrito pelo navegador.
   Na composição de teste, usar `PERSONA_V2_TEST_OAUTH_ENABLED` e
   `PERSONA_V2_TEST_OAUTH_CLIENTS`, que alimentam essas opções do runtime.
   Executar discovery antes de cadastrar/conectar o cliente.
5. Criar ou selecionar conexão privada **comprovadamente do ambiente de teste escolhido** no
   cliente. Não redirecionar a conexão operacional existente. Confirmar URL
   `/mcp/chatgpt`, ID e allowlist; montar pacote separado com `plugin:package`
   e geração explícita conforme [contrato](plugin.md). Executar pilot com os
   valores reais, sem colocar tokens no comando ou no pacote.

**Validação opcional no cliente real (dispensada como pré-requisito por DV2-015):**

- Consentir pelo navegador com token restrito; conferir persona e permissões.
  Em conversa nova, descobrir contexto/fontes/publicações e consultar cada fonte
  de fixture com resposta verificável, origem e completude. Não ensaiar DML.
- Confirmar que fonte/skill não concedida é recusada, pergunta ambígua não vira
  consulta arbitrária, resultado vazio não vira falha e falha não vira dado.
- Verificar cancelamento de consentimento e reconexão após expiração/revogação;
  revogar somente a conexão de teste por solicitação humana. Demonstrar que uma
  segunda conexão e o token originador continuam válidos.
- Registrar candidato, horários, versões, ID da conexão, checks, cenários e
  resultados sanitizados. Não guardar Bearer, códigos, cookies ou refresh tokens.
  Replay, concorrência e avaliação da IA exigem evidências próprias; conversa
  manual não substitui a matriz automatizada nem encerra o gate.
- Encerrar e remover apenas recursos de homologação identificados, preservando
  evidência sem segredos. Não marcar aceite integral ou instalação real sem evidência;
  o deploy de teste segue seu contrato técnico separado.

Em 2026-10-15 o operador escolheu deixar DNS/servidor e conexão ChatGPT para
validação manual. [Estado e checks locais](validation/2026-10-15-https-manual.md).

[Rodada de 2026-10-12](validation/2026-10-12-oauth-plugin-v2.md): resultados,
hashes, ambiente e limpeza das fixtures.

Testes PostgreSQL cobrem consentimento, isolamento, concorrência, replay,
prazos e revogação. Chromium usa formulários reais, TLS nativo, certificado
sintético fixado e PostgreSQL; DNS público é simulado na fixture CIMD.
Essas provas não são instalação ChatGPT, TLS/DNS público de homologação,
execução persistente nos três motores vigentes, avaliação da IA ou aceite integral.
Setups de fontes/delegação têm [evidência própria](validation/2026-10-12-setup-delegation.md).
Outros setups e gestão administrativa completa de conexões continuam pendentes.
[Plano restante](remaining-plan.md#etapa-10--oauth-v2-e-setup).

## Setup de rotação do próprio token

`iniciar_rotacao_token_persona({})` fica disponível somente com
`gerenciar_tokens`, consentimento OAuth quando aplicável e delegação vigente do
responsável com essa permissão. Não recebe tokenId, concessões, prazo ou segredos:
o alvo é exclusivamente o token originador da conexão, mesmo quando ela usa
OAuth. O servidor captura persona, identidade, versão do token e da delegação
no contexto cifrado; código/CSRF são hashes e o prazo é de até quinze minutos,
limitado também pelo access originador.

GET mostra o formulário sem consumir o setup. O responsável autentica novamente
e confirma explicitamente a invalidação do Bearer anterior e de **todas** as
conexões OAuth derivadas desse token. POST exige Origin exato, CSRF, autoridade
remota e autorização local vigentes. Não amplia concessões nem muda nome,
delegação, limites ou validade. Tokens de outros consumidores não são alterados.

Locks/CAS, consumo único, hash novo, incremento de versão, revogação OAuth e
auditoria são gravados na mesma transação. A identidade anterior deixa de valer
intencionalmente durante o commit; sua invalidação não é confundida com falha
que restauraria o segredo antigo. Prazos da sessão/setup continuam conferidos
antes do commit. Rede fica fora dos locks; não há atomicidade distribuída com o hub.

O Bearer novo só aparece na resposta POST do navegador, mascarado, com revelação
temporária e cópia explícita. A página usa `no-store`, não persiste no storage e
limpa o campo ao sair ou após sessenta segundos. Cópia é ação do usuário e não
promete limpar o clipboard do sistema. GET/replay não recuperam o segredo.
Resposta perdida exige nova rotação pelo console com sessão do responsável;
não reenviar automaticamente o setup. Tools, logs e auditoria não recebem o Bearer.

A persistência existente já admite finalidade textual e envelope cifrado;
`token_rotate` usa as mesmas constraints de identidade/consumo sem alterar
migrations aplicadas. Contextos antigos permanecem válidos nas finalidades
anteriores. Emissão limitada usa o setup próprio abaixo; credenciais de integrações usam o setup específico abaixo.
[Evidência local](validation/2026-10-15-token-rotation-setup.md).

## Setup de emissão com concessões limitadas

`iniciar_emissao_token_persona` recebe `name`, `expiresAt` ISO explícito,
`permissions` e `delegation`. Não recebe persona-alvo ou segredo. Exige
gerenciar_tokens no originador, consentimento OAuth e delegação ativa do
responsável no hub. As concessões devem caber simultaneamente nas permissões e
no teto de delegação do token, no consentimento e nas permissões administrativas
delegadas pelo responsável. A capacidade de delegar do novo token também deve
caber nas suas próprias permissões. Fontes, skills, campos/finalidades, comandos,
aprovação e limites não podem ser ampliados.

Validade é obrigatória, futura e não pode ultrapassar originador, delegação,
concessão OAuth ou access que iniciou o setup. Não existe emissão sem prazo
por esse caminho; o access pode impor validade curta. A proposta é cifrada e
fixada no contexto imutável. GET apresenta nome, data, fontes, skills, efeitos,
capacidades, limites e teto para delegar; não emite nem consome. POST aceita
somente CSRF, login do responsável e confirmação da proposta exata. Não aceita
concessões substituídas pelo formulário. Alteração exige novo setup.

Antes da gravação, autoridade remota é consultada fora da transação. Dentro
dela, locks/CAS revalidam originador, consentimento, delegação e prazo. Inserção,
consumo e auditoria são atômicos; conclusão concorrente emite somente um token.
A emissão preserva o originador e suas conexões. O novo token é uma identidade
manual separada, com validade limitada, gerenciável pelo console; não se deve
confundi-lo com refresh/access OAuth nem presumir vínculo de revogação em cascata
entre tokens manuais. Persona/publicações/fontes continuam sujeitas à autoridade vigente.

Bearer só na resposta POST do navegador, com a mesma proteção e descarte da
rotação. O MCP devolve apenas link/validade/finalidade. Resposta perdida exige
localizar o token no console e revogar/rotacionar; não repetir automaticamente
emissão nem recuperar segredo por GET. Proposta não constitui publicação ou
aprovação de lançamento. Persistência existente comporta `token_issue`, sem
mudar migrations aplicadas. [Evidência](validation/2026-10-15-token-issuance-setup.md).

## Consentimento de limites de execução

A concessão conserva limites globais e por skill do token originador. O formulário
de consentimento permite limites globais menores de consulta (`queryLimits`) e
lançamentos (`operationLimits`); campos em branco conservam a camada anterior.
Limites globais de cruzamento e os limites por skill são preservados, sem editor
próprio de consentimento nesta etapa. A autorização efetiva usa a interseção dos
tetos em cada execução; renovação não amplia concessões antigas. Restrições,
rotação e revogação mantêm a invalidação conservadora dos derivados.
[Limites e alcance](source-queries.md#limites-redutíveis).

## Setup de credenciais de integrações

`iniciar_cadastro_integracao({})` abre formulário de cadastro. O responsável
informa nome, tipo `rest`/`mcp_http`, destino HTTPS e credencial técnica própria
somente no navegador. `iniciar_rotacao_credenciais_integracao` recebe apenas
`integrationId` e `expectedVersion`; o link fixa nome, tipo, destino e versão.
Não é possível trocar o destino pelo formulário de rotação.

Ambas exigem `gerenciar_integracoes`, consentimento OAuth quando aplicável e
permissão na delegação vigente do responsável. Reautenticação Client, confirmação
humana, Origin/Host, CSRF, expiração de até quinze minutos e uso único são
obrigatórios. O access OAuth pode encurtar o prazo. A autorização remota é
revalidada fora dos locks; token, concessão, delegação e prazos são revalidados
na transação. Autoridade indisponível impede gravação. Não há atomicidade
remota distribuída.

Credenciais aceitas: Bearer, API key em header próprio ou Basic com usuário e
senha. Campos de outro modo, headers de transporte/autorização, quebras de linha,
NUL, destinos sem HTTPS, IP literal, nomes locais, user-info, query e fragmento
são recusados. Essa validação sintática **não comprova destino público**: nenhum
DNS ou serviço externo é chamado pelo setup. Os futuros adapters ainda deverão
validar DNS/IP na conexão, redirecionamentos e limites. Não se deve fornecer o
Bearer da persona, JWT do hub ou credencial de uma fonte como credencial externa.

O envelope cifrado vincula persona, integração, versão, configuração e segredo.
Cadastro cria integração inativa; rotação incrementa versão por CAS e deixa
integração e operações inativas, conservando os snapshots. Gravação, consumo e
auditoria de metadados são atômicos. Falha de auditoria não consome o link nem
substitui a credencial. Uma segunda rotação preparada na versão antiga é
recusada. Retorno mostra somente ID/versão, nunca segredo; erros também não
refletem os campos. Navegador descarta campos após tentativa/saída/expiração,
sem storage. Resposta perdida não autoriza reenviar o setup consumido.

A migration aditiva `0024_integration_credential_audit.sql` acrescenta referência
composta de persona/integração à auditoria e default inativo para novos cadastros,
sem modificar migrations aplicadas, credenciais ou estado de registros existentes.
Histórico identifica integração, responsável e versões, sem copiar formulários.

**Limite da entrega:** cadastro e rotação pelo setup não testam conexão,
descobrem ferramentas, publicam contratos, concedem permissões ou executam ações.
O [caminho separado de consultas externas](external-integrations.md) publica
contratos REST GET/MCP remoto e usa o cofre no executor com concessões explícitas.
Gestão completa no console, conciliação por provedor, rotação geral de chaves e
homologação externa continuam pendentes.
HTTPS público e conexão ChatGPT permanecem para validação manual.

## Gestão administrativa das conexões

Em Tokens e conexões, o responsável Client pode carregar os consentimentos da
persona e revogar somente um deles. Não exige nem recupera Bearer, access token,
refresh, código, senha ou JWT. Não testa a conexão real do ChatGPT ou os portões
remotos do hub/agente; `vigente_localmente` é somente um diagnóstico local.

GET `/api/admin/personas/:personaId/oauth-connections?after=<uuid>` retorna vinte
itens e cursor, ordenados por criação/id, com datas históricas ausentes em `null`.
Cada item tem `id`, `tokenId`, `tokenName`, `clientId`, `createdAt`, `expiresAt`,
`revokedAt`, estado local, consentimento imutável e `fingerprint`. A lista não
contém registros cifrados ou tokens. Cursor de outra persona não permite navegação.

POST `/api/admin/personas/:personaId/oauth-connections/:id/revogar` recebe
`{fingerprint, confirmed:true}`. Sessão Client, Host/Origin/CSRF e responsável
vigente são obrigatórios; não é uma permissão administrativa delegada ou tool MCP.
O hash vincula a conexão, cliente, token/versão, consentimento e prazos exatos.
Confirmação pendente é protegida ao sair/trocar contexto. Hash divergente recusa,
preservando a revisão; mudanças exigem recarregar e confirmar novamente.

Transação segue locks persona → token → concessão. Revogação e auditoria fazem
commit juntos; falha desfaz ambos. Repetição do mesmo conteúdo terminal devolve
o mesmo comprovante, sem evento duplicado. Access e refresh dessa concessão são
bloqueados; token originador e outras concessões permanecem. A revogação não
desfaz operações já enviadas nem promete interromper transporte em andamento.
As revalidações habituais continuam impedindo entrega/reuso após revogação.

Migration aditiva 0036 conserva datas históricas desconhecidas, grava relógio de
criação somente em concessões novas e impede alteração/restauração/remoção de
identidades. Auditoria acrescenta FK da concessão: histórico identifica o recurso
correto e filtra por ele, sem reconstruir autoria de eventos antigos. Nenhum
consentimento ou credencial é importado do legado. Instalação ChatGPT/HTTPS real
continua manual e o gate OAuth não é encerrado por esta jornada.

## Manutenção dos registros temporários

O [worker v2](review-worker.md#limpeza-de-dados-temporários) remove setups vencidos
e registros OAuth expirados sem concessão. Registros vinculados permanecem até
vencerem tanto o próprio prazo quanto o da concessão. Código consumido conserva
a identificação da família para detectar replay mesmo após seu prazo individual;
a limpeza não estende validade, remove concessões ou muda revogações.

## Diagnóstico de falhas OAuth

Falha técnica ao resolver o Bearer no MCP retorna 503 sem `WWW-Authenticate`.
O cliente preserva a conexão. Falhas OAuth e de download usam `X-Support-Id`
com metadados seguros. A listagem administrativa aceita o `supportId` exato
dentro da persona, inclusive após vencer o texto.

Nos 404 OAuth, o log HTTP conserva `route: oauth` e acrescenta `oauthEndpoint`
por catálogo fechado (metadados do recurso/servidor, authorize, authenticate,
consent, token, revoke ou unknown). Caminhos variáveis de metadados recebem
somente a categoria `protected_resource_other` ou `authorization_server_other`.
Não registra caminho bruto, query, corpo, cookies, códigos ou tokens.
`oauthNotFoundCause` distingue `handler_not_found` (nenhum handler correspondente),
`method_not_expected` (método diferente do contrato, HEAD aceito para GET) e
`resource_unavailable` (handler respondeu 404). Isso não identifica a configuração
que ausentou um handler, nem comprova expiração, revogação ou necessidade de reconexão.
O supportId do servidor permanece no header e log; IDs recebidos não o substituem.
Logs históricos sem esses campos não permitem reconstruir a URL recusada.
Regressões em `tests/unit/persona-v2/http-diagnostics.test.ts` usam HTTP e logger
Pino reais com entradas sintéticas, sem chamadas OAuth externas ou alteração de concessões.
Recusas HTTP MCP antes da ferramenta conservam o mesmo supportId no corpo,
no header X-Support-Id e nos logs de protocolo e HTTP. IDs enviados pelo cliente
não substituem esse identificador gerado pelo servidor.

Oriente o consumidor pelo valor de `details.authorizationReason`. O código
genérico, por si só, não justifica pedir reconexão.

| Motivo                             | Orientação                                       |
| ---------------------------------- | ------------------------------------------------ |
| `access_expired`                   | O cliente pode renovar o acesso automaticamente. |
| `grant_revoked` ou `grant_expired` | Solicite nova autorização no navegador.          |
| `permission_denied`                | Revise a concessão.                              |
| `authentication_unavailable`       | Aguarde a recuperação do serviço.                |

## Conexão administrativa do proprietário

A conexão independente usa o recurso `/mcp/gestao/chatgpt`, emissor `/oauth/gestao` e escopo `se7e:gestao`. Descoberta em `/.well-known/oauth-protected-resource/mcp/gestao/chatgpt` e `/.well-known/oauth-authorization-server/oauth/gestao`. A lista de aplicativos autorizados é exclusiva desta entrada. Veja a [configuração de gestão](gestao-oauth.md#configurar-a-instalação) e as [permissões de clientes e vínculos](gestao-oauth.md#autorizar-no-navegador).

No navegador, o proprietário apresenta o token administrativo, confere o aplicativo e escolhe as ações e os agentes. O fluxo usa código de autorização com PKCE S256. O aplicativo não recebe o token manual. O consentimento restringe os agentes e consultas já permitidos. Preparar decisões requer habilitação no servidor, permissão no token e seleção explícita de `listar_solicitacoes_recebidas` e `preparar_decisao_de_acesso`. O link de revisão vence no máximo com o acesso OAuth que o gerou. A confirmação humana revalida o vínculo, a versão e a rodada. O recurso recusa credenciais de persona ou o Bearer manual.

A área de gestão mostra conexões vigentes e permite revogar uma delas. Rotacionar ou revogar o originador ou reduzir suas permissões invalida as conexões da versão anterior. A renovação depende da autorização atual no Hub. O [teste PostgreSQL](../../tests/persona-v2/gestao-owner-oauth.postgres.test.ts) cobre reinício, redução, revogação e reutilização de refresh. A [integração HTTP](../../tests/homologation/gestao-web-postgres.test.ts) usa um Hub local e simula a validação externa de metadados do aplicativo.

## Contas Client no consentimento da persona

Com a gestão habilitada, o segundo passo de autorização oferece as [contas já concedidas ao token](../features/gestao-plug-server/persona-runtime.md). Selecione a conta, a consulta, os agentes e as ações necessárias. Nada vem marcado, inclusive ao selecionar todas as fontes ou skills. Omitir a seleção deixa a conexão sem gestão. Aprovar um pedido continua sendo uma decisão humana.

A oferta de gestão fica no registro temporário cifrado. O consentimento associa o ID da conexão às concessões locais imutáveis, versões dos vínculos, agentes, ações e prazos na transação que gera o código. Uma concessão substituída exige novo consentimento. Desvinculação remove a conta dos consentimentos afetados. Revogar uma permissão de um token mantém os demais tokens e as outras contas da conexão. Um ID excluído no consentimento não pode ser solicitado como novo se estiver no conjunto original.
