# Publicação por operador, SSH e fixtures privadas

[Índice](README.md) · [Contrato](../persona-v2/operator-publication.md) · [Implementação](../../scripts/run-persona-ssh-publication.ts) · [Teste de referência](../../tests/unit/persona-v2/operator-channel-diagnostics.test.ts)

[Matriz de publicação](../../tests/unit/persona-v2/publication-matrix.test.ts) · [Cadeia nativa](homologacao.md).

## Diagnóstico de canal

Runner SSH deve preservar códigos conhecidos de erro do domínio com supportId
local, sem mensagens/detalhes remotos e sem autorizar replay. Regressões de canal
cobrem VALIDATION_ERROR e frames desconhecidos; parâmetros obrigatórios ausentes
ou tipos inválidos recusam antes de preparar a fixture. Opcionais/null mantêm
o contrato; reprovação preventiva não comprova rollback ou limpeza.

Diagnóstico do operador SSH usa causas fechadas e etapas locais; testar streams
reais isolados, deadlines com relógio falso e wrapper sem rede. Preservar primeira
causa durante cleanup, identidade de resultado e ausência de replay. Nunca
registrar stderr/SQL/segredos ou inferir causa de rede por exit255; supportId local
não comprova relatório remoto. Contrato: docs/persona-v2/operator-publication.md.

## Ambientes e limites

Runner SSH espaça somente preparações entre casos, fora do orçamento SQL.
Progresso de espera exige ID correlacionado, contagem limitada e prazo restante
decrescente; não aprova casos nem autoriza retry. Prazo total e expiração da
fixture encerram o canal mesmo com progresso, preservando o timeout ocioso e
as cotas. Cobrir limites e silêncio com transporte isolado, sem testes em ERP.
Contrato: `docs/persona-v2/operator-publication.md`.

- Runner SSH de operador conserva controle/cofre no servidor de teste e fixture
  MSSQL local. Inspeção não executa/grava; execução fixa revisão/packageHash/casesHash/
  sourceFingerprint e mantém revalidação/reprovação preventiva. Não recebe relatório
  pronto, não cria endpoint público nem publica. Uma tentativa por sessão privada;
  perda de confirmação não autoriza retry. Transporte sintético/PostgreSQL de controle
  não certificam MSSQL nativo. Contrato: docs/persona-v2/operator-publication.md.
  Perfis individuais de prazo criam somente a tabela do caso; não acrescentar
  sementes estranhas ao treinamento nem afrouxar a igualdade do manifesto.
  Horizontes por filial e atraso por fornecedor usam seus perfis locais próprios, com moeda, nulos e fronteiras declarados nos casos; não reutilizar o perfil de prazo emissão–vencimento.
  Perfis Campo de consulta são fechados por caso; não inferir colunas, FKs ou
  constraints a partir de nomes, nem reusar a sessão de outro rascunho.
  Estoque separa o perfil de vínculos local/filial do perfil de saldos; não
  associar local a filial pela igualdade de códigos nem acrescentar vínculos
  não utilizados ao manifesto. Cadastro de filiais preserva a chave composta
  empresa/filial e o município anulável. Esses perfis são exclusivos de MSSQL.
  Estoque gerencial combina somente as seis tabelas curadas de saldo, produto,
  custo e demanda; preserva grãos e nulos sem inferir vínculo local/filial ou FKs.
  Agenda receber/pagar combina somente as duas carteiras declaradas, com suas
  chaves e sementes explícitas; não acrescentar cadastros nem inferir FKs.

## Fixtures tipadas

Fixtures temporais MSSQL usam temporalStorage datetime2_3 explícito para horários UTC de até milissegundos; DATE legado não trunca timestamps. Preservar fronteira de último dia e exclusão do seguinte, nulos e compatibilidade de FKs/triggers. Não converter casos salvos nem afirmar homologação nativa por testes com mocks.

Fixture sem chave exige `readOnlyHeap: true` e `primaryKey: []` explícitos, sem
unicidade, FK, triggers, checks ou generated. Apenas consultas podem usar esse
manifesto; operações recusam antes de preparar a fixture. Preservar duplicatas
nas sementes e comparação. Opt-in de parcelas não altera perfis anteriores nem
substitui o grão obrigatório do treinamento ou a comprovação nativa do companion.

A fixture PostgreSQL do runner de publicação aguarda ausência de sessões antes
do DROP normal, com prazo limitado. Não usar FORCE para encobrir conexões ainda
fechando ou vazadas; erro de observação/limpeza continua falhando o gate.

Perfis sintéticos de prazo por filial acrescentam apenas codfilial inteiro à
tabela de prazo correspondente. Preservar perfis anteriores, PK empresa/título,
nulos e isolamento MSSQL descartável; não ampliar permissões ou allowlists.

Publicação genérica usa `persona:test-publication` com manifesto local explícito,
casos declarativos e fixtures próprias. Evidência distingue fonte pretendida,
identidade de teste, hashes e publicações utilizadas. Cruzamento sintético não
substitui o runner pela cadeia. Operação com marcador usa identidade nova por
caso/rodada; ID no caso é somente alias tipado do marcador, nunca receipt antigo.
Manifesto privado admite FK composta e trigger de cópia de inserção tipados,
sem SQL de setup. Falha nativa esperada exige rollback confirmado, categoria
nativa exata e sementes intactas; não inferir qual constraint falhou pelo receipt.
Linhas de trigger são efeitos indiretos, conferidos separadamente da contagem.
CHECK privado tem intervalo inteiro int64; cascata é explícita, com chave
composta e tenant preservado. UPDATE copia NEW e DELETE copia OLD em destinos
distintos. Testar rollback após efeito indireto e falha em CHECK descendente;
nenhum desses casos aceita SQL de setup enviado pelo consumidor.
