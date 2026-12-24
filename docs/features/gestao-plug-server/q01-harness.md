# Q01 — Ambiente integrado e falhas controladas

[Plano](../gestao-plug-server.md) · [Validação](validacao.md) · [Inventário](api.md)

Harness da tarefa Q01. Worktrees isolados, sem branch, commit, push ou deploy.
Não altera `progresso.md` nem os contratos gerados por P00.

## Worktrees

```sh
# MCP (a partir do checkout principal)
npm run worktree:add -- gestao-q01

# Hub
git -C "d:/Developer/plug_database/plug_server" worktree add --detach "d:/Developer/plug_database/plug_worktrees/plug_server/gestao-q01"
```

Caminhos:

- MCP: `plug_worktrees/plug_mcp/gestao-q01`
- Hub: `plug_worktrees/plug_server/gestao-q01`

Instalar dependências **dentro de cada worktree** (`npm ci`). Não reutilizar o `node_modules` nem o banco de teste de outro agente.

## Portas e bancos (não colidir)

| Recurso                          | Valor                                                                            |
| -------------------------------- | -------------------------------------------------------------------------------- |
| MCP                              | `127.0.0.1:5288` (persona browser continua em 5188)                              |
| Hub I02 isolado (dois processos) | `127.0.0.1:5388` — ver [I02 isolado](i02-isolated.md); não é réplica Q01         |
| Hub réplica A                    | `127.0.0.1:5381`                                                                 |
| Hub réplica B                    | `127.0.0.1:5382`                                                                 |
| Agente controlável               | `127.0.0.1:5383`                                                                 |
| Captura local de e-mail          | `127.0.0.1:5384`                                                                 |
| Prefixos PostgreSQL descartáveis | `gestao_q01_mcp_`, `gestao_q01_hub_`, `gestao_q01_data_a_`, `gestao_q01_data_b_` |
| Saída                            | `test-results/gestao-q01/`                                                       |

Cada serviço cria o próprio banco `*_test`. O hub **nunca** usa o banco do MCP. Contas e bases operacionais são recusadas.

## Comandos

No worktree MCP:

```sh
npm run test:gestao-q01
# cobertura estrutural V01 + casos V04/V05/V22 do harness (hub simulado com decisões reais)

# opcional, exige PERSONA_V2_TEST_DATABASE_URL descartável
npx playwright test --config tests/config/playwright.gestao-q01.config.ts
```

No worktree hub:

```sh
npm run test:gestao-q01
# reutiliza a API de tests/integration/client_agents.integration.test.ts
# sem .env operacional: o config injeta DATABASE_URL placeholder (modo memória)
# V22 com dois processos HTTP: CONTAINER_PERSISTENCE_MODE=prisma e DATABASE_URL descartável real
```

Variáveis opcionais para ligar o MCP ao hub real do worktree:

```sh
GESTAO_Q01_HUB_CHECKOUT=d:/Developer/plug_database/plug_worktrees/plug_server/gestao-q01
GESTAO_Q01_HUB_A_URL=http://127.0.0.1:5381
GESTAO_Q01_HUB_B_URL=http://127.0.0.1:5382
PERSONA_V2_TEST_DATABASE_URL=postgres://.../gestao_q01_mcp_<run>_test
```

## Fixtures

Dois perfis de navegador (`client`, `gestao`), titulares distintos (responsável da persona Matriz, titular Filial Sul, dono do agente), captura local de e-mail, agente com dois bancos, agente alheio e agente offline. Nomes parecidos (`Vendas`, `Filial Sul`) com IDs distintos. Client pendente e bloqueado. Admin com dois tokens (global vs pessoal). Sentinela `GESTAO_Q01_SENTINEL_SECRET_NEVER_LEAK`.

Barreiras: `afterExpiredSelection`, `beforeSend`, `atDecision`, `beforeDelivery`.

## Inventário

V01 compara o [mapa markdown](api.md) com os testes do harness. Se P00 publicar JSON em `docs/features/gestao-plug-server/inventory.json` ou `contracts/gestao-plug-server-inventory.json`, o adapter passa a usá-lo. Q01 não mantém uma segunda matriz.

O hub sintético **sempre aprovado** do Playwright persona-v2 (porta 5188) permanece só para aqueles testes. Q01 usa `startGestaoQ01BrowserFixture` com estados pending/rejected/revoked.

## O que permanece simulado

- Hub de decisões no MCP: loja in-process até `GESTAO_Q01_HUB_A_URL` apontar para o worktree do hub.
- E-mail: captura local, sem SMTP.
- Agente: HTTP controlável, sem instalação Windows.
- Réplicas HTTP reais do hub: puladas sem Prisma/`DATABASE_URL`.
- Escopos distintos dos dois tokens Admin: até H03/F09.
- Caixa do gestor de cadastro vs dono do agente na listagem HTTP: o hub atual
  ainda pode listar o pedido alheio; a recusa de **aprovar** é o que V05 prova.
  Separar a caixa é H01.

Catálogo de falhas: `tests/helpers/gestao-q01/failure-catalog.ts`.

## Prova mínima (esta entrega)

| V   | Onde                                                               | Estado                                               |
| --- | ------------------------------------------------------------------ | ---------------------------------------------------- |
| V01 | MCP `tests/gestao-q01/v01-coverage.test.ts`                        | passa; compara `api.md` (JSON oficial ainda ausente) |
| V04 | MCP harness + hub `gestao_q01_v04.integration.test.ts`             | passa                                                |
| V05 | MCP harness + hub `gestao_q01_v05.integration.test.ts`             | passa                                                |
| V22 | MCP harness (TTL in-process) + hub in-process; HTTP dois processos | hub HTTP pulado sem Prisma                           |
