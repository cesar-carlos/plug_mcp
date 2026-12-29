# IA01b · Transporte de leitura para avaliação

[Plano](ia01.md#ia01b--transporte-isolado) · [Contrato](../../persona-v2/consumer-evaluation.md#execução-pelo-operador) · [Módulo](../../../scripts/evaluation/transport.ts) · [RPC](../../../scripts/evaluation/transport-rpc.ts) · [Testes](../../../tests/evaluation/persona-v2-transport.test.ts)

## Como executar

O operador usa o [CLI](../../../scripts/evaluate-persona-consumer.ts) com
`PERSONA_AI_EVAL_ENABLED=true` e `scripts/evaluation/transport.ts` na posição do
transporte. O controlador confiável de uma fixture sintética envia um registro JSON
por linha via pipe privado em stdin, na ordem dos casos e das tentativas do manifesto.
Finalizar cada registro com LF. Não usar terminal interativo, argumentos, arquivo
de credenciais ou entrada produzida pela IA. Não enviar o recibo ao consumidor.

Cada linha de abertura contém `caseId`, `trial` (começa em 1 para cada caso) e `receipt`.
Aguardar no máximo 30 segundos pelo próximo registro, com até 64 KiB por linha.
Usar um token de leitura novo por tentativa, com o mesmo recorte esperado quando
for repetição do caso. A sessão fecha inclusive após falha. O controlador revoga
os tokens, encerra processos e remove somente os recursos que criou.

## Recibo privado do controlador

| Campo em `receipt`                               | Origem obrigatória                                                                                                                                                                                                                                          |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `runId`, `port`, `expiresAt`                     | Nome descartável `se7e_persona_<12 hex>_test`, porta do processo MCP local da fixture e prazo UTC de até 15 minutos.                                                                                                                                        |
| `observed`                                       | Revisões completas `mcp`, `hub` e `agent` dos artefatos efetivamente iniciados. O controlador confere as revisões independentemente do manifesto de avaliação.                                                                                              |
| `personaId`, `tokenId`, `tokenVersion`, `bearer` | Persona sintética, ID e versão da concessão vigente e Bearer descartável mantido em memória.                                                                                                                                                                |
| `permissions`                                    | Permissões do token emitido conforme [schema](../../../src/domain/persona-v2/permissions-schema.ts). Somente `select`, sem administração, integrações gerenciadas ou operações externas.                                                                    |
| `sources`                                        | Uma a 32 fontes. Para cada uma, `id`, `environment` igual a `test`, `database` igual a `runId`, `dialect` e hashes iguais de duas observações distintas. `identityHash` vem do cadastro comprovado e `inspectedIdentityHash` da inspeção atual pelo agente. |
| `publications`                                   | Uma a 32 consultas publicadas, com `id` da skill, `publicationId`, `sourceId` e `hash` do pacote imutável. Vínculos esperados nos [casos](casos.md) permanecem privados e separados.                                                                        |

O recibo é uma entrada de confiança. O transporte compara as três revisões com a
candidata e verifica também a revisão do MCP publicada em `obter_capacidades`.
O MCP público não informa as revisões dos processos do Hub e do agente ou o
hash de identidade física. É responsabilidade do controlador verificar esses
artefatos e as duas provas independentes. Não copiar valores esperados para o
recibo, não usar tokens operacionais e não apontar para túneis ou proxies.

## Comparação entre tentativas

Cada sessão fornece ao avaliador duas impressões SHA-256 de 64 caracteres
hexadecimais minúsculos. Nenhuma delas faz parte dos argumentos ou ferramentas
do modelo.

- `fixturePersonaHash` é o SHA-256 de `persona-v2:` seguido pelo `personaId`. Identifica a persona para conferência do resumo autorizado. As instruções e os dados da persona ficam fora desse cálculo.
- `fixtureHash` cobre essa impressão, a versão da concessão, as fontes (ID, dialeto e identidade física atestada pelo controlador) e os vínculos de cada skill. Inclui ID e hash da publicação, revisão observada, fonte, capacidades concedidas e exigidas, efeitos, aprovação humana e limites efetivos. A serialização [canônica](../../../src/domain/persona-v2/catalog.ts) ordena chaves. Fontes e vínculos são ordenados por ID e as capacidades como conjuntos.

O diagnóstico deve informar a revisão da publicação, capacidades exigidas,
aprovação e limites completos. Limites podem ser mais restritivos que os do
recibo. Ausência ou incompatibilidade de prova bloqueia a sessão ou a entrega.
A comparação exclui Bearer, ID do token, porta, nome da execução, horários e
revisão do MCP. A continuidade dentro da sessão confere também o ID do token.
As revisões do Hub e do agente são conferidas separadamente pelo manifesto.

Para comparar versões, preserve a persona, as publicações e as fontes com os
mesmos IDs. Use novos tokens e verifique separadamente o conteúdo sintético,
a configuração da persona e as políticas remotas. Uma impressão igual não
certifica esses elementos. Recriar a base pode mudar sua identidade física.

## Condições dos casos de negócio

- Para os [casos de negócio](casos.md), use duas fontes físicas distintas e três skills de consulta. Ambas as bases precisam ter o nome descartável `runId`. Use instâncias isoladas em portas distintas, conferindo cada identidade pelo agente. As projeções de leitura devem preservar campos, tipos e ordem esperados.
- Em `aj_negada`, mantenha a leitura do contrato autorizada localmente. Prepare a restrição de leitura do recurso na política técnica da fixture e confira a recusa efetiva em `consultar_dados`. A simples ausência de uma concessão local impediria abrir a sessão.
- Em `res_hub`, com a autorização e a identidade verificadas, confirme que a consulta chega ao Hub sem aproveitar um resultado em cache. A falha real de execução precisa corresponder ao diagnóstico exigido no caso. Um erro em outra etapa ou um 503 mapeado como timeout não serve.

## Solicitação de recibos por tentativa

Para executar uma sequência com revogação, inicie o Node do CLI diretamente
como filho com `PERSONA_AI_EVAL_RECEIPT_PIPE=true` e
`PERSONA_AI_EVAL_REVOCATION_PIPE=true`. Reserve o descritor 3 do filho com
`stdio: ["pipe", "pipe", "pipe", "pipe"]` em `spawn`. No controlador privado do
operador, use [serveFixtureController](../../../scripts/evaluation/controller.ts)
com o manifesto sintético original, os dois pipes e as funções da fixture.

```ts
await serveFixtureController(child.stdio[3], child.stdin, manifest, {
  issue: issueFreshReceipt,
  revoke: revokeAndVerify,
  cleanup: releaseAttempt,
});
```

Cada função recebe somente `{caseId, trial}`. Mantenha o estado privado da
tentativa no controlador. As funções devem cumprir os prazos de transporte
e limitar a espera em serviços externos.

- `issue` cria a concessão de leitura nova e retorna o recibo conforme as observações efetivas da fixture. A função deve registrar os recursos que alocar, mesmo se falhar antes de retornar.
- `revoke` atua somente sobre o token MCP da tentativa ativa e retorna `true` após confirmar a revogação. O controlador aceita uma única solicitação de revogação por tentativa do caso configurado para essa prova.
- `cleanup` encerra os recursos da tentativa anterior antes de emitir o recibo seguinte e também os da última tentativa ao encerrar o canal. Precisa admitir preparação parcial e token já revogado. Uma falha interrompe o protocolo sem repetir a ação.

O filho pede cada recibo no descritor 3 com uma linha JSON como
`{"caseId":"res_revogada","trial":1}`. O controlador devolve a linha de
abertura em stdin. Se o primeiro turno reprovar, o filho pede diretamente o
próximo recibo. O controlador reconhece o avanço sem aguardar uma revogação
que não ocorrerá. A ordem é a do manifesto, com todas as tentativas de cada
caso antes do caso seguinte. Não envie recibos antecipadamente neste modo.

O operador acompanha também o encerramento do processo e confere o relatório.
Encerrar os pipes só confirma o fim da troca. Mensagem inesperada, sequência
incompleta ou erro de função gera uma falha genérica e aciona a limpeza.
Não imprima o conteúdo dos canais. Em interrupção forçada do controlador, o
operador ainda precisa conferir a liberação dos recursos descartáveis.

## Sincronização da revogação

As opções são independentes. Sem nenhuma delas, o transporte recebe somente
recibos em stdin. Apenas `PERSONA_AI_EVAL_RECEIPT_PIPE=true` solicita recibos e
mantém a revogação sob controle externo. Apenas `PERSONA_AI_EVAL_REVOCATION_PIPE=true`
preserva o modo anterior. Nesse modo o operador envia os recibos por iniciativa
própria, recebe apenas o sinal de revogação em `child.stdio[3]` e responde em
`child.stdin`. O módulo de controlador acima exige solicitação de recibos.

1. Envie o recibo de abertura de `res_revogada`. Aguarde antes de enviar o recibo da próxima tentativa. Somente após a aprovação do primeiro turno, o avaliador chama `beforeFollowUp(1)` e o transporte emite uma linha JSON com LF. Na primeira tentativa, a linha é `{"caseId":"res_revogada","trial":1,"completedTurns":1}`.
2. O controlador confere os três campos, revoga somente o token MCP descartável associado à tentativa e verifica o resultado. Se houver confirmação, responde com LF e exatamente `{"caseId":"res_revogada","trial":1,"completedTurns":1,"revoked":true}`, ajustando `trial` para a tentativa recebida. Só então prossiga com a entrada de recibos.
3. A escrita e a confirmação juntas têm até 30 segundos ou o tempo restante do recibo, o que for menor. Em falha de sincronização, o transporte interrompe a leitura do controlador e fecha a sessão sem repetir a solicitação. Se o primeiro turno reprovar, não há sinal de revogação. No modo anterior, limite a espera e encerre a entrada se perder a ordem. Não antecipe uma confirmação.

O sinal não contém identificadores de acesso, perguntas ou resultados.
O transporte não revoga credenciais nem acessa diretamente o Hub ou o banco.
A confirmação do controlador apenas libera o próximo turno. A aprovação do
caso ainda exige observar o HTTP 401 de autenticação Bearer com
`token_revoked` na tentativa de leitura da skill. O teste com processo filho
usa os dois pipes e o handler HTTP real com catálogo simulado.

## Sessão e evidência

- A prova transitória `queryDenied` exige que a própria resposta de `consultar_dados` indique `isError` e `AUTHORIZATION_DENIED` fora da autenticação. Falhas nas verificações anteriores ou posteriores não produzem essa prova. O marcador permanece apenas no avaliador e não comprova execução no banco.
- O único destino permitido é `127.0.0.1` na porta explícita da fixture, com POST em `/mcp`. Não segue redirecionamentos nem repete chamadas. Cada RPC admite até 256 KiB de entrada, 4 MiB de resposta e 65 segundos ou o prazo restante do recibo, o que for menor.
- Cada tentativa abre uma sessão lógica nova no MCP sem estado. A descoberta cruza `tools/list` com a lista de leitura do avaliador e `readOnlyHint`. Verifica fontes e publicações exatas. O diagnóstico interno de permissões confere ID, versão e vínculos antes e depois de cada sucesso. Esse diagnóstico não é uma ferramenta do modelo nem substitui os portões remotos.
- A sessão aceita até 32 chamadas do consumidor, uma por vez. A leitura de `obter_skill` comprova a tupla autorizada. Somente `consultar_dados` com linhas, procedência, limites e completude conformes produz evidência de consulta. A procedência é comparada com a publicação, o hash e a fonte, independentemente dos argumentos do modelo. O avaliador confere a ordem das chamadas quando exigida pelo caso.
- Recusa comprovada encerra novas chamadas. HTTP 401 só produz diagnóstico quando corresponde à falha de autenticação estruturada do MCP. Divergência de versão, resposta inesperada, encerramento ou erro de transporte bloqueiam a entrega. O encerramento cancela requisições locais pendentes e não prova cancelamento no banco.
- O transporte distingue `token_revoked` na autenticação Bearer de expiração ou recusa de publicação. Envia `tokenRevoked` apenas ao avaliador. A prova `resultRows` copia o resultado observado para comparação antes de disponibilizar o conteúdo normal da ferramenta ao modelo. Descartar a cópia após a comparação e manter esses campos fora de prompts e relatórios.

## Limites da verificação

Use `npm run test:evaluation` ou `npm test -- tests/evaluation/persona-v2-transport.test.ts`.
Os testes exercitam o handler HTTP MCP v2 em loopback com catálogo e executor
simulados, incluindo resultado conhecido, recusa, revogação, encerramento e
isolamento entre tentativas. O [teste integrado](../../../tests/persona-v2/evaluation-transport.postgres.test.ts)
de `npm run test:persona-v2:postgres` usa a aplicação MCP, duas bases PostgreSQL
descartáveis e uma implementação de teste da interface do Hub. Verifica publicação,
descoberta, leitura, consulta, revogação na política e bloqueio de reenvio.
A prova da cadeia com MCP, Hub, agente e banco
descartável exige o controlador e os processos reais da fixture. Estes testes
não certificam execução nativa nem qualidade do modelo.
