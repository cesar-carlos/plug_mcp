# Worker, revisão, retenção, outbox e cofre

[Índice](README.md) · [Contrato](../persona-v2/review-worker.md) · [Implementação](../../src/application/persona-v2/worker-loop.ts) · [Teste de referência](../../tests/unit/persona-v2/worker-loop.test.ts)

[Revisão](../../src/application/persona-v2/review-worker.ts) · [Retenção](../../src/application/persona-v2/retention-worker.ts) · [Notificações](../../src/application/persona-v2/outbox-worker.ts) · [Cofre](../../src/application/persona-v2/vault-rotation.ts).

## Calendário e parada

Calendários separados exigem prazo explícito do curador/responsável, CAS e
histórico. Vencimento gera aviso/tarefa, sem suspensão automática; novas versões
não herdam prazos. Worker v2 separado usa lease, tarefa e notificação interna
únicas por calendário/versão, sem SQL de negócio. Marcar como lida não conclui
revisão. Contrato: `docs/persona-v2/review-worker.md` e DV2-010.

`obter_revisoes_conhecimento` mostra apenas prazos e avisos das origens expostas.
Não divulgue justificativas ou autores do catálogo. O plano de revisão é humano,
vinculado ao conteúdo exato. A ferramenta não aceita data escolhida pela IA.

Leases de revisão/limpeza/retenção usam relógio PostgreSQL e duração limitada.
Revisão usa vencimento real do banco, sem antecipação por relógio da aplicação.
Parada solicitada antes ou durante o primeiro ciclo aguarda o job atual e impede próximos jobs/claims;
queda abrupta não garante cancelamento imediato de uma consulta ou POST.

## Limpeza e retenção

Manutenção temporária do worker remove somente setups/prévias expirados e
vínculos órfãos, em lotes com lease. OAuth vinculado conserva registro até
expirarem registro e concessão, inclusive para replay de código consumido.
Não remover journals/identidades de operação nem alterar autoridade.
Contrato: [worker](../persona-v2/review-worker.md#limpeza-de-dados-temporários).

Retenção de operações tem job separado: payload/result em 24h e comprovante em
90 dias do desfecho local conhecido, com relógio protegido, lease e CAS. IDs,
fingerprints e estados permanecem; desconhecido/em execução não são removidos.
Conciliação comercial não habilita limpeza. Conteúdo removido nunca é restaurado
ou interpretado como rollback/reexecução. Contrato:
[retenção](../persona-v2/review-worker.md#retenção-de-operações).

## Rotação de chaves

Rotação do cofre v2 é manutenção de operador de banco, nunca tool/delegação.
Simula sem gravar, usa lock de sessão e cursor transacional, confere igualdade
do conteúdo em memória e preserva autoridade/estado. Papel específico e hashes
das linhas vinculam a exceção de rewrap; GUC sozinho não autoriza. Escritores e
startup respeitam chave ativa/keyring; retomada exige rodada e material exatos.
Contrato: [cofre](../persona-v2/vault-rotation.md).

## Notificações externas

Outbox v2 de notificações exige configuração humana da persona, CAS/CSRF e
segredo cifrado próprio no navegador, adesão explícita e escolha de eventos.
O envio usa HTTPS público sem redirecionamento, com o IP fixado após a resolução DNS.
A assinatura HMAC cobre ID, timestamp e corpo. A assinatura e a revalidação local
do claim/configuração/origem precedem envio. Lease/fencing e orçamento permitem
retomada sem repetir a operação. O receptor deduplica entregas por ID. Só metadados privados,
sem catálogo, SQL ou resultados. Suspender desativa assinatura; recuperar não
rearma. Contrato: [outbox](../persona-v2/outbox.md).

Outbox conserva identidade/deduplicação terminal permanentemente. Limpeza após
90 dias do encerramento local remove só metadados e cópias de credenciais, em
lotes sob lease. Relógio PostgreSQL fixa encerramento/limpeza; registros antigos
iniciam prazo na migração, sem data inventada. Pendentes e journals não mudam.
UPDATE sem mudança de estado terminal não reinicia o prazo de retenção.

## Testes

- Worker/outbox: dois processos com composição real dos quatro jobs e PostgreSQL
  dedicado; falha independente, rollback, queda durante POST/transação e retomada
  após lease real. Receptor TLS verifica HMAC/idade e deduplica ID/corpo em ledger
  serializado. IPC de parada testa o mesmo ciclo; não certifica SIGTERM no Windows,
  HTTPS público, receptor instalado ou a frota. Não acelerar os leases desses casos.
