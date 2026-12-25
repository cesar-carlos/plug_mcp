# Ferramentas do proprietário (T02)

[OAuth](oauth.md) · [Plugin](plugin.md) · [Plano de gestão](../features/gestao-plug-server.md)

Catálogo MCP separado da persona, no recurso `/mcp/gestao` e `/mcp/gestao/chatgpt`
(`se7e:gestao`). A [composição integrada](../../src/composition/compose-gestao-web.ts)
usa [tokens do proprietário](../../src/application/persona-v2/gestao-owner-read-tokens.ts)
para as três ferramentas de agentes e pedidos, as cinco ferramentas pessoais de
clientes abaixo e o [catálogo separado do Admin](../features/gestao-plug-server/f09.md).
As ferramentas disponíveis dependem do token e da seleção OAuth.

## Gestão de clientes e vínculos no console integrado

| Ferramenta                    | Entrada                       | Escopo                                                                                  |
| ----------------------------- | ----------------------------- | --------------------------------------------------------------------------------------- |
| `listar_meus_clientes`        | `offset` e `limit` opcionais  | Todos os cadastros sob gestão do proprietário, inclusive pendentes                      |
| `consultar_meu_cliente`       | `clientId`                    | Um cadastro sob gestão do proprietário                                                  |
| `listar_clientes_do_agente`   | `agentId`, paginação opcional | Vínculos aprovados de um agente próprio autorizado                                      |
| `preparar_manutencao_cliente` | `clientId` e `action`         | Exige também `consultar_meu_cliente`. Aceita `approve`, `reject`, `active` ou `blocked` |
| `preparar_revogacao_acesso`   | `agentId` e `clientId`        | Exige também `listar_clientes_do_agente`. Revoga apenas o par após confirmação          |

Um token dedicado exclusivamente a cadastros admite `agentIds: []`. Para
outras ações, selecione de um a cem agentes. O acesso ao cadastro abrange os clientes
do titular independentemente da seleção de agentes. A gestão dos vínculos
exige o proprietário do agente e a seleção explícita desse agente. A relação
com um agente pode envolver um cliente cadastrado por outro responsável.
As leituras retornam IDs e estado. A paginação começa em zero, com 25 itens por
padrão e limite de 100. O MCP mantém a versão usada para confirmar no servidor.

Emita um novo token para adicionar ações. O Hub precisa reconhecer as concessões
`consultar_clientes` e `consultar_vinculos` e a leitura
`GET /management/owner-clients`. A permissão `consultar` sozinha continua
limitada às operações anteriores. A conexão OAuth pode reduzir a seleção.

Para preparar uma mudança, habilite `PERSONA_V2_MANAGEMENT_PREPARE`. A IA
entrega ao titular um código cifrado válido por até dez minutos. O titular
[revisa e confirma](../features/gestao-plug-server/interfaces.md#decisão-assistida)
no navegador. A preparação não altera o Hub. Depois de uma resposta perdida,
consulte a situação do cadastro ou do vínculo antes de qualquer nova intenção.

## Histórico do ensaio isolado T02

As seções seguintes descrevem a composição isolada anterior.

P00 não monta as rotas. O compose de produção não liga o hook `t02OwnerTools`.
O compose isolado I01 (porta 5288) liga o hook, o POST JSON
`/api/gestao/pedidos/:id/confirmacao` e o HTML GET+POST `/confirmacao/:id`
na sessão User (`confirmHumanDecision`, 15 min), sem `inbox.decideHuman`.
`preparar_decisao_de_acesso` devolve `reviewUrl` nesse HTML. M06 continua dono
do emissor, Bearer e descoberta OAuth. T02 liga o runtime.

## Tools da primeira entrega

| Tool                            | Concessão H03      | Efeito                                                                                |
| ------------------------------- | ------------------ | ------------------------------------------------------------------------------------- |
| `listar_solicitacoes_recebidas` | `consultar`        | Caixa do proprietário autenticado. Filtro da concessão **antes** de paginar e contar. |
| `listar_meus_agentes`           | `consultar`        | Projeção mínima a partir das concessões e da caixa. Não é `GET /me/agents` (F03).     |
| `preparar_decisao_de_acesso`    | `preparar_decisao` | Devolve o link de revisão. Não aprova, recusa nem muda a rodada.                      |

`selectedGrantIds` entra sempre no consentimento. `[]` é zero poder. Omissão é
validação, não “todas as concessões”. `agentIds: []` no grant é zero agentes,
nunca `"any"`. Omissão de `agentIds` é recusada. Delegação só restringe.
Prova do hub é `mgv1_…`, nunca JWT. Bearer não chama o ciclo H02 de decisão.
Pedidos novos usam `ClientAgentAccessRequestService` em T01, não neste módulo.

## Confirmação humana

GET ou `previewReview` não grava. `previewReview` aplica a interseção da
concessão vigente: titular sem grant, ou fora do teto de agentes, não vê nem
prepara o pedido. Abrir a revisão como outro User, cancelar, expirar ou
reabrir o pedido não autoriza a tool a confirmar. `confirmHumanDecision` exige
preparação viva de 15 minutos, sessão humana, dono e revisão/rodada vigentes.
O HTML `/confirmacao/:id` gera CSRF da preparação; Aprovar/Recusar POSTam o
formulário para o mesmo caminho (`confirmHumanDecision`, 15 min). Recusar
afirma `rejected`. JSON `/api/gestao/pedidos/:id/confirmacao` permanece para
clientes de API. Preparação expirada recusa sem mutar o pedido
e sem retry automático. Revisão antiga após reabertura devolve conflito e
preserva o pedido. M03 `/decisao` é outro POST.

## Pacote

`gestaoOwnerPackage()` (`gestao-owner-package-v1`) lista só as três tools,
hashes de instruções e catálogo, `sqlTools: false` e `personaTools: false`.
Não mistura o catálogo da persona. `installedPackageVerified` permanece falso:
pacote local não comprova instalação no cliente.

## Fora deste recorte

Tools da persona (`solicitar_acesso_agente`, `iniciar_cadastro_fonte`, SQL,
skills) ficam em T01. HTTP `/management/*` continua desmontado. Integração
ponta a ponta com OAuth real é I02.
