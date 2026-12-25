# Interfaces P00 da gestão

[Plano](../gestao-plug-server.md) · [Mapa](api.md) · [Contratos](contratos.md) · [Tarefas](tarefas.md)

P00 congelou tipos, exemplos, inventário e pontos de registro. Consulte o [estado da integração](progresso.md) para as rotas já ativáveis. A referência de CI do hub de gestão permanece **provisória** até existir commit revisado com `contracts/plug-mcp-management-v1.json`.

## Contas de uma persona

O console Client lê `GET /api/admin/personas/{personaId}/contas` com sessão e CSRF. A resposta contém `contas` ativas com `id`, `version`, `hubClientId` e `status`. O POST no mesmo caminho recebe apenas `accountRef` da sessão e `attemptId` UUID da intenção explícita. O servidor deriva a identidade do Hub e retorna o vínculo em `conta` com 201. A referência da conta adicional não é o identificador de cliente do Hub.

Para desvincular, use `POST /api/admin/personas/{personaId}/contas/{linkId}/desvincular` com `expectedVersion`. O sucesso retorna 204. Conflito ou confirmação perdida exige reler a lista. Repetir uma tentativa antiga não restaura o acesso.

## Permissões por token da persona

Em `/api/admin/personas/{personaId}/contas/permissoes`, GET lista tokens ativos, versões e concessões locais vigentes. POST exige sessão Client, CSRF e os campos abaixo.

- `tokenId`, `tokenVersion`, `accountLinkId`, `accountLinkVersion` e `accountRef` da conta autenticada na sessão.
- `agentIds` com 1 a 100 UUIDs distintos, `attemptId` novo e `expiresAt` em UTC até 30 dias e limitado pelo token.
- `actions` com `consultar` e as permissões opcionais `solicitar`, `solicitar_ids_novos` (requer solicitar) e `reenviar`.

O servidor confere a conta no Hub, emite a prova H03 fora da transação e revalida antes de salvar a prova cifrada. Retorna 201 com `id`. Cada token admite até dez contas e uma concessão ativa por vínculo. Para alterar, revogue a permissão e crie outra. Releia a lista em caso de resposta perdida. Cada nova versão do token precisa de concessões próprias.

POST em `/api/admin/personas/{personaId}/contas/permissoes/{grantId}/revogar` exige `tokenId` e `tokenVersion`. Retorna 204 e bloqueia localmente o uso daquela permissão pelo MCP, preservando as demais contas. O registro correspondente no Hub pode permanecer até expirar. A revogação não desfaz pedidos já enviados. A consulta ao Hub continua obrigatória para usar uma concessão.

## Rotação administrativa

POST em `/api/gestao/tokens/{tokenId}/rotacionar` exige sessão do proprietário, CSRF, `expectedVersion`, `email`, `password` e `confirmed` verdadeiro. A reautenticação usa o Hub. O MCP descarta o JWT transitório, que tem validade própria até expirar. A resposta contém `tokenId` e o novo `bearer` uma única vez. O prazo e as permissões são preservados. Substitua o segredo no aplicativo e autorize novamente as conexões OAuth derivadas. Se perder a resposta, confira a versão no console antes de iniciar outra rotação.

## Decisão assistida

A ferramenta `preparar_decisao_de_acesso` recebe `requestId` e `expectedRevision` e retorna `url` e `expiresAt`. O navegador lê a referência cifrada no fragmento do link e envia `review` apenas com a decisão humana. Nunca inclua essa referência em logs ou na consulta HTTP. A conexão [OAuth administrativa](../../persona-v2/oauth.md#conexão-administrativa-do-proprietário) exige consentimento explícito para leitura e preparação, limitado aos agentes escolhidos.

As [ferramentas pessoais de clientes](../../persona-v2/gestao-owner-tools.md#gestão-de-clientes-e-vínculos-no-console-integrado)
devolvem `review`, `expiresAt` e instruções quando a IA prepara uma alteração.
Envie o código por `POST /api/gestao/clientes/revisao` com sessão de Gestão e CSRF.
A resposta inclui `clientId`, `action`, `expiresAt` e, para `revoke`, `agentId`.
A prévia mais recente vale por até dois minutos na mesma sessão e instância.

Após confirmação humana, envie `review` e `confirmed: true` com a ação em
`POST /api/gestao/clientes/{clientId}/decidir` ou com o ID do cliente em
`POST /api/gestao/agentes/{agentId}/revogar`. A tentativa consome a prévia
antes do envio. O MCP confere novamente o titular, o token, a concessão,
a seleção OAuth e o alvo. O Hub recebe `X-MCP-Expected-Version` com a versão
da autoridade e o instante de atualização do cadastro separados por ponto,
ou a data ISO da aprovação do vínculo. Uma atualização concorrente exige
releitura. A IA nunca confirma a proposta.

## Redução de permissões do proprietário

Com gestão web e leituras do proprietário habilitadas, a listagem de tokens inclui `authorizationVersion`. O navegador autenticado envia `POST /api/gestao/tokens/:tokenId/reduzir` com proteção CSRF, `expectedVersion` igual à versão exibida e as listas completas de `actions` e `agentIds` a manter. Preserve ao menos uma ação. Só é permitido manter `agentIds: []` quando todas as ações restantes forem de gestão de cadastros, sem acesso a agentes ou vínculos. Pelo menos uma delas precisa diminuir. Nenhuma pode adicionar itens.

A alteração aceita retorna 204. A troca de versão invalida o escopo anterior e as respostas ainda em trânsito. A prova remota original continua sujeita à revogação. Um conflito de versão retorna 409. Em conflito ou perda de confirmação, consultar a lista atual sem repetir a gravação automaticamente. Para retirar todo o acesso, revogar o token.

## Inventário

Fonte: [api.md](api.md). Artefato gerado: [inventory.json](../../../contracts/gestao/inventory.json). Não editar o JSON à mão; `npm run management:inventory` deriva as linhas H/R. `npm run management:check` é independente de `training:check` e não altera `HUB_CONTRACT_REF`.

## O que cada frente da onda 1 consome

| Frente | Tipos                                                                                                                                                                                     | Exemplos                                                                                                                                                                                                       | Registro                                                                                    |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| H01    | [identidade.ts](../../../src/domain/persona-v2/gestao/identidade.ts), [sessao.ts](../../../src/domain/persona-v2/gestao/sessao.ts)                                                        | [session-user-without-persona.json](../../../contracts/gestao/examples/session-user-without-persona.json), [session-role-lost.json](../../../contracts/gestao/examples/session-role-lost.json)                 | `prisma/schema.prisma` (H01; P00 não edita)                                                 |
| M01    | [fonte.ts](../../../src/domain/persona-v2/gestao/fonte.ts), [concessao.ts](../../../src/domain/persona-v2/gestao/concessao.ts)                                                            | [source-account-mismatch.json](../../../contracts/gestao/examples/source-account-mismatch.json), [grant-by-binding.json](../../../contracts/gestao/examples/grant-by-binding.json)                             | `src/composition/gestao-registration.ts#m01Persistence`; `migrations/persona-v2/` reservado |
| M02    | [sessao.ts](../../../src/domain/persona-v2/gestao/sessao.ts), [gestao.port.ts](../../../src/domain/ports/gestao.port.ts), [rotas.ts](../../../src/application/persona-v2/gestao/rotas.ts) | [session-client-own.json](../../../contracts/gestao/examples/session-client-own.json), [session-refresh-consumed.json](../../../contracts/gestao/examples/session-refresh-consumed.json)                       | `src/composition/gestao-registration.ts#m02SessionTransport`                                |
| W01    | sessão + [acesso.ts](../../../src/domain/persona-v2/gestao/acesso.ts) + rotas MCP                                                                                                         | [access-pending.json](../../../contracts/gestao/examples/access-pending.json), [access-lost-response.json](../../../contracts/gestao/examples/access-lost-response.json)                                       | Ponto de montagem em `PersonaConsole.vue` (W01; P00 não edita o SFC)                        |
| W02    | [fonte.ts](../../../src/domain/persona-v2/gestao/fonte.ts) + sessão                                                                                                                       | [source-approved-selection.json](../../../contracts/gestao/examples/source-approved-selection.json), [source-committed-unconfirmed.json](../../../contracts/gestao/examples/source-committed-unconfirmed.json) | `SourceRegistrationForm.vue` (W02; P00 não edita)                                           |
| Q01    | [erros.ts](../../../src/domain/persona-v2/gestao/erros.ts), inventário, exemplos                                                                                                          | [capability-fields-by-profile.json](../../../contracts/gestao/examples/capability-fields-by-profile.json), [capability-unavailable.json](../../../contracts/gestao/examples/capability-unavailable.json)       | `src/composition/gestao-registration.ts#q01Coverage`                                        |

Schemas Zod: [schemas.ts](../../../src/application/persona-v2/gestao/schemas.ts). Porta compartilhada: [gestao.port.ts](../../../src/domain/ports/gestao.port.ts). Donos: [modulos.ts](../../../src/domain/persona-v2/gestao/modulos.ts).

## Hub

A [projeção local](../../../contracts/gestao/hub-management-projection.json) reproduz o [contrato publicado no Hub em 718910b](https://github.com/cesar-carlos/plug_server/blob/718910b5f8afc55fd58946143b41964061102b7d/contracts/plug-mcp-management-v1.json). Ela continua provisória e mantém `HUB_MANAGEMENT_REF` nulo. A revisão observada identifica a origem do arquivo, sem alterar o pin de execução `5229675a25cc617c493d533e8d43a87e73dee715`.

Para conferir V01, execute `npm run management:check`. Com `PLUG_SERVER_MANAGEMENT_CHECKOUT`, o verificador exige os mesmos bytes do contrato de gestão no checkout indicado. Com `PLUG_SERVER_PUBLIC_OPENAPI_FILE`, ele confere o SHA-256 dos bytes públicos do [mapa da API](api.md#referência-conferida) e os 84 pares de método e caminho. São 76 caminhos e 23 métodos RPC. Ambiente e serialização podem produzir hashes distintos na geração local do Swagger.

## Divergências observadas em P00

A análise inicial usou o MCP `9b55e02efd74a82e4c88824487984922c2f5c464`, o Hub `2ec5682aa65ccde821df40ceacd883c9e238feb3` e o JSON público com SHA-256 iniciado em `71a5f38f`. Na ocasião eram 77 operações HTTP em 69 caminhos. Os recortes REST 1.15.0 e 2.2.0 cobriam 15 dessas operações. O inventário preserva essas referências em `analysis`. A verificação informa os checkouts locais em `liveHeads`.

Consulte também a [conferência das guardas após F07 e F08](progresso.md#contratos-locais-após-as-guardas-f07-e-f08).
