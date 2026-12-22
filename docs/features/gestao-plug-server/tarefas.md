# Tarefas para implementação em paralelo

[Plano](../gestao-plug-server.md) · [Mapa da API](api.md) · [Contratos](contratos.md) · [Validação](validacao.md)

Use uma tarefa por agente de implementação. **Comece por P00** para fixar interfaces, exemplos e donos dos arquivos comuns. Seis frentes podem iniciar em seguida. Reutilizar agentes conforme as dependências forem concluídas.

## Como distribuir o trabalho

1. O coordenador registra em um quadro externo ou em uma única cópia controlada desta tabela o ID, responsável, estado, revisão de entrada, resultado e impedimentos. Os demais agentes devolvem evidência por tarefa. Evitar que todos editem o mesmo arquivo.
2. Cada agente lê `AGENTS.md` e as regras do repositório que vai alterar, este plano, as linhas da sua tarefa no mapa e os cenários de validação. Conferir a revisão real. Identificar contratos alterados desde a análise. Não sobrescrever mudanças de terceiros.
3. Respeitar as dependências da tabela. Antecipar protótipos e testes com exemplos congelados é possível. Só marcar a integração após testar os componentes reais correspondentes. Um simulador não comprova o contrato remoto.
4. Entregar implementação, testes positivos e negativos, regressão específica por falha, schemas, instruções, documentação e regras afetadas. Alterações em arquivos comuns são encaminhadas ao responsável de integração. Falha de contrato retorna ao responsável por ele e aos consumidores afetados.
5. Usar bases, portas, diretórios de saída e serviços descartáveis separados. Não compartilhar banco de teste com agentes simultâneos. Para isolar um agente em um worktree do MCP, seguir o [fluxo Git do projeto](../../../.cursor/rules/git_workflow.mdc) e executar os comandos a partir da raiz desse worktree. Não criar branches, publicar ou alterar outros projetos por inferência deste plano. O trabalho em cada projeto depende do acesso e escopo atribuídos ao agente.

### Instrução para entregar a um agente

> Assuma a tarefa `<ID>` do plano `docs/features/gestao-plug-server.md` do `plug_mcp`. Na pasta `docs/features/gestao-plug-server/`, leia o cartão em `tarefas.md`, as linhas da tarefa em `api.md` e os cenários de `validacao.md`. Consulte `contratos.md` e as regras locais. Confira revisões, dependências e arquivos reservados. Trabalhe só no escopo atribuído. Implemente, teste e devolva as evidências indicadas na seção final. Se faltar uma capacidade externa, identifique o responsável e mantenha o caso aberto. Não faça commit, push ou deploy sem solicitação explícita.

Substituir `<ID>` pelo código da tarefa e indicar as revisões e repositórios atribuídos. Os IDs de tarefa usam dois dígitos, como `H01`. Os de operação usam três, como `H001`. Tarefas transversais podem ter somente cenários V e nenhum ID próprio de operação.

## Dependências obrigatórias

A coluna **Depende de** lista pré-requisitos diretos para integrar o módulo. A **prova mínima** é a parte do cenário aplicável à tarefa. Quem implementa uma tela pode validá-la com os exemplos de P00 enquanto o serviço está em construção. A integração exige refazer o caminho completo nos serviços reais. Os IDs de cenário vêm da [matriz de testes](validacao.md) e as operações do [inventário](api.md).

| ID  | Entrega                                          | Repositório principal         | Depende de                             | Prova mínima                      |
| --- | ------------------------------------------------ | ----------------------------- | -------------------------------------- | --------------------------------- |
| P00 | Contratos, exemplos e divisão de arquivos        | Hub e MCP                     | —                                      | V01                               |
| H01 | Modelo Prisma, papel atual e fronteira de gestão | Hub                           | P00                                    | V02, V03, V22                     |
| M01 | Persistência, isolamento e cofre                 | MCP                           | P00                                    | V10, V13, V23                     |
| M02 | Sessões web e transporte por perfil              | MCP                           | P00                                    | V02, V25                          |
| W01 | Entrada e caixas de solicitações                 | MCP web                       | P00                                    | V02, V04, V05, V12                |
| W02 | Assistente de conexão da base                    | MCP web                       | P00                                    | V06, V12, V24                     |
| Q01 | Ambiente integrado e falhas controladas          | Hub e MCP, testes             | P00                                    | V01, V04, V05, V22                |
| H02 | Pedidos, decisões e conciliação                  | Hub                           | H01                                    | V04, V05, V22                     |
| H03 | Concessões e projeções delegadas                 | Hub                           | H02                                    | V03, V07, V22                     |
| M03 | Serviço de pedidos e decisões no console         | MCP                           | H02, M02                               | V03, V04, V05                     |
| M04 | Prova da conta, prévia e cadastro                | MCP                           | M01, M02                               | V06, V10, V22, V24                |
| M05 | Vínculos e permissões da persona                 | MCP                           | M01, M02                               | V03, V07, V23                     |
| M06 | Conexão administrativa e OAuth                   | MCP                           | M01, M02                               | V02, V08, V23                     |
| I01 | Integrar a conexão pelo navegador                | Hub e MCP                     | M03, M04, W01, W02, Q01                | V02 a V06, V12, V22, V24, V25     |
| T01 | Ferramentas da persona                           | MCP                           | H03, M03, M04, M05                     | V03, V07, V09, V24                |
| T02 | Ferramentas do proprietário                      | MCP                           | H03, M03, M06                          | V07, V08, V09                     |
| W03 | Permissões, consentimento e gestão de tokens     | MCP web                       | M05, M06                               | V03, V07, V08, V12, V23, V25      |
| I02 | Integrar UI e IA nos dois sentidos               | Hub e MCP                     | I01, T01, T02, W03                     | I01, V01, V07 a V09, V13, V23     |
| F01 | Contas, clientes, perfil e e-mail                | Hub e MCP                     | I01, H03, M05, M06                     | V02, V05, V14, V22, V25           |
| F02 | Vínculos, revogações e manutenção de bases       | Hub e MCP                     | I01, H03, M05, M06                     | V03, V06, V10, V22                |
| F03 | Catálogo e agentes do proprietário               | Hub e MCP                     | I01, H03, M06                          | V26                               |
| F04 | Diagnóstico, comandos e capacidades              | Hub e MCP                     | I01, H03, M05, M06                     | V16                               |
| F05 | Dispositivos, leitura local e notificações       | Hub e MCP                     | I01, H03, M05                          | V12, V17                          |
| F06 | Eventos e anexos                                 | Hub e MCP                     | I01, H03, M05                          | V09, V18, V25                     |
| F07 | Ações autorizadas da instalação                  | Hub e MCP, interface do Agent | F04, I02                               | V09, V16, V19                     |
| F08 | Consultas, lotes e operações SQL                 | Hub e MCP, interface do Agent | F04, I02                               | V10, V16, V20                     |
| F09 | Administração global e métricas                  | Hub e MCP                     | F03, F04, I02                          | V03, V08, V11, V22, V26           |
| F10 | Pareamento, perfil e recuperação da instalação   | Hub e MCP, interface do Agent | F03, I02                               | V15                               |
| I03 | Fechar cobertura e ensaiar atualização e retorno | Hub e MCP                     | F01, F02, F05, F06, F07, F08, F09, F10 | V01 a V26 e todas as linhas H e R |

**Exemplo com quatro agentes após P00.** Começar por H01, M01, M02 e Q01. Aproveitar a primeira vaga para W01 e a próxima para W02. H02 pode iniciar assim que H01 entregar. Liberar M03 quando H02 e M02 terminarem. H03 pode avançar em paralelo com M03. Continuar pela tabela, sem exigir autorização para cada etapa deste plano dentro do escopo já atribuído.

### Como liberar uma dependência

- **Módulo pronto** significa que a interface combinada, testes locais e arquivos do responsável estão entregues. Registrar revisão, nomes dos casos, dados sintéticos utilizados e pendências. Não confundir com validação ponta a ponta. Reabrir os consumidores se a interface mudar.
- **Integração pronta** exige executar a sequência na [etapa correspondente](validacao.md#prova-por-etapa) com os módulos reais. Não exigir que H02 conclua as telas, que F04 valide todos os comandos de F07 e F08 ou que F03 recupere uma instalação antes de F09.
- **Dependência externa** não bloqueia frentes que não a usam. Por exemplo, F03 entrega catálogo e lista de agentes para F09. F10 responde pelo pareamento e recuperação em conjunto com o agente local. O ensaio Windows adiado fica registrado em F10 e impede declarar o escopo integral validado, sem impedir o ensaio de F09.
- **Mudança de contrato** exige registrar a nova revisão e os módulos afetados em P00. Revalidar esses módulos e suas integrações. Integrar alterações de arquivos comuns na ordem combinada, sem exigir o término de todas as frentes.

## Quem altera os arquivos compartilhados

| Responsável               | Área reservada                                                                                                                                      | Como receber contribuições                                                                                                                                                              |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P00 e integrador da etapa | Contratos gerados e suas referências, composição da aplicação, roteadores centrais, CI, manifests, índices, instruções e documentação comuns        | Cada tarefa fornece um módulo, o ponto de registro e um teste. Integrar de forma serial. P00 fixa interfaces e exemplos. O pin final só entra depois da revisão dos bytes reais no hub. |
| H01                       | `prisma/schema.prisma`, `prisma/migrations/` e interfaces compartilhadas de persistência do hub                                                     | H02, H03 e demais frentes propõem campos e invariantes. H01 incorpora e valida as migrações em ordem.                                                                                   |
| M01                       | `migrations/persona-v2/`, tipos compartilhados das portas, composição do repositório, inventário do cofre e manutenção                              | M04, M05 e M06 entregam adaptadores separados. M01 integra com `repository.ts`, `security.ts` e a rotação.                                                                              |
| H02                       | Todos os escritores de pedidos, inclusive expiração, e-mail e API antiga                                                                            | F01 e F02 reutilizam a transação de H02 para qualquer alteração de pedido. Não criar caminho paralelo.                                                                                  |
| M02                       | Middleware web, sessões e rotas por perfil. Separar limites para tokens, formulários e uploads.                                                     | M03 a M06 e frentes F entregam registros de rotas específicos. P00 coordena a montagem final de `persona-v2-admin.ts` e `compose-persona-v2.ts`.                                        |
| W01                       | Entrada, navegação, registro em `PersonaConsole.vue` e estilos globais                                                                              | W02 cuida do assistente e W03 das permissões. Cada frente F entrega componentes e estilos locais. W01 recebe os pontos de montagem, sem copiar páginas de login.                        |
| M05, M06 e T01            | M05 detém autorização e OAuth da persona. M06 implementa gestão em módulos próprios. T01 integra as mudanças de `setup.ts` e `persona-v2-setup.ts`. | M04 fornece a verificação e a prévia. W02 consome o serviço pelo console. T01 reusa os mesmos casos no link da IA. T02 entrega o módulo separado de gestão.                             |
| Q01 e integrador da etapa | Fixtures comuns, configuração de ensaios, registro de cobertura e execução combinada                                                                | Cada agente mantém os testes específicos no seu módulo. Q01 coordena cenários entre projetos e evita colisão de recursos.                                                               |

Após entregar a interface inicial, o responsável integra as contribuições necessárias ou transfere explicitamente a responsabilidade ao integrador. A reserva de arquivo não obriga o mesmo agente a permanecer ativo durante todo o projeto.

## Cartões de trabalho da primeira entrega

### P00 — Contratos e exemplos

- Confirmar a [referência do inventário](api.md) e a [fronteira de cada perfil](contratos.md). Derivar do mapa uma representação legível por máquina, sem manter duas matrizes manuais. Incluir exemplos de solicitação, decisão, tentativa, credenciais ausentes, falha, paginação e sessão trocada.
- No hub, partir de `scripts/generate-plug-mcp-contract.ts` e `tests/integration/openapi_route_coverage.integration.test.ts`. No MCP, preservar `scripts/check-training-base.ts`. Criar verificador independente da gestão. Combinar versões, prefixos, nomes de módulos, acionamento condicional e compatibilidade com o cliente anterior.
- Entregar as interfaces e os exemplos a seguir para iniciar o trabalho em paralelo. Os testes podem usar dados locais até a integração. A referência de CI definitiva requer contrato e commit reais revisados no hub.

| Interface mínima para iniciar        | Fornecedor     | Consumidores iniciais | Exemplos compartilhados                                                                                  |
| ------------------------------------ | -------------- | --------------------- | -------------------------------------------------------------------------------------------------------- |
| Sessão e conta                       | M02 com H01    | W01, W02, M03         | Client próprio e adicional, User sem persona, papel perdido, refresh já consumido.                       |
| Acesso, decisão e comprovante no hub | H02            | M03, M04, Q01         | Ausência, pendência, espera por reenvio, decisão concorrente, vínculo removido, 403 e resposta perdida.  |
| Prévia e resultado da fonte          | M04 com M01    | W02, T01, Q01         | Conta divergente, seleção aprovada, identidade distinta, duplicidade, gravação confirmada sem resposta.  |
| Autorizações e consentimento         | H03, M05 e M06 | W03, T01, T02         | Permissões por vínculo e agente, seleção vazia, titular sem persona, revogação em outra instância.       |
| Capacidades, dados e erros           | P00 com Q01    | Todas as frentes      | Campos permitidos por perfil, código de suporte, versão ausente, limite excedido e recurso indisponível. |

### H01 — Controle de autoridade no hub

- Revisar `src/application/services/auth.service.ts`, `agent_access.service.ts`, `src/presentation/http/middlewares/auth.middleware.ts` e repositórios de User e Client. Separar gestor do cadastro e proprietário do agente. Revalidar o papel e o vínculo na fonte autoritativa também entre réplicas com caches aquecidos.
- Preparar revisões de conta e de rodada, histórico mínimo para reativação, tentativas, notificações, concessões e revogações. Definir unicidade, ordem de locks, expiração, limpeza e FKs. Incluir bloqueio e perda de papel nos escritores de autoridade desde H01. F01 e F09 consomem essas garantias. Testar Prisma e simulações de memória separadamente.
- Provar que token antigo de Admin perde o alcance global e que nenhuma prova de gestão entra no canal de dados.

### M01 — Persistência e cofre v2

- Projetar migrações aditivas separando a parte necessária à etapa 2 e as concessões duráveis da etapa 3. Incluir Client da fonte, prévias e comprovantes, vínculos versionados, tokens, consentimentos e auditoria independente de User.
- Revisar `src/infrastructure/persistence/persona-v2/`, `vault-keyring.ts` e `vault-rotation.ts`. Proteger cifras temporárias e persistentes com rotação e limpeza. Planejar armazenamento separado para gestão, compatível com os leitores estritos de versões anteriores. Comprovantes de tentativa não devem impedir exclusão local elegível.
- Provar atomicidade local, isolamento entre perfis, rotação, falha de chave, limpeza segura e compatibilidade com a versão anterior. Classificar cada instrução de migração antes de propor uma atualização online.

### M02 — Sessões e transporte HTTP

- Preservar `PersonaAdministration.login`, `validateSession` e `MemoryAdministrativeSessions` para Client. Adicionar sessão independente de User, conta adicional sem troca do responsável e adaptador REST de gestão sem encaminhamento genérico.
- Implementar login, perfil, renovação, saída e expiração por identidade, inclusive conta adicional. Estender a porta de sessão que hoje expõe só o access. Tratar 204 sem refresh e rotação simultânea. Aplicar limites por rota e respostas de falha seguras. Preservar `supportId`.
- Cobrir os IDs do mapa atribuídos a M02, duas sessões no mesmo navegador, reinício, requisição tardia, logout sem prova e origem cruzada.

### W01 — Entrada, perfil e caixas

- Em `web/src/persona-v2/`, integrar escolha de perfil, contas adicionais, entrada sem persona, agentes, pedidos e decisão protegida. Mostrar em nome de quem a pessoa está agindo. Distinguir a caixa autenticada dos links de e-mail H057 a H060. Usar os contratos de M02 e M03.
- Em pedidos, exibir a conta solicitante e o agente, situação, prazo, filtros, ação permitida, confirmação e retorno. Vincular estados intermediários a um identificador de tentativa. Retomar após novo login.
- Entregar componentes, testes de teclado, layout móvel, mensagens de falha e navegação entre perfis. Ocultar funções ainda indisponíveis sem quebrar o console atual.

### W02 — Assistente de conexão

- Trabalhar em `SourceRegistrationForm.vue`, `use-console-sources.ts`, `source-form.ts` e componentes locais. Receber contexto de W01 por uma interface combinada em P00. Reutilizar o cadastro atual em modo compatível.
- Integrar a seleção, o pedido de W01, a retomada, a entrada protegida, a prévia e a abertura da fonte salva. Não exigir copiar o ID selecionado. Tratar dois titulares em sessões separadas. Limpar credenciais e descartar respostas antigas na troca de contexto.
- Validar os estados da [simulação](simulacao.html), a recuperação por tentativa após recarga, o caminho de duplicidade e duas bases distintas no mesmo agente.

### Q01 — Ambiente e teste entre serviços

- Reutilizar `tests/integration/client_agents.integration.test.ts` no hub e ampliar `tests/helpers/persona-v2-browser-server.ts` no MCP. O comportamento simulado sempre aprovado é insuficiente para testar decisões.
- Disponibilizar dois perfis de navegador, titulares distintos, captura local de e-mail, PostgreSQL descartável por serviço, duas réplicas do hub para revogações, MCP real e agente controlável. Preparar barreiras depois da seleção de vencidos, antes do envio, na decisão e antes da entrega. Não usar contas ou bancos operacionais.
- Entregar fixtures reproduzíveis, catálogo de falhas, casos negativos por perfil e relatório de diferenças entre inventário, testes e resultados.

### H02 — Concorrência em todo o ciclo do pedido

- Inspecionar `client_agent_access_request.service.ts`, `client_agent_access_decision.service.ts`, `agent_data_maintenance.service.ts`, `prisma_pending_client_agent_access.writer.ts`, `prisma_client_agent_access_approval_txn.ts` e `prisma_client_agent_access_request.repository.ts`. Incluir a rotina de expiração em lote, reabertura, reenvio, links públicos e revogação.
- Implementar leitura oficial do par, rodada, tentativa e decisão versionada desde a etapa web. Proteger o caminho anterior que só recebe um ID. Atualizar a pendência e excluir o código apenas se corresponderem à mesma rodada vencida. Oferecer o retorno protegido dos links H057 a H060 a M03 e W01.
- Provar uma decisão e uma intenção de notificação por transição. Cobrir link antigo contra rodada nova, decisão oposta simultânea, perda de resposta e troca de proprietário.

### H03 — Autorizações de gestão

- Implementar concessões novas para Client e User, confirmação de origem e projeções delegadas dos recursos. Separar consulta, envio limitado, envio a ID novo, reenvio e preparação de ações. Usar o núcleo de H02 para solicitações. Bloquear decisão por credencial delegada.
- Revalidar em cada uso a conta, situação, papel, credenciais, escopo, vínculo, prazo e recurso atual. Restringir filtros, detalhes, paginação e totais antes da resposta.
- Cobrir suspensão, revogação definitiva e nova autorização sem restaurar permissões anteriores.

### M03 — Pedidos pelo console

- Criar casos de uso compartilhados em `src/application/persona-v2/` e registro HTTP separado para o console e a revisão por link. Usar a versão de H02 para pedido, reenvio, decisão e consulta. Interpretar os cinco conjuntos da resposta de acesso, sem duplicar totais nem transformar indisponibilidade em nova solicitação.
- Disponibilizar os dados para W01 e W02 e uma interface tipada para T01 e T02. Tratar filtros, limite de envio, pendência, conflito, incerteza e leitura após resposta perdida.
- Provar que uma pesquisa paginada incompleta não é interpretada como ausência do pedido e que nenhum retry automático produz outro efeito.

### M04 — Identidade da fonte e cadastro

- Ampliar `src/infrastructure/plug-server/persona-source-verifier.ts`, `src/application/persona-v2/administration.ts` e `source-registration.ts` conforme [cadastro e manutenção](contratos.md#cadastro-e-manutenção-de-fontes). Reutilizar o mecanismo de confirmação do navegador e as portas fornecidas por M01.
- Vincular Client real, identidade física, credencial e contexto à revisão. Verificar o Client no novo login de `SourceTokenManager` antes de admitir o JWT em cache. Integrar a retomada entre titulares. Consumir a tentativa e gravar fonte, credencial, auditoria e comprovante uma única vez.
- Oferecer consulta do resultado local após perda de resposta. Testar conta errada com credencial válida, login técnico tardio, revogação entre etapas, duplicidade simultânea e preservação de fontes e treinamentos anteriores.

### M05 — Permissões e vínculos da persona

- Revisar `permissions-schema.ts`, `authorization.ts`, `token-issuance.ts`, `administrative-authorization.ts`, `delegated-tokens.ts`, `owner-delegation.ts` e `oauth.ts` da persona. Aplicar interseção por vínculo. Evitar cópia implícita de permissões para o consentimento. Uma nova ação de gestão não cabe automaticamente nas cinco permissões atuais.
- Cobrir emissão, edição, delegação, rotação, consentimento reduzido e revogação em todas as representações. Garantir que um token possa iniciar o fluxo antes da primeira fonte sem dar acesso a dados.
- Provar que permissão ausente equivale a zero, filhos não ampliam escopo e a perda de um vínculo preserva as outras contas.

### M06 — Credencial e OAuth de gestão

- Implementar ciclo de token administrativo, consentimento, revogação e auditoria independentes. Usar os módulos de OAuth atuais como referência. Isolar roteador, recurso, emissor e descoberta, em coordenação com P00.
- Conferir `scripts/homologation/persona-https.ts` e clientes atuais. Adicionar provas próprias para a descoberta da gestão, preservando as verificações exatas da persona.
- Provar titular sem persona, token cruzado, callback incorreto, escopo reduzido, refresh repetido, perda de papel e revogação individual.

### T01 — Ferramentas Client

- Integrar ferramentas da persona em módulo próprio. A entrada atual de `iniciar_cadastro_fonte` aceita um objeto vazio. Admitir referência opcional, validada pelo servidor. Integrar `setup.ts` e a página `/app/setup/:code`, com alvo vinculado, prévia, confirmação, consumo único e consulta do resultado. Preservar o formulário e a chamada anteriores sem vínculo.
- Revalidar na descoberta, chamada, confirmação e entrega. A IA identifica a conta, explica a pendência e oferece o passo permitido sem coletar credenciais. Manter o limite de um agente por intenção na conversa.
- Entregar schemas, exemplos, testes de resposta, guias e mudanças de pacote da persona para integração. Provar que a fonte criada não aparece sem concessão.

### T02 — Ferramentas do proprietário

- Criar catálogo de gestão separado. Na primeira entrega, listar solicitações recebidas e preparar a decisão. F01, F02 e F03 acrescentam clientes, vínculos e catálogo nas etapas seguintes. Revalidar revisão e proprietário no POST humano. Bloquear qualquer chamada direta que tente aprovar na tool.
- Entregar instruções, testes de descoberta, pacote de gestão e projeções mínimas. Não compartilhar ferramentas de persona ou SQL.
- Provar que uma revisão aberta por outro User ou após reabertura não altera o pedido.

### W03 — Edição de permissões e consentimento

- Trabalhar em `AccessWorkspace.vue`, formulários por vínculo e telas próprias de conexões de gestão. Distinguir autorizar conta, emitir token e conceder acesso a fontes. Expor a origem, ações, restrições, validade e consequências da edição.
- Mostrar o escopo efetivo antes de confirmar e ao reduzir um consentimento. Testar submissão com conta desmarcada ou campo omitido. Começar sem novas permissões, inclusive para Admin. Avisar sobre invalidação de OAuth e permitir revogar uma conexão.
- Provar emissão, rotação e perda da resposta com segredo exibido uma única vez, além de isolamento de contas e sessões.

## Frentes de cobertura integral

Cada frente inclui uma fatia funcional completa do [mapa](api.md), com tela própria, fluxo da IA, autorização, integração, documentação e testes. Separar trabalho interno entre projetos pelos contratos de P00. Os IDs vinculam as linhas exatas à entrega.

| ID  | Implementação e fronteira de edição                                                                                                                                                                                   | Critério de saída                                                                                                                                                                                         |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F01 | Módulos de conta e cadastro. Usar as rotas `client_auth`, `auth` e `user_clients` do hub. Tratar os links de e-mail no MCP, perfis, foto, celular, senha, bloqueio e recuperação efetivamente disponíveis por perfil. | Todos os fluxos públicos e autenticados atribuídos a F01 funcionam sem painel externo. Códigos são de uso único e cadastro não concede acesso ao agente.                                                  |
| F02 | Módulos de acesso e manutenção. Distinguir saída, revogação, credencial do hub e manutenção da fonte. Submeter mudanças nos escritores a H02 e na verificação a M04.                                                  | Impacto visível por base, lote sem reenvio, troca da credencial correta, exclusão restrita e treino preservado.                                                                                           |
| F03 | Módulos de catálogo, agentes próprios, conectados e detalhe. Fornecer a F09 os filtros e projeções e a F10 a seleção do original com versões distintas.                                                               | Testar separação entre proprietário e Admin, totais por escopo, conta alheia e conexão observada em outra réplica. O catálogo é validável sem reinstalar o agente.                                        |
| F04 | Módulos de capacidades e diagnóstico. Implementar a base de transporte tipado de H066, descoberta, saúde, perfil e cenários de erro por item. F07 e F08 fornecem os adaptadores especializados.                       | Cada versão é negociada. Distinguir processo, prontidão, Redis, agente e política. Fechar H066 somente com todas as linhas RPC em I03.                                                                    |
| F05 | Módulos de dispositivos e notificações. Tratar inscrição, permissão negada, desinscrição, conta trocada, leitura local limitada e expiração. Revisar armazenamento antes de introduzir service worker.                | Falha de push preserva o console. Dispositivo não recebe notificações de outra conta. Autorização local não habilita tráfego nem efeitos.                                                                 |
| F06 | Módulo de eventos via REST. Incluir JSON e multipart, limites, prévia de audiência, classificação, confirmação e deduplicação.                                                                                        | Testar sem assinante, com vários inscritos e em mais de uma instância. Informar a emissão efetivamente comprovada.                                                                                        |
| F07 | Módulo de ações da instalação. Entregar catálogo autorizado, validação, execução, acompanhamento, entrada, saída, cancelamento e conciliação.                                                                         | Cada método de ação tem teste por identidade, efeito e limite. A falta de garantia de execução segura mantém a linha pendente.                                                                            |
| F08 | Módulos de inspeção, consulta e operação. Cobrir lotes, importação, cancelamento e comprovantes com publicações e política existentes. Contratar extensão quando faltar proteção.                                     | Testes de cada método e variante, sem SQL livre no chat nem reenvio em resultado incerto. Não certificar motores reais com simulação.                                                                     |
| F09 | Administração global. Usar o catálogo de F03, diagnóstico de F04 e histórico de H01. Conferir no hub o estado de origem do bloqueio e o papel atual do autor.                                                         | Dois tokens do mesmo Admin têm alcances distintos. Reativação sem aprovação prévia comprovada é recusada. Mudança de papel invalida a revisão pendente.                                                   |
| F10 | Instalação e perfil. Integrar H024, H064 e H065 conforme o [procedimento de recuperação](contratos.md#recuperação-da-instalação). Coordenar com o responsável do `plug_agente` se faltar a interface.                 | Comprovar registro, versão de perfil, rotação e limpeza condicional separadamente. Preservar as chaves na instalação. Marcar explicitamente o que depende do Windows ou de cooperação ainda indisponível. |

## Integrações e entrega do agente

- **I01** reúne a UI e os serviços web com autenticação, pedido, decisão, prévia e gravação reais em ambiente isolado. Usar contas ativas no caminho de sucesso. Se o Client ainda estiver pendente, explicar o bloqueio. O cadastro completo de contas novas é entregue em F01. O agente de banco pode ser simulado se identificado no relatório. Corrigir falhas antes de declarar o fluxo web validado.
- **I02** incorpora as duas conexões de IA, links e consentimentos. Verificar os cenários iniciais nas duas direções, revisar os pacotes e preservar a descoberta existente. Essa etapa encerra a primeira entrega funcional.
- **I03** reconcilia contratos, mapa e evidências, testa atualização e retorno, verifica cada capacidade externa e registra impedimentos. Relatar separadamente cobertura implementada, validada em isolamento e dependente de ambiente real. A integração não autoriza publicação.

Ao devolver uma tarefa, informar ID, revisões, arquivos sob sua responsabilidade, interfaces entregues, IDs H/R e V cobertos, comandos e resultados, simulações, riscos, dependências pendentes e próxima tarefa liberada. Se a tarefa continuar bloqueada, indicar o contrato ou ambiente necessário e manter o estado aberto.
