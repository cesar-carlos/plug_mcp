# Console, navegação, acessibilidade e layout

[Índice](README.md) · [Contrato](../persona-v2/console.md#navegação-e-organização-visual) · [Implementação](../../web/src/persona-v2/PersonaConsole.vue) · [Teste de referência](../../tests/persona-v2-browser/ui-navigation-usability.spec.ts)

Para uma alteração visual, comece no componente e na [suíte de interface](../../tests/persona-v2-browser/). Ao mudar uma ação, aplique também a regra da funcionalidade. [Bases](fontes.md) · [Tokens](tokens.md) · [Gestão do Hub](../features/gestao-plug-server/README.md).

## Contexto, formulários e erros

Para o [painel de qualidade da IA e os casos sintéticos](../features/qualidade-ia/painel.md), comece pela projeção do operador e pelos testes de troca de persona.

[IA03](../features/qualidade-ia/ia03.md) distingue a busca da conexão pelo MCP
da comparação de revisões no editor. Ambas descartam respostas atrasadas. As
leituras editoriais usam o [contrato do catálogo](../persona-v2/catalog.md#descoberta-editorial-e-indicadores).
O painel da persona precede os editores. O simulador e o dicionário aparecem
logo após o seletor de rascunho salvo. Para validar essas jornadas, use
`ui-ai-quality.spec.ts`, `ui-query-semantics.spec.ts`, `ui-knowledge-preview.spec.ts`
e o cenário de simulação editorial de `persona.spec.ts`. Confirme que filtrar
indicadores mantém o mapeamento e que os atalhos abrem a seção antes de focá-la.
Teste também com uma persona sem bases, publicações ou tokens. O painel de
qualidade continua acessível e a busca orienta o cadastro sem presumir concessões.
Em Conhecimento, teste também o token informado na própria tela, a recusa de
outra persona e o descarte local sem revogação. Confira a expansão de resultados
longos em tela estreita sem repetir a busca.
Uma leitura bem-sucedida do editor de casos mantém o resumo da mesma persona.
Erro na leitura invalida o resumo e qualquer resposta em trânsito.

No console, recolher orientações nunca oculta falhas nem seu código de atendimento.
Cartões e seletor respeitam a confirmação de descarte. Roteiro e guia compartilham
a leitura da persona ativa e descartam respostas antigas, inclusive falhas.
Atalhos de treinamento movem o foco sem salvar, publicar ou alterar o rascunho.
Busca e navegação por teclado preservam foco e rascunhos; mudanças visuais não
disparam requisições, retry ou concessões. Validar regressões em navegador com
fixtures isoladas, incluindo telas estreitas e confirmação de ausência de escritas.

Buscas do console filtram somente registros já carregados e preservam seleção e
edições, sem persistir termos ou ampliar autoridade. Carregamento sob demanda
mantém guardas de descarte; erros de download não repetem efeitos nem recarregam
a página. A suíte rápida de UI usa APIs sintéticas por contexto e não certifica
os testes integrados; o comando completo da CI mantém ambas as rodadas.

Feedback de formulário usa validação nativa e mensagens sem valores sensíveis;
preserva edição não secreta após erro, sem reter credenciais ou sessão expirada.
Edição de persona associa apenas campos recusados pelo servidor ao formulário
que enviou a requisição. Links de erro abrem seções recolhidas para focar o campo,
sem descartar rascunhos ou repetir requisições.
Roteiro destaca próximo passo segundo estado do servidor, nunca concede acesso.
Revisão de impacto de fonte bloqueia duplicação antes da primeira espera; feedback
de processamento não autoriza retry. Avisos de revogação/integração explicam
acessos afetados sem prometer cancelamento de efeitos já executados.

Transporte do console não recomenda repetir POST/alteração após falha de rede
ou corpo ilegível. Resultado não confirmado exige conferir estado/listagem;
não equivale a receipt unknown, rollback ou falha comprovada antes do envio.
Nenhum retry automático; abort/contexto descartado não transfere resposta.

- O console de desenvolvimento está em `docs/persona-v2/console.md`. Aviso de
  indisponibilidade não conta como entrega.

## Identidade visual e navegação

Galeria de mascotes é apresentação local: assets fixados por revisão/hash/licença,
prévia opt-in com movimento reduzido e download manual. Escolher retrato só prepara
PNG; salvar reutiliza sessão/CSRF/CAS do ícone. Nunca anuncia instalação de Pet,
criação de Dot, mudança de avatar remoto ou ampliação de concessões.

Grupos de navegação são apresentação das rotas existentes, sem conceder acesso.
Edição da persona/ícone e disponibilidade ficam recolhidas na visão geral;
recolher preserva rascunhos e navegar mantém confirmação de descarte.

Ícone removido conserva revisão em marcador sem bytes. Recriação nunca reinicia
a revisão; CAS recusa abas antigas. `hasIcon` indica presença separada da revisão.
Leitura pública omite marcadores e personas suspensas; não altera autorização.
Editor bloqueia envio antes de ler arquivo, informa estados e só repete leitura
por ação explícita; arquivo inválido não descarta seleção válida anterior.
Resumo mostra aparência salva, nunca o rascunho local. Descarte não envia requisição.
Conflito ou confirmação perdida exige releitura explícita antes de novo envio,
preservando a seleção; falha de releitura mantém o bloqueio. Destaque de mascote
salvo vale apenas na sessão que o escolheu, sem classificação persistida.

## Navegador e regressões

- `test:persona-v2:ui` verifica somente UI com APIs simuladas por contexto, em
  servidor estático local sem banco. `test:persona-v2:browser` executa essa suíte
  e a integrada sobre um único build. A integrada mantém um worker porque
  compartilha a fixture PostgreSQL; não substituir gates por checks sintéticos.
  No CI, exigir as três partes da integração (`browser`, `browser-v2` e `browser-oauth`),
  com serviços independentes e um worker por parte. Preservar as verificações
  nativas em amd64 e arm64 e a validação da imagem exata antes do envio.

- Gates que reconstroem `web/dist` terminam antes da rodada final Chromium.
  Não alterar o build servido durante o ensaio. Banco/Redis de integrações legadas
  são fixtures separadas da geração v2; não converter schema para aproveitar
  um ambiente. Suítes PostgreSQL v2/cache/cadeia têm comandos e evidências próprios.

- Fixture Chromium usa globalSetup/teardown do runner no mesmo processo. Fecha
  HTTP, runtime e pools antes de remover somente bancos próprios e seu estado.
  Não usar rota HTTP de parada nem depender de kill da árvore de processos no
  Windows. Falha de teste também exige limpeza; falha de limpeza reprova a rodada.

- `test:persona-v2:browser`: Chromium e fontes PostgreSQL sintéticas independentes;
  persona vazia, publicação/preview, token restrito, troca de contexto e teclado.
  Hub sintético não homologa transporte real. Casos de cruzamento usam publicação
  e runner separado na fixture, sem endpoint de aprovação de relatório. A suíte
  respeita Retry-After do login; não desativa rate limit para acelerar testes.

Console v2: cobrir roteiro sem fonte, treinamento privado opcional ao catálogo,
erros locais nos editores SQL/cruzamento com foco após desbloqueio, descrição
associada e edição preservada; referência genérica training não inventa campo interno.
No editor externo, repetir para REST/MCP e contract; ausência do contrato na API
retorna apenas referência pública, nunca conteúdo ou caminhos internos arbitrários.
Cobrir também
diagnóstico seguido de revogação, token de outra persona, conexão sem SQL,
histórico isolado/paginado com horários iguais e metadados sem payload. Comparar
preview com snapshots exatos e preservar casos/CAS. Diagrama precisa de lista
equivalente; viewport reduzido não comprova zoom real de 200% ou leitor de tela.
