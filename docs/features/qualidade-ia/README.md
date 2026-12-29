# Qualidade da IA e busca inteligente

[Prioridades do produto](../../persona-v2/remaining-plan.md#qualidade-das-respostas-da-ia) · [Regras globais](../../../AGENTS.md) · [Índice de implementação](../../implementacao/README.md)

**Estado inicial · Planejado.** Para assumir uma subtarefa, leia as regras globais,
esta página e somente a ficha do ID escolhido. As letras identificam entregas
independentes quando os pré-requisitos permitem. A numeração indica a frente,
sem exigir oito etapas em série.

## Primeira rodada em paralelo

| Agente | Subtarefa pronta para iniciar                                     | Entrega para os demais                                                                           |
| ------ | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| A      | [IA01a · Casos de negócio](ia01.md#ia01a--casos-de-negócio)       | Perguntas sintéticas, referências privadas por turno e divisão entre ajuste e avaliação.         |
| B      | [IA01b · Transporte isolado](ia01.md#ia01b--transporte-isolado)   | Sessão de leitura restrita, evidências da cadeia e teste de recusa.                              |
| C      | [IA01c · Modelo e julgador](ia01.md#ia01c--modelo-e-julgador)     | Adaptadores separados, versões identificadas e testes de isolamento das referências.             |
| D      | [IA02a · Referência da busca](ia02.md#ia02a--referência-da-busca) | Casos com siglas, termos ambíguos e negativos. Resultado da busca atual antes de mudar o código. |

B e C podem usar as [interfaces do avaliador](../../../tests/evaluation/persona-v2-evaluator.ts)
com dados simulados. A rodada real depende da disponibilidade da cadeia isolada, do
modelo e do julgador. Se algum faltar, registrar a pendência e seguir com o trabalho
offline, sem atribuir acertos à IA.

## Próximas rodadas

Assim que D concluir IA02a, distribuir IA02b e IA02c entre agentes livres.
Com IA01a e IA02a prontas, IA04a e IA05a também podem começar em paralelo.
Se houver disputa por agentes, concluir primeiro as duas frentes P0.

| Frente                             | Como dividir o trabalho                                                                 | Ponto de integração                                                               |
| ---------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| [IA01 · Avaliação](ia01.md)        | IA01d reúne A, B e C. IA01e apresenta os indicadores.                                   | Medir a versão original mesmo que a busca nova já esteja pronta em outra revisão. |
| [IA02 · Busca](ia02.md)            | Depois de IA02a, IA02b trata termos e IA02c ordena resultados em paralelo.              | IA02d integra e testa permissões. IA02e compara respostas com IA01d.              |
| [IA03 · Simulador](ia03.md)        | IA03a define a prévia. IA03b monta o painel e IA03c testa a jornada.                    | Usar a mesma classificação de IA02d e separar rascunho de publicação.             |
| [IA04 · Indicadores](ia04.md)      | IA04a mapeia sobreposições. IA04b e IA04c podem seguir juntas.                          | Comparar a apresentação das definições com os casos de cálculo.                   |
| [IA05 · Curadoria](ia05.md)        | IA05a identifica a lacuna. IA05b revisa a proposta e IA05c mede a correção.             | Relacionar o caso à publicação realmente reavaliada.                              |
| [IA06 · RAG experimental](ia06.md) | IA06a verifica necessidade e autorização. Só então IA06b e IA06c avaliam a alternativa. | Pode terminar com decisão de manter a busca lexical.                              |
| [IA07 · Entidades](ia07.md)        | IA07a especifica, IA07b implementa o mínimo e IA07c testa ambiguidades.                 | Somente para uma intenção que continuar falhando.                                 |
| [IA08 · Integração](ia08.md)       | IA08a verifica cada entrega. IA08b decide o próximo incremento.                         | Não aguardar experimentos opcionais para fechar uma correção independente.        |

## Coordenação e limites

- O coordenador distribui IDs, identifica a revisão de partida e reserva arquivos por agente. Compartilhar apenas contratos, exemplos sintéticos e resultados necessários. Quem depender de outro ID recebe a revisão e a evidência da entrega.
- Um único responsável integra alterações em arquivos comuns por rodada. IA01d cuida do avaliador e do formato de relatório, IA02d da busca em `consumer-catalog.ts`. IA08a coordena contratos MCP, instruções, navegação, rotas comuns, scripts, migrações e índices documentais. Os demais entregam módulos e testes próprios.
- Usar fixtures, portas, bancos e saídas de relatório distintos. Seguir [isolamento e testes](../../../.cursor/rules/testing.mdc#isolamento-e-gates). Nunca usar o ERP operacional, importar conversas ou compartilhar credenciais. Preservar trabalho paralelo.
- Toda consulta exige publicação e concessões vigentes. Revalidar antes de acessar conhecimento e antes de entregar. Nenhum resultado da busca, grafo, simulador ou avaliação autoriza execução. Preservar revogação imediata e aprovação humana de efeitos.
- Ao concluir um ID, informar revisão, arquivos, dependências, cenário reproduzido, comandos, resultados, limites e próximo ID. Distinguir implementação, validação offline, medição com modelo e bloqueio. O coordenador registra a evidência em [validação](../../persona-v2/validation.md) quando aplicável. Uma entrega local não altera o [aceite de clientes](../../persona-v2/acceptance.md).
