# Inventário funcional da API do plug_server

[Plano](../gestao-plug-server.md) · [Tarefas](tarefas.md) · [Contratos](contratos.md) · [Validação](validacao.md)

## Referência conferida

A [especificação pública](https://plug-server.se7esistemassinop.com.br/docs.json) conferida em 25/12/2026 para a revisão [718910b](https://github.com/cesar-carlos/plug_server/commit/718910b5f8afc55fd58946143b41964061102b7d) declara OpenAPI 3.0.0, versão de informação `1.0.0`, com **84 operações em 76 caminhos e 11 grupos**. A documentação navegável está no [Swagger do hub](https://plug-server.se7esistemassinop.com.br/docs/). Os caminhos HTTP abaixo são relativos a `/api/v1`. A organização por tarefa reúne grupos diferentes do Swagger. Cada par método e caminho aparece uma vez.

A [projeção de gestão](../../../contracts/gestao/hub-management-projection.json) inclui sete operações administrativas novas, H078 a H084. O SHA-256 do documento público é `e2e7bcc3ad36d4f9106be189cf6a4f2e29b77e30d86efecd8e33138110b2b575`. A [conferência V01](interfaces.md#hub) distingue a projeção gerada dos bytes servidos pelo Hub. O recorte de execução e a numeração de H001 a H077 e R001 a R023 permanecem estáveis.

As notas de H003, H004, H005 e H015 em [pedidos de acesso](f02.md#pedidos-de-acesso-no-console) descrevem extensões locais do Hub com REST 2.7.0. A projeção de 25/12 permanece como referência histórica. A disponibilidade dessas extensões na instalação requer verificação separada.

### Análise histórica de 22/12/2026

| Referência de análise                                                                                                                                     | O que foi conferido                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plug_mcp` em `9b55e02efd74a82e4c88824487984922c2f5c464`                                                                                                  | [Contrato REST 1.15.0](../../../contracts/plug-mcp-rest-v1.json) com 15 operações e 17 métodos RPC.                                                                                           |
| `plug_server` em `2ec5682aa65ccde821df40ceacd883c9e238feb3`                                                                                               | [Contrato REST 2.2.0](https://github.com/cesar-carlos/plug_server/blob/2ec5682aa65ccde821df40ceacd883c9e238feb3/contracts/plug-mcp-rest-v2.json) com as mesmas 15 operações e 23 métodos RPC. |
| [Validador de comandos](https://github.com/cesar-carlos/plug_server/blob/2ec5682aa65ccde821df40ceacd883c9e238feb3/src/shared/validators/agent_command.ts) | A lista `supportedAgentRpcMethods` e as alternativas de `BridgeSingleCommand` devem corresponder ao inventário RPC abaixo.                                                                    |
| JSON público nesta análise                                                                                                                                | SHA-256 dos bytes consultados `71a5f38f3e92ef5e551ecf814c93f1de9a1f01033eb313706f3014fbe82e2237`. É referência histórica, sem substituir o contrato gerado e revisado.                        |

A coluna **REST** indica presença da operação nos dois recortes REST. Em **RPC**, `1 e 2` indica um método em ambos, e `2` indica apenas o recorte 2.2.0. Isso não comprova implementação na UI, poder do token ou suporte da instalação. O manifesto acompanha as rotas novas de [gestão](contratos.md) desde sua inclusão no hub. Incluir IDs adicionais na matriz na mesma alteração que publicar o contrato, sem renumerar os anteriores. Não duplicar no total uma operação existente com nova projeção.

## Como ler e implementar

- **Consultar** permite leitura mínima com escopo explícito. **Solicitar** permite pedir acesso diretamente quando autorizado. A IA separa primeiro envio de reenvio.
- **Confirmar** permite preparar uma intenção e abrir a tela exata. A pessoa habilitada confirma no navegador. **Protegido** orienta para a tela segura, sem receber segredo ou documento sensível pela conversa.
- **Assistir** inicia ou acompanha um fluxo técnico no MCP. O executor mantém a identidade exigida pelo hub. **Executar** usa os fluxos de skills publicados da persona com as aprovações aplicáveis. Um token de gestão não herda esse poder.
- **Tarefa** é a responsável pela linha. **Caso** é o cenário principal na [matriz de validação](validacao.md#casos-mínimos-por-tarefa). Os demais testes de cada tarefa continuam válidos. M02 a M06 fornecem os serviços do MCP, W01 a W03 as telas iniciais e T01 e T02 as ferramentas. H02 protege o ciclo inteiro de pedidos. H066 só fecha com os métodos R validados.
- Para cada ID, testar o resultado indicado, uma recusa apropriada e uma falha. Registrar o caso automatizado e a evidência. Uma rota técnica atendida só por texto explicativo ou um link para o painel externo permanece pendente.

### Quem executa

| Recursos                              | Identidade que o hub deve verificar                                                                                                                                                                               |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H001 a H009, H037 a H040, H067 a H071 | Client da conta escolhida. Gestão delegada usa a projeção autorizada e nunca recebe os segredos do vínculo.                                                                                                       |
| H010 a H014                           | User gestor do cadastro do Client.                                                                                                                                                                                |
| H015 a H020                           | User proprietário do agente, mesmo se o gestor do Client for outro.                                                                                                                                               |
| H021 a H023, H025 a H027, H073        | H021 a H023 usam User pessoal ou Admin global, conforme autorização. H025 a H027 e H073 exigem Admin atual.                                                                                                       |
| H024, H064 e H065                     | User proprietário reautenticado em H024. A instalação faz o login de agente em H064 e usa a própria identidade Agent em H065.                                                                                     |
| H028 a H036, H041 a H053, H057 a H060 | Entradas públicas, login, renovação e links. Distinguir solicitante, destinatário da revisão, titular da recuperação e sessão de refresh. Um código só vale na operação para a qual foi emitido.                  |
| H054 a H056                           | User autenticado para o próprio perfil.                                                                                                                                                                           |
| H061 a H063                           | Client responsável na emissão e revogação. H062 valida a prova opaca específica da persona, sem criar sessão.                                                                                                     |
| H066 e R001 a R023                    | A ponte do hub verifica o principal e o agente. No MCP, comandos de dados e ações de negócio exigem a conta Client, o consumidor e a política apropriados. Diagnóstico de gestão só recebe a projeção autorizada. |
| H072, H074 a H077                     | A saúde pública não concede acesso administrativo. Para a IA, mostrar somente o diagnóstico autorizado.                                                                                                           |
| H078 a H084                           | User Admin vigente no Hub. Exigir permissão explícita para a operação, nova leitura de autoridade e confirmação humana no navegador para cada alteração.                                                          |

## Cliente · Agentes e solicitações

| ID   | Operação                                                  | Tela ou ação no MCP          | IA        | REST | Tarefa | Caso | Resultado a provar                                                                                                |
| ---- | --------------------------------------------------------- | ---------------------------- | --------- | ---- | ------ | ---- | ----------------------------------------------------------------------------------------------------------------- |
| H001 | `GET /client/me/agents`                                   | Agentes                      | Consultar | Sim  | M03    | V03  | Filtrar só aprovados da conta. Paginação não vaza outras contas.                                                  |
| H002 | `GET /client/me/agents/{agentId}`                         | Detalhe do agente            | Consultar | Sim  | M03    | V03  | Conferir vínculo, estado do catálogo e conexão observada nesta instância separadamente.                           |
| H003 | `POST /client/me/agents`                                  | Solicitar acesso             | Solicitar | Sim  | M03    | V04  | API de 1 a 100 IDs. O console envia um UUID com `firstOnly: true` e confere o resultado.                          |
| H004 | `GET /client/me/agent-access-requests`                    | Meus pedidos                 | Consultar | Sim  | M03    | V04  | `agentId` exato, situação e busca. Conferir `hasAccess`, `canReopen` e `retryAfter`.                              |
| H005 | `POST /client/me/agent-access-requests/{requestId}/retry` | Reenviar                     | Solicitar | Não  | M03    | V04  | `resend` ou `reopen` explícito com agente, revisão e situação esperadas. Parar em 403 ou conflito.                |
| H006 | `DELETE /client/me/agents/{agentId}`                      | Sair do agente               | Confirmar | Sim  | F02    | V10  | Exibir impacto. Perder acesso só ao vínculo escolhido.                                                            |
| H007 | `DELETE /client/me/agents`                                | Sair de vários               | Confirmar | Sim  | F02    | V10  | Conferir antes e depois por ID. A mensagem geral do hub não prova o resultado de cada item.                       |
| H008 | `GET /client/me/agents/{agentId}/client-token`            | Token do vínculo → Consultar | Protegido | Sim  | F02    | V10  | Leitura protegida do valor ou ausência pelo próprio Client reautenticado. Nunca preencher a fonte com esse valor. |
| H009 | `PUT /client/me/agents/{agentId}/client-token`            | Token do vínculo → Alterar   | Protegido | Sim  | F02    | V10  | Gravar, substituir ou limpar só o par aprovado. Verificar limite do hub e preservar a fonte.                      |

## Proprietário · Clientes e solicitações recebidas

| ID   | Operação                                              | Tela ou ação no MCP    | IA        | REST | Tarefa | Caso | Resultado a provar                                                                        |
| ---- | ----------------------------------------------------- | ---------------------- | --------- | ---- | ------ | ---- | ----------------------------------------------------------------------------------------- |
| H010 | `GET /me/clients`                                     | Clientes               | Consultar | Não  | F01    | V14  | Buscar, paginar e filtrar apenas clientes próprios.                                       |
| H011 | `GET /me/clients/{clientId}`                          | Detalhe do cliente     | Consultar | Não  | F01    | V14  | Negar ID de outro proprietário, inclusive na IA.                                          |
| H012 | `POST /me/clients/{clientId}/registration/approve`    | Aprovar cadastro       | Confirmar | Não  | F01    | V14  | Ativar só cadastro pendente. Não aprovar agente.                                          |
| H013 | `POST /me/clients/{clientId}/registration/reject`     | Recusar cadastro       | Confirmar | Não  | F01    | V14  | Registrar a recusa certa. Recusar decisão repetida ou vencida.                            |
| H014 | `PATCH /me/clients/{clientId}/status`                 | Bloquear ou reativar   | Confirmar | Não  | F01    | V22  | Exigir cadastro analisado. Provar que a reativação não restaura autorizações invalidadas. |
| H015 | `GET /me/client-access-requests`                      | Solicitações recebidas | Consultar | Não  | M03    | V05  | `requestId` exato, agente e Client. Decisão restrita à caixa do proprietário atual.       |
| H016 | `POST /me/client-access-requests/{requestId}/approve` | Aprovar acesso         | Confirmar | Não  | M03    | V05  | Somente proprietário atual e rodada vigente. Um único vínculo.                            |
| H017 | `POST /me/client-access-requests/{requestId}/reject`  | Recusar acesso         | Confirmar | Não  | M03    | V05  | Recusar a rodada certa e impedir aprovação concorrente.                                   |
| H018 | `GET /me/agents/{agentId}/clients`                    | Agente → Clientes      | Consultar | Não  | F02    | V10  | Mostrar apenas os vínculos aprovados do agente próprio.                                   |
| H019 | `DELETE /me/agents/{agentId}/clients/{clientId}`      | Revogar acesso         | Confirmar | Não  | F02    | V10  | Revogar apenas o par. Bloquear o uso nas outras réplicas sem apagar o treinamento.        |

## Proprietário · Agentes e catálogo

| ID   | Operação                                      | Tela ou ação no MCP  | IA        | REST | Tarefa | Caso | Resultado a provar                                                                                         |
| ---- | --------------------------------------------- | -------------------- | --------- | ---- | ------ | ---- | ---------------------------------------------------------------------------------------------------------- |
| H020 | `GET /me/agents`                              | Meus agentes         | Consultar | Não  | F03    | V26  | Restringir ao titular mesmo quando ele também é Admin.                                                     |
| H021 | `GET /agents`                                 | Conectados           | Consultar | Não  | F03    | V26  | Mostrar agentes online no escopo correto. Separar listagem pessoal da global.                              |
| H022 | `GET /agents/catalog`                         | Catálogo             | Consultar | Não  | F03    | V26  | Pesquisar, filtrar e paginar no escopo efetivo, inclusive totais.                                          |
| H023 | `GET /agents/catalog/{agentId}`               | Catálogo → Detalhe   | Consultar | Não  | F03    | V26  | Conferir acesso e estado do agente, inclusive inativo.                                                     |
| H024 | `POST /agents/{agentId}/recover-installation` | Recuperar instalação | Protegido | Não  | F10    | V15  | Confirmar a reserva no hub e a versão da instalação. Distinguir rotação, registro e limpeza do provisório. |

## Admin · Gestão global

| ID   | Operação                           | Tela ou ação no MCP   | IA        | REST | Tarefa | Caso | Resultado a provar                                                                              |
| ---- | ---------------------------------- | --------------------- | --------- | ---- | ------ | ---- | ----------------------------------------------------------------------------------------------- |
| H025 | `GET /users/{userId}/agents`       | Agentes de um usuário | Consultar | Não  | F09    | V11  | Exigir Admin e ID informado. O último login não comprova propriedade.                           |
| H026 | `DELETE /agents/catalog/{agentId}` | Desativar agente      | Confirmar | Não  | F09    | V11  | Revisar impacto e inativar logicamente preservando os vínculos.                                 |
| H027 | `PATCH /admin/users/{id}/status`   | Status do usuário     | Confirmar | Não  | F09    | V11  | Reativar só conta previamente ativa. Cobrir origem pendente, recusada e histórica desconhecida. |

## Cliente · Cadastro, autenticação e perfil

| ID   | Operação                                      | Tela ou ação no MCP     | IA        | REST | Tarefa | Caso | Resultado a provar                                                                                   |
| ---- | --------------------------------------------- | ----------------------- | --------- | ---- | ------ | ---- | ---------------------------------------------------------------------------------------------------- |
| H028 | `POST /client-auth/register`                  | Criar conta Cliente     | Protegido | Não  | F01    | V14  | Informar proprietário. Distinguir 201 com acompanhamento de 202 genérico.                            |
| H029 | `GET /client-auth/registration/review`        | Revisão por e-mail      | Protegido | Não  | F01    | V14  | Mostrar a revisão no MCP sem efeito ao abrir nem importar HTML remoto.                               |
| H030 | `GET /client-auth/registration/status`        | Situação do cadastro    | Protegido | Não  | F01    | V14  | Consultar com `registrationPollToken`. Este código não decide a revisão. Preservar `unknown`.        |
| H031 | `POST /client-auth/registration/retry`        | Reenviar cadastro       | Protegido | Não  | F01    | V14  | Tratar 202 genérico sem expor existência da conta nem garantir envio.                                |
| H032 | `POST /client-auth/registration/approve`      | Aprovar por link        | Protegido | Não  | F01    | V14  | Consumir confirmação do cadastro uma vez e reconciliar a caixa do proprietário.                      |
| H033 | `POST /client-auth/registration/reject`       | Recusar por link        | Protegido | Não  | F01    | V14  | Impedir que link antigo decida um cadastro reaberto.                                                 |
| H034 | `POST /client-auth/login`                     | Entrar como Cliente     | Protegido | Sim  | M02    | V02  | Validar identidade ativa sem exigir persona e separar sessão de gestão.                              |
| H035 | `POST /client-auth/refresh`                   | Renovar sessão Cliente  | Assistir  | Sim  | M02    | V02  | Uma renovação por sessão. Descartar resposta antiga após troca.                                      |
| H036 | `POST /client-auth/logout`                    | Sair de Cliente         | Protegido | Não  | M02    | V02  | Encerrar localmente e comprovar revogação do refresh correto sem afetar User.                        |
| H037 | `GET /client-auth/me`                         | Meu perfil              | Consultar | Sim  | M02    | V02  | Comprovar ID e situação atuais. Projetar somente os campos autorizados.                              |
| H038 | `PATCH /client-auth/me`                       | Editar perfil           | Confirmar | Não  | F01    | V14  | Permitir nome, sobrenome, celular e remoção da miniatura. Recusar alteração de e-mail por esta rota. |
| H039 | `PATCH /client-auth/password`                 | Trocar senha            | Protegido | Não  | F01    | V14  | Reautenticar e invalidar sessões derivadas conforme contrato.                                        |
| H040 | `POST /client-auth/thumbnail`                 | Foto                    | Protegido | Não  | F01    | V25  | Enviar `thumbnail` em multipart com limite por rota. Verificar troca e descarte temporário.          |
| H041 | `POST /client-auth/password-recovery/request` | Esqueci a senha         | Protegido | Não  | F01    | V14  | Responder sem confirmar existência da conta. Limitar solicitações.                                   |
| H042 | `GET /client-auth/password-recovery/review`   | Recuperação por link    | Protegido | Não  | F01    | V14  | Abrir formulário no MCP, sem efeito ao carregar.                                                     |
| H043 | `GET /client-auth/password-recovery/status`   | Validade da recuperação | Protegido | Não  | F01    | V14  | Distinguir código expirado ou consumido sem revelar credenciais.                                     |
| H044 | `POST /client-auth/password-recovery/reset`   | Redefinir senha         | Protegido | Não  | F01    | V14  | Consumir o código uma vez e conferir revogação das sessões afetadas.                                 |

## Gestão · Conta User e links de acesso

| ID   | Operação                          | Tela ou ação no MCP         | IA        | REST | Tarefa | Caso | Resultado a provar                                                                               |
| ---- | --------------------------------- | --------------------------- | --------- | ---- | ------ | ---- | ------------------------------------------------------------------------------------------------ |
| H045 | `POST /auth/register`             | Criar conta de proprietário | Protegido | Não  | F01    | V14  | Solicitar avaliação sem tornar a conta administradora.                                           |
| H046 | `GET /auth/registration/review`   | Revisão de User             | Protegido | Não  | F01    | V14  | Abrir a revisão administrativa no MCP sem executar decisão.                                      |
| H047 | `GET /auth/registration/status`   | Situação da revisão         | Protegido | Não  | F01    | V14  | Consultar o código de revisão do destinatário. O solicitante não recebe esse código em produção. |
| H048 | `POST /auth/registration/retry`   | Reenviar análise            | Protegido | Não  | F01    | V14  | Tratar 202 sem inferir aprovação ou destinatário.                                                |
| H049 | `POST /auth/registration/approve` | Aprovar cadastro User       | Protegido | Não  | F01    | V14  | Exigir a autoridade de revisão prevista no hub. Impedir reutilização do código.                  |
| H050 | `POST /auth/registration/reject`  | Recusar cadastro User       | Protegido | Não  | F01    | V14  | Invalidar a rodada decidida. Reabertura exige intenção distinta.                                 |
| H051 | `POST /auth/login`                | Entrar em Gestão            | Protegido | Não  | M02    | V02  | Entrar como User sem conta Client ou persona. Confirmar papel atual.                             |
| H052 | `POST /auth/refresh`              | Renovar sessão User         | Assistir  | Não  | M02    | V02  | Serializar rotação e negar refresh antigo. Conferir papel novamente.                             |
| H053 | `POST /auth/logout`               | Sair da Gestão              | Protegido | Não  | M02    | V02  | Revogar refresh da gestão e apagar a sessão local, preservando Client.                           |
| H054 | `GET /auth/me`                    | Perfil da Gestão            | Consultar | Não  | M02    | V02  | Revalidar conta e papel no hub, com projeção mínima para IA.                                     |
| H055 | `PATCH /auth/me`                  | Editar celular              | Confirmar | Não  | F01    | V14  | Exigir o titular e confirmar exclusivamente os campos admitidos.                                 |
| H056 | `PATCH /auth/password`            | Trocar senha User           | Protegido | Não  | F01    | V14  | Autenticar titular e invalidar acesso antigo conforme contrato.                                  |
| H057 | `GET /client-access/review`       | Revisão de acesso recebida  | Protegido | Não  | M03    | V05  | Abrir a revisão no MCP sem efeito. Conferir retorno autorizado e a rodada vinculada.             |
| H058 | `GET /client-access/status`       | Estado do link              | Protegido | Não  | M03    | V05  | Nunca expirar uma rodada nova por consultar código antigo.                                       |
| H059 | `POST /client-access/approve`     | Aprovar por link            | Protegido | Não  | M03    | V05  | Disputar com a caixa autenticada na mesma transação de decisão.                                  |
| H060 | `POST /client-access/reject`      | Recusar por link            | Protegido | Não  | M03    | V05  | Exigir código válido da rodada. Rejeitar execução concorrente da decisão oposta.                 |

## Responsável Client · Delegação da persona

| ID   | Operação                                       | Tela ou ação no MCP  | IA        | REST | Tarefa | Caso | Resultado a provar                                                                       |
| ---- | ---------------------------------------------- | -------------------- | --------- | ---- | ------ | ---- | ---------------------------------------------------------------------------------------- |
| H061 | `POST /client-auth/persona-delegations`        | Delegação da persona | Protegido | Sim  | M05    | V07  | Responsável autoriza teto e origem exatos. Não conceder gestão de conta automaticamente. |
| H062 | `POST /client-auth/persona-delegations/verify` | Verificar delegação  | Assistir  | Sim  | M05    | V07  | Indicar vigência sem entregar prova, sessão ou segredos.                                 |
| H063 | `DELETE /client-auth/persona-delegations/{id}` | Revogar delegação    | Confirmar | Sim  | M05    | V07  | Revalidar o responsável e interromper ações derivadas relacionadas.                      |

## Instalação, comandos, dispositivos, eventos e diagnóstico

| ID   | Operação                                               | Tela ou ação no MCP          | IA        | REST | Tarefa | Caso | Resultado a provar                                                                                |
| ---- | ------------------------------------------------------ | ---------------------------- | --------- | ---- | ------ | ---- | ------------------------------------------------------------------------------------------------- |
| H064 | `POST /auth/agent-login`                               | Instalação → Conectar        | Assistir  | Não  | F10    | V15  | Iniciar pareamento, confirmar login da instalação e comprovar o registro do agente separadamente. |
| H065 | `PATCH /agents/{agentId}/profile`                      | Instalação → Perfil          | Confirmar | Não  | F10    | V15  | Conferir identidade Agent e revisão do perfil, distinta da versão da instalação.                  |
| H066 | `POST /agents/commands`                                | Operações do agente          | Assistir  | Sim  | F04    | V16  | Aplicar a matriz RPC abaixo, inclusive capacidade, limites, erro por item e efeitos incertos.     |
| H067 | `POST /client/me/pwa/offline-authorization`            | Dispositivos → Leitura local | Protegido | Não  | F05    | V17  | Selecionar de 1 a 100 IDs aprovados. Mostrar validade de 24 h e restringir a leitura local.       |
| H068 | `GET /client/me/pwa/push-key`                          | Dispositivos → Notificações  | Consultar | Não  | F05    | V17  | Verificar disponibilidade antes de solicitar permissão. Expor somente chave pública.              |
| H069 | `PUT /client/me/pwa/subscriptions/{installationId}`    | Ativar notificações          | Protegido | Não  | F05    | V17  | Consentimento explícito neste navegador. Confirmar inscrição por conta e instalação.              |
| H070 | `DELETE /client/me/pwa/subscriptions/{installationId}` | Desativar notificações       | Protegido | Não  | F05    | V17  | Remover inscrição selecionada e pendências. Repetir remoção sem afetar outro dispositivo.         |
| H071 | `POST /client/me/socket-events`                        | Eventos → Publicar           | Confirmar | Não  | F06    | V18  | Confirmar público, conteúdo e anexos. Mostrar emissão local, sem alegar entrega.                  |
| H072 | `GET /ping`                                            | Diagnóstico → Conectividade  | Consultar | Não  | F04    | V16  | Medir se o hub responde e indicar indisponibilidade sem inferir saúde completa.                   |
| H073 | `GET /metrics`                                         | Diagnóstico → Métricas       | Consultar | Não  | F09    | V11  | Exigir Admin atual. UI protegida para métricas Prometheus e resumo autorizado na IA.              |
| H074 | `GET /health/live`                                     | Diagnóstico → Processo       | Consultar | Não  | F04    | V16  | Separar processo vivo de aptidão para atender.                                                    |
| H075 | `GET /health/redis`                                    | Diagnóstico → Redis          | Consultar | Não  | F04    | V16  | Distinguir módulo sem configuração de falha ou circuito aberto e tratar 503.                      |
| H076 | `GET /health/ready`                                    | Diagnóstico → Prontidão      | Consultar | Não  | F04    | V16  | Indicar se o hub pode atender. Tratar 503 separadamente do ping.                                  |
| H077 | `GET /health`                                          | Diagnóstico → Estado geral   | Consultar | Não  | F04    | V16  | Exibir estado e horário de verificação sem divulgar detalhes internos indevidos.                  |

## Administração global · Diretório, atividade e decisões

| ID   | Operação                                               | Tela ou ação no MCP               | IA        | REST | Tarefa | Caso | Resultado a provar                                                                                                                   |
| ---- | ------------------------------------------------------ | --------------------------------- | --------- | ---- | ------ | ---- | ------------------------------------------------------------------------------------------------------------------------------------ |
| H078 | `GET /admin/activity/audit`                            | Administração → Auditoria         | Consultar | Não  | F09    | V11  | Limitar a consulta a metadados autorizados e omitir o conteúdo dos eventos.                                                          |
| H079 | `GET /admin/activity/devices`                          | Administração → Dispositivos      | Consultar | Não  | F09    | V11  | Listar inscrições de avisos sem expor endereços de entrega ou chaves.                                                                |
| H080 | `GET /admin/directory`                                 | Administração → Diretório         | Consultar | Não  | F09    | V11  | Consultar usuários, clientes, agentes e cadastros pendentes. Aplicar o escopo a filtros, páginas e totais.                           |
| H081 | `POST /admin/activity/devices/{installationId}/revoke` | Administração → Revogar avisos    | Confirmar | Não  | F09    | V11  | Conferir instalação, Client e revisão. Cancelar as entregas pendentes dessa inscrição.                                               |
| H082 | `POST /admin/agents/{agentId}/reactivate`              | Administração → Reativar agente   | Confirmar | Não  | F09    | V11  | Exigir revisão vigente, titular ativo e agente inativo sem sessão. Não restaurar vínculos revogados.                                 |
| H083 | `POST /admin/agents/{agentId}/transfer`                | Administração → Transferir agente | Confirmar | Não  | F09    | V11  | Exigir agente inativo sem sessão e novo titular ativo. Informar a revogação de vínculos e a necessidade de recuperação e reativação. |
| H084 | `POST /admin/registrations/{userId}/decision`          | Administração → Decidir cadastro  | Confirmar | Não  | F09    | V11  | Aprovar ou recusar apenas a pendência vigente. A decisão pelo e-mail e pelo console consome a mesma autorização uma única vez.       |

## Métodos de H066

A ponte REST exige o acesso vigente ao agente, mais as permissões e capacidades de cada método. Para a IA, somar publicação, aprovação e classificação dos dados quando aplicáveis. Preservar o pin de execução anterior. Ver os [pré-requisitos dos comandos](#limites-para-habilitar-os-comandos).

| ID   | Método RPC                    | Tela ou ação no MCP                | IA        | RPC   | Tarefa | Caso | Resultado a provar                                                                                                   |
| ---- | ----------------------------- | ---------------------------------- | --------- | ----- | ------ | ---- | -------------------------------------------------------------------------------------------------------------------- |
| R001 | `agent.getHealth`             | Diagnóstico do agente              | Consultar | 1 e 2 | F04    | V16  | Distinguir retorno do agente da disponibilidade do hub.                                                              |
| R002 | `agent.getProfile`            | Perfil atual                       | Consultar | 1 e 2 | F04    | V16  | Distinguir perfil vivo do catálogo e filtrar dados pessoais.                                                         |
| R003 | `agent.action.run`            | Iniciar ação aprovada              | Confirmar | 1 e 2 | F07    | V19  | Validar ação publicada, entrada autorizada, efeito único e comprovante.                                              |
| R004 | `agent.action.validateRun`    | Validar configuração               | Consultar | 1 e 2 | F07    | V19  | Conferir capacidade e contrato sem iniciar ou aprovar execução.                                                      |
| R005 | `agent.action.cancel`         | Solicitar cancelamento             | Confirmar | 1 e 2 | F07    | V19  | Somente execução autorizada. Separar pedido e cancelamento confirmado.                                               |
| R006 | `agent.action.getExecution`   | Acompanhar execução                | Consultar | 1 e 2 | F07    | V19  | Restringir ID à origem e ao consumidor, sem repetir a ação.                                                          |
| R007 | `agent.action.sendInput`      | Enviar entrada autorizada          | Confirmar | 2     | F07    | V19  | Fixar execução, `message_id` e sequência. Consultar estado antes de qualquer nova intenção.                          |
| R008 | `agent.action.closeInput`     | Encerrar entrada                   | Confirmar | 2     | F07    | V19  | Respeitar revisão e impedir entrada tardia.                                                                          |
| R009 | `agent.action.getInputStatus` | Estado da entrada                  | Consultar | 2     | F07    | V19  | Mostrar progresso e posição confirmada, sem recuperar o conteúdo.                                                    |
| R010 | `agent.action.readIo`         | Saída da ação                      | Consultar | 2     | F07    | V19  | Restringir canal, posição, sequência e bytes. Tratar captura incompleta ou expirada.                                 |
| R011 | `agent.action.listAvailable`  | Ações disponíveis                  | Consultar | 2     | F07    | V19  | Exigir anúncio bilateral do catálogo e filtrar por concessão. Não inferir elegibilidade de I/O.                      |
| R012 | `agent.action.findExecution`  | Conciliar execução                 | Consultar | 2     | F07    | V19  | Localizar pela referência original. Ausência não autoriza repetir.                                                   |
| R013 | `client_token.getPolicy`      | Base → Validar acesso              | Consultar | 1 e 2 | M04    | V06  | Exigir política completa, vigente e banco explícito. IA vê só o diagnóstico.                                         |
| R014 | `sql.describeSource`          | Base → Confirmar identidade        | Consultar | 1 e 2 | M04    | V06  | Validar a prova durável na conexão do agente. Recusar motor divergente.                                              |
| R015 | `sql.describeSchema`          | Conhecimento → Inspecionar         | Consultar | 1 e 2 | F08    | V20  | Restringir metadados ao escopo concedido, sem adoção automática.                                                     |
| R016 | `sql.bulkInsert`              | Importação controlada              | Confirmar | 1 e 2 | F08    | V20  | Exigir garantias de efeito, atomicidade e conciliação. Não repetir após escrita parcial.                             |
| R017 | `sql.cancel`                  | Cancelar consulta                  | Confirmar | 1 e 2 | F08    | V20  | Confirmar capacidade e vínculo da credencial original. Não presumir cancelamento após rotação.                       |
| R018 | `sql.execute`                 | Consultar skill                    | Executar  | 1 e 2 | F08    | V20  | Usar publicação e parâmetros permitidos, com limites, paginação e revalidação.                                       |
| R019 | `sql.executeBatch`            | Executar lote validado             | Executar  | 1 e 2 | F08    | V20  | Validar itens, ordem e limites. Qualquer escrita exige o fluxo de operação aprovada e garantias para o lote inteiro. |
| R020 | `sql.operation.execute`       | Executar preparação aprovada       | Executar  | 1 e 2 | F08    | V20  | Exigir aprovação Client aplicável, identidade, fingerprint e consumo único.                                          |
| R021 | `sql.operation.get`           | Consultar comprovante              | Consultar | 1 e 2 | F08    | V20  | Restringir journal à operação autorizada, inclusive com desfecho incerto.                                            |
| R022 | `sql.operation.cancel`        | Solicitar cancelamento de operação | Confirmar | 1 e 2 | F08    | V20  | Distinguir solicitação de rollback confirmado sem reexecução.                                                        |
| R023 | `rpc.discover`                | Capacidades da instalação          | Consultar | 1 e 2 | F04    | V16  | Negociar versões por sessão viva e só exibir métodos autorizados.                                                    |

### Limites para habilitar os comandos

- **Disponibilidade.** O [contrato de transporte do hub](https://github.com/cesar-carlos/plug_server/blob/2ec5682aa65ccde821df40ceacd883c9e238feb3/src/shared/constants/agent_transport_contract.ts) condiciona o anúncio de I/O interativa e catálogo a `ENABLE_ACTION_IO_HOMOLOGATION`. A [ponte REST](https://github.com/cesar-carlos/plug_server/blob/2ec5682aa65ccde821df40ceacd883c9e238feb3/docs/api/api_rest_bridge.md) restringe esse fluxo à homologação autorizada. Exigir adesão local, negociação bilateral de `agentActions.io` v1 e credencial local com escopos próprios. O catálogo requer também `catalogVersion: 1`. Não ligar a opção no test-server ou em produção por este plano. Confirmar separadamente ações sem I/O.
- **Identidade.** Em F07, registrar a associação entre pessoa autorizada, consumidor MCP, concessão, conta, agente, ação publicada, execução e chave da intenção. Credenciais de ações exigem autorização própria. Não presumir que o token técnico de uma base autoriza ações. Dois consumidores do mesmo Client não compartilham saída, entrada, histórico, cancelamento ou conciliação. Revalidar também depois de espera longa.
- **Entrada e saída.** Fixar `message_id` e sequência de cada mensagem. Consultar o estado da entrada se a confirmação se perder. Ler a saída por sequência e posição, respeitando limites e expiração. Distinguir término do processo de fim da captura. Só declarar saída integral após o evento `completed`, `output_complete` verdadeiro e ausência de lacuna. Não concluir pelo código de saída ou `terminal` isolado.
- **SQL.** A opção de transação do lote não substitui o fluxo de aprovação. Em R019, começar por consultas publicadas com limites por item e total. Se houver escrita, exigir contrato versionado de ponta a ponta que vincule a aprovação Client ao lote exato, com identidade na conexão executora, consumo único, atomicidade e comprovante consultável. Até lá, recusar o lote inteiro, registrar a variante pendente e oferecer o fluxo de operação aprovado como ação separada. Nunca decompor nem reenviar um lote por conta própria. Em R016, exigir atomicidade comprovada, identidade na conexão executora e controle de repetição. Parallel/BCP pode deixar escrita parcial. Se faltar garantia, sinalizar indisponibilidade e manter o item aberto. R017 depende do suporte ao cancelamento e, com autorização por token ativa, da mesma credencial que iniciou o trabalho. Troca de credencial não autoriza reaproveitar o segredo anterior nem repetir a consulta.

**Variações de transporte.** Cobrir comando único, lote permitido pelo contrato, correlação por ID, notificações admitidas, paginação, compressão negociada, limites de tempo e tamanho, resultados parciais e erro RPC mesmo com HTTP 200. Recusar notificações e lotes que impeçam comprovar efeitos. Uma resposta 202 de transporte não comprova execução. Não oferecer entrada genérica de URL, SQL, shell, RPC ou credenciais.

**Paridade de recursos.** Mapear filtros, limites, exportações permitidas, carregamento de arquivos, exclusões com corpo e respostas sem corpo por versão. Validar a operação pelos schemas e pelos controladores, inclusive nas rotas públicas e nas que retornam HTML. Os casos de cada ID devem cobrir as variações onde elas existem. Uma implementação pode agrupar rotas na mesma tela, preservando todas as ações e diferenças de autoridade.
