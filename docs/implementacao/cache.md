# Cache de consultas, Redis e singleflight

[Índice](README.md) · [Contrato](../persona-v2/query-cache.md) · [Implementação](../../src/infrastructure/persona-v2/query-reuse.ts) · [Teste de referência](../../tests/homologation/persona-query-cache.test.ts)

[Redis](../../src/infrastructure/persona-v2/query-reuse-redis.ts) · [Teste sem Redis](../../tests/unit/persona-v2/query-reuse.test.ts).

## Isolamento e revalidação

Cache/singleflight de consultas v2 são opt-in, em namespace/cifras próprios.
Revalidar cada consumidor antes de lookup e entrega; revisão física e operações
pendentes/desconhecidas bloqueiam reuso. Não substituir a prova estrutural na
conexão, compartilhar resultados entre tokens/personas ou repetir SQL por erro
de Redis/lease. Contrato: [cache v2](../persona-v2/query-cache.md).
Após claim, reconferir a entrada publicada entre miss e lock antes de executar.
Envelope autentica criação/vencimento; leitor aplica seu TTL à idade real, sem
renovar prazo. Namespace v3 não lê envelopes antigos sem esse instante.

- Cache v2 guarda somente resultados cifrados por até sessenta segundos, em
  namespace próprio. Chave HMAC inclui consumidor/concessão, fonte/credencial,
  policy, recortes, publicações, limites e consulta. Cada hit/seguidor revalida
  hub e autoridade local, inclusive revisão física/pending. Sem dados ou SQL em
  chaves/logs, sem fallback estrutural, takeover ou retry. Contrato: `docs/persona-v2/query-cache.md`.

Se o Redis ficar indisponível, preserve a consulta autorizada sem a otimização.
O seguidor nunca assume ou repete uma consulta após perda de resposta.
A revisão física compartilhada invalida o reuso entre personas sem expor resultados.

## Testes de concorrência e indisponibilidade

- `test:persona-v2:cache`: Redis nativo local explícito de fixture, sem fallback
  ou skip; cifras, dois coordenadores, fencing e ausência de takeover/retry.
  Incluir corrida entre miss/claim e leitura entre TTLs distintos. Cadeia real
  usa dois processos MCP sob a mesma origem, com barreira de publicação após SQL
  e interrupção apenas do Redis proprietário de fixture. Exigir revalidação,
  isolamento, revogação em trânsito e ausência de reenvio pelo seguidor.
  Suíte PostgreSQL aceita Redis de fixture explícito para comprovar o caminho
  HTTP/MCP habilitado; sem ele comprova somente o modo local. Não é aceite de frota.
