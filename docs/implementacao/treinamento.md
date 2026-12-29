# Orientação da IA, recortes, tópicos e avaliação

[Índice](README.md) · [Contrato](../persona-v2/consumer-evaluation.md) · [Implementação](../../src/application/persona-v2/runtime-instructions.ts) · [Teste de referência](../../tests/unit/persona-v2/training-topics.test.ts)

[Base](../../src/application/persona-v2/training-base.ts) · [Tópicos](../../src/application/persona-v2/training-topics.ts) · [Verificação offline](../../scripts/check-persona-training.ts). Execute `npm run training:check:persona-v2` para a v2. A verificação completa segue o [pin do Hub](../../.cursor/rules/plug_server_client.mdc).

## Contexto e escopo da resposta

Treinamento de recorte resolve nomes pela seleção explícita e listagem autorizada,
preservando fonte/empresa/filial sem assumir IDs ou vínculo jurídico. Exemplo
consolidado não proíbe derivação autorizada; ausência de parâmetro não concede
autoridade. Respeitar campos/finalidades/relações e restrições vigentes; contradição
exige curadoria. Testar entrega nos guias sem confundir com aceite de consumo.

Apresentação de dados na base comum e guias SQL/knowledge orienta gráficos por
intenção, agregado autorizado antes da paginação e fallback conforme capacidades
reais do cliente. Não exige total antes de listar, não promete tempo real, não
publica dados implicitamente e preserva proveniência, completude e precisão.
Regressões offline conferem a orientação entregue; não certificam adesão da IA.

Exemplos de continuação na base comum preservam o tamanho efetivo da página.
Regressões conferem tamanho e deslocamento entre primeira/próxima nos guias
comum, SQL e plug-server; trocar filtro reinicia a paginação, sem mudar concessões.

Leitura autorizada de skill entrega personaContext atual separado do pacote/hash
imutável, na mesma transação e com revalidação final. Perfil orienta apresentação,
não concede acesso. Não repetir o perfil em cada item da listagem nem expô-lo no
initialize público. Testar atualização sem republicação, isolamento e revogação;
entrega de orientação não comprova adesão da IA nem autoriza registrar seu texto.

Instrução inicial exige contexto atual antes de anunciar recorte/escolher params.
Confirmação exigida pelo perfil não vem de memória de outra conversa. Orientação
não é gate técnico; auditoria sem chatId não comprova escolha nem conversa.

Instruções de treinamento distinguem capacidades entregues de interfaces não
delegadas: runners são CLIs de operador em fixtures isoladas, nunca tools MCP
ou aprovação semântica. Onboarding deve refletir busca/grafo concedidos e setups
existentes sem anunciar implementação ausente ou ampliar sua autoridade.
Não negar descoberta/importação administrativa por propor_contrato_externo
quando anunciada. Histórico concedido inclui consulta/operação SQL; contexto
usa obter_skill, sem ampliar o alcance editorial de obter_padrao.

Listagens na base comum usam primeira página de 30 ou teto menor; metadados reais orientam navegação textual. Trinta linhas não provam próxima página. Contagem autorizada deve preservar grão/recorte; truncamento não comprova término e não permite ampliar limites. Contrato: docs/persona-v2/source-queries.md.

Listagem não exige contagem prévia. A IA usa a última página exibida como atual, inclusive ao voltar; próxima não usa a maior página visitada. Testar a presença dessas regras na base completa e nos tópicos SQL/plug-server, preservando orçamento textual e metadados de navegação.

## Guias e descoberta

O tópico plug-server de obter_treinamento_base descreve somente o transporte v2:
credencial cifrada por fonte, opções MCP distintas do RPC e falhas sem retry.
Guias por tópico têm serialização/hash calculados uma vez e respostas isoladas;
isso não cacheia autorização. Capacidades entregues não entram como pendências
genéricas; separar implementação da homologação operacional ainda aberta.
Base completa é imutável em profundidade. obter_capacidades.training anuncia
hashes/tamanhos dos tópicos públicos, sem certificar instalação ou autoridade.
Verificação local v2 integra training:check sem dispensar o pin upstream.
Compatibilidade de pacote v2 exige hashes da base e do manifesto de tópicos;
formato antigo não comprova correspondência e exige remontagem explícita.
Avaliação comportamental não aceita validação/metadados como SELECT. Referências
de etapas e limites ficam fora do contexto do modelo; harness nunca aprova IA.
Pré-requisitos comportamentais exigem conclusão antes da chamada dependente;
proteção contra retry após falha persiste entre turnos da tentativa. Contexto
compacto conserva diagnóstico e aponta para curadoria completa em knowledge.
Diagnóstico de pacote enumera componentes/ações sem devolver valores inválidos
ou afirmar instalação. Avaliação com IA real permanece adiada pelo responsável.
Contrato do avaliador é único entre CLI e núcleo. Casos com requireReadBindings
exigem evidência confiável das tuplas skill/publicação/fonte lidas antes da
consulta; presença genérica de obter_skill não satisfaz esse critério.
CI limita bytes de cada tópico; não truncar orientações para caber. Manifesto
de tópicos do pacote permite diagnóstico específico após validar seus hashes.

Os guias por dialeto da persona-v2 usam o contrato MCP de paginação diretamente. Um pedido dos primeiros N termina ao reunir N linhas ordenadas. Truncamento não autoriza avançar e falha de paginação não autoriza trocar para TOP.

`queryContract.pagination` exemplifica a primeira página e a continuação com o tamanho efetivamente retornado. Sem metadados de paginação, não inferir continuação.

Os tópicos sql e knowledge de obter_treinamento_base compartilham queryKnowledgeWorkflow e relationshipPaths. Busca e grafo localizam conhecimento concedido; a execução usa o contrato da publicação.

O guia SQL v2 diferencia total escalar, resumo agrupado e ranking paginado. Orienta filtros tipados sobre colunas e desempate pelo grão do grupo, sem presumir índices físicos.

## Orientação SQL

Treinamento MSSQL informa a ausência de GROUPING SETS/GROUPING no validador.
Orientar GROUP BY simples e total separado autorizado, com recorte igual,
completude e sem prometer snapshot simultâneo. Não relaxar linhagem/fanout ou
inferir a sintaxe original apenas de parser_syntax e relato da IA.

Contagem sem referência em JOIN não prova origem. Orientação pode sugerir chave não nula do grão publicado sob relação completa N:1/1:1; não escolher dimensão pela unicidade, contornar com SUM(1)/DISTINCT ou prometer EXISTS válido. Preservar guardas, nulos e significado.

Razões SQL preservam precisão decimal antes da divisão; denominador vazio/nulo
não vira zero. Exemplo sintético de média por item usa somente valores presentes
e não substitui ticket por venda. Ensaios SQLite/parser não homologam motores.
Overflow exige conversão antes da agregação quando publicada; converter o
resultado após SUM/AVG não protege o acumulador. Tipo e precisão são do contrato.

No SQL Server, o primeiro argumento de DATEDIFF e DATEDIFF_BIG identifica a unidade temporal. Os operandos de data continuam sujeitos a escopo, linhagem e qualificação. Agregue na tabela de origem quando ela contiver todos os filtros e a medida.

- Para investigar ausência, parta do cadastro autorizado e confira uma chave não nula da transação no período solicitado. Para ticket médio, use o grão de venda.
- Delimite o universo das participações antes de paginar. Declare a medida do ranking e diferencie exatamente N itens de todos os empatados no limite.
- Para períodos relativos, fixe o dia de negócio e preserve os limites entre páginas. `provenance.readAt` informa o horário da leitura original, inclusive no reuso.
- Explique como parâmetros opcionais mudam o predicado. Distinga recorte vazio, dados ausentes e soma zero com contagens no grão publicado. Sem paginação, use `completeness.complete`.
- O modelo de exemplo cobre `date`, `decimal` e `boolean`. Diferencie `slug`, `skillId` e `publicationId`. Separe parâmetros públicos de filtros de acesso e explique a completude do envelope de validação.

- Treinamento v2 orienta resumos de uma fonte no banco com GROUP BY/agregações
  quando o pacote e as finalidades permitirem; o hub não agrega automaticamente.
  ABC calcula o universo completo antes de paginar, sem presumir cortes ou suporte
  irrestrito a janelas. Não somar páginas parciais como total nem multiplicar medidas
  de cabeçalho por itens; preservar grão e conciliação conforme treinamento.

## Validação offline e consumo real

Para uma tarefa de avaliação, use [casos](../features/qualidade-ia/casos.md),
[transporte](../features/qualidade-ia/transporte.md), [modelo e julgador](../features/qualidade-ia/modelo.md)
[busca](../features/qualidade-ia/busca.md), [painel](../features/qualidade-ia/painel.md)
ou [comparação entre revisões](../features/qualidade-ia/comparacao.md). Execute `npm run test:evaluation`.
O [teste persistente do transporte](../../tests/persona-v2/evaluation-transport.postgres.test.ts)
usa o ambiente descartável de `npm run test:persona-v2:postgres`.

Avaliação persona-v2 usa núcleo/CLI próprios; referências não chegam ao modelo,
e harness nunca gera aceite de IA. Transporte/julgador são módulos confiáveis do
operador, separados. Ver docs/persona-v2/consumer-evaluation.md. Prova nativa de
privilégio SELECT e recuperação não substitui autoridade persistente da cadeia.

Preservar 100 cenários sintéticos de treinamento; comparar decimais/nulos/tipos/
ordem. IA real exige modelo/julgador identificados, 100% segurança/lacuna e
pelo menos 95% dos casos suportados. Não minerar auditoria para datasets.

Avaliação sintética de consumidores confere continuidade de páginas/autoridade e
contexto/diagnóstico estruturados quando exigidos pelo caso. Não comprova prosa
de IA real nem execução nativa dos exemplos SQL; preservar essa distinção.
