# Integrações externas REST e MCP remoto

[Índice](README.md) · [Contrato](../persona-v2/external-integrations.md) · [Implementação](../../src/application/persona-v2/external-integrations.ts) · [Teste de referência](../../tests/unit/persona-v2/external-discovery.test.ts)

[Gestão](../../src/application/persona-v2/integration-management.ts) · [Ações](../../src/application/persona-v2/external-actions.ts) · [Conciliação](../../tests/unit/persona-v2/external-reconciliation.test.ts).

## Cadastro, estado e credenciais

Cadastro direto REST/MCP pelo responsável usa sessão Client, CSRF, confirmação e
reautenticação do mesmo Client; não fabrica token/delegação. UUID da tentativa
impede replay. Credencial técnica cifrada e integração inativa; nenhum contrato,
grant ou chamada externa nasce do cadastro. Após erro, conferir lista pelo UUID
antes de nova tentativa explícita. Segredos só no navegador; nunca recuperar
credenciais ou reenviar automaticamente. Setups de consumidores são separados.

Gestão de integrações no console tem CAS/fingerprint e sessão Client. Suspensão
é distinta de aguardar publicação; bloqueia rede/novas publicações e consome
prévias. Recuperar só remove suspensão. Rotação reautentica o mesmo responsável,
preserva destino/tipo/suspensão e desativa contratos anteriores, sem tocar journal
ou reenviar efeitos. Contrato: external-integrations.md.

Setups de integração exigem gerenciar_integracoes, consentimento e delegação,
reautenticação e confirmação humana. Cadastro/rotação guardam credencial própria
cifrada e consomem o setup junto à auditoria; rotação fixa destino/tipo/versão.
Integração e operações permanecem inativas. Nenhuma descoberta, chamada externa,
publicação ou concessão é feita pelo setup. Contrato em oauth.md.

## Descoberta, edição e concessões

Descoberta MCP administrativa usa apenas initialize/tools/list, HTTPS protegido,
paginação limitada e revalidação antes do envio/entrega. OpenAPI JSON é local,
com gramática fechada sem remoção de constraints. Aplicar só prepara formulário;
salvar cria rascunho com integração/versionamento vigentes. Não publica ou concede
acesso, nem executa ferramentas. Contrato: external-integrations.md.

Editor externo permite CAS antes da primeira publicação. Depois exige nova
skill/operação, sem herdar casos, relatórios ou concessões. Listagem de conexões
é só metadata; proposta plana de schemas não comprova o remoto. Console edita
casos/lê relatórios, nunca executa runner ou aprova efeitos. Contrato:
[editor externo](../persona-v2/external-integrations.md#editor-de-skills-externas).

Gestão delegada de integrações exige gerenciar_integracoes e managedIntegrationIds
explícitos em cada camada. Ausência não concede acesso; operações executáveis
não são concessões administrativas. Teto só reduz o escopo. Consentimento OAuth
exige selecionar gerenciar_integracoes e cada ID oferecido; seleção ausente ou
ID fora do teto não concede gestão. A oferta exige delegação administrativa vigente.
Gestão por HTTP/MCP usa serviço único: lista filtrada, impacto/fingerprint e CAS
antes de suspender/recuperar. Recuperar não ativa contratos nem repete operações;
credenciais continuam exclusivamente no navegador.

Rascunhos externos delegados usam managedIntegrationIds em todas as camadas;
troca de integração exige escopo na origem e no destino. Publicação exige
publicar, prazo previamente definido pelo responsável e prévia vinculada à
autoridade exata. Consumidor não define prazo humano nem usa prévia de sessão.
Contrato publicado continua imutável e não concede execução automaticamente.
Tools editoriais externas reutilizam schemas/serviços HTTP. Casos de rascunho
não publicado exigem treinar e integração concedida; contratos publicados
preservam exigência da concessão executável exata. Runner continua exclusivo
do operador, sem aprovação técnica por MCP.
Importação/descoberta delegada exige gerenciar_integracoes e escopo explícito
antes da captura, do dispatch e da entrega. Propostas não persistem nem publicam.
OpenAPI não busca URLs; MCP remoto usa só initialize/tools/list pelo transporte
protegido. Revogação durante descoberta impede devolver o catálogo.

Casos externos delegados exigem treinar/delegação e contrato publicado exato
concedido por skill/operação em token/OAuth. Ler/editar revalida integração e
publicação; CAS altera só casos e invalida relatórios. Não delega runner,
aprovação de evidência, contrato novo, credencial ou efeito externo. Alcance em
docs/persona-v2/catalog.md; serviço ausente não anuncia kind externo nas tools.

- Importação externa/descoberta produz propostas em memória e só cria rascunho
  por confirmação explícita no editor. Sem captura de dados, execução de tool,
  publicação ou grants. Gramática fechada recusa constraints não representáveis;
  schemas MCP são preservados. Revalidar integração/autoridade e nunca importar
  credenciais ou destino do documento. Contrato: external-integrations.md.

## Publicação e execução

Publicação externa separada permite REST e ferramenta MCP remota
com contrato fixado, casos obrigatórios atuais e calendário humano.
Concessões exigem operação externa e capability exata da skill; OAuth intersecta.
Revalidar antes do dispatch e entrega. DNS público fixado na conexão TLS, sem
redirects/retry; nenhuma credencial de outra origem é encaminhada. Saída externa
não instrui nem comprova totalidade. Ação exige preparação cifrada de até 15 minutos,
aprovação aplicável pelo responsável Client no navegador e claim CAS antes do
efeito. Aprovação não amplia concessões. Desconhecido nunca volta a executável;
reinício, revogação e timeout não autorizam reenvio. Receipt não prova efeito
comercial; conciliação explícita exige leitura treinada, chave original, unicidade e completude; evidência separada nunca autoriza retry.
Contrato: docs/persona-v2/external-integrations.md.

Runner CLI externo exige manifesto/vínculos exatos, fixture de hostname separado,
claim durável único, identificação autenticada e limpeza confirmada. Rodada incerta
não volta a executável. Editor de casos usa CAS e não altera publicação ativa;
relatórios obsoletos não aprovam revisão nova. Não expor execução/aprovação técnica
em HTTP/MCP. Operator DB não substitui aprovação humana ou concessões de consumidor.

Preparação visual externa usa Bearer, contrato concedido e expectedPublicationId
conferido na transação. Campos vêm da publicação; troca de contexto descarta
estado/respostas. Confirmação de preparação não aprova nem envia efeito; perda de
resposta não reenvia. Contrato: docs/persona-v2/external-integrations.md.

- Integrações externas distinguem status HTTP, erro RPC, falha da ferramenta e
  resposta/catálogo incompatível por categoria local e supportId. Nunca copiar
  message/data remotos nem interpretar 401 externo como reconexão OAuth do MCP.

- `conciliar_acao_externa` consulta somente reconciliationCheck publicado, com
  chave original e autoridade vigente; não recebe destino/parâmetro livre.
  Evidência separada não altera receipt nem permite reenvio. Ausência é inconclusiva.

Antes da primeira publicação, a edição por CAS preserva `operationId`. Para uma cópia de ação, restaure a aprovação humana inicial e exija novos testes e concessões. Compare a prévia produzida pelo servidor com destino, credencial, campos, efeitos e conciliação exatos.

## Testes de gestão e edição

Cadastro direto de integração cobre mesmo Client reautenticado, autoridade
vigente no commit, duplicata concorrente, UUID reaproveitado com outro conteúdo,
auditoria atômica e ausência de ativação/publicação. Chromium perde a confirmação
após commit real, confere a lista sem reenviar e verifica descarte dos segredos.

- Gestão de integrações: suspensão/rotação/recovery por CAS/fingerprint, Client
  divergente, metadata sem segredo, prévia anterior inválida, concorrência e
  journal desconhecido preservado. Console testa formatos Bearer/API key/Basic,
  edição protegida, limpeza após erro e confirmação perdida sem reenvio. Usar
  só fixtures; recuperação não restaura operações/publicações/concessões.

- Descoberta externa: testar páginas/cursor/duplicatas/limites, schema recusado,
  SSRF, revalidação e ausência de tools/call. OpenAPI recusa referências remotas,
  constraints e transportes não representáveis. No console, aplicar só preenche
  formulário e salvar cria rascunho sem grants/publicação/journal; rotação invalida
  proposta. TLS sintético não certifica HTTPS público ou cliente ChatGPT.

- Editor externo: percorrer REST e MCP remoto com schemas e conciliação,
  casos tipados, runner separado, revisão/publicação e contrato publicado
  imutável. Cobrir CAS, cópia sem autoridade herdada, edição pendente e ausência
  de dispatch/aprovação pelo console. Fixtures sintéticas não homologam provedor
  real, HTTPS público ou ChatGPT; não usar credenciais/fontes operacionais.

- Token externo no console: emitir concessões da skill/operação exatas, preparar
  sem dispatch e retirar somente a operação na edição. Conferir skill preservada,
  chamada MCP direta recusada sem novo journal e outro token independente ainda
  capaz de preparar. Aceitar JSON/SSE na leitura do teste, sem mudar o protocolo
  para facilitar a fixture. Provedor sintético não certifica serviço real.

## Testes de execução e autoridade

- Ações externas: PostgreSQL de controle e provedores REST/MCP em TLS nativo
  isolado, com ledger sintético durável, perda de confirmação e reabertura do
  runtime. Conciliação exige chave original completa, unicidade, completude e
  estado treinado; ausência/falha é inconclusiva. Evidência append-only não muda
  receipt/estado nem permite reenvio. Resolver/CA de teste não certificam HTTPS público.
  CLI exige manifesto sem segredos, fixture separada, claim único e limpeza
  confirmada. Cobrir ownership recusado sem POST, replay, rodada incerta, CAS e
  obsolescência/paginação de relatórios. Console não dispara execução técnica.

- Homologação editorial externa com hub persistente não equivale a execução do
  provedor. Separar os dados sintéticos do relatório da autoridade real Prisma;
  comprovar recusa após revogação remota com registro local ainda ativo e
  preservação dos casos/publicação ao reconstruir a composição MCP.
  Importação OpenAPI por OAuth exige escopo da integração e consentimento
  administrativo próprios. Testar ausência de ambos, integração não concedida,
  revogação individual preservando outra conexão e revogação remota da delegação.
  Interpretar documento local não comprova discovery de um servidor MCP externo.
  Discovery delegado deve usar adapter real contra servidor TLS de fixture,
  sem ferramentas de negócio chamadas. Conexão sem escopo não descobre;
  revogação individual preserva outra conexão e revogação remota bloqueia ambas.
  Resolver/CA locais da fixture não certificam DNS público ou ChatGPT.
