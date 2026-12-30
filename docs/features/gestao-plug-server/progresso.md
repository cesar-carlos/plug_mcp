# Progresso da gestão do plug_server

[Índice por tarefa](README.md) · [Plano](../gestao-plug-server.md) · [Tarefas](tarefas.md) · [Mapa](api.md) · [Contratos](contratos.md) · [Validação](validacao.md)

## Ajustes locais posteriores ao inventário

- **M03 e F02** · [Quatro correções P0 de acesso](f02.md#pedidos-de-acesso-no-console) implementadas localmente. Abrangem primeiro pedido por UUID, vínculo vigente, paginação com decisão por ID e reenvio ou reabertura explícitos. A homologação depende de Hub e MCP atualizados no mesmo ambiente. Testes de negócio pausados.

## Inventário administrativo de 25 de dezembro de 2026

- **F09** · [Diretório e atividade](f09.md#diretório-e-atividade) integra H078 a H084 no console e nas ferramentas de IA. O catálogo global passa de cinco para doze ferramentas. As sete novas exigem autorização temporária do mesmo Admin por token. A confirmação permanece no navegador. A integração é local e o aceite de clientes permanece separado.

- **V01** · O [mapa do Hub](api.md#referência-conferida) em `718910b` preserva as 77 operações anteriores e inclui H078 a H084. Conferidos 84 pares HTTP em 76 caminhos e 23 métodos RPC. SHA-256 público `e2e7bcc3ad36d4f9106be189cf6a4f2e29b77e30d86efecd8e33138110b2b575` e [projeção local](../../../contracts/gestao/hub-management-projection.json) `055ddca3347d766577b896dab6afdb186d38474df8936599192cce86b46ea50d`. A referência formal de gestão continua provisória.

- **Integração** · O [teste de diretório](f09.md#como-repetir-a-integração-das-sete-operações) passou com o Hub `718910b`, Prisma e dois bancos PostgreSQL descartáveis. Conferiu as quatro gravações no banco, a substituição de prévia e a recusa de confirmação repetida.

## Implementação local de 25 de dezembro de 2026

- **T02, F01 e F02** · O proprietário dispõe de [cinco ferramentas de clientes](../../persona-v2/gestao-owner-tools.md) além das três ferramentas anteriores. A gestão de cadastros pode ser concedida sem agentes. A consulta de vínculos e a preparação de revogação exigem agentes selecionados. Para conferir o código da IA, use **Gestão do servidor → Meu perfil → Serviços da conta → Revisar alteração de cliente proposta pela IA**. O Hub deve reconhecer as novas permissões H03 e a versão esperada antes de habilitar o fluxo no MCP. Não há migração adicional.
- **M06** · O [OAuth administrativo](../../persona-v2/gestao-oauth.md) limita a seleção às ações e aos agentes autorizados. No destino, ainda é necessário cadastrar o aplicativo e seus retornos HTTPS exatos. A configuração OAuth da persona é independente.
- **M04 e T01** · O [cadastro de conta adicional](persona-runtime.md#conta-adicional-em-dois-navegadores) admite dois titulares e exige sessões vigentes na mesma instância. A [integração](../../../tests/homologation/gestao-web-postgres.test.ts) usa um Hub local, PostgreSQL descartável e prova de identidade simulada. Persistem os ensaios com instalação e motores reais.
- O [cenário administrativo](../../../tests/homologation/gestao-global-postgres.test.ts) exercita o titular de cadastros sem agente, a recusa de revisão por outro proprietário, o bloqueio, a reativação e o consumo da confirmação. A ativação no destino e o aceite de clientes continuam separados. Os limites de F06, F07, F08 e F10 descritos abaixo permanecem.
- **Verificação local** · Passaram os três cenários integrados de gestão com Hub e PostgreSQL descartáveis. O ensaio de migração do MCP completou 102 verificações HTTP sem falhas, 36 durante a expansão, quatro ciclos do worker e retorno à versão preparada. No Hub, 48 das 61 escritas ocorreram durante a expansão. A projeção de 77 operações HTTP e 23 métodos RPC coincidiu entre os projetos. A referência de gestão continua provisória.
- **Transporte do agente** · Com a revisão `f1e1f933` do agente, passaram os 31 testes de contrato do Hub, o codec Dart, os dois cenários de Socket.IO e os dois de transporte e recuperação simulada de SQL. A validação usou dados fictícios e não atesta a execução em bases de clientes.

## Consolidação local de 24 de dezembro de 2026

As contribuições de 25 worktrees do MCP e 16 do Hub foram reunidas nos diretórios principais. O [quadro anterior](historico-2026-12-22.md#quadro) preserva o estado antes da integração. A [ativação no servidor de teste](#ativação-no-servidor-de-teste) continua separada do aceite integral para clientes.

| Área                           | Evidência disponível                                                                                                                                                                                                  | O que falta para liberar                                                                                                                                             |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P00, V01, Q01, I03             | Inventário de 77 operações HTTP e 23 métodos RPC. A projeção local é conferida separadamente do contrato de execução.                                                                                                 | Fixar `HUB_MANAGEMENT_REF` em revisão publicada e anexar evidência de cada operação, variante, atualização e rollback. H066 segue aberto.                            |
| H01–H03                        | Histórico e controle de revisão no Hub, concessões com origem explícita e leitura delegada por agente. O adaptador H03 envia pedidos com permissão por conta e agente. A repetição da tentativa não reenvia o pedido. | Validar a integração de todas as autoridades, incluindo revogação e mudanças de papel no fluxo real. As extensões de gestão ficam fora da projeção pública original. |
| M01–M04, W01–W02               | Perfis separados, contas adicionais, pedidos, aprovação humana, prévia e confirmação de base. Persistência PostgreSQL do cadastro, consulta de tentativa e testes com Hub isolado.                                    | Provar conexão com a instalação autorizada, identidade física e continuidade até o treinamento nas condições reais.                                                  |
| M05–M06, T01–T02, W03, I01–I02 | Permissões por conta, token e consentimento OAuth da persona, pedidos delegados, preparação por OAuth do proprietário e rotação administrativa.                                                                       | Administração global integrada em F09. Falta validação no destino.                                                                                                   |
| F01–F04                        | Leituras de clientes, vínculos, catálogo e diagnóstico com sessão do proprietário, filtros e detalhes individuais de clientes e agentes.                                                                              | Cadastro e manutenção integrados. Validar retorno de e-mail configurado e diagnóstico na instalação autorizada.                                                      |
| F05–F10                        | Módulos e testes específicos de dispositivos, eventos, ações, SQL, administração e instalação.                                                                                                                        | Conferir a cobertura parcial por canal abaixo. Ensaios de três motores e instalação/recuperação Windows adiados pelo responsável.                                    |

### Integração local dos módulos

- [F01](f01.md), [F02](f02.md), [F03](f03.md) e [F04](f04.md) separam cadastro, manutenção, catálogo e diagnóstico por perfil. Validar o retorno de e-mail e a afinidade da sessão na instalação autorizada.
- [F05](f05.md), [F06](f06.md) e [F10](f10.md) cobrem dispositivos, avisos e orientação de instalação. Uma resposta do Hub ou simulação não comprova entrega ao aparelho.
- [F07](f07.md) integra revisão pela IA, autorização da conta e confirmação pelo Client. Mantenha as definições estáveis e a função desligada até validação com agente autorizado. Catálogo remoto e entrada e saída interativas permanecem restritos à homologação isolada.
- [F08](f08.md) separa lote de leitura, cancelamento de SELECT e operações protegidas. Os ensaios nos motores reais estão pendentes.
- [F09](f09.md) exige Admin vigente. Os testes integrados cobrem recusa do proprietário comum, permissões do token, redução por OAuth e confirmação no navegador.

### Ensaios de atualização

- O ensaio de 0057 até 0060 com PostgreSQL local e versões compiladas teve 63 verificações HTTP, 15 durante a expansão, sem falha, quatro ciclos do worker e retorno à versão preparada. No Hub, o ensaio H01/H02 registrou 43 escritas, 33 durante a expansão. O proxy isolado confirmou rollback automático. São evidências locais.
- Na repetição local após as alterações de F07 e F08, o MCP respondeu às 69 verificações HTTP, 12 durante a expansão, com quatro ciclos do worker e retorno à versão anterior. O Hub registrou 47 escritas, 36 durante a expansão. O ensaio isolado do proxy confirmou o rollback automático. O teste de perda de confirmação no Hub verificou um único envio da leitura protegida e do lote, sem repetição automática. Os testes de navegador usaram dados fictícios e transporte simulado para o agente.

### Contratos locais após as guardas F07 e F08

Na revisão local desta rodada, a projeção de gestão do MCP coincidiu com a do Hub local, SHA-256
`e608430200e417c6d6134378d386741d984dcae510167e090b2510d0191d247d`.
O contrato REST 2.3.0 do Hub inclui `sqlOperations.protectedBatch` na
resposta de acesso do Client. O pin de treinamento v1 permanece intacto.
Os validadores do Hub preservaram os campos das quatro chamadas de teste
e os schemas do agente aceitaram os parâmetros de `agent.action.validateRun`,
`agent.action.run`, `sql.bulkInsert` e `sql.executeBatch`. As verificações
locais não atestam a versão instalada no destino nem os motores reais.

O novo ensaio de migração respondeu a 69 verificações HTTP, 14 durante a
expansão. O worker completou quatro ciclos e o rollback foi confirmado.
No Hub, 36 das 45 escritas ocorreram durante a expansão.

A verificação final registrou 3.537 testes aprovados e 26 ignorados no MCP,
2.960 aprovados e 35 ignorados no Hub e 6.591 aprovados e 7 ignorados no
Flutter sem as etiquetas `live` e `perf`. O teste de desempenho de transporte
concluiu nove rodadas em execução separada da verificação funcional final.
O benchmark de controle transacional ODBC tentou conectar ao DSN de teste
e falhou antes do SQL. Ele agora também tem a etiqueta `live`. Seu resultado
segue pendente. Estes números não incluem aceite de instalação ou de uso
nos três motores.

### Conferência pública de 24 de dezembro de 2026

Antes da troca, a [especificação pública](https://plug-server.se7esistemassinop.com.br/docs.json) manteve o SHA-256 da análise de 22 de dezembro, `71a5f38f3e92ef5e551ecf814c93f1de9a1f01033eb313706f3014fbe82e2237`. Esse valor continua no inventário histórico.

Com o Hub `e2ec985370deab6e5869efaff802450036e354f9`, o verificador exige o SHA-256 público `7f60e2efd073133e1e972aee9d69afc1d0a21bdc1d460ba207b083f3c2b1ddcd`. Os 77 pares de método e caminho foram preservados. A revisão adicionou o parâmetro opcional `scope` nas leituras de agentes e catálogo, descreveu os contratos protegidos de inserção e lote e atualizou descrições. A propriedade de caminho `parameters` não conta como operação. As rotas opcionais de concessão H03 exigem verificação separada.

Antes das guardas F07 e F08, o arquivo de gestão do checkout local do Hub coincidiu com a projeção congelada no MCP, com SHA-256 `a4e5010de0116d98d848c1d924631ad032730d8b3866604458f4a51f4240e3f0`. O aviso `public_openapi_sha_not_reproduced` continua aplicável ao OpenAPI gerado no checkout, que tem serialização ou conteúdo diferente do documento público. A correspondência de métodos e caminhos não valida o comportamento das operações nem substitui uma revisão publicada.

Para repetir a verificação, salve os bytes de `docs.json` sem reformatar, indique o arquivo em `PLUG_SERVER_PUBLIC_OPENAPI_FILE` e o diretório do Hub em `PLUG_SERVER_MANAGEMENT_CHECKOUT`. Execute `npm run management:check`. A conferência usa arquivos locais. Um checkout explícito sem contrato ou com projeção diferente interrompe o comando. Sem as duas variáveis, o comando padrão continua verificando o inventário congelado, sem consultar a rede.

### Ativação no servidor de teste

Em 24 de dezembro, o MCP `616fd02` no destino DV2-017 em modo production passou a usar o Hub `e2ec985`. O console oferece Cliente e Gestão do servidor. A emissão de tokens administrativos e a preparação de decisões estão habilitadas. A decisão exige confirmação humana. O OAuth administrativo aguarda cadastro explícito de aplicativo e retorno HTTPS.

O backup do Hub foi restaurado em ambiente isolado e as duas fases da migração foram ensaiadas nessa cópia. No serviço ativo, a versão intermediária recebeu tráfego entre a expansão e a retirada do índice antigo. O esquema final foi conferido. Após essa etapa, o escritor original `2ec5682` é incompatível. Preserve as concessões emitidas e use uma versão compatível para correções.

A prontidão HTTP permaneceu positiva nas amostras. Durante as duas reconexões houve seis e três respostas 503 em `/api/v1/agents/commands`. Streaming exige que o comando alcance a instância à qual o agente está conectado. Os comandos posteriores voltaram a responder 200. Em trocas futuras, acompanhe também essa rota e as conexões dos agentes. Não repita comandos em caso de resultado incerto.

As rotas de gestão do Hub responderam 401 sem autenticação na origem permitida e 403 para origens não autorizadas. O console foi verificado em navegador sem autenticar contas reais. Os fluxos autenticados foram exercitados com dados isolados.

### Atualização e compatibilidade

A expansão de 0057 para 0060 exige duas entregas na ordem do [procedimento do test-server](../../persona-v2/first-test-deploy.md#transição-da-gestão-0057-para-0060). A primeira prepara servidor e worker no esquema anterior. A segunda aplica os três arquivos em uma transação limitada. O ensaio local com as duas versões compiladas manteve a prontidão e validou o retorno à preparada. Ainda falta a evidência das imagens publicadas e do proxy no destino.

No Hub, seguir `docs/api/management_migrations.md` e `docs/infrastructure/nginx_production.md` do plug_server. A expansão preserva o escritor antigo. Direcionar o tráfego à versão intermediária compatível e drenar os escritores antigos antes de retirar o índice. Manter a versão intermediária atendendo durante a contração. Só então trocar para a versão final. O ensaio do proxy usa TLS e respostas simuladas. A disponibilidade na instalação real permanece por verificar.

### Acesso administrativo por IA

Com o esquema promovido, origem HTTPS autorizada no Hub e gestão web ligada, habilitar `PERSONA_V2_MANAGEMENT_OWNER_READS=true` para emitir tokens administrativos de leitura. No Compose de teste, as opções usam o prefixo `PERSONA_V2_TEST_` no lugar de `PERSONA_V2_`. Ambos os recursos começam desligados.

O proprietário seleciona agentes e uma ou ambas as ações `listar_meus_agentes` e `listar_solicitacoes_recebidas`. O cliente MCP usa Bearer em `/mcp/gestao`. A concessão é cifrada, persistida e conferida no Hub. O navegador permite listar, restringir, rotacionar e revogar tokens. A decisão de acesso continua humana. Preparação e OAuth têm ativações independentes descritas abaixo.

Para restringir o acesso, publicar antes o Hub com suporte a `X-MCP-Agent-Ids`. O Hub filtra os agentes autorizados antes da paginação. O MCP também verifica o escopo antes de entregar os dados. A [redução de permissões](interfaces.md#redução-de-permissões-do-proprietário) mantém o mesmo segredo e vencimento.

### Contas vinculadas à persona

Na sessão Client, autentique as contas adicionais no navegador. A titular pode vincular a própria conta e várias contas adicionais ativas a uma persona que administra. O MCP revalida o perfil no Hub e persiste apenas a referência da conta, origem, estado e versão do vínculo. Credenciais de sessão ficam em memória. Um novo login exige autenticar novamente as contas adicionais antes de usá-las.

A desvinculação exige a versão exibida, invalida concessões e retira a conta dos consentimentos associados. Ela preserva as fontes e treinamentos. Uma nova associação não restaura as permissões anteriores. O vínculo por si só não concede ferramentas à IA. Em Minhas contas, selecione um token manual da persona, uma conta vinculada, os agentes, as ações e o prazo. Os [limites e a revogação](interfaces.md#permissões-por-token-da-persona) valem individualmente. Para [usar as ferramentas por OAuth](persona-runtime.md), marque cada conta, ação e agente durante a autorização da conexão. As conexões existentes não recebem essas permissões.

### Preparação de decisão pelo proprietário

Com `PERSONA_V2_MANAGEMENT_PREPARE=true`, o proprietário pode emitir um token manual com `listar_solicitacoes_recebidas` e `preparar_decisao_de_acesso` para agentes explicitamente selecionados. O Hub precisa oferecer a revisão de pedido por concessão. Tokens anteriores não recebem novas ações. A IA fornece o identificador e a revisão do pedido. O MCP devolve um link temporário de revisão, sem enviar aprovação ou recusa.

O proprietário abre a caixa de entrada, verifica a conta, o agente e a rodada, e decide no navegador. A confirmação revalida o titular, a concessão, a versão do token, a rodada e o prazo. Se a preparação não for mais válida, consulte novamente o pedido. Em caso de resposta perdida, confira o estado antes de qualquer nova ação.

### OAuth administrativo

A preparação requer consentimento explícito para a caixa de entrada e a preparação no mesmo conjunto de agentes. A decisão no navegador revalida a conexão e o prazo do token de acesso.

A configuração `PERSONA_V2_MANAGEMENT_OAUTH_CLIENTS` recebe um objeto JSON com o identificador HTTPS de cada aplicativo e uma lista de URLs de retorno HTTPS exatas. Exige base pública HTTPS, gestão web e leituras habilitadas. O valor vazio `{}` desativa a entrada. Use o prefixo `PERSONA_V2_TEST_` no Compose do servidor de teste. Consulte [OAuth do proprietário](../../persona-v2/oauth.md#conexão-administrativa-do-proprietário).

### Evidências de integração

- O [fluxo da persona](persona-runtime.md) cobre seleção de contas por OAuth, consulta restrita de novos IDs e cadastro por pedido aprovado para a conta titular. A integração HTTP usa o Hub local e um verificador de fonte simulado.
- A [interface de gestão](../../../tests/persona-v2-browser/ui-gestao-entrada.spec.ts) cobre a redução de permissões no navegador. O [serviço de tokens](../../../tests/unit/persona-v2/gestao-owner-read-tokens.test.ts) impede ampliações e bloqueia respostas em trânsito com versão antiga. Na integração PostgreSQL, duas reduções simultâneas da mesma versão produzem um sucesso e um conflito.
- O [ensaio de atualização MCP](../../../scripts/homologation/management-online.ts) verifica prontidão, execução do worker, reaplicação e retorno à versão preparada. No Hub, `npm run test:management-expand` verifica gravações durante a retirada do índice. O job `switch-proxy` verifica separadamente a continuidade de POSTs, de uma transferência e de uma conexão WebSocket com Nginx e serviços simulados. Os ensaios locais não substituem a verificação do destino.
- O [teste com PostgreSQL e Hub](../../../tests/homologation/gestao-web-postgres.test.ts) cobre autenticação, pedido, aprovação humana, listagem dos agentes, cadastro da fonte, reinício do MCP e repetição da confirmação.
- Os [testes de delegação](../../../tests/gestao-i02/grants.test.ts) cobrem escopo de agente, persona, origem, revogação e tentativa única.
- O [fluxo OAuth no navegador](../../../tests/gestao-i02-browser/oauth.spec.ts) cobre PKCE, seleção reduzida e reutilização de refresh token. O cliente é de teste.
- Os [testes de persistência](../../../tests/persona-v2/gestao-persistence.postgres.test.ts) cobrem leitura de consentimentos V1 e V2, desvinculação e revogação. O ensaio com as duas versões compiladas verifica prontidão e worker. A compatibilidade de consentimento foi testada com leitores estritos.

### Como validar

1. Use PostgreSQL de teste dedicado, configuração local e Hub compatível. `PERSONA_V2_MANAGEMENT_WEB` vem desligado. Ao ligar, o console consulta a disponibilidade e oferece as funções do perfil. O destino clients recusa essa configuração.
2. Rode `npm run management:check`, `npm test` e `npm run test:persona-v2:postgres`. A referência de execução permanece `5229675a25cc617c493d533e8d43a87e73dee715`.
3. Com o Hub em `../plug_server` ou `GESTAO_I02_HUB_CHECKOUT` e dependências instaladas, execute separadamente `npm run test:gestao-i02`, `npm run test:gestao-i02:browser` e `npm run test:gestao-web`. Os processos compartilham portas fixas. O último comando também exige `PERSONA_V2_TEST_DATABASE_URL` e usa prova sintética do agente.
4. Para as rotas H03 do Hub, configure `MCP_MANAGEMENT_ENABLED=true` e origens HTTPS exatas em `MCP_MANAGEMENT_ORIGINS` somente no ambiente de teste correspondente. Nenhum segredo deve ir para o chat.
5. Para H078 a H084, execute `npm run test:gestao-directory` com os [pré-requisitos do cenário F09](f09.md#como-repetir-a-integração-das-sete-operações). A suíte inicia o próprio Hub em porta local temporária.

## Histórico de 22 de dezembro de 2026

O [registro da rodada anterior](historico-2026-12-22.md) reúne o [quadro](historico-2026-12-22.md#quadro), as [entregas](historico-2026-12-22.md#entregas), as [revisões](historico-2026-12-22.md#revisões) e as [decisões de orquestração](historico-2026-12-22.md#decisões-de-orquestração). Para distribuir trabalho, use as pendências da consolidação local no início desta página.
