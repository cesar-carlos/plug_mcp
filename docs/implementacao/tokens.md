# Emissão, edição, rotação e delegação de tokens

[Índice](README.md) · [Contrato](../persona-v2/console.md#tokens) · [Implementação](../../src/application/persona-v2/delegated-tokens.ts) · [Teste de referência](../../tests/unit/persona-v2/token-issuance.test.ts)

[Formulário](../../web/src/persona-v2/TokenEditor.vue) · [Teste de transporte](../../tests/persona-v2-browser/ui-token-transport.spec.ts) · [Consentimento](oauth.md). Para permissões por conta, use a [gestão da persona](../features/gestao-plug-server/persona-runtime.md).

## Segredo e confirmação perdida

Após emissão ou rotação confirmada, o console abre e focaliza Copiar e usar token. O segredo fica mascarado e somente em memória; copiar exige clique e informa sucesso ou alternativa manual. Sem segredo disponível, a tela explica a impossibilidade de recuperação e orienta a rotação explícita, que invalida o valor anterior. Teste de conexão é opcional e recolhido. Não há cópia, rotação ou retry automático.

Revogar um token no console preserva a edição de outro. Listagem com falha não
afirma ausência de tokens; disponibilidade OAuth com erro encerra carregamento
e permite somente nova verificação explícita.

Gestão de tokens bloqueia salvar/rotacionar/revogar após confirmação perdida
até releitura explícita bem-sucedida. Preserva edição até descarte confirmado
e limpa Bearer exibido; segredo de rotação perdida não é recuperável por leitura.
Emissão incerta bloqueia o formulário da persona até leitura explícita e nova
decisão humana. Nova emissão limpa concessões selecionadas; não correlacionar
cadastros por nome nem prometer idempotência. Estado fica só em memória da sessão.

## Concessões e limites do formulário

Formulários de tokens recolhem seções e finalidades sem desmontar campos ou
alterar concessões. Administração e detalhes do resumo começam fechados;
expandir/recolher campos é apresentação local, sem requisição ou persistência.
Busca e filtro de selecionadas preservam concessões fora da lista visível.
Agrupamento usa identidade da fonte; finalidades agrupadas são apresentação,
sem fundir fontes, truncar capabilities ou alterar a autorização enviada.

POST administrativo de emissão/edição/rotação de tokens tem teto JSON UTF-8 de
1 MiB; demais rotas conservam 64 KiB. Console e servidor compartilham o teto,
recusam excesso com REQUEST_TOO_LARGE/413 antes da mutação e preservam edição,
sem retry, truncamento ou mudança das concessões/delegação. Schemas e autoridade
continuam independentes do limite de transporte. Contrato: console.md.
Medidor inclui delegação e avisa em 80%; excesso bloqueia envio sem mudar seleção.
X-Request-ID nasce no servidor; código exibido exige UUID válido. Logs técnicos
limitam-se a ID, rota fixa, status, teto e bytes declarados/recebidos do parser,
sem URL/corpo/concessões. Não substitui auditoria ou garante idempotência.

Concessões SQL no console usam efeitos e capabilities do snapshot publicado;
SELECT auxiliar segue a mesma regra de domínio usada pela autoridade. Adicionar
operação exige escolha explícita e inicia aprovação adicional. A política humana
da skill permanece obrigatória; seleção não prepara/executa nem amplia tokens
existentes. Publicação suspensa/incompleta não pode ser adicionada.
Capacidade externa no console exige skill e operação exatas da publicação.
Selecionar concede ambas explicitamente, sem efeitos SQL; ações iniciam com
aprovação adicional. Editor permite retirar a operação sem apagar concessões
independentes. Administração de integração não concede sua execução.

## Setups do consumidor

Setup de rotação do token originador requer gerenciar_tokens, consentimento e
delegação vigentes, reautenticação humana e confirmação no navegador. Preserva
concessões/prazo e invalida Bearer anterior/derivados no commit do consumo único.
Novo segredo somente na resposta POST, sem recuperação por GET/MCP. Resposta
perdida exige console, sem reenvio automático. Contrato em oauth.md.

Emissão limitada usa proposta imutável no setup, prazo explícito e teto de
concessões/delegação/consentimento vigente. Login e confirmação humana no POST;
consumo, novo token e auditoria fazem commit juntos. Não altera o originador,
não amplia delegação e não devolve segredo por MCP. Mudança exige outro link.

## Regressões

- Tokens: abertura/recolhimento da emissão não perde rascunho; resumo não concede
  autoridade. Exercitar limite de sete dias/expiração, filtros e cancelamento dos
  diálogos sem POST, com Escape e restauração de foco. Fixtures devem abrir Novo
  token explicitamente e confirmar os diálogos visíveis, sem autoaceitar alertas.

- Delegação no console: falha de leitura e confirmação perdida devem preservar
  seleção, focar erro e bloquear nova mutação até leitura explícita. Descartar
  edição exige confirmação; recuperação não repete POST nem concede autoridade.
