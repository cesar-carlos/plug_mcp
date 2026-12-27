# Primeiro deploy em servidor de teste

O fluxo está implementado em 2026-10-25 para um servidor sem clientes, conforme
[DV2-017](decisions.md#dv2-017--primeiro-servidor-de-teste--2026-10-25).
Teste manual prévio e aceite funcional humano estão dispensados, não aprovados.
O primeiro deploy remoto foi executado em 2026-10-25; veja a
[evidência do servidor](validation/2026-10-25-first-remote-test-deployment.md).
As instruções abaixo também servem para preparar um novo destino.

## Atualização de aparência do console

`npm run build --prefix web` fixa `NODE_ENV=production` somente no processo de
build do frontend. As fixtures mantêm `NODE_ENV=test` no backend; a interface
testada deve ser a mesma variante distribuída pelo Docker, sem herdar o modo
de teste do processo chamador. `npm run dev --prefix web` permanece separado.

As alterações locais de ícone, navegação e mascotes têm
[evidência própria](validation/2026-10-26-console-appearance.md); não estão
certificadas pelo primeiro deploy de 25/10. Sua publicação deve incluir frontend
e backend da mesma revisão e a migração aditiva `0045_persona_icon_revision.sql`,
executada explicitamente pelo fluxo abaixo antes da subida dos serviços.
Ela permite conservar a revisão de ícones removidos; não altera a migration 0044.
O build inclui retratos, atlas, ZIPs e licença. Não é necessário baixar assets de
terceiros no servidor em execução. Após publicar, conferir leitura do ícone,
remoção/recriação, recusa de revisão antiga e downloads da galeria no destino.
Esta nota não registra commit, push, aplicação da migration ou deploy dessas
alterações; essas etapas exigem evidência da revisão efetivamente publicada.

## Implementado

Antes de instalar Chromium e suas dependências nativas, o CI verifica a resolução
dos mirrors Ubuntu como `_apt`. `scripts/prepare-ci-browser-dns.ts` preserva DNS
saudável; se falhar, configura `1.1.1.1` e `8.8.8.8` na interface padrão do runner
Linux descartável hospedado pelo GitHub, usando `resolvectl`, e exige nova prova
de resolução. Recusa execução local/self-hosted, interface ambígua e falha persistente.
Não altera DNS do servidor, mirrors, assinaturas APT, TLS ou os gates de navegador.
A configuração desaparece com a VM do job. Referências:
[resolvectl](https://www.freedesktop.org/software/systemd/man/255/resolvectl.html) e
[isolamento dos runners GitHub](https://docs.github.com/en/actions/how-tos/write-workflows/choose-where-workflows-run/choose-the-runner-for-a-job).

Após subir os serviços, o receptor executa `scripts/verify-persona-deployment.mjs`.
Ele reconfere SHA e imagem exatos, modo test-server, saúde, ausência de reinícios
e OOM, além de um ciclo concluído de review/ephemeral/retention/outbox. A espera
padrão tem até 20 observações com intervalo de três segundos; cada comando Docker
tem timeout próprio de dez segundos. Não repete migração, deploy ou SQL.
Falha exige inspeção; não aciona rollback ou reinício automático.

Recusas emitem código fechado para identidade/ciclo/saúde, falha de observação
Docker ou erros de runtime. Quando houver erros JSON, o diagnóstico inclui o
resumo seguro e os supportIds da janela, sem copiar mensagens ou stderr bruto.

O resumo dos logs considera até mil linhas por serviço desde sua subida,
incluindo stdout/stderr. Emite contagens e até vinte supportIds válidos, nunca
mensagem livre, URL, SQL, parâmetros ou credenciais. Erro de nível 50+ reprova a
conferência; avisos, linhas não JSON e janela possivelmente truncada ativam `logReviewRequired`. Um 404 isolado
não comprova falha funcional nem aprova ausência de erros fora dessa janela.
Operadores podem repetir somente essa observação com:

```sh
node scripts/verify-persona-deployment.mjs SHA_COMPLETO sha256:ID_DA_IMAGEM
```

Para investigar um teste, peça o `supportId` e o horário aproximado. No resumo
do serviço, `diagnostics` associa até 20 ocorrências com UUID v4 a gravidade e
área fixa. Eventos desconhecidos recebem `other`. Compartilhe somente o resumo
filtrado. Preserve os logs brutos no host com acesso restrito. O nível padrão
`info` inclui os ciclos do worker. Para medir latência durante o teste, use
`PERSONA_V2_TEST_QUERY_TIMINGS_SAMPLE_PERCENT=10` e volte a `0` ao encerrar.
Essa amostragem afeta somente métricas de tempo, sem reduzir o registro de falhas.

Usar a revisão e a identidade Docker verificadas no host, sem reconstruir imagem
ou usar tag mutável. A conferência não executa consultas nas fontes operacionais.

| Código de observação                       | Ação do operador                                                                                |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `INVALID_EXPECTED_IDENTITY`                | Conferir os argumentos: SHA completo e ID Docker imutável da imagem publicada.                  |
| `CONTAINER_IDENTITY_UNAVAILABLE`           | Conferir se os containers esperados existem no Docker local.                                    |
| `CONTAINER_IDENTITY_OR_LIFECYCLE_MISMATCH` | Comparar SHA, imagem, modo e estado; investigar reinício/OOM antes de qualquer nova publicação. |
| `HEALTH_OR_WORKER_CYCLE_UNCONFIRMED`       | Examinar healthchecks e os quatro ciclos; o código não afirma qual deles faltou.                |
| `RUNTIME_ERRORS_OBSERVED`                  | Usar os supportIds do resumo seguro para investigar os eventos na janela observada.             |
| `DOCKER_OBSERVATION_FAILED`                | Conferir acesso ao daemon, timeout e limite de saída; não implica falha da consulta SQL.        |
| `OBSERVATION_FAILED`                       | Investigar a própria observação; uma exceção não classificada não autoriza repetir efeitos.     |

`logReviewRequired: true` exige revisão mesmo quando o comando termina com
sucesso. O resumo reconhece níveis numéricos Pino (40 para warning, 50+ para
erro); não substitui inspeção de formatos desconhecidos nem cobertura de todo
o histórico. Os ciclos procurados ficam na mesma janela de até mil linhas:
em um serviço antigo, ausência nessa janela não prova que nunca ocorreram.

### Checkout remoto e serviço publicado

Um `git pull` atualiza arquivos, não os containers. Quando solicitado pelo
operador, conferir branch e alterações locais em `/root/plug_mcp` e atualizar
com `git pull --ff-only origin main`, sem reset ou stash automático. A publicação
continua usando o artefato imutável aprovado pelo CI e o receptor SSH.
Comparar checkout, GitHub, SHA e imagem de **ambos** os containers; o checkout
sozinho não comprova a versão em execução. A rodada de observabilidade tem
[evidência de publicação e conferência remota](validation/2026-11-08-observability.md#publicação-e-observação-remota).

| Frente             | Entrega                                                                                                                                                                                                                    |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Liberação de teste | `contracts/persona-v2-test-deploy.json` e `scripts/check-persona-test-deploy.mjs`: rodada CI exata, todos os jobs obrigatórios, artefato único e não expirado, SHA/ID/hash vinculados. Aceite integral permanece separado. |
| Runtime            | `PERSONA_V2_DEPLOYMENT=test-server` exige `NODE_ENV=production`, origens HTTPS, banco v2 dedicado e chave própria. Servidor, worker e CLI de migração usam a mesma guarda. Sem essa escolha, produção continua recusada.   |
| Comandos padrão    | `src/main.ts`, dev/start, db:migrate, worker e Docker/Compose usam v2. Legado é explícito e restrito às regressões; nenhum dado ou token é transferido.                                                                    |
| Distribuição       | CI constrói/testa o alvo padrão e preserva `persona-v2-test-server-amd64`. Deploy transfere o arquivo original por SSH, sem reconstrução/tag mutável ou publicar em registro.                                              |
| Sequência no host  | Hash, imagem e configuração verificados. Com servidor ativo, troca HTTP após prontidão e drenagem. Expansão preparada ou migração em manutenção. Sem retry ou rollback automático.                                         |

A matriz dos treze gates continua em [acceptance.md](acceptance.md), com o
manifesto integral `ready: false`. A liberação de teste não encerra esses gates.
O campo HTTP `complete: false` também permanece correto.

## Preparar o servidor

1. Disponibilizar Node 26.15.0 ou posterior da linha 26, Git, Docker e Compose com suporte a
   `include`. O receptor usa `/root/plug_mcp` somente para buscar/exportar o commit
   autorizado de `origin/main`; não altera esse checkout nem aplica stash.
   Antes do primeiro envio da linha 26, confira `node --version` no ambiente
   não interativo do usuário de deploy. O receptor executa
   `node scripts/check-node-version.mjs` no host contra o manifesto da revisão
   recebida antes de carregar a imagem. Mantenha o Node 24 disponível em separado
   para revisões anteriores que ainda o exigem.
2. Criar um PostgreSQL vazio/dedicado, usuário e senha exclusivos. Nome
   `se7e_persona_v2` ou prefixo `persona_v2_`. Não converter/resetar banco antigo.
   Definir backup do banco e custódia do keyring separadamente, antes de guardar
   material que precise ser preservado.
3. Criar `/etc/se7e/persona-v2-test.env`, pertencente ao usuário executor, modo
   `0600`, arquivo regular sem symlink. Usar o [exemplo sem segredos](../../.env.persona-v2-test.example).
   O arquivo não é executado como shell. Não copiar o `.env` legado.
   Para habilitar a geração de PDF, defina `PERSONA_V2_TEST_PDF_ENABLED=true`
   nesse arquivo. Ausência ou `false` mantém o recurso desligado. Valor vazio
   ou diferente de `true` e `false` interrompe o deploy antes da parada.
   O Compose repassa a opção ao servidor como `PERSONA_V2_PDF_ENABLED`.
4. Instalar a versão revisada de `scripts/deploy-production.sh` em
   `/usr/local/sbin/plug-mcp-deploy`, protegida contra escrita pela aplicação,
   como comando forçado da chave SSH. O protocolo agora é `deploy-test`, rejeitando
   `deploy SHA`. Commit/push não atualiza essa cópia instalada automaticamente.
5. Configurar os secrets GitHub `DEPLOY_SSH_KEY`, `DEPLOY_HOST`, `DEPLOY_USER` e
   `DEPLOY_HOST_KEY`. Preservar validação da chave do host. O destino precisa
   conseguir buscar o repositório; não enviar chave GitHub no fluxo da aplicação.
6. Reservar as portas de loopback 3335 (principal) e 3336 (temporária). Manter
   `TRUST_PROXY` limitado ao proxy efetivo. Para este destino, o Nginx responde
   em `https://mcp.se7esistemassinop.com.br`, inclusive por TLS em 127.0.0.1.
   Instalar [mcp-traffic.conf](../../scripts/mcp-traffic.conf) em
   `/etc/nginx/snippets/` sob controle de root. Em `mcp_proxy.conf`, usado por
   `/mcp` e `/`, substituir o `proxy_pass` fixo por
   `include snippets/mcp-traffic.conf;`. Conservar headers, HSTS, streaming e
   `proxy_redirect off`. Validar com `nginx -t`, recarregar uma vez e confirmar
   `X-MCP-Route: primary` em `/ready`. Usar curl com suporte a `%header` e
   `ss` do iproute2. O push não atualiza os arquivos instalados do Nginx.

## Configuração privada

Obrigatórios: `PERSONA_V2_TEST_DATABASE_URL`, `PERSONA_V2_TEST_ENCRYPTION_KEY`
(64 hex aleatórios), `PERSONA_V2_TEST_ENCRYPTION_KEY_ID`,
`PERSONA_V2_TEST_PUBLIC_URL`, `PERSONA_V2_TEST_HUB_URL` e
`PERSONA_V2_TEST_LOCAL_PORT`. O deploy fornece `PERSONA_V2_TEST_IMAGE` como ID
imutável verificado; não configurar uma tag no arquivo privado.

Opcionais: `PERSONA_V2_TEST_PREVIOUS_KEYS`, `PERSONA_V2_TEST_TRUST_PROXY`,
`PERSONA_V2_TEST_REDIS_URL`, `PERSONA_V2_TEST_CACHE_TTL_MS`,
`PERSONA_V2_TEST_OAUTH_ENABLED` e `PERSONA_V2_TEST_OAUTH_CLIENTS`.
OAuth/cache ficam desligados sem opção explícita. Habilitar exige configuração
própria; não amplia concessões existentes. Não publicar banco/Redis na internet.
Para bootstrap, habilitar OAuth com `PERSONA_V2_TEST_OAUTH_CLIENTS={}` publica
descoberta e recusa autorizações. Depois cadastrar client ID CIMD e callback reais
exatos; nunca usar valores fictícios ou curingas.

`PERSONA_V2_TEST_QUERY_TIMINGS_SAMPLE_PERCENT` controla a amostragem de métricas
de consulta na composição: inteiro de 0 a 100, padrão 0 (desativado), convertido
em `PERSONA_V2_QUERY_TIMINGS_SAMPLE_PERCENT` no runtime. Ver
[alcance das métricas](source-queries.md). A publicação do código não habilita
a coleta automaticamente; uma alteração de configuração exige aplicar a
composição pelo procedimento de operação, preservando a identidade da imagem.

## Envio e verificação no destino

### Conexão SSH do GitHub Actions

Cada runner confere o contrato, a origem do CI e a imagem antes de abrir o
transporte SSH. O script `scripts/connect-test-deploy.sh` autentica sem executar
comando remoto. Usa a chave restrita e a chave do host fixada. Cada chamada ao
OpenSSH faz uma conexão com limite de 12 segundos. O envio usa somente o canal
autenticado. A perda do socket impede uma conexão nova durante o envio.

Se a porta 22 expirar, recusar a conexão ou ficar inacessível por falta de rota,
o mesmo runner pode tentar abrir o transporte mais duas vezes, após 1 e 3 segundos.
Se as três conexões falharem por esses motivos, o workflow passa ao próximo
runner. Um socket inesperado interrompe a operação. Cada conexão registra
o número da tentativa, resultado e tempo acumulado, sem endereço ou credenciais.
Há no máximo três jobs sequenciais. Cada
substituto repete as verificações de origem e imagem. A troca de runner não
garante uma rota de rede distinta. Cada nova tentativa exige um único diagnóstico de conexão
do OpenSSH para o host configurado na porta 22. O script aceita finais de linha
LF e CRLF, inclusive no Linux. Diagnósticos mistos ou de outro destino bloqueiam
a troca. Os logs indicam indisponibilidade da porta, falha de verificação da
chave do host, recusa de autenticação ou falha genérica sem expor o texto bruto.

Chave de host divergente, credencial recusada e falhas após iniciar o envio
interrompem o fluxo. Em caso de dúvida, confira a revisão e a saúde do servidor
e do worker, o histórico de releases e os efeitos de migrations antes de qualquer
ação. Nunca repita automaticamente um envio de resultado desconhecido.
Só a etapa de publicação concluída com sucesso registra a revisão para a
comparação seguinte. Tentativas sem envio e etapas puladas ficam fora da conta.

### Retenção para rollback

Sob o lock SSH, após a verificação de saúde, `scripts/retain-deployments.mjs`
registra SHA, ID local da imagem e diretório Compose em
`/var/lib/plug-mcp-deploy/releases.json` (privado). As duas primeiras entradas
são a atual e, quando disponível, a última revisão distinta aprovada. Repetir o
mesmo SHA conserva a anterior. A tag local `se7e-test-server:rollback` aponta
para a imagem anterior. Confira o ID no histórico e a compatibilidade de
migrations e efeitos antes de qualquer recuperação manual. Não há reversão
automática de banco ou serviços.

Só entram na limpeza diretórios antigos registrados, privados, sem referências
de containers e com arquivos conferidos contra o Git. A remoção da imagem de uma release exige
ID, revisão e runtime exatos, sem tag, container ou uso pelas versões mantidas.
Não há prune global. Uma falha de retenção gera aviso no Actions, sem repetir
o deploy. Confira o histórico e os itens pendentes antes de intervir. Em host
novo o histórico começa vazio. Pastas anteriores à ativação e tentativas sem
verificação exigem inspeção separada.

Após confirmar as duas revisões, a retenção também verifica imagens antigas
com a tag única `plug-mcp-local-backup:<origem>-<substituta>`. Os dois campos
são prefixos hexadecimais de 7 a 40 caracteres. O SHA da imagem MCP precisa
corresponder à origem e ser ancestral estrito da substituta, que deve estar
no histórico do rollback. A revisão atual, a anterior e imagens usadas por
containers, inclusive parados, ficam protegidas. A remoção usa o ID conferido,
sem forçar nem apagar imagens pai. O resumo registra `backups.removed` e
`backups.deferred`. Dumps, volumes, chaves e backups de configuração ficam
fora dessa política.

Ao sair, o receptor SSH remove somente `image.tar` da tentativa atual ao terminar, inclusive
em falha de upload, validação ou deploy e nos sinais HUP/INT/TERM. A limpeza não
repete efeitos nem mascara o código de falha original; se apenas a limpeza falhar,
a tentativa retorna erro. Não há exclusão recursiva, Docker prune ou remoção de
backups, configuração privada, bancos e volumes. O diretório e os arquivos Compose
da tentativa ficam disponíveis para recuperação conforme a retenção acima.
O arquivo de transporte não é backup: a imagem carregada e o artefato do CI mantêm
seus ciclos de retenção próprios. O histórico grava `archiveSha256` do arquivo
validado. Se o trap for interrompido, o descarte de uma release vencida admite
o arquivo regular `image.tar` na raiz apenas com esse hash e um único link.
Sem comprovante ou com divergência, a pasta permanece pendente de inspeção.
O executor do Actions descarta o arquivo e `image-proof.json` após cada tentativa,
mesmo em falha, e só remove a pasta vazia. O receptor instalado precisa do trap
descrito acima. A retenção adicional vem no código de cada release.

O CI distribui `release:check` entre jobs obrigatórios em cada sistema.
`verify` e `windows` executam `release:preflight` e `release:build`, incluindo os
testes web, seguidos pelo smoke de runtime no Linux ou console no Windows.
`tests-linux` e `tests-windows` executam `npm test` integralmente em paralelo,
com o mesmo Hub fixado e dependências por sistema. Os dois jobs Linux que
precisam do legado migram suas próprias bases descartáveis. `persistence`
mantém contrato do Hub, migrações, isolamento PostgreSQL e cache Redis.

O Playwright distribui a integração v2 em três partes com `--fully-parallel`
e `--shard`, mantendo `--workers=1` por fixture, build e serviços próprios.
`browser` também executa o console, `browser-v2` a UI e `browser-oauth` o OAuth.
O deploy exige todas as partes e a documentação. O cache npm da documentação
usa apenas o lockfile da raiz, preservando o cache dos jobs que instalam o console.

Cada arquitetura usa um runner Linux nativo, conferido antes do build.
Uma atualização de PR cancela a rodada anterior daquele PR. Pushes da main
mantêm execuções independentes. O deploy continua serializado. A leitura do
histórico percorre todas as páginas e consulta os jobs em lotes de até cinco.
Após confirmar um envio, dispensa os detalhes de primeiras tentativas concluídas
com datas coerentes e última atualização mais de cinco minutos antes desse envio.
Reexecuções, datas incertas e possíveis empates exigem consulta. Somente a etapa
de envio comprova a publicação. Falha de leitura ou lista incompleta de jobs
interrompe a decisão. O log registra o total de consultas em `historyReads`.

Builds Docker não aguardam documentação, mas o envio aguarda todos os gates.
Buildx reutiliza camadas por alvo/arquitetura; somente push da main grava cache.
A imagem carregada é testada e exportada na mesma rodada, com SHA e hashes
verificados normalmente, inclusive quando o cache está vazio. Cache não é
evidência de aprovação. A primeira rodada mede cache frio; ganhos de cache
quente exigem medição posterior, sem prometer duração fixa.

Na máquina local, executar lint, tipos, testes afetados e `release:check` antes
do push antecipa falhas. Isso não substitui a rodada do commit exato no GitHub,
nem permite usar binários ou dependências Windows na imagem Linux. Compare a
duração total e os jobs entre rodadas, separando fila, execução e envio remoto.

O gate compara o candidato com a última publicação efetiva registrada no workflow
`deploy.yml`: exige origem do próprio repositório/main e sucesso da etapa
`Publish the CI image`. Workflow verde que pulou o envio não avança a referência.
O nome do job `publish / <SHA>` fixa a revisão do CI disparador, a mesma usada
no checkout e no envio. O `head_sha` do workflow de deploy pode apontar para uma
main mais recente e não comprova a revisão publicada. Envios históricos sem SHA
explícito não fornecem baseline: exigem nova publicação verificada, sem ignorar
correções pendentes nem reutilizar comprovante anterior ao último envio.
O histórico é paginado e considera o horário de conclusão do envio, inclusive
reexecuções. O diff inclui todas as alterações acumuladas, com renomes tratados
como remoção/adição. Sem comprovante, exige publicação com os gates normais; erro
de API/histórico ou candidato anterior/divergente recusa o fluxo. Esse comprovante
não detecta mudanças manuais no host; a conferência remota permanece obrigatória.

Após commit/push explicitamente solicitados, o CI executa os jobs exigidos.
O workflow de deploy verifica origem do mesmo repositório, push/main, revisão,
rodada concluída com sucesso e cada job obrigatório; artefato ausente, duplicado,
expirado ou inconsistente recusa o envio. Antes do `docker load`, o verificador
do test-server confere o contrato e chama `tested-image.mjs verify` para validar
hash e tamanho. Após a carga, `verify-loaded` reconfere o arquivo e a identidade
da imagem antes do SSH. O arquivo original é transmitido pela
chave autorizada com revisão, ID da imagem e hash. O receptor confere o hash e
identidade do runtime antes de qualquer parada/migração.

Cada tentativa tem diretório privado em `/var/tmp/se7e-persona-test.*`, preservado
para diagnóstico, e lock exclusivo por host. A imagem carregada não herda
configuração legada.

### Troca HTTP durante a atualização

Com servidor ativo, o receptor exige a rota principal saudável. O projeto
`se7e-persona-v2-test-bridge` sobe a mesma imagem recebida do CI em 127.0.0.1:3336
com a [rede privada do banco](../../docker-compose.persona-v2.bridge.yml),
renderizador e socket PDF próprios quando habilitados, sem outro worker.
Servidor e worker exigem o histórico exato das migrações aplicadas e seus hashes.
O servidor reconfere em `/ready`. Só a versão de transição do test-server admite
também o histórico seguinte previamente empacotado. Uma imagem incompatível
falha antes da troca.

Após conferir imagem, porta, saúde e prontidão, o receptor cria
`/etc/nginx/snippets/mcp-bridge.active`. O Nginx passa novas requisições para
a instância temporária sem repetir POST nem recarregar a configuração.
O receptor confere `/ready` por HTTPS local, exige `X-MCP-Route: bridge` e aguarda
a drenagem das conexões TCP estabelecidas à porta anterior. Só então substitui
servidor e worker principais. Após observar a imagem, saúde, logs e ciclo do
worker, remove o marcador, confirma a rota principal, drena a porta 3336 e
retira apenas os containers temporários. O Actions confirma também o acesso
HTTPS público. A retenção continua limitada às revisões verificadas.

Se a drenagem ultrapassar 120 segundos, a troca parar ou a verificação falhar,
conferir marcador, rota, containers e worker antes de intervir. Uma ponte ativa
bloqueia outro deploy. Não apagar o marcador nem parar quem atende para tentar
de novo. Se o principal já foi substituído, confirmar sua imagem e saúde com
`verify-persona-deployment.mjs`, inclusive o ciclo do worker, antes de concluir
a volta do tráfego. Falha após o envio não autoriza repetir operações.

**Primeira instalação ou manutenção de esquema.** Quando o servidor estiver ausente
ou parado, o fluxo exige parada limpa dos serviços existentes (código zero, sem
OOM), executa a migração explícita uma vez e inicia os serviços. Para mudanças
fora do protocolo abaixo, planejar a janela com backup e parada controlada.

O compose usa projeto `se7e-persona-v2-test`, porta do servidor em loopback,
filesystem somente leitura, usuário sem privilégios e migrations fora do startup.
`restart: no` é deliberado neste primeiro ambiente: após reboot/falha, conferir
estado e iniciar os serviços explicitamente pela configuração/revisão preservadas.
Não executar novo deploy só para repetir uma operação de negócio.

Com PDF ativo, o deploy inclui o [Compose do renderer](../../docker-compose.persona-v2.pdf.yml)
e aguarda a saúde de `pdf-renderer` após a migração, antes de iniciar servidor e
worker. A verificação pós-deploy confere também a imagem e o isolamento do
renderer. A [habilitação experimental](pdf-reports.md#habilitação-experimental)
preserva as concessões e exige verificação separada do download no cliente.

### Transição da gestão 0057 para 0060

O pacote anterior, limitado a 0059, não autoriza a nova expansão. Se a instalação já estiver em 0059, prepare essa revisão com apenas a tabela adicional 0060 no diretório de expansão e siga o procedimento de expansão simples. Para a origem 0057, siga as duas etapas abaixo.

Mantenha `PERSONA_V2_MANAGEMENT_WEB` desligada durante a coexistência de versões. Drene os processos antigos e confira a compatibilidade do Hub com H03 antes de habilitar a gestão. As ofertas temporárias de consentimento por conta passam a conter identificadores de concessão. Antes de retornar ao binário anterior, desative a gestão e aguarde as ofertas em andamento expirarem (até 15 minutos). Não apague registros nem reverta o esquema.

A revisão de preparação usa a aplicação de `b5b286a74f9d48b8deabcdd15fcef6f13b8814b9`, com as 57 migrações originais. A imagem deve conter o verificador atualizado, a regressão do pacote e os arquivos 0058, 0059 e 0060 em `migrations/persona-v2/expand/`. Esses arquivos ficam fora do bootstrap nessa versão. A aplicação de destino promove os mesmos bytes ao diretório principal. Não publicar a aplicação nova diretamente sobre 0057. As versões anteriores à preparação recusam o histórico expandido.

1. No checkout de promoção, execute `npm run management:prepare -- gestao-prepare-0057` uma vez. O comando cria um worktree destacado na pasta irmã, sem commit, push ou deploy. Confira o diff, inclusive arquivos novos. O destino deve ser novo. Se a base ativa tiver mudanças adicionais, interrompa e revise a preparação para preservá-las.
2. Instale as dependências e compile os dois checkouts com `npm ci` e `npm run build`. Use `NODE_ENV=test` e `PERSONA_V2_TEST_DATABASE_URL` local com sufixo `_test` para executar `npm run management:rehearse` no checkout de promoção. Um caminho explícito pode ser passado depois de `--`. O ensaio cria e remove um banco aleatório, testa prontidão HTTP durante a expansão, quatro ciclos do worker, retorno ao binário preparado e execução sem mudanças. A suíte PostgreSQL cobre trava, rotação e falha na segunda migração.
3. Publique primeiro a preparação em revisão separada seguindo a CI do test-server. Confirme que servidor e worker preparados estão saudáveis e que a imagem está retida para rollback. Mantenha as opções de gestão desligadas. Não inicie rotação do cofre entre as duas entregas.
4. Publique a promoção somente após confirmar o plano da imagem ativa. A [autorização do pacote](../../src/infrastructure/persistence/persona-v2/migration-package.ts) fixa o histórico completo, nomes e checksums. O comando `expand` exige exclusão mútua com migração e rotação e obtém os locks com `NOWAIT`. Grava as três linhas de histórico junto com o DDL. Contenção ou erro cancela a transação e o deploy preserva o servidor anterior. Confira as causas antes de uma nova tentativa. Nunca use o migrador offline como alternativa com tráfego ativo.
5. Valide HTTPS e worker antes de habilitar gestão. Em falha posterior, volte à imagem preparada sem reverter SQL. Mantenha os recursos novos desativados e confira os vínculos de fontes antes de permitir operações. A checagem local não certifica o proxy nem a operação do destino.

### Expansão online em duas versões

Exclusiva do banco de controle do test-server. O primeiro deploy do protocolo
não altera o esquema. Cada mudança compatível exige duas publicações separadas
na ordem abaixo. Preservar backup e testar ambas em banco descartável.

1. **Preparar.** Colocar o próximo arquivo numerado, por exemplo
   `0058_exemplo.sql`, em `migrations/persona-v2/expand/`. Um único arquivo
   com nome em minúsculas, na sequência imediata. Revisar a compatibilidade
   de leituras, escritas e jobs com os dois esquemas. Publicar a versão que
   funciona antes e depois da migração, sem depender da nova estrutura.
   Confirmar sua ativação no servidor e worker. A pasta não entra no migrador
   de instalação. O comando de leitura `plan` da imagem ativa calcula SHA-256
   sobre a lista ordenada de nomes e checksums, incluindo essa expansão.
2. **Aplicar.** Mover o arquivo sem alterar nome ou bytes para
   `migrations/persona-v2/`, removendo o diretório vazio do pacote. Publicar
   a versão que utiliza a mudança. O receptor exige a mesma imagem ativa para
   servidor e worker saudáveis e a mesma configuração de banco. Antes de subir
   a ponte, chama `expand` da imagem nova, uma vez, com o resumo da anterior.
   Se não houver expansão preparada, segue sem executar SQL de migração.
   O comando confere geração e histórico completo sob o lock do migrador,
   aceita apenas o pacote previsto e registra o checksum do arquivo original.
   Histórico já exato dispensa execução. Volta a conferir a prontidão anterior
   antes de prosseguir. Em falha, não para o servidor nem tenta `migrate`.
3. **Concluir.** Conferir HTTPS, worker e retenção. O rollback usa a imagem
   preparada com o banco expandido. Não desfazer DDL nem editar migrações
   aplicadas. Remoções, renomeações e restrições incompatíveis vêm depois,
   em manutenção, quando nenhuma versão necessária depender da forma antiga.

A [gramática de expansão](../../src/infrastructure/persistence/persona-v2/migration-package.ts)
aceita uma instrução terminada em ponto e vírgula, palavras-chave em maiúsculas,
identificadores simples minúsculos, sem comentários. Exemplos independentes

| Arquivo revisado                                                                        | Comportamento online                                                                                         |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `CREATE TABLE exemplo (id uuid PRIMARY KEY, descricao text);`                           | Cria tabela independente sem referências externas.                                                           |
| `ALTER TABLE exemplo ADD COLUMN resumo text;`                                           | Adiciona coluna anulável sem valor padrão.                                                                   |
| `CREATE INDEX exemplo_idx ON exemplo (resumo);`                                         | Usa `CONCURRENTLY` fora da transação. A instalação normal usa o arquivo original.                            |
| `UPDATE exemplo SET resumo = descricao WHERE resumo IS NULL AND descricao IS NOT NULL;` | Copia até 250 registros por transação para coluna adicionada em migração anterior, sem sobrescrever valores. |

A cópia exige escrita simultânea nos dois campos pela versão em uso, tipos
iguais e tabela simples sem gatilhos de usuário, regras, herança ou RLS. Não
usar para converter dados entre gerações. Revisar também efeitos no tempo
de resposta. A sessão espera até 250 ms por bloqueio e limita instruções a
5 s, com até 120 s para o índice e orçamento de 120 s para os lotes.

DDL de tabela ou coluna e registro da migração são atômicos. Índices concorrentes
e lotes já confirmados podem permanecer após falha. Inspecionar o histórico,
o estado do índice (inclusive validade), os registros restantes e ambas as versões
antes de qualquer retomada. O receptor não apaga nem adota índices existentes
sem registro e não repete automaticamente a operação. A prontidão não comprova
compatibilidade funcional nem ausência de latência sob carga.

### Verificação do destino

Após arranque: conferir `/health`, `/ready` e saúde local do worker, HTTPS/proxy,
login, cadastro de fonte de teste, treinamento, publicação, token e consulta.
Exercitar OAuth/ChatGPT quando configurados. Falhas podem ser corrigidas no próprio
servidor; aprovação Client dos efeitos permanece obrigatória quando aplicável.

`persona:https-check -- --public-base-url=https://mcp.se7esistemassinop.com.br --stage=discovery`
confere metadados por GET e o desafio de `/mcp/chatgpt` por POST vazio sem Bearer.
GET nesse transporte retorna 405 e não comprova falha OAuth. O diagnóstico não
executa tools nem certifica uma conexão real no ChatGPT. Em caso de 404, use o
[`X-Support-Id` e o diagnóstico OAuth](oauth.md#diagnóstico-de-falhas-oauth)
para verificar o método e a categoria do endpoint antes de sugerir reconexão.

Limpar diretórios antigos somente por decisão do operador após guardar evidências
e confirmar ausência de uso. Nunca apagar volumes/bancos ou restaurar snapshots
como tratamento automático de erro. Restauração não desfaz efeitos remotos.

## Limites e evolução

A [rodada local](validation/2026-10-25-test-deployment.md) registra testes e limites.
Ela não comprova infraestrutura remota. A [rodada no servidor](validation/2026-10-25-first-remote-test-deployment.md)
registra separadamente CI, receptor, configuração, migrations, HTTPS e verificações
automatizadas do primeiro deploy, sem declarar aceite funcional humano.

A avaliação consumidora real, ampliação da integração editorial de datasets
(operações têm sementes por consulta e importação direta; cruzamentos, por consulta publicada)
e homologações ampliadas continuam no [plano](remaining-plan.md).
Não são funções novas implementadas pelo deploy nem motivo para declarar testes
manuais aprovados. Rotas e componentes legados compartilhados com regressões
permanecem; o fluxo ativo não os seleciona.
