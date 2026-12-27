# Consultas por fonte — contrato implementado

A base comum e os tópicos SQL/knowledge orientam resolver nomes de lojas pela
seleção explícita na conversa, preservando fonte, empresa e filial da listagem
autorizada. Não exigem código memorizado nem presumem empresa 1. Na convenção
Campo confirmada, empresa técnica e filial não comprovam vínculo jurídico.
Ambiguidade exige esclarecimento curto; múltiplas fontes permanecem separadas.
Exemplo consolidado e ausência de parâmetro não impedem por si só uma derivação
SQL autorizada: campos, finalidades, relações, medida, grão e recorte continuam
obrigatórios. Restrição explícita prevalece e contradição exige curadoria.
ABC por filial recalcula o universo antes de paginar, sem filtrar classes globais.
Testes de entrega do treinamento não certificam adesão da IA nem corrigem regras
contraditórias de publicações existentes; estas exigem revisão editorial própria.

O validador de finalidades aceita `WHERE EXISTS (SELECT 1 ...)` e `NOT EXISTS`
como testes de existência, inclusive combinados por AND/OR. Cada campo interno
ou correlacionado continua sujeito à origem e à finalidade explícita, e a
correlação exige relacionamento publicado completo. Isso não libera subconsulta
escalar, projeção de valores no EXISTS, CASE ou ordenação indireta. Exemplos do
rascunho passam pela mesma validação no inspect, sem executar SQL ou modificar
publicações/concessões. Testes sintéticos do parser não certificam o motor nativo.

Em resumos paginados com CTE, prefira ordenar pelos aliases únicos do
`SELECT` externo, por exemplo `ORDER BY saldo DESC, fornecedor`. Preserve os
filtros, o grão e o desempate da consulta entre páginas. Um total escalar
que retorna uma única linha dispensa paginação e ordenação. A busca por uma
coluna física projetada tem um caso específico descrito em
[Ordenação e navegação com CTE](#ordenação-e-navegação-com-cte).

A instrução de entrada prioriza `obter_contexto_persona` atualizado antes de
anunciar recorte ou escolher parâmetros. Confirmação exigida pelo perfil deve
ocorrer na conversa atual, sem opção predefinida ou memória de outro chat como
substituto. Consultas dependentes aguardam a resposta; descoberta autorizada das
opções permanece possível. É orientação para a IA, não um gate técnico de
confirmação. A auditoria atual não identifica chats: publicação, token, conexão
OAuth ou supportId não comprovam escolha humana nem associação a uma conversa.
Regressões verificam a prioridade textual e a entrega do treinamento via MCP;
não certificam obediência de um modelo real. Não altera publicações/concessões.

O guia MSSQL e o tópico SQL explicitam que `GROUPING SETS` e `GROUPING()` não
são suportados pelo validador atual. Resumos usam `GROUP BY` simples no grão
publicado; total geral pode exigir consulta separada autorizada com o mesmo
recorte. Não há garantia de snapshot simultâneo entre chamadas. Preservar nulos,
unidades e completude, sem somar página parcial ou repetir automaticamente.
O supportId `5592d423-23c6-4fb0-85d7-3725ff51db9b` registrou `parser_syntax`
em SQL fornecido, estoque r35. A descrição da IA e a reprodução sintética
mostram uma limitação compatível, mas não comprovam a sintaxe exata da tentativa
original, que não é armazenada nos logs. O exemplo local de resumo por unidade
foi aceito. Esta correção de orientação não altera publicações nem habilita
agrupamentos avançados sem prova de linhagem, recorte e fanout.

AGREGACAO_INSEGURA em contagem exige distinguir ausência de origem (COUNT/COUNT_BIG estrela ou constante) de coluna da dimensão multiplicada. Em vendas v N:1 tipos t por chave completa, COUNT_BIG(v.id) só representa linhas de venda se id não nula e o contrato comprovar esse grão; COUNT_BIG(t.id) não autoriza contar vendas pela dimensão. LEFT JOIN e nulos exigem revisão própria. A orientação de EXISTS não garante aceitação ou equivalência: preservar todos os filtros, recortes e elos publicados, sem inventar chave, DISTINCT ou concatenação. As recusas existentes permanecem; regressões sintéticas cobrem vínculo composto, origem explícita e coluna proibida.

Para buscar um trecho literal em MSSQL v2, o analisador aceita esta forma
com um parâmetro nomeado e quatro substituições fixas, na ordem indicada.

```sql
WHERE i.nome LIKE '%' +
  REPLACE(REPLACE(REPLACE(REPLACE(:termo, '~', '~~'), '%', '~%'), '_', '~_'), '[', '~[')
  + '%' ESCAPE '~'
```

A cópia de análise agrupa a concatenação e omite apenas a cláusula de escape
constante desse padrão. O texto original permanece no pacote e na execução.
A coluna precisa permitir filtro e o parâmetro precisa estar declarado.
Não há suporte geral a expressões de escape dinâmicas.

No MSSQL, `DATEADD(day, 1, CAST(:fim AS date))` reconhece `day` como
datepart, inclusive em filtro com JOIN. A normalização já aplicada a DATEDIFF
e DATEDIFF_BIG abrange DATEADD apenas no primeiro argumento, com aridade três
e unidade conhecida não qualificada. Colunas `alias.day` ou `day` nos demais
argumentos continuam sujeitas ao escopo e à ambiguidade. Não muda o SQL enviado,
não concede acesso nem define se o período publicado é inclusivo ou exclusivo.

SQL Server aceita `COUNT_BIG(*)` e `COUNT_BIG(expressão publicada)` como
agregados, inclusive em CTE e denominadores. A estrela vira constante somente
na cópia de análise do parser; o SQL enviado permanece intacto, preservando
o retorno bigint do motor. Nomes delimitados, textos e comentários não mudam.
`DISTINCT`/`ALL` explícitos nessa função continuam fora do suporte do parser.
Não se estende a função aos demais dialetos. Referência:
[COUNT_BIG no SQL Server](https://learn.microsoft.com/en-us/sql/t-sql/functions/count-big-transact-sql).

Em JOIN, a contagem exige origem comprovada, como uma chave não nula publicada;
`COUNT_BIG(*)` não comprova a origem. Expressões contam apenas valores não nulos.
Não trocar por `SUM(1)` nem remover relacionamentos para contornar fanout.
Escopo, finalidade, recortes, cardinalidade e publicação continuam obrigatórios.
O supportId `13377594-f558-460f-9f5e-435be0a4181c` registrou sintaxe recusada
na publicação r34; o relato da IA e a reprodução sintética apontaram COUNT_BIG,
sem recuperar ou persistir o SQL original descartado dos logs.

Subtrações compactas, como `m.demanda*:dias-m.saldo-m.pedido`, preservam a
linhagem no parser TransactSQL usado para MSSQL e SQL Anywhere. A separação
lexical ocorre somente na cópia de análise: SQL de execução, parâmetros e
fingerprints são preservados. Textos, identificadores delimitados, comentários
e expoentes numéricos não são modificados. Permanecem as validações de escopo,
somente leitura, fanout, finalidades e paginação. Regressões sintéticas do parser
não certificam execução nativa nos motores.

O scanner de parâmetros e ordenação respeita identificadores entre colchetes,
incluindo `]]` escapado e `[` interno. Conteúdo delimitado não cria parâmetros
nem ordenação externa; conversão de `@nome` preserva esse conteúdo. Comentários
de linha terminam em CR, LF ou CRLF, sem ocultar parâmetros ou ORDER BY seguintes.

## Medição de etapas

`PERSONA_V2_QUERY_TIMINGS_SAMPLE_PERCENT` aceita 0–100 e fica em 0 por padrão.
No compose de teste, configurar `PERSONA_V2_TEST_QUERY_TIMINGS_SAMPLE_PERCENT`.
Quando habilitada, a amostragem registra `persona query timing` com tempo total,
sucesso/falha e duração/contagem das fases catalog, authorization, hub e
serialization. Usa relógio monotônico e contexto independente por chamada.
Catalog inclui leituras/revalidações locais; authorization mede autorização do
gateway; hub mede a espera da execução; serialization mede o cálculo do envelope.
Essas fases não representam tempo exclusivo de SQL no banco, e sua soma não
substitui a duração total. Cache hit pode ter zero chamadas na fase hub.

Não registra SQL, valores, resultados, nomes de recursos ou identidades. Falha
do logger não substitui resultado/erro da consulta. Timeout continua sem prometer
cancelamento: trabalho remoto tardio pode não constar na amostra já emitida.
Métricas não alteram limites, concessões, revalidações ou autorização de retry.

## Contrato SQL e resposta

O teto materializado mede bytes UTF-8 com uma serialização do maior envelope
aplicável, incluindo metadados de singleflight quando há reuso habilitado.
A otimização não altera limite, formato entregue ou revalidação na entrega.

No SQL Server, o primeiro argumento de DATEDIFF e DATEDIFF_BIG identifica a unidade temporal. Os operandos de data continuam sujeitos a escopo, linhagem e qualificação. Agregue na tabela de origem quando ela contiver todos os filtros e a medida.

CTEs não recursivas são resolvidas em ordem de dependência, conservando o
contexto nas CTEs seguintes, derivadas e ramos de conjunto. JOIN continua
dependendo do relacionamento físico completo publicado. Definições duplicadas,
recursivas ou com referência futura são recusadas; nomes de CTE não autorizam
tabelas físicas. Esta correção de linhagem não aprova semântica, cardinalidade
ou relatórios de negócio.

O recorte pode ser herdado da CTE/derivada que dirige o FROM, incluindo cadeias,
desde que cada ramo UNION esteja filtrado ou agregado. Dimensões adicionais
exigem INNER/LEFT JOIN, chaves diretas, todos os pares publicados e cardinalidade
N:1/1:1 na direção da dimensão. Não conta agregação em CTE não utilizada ou em
outra subconsulta; RIGHT/FULL/CROSS, dimensão derivada, chave transformada,
cardinalidade desconhecida/multiplicadora ou self JOIN com direção ambígua não habilitam esse caminho.
As demais validações de escopo, fanout, parâmetros e paginação são preservadas.

`obter_treinamento_base({topic})` permite solicitar `sql`, `knowledge`,
`operations`, `administration` ou `plug-server`. Sem topic conserva a base completa.
Cada tópico informa `baseHash` e `contentHash` do guia retornado; não são
fingerprints de publicação nem aprovação ou autorização.
Os tópicos públicos estáticos são serializados e têm hash calculado uma vez por
processo; cada resposta recebe objetos independentes, sem cache de autoridade.
O procedimento detalhado de triagem editorial fica no tópico `knowledge` e na
base completa. Os demais tópicos conservam um resumo com limites de segurança
e orientam carregá-lo antes do encaminhamento. Diagnóstico de erros permanece
integral em cada tópico. Isso reduz repetição sem remover autoridade ou etapas
do procedimento completo; hashes de tópicos mudam e exigem remontar os pacotes.
`npx tsx scripts/benchmark-persona-training.ts` compara bytes e mediana de tempo
local de parsing JSON (sete lotes de mil leituras, após aquecimento) com um
baseline reconstruído pela reposição do texto de triagem completo. Não mede
latência de rede/modelo nem qualidade semântica. Regressões verificam preservação
dos diagnósticos, referência ao procedimento e redução mínima de dois mil bytes
por tópico compacto; avaliação com IA real permanece adiada.

O gate local e a CI de documentação impõem tetos JSON UTF-8 por tópico:
`sql` 33.000, `knowledge` 22.000, `operations` 12.000, `administration` 12.500
e `plug-server` 18.000 bytes. Os limites ficam em
`scripts/persona-training-budgets.ts`; aumento exige revisão explícita do
orçamento, sem truncar texto ou dispensar regras de autoridade.
`obter_capacidades.training` anuncia `version`, `baseHash` e `topics`, com
`topic`, `contentHash` e `bytes` de cada guia. Bytes medem o JSON UTF-8 da
orientação, sem envelope MCP/HTTP. A base completa é imutável também nos objetos
internos. Esses hashes identificam conteúdo; não comprovam instalação de pacote.
`npm run training:check:persona-v2` verifica localmente base, tópicos, hashes,
schema de entrada e orçamento das instruções, sem rede ou banco. A verificação
também integra `training:check`, que mantém a exigência do checkout upstream exato.
O tópico `plug-server` explica transporte, autenticação por credencial de fonte,
paginação MCP versus opções internas, diagnóstico e ausência de retry. Não usa o
guia legado de acesso único nem disponibiliza REST, Socket ou batch ao consumidor.
Guias são orientação pública, sem dados de persona ou autoridade; instruções
essenciais de segurança permanecem no runtime. Procedimentos visuais do console
ficam no guia de administração; detalhes de treinamento, SQL e operações são
carregados pelos respectivos tópicos. O tópico SQL inclui completude,
grão, resumos, finalidades e limites. Antes de calcular indicadores, consultar
as métricas comerciais publicadas em `obter_skill.semantics`, quando presentes;
ausência não autoriza inventar a definição. Ver [contrato](catalog.md#qualidade-do-treinamento-e-semântica-comercial).

A autorização de campos/finalidades, incluindo a recusa de binários na consulta
comum, precede a validação de paginação. Ambas permanecem obrigatórias antes
da autorização remota e do envio de SQL; a prioridade não permite executar
consulta com paginação inválida.

### Ordenação e navegação com CTE

Na paginação gerenciada, use nomes ou aliases simples da projeção externa no
`ORDER BY`. Na busca de fornecedores, `SELECT f.CodFornecedor AS codfornecedor,
f.RazaoSocial AS nomefornecedor` admite tanto `ORDER BY codfornecedor` quanto
`ORDER BY f.CodFornecedor`. Para a forma qualificada, o MCP exige que a
projeção externa contenha apenas colunas simples, sem `DISTINCT`, e que todos
os nomes de saída sejam distintos. Cada chave qualificada precisa corresponder
a exatamente uma coluna com alias explícito. Uma chave de outra tabela do
`JOIN` com o mesmo valor não satisfaz essa correspondência. Expressões,
posições numéricas e `NULLS FIRST/LAST` no `ORDER BY` são recusados antes do envio.

Ao avançar ou voltar, preserve o SQL, os parâmetros e o tamanho efetivo da
página. Use os indicadores de próxima e anterior retornados na resposta.
Ao trocar o filtro, envie o novo valor em `params` e recomece na página 1.

**Homologação de 20/11/2026.** A [regressão do validador do MCP](../../tests/unit/persona-v2/supplier-cte-pagination.test.ts)
reproduziu o `INVALID_PLAN` antes da correção e passou depois. Em uma execução
separada, o RPC do agente consultou um SQL Server local com dados sintéticos.
Com `nomefornecedor = FINGER%` e páginas de 30, retornou 30 fornecedores na
primeira página e um fornecedor distinto na segunda. A volta reproduziu os
mesmos 30 IDs na mesma ordem. Na página 1, `BETA%` retornou dois fornecedores,
`EMPTY%` retornou zero e restaurar `FINGER%` recuperou os 30 IDs iniciais.
Essa rodada cobriu o MCP e o RPC do agente em etapas separadas, sem acesso à Campo.

`obter_capacidades` descreve a composição do endpoint atual. `authentication`
é `bearer` em `/mcp` ou `oauth2` em `/mcp/chatgpt`; `oauth` é falso no endpoint
manual e informa scope/limitação pelo originador no endpoint OAuth. Isso não
declara que o OAuth está indisponível em outro endpoint do mesmo servidor.
`externalQueries` e `externalActions` são falsos quando os respectivos serviços
não estão ligados; quando presentes, anunciam requisitos de publicação, concessão,
preparação e ausência de replay automático. Nenhum anúncio amplia autoridade.
`complete` e os indicadores de aceite permanecem falsos nesta etapa.

A entrada padrão persona-v2 oferece `/mcp` com Bearer e, quando habilitado,
`/mcp/chatgpt` com [OAuth v2](oauth.md). A imagem do [servidor de teste](first-test-deploy.md)
tem liberação própria. A homologação integral dos três motores segue pendente.

## Interfaces

O [recorte de views regulares](validation/2026-10-23-native-view-chain.md) foi
executado pela cadeia persistente nos três motores: tipo explícito na publicação,
paginação e policy por recurso. Selecionar view no treinamento não concede leitura
técnica. A inspeção exige schema físico exato; na fixture SQL Anywhere o catálogo
retorna `DBA`. Resultado inconclusivo não é normalizado para habilitar o recurso.

| Tool                | Entrada                                                | Comportamento                                                                                 |
| ------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `consultar_dados`   | `fonteId?`, `skillIds?`, `sql?`, `params?`, `options?` | SELECT no pacote publicado e concedido de uma única fonte                                     |
| `validar_consulta`  | Mesma entrada                                          | Mesmo preflight; executa somente envelope vazio, sem aprovação semântica                      |
| `verificar_fonte`   | `fonteId`                                              | Credencial, vínculo, policy e prova física pelo agente; somente metadados, sem SQL de negócio |
| `obter_capacidades` | `{}`                                                   | Versão, limites, interfaces implementadas e pendências; não concede permissão                 |

Todas exigem Bearer de uma persona. `fonteId` pode ser omitido se as publicações
selecionadas determinarem uma única fonte. [Identidade física](source-identity.md)
é revalidada pelo hub/agente antes do dispatch e da entrega. MCP não abre conexão
com o banco de negócio. `verificar_fonte` retorna `sqlExecuted: false` e
`metadataSqlExecuted: true`; sucesso não concede licença de consulta. Com várias origens, retorna
`SOURCE_AMBIGUOUS`, sem escolher pela coincidência dos nomes das tabelas.
`skillIds` omitido seleciona as publicações visíveis dessa fonte. Sem `sql`, é
necessária uma única skill, cujo `sqlModel` será executado. SQL adaptado pode unir
pacotes apenas da mesma fonte e dialeto; grãos, tipos de recurso, classificações,
parâmetros e relacionamentos conflitantes são recusados.

```json docs:source-query
{
  "fonteId": "11111111-1111-4111-8111-111111111111",
  "skillIds": ["22222222-2222-4222-8222-222222222222"],
  "sql": "SELECT p.id, p.amount FROM orders p WHERE p.id > :minimum ORDER BY p.id",
  "params": { "minimum": 0 },
  "options": { "page": 1, "pageSize": 100, "maxRows": 100, "timeoutMs": 30000 }
}
```

`params` aceita valores escalares separados do SQL, com contrato publicado
`string`, `number`, `integer`, `decimal`, `boolean`, `date` ou `datetime`.
Parâmetros desconhecidos, extras ou incompatíveis são recusados. Arrays e
scripts não são aceitos. `tables[].resourceType` é `table` por padrão ou `view`
explicitamente; integra o contrato publicado e a verificação da policy.

## Cancelar uma consulta em andamento

Em **Consultas**, marque **Permitir cancelamento da consulta** antes de consultar.
Durante a execução, use **Cancelar consulta** e confirme o pedido. A consulta
individual usa uma leitura nova, sem cache ou compartilhamento. Uma leitura
comum, uma validação, um anexo, um lote e uma etapa de cruzamento não recebem
essa referência.

No MCP, o cliente precisa suportar chamadas concorrentes na mesma instância.
Use `reservar_consulta` com `fonteId` e `skillIds`. Informe a referência opaca
`consultaId` retornada e os mesmos IDs na mesma ordem a `consultar_dados`
em até 30 segundos. Cada referência é de uso único. A autorização é conferida
na reserva e novamente na consulta. A reserva não inicia SQL nem substitui
nenhuma verificação posterior. Até 16 referências simultâneas por identidade
e 2.048 na instância. Reinício ou troca de réplica não transfere referências.

Após pedido explícito do usuário, chame `cancelar_consulta` com `consultaId`
e `confirmar` verdadeiro. O servidor admite uma tentativa enquanto a chamada
ao agente estiver em andamento, limitada também pelo prazo da consulta.
Exige o mesmo token, persona, versões e concessão OAuth, suporte anunciado a
`sql.cancel`, revalidação da publicação, acesso, policy, prova física e mesma
credencial da fonte. O identificador RPC original só circula no transporte.
Rotação, revogação ou conclusão durante a revalidação impedem o envio.

`confirmado_pelo_agente` confirma a resposta positiva do agente ao pedido.
`incerto` indica que faltou confirmação inequívoca após o envio. A consulta
pode concluir antes da interrupção. Timeout, desconexão ou ausência da
referência não comprovam cancelamento. Nunca reenviar a consulta ou o
cancelamento automaticamente. Operações de escrita usam `cancelar_operacao`.

## Portões e execução

Após validar a consulta, o transporte v2 envia um espaço após o SELECT ou WITH inicial quando o separador é espaço, tabulação ou quebra de linha. O classificador do agente exige esse prefixo. O restante da consulta e os parâmetros são preservados, inclusive em modelos publicados anteriormente.

1. Recarregar persona/token/concessão e publicações ativas em transação local com
   locks estáveis; conferir versões, hashes, fonte e credencial.
2. Validar toda a AST somente leitura, escopo, JOIN composto, fanout, recortes,
   projeção explícita, aliases únicos e finalidades por campo. Nunca usar grafo
   ou rascunho como autoridade. Consulte a matriz abaixo.
3. Fora da transação MCP, autenticar o **Client da credencial da fonte**, conferir
   ClientAgentAccess e policy completa, não revogada, compatível com o banco.
   Regras read deny prevalecem quando o escopo é por recurso; escopo global segue
   a semântica do agente e a distinção entre tabela/view.
4. Revalidar permissões locais e policy antes do dispatch. Encaminhar ao hub uma
   única execução com `agentId`, `client_token`, `database` explícito, SQL,
   parâmetros e `expectedSource`. Exigir `sourceIdentity` v1 negociado: o agente
   confere a prova admitida na própria conexão antes do SELECT e da entrega:
   nativa ou, somente no SQL Anywhere, UUID provisionado conforme DV2-007.
   [Contrato da conexão](source-identity.md#prova-na-própria-conexão-executora).
   O hub não interpreta SQL nem reescreve dialetos. Não há retry.
5. Conferir projeção, tipos, quantidade de linhas e bytes retornados. Revalidar
   credencial, ClientAgentAccess, policy, token e publicações antes da entrega.
   Registrar apenas IDs, evento, duração e contagem em auditoria transacional.

JWTs ficam somente em memória, isolados por persona/credencial/versão. Nenhum
resultado usa o cache legado. A operação inteira tem prazo máximo de 60 segundos;
o consumidor pode reduzi-lo. Timeout encerra a espera e impede entrega tardia;
não promete cancelar trabalho que já chegou ao agente.

[Cache e singleflight v2](query-cache.md) podem ser habilitados explicitamente
para consultas locais elegíveis, com isolamento, cifras e revalidação de cada
consumidor. `reuse.kind` informa reuso sem alterar o horário original. Guardas
estruturais, validação e cruzamentos continuam executando o caminho completo.

Limites: 5.000 linhas, 16 MiB por resposta, SQL de 30.000 caracteres. Paginação
exige `page` e `pageSize`, ORDER BY e ausência de TOP/LIMIT/FIRST. Filtros e
agregações acontecem no banco. `completeness` indica truncamento e se o resultado
é completo; páginas e limites explícitos não equivalem ao total. Ausência de
informação explícita de truncamento também impede afirmar completude, mesmo
quando vierem poucas linhas. O agente informa `truncated:false` nas respostas
materializadas verificadas (inclusive em chunks) quando completas, preservando
truncamento anterior. O MCP não preenche esse campo por inferência. `provenance`
inclui fonte, dialeto, horário de leitura e IDs/hashes das publicações utilizadas.

`validar_consulta` aplica os mesmos portões e só executa um envelope vazio:
`SELECT * FROM (...) AS _validacao WHERE FALSE` no PostgreSQL; nos outros dialetos,
usa `WHERE 1 = 0`. Firebird não é suportado na v2.
Exige resposta sem linhas. Retorna `valid: true` e
`semanticApproval: false`; não captura aprendizado nem aprova treinamento.

Relacionamentos com intermediárias N:N conservam IDs e caminho no contrato
publicado. A AST pode usar somente os elos diretos treinados, nunca um atalho
entre as extremidades conceituais. Adoção compartilhada verifica FKs na tabela
filha mesmo em navegação reversa `1:N`; prova insuficiente impede a publicação.
[Direção, unicidade e limites](shared-knowledge.md#relacionamentos-reversos-e-caminhos-executáveis).

### Extensões internas de consulta

O adaptador suporta duas extensões independentes do contrato REST v2 2.5.0 do Hub.
As duas permanecem desligadas nos fluxos atuais. As ferramentas MCP mantêm as
entradas existentes, inclusive a validação por envelope vazio. Nenhum modo
aceita SQL livre do consumidor ou substitui a validação da AST e das concessões.

| Capacidade v1 no detalhe autorizado do agente | Pedido interno individual                                                                | Garantia exigida                                                                          |
| --------------------------------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `sqlDescribeQuery`                            | `describeQuery` envia `sql.describeQuery` com `contractVersion: 1` e sem `options`       | Descrever sem executar o SELECT. Na v1 do agente, SQL Server sem parâmetros.              |
| `sqlReadOnly`                                 | `execute` com `options.readOnly: true` envia `sql.execute` com `options.read_only: true` | Transação de leitura verificada pelo agente no PostgreSQL. Resultado único materializado. |

Cada pedido leva ID correlacionado, banco explícito, `client_token` e SQL com
parâmetros nomeados separados quando fornecidos. A descrição admite parâmetros
no transporte para evolução do protocolo. Uma recusa do driver encerra o pedido.
Não interpolar parâmetros, tentar executar para descrever ou reenviar sem a proteção.
Não combinar com lote, notificação, chave de idempotência, múltiplos resultados
ou preferência de streaming do banco.

A autorização da fonte confere credencial, vínculo, policy do banco, identidade
e extensão antes do envio e antes da entrega. Envia `expectedSource` e preserva
`expectedStructure` quando exigida. O adaptador consulta o detalhe vigente e o
Hub reconfere a capacidade no despacho. HTTP 409 com `CAPABILITY_UNAVAILABLE`
indica recusa antes do despacho. Falha de transporte não comprova esse estado.

O resultado de descrição admite somente `contractVersion: 1` e `column_metadata`
com 1 a 1024 colunas, nomes de 1 a 256 caracteres e ordinais consecutivos
a partir de 1. `odbc_type` e `type_system` chegam juntos ou ambos ausentes.
O tipo nativo tem até 256 caracteres. Nulabilidade, tamanho, precisão e escala
ficam ausentes quando desconhecidos. O adaptador preserva zero e falso.
Em `sql.execute`, os atributos adicionais são opcionais e os aliases legados
continuam aceitos quando coerentes. Aplicam-se as [regras de anexos](attachments.md#coluna-binária-publicada).

## Campos e finalidades

`columns[].uses` no treinamento de consulta delimita cada campo:

| Uso           | Comportamento                                                    |
| ------------- | ---------------------------------------------------------------- |
| `projecao`    | Exibir a coluna ou utilizá-la numa expressão de saída            |
| `filtro`      | WHERE, HAVING e condições de CASE                                |
| `join`        | Condições ON e chaves das combinações multifonte                 |
| `agrupamento` | GROUP BY, entradas de agregação, DISTINCT e partições de janela  |
| `ordenacao`   | ORDER BY local/de janela e ordenação multifonte                  |
| `exportacao`  | Exportar com contrato próprio JSON/binário publicado e concedido |

Campos `pessoal` e `sensivel` precisam de `uses` explícitos não vazios e
`usePurpose` revisado. Sem isso ficam fora do escopo executável. `segredo` e
`inferido` nunca recebem finalidades executáveis. `livre` sem `uses` conserva
os usos de consulta anteriores, sem exportação; também pode ser restringido.
Dados pessoais/sensíveis autorizados para projeção são entregues ao consumidor
concedido, sem mascaramento implícito. Não conceda projeção esperando anonimização.

Exemplo de campo usado somente para filtrar, sem aparecer nas linhas:

```json
{
  "table": "orders",
  "name": "amount",
  "meaning": "Valor sintético",
  "classification": "pessoal",
  "uses": ["filtro"],
  "usePurpose": "Selecionar pedidos sintéticos autorizados"
}
```

Cada finalidade explícita gera uma capacidade
`field-use:<fonteId>:<schema.tabela.coluna>:<uso>`; nomes sem schema continuam
canônicos conforme o treinamento. A publicação fixa classificação, usos e
justificativa no hash `query-contract`. Token manual e consentimento OAuth
precisam cobrir **todo o conjunto exigido pela publicação**. Remover uma
finalidade bloqueia/oculta a skill inteira: esta entrega não oferece contextos
ou modelos parcialmente concedidos. Para consumidores com necessidades
diferentes, publique skills com recortes/finalidades distintos. Nova versão
exige concessão explícita; não amplia tokens anteriores.

A validação ocorre antes de autorizar transporte, tanto em `validar_consulta`
quanto em `consultar_dados`. União de pacotes recusa políticas de campo
conflitantes. Aliases, posições de ordenação, CTEs, derivadas, UNION e expressões
preservam a origem física. Cruzamentos conferem usos adicionais na linhagem das
saídas locais, incluindo renomeações. Contexto, busca e grafo usam o snapshot
integral concedido, sem navegação por recursos ocultos.

Limites conservadores: projeções internas também exigem `projecao`, mesmo quando
a consulta externa só filtra; CASE exige filtro e projeção dos campos da expressão.
Subconsultas escalares em projeções/filtros/ON/agrupamento/ordenação e janelas nomeadas
são recusadas quando há finalidades explícitas, pois a linhagem por uso ainda
não é comprovada nesses formatos. Aliases de saída continuam sujeitos à
gramática estrutural existente. Não há conversão silenciosa nem fallback.
DDL, scripts e construções não suportadas permanecem recusados.
HAVING/ORDER BY com agregados exigem também `agrupamento` para os argumentos.
Por conservação da linhagem, UNION sem ALL exige `agrupamento` de todos os
campos projetados; ordenar o conjunto UNION exige `ordenacao` de todos eles.

Adoção compartilhada de consultas conserva a classificação exata do padrão ou
perfil, acrescentando as finalidades no treinamento privado da skill. Padrão
não concede autorização. DML, datasets e exemplos estruturais compartilhados
continuam sujeitos aos seus contratos próprios; esta mudança não libera
campos pessoais/sensíveis para lançamentos. Exportação JSON exige contrato e concessão próprios, descritos em [anexos](attachments.md).
Não há migration: treinamento e capacidades usam os documentos v2 já
persistidos; snapshots aplicados permanecem imutáveis.

## Recortes físicos obrigatórios

Ao cadastrar a fonte pela API administrativa, configure `rowRestrictions`
(o console inicial ainda não tem editor de recortes):

```json docs:source-restrictions
[{ "table": "orders", "column": "company_id", "parameter": "__scope_company", "value": 7 }]
```

O SQL deve garantir `p.company_id = :__scope_company` em **cada ocorrência física**
da tabela, inclusive aliases repetidos, CTEs, subconsultas e ramos UNION. Em OR,
o predicado deve dominar ambos os caminhos. Filtro só na consulta externa não
substitui o recorte físico interno. Literal com o mesmo valor também não substitui
o binding controlado pelo servidor. A coluna deve estar classificada e publicada.

O servidor injeta o valor; o consumidor não pode fornecer parâmetros `__scope_`,
nem o treinamento declará-los como parâmetros editáveis. `obter_skill` informa
`requiredFilters` com tabela/coluna/parâmetro, sem os valores internos. Formato
arbitrário, recorte duplicado ou valores conflitantes para um binding recusam o
cadastro. Mudanças na configuração invalidam a dependência publicada e exigem
nova publicação e, quando o contrato muda, nova concessão.

## Limites deste contrato

Consultas que adotam uma versão compartilhada publicam referências e hashes
exatos, além da expectativa das colunas utilizadas. `expectedStructure` é gerado
pelo servidor e exige `sourceSchema` v1: confere estrutura na mesma conexão antes
e depois do SELECT. Revogação/suspensão da versão bloqueia uso; drift confirmado
descarta resultados e suspende os pacotes utilizados. Alterar padrão não atualiza
skills nem concessões. Alcance e pendências em [conhecimento](shared-knowledge.md).

PostgreSQL, SQL Server e SQL Anywhere usam o parser e a gramática restrita
existentes. Firebird não é suportado na v2.
Origens `schema.tabela AS alias` são aceitas no SELECT v2 dos três motores acima,
com partes simples em minúsculas e colunas por alias. O schema exato integra
allowlist e recortes; qualificação de três ou quatro partes é recusada. A policy
exige recurso exato e banco obrigatório. O cadastro está no [fluxo inicial](onboarding.md).
Consulta comum/JSON recusa coluna declarada binária e demais resultados com
metadados binários; objetos/arrays não são arquivos inferidos. [Anexos](attachments.md)
usam contrato JSON ou binário e consulta fresca explicitamente concedida. Binário
exige coluna física, metadados positivos e um registro completo; bytes somente
por leitura/download autorizado. Cache/singleflight estão em [desenvolvimento](query-cache.md); visão parcialmente concedida de uma skill permanece
no [trabalho restante](remaining-plan.md).

`test:persona-v2:postgres` executa SELECT em PostgreSQL descartável com hub
simulado. A [cadeia isolada](homologation-chain.md) acrescenta REST, Socket.IO e
ODBC nos três motores suportados, com limites de fixture. O aceite integral continua na
[matriz](acceptance.md).

## Limites redutíveis

`training.limits` publica limites opcionais de consulta. `permissions.queryLimits`
limita todo o token e `permissions.skills[].queryLimits` limita a concessão daquela
skill. OAuth conserva essas camadas e permite consentimento global mais restrito.
`options` pode reduzir novamente. Vale o menor teto entre plataforma, todas as
publicações selecionadas, token, concessões vigentes e requisição. Valores são
inteiros positivos; zero, fração e valores acima dos tetos de entrada são recusados.

| Campo       | Teto da plataforma | Aplicação                                                            |
| ----------- | ------------------ | -------------------------------------------------------------------- |
| `maxRows`   | 5.000              | Linhas retornadas pela consulta                                      |
| `pageSize`  | 5.000              | Também limitado por `maxRows`; exige `page` e `pageSize` juntos      |
| `maxBytes`  | 16 MiB             | JSON completo da resposta da tool, após materialização               |
| `timeoutMs` | 60.000             | Prazo contado desde o início da chamada local, incluindo autorização |

O resultado informa `limits` com os tetos efetivos. O transporte recebe somente
os limites de linhas, prazo e paginação já admitidos pelo contrato do hub.
`maxBytes` não é um limite nativo de memória do driver nem de tráfego entre agente
e hub: excesso descarta a resposta no MCP. O envelope HTTP/MCP fica fora dessa
contagem. Timeout impede SQL ainda não enviado e entrega tardia; não garante o
cancelamento de SQL já enviado. Limites do hub/agente continuam obrigatórios.

Paginação informa o tamanho efetivamente enviado. Divergência na paginação
retornada pelo transporte é recusada. Reduzir a página não prova o total. Uma consulta paginada sem metadados de continuação não comprova completude.
No agente, ordenar por coluna qualificada exige projeção simples comprovada:
o wrapper usa o nome de saída, inclusive alias explícito, e o cursor procura esse
mesmo nome. Projeções qualificadas ambíguas ou não comprováveis são recusadas,
sem reescrita de SQL no MCP/hub.

Ausência dos campos preserva os tetos anteriores; snapshots antigos não são
reescritos. Alterar limite publicado altera o contrato/hash e exige republicação
e concessão compatível. Delegação compara os tetos efetivos por skill e nunca os
amplia. Revalidação antes do dispatch e da entrega impede usar orçamento antigo.

A base geral registra a convenção informada pelo responsável: SQL Server usa
dbo e SQL Anywhere usa dba. O namespace físico do contrato publicado prevalece;
não fazer substituição global, parametrizar identificadores ou transferir aprovação
entre motores. Identificadores locais qualificados aceitam maiúsculas, sem permitir
referências entre bancos.

## Tabelas limitadas a testes de existência

O treinamento admite `tables[].existenceOnly: true` com `grain: []` explícito.
Demais tabelas continuam exigindo grão não vazio; não declarar empresa/venda
como chave única de parcelas nem inventar NumeroParcela. O modo integra o hash
do contrato e não amplia concessões antigas. Misturar contratos conflitantes
da mesma tabela é recusado. O editor oferece opção específica para esse modo.

Uma tabela limitada só pode aparecer como a única origem física de
`EXISTS (SELECT 1 ...)` ou `NOT EXISTS (SELECT 1 ...)`, no WHERE ou condição
de CASE pesquisado. Todas as chaves do relacionamento publicado precisam ser
garantidas na correlação, inclusive com ancestral visível; OR não pode dispensar
chaves. JOIN, projeção direta, subconsulta escalar, CTE que exponha linhas,
agregação, HAVING, ordenação, limite e UNION internos permanecem recusados.
O resultado externo mantém o grão conhecido e as regras normais de paginação.
Recortes e finalidades continuam validados antes do envio. CASE exige projeção
também nos campos usados pelo teste de existência, inclusive nos descendentes.
Exportar ou reutilizar a saída do indicador para finalidade adicional é recusado
enquanto a linhagem completa dessa saída não puder ser comprovada.

A guarda é aplicada ao modelo, exemplos e SQL adaptado. O modo não existe no
contrato DML e não pode produzir identidade física para operações. Fixtures
de parcelas usam opt-in separado `-CampoParcelas` e companion compatível;
declaração sem chave não é prova de execução nativa ou aprovação editorial.

## Diagnóstico de erros de tools

Recusas locais de ordenação da paginação em `validar_consulta` e `consultar_dados`
retornam `INVALID_PLAN`, `source: mcp`, `stage: validar_paginacao`,
`retryable: false` e `details.paginationReason` fechado: `order_not_simple`,
`order_not_projected`, `qualified_order_requires_simple_projection` ou
`duplicate_projection_alias`. A mensagem explica a revisão necessária sem
copiar identificadores. O log correlacionado pelo supportId acrescenta IDs e
revisões das publicações autorizadas e a origem do SQL; não registra SQL,
aliases ou parâmetros. Somente erros criados por essa guarda recebem contexto,
nunca propriedades livres de exceções. Outras recusas INVALID_PLAN não ganham
uma causa presumida. Logs históricos sem contexto não permitem atribuição
retroativa. As guardas permanecem iguais, sem reescrita ou repetição automática.
Os exemplos ordenados do guia de resumos têm regressão de validação com
`page: 1` e `pageSize: 30`; isso não certifica execução no motor ou consumo por IA.

Validação local de 23/11/2026: cópia isolada da guarda em `2661b9ab` recusou
agregado com ordenação qualificada sem motivo; a guarda corrigida preservou
`INVALID_PLAN` e informou `qualified_order_requires_simple_projection`, sem banco.
As suítes `pagination-diagnostics`, `source-query` e `sql-summary-guidance`
passaram 108 testes, incluindo Pino real, contexto forjado e ausência de dispatch.
`npm run release:check` passou com Node 24.21.0/TypeScript 7.0.2: 2.817 testes
gerais aprovados, 91 omitidos pela configuração e 292 testes do console aprovados,
além de lint, formatação, contratos, documentação e builds. Essa evidência não
substitui o runner dos exemplos publicados nem reconstrói o SQL do evento antigo.

Na recusa do mecanismo SQL durante a execução v2, o evento do supportId registra queryOrigin (modelo_publicado ou sql_fornecido) e publicationIds obtidos das publicações autorizadas. Esses campos são internos. SQL, parâmetros e linhas ficam fora do log.

Falhas locais `INVALID_SQL` em `validar_consulta` e `consultar_dados` registram, pelo mesmo `supportId`, `sqlValidationReason`: `parser_syntax`, `unexpected_end`, `parser_failure_unclassified`, `multiple_statements`, `select_required`, `cte_binding` ou `wildcard_projection`. Recusas locais ainda sem classificação usam `unclassified_validation`. Sintaxe recusada não comprova SQL inválido no motor: pode ser limitação do parser. Exceções internas não são presumidas como erro de sintaxe.

O log inclui `publicationIds` e `publicationRevisions` na mesma ordem, obtidos das publicações já autorizadas, e `queryOrigin` (`modelo_publicado` ou `sql_fornecido`). A lista informa o contexto da consulta, não atribui culpa a uma publicação individual. Erros sintáticos incluem dialeto e, quando disponíveis e limitados, `parserLine`/`parserColumn` da cópia analisada; normalizações podem deslocar a posição em relação ao SQL original. Não são registrados SQL, parâmetros, resultados, nomes de tabelas/colunas, tokens esperados/encontrados ou mensagem nativa. Metadados livres de `details` não alimentam esse diagnóstico. O retorno público e as validações existentes permanecem iguais; erros anteriores sem esses campos não podem ser reconstruídos.

Falhas `INVALID_SQL` do motor conservam `details.sqlReason` no retorno e no log correlacionado: `identifier_binding`, `order_by_context`, `identifier_not_found`, `sql_unclassified`, `driver_diagnostic_missing` ou `unclassified_engine_error`. A categoria deriva do diagnóstico já reconhecido pelo adapter, não de um campo livre recebido do hub. As duas últimas indicam limite do diagnóstico; nenhuma categoria comprova culpa da paginação ou autoriza repetir a consulta. Mensagens nativas, SQL e identificadores continuam omitidos. Logs antigos não permitem reconstruir detalhes descartados.

O adapter também lê `odbc_sql_state` e `odbc_native_code` estruturados do agente.
Recusas RPC `-32102` com `failure_code` explícito `SOURCE_DISCOVERY_UNAVAILABLE`
ou `QUERY_RESPONSE_UNAVAILABLE` viram `PLUG_SERVER_ERROR`, não `INVALID_SQL`.
O código fechado é preservado como `failureCode` pelo supportId. O primeiro
também pode envolver processamento posterior ao SELECT em agentes anteriores;
não comprova falha antes da execução. Nenhum deles autoriza replay, alteração
do SQL ou reconexão. Falhas HTTP de autenticação continuam prevalecendo.
O retorno e o log pelo supportId conservam `sqlstate` (cinco caracteres
alfanuméricos maiúsculos) e `nativeCode` (inteiro de 32 bits, somente para
origem `sql_engine`). Não copia `odbc_message` nem infere a causa por um código
nativo sem contexto do motor. Essa correção não recupera códigos descartados
em logs anteriores e não autoriza repetir a consulta.

Para `AGREGACAO_INSEGURA` local (`source: sql`), o evento técnico registra
`aggregationReason` junto ao `supportId`: `invalid_declared_grain` (chaves do
grão incompatíveis), `join_grain_unproven` (JOIN sem prova de origem),
`relationship_unproven` (relacionamento/cardinalidade/linhagem não comprovados)
ou `measure_multiplication` (medida potencialmente multiplicada).
Somente esses valores fixos entram no log, sem SQL, aliases, nomes físicos ou
valores. Não altera a resposta pública nem as validações. Categoria ausente em
evento histórico não pode ser reconstruída por suposição.

Na validação de `consultar_dados` e `validar_consulta`, a recusa também registra
`publicationIds`, `publicationRevisions` e `queryOrigin` das publicações já
autorizadas. Não identifica uma única publicação como culpada quando o escopo
combina várias. O contexto é interno à instância do erro; campos fornecidos em
`details` não podem preencher nem substituir essas referências.

`aggregationGrain` descreve somente a estrutura do bloco recusado: `selectPath`
é o caminho de índices (base zero) na AST, com raiz `[]` e filhos na ordem
subqueries seguida de setBranches; `groupingKeyCount` conta as expressões GROUP BY.
Quando a recusa aponta uma medida/aresta, `measureIndex` é a posição na projeção
e `sourceIndex`/`targetIndex` são posições no FROM daquele bloco. São referências
estruturais, não prova de unicidade nem nomes de chaves. Não permitem reconstruir
SQL livre descartado. Código, etapa, resposta pública, supportId e guardas
permanecem iguais; nenhum desses campos inclui SQL, aliases, valores ou segredos.
Logs anteriores continuam sem essas evidências e não recebem preenchimento retroativo.

Falhas capturadas pelo executor de tools v2 retornam `isError: true` e `error` com
`code`, `message`, `source`/`stage` quando disponíveis e `supportId` UUID gerado
no servidor por falha. O mesmo ID aparece no evento `persona-v2 tool failed`,
com `errorCode` (o `code` público), separado de `code` que continua mascarado
por poder conter códigos secretos de OAuth. O evento conserva metadados diagnósticos, sem SQL, parâmetros, resultados, stack ou texto bruto
do hub. O ID não concede acesso nem autoriza retry.

`details` é opcional: permite somente `rpcCode` inteiro de erro JSON-RPC,
`reason` e `errno` de listas fechadas e `sqlstate` de cinco caracteres alfanuméricos
maiúsculos. Campos e valores desconhecidos são descartados. Falhas de protocolo
conhecidas recebem mensagens fixas específicas; mensagens livres do hub nunca
são encaminhadas. `retryable: false` permanece para falhas de consulta.
Falhas anteriores à execução também recebem `supportId`: autenticação, preparação,
parser JSON e recusas do SDK (argumentos/tools/recursos). O evento
`persona-v2 request failed` guarda somente ID, código fixo, origem, etapa e código
numérico RPC permitido. JSON e SSE preservam o envelope/código do protocolo;
mensagens e dados livres do SDK são substituídos por diagnóstico seguro. Erros
de tools já correlacionados não geram segundo evento. O ID não substitui challenge
OAuth, não certifica tráfego de conversas e não autoriza repetição.

## Aliases de saída e completude de rankings

Os guias por dialeto da persona-v2 usam o contrato MCP de paginação diretamente. Um pedido dos primeiros N termina ao reunir N linhas ordenadas. Truncamento não autoriza avançar e falha de paginação não autoriza trocar para TOP.

queryContract.pagination exemplifica a primeira página e a continuação com o tamanho efetivamente retornado. Os exemplos iniciais preservam pageSize 30 nas páginas 1 e 2; não reduzir o tamanho ao avançar, pois isso muda o deslocamento e pode repetir registros. Sem metadados de paginação, não inferir continuação.

Os tópicos sql e knowledge de obter_treinamento_base compartilham queryKnowledgeWorkflow e relationshipPaths. Busca e grafo localizam conhecimento concedido; a execução usa o contrato da publicação.

O guia SQL v2 diferencia total escalar, resumo agrupado e ranking paginado. Orienta filtros tipados sobre colunas e desempate pelo grão do grupo, sem presumir índices físicos.

### Planejamento de resumos na fonte

Para consultas de ausência, o tópico SQL parte do cadastro autorizado e verifica uma chave não nula da transação no período solicitado. O tópico SQL orienta calcular ticket médio no grão de venda e declarar o universo de participação antes da paginação. No ranking, declare a medida ordenada e diferencie exatamente N itens da inclusão de todos os empatados no limite. Para períodos relativos, fixe o dia de negócio e preserve os limites entre páginas. provenance.readAt informa o horário original da leitura, inclusive no reuso. O tópico SQL explica como parâmetros opcionais afetam o predicado e distingue recorte vazio, valores ausentes e soma zero com contagens no grão publicado. Na leitura sem paginação, o guia usa completeness.complete para descrever a cobertura. O exemplo de modelo usa parâmetros date, decimal e boolean. O guia v2 distingue slug, skillId e publicationId, separa parâmetros públicos de filtros de acesso e explica a completude do envelope de validação.

O treinamento base `persona-v2-sql-summary-1` entrega `sqlSummaries`, com orientação
compartilhada pelas instruções do runtime e pelo guia dos pacotes gerados.
Para perguntas agregadas de uma fonte, preferir filtros e `GROUP BY` no banco,
retornando apenas dimensões/medidas necessárias. O hub encaminha; não agrega nem
reescreve dialeto. Detalhes solicitados continuam pagináveis, sem ampliar tetos.

No SQL Server, agrupar/filtrar grupos por expressões físicas qualificadas;
ordenar por alias simples único projetado, com desempate estável na paginação.
`SUM`, `COUNT`, `MIN`, `MAX`, `AVG` e `HAVING` dependem do significado publicado,
escopo e finalidades. Não somar cabeçalhos multiplicados por itens nem corrigir
duplicatas com `SUM(DISTINCT valor)`. Médias de médias não dão média global.

ABC exige total/acumulado do universo completo antes de classificar/resumir ou
paginar. Cortes, empates e valores zero/negativos vêm do treinamento; CTEs/janelas
dependem do suporte efetivo do dialeto/validador, sem promessa irrestrita.
Poucas linhas agregadas não provam entrada completa. Recusa exige diagnóstico e
revisão explícita, sem contornar autorização, limites ou repetir transporte.
Os exemplos SQL Server usam apenas `fixture_sales`; não provam schema real,
execução nativa, resultado comercial ou autorização da persona.

### Resolução e limites

O validador resolve referências simples e não qualificadas do ORDER BY para
uma saída única do mesmo SELECT, inclusive agregados com GROUP BY e JOIN
e projeções de CTEs. As referências físicas da expressão continuam sujeitas
ao escopo e às finalidades concedidas. Aliases duplicados são recusados;
alias de saída não torna válido um campo em WHERE, ON, GROUP BY ou dentro
de expressões de ordenação. No GROUP BY, use as colunas/expressões físicas
qualificadas ou uma projeção de CTE. Não há reescrita automática do SQL.

Paginação gerenciada mantém a exigência de ordenação simples projetada e os
tetos vigentes. Uma página, inclusive a última isolada, não comprova o conjunto
completo. Atingir o teto efetivo de linhas também não comprova completude, mesmo
com truncated:false do transporte. Curva ABC exige o conjunto completo ou
agregação completa no banco; não calcular percentuais globais só sobre 500 linhas.
Totais de itens e cabeçalhos exigem conciliar medidas, grão, filtros e período
antes de declarar equivalência; correção do validador não aprova essa semântica.

Em consultar_dados, informe em skillIds somente as skills necessárias ao SELECT. Se uma skill publicada cobre a pergunta, use apenas seu ID. A combinação compara todas as colunas compartilhadas dos pacotes. Usos equivalentes em ordens diferentes são compatíveis; divergência real de classificação, usos ou finalidade exige revisão antes de combinar.

Na prévia do responsável, conflitos de política de coluna com outra publicação ativa da mesma fonte geram aviso. Na execução conjunta, o conflito bloqueia antes do SQL. Pelo supportId, o operador localiza as duas publicações, suas revisões, o índice da coluna na primeira publicação (base zero) e os atributos divergentes. O evento omite os nomes físicos e os valores das políticas.

### Sondagem e navegação de listagens

Listagens começam com options {page:1,pageSize:30}, ou teto efetivo menor. A primeira página e pagination.hasNextPage são a sondagem; exatamente 30 linhas não prova mais de 30. Não misture TOP 31 ou OFFSET manual com paginação gerenciada. Use ordem única estável no grão, com desempate publicado. Ofereça próxima/anterior por texto, sem prometer botões; use os metadados reais de página e tamanho efetivo, avance somente com hasNextPage true e volte somente com hasPreviousPage true. Preserve fonte, publicações, SQL, parâmetros, filtros e limites; mudança de filtro reinicia na página 1. Sem paginação retornada, não invente continuidade. Truncamento ou limite de bytes não prova término, nem autoriza contornar tetos. Contagem adicional só quando o usuário pedir total/páginas ou ela for necessária e autorizada; conte o mesmo grão ou grupos e recorte, sem inventar COUNT nem somar páginas para calcular totais ou ABC. Com total completo comprovado, páginas = ceil(total / pagination.pageSize); total zero significa 0 páginas. Sem contagem, diga “página 1, há mais” quando hasNextPage true, sem inventar número de páginas. Informe somente tempo observado e provenance.readAt quando disponível; páginas e contagem não garantem snapshot simultâneo.

Esta orientação usa a paginação entregue pela fonte; o MCP não calcula próxima página pelo número de linhas. O agente de execução faz lookahead de uma linha, devolve a página e metadados. Testes com gateway simulado verificam preservação desses metadados, não certificam execução nativa.

A primeira ação de uma listagem é ler a primeira página autorizada; contagem não
é pré-requisito. A página atual é a última exibida, inclusive ao voltar.
Próxima = atual + 1 e anterior = atual - 1, condicionadas aos metadados reais.
Exemplo: 1 → 2 → 1 → próxima 2, nunca a maior página visitada + 1.
Mudança de filtro reinicia a navegação na página 1. Estas são orientações para a
IA cliente, sem estado de conversa no servidor ou mudança das guardas SQL.

## Leituras publicadas em uma requisição

Em **Consultas**, informe o token, confira as consultas permitidas e abra **Consultar em lote**. Selecione de dois a quatro modelos da mesma fonte. É permitido repetir o modelo com filtros diferentes. O console pede até 100 linhas no total. Verifique a indicação de resultado parcial de cada consulta.

A ferramenta `consultar_publicacoes_em_lote` recebe `fonteId` e `itens` com `skillId` e `publicationId` obrigatórios. Use `params` para os filtros declarados quando aplicável. Não há campo de SQL, anexos, paginação, cancelamento, cache ou escrita. Os limites totais opcionais `maxRows`, `maxBytes` e `timeoutMs` têm padrões de 100 linhas, 1 MiB e 30 segundos, com tetos de 500 linhas, 4 MiB e 60 segundos. Vale o menor teto de todos os participantes. A divisão inteira do orçamento de linhas entre os itens pode deixar saldo sem uso.

O MCP verifica cada publicação e a autoridade sobre todos os recursos antes de entregar o envelope ao Hub. Exige a mesma fonte, versão e política. Cada item `sql.execute` leva suas provas de identidade e estrutura aplicáveis. O Hub exige as capacidades vigentes da instalação. A resposta é correlacionada por ID e devolvida na ordem solicitada após novas verificações de autorização. Resposta incompleta, divergência de ID ou erro em qualquer item impedem a entrega do conjunto. Não há reenvio automático ou garantia de leitura simultânea. O envelope é um lote JSON-RPC de leituras, distinto do método `sql.executeBatch`.
