# Gestão do plug_server no console e na IA do plug_mcp

O usuário deve conseguir administrar todos os recursos da API do `plug_server` pelo `plug_mcp`, sem abrir um segundo painel de administração. A primeira entrega conecta uma base de ponta a ponta. A entrega completa exige evidência de **cada operação HTTP e de cada método RPC**. Um item sem suporte ainda é uma pendência, mesmo que o botão já exista.

Para dar continuidade ao trabalho, use o [índice de implementação por tarefa](gestao-plug-server/README.md).
Antes de distribuir trabalho, confirme a [integração local e as lacunas de validação](gestao-plug-server/progresso.md#consolidação-local-de-24-de-dezembro-de-2026).
Este plano descreve o escopo desejado. Os contratos e pontos de entrada das fichas identificam o que já foi implementado. Nenhum deles autoriza publicação.

## Onde começar

| Documento                                                       | Uso                                                                                                                                   |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| [Tarefas e dependências](gestao-plug-server/tarefas.md)         | Distribuir trabalho em paralelo, coordenar arquivos comuns e integrar os resultados. Conferir o acordo de `P00` se a interface mudar. |
| [Progresso da orquestração](gestao-plug-server/progresso.md)    | Quadro único de estado, evidências e revisões. Só o coordenador atualiza.                                                             |
| [Mapa da API e dos comandos](gestao-plug-server/api.md)         | Localizar a operação, a tela, a participação da IA, o responsável e o resultado a provar.                                             |
| [Contratos e fluxos](gestao-plug-server/contratos.md)           | Conferir identidade, autorizações, estados, gravações, armazenamento e compatibilidade.                                               |
| [Validação e ativação](gestao-plug-server/validacao.md)         | Planejar testes isolados, conferir cobertura e preparar a reversão.                                                                   |
| [Interfaces P00](gestao-plug-server/interfaces.md)              | Tipos, exemplos, inventário gerado e pontos de registro das frentes da onda 1.                                                        |
| [Simulação local da conexão](gestao-plug-server/simulacao.html) | Explorar aprovação, espera, conta errada, revogação, perda de resposta e cadastro existente, sem acesso à rede.                       |

Confira as [orientações globais](../../AGENTS.md) e as regras do repositório afetado.
Use apenas as linhas do inventário, os contratos e os cenários aplicáveis à mudança.
Se o comportamento divergir do contrato, registre a diferença antes de habilitar a capacidade.

As interfaces iniciais de `P00` já foram definidas. Confira a [dependência da tarefa](gestao-plug-server/tarefas.md#dependências-obrigatórias) antes de retomar uma pendência. A validação de navegador em `I01`, a continuidade pela IA em `I02` e o fechamento de cobertura em `I03` exigem evidências distintas.

## Decisões de produto

- **Uma interface para todos os recursos.** Reunir os fluxos no console. Na conversa, permitir consultas e solicitações autorizadas, preparação de ações e continuidade em uma tela protegida. Cada recurso deve ter uma tarefa útil na UI e uma forma segura de acesso ou orientação pela IA.
- **Entradas independentes.** O usuário escolhe **Cliente** ou **Gestão do servidor** no login. O proprietário entra com conta User, mesmo sem Client ou persona. Admin é um papel confirmado pelo hub nessa segunda entrada.
- **Várias contas Client no mesmo token.** Cada titular autoriza seu vínculo. O responsável da persona decide quais contas, ações e agentes cada token pode usar. A permissão para solicitar novos IDs é independente por conta. Uma conta nunca substitui outra automaticamente.
- **IA do proprietário.** Uma conexão administrativa própria permite gerir agentes e clientes sem criar uma persona. O administrador pode conceder consultas e preparação de mudanças globais por token. A conexão administrativa não executa SQL nem lê os dados de negócio de personas.
- **Confirmação humana.** Pedidos de acesso podem ser enviados diretamente pela IA autorizada. Aprovar, recusar, revogar, mudar privilégios ou produzir outros efeitos sensíveis exige confirmação humana no navegador pelo perfil habilitado. Segredos ficam fora da conversa.
- **Uma credencial por base.** O usuário informa o token técnico uma vez, no formulário protegido de cada cadastro. O MCP o guarda cifrado por fonte. O token do vínculo Client–agente salvo no hub é outro recurso. Manter seu gerenciamento separado.
- **Preservar treinamento.** Rotação válida na mesma base mantém o cadastro e o treinamento. Mudanças de versão podem suspender publicações para revisão. Revogar a gestão de uma conta interrompe apenas as ações desse vínculo. Revogar o acesso ao agente impede o uso da base correspondente. Substituição cria outra fonte sem transferir treinamento. Exclusão local mantém as restrições existentes.

## Primeira entrega em uso

A Matriz administra uma persona e a Filial Sul usa a base Vendas. As duas contas Client já estão ativas. Os agentes têm nomes parecidos. O agente de Vendas já está instalado e a credencial técnica foi emitida. O responsável da persona, o titular da Filial Sul e o proprietário do agente podem ser pessoas diferentes.

1. A pessoa pede pela IA ou no console para conectar Vendas. Se a conta for ambígua, escolher **Filial Sul** antes de enviar. Exibir o destinatário quando conhecido e avisar que o pedido compartilha dados do solicitante com o proprietário.
2. Mostrar agentes aprovados e pedidos da conta. Para um agente novo, confirmar o ID e conferir a permissão de primeiro pedido. Se já houver solicitação pendente, oferecer **Acompanhar**. Impedir e-mails duplicados por repetição da chamada.
3. O proprietário **do agente** abre **Gestão do servidor → Solicitações**, revisa conta e agente e decide. O gestor da conta Client pode ser outro User. Aprovar o cadastro não concede acesso ao agente. Na primeira entrega, se a conta ainda estiver pendente, orientar o usuário a aguardar a revisão. O fluxo de criação e revisão de contas novas entra em `F01`.
4. O cliente retoma no mesmo console, mesmo que tenha iniciado na IA. O responsável confirma a persona. O titular da Filial Sul autentica a conta da fonte no navegador e informa o token técnico da base uma vez. O agente confirma política, banco e identidade física. Ver [como retomar quando há dois titulares](gestao-plug-server/contratos.md#continuidade-entre-pessoas-e-canais).
5. Mostrar a prévia com conta, agente, banco, motor, ambiente, finalidade e cadastros semelhantes. Se a conta da fonte for Matriz por engano, interromper e indicar **Entrar com a Filial Sul** sem trocar o responsável da persona. Uma revogação confirmada impede a gravação. Se a resposta se perder, oferecer **Conferir resultado** antes de permitir qualquer nova tentativa.
6. Após confirmação, abrir a fonte salva pelo ID e oferecer **Iniciar treinamento**. Nenhuma publicação, autorização de consulta ou concessão a tokens decorre do cadastro. A IA recebe apenas os dados permitidos e a próxima ação.

É possível pedir acesso como Client antes de criar uma persona. Vincular a fonte exige escolher ou criar a persona. Para o canal IA do Client, partir de uma persona e de um token com as autorizações de gestão, inclusive quando ainda não existe fonte concedida.

## Organização do console

| Entrada              | Áreas e ações principais                                                                                             | Continuidade pela IA                                                                                                  |
| -------------------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Antes do login       | Escolher perfil, cadastrar, acompanhar cadastro, abrir revisão recebida por e-mail, recuperar senha Client           | Orientar para a tela certa. Nunca pedir códigos ou senhas no chat.                                                    |
| Cliente              | **Minhas contas**, **Agentes e solicitações**, **Bases**, **Tokens e conexões**, **Meu perfil**                      | Consultar vínculos, pedir acesso, acompanhar e abrir cadastro seguro.                                                 |
| Gestão do servidor   | **Solicitações**, **Clientes**, **Meus agentes**, **Catálogo**, **Conexões de IA**, **Meu perfil**                   | Consultar itens autorizados e preparar decisões para revisão.                                                         |
| Administração global | Catálogo global, agentes por usuário, status da conta, desativação e métricas                                        | Exigir papel vigente e permissão global específica inclusive nas contagens.                                           |
| Recursos técnicos    | Instalação, perfil do agente, diagnóstico, dispositivos, notificações, leitura local, eventos e comandos autorizados | Guiar cada tarefa no perfil correto. A instalação mantém sua identidade. Dados e efeitos seguem as regras de persona. |

**Padrão das telas.** Exibir perfil, conta e contexto ativos, nome amigável, ID secundário copiável e uma ação principal por estado. Separar os filtros de conta, agente, ambiente e situação. Explicar o alcance da busca, permitir limpar e distinguir “sem cadastro”, “sem resultado”, “sem permissão” e “indisponível”. Não misturar listas de identidades diferentes. Respeitar filtros e paginação do servidor.

**Continuidade.** Mostrar quem precisa agir, o último estado confirmado e como atualizar. A troca de perfil, conta ou persona descarta respostas atrasadas, credenciais e prévias. Ao retornar de um link, recuperar o estado atual pelo servidor. Para alterações sensíveis, mostrar impacto por conta, agente e bases afetadas antes de confirmar. Oferecer recuperação por código de suporte sem expor mensagens internas.

**Em caso de dúvida na conversa.** “Encontrei dois agentes chamados Vendas. Você quer usar a conta Matriz ou Filial Sul?” Depois de um pedido confirmado, “A Filial Sul já tem um pedido pendente. O proprietário do agente precisa decidir. Posso mostrar o andamento.” Se o hub não responder, “Ainda não consegui confirmar o envio. O próximo passo é conferir a tentativa original.” A IA só anuncia uma ação quando puder realizá-la com as permissões atuais.

## Etapas e critérios de conclusão

| Etapa                                | O que precisa funcionar                                                                                                 | Evidência                                                                                                        |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 1. Identidade e contrato             | Login por perfil, referências temporárias de conta, exemplos e contratos versionados.                                   | Cliente e proprietário isolados. Uma sessão de gestão não acessa personas.                                       |
| 2. Conexão pelo console              | Pedido, decisão, retomada, confirmação da base e entrada no treinamento.                                                | `I01` com uma gravação, inclusive sob concorrência.                                                              |
| 3. Conexão pela IA                   | Vínculos persistentes, múltiplas contas, pedidos autorizados e conexão independente do proprietário, com OAuth próprio. | `I02` alternando console e IA nas duas direções, sem exigir as funções globais da etapa 5. **Primeira entrega**. |
| 4. Manutenção e recursos técnicos    | Contas, credenciais, acessos, agentes, dispositivos, eventos, saúde e todos os grupos de comandos.                      | Evidência por recurso. Catálogo e administração podem avançar enquanto os ensaios da instalação ficam pendentes. |
| 5. Administração global e fechamento | Escopos de Admin por token, operações globais e métricas.                                                               | `I03` com inventário completo atualizado, nenhuma capacidade sem evidência e retorno ensaiado.                   |

As etapas orientam a validação. Uma frente pode começar quando as dependências da tarefa estiverem prontas. Distinguir no relatório o que está disponível no destino, o que foi ensaiado em isolamento e o que ainda depende de suporte externo. Exemplos de pendência são a recuperação no Windows e a entrada e saída interativas do agente restritas à homologação. Nenhuma dessas linhas sai do inventário por estar bloqueada.

## Lacunas encontradas e tratamento

| Achado na revisão                                                                                                 | Correção prevista                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Os dois contratos REST cobrem apenas parte da API. A mesma rota de comandos agrega métodos diferentes por versão. | Inventariar as duas camadas e validar a diferença automaticamente. Separar a referência de gestão do contrato de execução fixado.                                                  |
| A verificação de fonte admite credenciais próprias e hoje não retorna o ID do Client da base.                     | Vincular a conta verificada à tentativa e à fonte. Comparar o ID real antes do cadastro e nas mudanças de credencial.                                                              |
| O pedido pode ser reaberto com o mesmo ID. E-mail, API, console e rotina de expiração alteram seu estado.         | Versionar a rodada no hub, proteger decisões antigas e conciliar a tentativa desde a etapa 2.                                                                                      |
| O JWT e os caches podem refletir um acesso anterior. Um desbloqueio pode ativar cadastro ainda sem aprovação.     | Revalidar identidade e acesso entre instâncias. Exigir prova do estado anterior para reativar e impedir o retorno de permissões revogadas.                                         |
| Os registros de autorização, OAuth e auditoria atuais dependem de persona e usam formatos estritos.               | Isolar a gestão User, limitar o consentimento a cada conta e validar a leitura dos registros no retorno à versão anterior.                                                         |
| Ações da instalação, eventos, PWA e comandos têm regras próprias.                                                 | Dar a cada recurso uma jornada no MCP. Se faltar cooperação do agente, contrato de efeito seguro ou permissão de armazenamento, documentar a dependência e manter a tarefa aberta. |
| O protocolo atual de migração online não cobre todo o esquema de autorização.                                     | Ensaiar a instalação, a atualização e a reversão. Homologar uma extensão compatível ou programar manutenção antes de ativar essas mudanças.                                        |

## Limites da entrega

A referência é a [API pública do hub](https://plug-server.se7esistemassinop.com.br/docs/) e os contratos revisados no [inventário](gestao-plug-server/api.md). Ações de identidade exclusiva do software instalado precisam ser iniciadas ou acompanhadas pelo MCP e executadas pela instalação legítima. O usuário não precisa entrar no painel do hub. Configuração física do banco, ODBC e emissão local da credencial continuam na instalação. As dependências de outros projetos são explícitas e exigem coordenação com seus responsáveis.

Este plano não autoriza modificar produção, publicar, criar branches ou aprovar gates. Preservar a entrada legada, os históricos e os dados. O primeiro destino de teste segue [DV2-017](../persona-v2/first-test-deploy.md). Homologação com os três motores reais e ensaios de instalação e recuperação no Windows seguem adiados até haver ambiente e orientação para retomada.
