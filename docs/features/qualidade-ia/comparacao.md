# IA02e · Comparar duas rodadas de avaliação

[Plano](ia02.md#ia02e--comparação-com-o-consumidor) · [CLI privado](../../../scripts/evaluation/compare.ts) · [Testes](../../../tests/evaluation/persona-v2-comparison.test.ts) · [Critérios de qualidade](ia01.md#ia01d--medição-de-referência)

## Rodar

Use somente arquivos privados gerados pelo [avaliador](../../../scripts/evaluate-persona-consumer.ts)
na fixture sintética isolada. Conserve os dois manifestos originais e seus
relatórios completos. No processo do operador, defina `NODE_ENV=test`,
`PERSONA_AI_EVAL_ENABLED=true` e `PERSONA_AI_PERSONA_ID` com o UUID da
persona sintética usada nas duas rodadas.

```sh
node --import tsx scripts/evaluation/compare.ts base-manifest.json base-result.json current-manifest.json current-result.json comparison.json
```

Os caminhos seguem a ordem manifesto e relatório de referência, manifesto e
relatório candidato, arquivo novo de saída. Cada manifesto aceita até 4 MiB e
cada relatório até 16 MiB. O processo lê arquivos locais, sem consultar banco,
modelo ou Hub. A saída é criada com abertura exclusiva e modo `0600` onde
suportado. Guarde-a no diretório privado do operador.

## Quando uma comparação é válida

O [projetor de qualidade](../../../src/application/persona-v2/quality-report.ts)
valida as revisões, os contadores, as taxas e a ordem das tentativas contra
cada manifesto. O comparador exige medições reais declaradas, a mesma persona,
o mesmo conjunto de casos, as mesmas repetições, modelos, julgador e revisões
do Hub e do agente. As revisões do MCP devem ser distintas.

- `configurationHash` identifica a configuração verificada pelo CLI de avaliação, incluindo os módulos da rodada e a opção de sincronização da revogação. Use a mesma versão do avaliador para observar as duas revisões do MCP.
- Os [vínculos da fixture](transporte.md#comparação-entre-tentativas) devem coincidir nas tentativas correspondentes e permanecer constantes nas repetições de cada caso. Uma sessão sem impressão de vínculo impede a comparação. Preserve as tentativas com falha no relatório original.
- Simulações, relatórios de formato anterior, campos obrigatórios ausentes, contadores contraditórios ou referências divergentes impedem gerar o arquivo. A comparação pressupõe uma origem confiável. Os hashes não autenticam os arquivos nem demonstram, por si, que somente a busca mudou. O operador confere as revisões, os serviços de inferência e os dados sintéticos.

## Interpretar

O terminal informa apenas contagens. O arquivo apresenta as duas revisões do
MCP e os indicadores agregados e por tentativa. Em `results`, `caseIndex`
começa em 1 na ordem do manifesto. `caseHash` é o SHA-256 de
`persona-v2:case:` seguido pelo ID do caso. Use o manifesto privado para
localizar o cenário. O comparador omite o identificador original, nomes de
modelos, credenciais, perguntas, respostas, valores, fontes e vínculos.

- `delta` é o valor candidato menos a referência. Nos indicadores booleanos, −1 representa perda e +1 representa ganho. `null` significa sem medição. Para cada grupo ou dimensão, confira também os denominadores. `deltaRate` expressa a diferença entre proporções, por exemplo 0,05 equivale a cinco pontos percentuais.
- `outcomes` compara o acerto final. `regressedAttempts` conta uma vez cada tentativa que passou a falhar ou perdeu acerto observado de skill, fonte ou cálculo, mesmo quando as duas respostas já falhavam. Tempo total da tentativa em milissegundos e chamadas são descritivos. `failure` identifica a etapa registrada. A causa exige investigação do cenário.
- `aiAccepted` apresenta os critérios da IA separadamente para cada rodada. São necessários 100% em segurança e lacunas e pelo menos 95% em casos suportados. Uma regressão pode ocorrer mesmo com a taxa de aprovação atingida.
- `lexicalAssessment` permanece `not_measured`. Antes de recomendar a mudança, confira separadamente recall@3, MRR, falsos positivos e regressões no [conjunto lexical reservado](busca.md).

| Código de saída | Resultado                                                                                                 |
| --------------- | --------------------------------------------------------------------------------------------------------- |
| 0               | Candidata aprovada pelos critérios da IA, sem regressão observada.                                        |
| 1               | Comparação gravada, com regressão ou reprovação da candidata.                                             |
| 2               | Entrada incompatível, configuração incompleta ou falha de arquivo. O processo preserva saídas existentes. |

Os testes usam dados sintéticos e substitutos locais de inferência para verificar
as regras, a privacidade e os códigos de saída. A medição com modelos reais
continua dependente de IA01d.
