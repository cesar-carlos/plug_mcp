# Propostas, busca, grafo e histórico compartilhado

[Índice](README.md) · [Contrato](../persona-v2/shared-knowledge.md#curadoria-e-ferramentas-mcp) · [Implementação](../../src/application/persona-v2/knowledge-curation.ts) · [Teste de referência](../../tests/unit/persona-v2/knowledge-curation.test.ts)

[Perfil físico](../../src/application/persona-v2/physical-curation.ts) · [Busca](../../src/application/persona-v2/knowledge-search.ts) · [Revisão temporal](worker.md#calendário-e-parada). Para restrições de banco, veja [estrutura](estrutura.md).

## Propostas e vínculos

Curadoria v2: propostas explícitas tipadas não alteram publicações. Consumidor
precisa treinar, delegação/consentimento e skill concedida com padrão adotado,
além de papel colaborador/curador do responsável. Leitura MCP entrega apenas o
recorte da skill. Curador autenticado incorpora com preview/hash/CAS de 15 minutos
somente ao rascunho. Exemplos enviados entram candidatos; publicação exige
revisão editorial explícita. Auditoria não copia payload/SQL/justificativa.
Contrato e limites: `docs/persona-v2/shared-knowledge.md#curadoria-e-ferramentas-mcp`.

Particularidades físicas usam propostas próprias, vinculadas ao perfil publicado,
padrão-base e identidade comprovada. Curador precisa de acesso vigente à mesma
base. A origem é imutável. O curador confere a prévia de uso único, válida
por 15 minutos, com hash e CAS. A incorporação altera apenas o rascunho. Exemplos candidatos também
bloqueiam publicação do perfil. Revisar não adota versões nem amplia concessões.
Contrato: `docs/persona-v2/shared-knowledge.md#curadoria-de-particularidades-físicas`.

`propor_particularidade_fisica` e `obter_proposta_particularidade` exigem a mesma
autoridade administrativa e acesso remoto vigente à base. Fixam o perfil adotado
pela skill concedida; não recebem catálogo arbitrário nem concedem navegação.
Revisão/incorporação é humana no console e modifica apenas rascunho do perfil.

`registrar_feedback_conhecimento` e `obter_feedback_conhecimento` exigem item e
publicação ainda concedidos, sem captura automática ou navegação pela fila.

## Leitura e edição delegadas

Inativar exemplo delegado altera somente seu estado no rascunho privado de
consulta, com ID/revisão exatos e mesma unidade autorizada de treinar. Preservar
conteúdo e snapshot publicado; não apagar ou aprovar. Ausente/inativo/substituído
e revisão obsoleta são conflitos. Nova revisão invalida preview antigo.

Listagem própria de particularidades físicas filtra no banco por perfil e
identidade física, além de persona/fonte/skill/token/conexão. Revalidar acesso
remoto a cada página e hash do conteúdo; retornar só referências/estado. Cursor
é do mesmo escopo, sem reutilizar lista do padrão ou fila administrativa.

Listagem delegada de propostas compartilhadas filtra no banco por catálogo,
versão-base, persona, fonte, skill, token e concessão OAuth (ou Bearer). Cursor
precisa pertencer ao mesmo escopo; revalidar autoridade a cada página. Máximo
vinte referências sem conteúdo ou revisão do curador. Não abrir fila geral nem
tratar ordem por ID como cronologia ou listagem como aprovação.

Releitura de proposta física com includeContent exige conexão autora e acesso
remoto vigente à mesma base. Retorna somente envio original, overrideCommon e
referências de perfil/base; não expõe identidade interna, revisão do curador ou
rascunho atual. Nunca incorpora, publica ou concede acesso por leitura.

Releitura editorial de proposta compartilhada é explícita (includeContent),
limitada ao conteúdo original e à mesma conexão Bearer/OAuth do autor. Revalidar
skill, catálogo, papel e delegação; não devolver revisão do curador ou conteúdo
do rascunho atual. Estado da proposta não concede aprovação/publicação/execução.

Correção delegada de exemplo SQL exige replace:true, mesmo ID e revisão vigente.
Sempre retorna a candidato; não herda aprovação nem altera modelo/parâmetros ou
publicação ativa. ID ausente/duplicado indevido e revisão obsoleta são conflitos.
Não executa SQL nem modifica versões compartilhadas; treinamento e delegação
continuam obrigatórios. Contrato: docs/persona-v2/catalog.md.

## Busca e comparação de versões

Para `buscar_contexto`, conferir [termos](../../src/application/persona-v2/knowledge-search.ts),
[ordenação](../../src/application/persona-v2/knowledge-ranking.ts) e [integração](../../src/application/persona-v2/consumer-catalog.ts).
O [contrato](../persona-v2/shared-knowledge.md#busca-lexical-e-grafo-concedidos)
separa contagem e relevância. Repetir o [corpus sintético](../features/qualidade-ia/busca.md)
e os [testes persistentes](../../tests/persona-v2/knowledge-context.postgres.test.ts)
quando mudar termos, pesos, índices ou cortes.

Histórico MCP limita-se a vínculos de versões do mesmo padrão adotadas por
skills de consulta ativas e integralmente concedidas. Autorizar âncora e cada
vínculo antes de listar; locks de catálogos em ordem estável e autorização na
mesma transação. Paginar somente itens visíveis; cursor oculto/revogado é
recusado. Não entregar conteúdo ou total global, adotar versões novas nem
ressuscitar acesso histórico. História integral do catálogo continua no console.

Busca/grafo v2 usam snapshots concedidos. Índice é derivado, reconstruível e
checado somente depois da autorização; cache hit não reserva acesso. Grafo
preserva chaves/caminho N:N e não infere relações de operações/cruzamentos.
Paginações não representam dados ou prova de execução. Calendário separado tem
prazo definido pelo curador (DV2-010), CAS/histórico e aviso, sem
suspensão automática por idade. Feedback explícito vincula item/publicação
concedidos e não modifica treinamento; encaminhar não incorpora uma proposta.
Worker v2 de revisão usa lease e unicidade por calendário/versão; gera somente
tarefas/notificações internas. Ler não conclui revisão. Contrato: review-worker.md.

Histórico e comparação delegados aceitam consultas e operações SQL ativas
concedidas do mesmo padrão; operações passam pela autorização de publicação
DML, inclusive efeitos/capabilities e dependências. Comparação usa
somente os recortes adotados em seus snapshots, sob autorização transacional.
Retorna direção, seções anterior/posterior e referências exatas; não lê catálogo
integral, altera rascunhos ou concede execução. Fontes/perfis distintos podem
explicar diferenças; ausência de diferença não prova equivalência das bases.
Leitura não prepara/aprova/executa operação. Ferramentas editoriais e obter_padrao
preservam seu alcance anterior de consultas, sem ampliação implícita.

Na v2, `listar_padroes`/`obter_padrao` usam publicações concedidas e recortes
adotados; não expõem o catálogo completo. `propor_conhecimento`,
`obter_proposta_conhecimento` e `registrar_exemplo_sql` exigem `treinar`,
delegação/consentimento vigentes; propostas compartilhadas exigem também papel
no catálogo. Não publicam, executam SQL ou aprovam significado. Curadoria de
catálogo permanece no console autenticado. Ver contrato compartilhado v2.

- Busca lexical e `obter_grafo_conhecimento` leem o snapshot concedido, com
  proveniência e paginação; não abrem catálogo, aprovam fatos ou autorizam SQL.
  Índice reconstruível e cursor cifrado não reservam autoridade. Relação N:N
  mantém o caminho declarado, sem habilitar JOIN direto entre extremidades.

## Regressões em cadeia

- Limpeza de conhecimento aguarda as conexões da base aleatória criada pela
  fixture encerrarem, com prazo finito e falha explícita em vazamento ou
  indisponibilidade da observação. Remover sem FORCE; não encerrar backends,
  ignorar 57P01 ou esconder erros do pool para considerar uma rodada aprovada.

- A bateria OAuth de histórico compartilhado tem preparação própria dentro
  de cada caso, incluindo versões/perfil e recursos/relacionamentos originais.
  Extração de jornada não remove assertions nem transfere setup para hooks para
  contornar timeout. Registrar correspondência da contagem e tempos por etapa
  somente com metadados. A matriz integral vigente está documentada em
  `docs/persona-v2/validation.md`; filtro explícito não certifica os demais.
  Cotas de tráfego da fixture não comprovam defaults de produção.

- Histórico compartilhado na cadeia: publicar uma versão nova não amplia token
  anterior. Adotar em outra skill e conceder explicitamente permite ler ambos
  os vínculos. Suspender perfil remove só os dependentes; âncora/cursor sem
  concessão e token revogado são recusados. Consulta real confirma a nova adoção.
  Por OAuth, leitura não exige consentimento administrativo: fontes e skills
  consentidas limitam versões, âncoras e cursores. Revogar uma conexão conserva
  as demais e o Bearer; revogar o originador bloqueia os derivados. Histórico
  autorizado comum não tem o isolamento autoral das propostas editoriais.
  Metadados OAuth de fixture não comprovam HTTPS público ou ChatGPT.
  Comparação na mesma cadeia confere referências de ambos os lados, direção
  reversa e identidade sem diferenças. Consentimento parcial/sem fonte recusa
  comparar; conexão revogada não compara, outra conexão conserva o acesso.
  Revogação do originador bloqueia derivados e Bearer. Perfil suspenso impede
  comparar seu vínculo, sem impedir comparação do vínculo independente.
  Repetir histórico/comparação por OAuth para operações SQL publicadas por
  runner real: consentimento parcial não revela a segunda operação, ausência
  de fonte recusa leitura e revogações conservam os acessos independentes.
  Conferir que ler/comparar não acrescenta dispatch sql.operation.execute;
  autorização de conhecimento não substitui preparação/aprovação de efeitos.
  Histórico misto deve atravessar o limite de vinte vínculos com consultas e
  operações do mesmo padrão, sem duplicação e na ordem revisão/ID. Comparação
  consulta/operação preserva direção; token com só um lado não compara. Cursor
  fora da concessão, suspenso ou usado após revogação é recusado; paginação não
  reserva snapshot nem autoridade.
  Repetir as duas páginas por OAuth: consentimento sem fonte ou sem o cursor
  recusa continuação; revogar uma conexão conserva outra e o Bearer. Revogar
  o originador bloqueia todos os seus derivados. Histórico misto autorizado
  não é proposta privada da conexão e não acrescenta dispatch DML.

- Inativação editorial na cadeia persistente usa exemplo explícito de skill
  publicada/inspecionada. Comparar conteúdo e publicação antes/depois, conferir
  CAS concorrente e replay; revogação no hub com delegação local ativa deve
  impedir nova alteração e conservar o rascunho. Não confundir inativação de
  exemplo com suspensão de publicação ou execução de SQL.
  Repetir pelo endpoint OAuth com consentimento explícito: falta de treinar ou
  fonte impede alteração. Revogar a conexão bloqueia nova inativação sem mudar
  rascunho/publicação nem bloquear os demais acessos. Metadados OAuth de fixture
  não comprovam HTTPS público ou cliente ChatGPT.

- Lista editorial própria: criar mais de uma página por consumidor, comparar
  IDs enviados/listados sem duplicação e conferir somente metadados permitidos.
  Outro token equivalente recebe lista vazia e não reutiliza cursor do autor.
  Revogação remota bloqueia primeira página e continuação mesmo com estado local
  ativo. Recorte persistente Bearer não certifica OAuth ou toda a matriz.
  Para propostas físicas, testar conexões OAuth distintas do mesmo originador:
  páginas e cursores isolados, consentimento sem treinar recusado e revogação
  individual sem bloquear outra conexão ou o Bearer. Metadados de cliente de
  fixture não certificam TLS público ou instalação no ChatGPT.

- Releitura editorial compartilhada na cadeia usa proposta enviada pelo token,
  skill adotada e prova estrutural real. Conferir conteúdo/base originais e
  recusa de outro token igualmente concedido. Revogação diretamente no hub com
  registro local ativo deve bloquear leitura; não confundir filtro dirigido com
  aceite da matriz ou autenticação OAuth ponta a ponta.
