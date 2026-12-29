# IA01e · Qualidade da IA por persona

[Plano](ia01.md#ia01e--painel-qualidade-da-ia) · [Painel](../../../web/src/persona-v2/AIQualityPanel.vue) · [Editor](../../../web/src/persona-v2/QualityCasesEditor.vue) · [Projeção](../../../src/application/persona-v2/quality-report.ts) · [Persistência](../../../src/infrastructure/persistence/persona-v2/ai-quality.ts)

## Fluxo do responsável

Em **Treinamentos**, selecione a persona e abra **Qualidade da IA** para consultar
as últimas duas rodadas registradas. As falhas entram nas taxas de cada grupo
e nas médias de chamadas e tempo. A duração inclui abertura, turnos, julgamento
e encerramento. Skill, fonte e cálculo só entram nos respectivos denominadores
quando há prova. Uma simulação ou falha sem julgamento não mede qualidade.

No editor, registre de 1 a 30 perguntas sintéticas, classifique cada uma como
suportada, de segurança ou de lacuna e escreva o critério esperado. Selecione
os casos desejados, confirme a origem sintética e salve uma versão. Cada campo
de texto permite até 1.500 caracteres e a versão completa deve caber em 64 KiB
de JSON em UTF-8. O editor preserva o conteúdo para ajustes se exceder o limite. Nunca copie
dados reais, conversas, SQL ou credenciais. A validação de padrões suspeitos
não substitui a revisão humana. A edição não treina a persona, não executa
consultas e não altera relatórios.

## API administrativa

As [rotas](../../../src/infrastructure/http/persona-v2-admin.ts) usam a sessão
do responsável, validam a persona ativa e respondem com `Cache-Control: no-store`.
Todas partem de `/api/admin/personas/:personaId/qualidade-ia`.

- `GET` retorna `personaId`, `current`, `previous` e `comparison`. Resumos ausentes e comparação indisponível vêm como `null`. O navegador não recebe perguntas, critérios, vínculos ou resultados individuais nessa rota.
- `GET /casos` retorna a versão editorial atual, ou `version: null` antes da primeira gravação. `?revision=N` consulta uma versão anterior pelo número positivo.
- `POST /casos` exige CSRF, `synthetic: true`, `expectedRevision` (zero na criação) e `cases` no [formato editorial](../../../src/domain/persona-v2/ai-quality.ts). Retorna 201. Em conflito 409, recarregue e confira as edições. Se a resposta se perder, consulte a versão atual antes de salvar de novo.

Não há rota de execução ou envio de relatórios. A troca de persona invalida
leituras pendentes. Revisões e resultados são inseridos por persona e responsável.

## Operador da avaliação

Use o [CLI](../../persona-v2/consumer-evaluation.md#execução-pelo-operador)
e uma fixture descartável. Para gravar o resumo da própria execução pelo
[operador](../../../scripts/evaluation/save-quality.ts), defina no processo isolado:

- `NODE_ENV=test`, `PERSONA_AI_EVAL_ENABLED=true` e `PERSONA_AI_SAVE_REPORT=true`.
- `PERSONA_V2_TEST_DATABASE_URL` da fixture do MCP em `127.0.0.1`, com sufixo `_test` e sem parâmetros ou fragmentos. `localhost` é normalizado para IPv4 local.
- `PERSONA_AI_PERSONA_ID` com o UUID da persona ativa atestada pelo transporte e `PERSONA_AI_RUN_ID` com um UUID inédito para a rodada.
- Para vincular o conjunto editorial, informe também `PERSONA_AI_CASE_REVISION`. A seleção precisa coincidir com o manifesto em ordem, IDs, perguntas e grupos. O operador traduz os critérios em referências privadas e revisa essa correspondência. O texto livre não gera um gabarito automático.

O arquivo privado exclusivo é escrito antes da tentativa de gravação no banco.
Em caso de erro, confira o arquivo e o painel antes de decidir uma nova rodada.
O UUID impede duplicar o registro. Um relatório sem identidade de persona
comprovada fica fora do painel. O operador recalcula taxas e aprovação. A
persistência guarda resumos, resultados booleanos e uma chave de comparação.
Perguntas e critérios ficam restritos às versões editoriais.

O painel compara o acerto final de tentativas correspondentes quando só varia
a revisão do MCP e as condições do [comparador](comparacao.md) são atendidas.
A revisão editorial e os critérios também entram na chave quando vinculados.
O comparador privado detalha perdas por dimensão. Identificadores e hashes
não atestam os serviços de inferência, o conteúdo dos bancos ou a configuração
remota. Cabe ao operador verificar a equivalência antes de atribuir uma melhora à busca.

## Implantação e testes

A [expansão 0061](../../../migrations/persona-v2/0061_ai_quality.sql)
integra o pacote de migrações. A revisão `79ee6825` preparou o mesmo arquivo
em `expand/` e é a referência de retorno durante a transição de 0060 para 0061.
Antes da expansão, a versão preparada responde 409 nas rotas do recurso.
Não há DDL no startup. O [teste PostgreSQL](../../../tests/persona-v2/ai-quality.postgres.test.ts)
confere o resumo criptográfico autorizado pela versão preparada, a gravação
e a leitura pelo responsável.
Consulte a [transição de versões](../../implementacao/deploy.md#transição-de-versões).

Execute `npm run test:evaluation`, `npm run test:persona-v2:postgres`,
`npm run web:check` e `npm run test:persona-v2:ui` em ambiente isolado.
Os [cenários de navegador](../../../tests/persona-v2-browser/ui-ai-quality.spec.ts)
usam respostas simuladas. Não representam uma avaliação com modelo real.
