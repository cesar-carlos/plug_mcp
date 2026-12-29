# Falhas MCP, supportId, logs e relatos de interação

[Índice](README.md) · [Contrato](../persona-v2/source-queries.md#diagnóstico-de-erros-de-tools) · [Implementação](../../src/application/persona-v2/interaction-error-report.ts) · [Teste de referência](../../tests/unit/persona-v2/interaction-error-report.test.ts)

[Resposta de erro](../../src/infrastructure/mcp/persona-v2-tool-error.ts) · [Regressão de logs](../../tests/unit/persona-v2/tool-error-logger.test.ts) · [Falhas no transporte](../../.cursor/rules/plug_server_client.mdc#falhas).

## Correlacionar sem expor dados

Falhas MCP antes da tool (parser, autenticação, preparação e SDK) exigem supportId
gerado no servidor e correlação em log de metadados. Cobrir JSON/SSE com logger
real; preservar códigos/challenge e não duplicar erros já correlacionados.
Nunca copiar mensagens, argumentos ou URIs livres do SDK para diagnóstico.

Falhas HTTP MCP conservam o supportId gerado pelo servidor no corpo, header e
logs HTTP/protocolo. Não usar IDs enviados pelo cliente para essa correlação.
Recusas na autenticação MCP registram modo Bearer/OAuth, etapa, motivo enumerado
e tipo de challenge pelo supportId. Nunca registrar credenciais, hashes delas,
URLs privadas ou mensagens nativas. Falha temporária retorna 503 sem challenge;
access expirado orienta refresh. Motivo desconhecido não comprova reconexão necessária.
404 OAuth registra endpoint e causa por categorias fechadas, nunca caminho bruto,
query, corpo ou headers. Diferenciar ausência de handler, método inesperado e
recurso indisponível sem inferir expiração/revogação. Preservar supportId do servidor.

- Wrappers usam a allowlist central de diagnóstico para preservar RPC, SQLSTATE
  e errno reconhecidos até a resposta/log. Não apagar categorias seguras nem
  repassar mensagem, endereço ou cause nativa ao consumidor.

- Tratamento de erro preserva fase, motivo de transporte enumerado, deriva de
  identidade/estrutura e outcome_unknown booleano verdadeiro. Mensagens fixas
  distinguem saturação, timeout, rede e resposta inválida; nunca usar texto remoto
  como orientação. Resultado desconhecido exige journal, sem reenvio. Exceção não
  classificada informa causa indeterminada e supportId, sem inventar expiração ou sucesso.

Na v2, falhas capturadas pelo executor de tools incluem supportId UUID gerado
pelo servidor e correlacionado com log de metadados. Preservar somente detalhes
diagnósticos de lista permitida; nunca encaminhar texto bruto do hub, SQL,
parâmetros ou segredos. A resposta não autoriza retry automático.

Logs de falhas de tools v2 usam errorCode para o código diagnóstico; code
continua protegido pela redação de segredos. Testar com o logger Pino real,
incluindo correlação supportId e ausência de payloads e segredos.

## Autorização e protocolo

Na v2, recusa de permissão por tool não implica reconexão OAuth. Reconferir
autenticação antes do challenge; falha de infraestrutura não comprova token
inválido. Preservar erro/supportId, recusa e ausência de retry da operação.
authorizationReason usa enumeração local fechada; não copiar mensagem, token,
SQL ou conteúdo remoto para logs. Saúde OAuth no console é somente metadado
local, sem renovar ou alterar autoridade/fingerprint.

Falha técnica ao resolver o Bearer no MCP retorna 503 sem WWW-Authenticate; o cliente preserva a conexão.

O relato aceita as etapas protocol, authentication e request emitidas pelo MCP e conserva o supportId original.

Nos logs de MCP_PROTOCOL_ERROR, protocolOrigin distingue parser HTTP, erro RPC, resultado de ferramenta e validação de entrada do SDK. Só registrar ferramenta da requisição se estiver registrada e campo de primeiro nível declarado no schema. Mensagem do SDK, argumentos e caminhos livres ficam fora dos logs. Quando validar_consulta ou consultar_dados rejeita options, o MCP devolve rejectedField e motivo derivado do schema sem valores nem chaves livres e orientação para omitir o objeto ou corrigir suas chaves e paginação. Preserva supportId e retryable:false. Uma consulta paginada sem metadados de continuação não comprova completude.

Use details.authorizationReason: access_expired permite refresh automático; grant_revoked ou grant_expired exige nova autorização no navegador; permission_denied exige revisar a concessão; authentication_unavailable exige aguardar. Não sugira reconexão somente pelo código genérico.

Falhas OAuth e de download usam `X-Support-Id` com metadados seguros. Indisponibilidade temporária não exige reconexão.

## Diagnóstico SQL

Recusas locais AGREGACAO_INSEGURA conservam no log do supportId as publicações
autorizadas/revisões e a estrutura numérica do grão (caminho do SELECT, quantidade
de chaves e posições da medida/fontes quando disponíveis). Contexto pertence à
instância do erro, não a campos livres de details. Não registrar SQL, aliases,
nomes físicos ou valores, atribuir culpa a uma publicação por proximidade temporal
nem alterar a recusa. Testar as duas ferramentas com logger real e ausência de envio.

INVALID_SQL local registra categoria fechada e contexto das publicações já autorizadas pelo supportId. Metadados vêm do erro local e do catálogo, nunca de details livres; não registrar SQL, parâmetros, tokens esperados ou mensagem nativa. Posição refere-se à cópia analisada pelo parser. Não atribuir falha a uma publicação específica quando houver várias nem reconstruir causas ausentes em logs antigos. Contrato: docs/persona-v2/source-queries.md.

Na resposta use apenas o motivo enumerado `aggregationReason` e o `supportId` para o diagnóstico de agregação. O contexto privado de [publicações e grão](../../tests/unit/persona-v2/aggregation-diagnostics.test.ts) pertence exclusivamente ao log autorizado. A recusa de grão ou cardinalidade não permite nova tentativa.

Falha INVALID_SQL do motor preserva sqlReason enumerado junto ao supportId,
sem mensagem nativa ou identificadores. Diagnóstico ausente/desconhecido permanece
explícito; não inferir causa da paginação nem promover falha HTTP/protocolo a SQL.

Validação SQL distingue alias único de saída no ORDER BY simples de referência
física. A expressão projetada continua validada; não ampliar aliases a WHERE/ON
ou expressões de ordenação. Rankings parciais não comprovam classificação global.

## Relatos, feedback e triagem

O [fluxo de revisão](../features/qualidade-ia/ia05.md#ia05b--revisão-pelo-curador)
separa o [pedido temporário](../../web/src/persona-v2/use-training-requests.ts)
do feedback de uma publicação e da decisão do curador.

- `reportar_erro_interacao` é explícita e depende de descoberta. Conserve pergunta, categoria, erro e ferramentas executadas no MCP, sem SQL, parâmetros, linhas ou segredos. Não completar o primeiro envio com `supportId` depois. A listagem administrativa fica restrita à persona autorizada. Relatar não treina, amplia concessões ou autoriza repetição.
- Consulte `error.data` no JSON-RPC. Preserve o ID e o desafio da própria requisição. O relato aceita `protocol`, `authentication`, `request`, `validar_escopo`, `sql.execute` e `rpc`. Falha no relato encerra a tentativa com o seu próprio ID. Diferencie finalidade sem permissão de origem de campo não comprovada, sem registrar nomes de campos.
- Na busca administrativa, combine `reportId` do comprovante e `supportId` da falha original. O cursor pertence ao mesmo conjunto filtrado. O filtro `kind` separa `training_request` e `interaction_error`. A expiração textual não remove a possibilidade de filtrar o comprovante.
- Em respostas parciais, separe a parte demonstrada da lacuna. Busca lexical limitada ou ausência de exemplo idêntico exige verificar cobertura. Se houver item apropriado, prefira o feedback explícito na publicação e item concedidos. A confirmação é `feedbackId`.
- Sem item adequado, `solicitar_melhoria_treinamento` registra a lacuna na persona e devolve `reportId`. Compartilha a quota de relatos. `sourceSupportId` opcional vincula a falha anterior do mesmo token e persona por `sourceReportId`. O `requestId` opcional deduplica por persona e token mesmo após a expiração textual.
- A síntese `trainingRequest` apresenta `intent`, `missing` e `acceptance`. Armazene intenção generalizada em `question`, lacuna em `error.message` e critério de aceite sintético em `execution.summary`. O worker remove os textos após 24 horas. Comprovante, `supportId`, `trainingGap` e auditoria permanecem. O curador decide separadamente sobre rascunho e publicação.
