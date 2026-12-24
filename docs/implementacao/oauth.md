# OAuth da persona, consentimento e setups de fonte

[Índice](README.md) · [Contrato](../persona-v2/oauth.md) · [Implementação](../../src/application/persona-v2/oauth.ts) · [Teste de referência](../../tests/persona-v2/oauth.postgres.test.ts)

[HTTP](../../src/infrastructure/http/persona-v2-oauth.ts) · [Revogação no console](../persona-v2/console.md#conexões-oauth). A [conexão de gestão](../persona-v2/gestao-oauth.md) tem autorização independente.

## Entrada e descoberta

Persona-v2: `/mcp/chatgpt` exige access OAuth desde initialize, scope
`se7e:persona`, perfil opaco por persona e revogação terminal apenas da conexão
atual, mediante solicitação humana. `/mcp` mantém token manual. Não transportar
`obter_contexto_sessao` nem identidades legadas. Contrato: `docs/persona-v2/oauth.md`.

OAuth v2 habilitado com allowlist vazia permite descoberta pública, sem autorizar
clientes, consumir códigos/refresh ou entregar dados. Cadastro posterior exige
client ID CIMD e callback reais exatos; não herdar allowlist legada nem aceitar
curingas. HTTPS, PKCE, consentimento e revalidações permanecem obrigatórios.

OAuth v2 usa stores próprios, `se7e:persona`, seleção explícita e invalidação
conservadora de derivados após mudança do originador. Revalidar deadline do
access dentro das transações. Revogação atual não atinge outras conexões.

## Consentimento, revisão e revogação

A revisão de consentimento OAuth organiza concessões em grupos recolhíveis, com seleção explícita de todos/nenhum por grupo e contagens locais. Nenhum item começa selecionado; seleção em lote não inclui fontes/dependências de outros grupos nem amplia o token. Limites opcionais preservam valores ao recolher. Aprimoramento usa script estático autorizado por hash CSP, sem rede ou persistência; sem JavaScript a seleção individual continua disponível. Cancelar não exige validar limites opcionais.

Edição exclusivamente editorial da persona preserva a conexão OAuth: a barreira
persistida oauth_version_floor permite atualizar o contexto na entrada access/refresh,
sem alterar concessões ou prazos. Suspensão/recuperação e mudanças de autoridade
avançam a barreira. Revalidações em voo continuam exigindo revisão exata; não
ignorar tokenVersion, revogação, expiração, consentimento ou replay. Migration
0055 não recupera contextos invalidados antes da sua aplicação.

Gestão administrativa de conexões é exclusiva do responsável Client no console:
lista paginada por persona, consentimento imutável e revogação por hash exato.
Não revoga originador ou outras conexões, não restaura concessões e não testa
ChatGPT/autoridade remota. Histórico sem data permanece não registrado.

## Setup de fonte

- Setups de fonte são tools condicionais a gerenciar_fontes e delegação vigente
  do hub; OAuth exige seleção explícita. Argumentos nunca contêm segredos.
  Devolver link completo ao responsável para autenticação humana no navegador;
  cadastro não amplia token e rotação não reassocia treinamento.

Setups v2 de fonte exigem gerenciar_fontes, consentimento quando OAuth,
delegação opaca Client/persona/origem e reautenticação humana. Código/CSRF
por hash, contexto cifrado, até 15 minutos e consumo na transação da credencial
e auditoria. GET não consome. Prova remota fora da transação, novamente antes
da escrita; revalidar prazos/versões locais nela. Não prometer atomicidade
distribuída. Demais permissões/setups: docs/persona-v2/oauth.md.

## Testes

`persona:https-check` prepara somente discovery/pacote/CIMD da homologação v2,
sem credenciais ou banco; sucesso não certifica isolamento ou conexão no cliente.
Não substituir esse check pelo `chatgpt:check` legado. Procedimento no contrato OAuth v2.

OAuth v2: `tests/persona-v2/oauth.postgres.test.ts` e
`tests/browser/persona-v2-oauth.spec.ts` usam PostgreSQL dedicado. Chromium/CIMD
com certificado e resolução sintéticos não comprovam instalação privada ou DNS
público; documentar separadamente. Não reutilizar stores legados.
