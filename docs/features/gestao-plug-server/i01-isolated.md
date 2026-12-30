# I01 — Integração HTTP isolada

[Plano](../gestao-plug-server.md) · [Tarefas](tarefas.md) · [Validação](validacao.md) · [Q01](q01-harness.md)

Compose isolado da conexão pelo navegador: autenticação, pedido, decisão, prévia
e gravação. Não é o cache de autoridade entre réplicas do hub. Não monta
produção.

## Worktree

```sh
npm run worktree:add -- gestao-i01
```

Caminho: `plug_worktrees/plug_mcp/gestao-i01`. Não fundir no checkout principal.

## O que sobe

`createGestaoI01App` em `src/composition/compose-gestao-i01.ts` chama
`registerGestaoModules` com os ganchos M02, M03, M04, M06 (titular), T01
(tools da persona em `/mcp`, origens de fixture), T02 (catálogo em `/mcp/gestao`

- POST humano) e o recorte I01. O `compose-persona-v2.ts` de produção chama
  `registerGestaoModules` só com `PRODUCTION_GESTAO_HOOKS` vazio. Rotas
  `/management/*` permanecem desmontadas (P00). T01 **não** substitui o catálogo
  T02.

Token por conta: cookie Client do responsável + `accountRef` da conta adicional
(M02). Cada conta resolve o próprio `clientId` e o access token correspondente,
sem cruzar sessões.

## Porta

Só a porta Q01 `127.0.0.1:5288`. A 5188 (hub sintético sempre aprovado do
Playwright persona-v2) não entra neste recorte.

```sh
npm run test:gestao-i01
```

Rodada local: `test:gestao-i01` 13/13 SuperTest, 3 ficheiros, 0 skip
(`http-browser-flow` 6, `credential-owner-tools` 3, `persona-tools` 4).
Não Playwright. Não somar com os unitários T01 (7 ficheiros, 16/16, 0 skip).
Agente de banco simulado na prévia. `/app/setup/:code` ainda não é página
montada neste isolado: T01 devolve URL.

## Desfechos

| Código HTTP / `status`         | Significado                                                                    |
| ------------------------------ | ------------------------------------------------------------------------------ |
| `lost_response`                | Mesma `attemptId` reenviada no ciclo em memória; próxima ação `check_attempt`. |
| `GESTAO_OUTCOME_UNKNOWN` (503) | `readAttempt` nulo. Não afirma sucesso nem ausência.                           |
| `GESTAO_FORBIDDEN` (403)       | Perfil/conta/pedido fora do titular.                                           |

A simulação do H015 exige `requestId` e `pageSize=1` antes da decisão. Um ID
fora da caixa devolve uma página vazia e o MCP recusa a decisão com 403.
O pedido do titular devolve uma linha e o REST confirma a primeira decisão. O vínculo vigente é verificado separadamente.

O adaptador REST legado pode enviar `attemptId` no corpo; o pin do hub pode
ignorar. O Map local do adaptador **não** é V05 contra o REST do hub. Não
afirmar V05 de resposta perdida nesse caminho até o retrabalho M03 fechar.

## O que permanece de fora

- Cache partilhado de autoridade entre réplicas do hub (risco H01).
- Prisma em duas réplicas.
- Playwright amplo (W01/W02 não reexecutados aqui).
- Produção, deploy, `/management/*`.
- Cadastro público de contas novas (F01).
- Agente de banco: simulador identificado no teste de prévia/gravação.
- Dois processos Hub+MCP e ida/volta IA↔console: [I02 isolado](i02-isolated.md).
