# Cadeia MCP, Hub e agente nos três motores

[Índice](README.md) · [Contrato](../persona-v2/homologation-chain.md) · [Implementação](../../scripts/run-persona-chain-homologation.ps1) · [Teste de referência](../../tests/unit/persona-v2/chain-manifest.test.ts)

[Estrutura](estrutura.md#fixtures) · [Anexos](anexos.md) · [Histórico de curadoria](curadoria.md#regressões-em-cadeia) · [Operador](operador.md). Aplicar só as matrizes afetadas ao investigar um caso. A homologação integral exige todas as evidências.

## Execução e evidência

Compare as raízes do inventário pela resolução nativa do sistema de arquivos.
Verifique raiz, links e bytes exatos. No Windows, teste alias legítimo por
caixa ou nome curto e recusas em fixtures Git. Converter o nome inteiro
para minúsculas ou ignorar falha de inventário não comprova igualdade.

Runners v2 de publicação recebem casos declarativos e manifesto de fixture
isolada explícito. Fonte pretendida e fonte de teste têm identidades registradas
separadamente. SELECT/DML passam pelo hub/agente; provisionamento local aceita
somente seeds tipados. Relatório é invalidado antes da execução e revalidado por
conteúdo, casos, fonte e dependências antes de aprovar. Falha de transporte ou
limpeza incerta não aprova um caso negativo nem autoriza retry. Cruzamentos
exigem SELECTs reais e revalidação de todas as dependências. Resultado técnico
não aprova significado comercial. Contrato: homologation-chain.md.

- Matriz ODBC exige fixtures próprias dos três motores, decoder/executor/journal
  reais, sem motor ausente virar skip. Autoridade sintética não é aceite integral.
- Cadeia real: `scripts/run-persona-chain-homologation.ps1` exige manifesto explícito
  e verifica primeiro o commit-base/contrato do hub, antes de processos/migrations.
  Divergência exige revisão coordenada; não re-pin automático nem fallback.

O ensaio exige os companions locais do Hub e do agente. O MCP usa composição v2 real e PostgreSQL
de controle; SQL de negócio passa por REST/Socket.IO/policy/ODBC/journal.
O padrão prisma exige hubDatabaseUrl de fixture separado do controle MCP,
migrations Prisma, aprovação real de ClientAgentAccess e processos HTTP
independentes MCP/hub com reinício. memory é modo explícito, sem fallback.
Configuração do agente usa Drift e segredos usam adapters FlutterSecure com
backend Windows DPAPI real em diretório exclusivo. Só a localização do cofre
é redirecionada; não mockar armazenamento/criptografia nem abrir/migrar o cofre
operacional. Reinício remove bootstrap, preserva tokens e verifica journals
incertos por RPC, sem recriar dados ou tornar operações incertas executáveis.
Não confundir esse alcance com bootstrap/instalador desktop, TLS/Redis distribuídos,
avaliação da IA ou aceite integral. Injetar perda de confirmação
somente depois do commit nativo nas fixtures e comprovar ausência de reenvio.
Não executar dois runners Flutter simultâneos que disputem a DLL ODBC.

- Runner da cadeia registra revisão/hash/contagem dos três checkouts antes/depois,
  sem alterar index ou ler arquivos ignorados. Mudança ou captura indisponível
  recusa resultado positivo; falha dos testes não vira aprovação por inventário
  estável. Registro incompleto não certifica rodada. Comparação entre duas leituras
  não prova congelamento durante execução nem substitui imagem/driver instalado,
  filtro, resumo do executor ou aceite. Metadados não contêm conteúdo privado.

## Sessão manual e reinício

- Treinamento manual em cadeia inclui parâmetro inteiro declarado no console,
  releitura do tipo e execução com valores separados do SQL nos três motores.
  Navegação descarta valores e modos de envio juntos; revisar nulo/vazio/omissão
  sem alterar publicação ou ampliar concessões.

- `manual-publication` exige as mesmas guardas privadas/persistentes de
  `manual-training`, mas usa fixture nova separada. Casos são salvos no console;
  relatório vem do CLI real de operador com fonte de teste explícita distinta.
  Alterar o caso deve tornar o relatório obsoleto. Executar as duas jornadas,
  sem desativar cotas, aprovar por HTTP/MCP ou repetir SQL após resultado incerto.

- Percurso Chromium da sessão manual em cadeia real confere dois tokens com
  concessões distintas, chamada MCP direta à skill omitida, retirada de concessão
  pelo console e consulta do consumidor independente. Segunda emissão precisa
  aguardar o novo Bearer confirmado, não apenas campo já preenchido. Credenciais
  ficam em memória/arquivo privado; falhas relatam só a etapa segura, sem screenshots,
  traces ou valores. Não reusar fixture após falha nem considerar snapshot alterado
  uma rodada aprovada.

- Sessão manual usa fixture nova, controle MCP vazio e prazo explícito de até
  duas horas. Servidor/worker e companions param cooperativamente; limpeza exige
  comprovante da mesma sessão e verificação de propriedade. Não prolongar limites
  de SQL/aprovação/login, criar treinamento automático ou tratar parada/inventário
  estável como aceite humano. Credenciais sintéticas ficam em arquivo com ACL
  privada, conferida pelo controlador antes de gravar chaves/iniciar serviços;
  não corrigir ACL de pasta existente para aceitar a sessão. Teste negativo
  verifica recusa sem criar sessão e sem alterar a ACL. Contrato:
  docs/persona-v2/homologation-chain.md.

- Reinício composto da cadeia tem orçamento próprio para as paradas, partidas e
  reconexão sequenciais. Não usar o timeout curto de um caso SQL para encerrar
  esse percurso; preservar os limites individuais de processo, RPC e consulta.
  Uma correção desse orçamento exige repetir a cadeia, não apenas typecheck.

Bootstrap desktop compilado exige prova explícita de fontes e fixture privada
nova. O controlador valida o envelope REST normalizado, sem confundir HTTP 200
com sucesso RPC. Bootstrap/reinício não certificam ciclo instalado ou SCM.
Procedimento: docs/persona-v2/homologation-chain.md.

## Backup e imagem candidata

- Ensaio de backup usa somente controle de fixture: restaura em banco novo,
  preserva original, compara linhas/cifras e verifica imutabilidade/revogação/unknown.
  Não confundir snapshot restaurado com autoridade atual ou reversão de efeitos
  posteriores nos agentes/provedores. Dump privado não entra em artefatos/logs.

- Homologação da imagem usa `-CandidateImage` explícito, ID imutável local e hub
  Prisma. Docker Desktop acessa somente endpoints de fixture verificados; não
  acrescentar proxy público ou gateway simulado. Chromium confere imagem e SQL
  observado nos três agentes. Filtro dirigido não certifica casos não executados;
  usar fixture nova por rodada e remover contêiner por label da sessão.
  Imagem, helpers e agente preservam a mesma origem loopback do hub. Relay TCP
  privado dentro do contêiner encaminha somente a porta verificada da fixture,
  sem reescrever HTTP/RPC ou identidade. Não alterar responsáveis/fontes
  persistidos nem relaxar comparação de origem. O relay termina com o contêiner
  e não é componente da imagem distribuída ou evidência de proxy/TLS público.
  Versões nativas observadas por inspeção são preservadas também no log antes
  da limpeza. Ausência de inspeção conserva null; não inferir versões da imagem
  ou de outra rodada nem exportar manifestos/credenciais para suprir metadados.
