# IA02a · Referência lexical

[Plano](ia02.md) · [Corpus](../../../tests/evaluation/persona-v2-retrieval-corpus.ts) · [Regressão](../../../tests/evaluation/persona-v2-retrieval.test.ts) · [Contrato da busca](../../persona-v2/shared-knowledge.md#busca-lexical-e-grafo-concedidos)

## Reprodução

Executar `npm test -- tests/evaluation/persona-v2-retrieval.test.ts`. O teste
usa o compilador, a autorização, o índice e a busca de `PersonaConsumerCatalog`
com persistência em memória. Há duas fontes sintéticas, 35 skills concedidas e
uma sem concessão. A mesma bateria roda com índice frio, com índice reutilizado
e sem a skill oculta no catálogo. O termo exclusivo “safira” deve permanecer
invisível. A fixture não consulta um ERP nem mede respostas de um modelo.

## Referência antes da correção

Na busca da revisão `98c0ff5c`, os casos de alvo único de `retrievalSplit`
produziram as posições abaixo na ordem do corpus. Zero significa alvo ausente.
Recall@3 é a proporção de alvos encontrados nas três primeiras posições.
MRR é a média de 1/posição com contribuição zero para ausentes. Empate conta
uma pergunta quando as duas primeiras candidatas recebem a mesma pontuação.

| Conjunto  | Posições         | Recall@3 | MRR    | Empates no topo |
| --------- | ---------------- | -------- | ------ | --------------- |
| Ajuste    | 0, 4, 5, 1       | 1/4      | 0,3625 | 2/4             |
| Reservado | 1, 4, 2, 1, 1, 1 | 5/6      | 0,7917 | 2/6             |

- “NF” perde o único termo. Em “Vendas por UF”, a busca ignora “UF”, empata quatro skills e inclui outras dezesseis apenas por “por” na descrição comum da tabela. O alvo fica em quarto e a resposta indica corte.
- “Venda” também corresponde a “revenda” e “vendas”. A posição exata é a quinta. “Quanto entrou no caixa?” encontra recebimentos em primeiro porque há sinônimo revisado na fixture.
- Nenhum dos três controles negativos retornou correspondência. Esse número mede apenas perguntas sem cobertura. As correspondências irrelevantes entre candidatos de perguntas cobertas são observadas separadamente.
- “Margem” mantém duas definições. “Cooperativa” recupera duas skills pelo nome da fonte. Para “inventário”, vinte de 22 candidatas aparecem com `complete: false`.

## Resultado da busca integrada

Após IA02b a IA02d, `measureRetrieval` compara as mesmas perguntas, publicações,
fontes e permissões. Os testes de regressão verificam também a posição de cada alvo.
O empate é medido pela chave efetiva de classificação antes do desempate por slug.

| Conjunto  | Posições         | Recall@3 | MRR | Empates no topo |
| --------- | ---------------- | -------- | --- | --------------- |
| Ajuste    | 1, 1, 1, 1       | 4/4      | 1   | 0/4             |
| Reservado | 1, 1, 1, 1, 1, 1 | 6/6      | 1   | 0/6             |

“Vendas por UF” produz quatro candidatas em vez de preencher o limite com
correspondências de “por”. “Venda” vem antes de “revenda”. As duas consultas
ambíguas preservam as alternativas, os três negativos continuam sem resultados
e o corte de inventário permanece explícito. O [teste persistente](../../../tests/persona-v2/knowledge-context.postgres.test.ts)
confere que um item mais relevante posicionado depois dos vinte primeiros entra
na resposta, sem interferência de outra persona ou token.
Também verifica o caso negativo “Astronomia dos planetas” no simulador e em
`buscar_contexto`. A contração “dos”, isolada ou dentro de “pedidos”, não basta
para recuperar uma consulta sobre preço dos itens. O controle positivo “Preço
dos itens” continua recuperando a publicação pelos dois termos comerciais.

Para medir o custo local, aquecer o índice com uma rodada de `measureRetrieval`,
executar 120 buscas sequenciais alternando as quatro perguntas de ajuste e medir
o tempo de cada chamada com `performance.now()`. Usar o mesmo Node, coletar
memória antes e depois com `process.memoryUsage()` e `--expose-gc`. Repetir
sob carga comparável antes de afirmar ganho de desempenho.

Conservar o corpus e as referências ao comparar alterações futuras. O conjunto
pequeno serve para regressão. IA02e ainda precisa medir a escolha da IA e a
resposta final com o mesmo modelo e as mesmas concessões nas duas versões.
