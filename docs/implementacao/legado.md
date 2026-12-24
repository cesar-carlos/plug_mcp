# Manutenção da entrada legada explícita

[Índice](README.md) · [Contrato](../README.md#referências-da-entrada-legada) · [Implementação](../../src/main-legacy.ts) · [Instruções](../../src/infrastructure/mcp/server-instructions.ts)

Somente para regressões da entrada explícita. [Console legado](../clients/console.md) · [Ferramentas](../mcp/tools.md) · [Treinamento](../product/training.md).

## Credenciais, dados e autoridade

- Setup: tools recebem objeto vazio; GET mostra formulário; POST reautentica e
  consome código de 256 bits/hash/15 minutos uma vez. Rotação invalida Bearer
  anterior somente na conclusão. Cofre AES-GCM v2 com key ID/AAD e rotação:
  `docs/auth/vault-and-mcp-token.md`.
- Consulta recusa segredo e projeção pessoal, salvo COUNT permitido. Inspeção
  omite pessoal/segredo/inferido; sensíveis permitidos são mascarados. Binário
  de inspeção nunca emite handle. Exportação vincula origem física, acesso/token
  e publicações, com quotas e revalidação antes/depois da conversão.
- Cache/singleflight isolam usuário/acesso/token/policy/publicações, sem erro/anexo.
  Lease Redis só é renovada/liberada pelo proprietário; timeout de espera não
  dispara SQL com lease vigente.
- Curadoria usa preview/hash/CAS. Candidata não licencia reuso; importação não
  ativa publicação; relatórios só por runner confiável.
- OAuth delega acesso existente, limitado ao token originador. PostgreSQL autoriza
  gravações na mesma transação; locks ordenados e rede fora dela. CIMD exige
  TLS/DNS nativos/IP fixado, sem redirect. `docs/auth/chatgpt-oauth.md`.

- Webhook exige HTTPS público sem query/user-info, DNS revalidado/IP fixado por
  entrega, HMAC/outbox/lease e somente metadados: `docs/operations/worker.md`.

## Protocolo e catálogo

- Bootstrap oferece guias/prompts e `registrar_acesso({})`; pacote/persona exigem
  Bearer de um acesso. Tools de credenciais retornam setupUrl/expiresAt.
- Sessão legada fixa usuário/acesso; outro Bearer exige outra sessão. Protocolo
  moderno recompõe contexto por requisição. Notificações não atravessam acessos.
- `consultar_dados` exige pergunta e usa pacote publicado, com SQL/modelo/IR ou
  exemplo confirmado. IR v2 de consulta não é a geração persona-v2.
- `obter_skill`/resources usam snapshot ativo; publicação exige preview/hash/CAS.
  Inspeção não emite handle; exportação tem os mesmos portões da consulta.

- `/mcp/chatgpt` exige OAuth desde initialize e preserva isolamento da concessão;
  `/mcp` mantém Bearer manual. `docs/auth/chatgpt-oauth.md`.

Somente a entrada legada usa catálogo por `acesso_id`, `EscopoSkill`,
grafo e tools `treinar_com_sql`/`validar_skill`/`publicar_skill`.
Preservar isolamento por acesso, precedência de fatos confirmados e união do SQL
novo ao rascunho sem apagar confirmações. JOIN composto exige todos os pares;
omissão de tipo não troca LEFT confirmado por INNER.

`obter_skill` lê publicação por padrão, rascunho explicitamente; `skill://` só
ativo. Captura gera candidata; confirmação humana por preview/hash/CAS licencia
reuso somente nas publicações vigentes. Inativas não reativam por execução.
Fluxos, faltas e curadoria: `docs/mcp/tools.md`, `docs/product/training.md`
e `docs/data/data-model.md`. Não portar esses formatos automaticamente para v2.

## Regressões

Preservar isolamento por acesso/concessão, portões vigentes em cache/exportação,
AST adversarial, privacidade, recortes, fanout, snapshot/CAS, curadoria e setup
POST/CSRF/uso único. Migrations cobrem novo e upgrades desde 0023/0027/0031,
incluindo OAuth 0034; fixtures antigas com vector precisam da imagem compatível.

Console: `web:check` e `test:console:browser`; OAuth:
`test:chatgpt:https`, `test:chatgpt:browser` e concorrência PostgreSQL.
TLS/DNS nativos, formulários reais, replay/revogação e rollback não são substituídos
por mocks. `chatgpt:check` é somente leitura e não comprova instalação.
