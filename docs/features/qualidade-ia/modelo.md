# IA01c · Consumidor e julgador de operador

[Subtarefa](ia01.md#ia01c--modelo-e-julgador) · [Contrato e limites de avaliação](../../persona-v2/consumer-evaluation.md#verificações-e-limites) · [Testes de regressão](../../../tests/evaluation/persona-v2-model.test.ts)

## Preparação da rodada

O [CLI](../../../scripts/evaluate-persona-consumer.ts) carrega
[model.ts](../../../scripts/evaluation/model.ts) e [judge.ts](../../../scripts/evaluation/judge.ts)
como módulos locais. São ferramentas de operador fora do servidor MCP. Usar a
fixture sintética isolada em dois processos de inferência confiáveis e separados.
O operador confere a procedência, os modelos carregados e as revisões, impede
saída de rede, retenção de conteúdo e compartilhamento de histórico entre eles.

Definir as variáveis apenas no processo privado da rodada.

| Variável                                                 | Conteúdo                                                     |
| -------------------------------------------------------- | ------------------------------------------------------------ |
| `PERSONA_AI_EVAL_ENABLED`                                | `true` somente durante o ensaio                              |
| `PERSONA_AI_MODEL_PORT`, `PERSONA_AI_JUDGE_PORT`         | Portas distintas em `127.0.0.1` de 1024 a 65535              |
| `PERSONA_AI_MODEL_NAME`, `PERSONA_AI_JUDGE_NAME`         | Identificadores exatos devolvidos pelos serviços respectivos |
| `PERSONA_AI_MODEL_REVISION`, `PERSONA_AI_JUDGE_REVISION` | Revisões exatas dos modelos, públicas no relatório           |

Manter credenciais fora de nomes, argumentos, arquivos de casos e relatórios.
O [cliente HTTP](../../../scripts/evaluation/model-client.ts) não envia credenciais,
segue redirecionamentos ou repete chamadas. As portas distintas e a conferência
dos nomes não atestam a identidade dos serviços. Registrar separadamente os
artefatos de inferência, a configuração de amostragem e a revisão dos scripts.

Com as variáveis e o transporte verificados, substituir os caminhos privados
do exemplo. A saída deve apontar para um arquivo novo.

```sh
npm run evaluate:persona-consumer -- ./manifesto-privado.json ./transporte-isolado.ts scripts/evaluation/model.ts scripts/evaluation/judge.ts ./resultado-novo.json
```

## Contrato local

- O cliente envia `POST /v1/chat/completions` com `model`, `messages`, temperatura zero, objeto JSON em `response_format` e `stream: false`. Limita cada chamada a 60 s, 2 MiB de entrada e 512 KiB de saída. Usa `max_tokens` de 8192 para o consumidor e 256 para o julgador. Exige HTTP 200, JSON e uma única escolha completa (`finish_reason: stop`) com `message.content` em JSON textual.
- O consumidor vê instruções, ferramentas de leitura anunciadas, pergunta, histórico da tentativa e conteúdo das chamadas executadas. A cada passo produz `{tool, args}` ou a resposta estruturada com decisão, texto e linhas. Contexto e diagnóstico seguem o [schema](../../../tests/evaluation/persona-v2-contract.ts). O adaptador limita cada turno a 32 ferramentas e uma conclusão. O avaliador mantém o limite de 32 ferramentas para a tentativa inteira.
- O [avaliador](../../../tests/evaluation/persona-v2-evaluator.ts) confere decisão, linhas, execução e requisitos comportamentais antes de solicitar o julgamento. Somente o julgador recebe a referência da decisão, linhas, fontes e publicações. Ele confronta a explicação, origem, filtros, unidades, horário disponível, limitações e esclarecimento. Cada dimensão precisa de uma resposta booleana e qualquer negativa reprova o turno.
- Fixar unidades e filtros relevantes nas referências sintéticas e exigir contexto nos cenários aplicáveis. O julgamento textual depende da evidência disponível. A ferramenta não deduz dados de negócio de metadados nem certifica aderência de um modelo por meio de um simulador.
- Para avaliar continuações, o julgador recebe as perguntas anteriores da tentativa. Não recebe respostas de referência dos turnos anteriores.

## Validação local

`npm test -- tests/evaluation/persona-v2-model.test.ts` usa dois servidores
HTTP efêmeros com respostas predeterminadas.
[A integração do CLI](../../../tests/evaluation/persona-v2-cli.test.ts) inicia
um subprocesso Node com transporte sintético. Ela confere as revisões da cadeia,
a separação das referências e a sanitização do relatório. O julgador de teste
é marcado como `harness`, portanto o CLI deve retornar código 1 e
`accepted: false` mesmo com todos os casos simulados aprovados.
Executar ambos com `npm run test:evaluation`. A validação mede o protocolo e a
aplicação do veredito. A medição com inferência e cadeia isolada permanece
em [IA01d](ia01.md#ia01d--medição-de-referência).
