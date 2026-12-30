# Deploy de teste, migrações online e CI

[Índice](README.md) · [Contrato](../persona-v2/first-test-deploy.md) · [Implementação](../../scripts/deploy-persona-test.mjs) · [Teste de referência](../../tests/unit/persona-v2/management-expansion.test.ts)

[Migração online](../../src/infrastructure/persistence/persona-v2/online-migration.ts) · [Ensaio de gestão](../../scripts/homologation/management-online.ts) · [Governança e liberação](../../.cursor/rules/governance.mdc). DV2-017 se aplica só ao test-server. Para clientes, conferir [manifesto integral](../../contracts/persona-v2-release.json).

## Transição de versões

No test-server com HTTP ativo, validar a ponte da imagem de CI na rede privada
e a rota HTTPS antes de drenar e parar a instância anterior. Nunca duplicar
worker ou repetir requisições no proxy. Com tráfego, somente o comando expand
do test-server pode aplicar uma expansão explícita, prevista na imagem ativa
em migrations/persona-v2/expand e promovida sem alterações na seguinte.
A transição específica 0057 para 0060 exige os três arquivos de gestão exatos,
pré-aprovados em conjunto na versão preparada e aplicados atomicamente.
Conferir o histórico e os hashes exatos, banco, servidor, worker e limites de
bloqueio. Preservar rollback da versão preparada. Não aceitar sufixos genéricos,
DDL no startup ou fallback para migrate. Falha de prontidão não autoriza parada.
Ponte ativa exige inspeção antes de novo deploy.
Ver docs/persona-v2/first-test-deploy.md.

Para [IA01e](../features/qualidade-ia/painel.md), a versão preparada `79ee6825`
autoriza a expansão online de 0060 para 0061. O pacote seguinte promove
`0061_ai_quality.sql` com os mesmos bytes. Na transição, confira o resultado de
`plan` do servidor ativo contra o pacote candidato e preserve a versão preparada
para retorno. Uma versão anterior à preparação não reconhece o histórico ampliado.

Deploy de teste compara com a última etapa de publicação efetivamente concluída,
sem tratar workflow verde sem envio como baseline. Inclui commits acumulados;
falha de histórico não permite ignorar deploy nem contornar gates de imagem/CI.
O deploy tenta conectar até três vezes no mesmo runner, com pausas de 1 e 3
segundos, antes de trocar de runner. Cada nova tentativa exige falha de rede
identificada antes da autenticação e ausência de socket de controle.
Manter validação de host, credenciais restritas
e envio único pelo canal autenticado. Não repetir após falha de autenticação,
perda do canal, envio ou efeito incerto. Ver docs/persona-v2/first-test-deploy.md.
Campos/finalidades e recusa de binários na consulta comum precedem paginação;
ambas as validações continuam obrigatórias antes de autorizar/enviar SQL.

## Build e dependências da CI

No Linux e no Windows, `tests-linux` e `tests-windows` executam `npm test`
em paralelo a `verify` e `windows`, que executam `release:preflight` e
`release:build`. O comando local `release:check` continua com as três etapas.
Cada job Linux com banco usa serviços próprios e aguarda a prontidão.
As três partes do navegador, persistência/cache e os builds Docker também
são obrigatórios. Ao mudar a matriz, sincronizar `publish-image.needs` e
`contracts/persona-v2-test-deploy.json`. Browser reutiliza um build do mesmo checkout;
não reconstruir assets durante a suíte nem paralelizar a fixture compartilhada.
Cache Docker é segregado por alvo/arquitetura, gravado apenas por push/main;
cache não substitui smoke tests, SHA, origem ou comprovante da imagem.

O job `persistence` valida a revisão fixada do Hub antes de aplicar
[`hub-test-dependencies.patch`](../../contracts/hub-test-dependencies.patch)
apenas ao pacote e ao lockfile de uma cópia descartável. A cópia usa
`mysql2` 3.25.0 e `minimatch` 11.0.25 ([aviso de segurança](https://github.com/advisories/GHSA-p9q2-3w37-w9wr)).
Confirme nessa ordem `npm ci`, `npm audit --include=dev --audit-level=moderate`
e `npm run contract:check`. O checkout de referência permanece intacto.

No deploy, `historyReads` conta chamadas ao histórico. Percorrer todas as páginas.
Só dispensar os detalhes de primeiras tentativas comprovadamente anteriores
ao último envio. Conferir arquivo e contrato antes de carregar a imagem, depois
validar a identidade carregada antes de autenticar o SSH.

DNS dos mirrors Ubuntu no CI é conferido como usuário `_apt`. Recuperação por
resolvedor alternativo só pode ocorrer no runner Linux descartável hospedado
pelo GitHub, com prazos limitados e reconferência obrigatória. Não remover
dependências nativas, testes de navegador ou tolerar falhas para liberar deploy.

## Controles após o deploy

Após a verificação de saúde, testar retenção das duas revisões distintas mais
recentes, repetição de SHA e proteção de arquivos alterados, imagens com tag
e referências de containers. Só limpar releases verificadas do histórico privado.
Em [retenção](../../scripts/retain-deployments.mjs), aceitar transporte residual
apenas com hash registrado. A única exceção para imagens com tag é um backup
`plug-mcp-local-backup` comprovadamente anterior ao rollback, sem outra tag
nem referência de container. Testar com [fixtures de retenção](../../tests/unit/persona-v2/deployment-retention.test.ts).
A limpeza ao sair do receptor SSH remove apenas o arquivo de transporte da própria
tentativa. Regressões executam Bash com dependências isoladas e cobrem sucesso,
upload parcial, falha, sinal e falha da limpeza, preservando status, Compose,
backups de dados, configuração, bancos e volumes. Não adicionar prune ou remoção recursiva
dos workspaces referenciados pelos containers.

- Pós-deploy observa imagem/SHA, saúde, reinícios e ciclos do worker com orçamento
  limitado, sem repetir efeitos. Logs resumidos não certificam ausência de erros
  fora da janela; avisos ou formatos desconhecidos exigem revisão explícita.

- Não alterar migrations aplicadas. Validar banco novo e upgrades legados em CI
  efêmero. A v2 recusa banco legado antes de DDL. Testar expansão explícita
  no PostgreSQL descartável com as duas versões, checksum, bloqueio, índice
  concorrente e cópia em lotes sem sobrescrita. Nunca migrar dados legados.
