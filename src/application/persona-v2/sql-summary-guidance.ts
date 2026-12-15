export const MSSQL_SUBTOTAL_GUIDANCE =
  "MSSQL: o validador não suporta GROUPING SETS/GROUPING(). Use GROUP BY simples no grão publicado. Total geral separado exige autorização, mesmo recorte e parâmetros; valide o novo plano, sem retry automático. Não há snapshot simultâneo entre chamadas. Preserve nulos e unidades; não some unidades diferentes nem página parcial. Confira completeness de cada leitura; sem plano equivalente permitido, informe a limitação e solicite curadoria.";

export const RANKING_CUTOFF_GUIDANCE =
  "Para exatamente N itens, pare ao reunir N na ordem publicada com desempate estável. Se o pedido incluir todos os empatados na posição N, compare a medida publicada da última posição e continue enquanto houver empate e pagination.hasNextPage for true. Pare na primeira medida diferente ou no fim confirmado. Se a continuação não puder ser conferida, informe que pode haver outros empatados.";

export const QUERY_VALIDATION_RESULT =
  "Em validar_consulta, valid:true e completeness.complete descrevem a validação do envelope vazio. Obtenha rows em consultar_dados antes de informar valores, inclusive zero. Na leitura, use completeness.complete para o recorte executado e pagination.hasNextPage para decidir se há outra página.";

export const QUERY_SCOPE_PARAMS =
  "Resolva fonte + empresa + filial por seleção explícita nesta conversa: não exigir código memorizado; não assumir empresa 1. Nome/código inequívoco da lista recém-exibida preserva vínculo; ambiguidade pede pergunta curta. Sem lista, use cadastro autorizado ou esclareça; não invente IDs nem misture fontes. Campo: loja pode ser filial de empresa técnica; não implica vínculo jurídico. Reutilize params declarados. Nunca envie __scope_*. Um exemplo consolidado não proíbe derivação autorizada; ausência de parâmetro não concede nem proíbe por si só. Derive filtro/grão só com campos, finalidades e relações publicados, preservando medida e recorte servidor; valide o plano. Restrição prevalece; contradição entre regras exige curadoria. ABC recalcula universo antes de paginar.";

export const QUERY_SKILL_SELECTION =
  "Chame buscar_contexto com pergunta. Em matches, use slug em obter_skill({slug}) e skillId em skillIds de consultar_dados ou validar_consulta. Em listar_skills({}), use id. publicationId identifica a versão. Selecione as skills necessárias da mesma fonte.";

/** Session guidance only: does not publish skills or grant SQL authority. */
export const SQL_SUMMARY_GUIDANCE = `## Resumos SQL na fonte

SELECT/WITH aceita quebras de linha; preserve recorte e parâmetros publicados.

Agregue na fonte com WHERE, GROUP BY e SUM/COUNT/MIN/MAX/AVG conforme a publicação; HAVING filtra grupos. Retorne só dimensões/medidas necessárias; detalhes mantêm seus limites, sem somar no chat. O hub encaminha ao agente; não reescreve dialeto nem agrega.

### Recorte e acesso

Em obter_treinamento_base, use topic sql. ${QUERY_SKILL_SELECTION} Siga queryKnowledgeWorkflow e confira relationshipPaths antes de combinar tabelas. Total único dispensa GROUP BY, ORDER BY e paginação; resumo agrupa no grão pedido; ranking ordena os grupos depois de agregar. Compare a coluna diretamente a parâmetros do tipo publicado. Para um dia, prefira o intervalo treinado a converter cada timestamp em data. Pode aproveitar índices existentes; confirme por evidência da base. Não crie índices nem envie hints ou comandos de plano pela tool.

Recorte e derivação: siga queryKnowledgeWorkflow.adapt nos guias comum/SQL/knowledge, sem ampliar autoridade.

Antes de consultar, leia obter_skill, dialeto, medida, grão, chaves, cardinalidade, filtros e finalidades. Em SQL Server, use colunas/expressões físicas qualificadas no GROUP BY e no HAVING, nunca aliases de saída do mesmo SELECT. Agregados paginados: ORDER BY usa aliases sem prefixo de tabela e desempate estável. CTE/derivada só pode usar recursos e expressões aceitos no pacote e no validador. Valores ficam em params tipados. Preserve moeda, escala decimal, nulos, calendário e fuso treinados; para timestamps, use intervalo início inclusivo/fim exclusivo quando essa for a regra publicada. Não aplique CAST, arredondamento ou substituição de NULL para mascarar divergências. Previna overflow com CAST antes de SUM/AVG só com tipo e precisão publicados; CAST depois não resolve. AVG de médias de grupos não é média global: preserve soma e contagem compatíveis quando treinado.

### Grão e relacionamentos

MSSQL: GROUPING SETS/GROUPING() não suportados. Use GROUP BY simples; para totais separados, leia o guia do dialeto.

SQL Server: COUNT_BIG exige origem em JOIN; veja limites e nulos no guia do dialeto.

CTE/derivada pode fornecer o recorte ao SELECT externo se for a origem efetiva do FROM. Dimensões: INNER/LEFT, chaves diretas e relação completa publicada N:1/1:1 na direção da dimensão. Cada ramo UNION exige recorte. CTE não usada, RIGHT/FULL/CROSS, chave transformada, self JOIN ambíguo ou cardinalidade desconhecida/multiplicadora não habilitam essa prova. Não use WHERE 1=1; solicite curadoria.

Evite multiplicar medidas de cabeçalho por itens em JOIN 1:N ou N:N. Agregue cada medida no seu grão confirmado antes de combinar, somente se os relacionamentos publicados permitirem. Nunca use SUM(DISTINCT valor) como remendo: valores iguais podem pertencer a vendas distintas. Concilie itens e cabeçalhos por período, filial, status, cancelamentos, devoluções, descontos, frete, impostos, moeda, grão e regra publicados; não invente rateios nem force igualdade. Validação técnica não aprova a métrica de negócio.

Curva ABC requer o universo completo do recorte: agregar por produto, calcular total e acumulado sobre todos os produtos, classificar segundo medida, limites, empates e tratamento de valores zero/negativos treinados, e só então resumir por classe ou paginar a apresentação. Não presumir percentuais de corte. Não calcular denominador ou classes apenas sobre TOP/LIMIT, primeira página de 500 linhas ou subconsulta já truncada. Funções de janela e CTEs dependem do dialeto e do validador; não prometer suporte irrestrito nem contornar recusa. Se o plano completo não estiver autorizado/suportado, explique a lacuna para revisão do treinamento em vez de apresentar uma ABC parcial como definitiva.

### Ordem e continuidade

Para montar a chamada, consulte queryContract.pagination no tópico sql. page e pageSize são inteiros positivos no mesmo objeto options, fora de params. Não combine a paginação gerenciada com TOP, LIMIT ou OFFSET no SQL. Use consultar_dados para ler páginas; validar_consulta apenas verifica a consulta.

GROUP BY não garante ordem de saída. Em agrupamento composto, desempate a medida por todas as dimensões necessárias para identificar um grupo. Se as dimensões autorizadas não distinguirem as linhas, não prometa cobertura por páginas.

${QUERY_VALIDATION_RESULT} Leia completeness, pagination, limits e provenance mesmo quando vierem poucas linhas agregadas. Uma linha de total não prova que sua entrada estava completa; hasNextPage:false e a última página isolada também não provam o universo inteiro. Se for necessário paginar detalhes, preserve recorte e ordem e confira a cobertura, sem presumir snapshot simultâneo entre chamadas ou ampliar tetos. Resultado parcial permanece parcial; não execute laços de retry nem altere SQL para contornar limites. Em recusa local, informe code/source/stage/supportId, revise explicitamente o plano e use validar_consulta para validação técnica; em transporte, não reescreva SQL nem reenvie automaticamente.
`;

/** Synthetic examples, never an operational schema or a pre-approved query. */
export const SQL_SUMMARY_EXAMPLES = [
  {
    dialect: "mssql" as const,
    purpose: "Fixture: resumo por produto, sem corte antes do agrupamento.",
    sql: "SELECT s.product_id AS product, SUM(s.net_amount) AS total_amount, COUNT(*) AS item_count FROM fixture_sales s WHERE s.sold_at >= :start AND s.sold_at < :end GROUP BY s.product_id ORDER BY total_amount DESC, product",
  },
  {
    dialect: "mssql" as const,
    purpose:
      "Fixture: total e contagem de produtos sobre todos os grupos do recorte; não calcula classes ABC.",
    sql: "WITH products AS (SELECT s.product_id AS product, SUM(s.net_amount) AS total_amount FROM fixture_sales s WHERE s.sold_at >= :start AND s.sold_at < :end GROUP BY s.product_id) SELECT COUNT(*) AS product_count, SUM(p.total_amount) AS grand_total FROM products p",
  },
  {
    dialect: "mssql" as const,
    purpose: "Fixture: faturamento do período em uma linha, sem ordenação ou paginação.",
    sql: "SELECT SUM(s.net_amount) AS total_amount FROM fixture_sales s WHERE s.sold_at >= :start AND s.sold_at < :end",
  },
  {
    dialect: "mssql" as const,
    purpose: "Fixture: ranking por filial e produto com desempate pelo grão completo.",
    sql: "SELECT s.branch_id AS branch, s.product_id AS product, SUM(s.net_amount) AS total_amount FROM fixture_sales s WHERE s.sold_at >= :start AND s.sold_at < :end GROUP BY s.branch_id, s.product_id ORDER BY total_amount DESC, branch, product",
  },
  {
    dialect: "mssql" as const,
    purpose: "Fixture: distinguir recorte vazio, valores ausentes e soma zero no grão de item.",
    sql: "SELECT COUNT(*) AS item_count, COUNT(s.net_amount) AS amount_count, SUM(s.net_amount) AS total_amount FROM fixture_sales s WHERE s.sold_at >= :start AND s.sold_at < :end",
  },
  {
    dialect: "mssql" as const,
    purpose:
      "Fixture: produtos por quantidade vendida, com faturamento exibido e desempate por código.",
    sql: "SELECT s.product_id AS product, SUM(s.quantity) AS units, SUM(s.net_amount) AS revenue FROM fixture_sales s WHERE s.sold_at >= :start AND s.sold_at < :end GROUP BY s.product_id ORDER BY units DESC, product",
  },
  {
    dialect: "mssql" as const,
    purpose:
      "Fixture: bases do ticket médio com valor líquido de item não nulo e chave de venda composta por filial e número.",
    sql: "WITH sales AS (SELECT s.branch_id AS branch, s.sale_id AS sale, SUM(s.net_amount) AS sale_amount FROM fixture_sales s WHERE s.sold_at >= :start AND s.sold_at < :end GROUP BY s.branch_id, s.sale_id) SELECT SUM(v.sale_amount) AS revenue, COUNT(*) AS sale_count FROM sales v",
  },
  {
    dialect: "mssql" as const,
    purpose: "Fixture: média por item com valor presente, não ticket por venda.",
    sql: "SELECT 1.0 * SUM(s.net_amount) / NULLIF(COUNT(s.net_amount), 0) AS item_average FROM fixture_sales s WHERE s.sold_at >= :start AND s.sold_at < :end",
  },
] as const;
