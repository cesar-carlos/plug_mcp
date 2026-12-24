# I02 — Integração do console e da IA

Veja o [quadro atual da consolidação](progresso.md). Execute as suítes no checkout principal com o Hub de gestão em `../plug_server` ou `GESTAO_I02_HUB_CHECKOUT`. O pin histórico de execução permanece separado da revisão local de gestão.

- V05 usa o Hub local para recusar decisões com revisão divergente e repetições. Isso não comprova todas as corridas com expiração ou mudança de proprietário.
- V08 usa Chromium e cliente OAuth de teste em `tests/gestao-i02-browser/oauth.spec.ts`. A autorização reduzida limita o catálogo e o teste rejeita a reutilização do refresh token.
- V23 usa PostgreSQL em `tests/persona-v2/gestao-persistence.postgres.test.ts` e exercita leitores estritos em alterações e revogações.
- H03 exercita as permissões delegadas com ativação explícita no Hub isolado. A opção de leitura do proprietário no runtime comum tem [autorização própria](progresso.md#acesso-administrativo-por-ia).

## Histórico anterior à consolidação

Os caminhos, números e impedimentos abaixo descrevem a execução original.

[Plano](../gestao-plug-server.md) · [Tarefas](tarefas.md) · [Validação](validacao.md) · [I01](i01-isolated.md) · [Q01](q01-harness.md)

Não é a primeira entrega funcional. V05 no REST do pin, V23 PostgreSQL e
F01–F10 continuam abertos.

## Worktrees (já existentes)

Não crie outro worktree.

- MCP: `plug_worktrees/plug_mcp/gestao-integrate`
- Hub: `plug_worktrees/plug_server/gestao-integrate`

`HUB_CONTRACT_REF` permanece `5229675a25cc617c493d533e8d43a87e73dee715`.
Produção: `PRODUCTION_GESTAO_HOOKS = {}`, origens MCP `new Set()`, sem
`/management/*`.

## Como o Vue passa a ser servido na 5288

`createGestaoI01App` registra `registerIsolatedGestaoSpa` **depois** de
`registerPersonaSetupRoutes`. Helmet do isolado desliga CSP/COEP próprios;
`/app` envia `web/dist/persona-v2.html` e `/app/assets`. `/app/setup/:code`
não cai no SPA. Produção (`compose-persona-v2.ts`) não chama este helper.

Porta MCP **5288**; Hub **5388**; nunca 5188.

## Caminho ida / volta (contas ativas de fixture)

Pedido e decisão atravessam o REST do pin no processo Hub. Dois POSTs humanos
conservados. T02 continua dono de `/mcp/gestao`. T01 em `/mcp`. `[]` = zero.

| Sentido                | O que bateu                                                                                                                                                                                                                                                                |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Ida** console → IA   | Titular pede no Vue/M03 → dono T02 prepara em `/mcp/gestao` → GET+POST HTML `/confirmacao/:id` (`confirmHumanDecision`, prep 15 min). Playwright **clica** Aprovar ou Recusar num pedido fresco. JSON `/api/gestao/pedidos/:id/confirmacao` permanece. Não usa `/decisao`. |
| **Volta** IA → console | Titular Filial Sul clica Solicitar acesso → dono Gestão clica Aprovar / Aprovar pedido → `POST .../decisao`. Não usa `/confirmacao`. A caixa GET preenche `accountRef` com o `clientId` do pin; o Vue descarta cartão sem `accountRef`.                                    |

## Playwright

Ficheiro: `tests/gestao-i02-browser/console.spec.ts`. Comando:
`npm run test:gestao-i02:browser` (faz `web:build`). **Não** reexecuta W03 3/3
mockado em 5189.

| Teste                         | O que clicou / chamou                                                                                                                                                        |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Serve Vue `/app`              | GET `/app` na 5288                                                                                                                                                           |
| Volta `/decisao`              | Cliente Filial Sul → Agentes e solicitações → Solicitar acesso; Gestão → Aprovar → Aprovar pedido                                                                            |
| Ida HTML `/confirmacao`       | Cliente **Matriz** Solicitar acesso; GET da própria conta amarra `requestId`; caixa do dono pelo mesmo id (`accountRef` Matriz ≠ Filial Sul); T02 prepare; **clica** Aprovar |
| Ida Recusar HTML              | Pedido fresco Matriz no agente teto (HTTP); amarra `requestId`; GET+POST `/confirmacao/:id`; **clica** Recusar; `data-estado=rejected` e `data-request-id`; sem `/decisao`   |
| W03 rito token HTTP           | Gestão → Tokens e conexões → Emitir token de gestão → Copiar token (máscara `type=password`, copiar no clique)                                                               |
| Vue persona M05 `{ entries }` | Cliente Matriz espera Sair; combobox `Persona` (não `getByLabel`, que casa o rádio de login); Tokens → Novo token → Emitir; POST `/grants` `{ entries: [] }`                 |
| Rota `/app/setup/:code`       | GET código inválido → 400 HTML de setup, não SPA                                                                                                                             |

Não somar Playwright com Vitest. Skip ≠ pass.

## Recusar: clique vs SuperTest

Ambos POSTam `action=reject` no HTML `/confirmacao/:id` (`confirmHumanDecision`,
prep 15 min). Clique Playwright e SuperTest afirmam `data-estado="rejected"` e o
`requestId` da Matriz. Nenhum usa `/decisao`.

## `requestId` Matriz

A listagem **da conta Matriz** (`GET /api/admin/contas/{matriz}/pedidos`)
fixa o `requestId` com `accountRef` da Matriz. A caixa do dono procura esse id,
não o primeiro item com o mesmo `agentId`. `accountRef` da ida é o `clientId`
da Matriz e não o da Filial Sul.

## V07 no isolado (tabela de permissões)

HTTP/SuperTest honesto; não inflaciona V05/V23.

| Linha da tabela (validacao.md)                                   | O que o isolado afirma                                                                                           |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Token/concessão insuficiente (`selectedGrantIds: []`; só listar) | Tools T01 ocultas e chamada direta recusada; T02 sem `preparar_decisao_de_acesso` recusa a chamada               |
| Tool oculta                                                      | `GESTAO_OWNER_HIDDEN_TOOLS` em `/mcp/gestao` devolve erro                                                        |
| Outro User                                                       | Gestor de cadastro GET/POST `/confirmacao` 403; o dono ainda vê o formulário. `/decisao` no pin não é esta prova |
| Teto de agentes                                                  | `agentIds: []` = zero; teto Vendas não lista nem prepara o pedido do agente teto; teto certo prepara             |

Linhas da tabela que **não** fecham neste recorte: conta ambígua com duas
autorizadas, Norte só acompanha, OAuth que recorta Matriz, revogação e nova
concessão, resposta incerta/réplica. Consentimento vazio/`[]` = zero já está
no W03 HTTP.

## W03 HTTP e Vue M05

Bate nas rotas montadas, não no cliente memória do W03 3/3.

| Superfície                          | O que bateu vs memória                                                                                                 |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| M05 com persona                     | SuperTest: `POST .../contas`, `POST .../grants` `{ entries }`, `POST .../consentimento` `{ entries }`, `GET .../poder` |
| Vue persona M05                     | `httpGestaoPersonaEntriesClient` no `AccessWorkspace`; `{ entries }`; `[]` = zero; sem vínculo → offered vazio         |
| `entries: []` / consentimento vazio | Poder zero                                                                                                             |
| Sem vínculo                         | `POST .../grants` 403 (SuperTest com entry órfã); Vue sem contas oferecidas                                            |
| T02 sem persona                     | `POST /api/gestao/tokens` v1 `{ actions, agentIds }`; `{ entries }` 400; `actions: []` emite com zero poder            |
| Vue Gestão                          | `httpGestaoOwnerTokenClient` só no perfil management                                                                   |
| Titular Client sem persona          | Continua o cliente memória (`GestaoManagementAccess` sem `client` HTTP)                                                |

## `/app/setup/:code`

Sim no isolado. T01 devolve a URL; GET mostra o formulário com agente vinculado;
POST consome uma vez; replay 400. Não grava produção. Playwright só prova que a
rota não cai no SPA; consumo único fica no Vitest.

## V05

**Skip documentado.** O filho Hub 5388 usa o REST do pin. H016/H017 ignoram
`attemptId` no body; 409 na segunda aprovação é pedido já processado, não CAS.
Honrar CAS via ciclo H02 no HTTP do pin exigiria overlay que reescreve o
contrato congelado. `HUB_CONTRACT_REF` e o snapshot OpenAPI **não** mudam.
Map do adaptador MCP **não** é V05.

## PKCE/OAuth gestão

Emissor M06 no isolado 5288. SuperTest honesto: authorize S256 → authenticate
com token manual → consentimento `se7e:gestao` → token → refresh one-time →
replay `invalid_grant` → JWT recusado em `/mcp/gestao/chatgpt`. Cookie HTTP
`gestao_oauth_v2` (sem `__Host-`, porque o isolado é HTTP); produção HTTPS
conserva `__Host-gestao_oauth_v2`. CIMD de fixture injectado em
`oauthClients` — não é cadastro público F01. OAuth no browser permanece skip.

## Testes (não somar N+M)

| Comando                               | Ficheiros                                                   | Como ler                                      |
| ------------------------------------- | ----------------------------------------------------------- | --------------------------------------------- |
| MCP `npm run test:gestao-i02`         | `tests/gestao-i02/*.test.ts`                                | Vitest in-process + Hub spawn. Não somar I01. |
| MCP `npm run test:gestao-i02:browser` | `tests/gestao-i02-browser/console.spec.ts`                  | Playwright. Não somar ao Vitest.              |
| Hub `npm run test:gestao-i02`         | `tests/integration/gestao_i02_isolated.integration.test.ts` | 1 pass + skips V05/Prisma.                    |

Última execução desta fatia (não somar as linhas):

| Comando                               | Resultado honesto                              |
| ------------------------------------- | ---------------------------------------------- |
| MCP `npm run test:gestao-i02`         | **14 pass / 3 skip** (V23, V05, OAuth browser) |
| MCP `npm run test:gestao-i02:browser` | **7 pass / 0 skip**                            |

Skips nomeados: V23 PostgreSQL; V05 attemptId no pin; OAuth browser. Prisma/`$queryRaw`
no Hub. Playwright `/app` exige `web/dist` (`web:build`). Skip ≠ pass.

## F01 / restante I02 ainda precisa

- V05 no REST do pin (H016/H017/H057–H060 com CAS) **sem** mudar o pin, ou
  permanecer aberto
- V23 leitores estritos em PostgreSQL
- OAuth gestão no browser (CIMD real / F01)
- F01 cadastro público de contas novas
- Lookup real no setup de produção (produção continua `CAPABILITY_UNAVAILABLE`)
- Homologação HTTPS/CIMD real do cliente OAuth (isolado usa fixture)
- Linhas V07 da tabela ainda não ensaiadas (conta ambígua, Norte, OAuth que
  recorta Matriz, revogação/reconcessão, resposta incerta)
