# OAuth administrativo de Gestão (M06)

[Índice da gestão](../features/gestao-plug-server/README.md) · [Ferramentas do proprietário](gestao-owner-tools.md) · [Admin global](../features/gestao-plug-server/f09.md) · [OAuth de personas](oauth.md)

Use uma conexão de Gestão independente para administrar o Hub. O proprietário pode entrar sem persona. Uma conexão global exige token de Admin e papel vigente no Hub. Nenhuma conexão de Gestão autoriza acesso a skills, fontes ou SQL.

## Configurar a instalação

1. No destino de teste autorizado, confira PostgreSQL, migrações até 0060, origem pública HTTPS canônica e gestão habilitada no Hub para essa origem. O destino `clients` continua bloqueado. Veja a [transição do test-server](first-test-deploy.md#transição-da-gestão-0057-para-0060).
2. Habilite `PERSONA_V2_MANAGEMENT_WEB` e `PERSONA_V2_MANAGEMENT_OWNER_READS`. Habilite `PERSONA_V2_MANAGEMENT_PREPARE` se o proprietário puder preparar decisões de acesso, manutenção dos clientes e revogação de vínculos. Ações globais têm permissões próprias.
3. Em `PERSONA_V2_MANAGEMENT_OAUTH_CLIENTS`, use um objeto JSON que associa cada URL HTTPS pública do documento de metadados do aplicativo a uma lista de retornos HTTPS exatos. Confira se `client_id` no documento coincide com a chave, se `redirect_uris` inclui cada retorno e se o cliente público admite `none`. Rejeite credenciais e fragmentos nas URLs. Use somente valores confirmados pelo responsável. O OAuth da persona tem cadastro separado.
4. No Compose de teste, substitua o prefixo `PERSONA_V2_` por `PERSONA_V2_TEST_`. O [arquivo de exemplo](../../.env.persona-v2-test.example) deixa o cadastro vazio com `{}`. O Compose aplica a lista ao criar os serviços. Siga o procedimento de atualização do destino.
5. Em **Gestão do servidor → Tokens e conexões**, confira a aba ChatGPT e o endereço de gestão. A resposta de `GET /api/gestao/disponibilidade` inclui `ownerOAuth: true` quando as rotas estão montadas. A validação do documento externo ocorre na autorização. Confirme o fluxo com uma conta de teste e um aplicativo autorizado antes de considerar a integração operacional.

Com a lista vazia a entrada OAuth fica desabilitada. **Conexões e delegação** informa como ativá-la e mostra o endereço manual quando os tokens estão habilitados. Uma conexão existente cuja combinação de aplicativo e retorno saiu da lista fica suspensa. Se ainda houver outro aplicativo cadastrado, o console identifica a suspensão e permite revogar a conexão antes de restaurar a combinação. Para encerrar todas as conexões de um token, revogue o originador. Desabilitar OAuth por configuração preserva os registros.

## Autorizar no navegador

1. Emita um token pessoal ou global para as ações e os agentes desejados. Informe o endereço OAuth da gestão no aplicativo e apresente o token somente no formulário do MCP.
2. Confira o aplicativo, o perfil e o alcance. Marque pelo menos uma ação. Somente uma seleção restrita a `listar_meus_clientes`, `consultar_meu_cliente` e `preparar_manutencao_cliente` permite deixar os agentes em branco. Qualquer outra ação, inclusive global, exige ao menos um agente. A seleção começa vazia e pode apenas reduzir o token. Preparações ficam fora dos controles coletivos de leitura. Cada proposta ainda exige revisão e confirmação humana no navegador.
3. Verifique o acesso concedido em **Conexões e delegação**. Revogar uma conexão invalida as propostas que dependem dela. Rotação, revogação ou redução do token invalidam as conexões da versão anterior.

| Preparação pessoal            | Leitura obrigatória no mesmo consentimento |
| ----------------------------- | ------------------------------------------ |
| `preparar_decisao_de_acesso`  | `listar_solicitacoes_recebidas`            |
| `preparar_manutencao_cliente` | `consultar_meu_cliente`                    |
| `preparar_revogacao_acesso`   | `listar_clientes_do_agente`                |

A consulta e a manutenção de cadastros abrangem os clientes geridos pelo titular. A seleção de agentes restringe vínculos, revogações e solicitações de acesso. Na administração global, as permissões de métricas e de status de usuários abrangem toda a instância. Um token pessoal e um token global exigem conexões distintas.

Para [diretório, auditoria e avisos](../features/gestao-plug-server/f09.md#diretório-e-atividade), autorize também o token na sessão de Gestão do Admin. O consentimento OAuth limita ações e agentes autorizados. Renovar o acesso OAuth não prolonga a sessão do navegador. As quatro preparações exigem a consulta correspondente e a confirmação humana permanece vinculada à sessão que habilitou a IA.

## Contrato integrado

| Interface                                                  | Comportamento                                                                                                                                                          |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/mcp/gestao`                                              | Bearer manual da gestão.                                                                                                                                               |
| `/mcp/gestao/chatgpt`                                      | Acesso OAuth com escopo `se7e:gestao`.                                                                                                                                 |
| `/.well-known/oauth-protected-resource/mcp/gestao/chatgpt` | Recurso do OAuth de gestão.                                                                                                                                            |
| `/.well-known/oauth-authorization-server/oauth/gestao`     | Emissor com caminho `/oauth/gestao`.                                                                                                                                   |
| `/oauth/gestao/authorize`, `authenticate`, `consent`       | Transação de 15 minutos, cookie próprio, origem verificada, CSRF e PKCE S256.                                                                                          |
| `/oauth/gestao/token`, `revoke`                            | Código de uso único, renovação rotativa e revogação da conexão. Reutilizar o refresh revoga a conexão.                                                                 |
| `GET /api/gestao/oauth/conexoes`                           | Lista as conexões do titular. `applicationAvailable` indica se a combinação de aplicativo e retorno continua configurada. A autorização vigente depende também do Hub. |
| `POST /api/gestao/oauth/conexoes/{connectionId}/revogar`   | Exige sessão de Gestão e CSRF. Revoga somente a conexão escolhida.                                                                                                     |

[Composição](../../src/composition/compose-gestao-owner-oauth.ts) · [Controle de escopo](../../src/application/persona-v2/gestao-oauth.ts) · [Rotas e consentimento](../../src/infrastructure/http/gestao-oauth.ts) · [Console](../../web/src/persona-v2/gestao/OwnerOAuthConnections.vue)

## Regressões

- [Consentimento pessoal e global](../../tests/unit/persona-v2/gestao-owner-oauth.test.ts) cobre dependências, redução, remoção do retorno e encerramento de conexão suspensa.
- [Persistência PostgreSQL](../../tests/persona-v2/gestao-owner-oauth.postgres.test.ts) cobre retomada e revisão de proposta após reinício, rotação e revogação.
- [Navegador](../../tests/persona-v2-browser/ui-gestao-entrada.spec.ts) cobre indisponibilidade e encerramento seletivo com dados simulados. [F09 integrado](../../tests/homologation/gestao-global-postgres.test.ts) cobre ferramentas do Admin com Hub isolado. O cenário [I02](../../tests/gestao-i02-browser/oauth.spec.ts) usa composição isolada e catálogo mínimo.
