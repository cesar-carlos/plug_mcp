# Anexos JSON, binários e download

[Índice](README.md) · [Contrato](../persona-v2/attachments.md) · [Implementação](../../src/application/persona-v2/attachments.ts) · [Teste de referência](../../tests/unit/persona-v2/attachments.test.ts)

[Binários](../../src/application/persona-v2/binary-attachment.ts) · [Persistência](../../tests/persona-v2/attachments.postgres.test.ts). Para gerar um relatório, use [PDF](pdf.md).

## Entrega e recuperação

- `criar_anexo_consulta` exige contrato publicado, capacidade própria e `exportacao` explícita em toda a [linhagem dos campos](../persona-v2/source-queries.md#campos-e-finalidades). Não amplie tokens anteriores nem aceite aliases para contornar restrições.
- Armazene conteúdo cifrado no PostgreSQL v2, separado do cache e da auditoria. Persista apenas hashes de handles, vínculo e origem. Sem URL pública, enumeração, cookies administrativos ou recuperação por outros consumidores. Quotas globais são transacionais. Outra instância exige mesma origem e chaveiro. Reinício não renova prazos nem autoridade. Sem fallback em memória.
- `obter_anexo`, `anexo://` e download revalidam consumidor, concessão, fonte, policy, publicação, revisão física e estrutura. Pendência ou resultado incerto bloqueia entrega. Sem cache nem repetição da consulta. O worker limpa expirados em lotes. Rotação mantém vínculos e prazos.
- Binários exigem `format=binary`, `binaryAttachments`, capacidade própria, coluna física direta, tipo comprovado no namespace correto (`odbc_fast` difere de ODBC nativo), base64 canônico e um registro completo com `truncated:false`. Recuse metadados ausentes ou conflitantes, expressões e paginação.
- Consulta comum e JSON omitem a coluna binária. Entregue apenas pelo canal autorizado, preservando os bytes, o MIME da assinatura e do contrato e o nome seguro do servidor. Sem conteúdo inline, conversão, renderização ou execução.

Downloads de anexos retornam 403 sem challenge quando a autenticação passou mas a leitura foi recusada. Access inválido retorna 401 e permite refresh pelo cliente.

- Anexos preservam a falha principal quando a limpeza também falha; registrar
  somente cleanupFailed e supportId, sem payload secundário. Download conserva
  diagnóstico seguro do hub, sem transformar falha remota em reconexão OAuth.

## Testes de armazenamento, transporte e revogação

- Anexos JSON: contrato/finalidades novos, cifra/quotas/prazo, outra persona/token/
  concessão, revogação em trânsito, metadata inconclusiva e fence físico; HTTP,
  MCP/resource e console não entregam bytes nem repetem SQL após recusa.
- Binários: bytea nativo em fixture, metadados ODBC preservados, texto base64
  sem tipo positivo recusado, outra coluna/expressão/UNION/página/duplicata/NULL,
  MIME/concessão antigos e revogação. Bytes originais sem conversão; hub sintético
  não certifica drivers/cadeia persistente dos três motores.

Anexos binários usam binary_fixture fechada e somente leitura, com bytes
sintéticos, NUL/high bytes e mais de 64 KiB. Exigir igualdade HTTP/MCP/resource,
namespace de tipo explícito, completude, isolamento e revogação. Reinício recupera
anexos cifrados ainda válidos, com autorização remota e sem novo SELECT; token
revogado não ressuscita. Quotas concorrentes, expiração, falha do armazenamento,
limpeza e rotação exigem PostgreSQL nativo. Só nova ação explícita consulta
novamente. Nunca usar fontes do usuário.
