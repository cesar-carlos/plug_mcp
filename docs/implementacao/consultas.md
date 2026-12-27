# SELECT, dialetos, recortes, paginação e limites

[Índice](README.md) · [Contrato](../persona-v2/source-queries.md#contrato-sql-e-resposta) · [Implementação](../../src/application/persona-v2/source-query.ts) · [Teste de referência](../../tests/unit/persona-v2/source-query.test.ts)

[Validação SQL](../../src/application/persona-v2/source-sql.ts) · [Campos e finalidades](../persona-v2/source-queries.md#campos-e-finalidades) · [Recortes](../persona-v2/source-queries.md#recortes-físicos-obrigatórios) · [Lote e cancelamento F08](../features/gestao-plug-server/f08.md).

## Autoridade e uso dos campos

- Aceite apenas PostgreSQL, SQL Server e SQL Anywhere na v2. Recuse Firebird.
- SELECT exige `fonteId`, `skillIds`, `params` e as opções permitidas como `options.pageSize`. Recuse origem ambígua. A validação só executa o envelope vazio.
- Aplique os limites antes do parser. Valide toda a AST, funções seguras, JOIN composto e multiplicação de linhas. Recortes dominam cada ocorrência e ramo. Um parâmetro presente não prova isolamento. `SUM(DISTINCT valor)` não corrige duplicação de medidas.
- Campos pessoais ou sensíveis exigem `uses` e `usePurpose` publicados, capacidade e concessão por campo e finalidade no token e no consentimento. Se faltar uma concessão, bloqueie a publicação inteira, inclusive contexto, busca e grafo.
- Campos livres sem `uses` preservam consultas anteriores, sem autorizar exportação. DML só admite campos livres. Recuse campos secretos, inferidos ou sem linhagem comprovada. Alias e combinações não ampliam usos.

Para mexer no transporte de [descrição e leitura protegida](../persona-v2/source-queries.md#extensões-internas-de-consulta), consulte [autorização da fonte](../../src/infrastructure/plug-server/persona-source-query.ts), [schemas](../../src/infrastructure/plug-server/query-extensions.ts), [adaptador](../../src/infrastructure/plug-server/plug-server-rest.adapter.ts) e [regressões](../../tests/unit/plug-server-query-extensions.test.ts). As extensões são internas e opcionais. Preserve o envelope vazio de `validar_consulta`.

Em `consultar_dados`, informe em `skillIds` somente as skills necessárias ao SELECT. Se uma skill publicada cobre a pergunta, use apenas seu ID. A combinação compara todas as colunas compartilhadas dos pacotes. Usos equivalentes em ordens diferentes são compatíveis; divergência real de classificação, usos ou finalidade exige revisão antes de combinar.

Conflito entre políticas de coluna usa a mesma comparação na prévia administrativa e na execução. Correlacionar o supportId somente a IDs de publicação, revisões, índice da coluna e categorias de divergência.

## Parser e escopo

Em MSSQL v2, limitar a adaptação do LIKE à cópia de análise e à forma literal
fechada de [consultas por fonte](../persona-v2/source-queries.md).
Preservar parâmetros, referências, restrições de uso, SQL original e demais dialetos.

Finalidades permitem WHERE EXISTS/NOT EXISTS e condições de CASE pesquisado com
SELECT 1, referências internas/correlacionadas validadas e relacionamento completo.
CASE exige também projeção dos campos do predicado; finalidade adicional da saída
exige linhagem comprovada. Tabela existenceOnly com grain vazio é exceção explícita
somente para existência correlacionada: nunca origem externa, JOIN, projeção direta,
CTE de linhas, agregação, limite ou DML. Demais tabelas mantêm grão obrigatório.
Contrato inclui a restrição, runtime valida SQL adaptado e perfis não inventam PK.
Regressões cobrem correlação ancestral, OR incompleto, shadowing e finalidades.

No MSSQL, somente o primeiro argumento de DATEADD/DATEDIFF/DATEDIFF_BIG, com três argumentos e unidade conhecida não qualificada, é datepart. Não remover colunas homônimas dos demais argumentos, filtros, projeções ou JOINs; não estender essa normalização a outros dialetos.

COUNT_BIG MSSQL é agregado com as mesmas guardas de escopo/fanout; compatibilidade do parser pode normalizar estrela para constante somente na cópia de análise. SQL executado permanece intacto e retorna bigint. Não habilitar a função em outros dialetos ou prometer DISTINCT/ALL explícitos sem suporte. Treinamento orienta chave de origem em JOIN, preservando nulos, cardinalidade e autoridade.

O parser TransactSQL separa subtrações em sua cópia lexical para não absorver
hífens em parâmetros ou identificadores sem aspas. Literais, comentários,
identificadores delimitados e expoentes permanecem intactos; SQL de execução e
fingerprints não são reescritos. Escopo, linhagem e guardas continuam obrigatórios.
Scanner de parâmetros/ordenação preserva colchetes escapados (`]]`) e abertura
interna (`[`); comentários de linha reconhecem CR, LF e CRLF. Texto delimitado
nunca habilita parâmetros ou ORDER BY externos. Cobrir extração e reescrita.

Recorte herdado usa somente a CTE/derivada que dirige o FROM, com todos os ramos
delimitados. Dimensões exigem INNER/LEFT, chaves diretas e relação completa
N:1/1:1 na direção consumida; CTE não utilizada, chave transformada e expansão
de grão não constituem prova. Escopo, fanout e paginação continuam independentes.

CTEs não recursivas preservam contexto lexical e linhagem física através das
dependências, derivadas e ramos de conjunto. Nomes duplicados, recursão e
referência futura são recusados; não relaxar JOIN composto, escopo ou finalidades
para aceitar uma consulta. Teste sintético do parser não homologa SQL no ERP.

## Métricas e paginação

Semântica comercial opcional v1 fixa métricas e sinônimos no contrato da consulta,
com referências executáveis, identidades únicas e revisão explícita. Não compila
fórmula textual nem comprova equivalência SQL; novas concessões não são automáticas.
Novas publicações com agregação/GROUP BY/JOIN em modelo/exemplos ou métricas
exigem casos obrigatórios e relatório atual isolado. Não reescrever snapshots.
Guias por topic em obter_treinamento_base reduzem contexto; orientação nunca
substitui autorização. Avaliação da IA pode ter múltiplas tentativas/turnos,
com evidência própria por turno e relatório só de metadados; harness não aprova IA.

Paginação gerenciada usa nomes/aliases simples projetados no ORDER BY; expressões,
posições e NULLS FIRST/LAST são recusados antes do envio. Ordenação qualificada
exige projeção simples e correspondência única; preferir alias sem prefixo em
agregações/DISTINCT/CTEs. Em CTE, cada chave qualificada deve corresponder a
uma coluna com alias explícito na projeção externa, com nomes de saída únicos. Não reescrever ou repetir SQL automaticamente.
Progresso lê publicações sequencialmente na conexão da transação PostgreSQL.

Recusas de ordenação da paginação usam motivo fechado e orientação segura por
supportId, com publicação/revisão e origem obtidas da autoridade já validada.
Não registrar SQL, aliases ou parâmetros nem aceitar diagnóstico de propriedades
livres da exceção. Preservar guardas e cobrir logger real, ausência de envio e
exemplos ordenados do treinamento com opções de paginação.

`obter_skill` de consulta entrega queryGuidance.pagination atual separada da
referência commonTraining publicada. Não depender de leitura prévia do guia,
reescrever pacote/hash ou ampliar autoridade; validar entrega pelo transporte MCP.

Treinamento de paginação com CTE distingue resumo por grupos de total escalar:
grupos paginados ordenam por aliases externos simples sem prefixo e preservam
desempate/opções; total escalar dispensa paginação. Regressão deve manter recusas
de alias ausente/posição numérica, sem relaxar escopo ou ampliar publicações.

Navegação para fora de Consultas limpa valores e modos dos parâmetros juntos.
SQL adaptado, valores e modos alterados exigem confirmação antes dessa limpeza;
cancelar preserva a edição. A proteção também vale para troca de persona e logout.
Não conservar nulo/vazio/omitido após descartar a consulta local nem alterar o
snapshot publicado para limpar estado da interface.

## Orçamentos e regressões

Consulta e DML aplicam o menor teto da plataforma, pacote publicado, token,
concessão por skill, consentimento OAuth e requisição. União de consultas usa
todos os pacotes selecionados. Delegação compara limites efetivos por skill;
campos ausentes preservam teto, não concedem recurso. Cruzamento inclui o limite
por concessão e os tetos de cada consulta local. Bytes contam o JSON completo da
tool após materialização, sem promessa de limite nativo do driver. Timeout impede
entrega tardia, sem prometer cancelamento de SQL já enviado. DML fixa orçamento
no fingerprint e recusa mínimos de linhas incompatíveis; 32 comandos são teto
fixo. Contrato: `docs/persona-v2/source-queries.md#limites-redutíveis`.

- Ranking de consulta só admite parcialidade intencional por declaração explícita
  `expected.completeness` no caso, TOP literal MSSQL exato e ordenação. Exigir
  prova fresca de transporte íntegro e comparação completa de linhas/ordem;
  preservar parcialidade pública e rejeição de entradas parciais em cruzamentos.
  Cobrir vazio, empate com desempate, sinal de truncamento ausente/positivo,
  teto insuficiente, limite divergente/interno e revogação. Não substituir SQL
  limitado por ilimitado no teste para alegar certificação do ranking original.
