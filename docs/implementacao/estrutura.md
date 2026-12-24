# Inspeção, ERP, perfis físicos e relações

[Índice](README.md) · [Contrato](../persona-v2/shared-knowledge.md) · [Implementação](../../src/application/persona-v2/schema-inspection.ts) · [Teste de referência](../../tests/unit/persona-v2/structure-inspection.test.ts)

[Adoção em consultas](../../src/application/persona-v2/shared-query-adoption.ts) · [Adoção em DML](../../src/application/persona-v2/shared-operation-adoption.ts) · [Editor no console](../persona-v2/console.md#inspeção-compatibilidade-e-perfis-físicos).

## Inspeção e composição

Inspeção estrutural e adoção inicial em consultas estão no
[contrato compartilhado](../persona-v2/shared-knowledge.md): metadados
fixos pelo hub/agente, versão/evidência imutáveis e colunas conferidas na mesma
conexão antes/depois do SELECT. Constraints utilizadas exigem sourceConstraints v1;
status desconhecido não prova chave/FK habilitada. Perfis físicos publicados exigem
curador com acesso vigente, substituições explícitas e adoção por versão exata.
Console inspeciona/compara e aplica conhecimento somente ao rascunho. Seleção,
prova técnica e publicação de perfil não atualizam skills ou concessões automaticamente.
Essa entrega não conclui o gate de conhecimento compartilhado nem libera deploy.

A ferramenta `compor_inspecoes_estrutura` exige `treinar`, delegação, consentimento aplicável, fonte concedida e `sourceSchema` v1. Aceite somente IDs de páginas imutáveis vigentes da mesma persona, fonte, identidade, versões e escopo completo. Preserve a linhagem e a menor validade. Lacunas e conflitos são inconclusivos. Cada RPC lê até quatro recursos. Compor até dezesseis não garante instantâneo simultâneo nem concede adoção, publicação ou execução.

No console, bloqueie submissões antes da primeira espera. Reconfira escopo, vínculo e painel antes do envio. Descarte respostas obsoletas e bloqueie fontes inativas. A autorização no servidor permanece obrigatória.

## Chaves e adoção

- Consulta exige fonte inequívoca, classificação/finalidades concedidas por campo, nomes físicos exatos,
  grão, JOIN composto, parâmetros e recortes. `schema.tabela` não vira só `tabela`.
  Caminho N:N exige IDs/intermediárias/elos explícitos, conservados na importação
  e adoção; somente relações diretas entram no allowlist SQL. Prova física usa
  a FK na filha mesmo em 1:N; 1:1 exige unicidade/cobertura e direção inequívoca.
  Snapshot compartilhado sem caminho explícito exige revisão/republicação.

Relacionamentos DML fixam pares/elos, FKs na filha e unicidade 1:1; tabelas
relacionadas exigem leitura estrutural, sem conceder escrita ou JOIN em DML.
Recuse enforcement desconhecido. Consulte a [adoção por operações SQL](../persona-v2/shared-knowledge.md#adoção-por-operações-sql).

## Impacto e comparação

Impacto do padrão publicado filtra personas pelo responsável antes da paginação
e inclui dependências transitivas. Papel no catálogo não revela outros responsáveis
ou seus totais. Mapa usa nomes publicados; não reserva autoridade ou adota versões.
Impacto físico exige fonte ativa, acesso remoto e identidade/hash do perfil;
dependências usam a versão exata do perfil, não apenas seu padrão-base.
Filtro de recurso usa expectedStructure publicado antes da expansão transitiva;
schema nulo não é wildcard. Não inferir colunas por texto ou conteúdo integral.

Comparação física usa snapshots do mesmo perfil e identidade, hashes conferidos
e acesso vigente à base/catálogo. Não altera adoção, rascunho ou concessões.

## Fixtures

- Views regulares na cadeia usam os recursos já provisionados wide_15/wide_hidden
  e suas regras explícitas. Conferir schema exato da inspeção, tipo publicado,
  paginação e recusa sem sql.execute para tipo incorreto/recurso não concedido.
  SQL Anywhere da fixture usa DBA no catálogo; dba divergente continua inconclusivo.
  Rodada filtrada identifica os casos não selecionados e não certifica a suíte inteira.

A fixture estrutural ampla usa policy explícita, 16 recursos paginados e uma
view. DDL de drift fica apenas em ações fixas do companion, na base descartável
cuja identidade ele confere; nunca aceitar SQL/identificadores do consumidor.
Coluna não treinada não invalida a consulta; alteração treinada deve recusar
entrega/suspender somente dependentes. Não confundir policy restrita com prova
de mínimos privilégios no motor.
Relações físicas usam fixture composta com ponte N:N: provar FK reversa na
filha, caminho e recusa de atalho; remoção fixa de FK deve impedir entrega.
SQL Anywhere com enforcement desconhecido recusa a adoção física. Declarar
relação de negócio é ação editorial separada, nunca fallback automático.
