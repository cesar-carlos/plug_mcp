# Gestão de contas pela IA da persona

O runtime de teste usa `PERSONA_V2_MANAGEMENT_WEB=true`, a origem MCP cadastrada no hub e a superfície H03 habilitada. O destino `clients` continua bloqueado para essa opção. A conexão manual usa `/mcp`. A conexão OAuth usa `/mcp/chatgpt` com OAuth de persona habilitado e consentimento específico por conta. O perfil administrativo do proprietário usa outra conexão.

## Autoridade por conta

O responsável autentica a conta no navegador, vincula-a à persona e concede ações ao token vigente. Cada token tem até dez contas. Cada conta exige `consultar`, de um a cem agentes explícitos e prazo próprio. As ações opcionais são `solicitar`, `solicitar_ids_novos` (também exige `solicitar`) e `reenviar`. Solicitação e reenvio geram efeitos no hub. A aprovação de acesso cabe ao proprietário humano.

Cada vínculo tem uma prova H03 própria no cofre. A descoberta aplica o recorte local. A chamada confere persona, token, versão, prazos, origens, vínculo e concessão em transações curtas antes do envio e antes da entrega. O hub valida a prova e o principal durante a operação. A rede fica fora dos locks locais. A revogação pode impedir a entrega mesmo se o efeito já ocorreu no hub.

Em OAuth, a seleção persistida pertence ao ID da conexão e inclui o ID imutável da concessão local, versão do vínculo, ações, agentes, opção de IDs novos e prazo. A seleção pode reduzir o acesso. Omitir gestão, renovar uma autorização sem gestão ou trocar a concessão local não confere acesso. Um agente fora da seleção OAuth que conste na lista do token originador continua excluído, mesmo com permissão para novos IDs.

## Fluxo das ferramentas

1. Use `listar_contas_autorizadas({})`. O MCP testa a prova no hub para cada conta e omite recusas de autorização. Se houver dúvida sobre o destino, pergunte ao usuário. Use o `accountRef` da resposta, que identifica o vínculo local. O `clientId` opcional precisa coincidir com essa conta.
2. Use `listar_agentes_da_conta` ou `consultar_pedidos_de_acesso` com `accountRef`. A paginação começa em `offset=0` com `limit=25` por padrão e permite até 100 registros. Para filtrar pedidos, informe um `agentId` selecionado. O filtro no hub precede a paginação. A revisão do pedido é devolvida quando o reenvio é permitido.
3. Para pedir acesso, use `solicitar_acesso_agente` com `accountRef`, um `agentId` e um UUID `attemptId` por intenção explícita. O servidor seleciona a ação com base nas permissões da conta. A tentativa original é exclusiva no hub. O resultado pode indicar pendência, aviso recente ou resposta perdida.
4. Para verificar somente a primeira rodada de um pedido a ID novo, use `consultar_pedidos_de_acesso` com os três campos originais e sem paginação. O hub confere o hash do comando com conta e concessão, o identificador reservado pelo servidor e a rodada persistida. Retorna apenas `agentId`, `requestId` e `estado`. Isso não torna o agente selecionado.
5. Um reenvio solicitado pelo usuário exige `reenviar_pedido_de_acesso`, agente selecionado, `requestId`, `expectedRevision` do pedido pendente, `accountRef` e novo `attemptId`. A IA não pode reabrir pedidos encerrados nem aprovar acessos.

Falha, timeout, ausência de registro ou `lost_response` são inconclusivos. Não repetir nem criar outra chave para contornar o resultado. Conferir o pedido no console. Aprovar acesso não cadastra base, transfere treinamento ou concede execução de SQL.

## Cadastro a partir de um pedido aprovado

Com a permissão `gerenciar_fontes` e a delegação ativa, use `iniciar_cadastro_fonte` com `accountRef`, `requestId` e `agentId` juntos. A conta titular ou adicional precisa estar vinculada, com o agente selecionado na concessão e no consentimento OAuth aplicável. O formato sem vínculo continua aceitando `{}`.

O Hub precisa reconhecer `X-MCP-Approved-Request` e comprovar que o pedido ainda corresponde ao acesso ativo. O MCP confere a rodada, a revisão e a concessão antes de fornecer o link e novamente na conclusão. Para a conta titular, o responsável confere o agente fixado, autentica-se e informa a credencial técnica apenas no navegador. A verificação é repetida depois da prova técnica. A transação de gravação consome o link uma única vez e confere a autoridade local.

### Conta adicional em dois navegadores

1. O responsável abre o link da IA, autentica-se, confere o agente e informa nome, finalidade, ambiente e motor. Ao solicitar autorização, compartilha somente os metadados do cadastro com a conta indicada. A IA e o responsável não recebem as credenciais dessa conta.
2. O titular da fonte entra como **Cliente** no próprio navegador. Em **Minhas contas → Conexões entre contas**, confere a persona, o agente e a finalidade. Autoriza expressamente o armazenamento cifrado das credenciais da base e informa o token técnico uma vez. Mantém a sessão ativa até a confirmação.
3. O responsável entra como **Cliente** em seu navegador, acessa a mesma seção e confere o banco verificado e os cadastros semelhantes. A confirmação exige a sessão que abriu a prévia mais recente. O servidor repete a prova física, confere o acesso, impede duplicidade exata e grava a fonte da persona com a identidade da conta adicional.

As rotas `GET` e `POST /api/admin/contas/contribuicoes` usam a sessão de entrada e CSRF. Alternar a conta no seletor não muda o titular destas operações. O convite e a prévia ficam na mesma instância do MCP, com credenciais cifradas somente até o menor prazo entre o link de até 15 minutos e a sessão da fonte. Sair da sessão usada para autorizar ou revisar a prévia, descartá-la ou reiniciar a instância exige nova autorização. Nenhum participante deve encaminhar códigos ou links de sessão ao outro.

Se perder a confirmação, use `consultar_resultado_cadastro_fonte` com o `resultRef` original. O comprovante não concede a fonte ao token. A [integração HTTP com PostgreSQL e Hub](../../../tests/homologation/gestao-web-postgres.test.ts) exercita a troca indevida de agente, o consumo único e a consulta do resultado. A comprovação da conexão física nessa suíte usa um verificador simulado.

Os testes de isolamento I01 usam adaptadores próprios. A validação do runtime está em `tests/unit/persona-v2/gestao-persona-management.test.ts`, na integração local com PostgreSQL e nos testes de HTTP H03 do hub. A evidência local não aprova os gates de clientes.
