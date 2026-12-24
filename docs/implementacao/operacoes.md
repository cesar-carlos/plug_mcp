# Operações SQL, DML, aprovação e comprovantes

[Índice](README.md) · [Contrato](../persona-v2/sql-operations.md#preparação-e-aprovação) · [Implementação](../../src/application/persona-v2/sql-operations.ts) · [Teste de referência](../../tests/unit/persona-v2/sql-operations.test.ts)

[Transporte](../../src/infrastructure/plug-server/persona-sql-operation.ts) · [Conciliação](../../src/application/persona-v2/operation-reconciliation.ts) · [Fluxo protegido F08](../features/gestao-plug-server/f08.md) · [Testes PostgreSQL](../../tests/persona-v2/sql-operations.postgres.test.ts).

## Execução e autorização

Preparação cifrada/imutável, aprovação por conteúdo/hash/prazo, claim CAS e journal
durável. Preservar identidade, concorrência, valores, recortes e outputs.
Timeout nativo não autoriza rollback concorrente; incerteza nunca é reenviada.
Conciliação não fabrica resultado técnico. Persistir receipt antes de bloquear
entrega por revogação. Helpers e prova da base entram no hash e no teto.
Contrato: `docs/persona-v2/sql-operations.md`.

- Uma fonte e uma transação. Adaptação fica dentro do contrato publicado.
  DML canônico cita schema/tabela separadamente nos motores com namespace;
  Recortes e policy usam recurso exato, sem
  fallback/cache legado ou omissão por qualificação. Nomes novos exigem concessões.
  Resultado incerto não é reenviado. Conciliação não fabrica receipt nem rollback.
  Adoção DML fixa versões/provas, grão/classificação explícitos e identidade
  PK/UNIQUE comprovada. Campos/chaves sem uso não viram dependências. Preparação
  inclui expectativa no fingerprint; catálogo/padrão/perfil são revalidados.
  Recusa estrutural comprovada persiste receipt e suspende a publicação utilizada.
  SQL Anywhere unknown não habilita adoção; runner sem guarda real não aprova.
  A prova SQL Anywhere é limitada a constraints locais declaradas na versão 16,
  catálogos públicos/índices físicos e configuração verificável para FK.
  Relacionamentos DML preservam pares/elos N:N e FKs na filha, com unicidade 1:1.
  Tabelas relacionadas não recebem escrita por serem dependências estruturais.

Interseccione os [limites](../persona-v2/sql-operations.md#orçamento-redutível-da-operação) da plataforma, publicação, token, concessão, OAuth e requisição. Fixe o orçamento no fingerprint e recuse mínimos de linhas incompatíveis. O teto de 32 comandos é fixo. O prazo de entrega não garante o cancelamento no motor.

## Treinamento e preparação no console

Console de treinamento de operação SQL usa contratos/casos tipados, CAS e
relatórios do runner separado. Preview/hash/prazo humano continuam obrigatórios;
editar não altera snapshot ativo. UI não executa/aprova testes ou lançamentos.
Relacionamentos e vínculos existentes devem ser preservados, sem adoção tácita.
Editor visual conserva pares/intermediárias/elos N:N; remover uma relação não
repara caminhos por inferência. Adotar padrão/perfil exige inspeção/compatibilidade
e confirmação, enriquece recursos declarados e preserva o contrato de escrita.
Não habilita JOIN em DML, publica ou amplia concessões.

Preparação SQL visual lê somente operações concedidas e confere ID/publicação/hash
entre listagem e leitura. Parâmetros conservam tipos exatos; adaptação por etapa
somente no modo publicado. Preparar não aprova nem executa. Troca de contexto
limpa o formulário; resposta perdida não repete a tentativa. Contrato: console v2.

Ações do consumidor no console usam Bearer e preparação existente, com contexto/
estado reconferidos. Aprovação Client não executa. Referência contém somente
ID/fingerprint; resposta perdida bloqueia reenvio na tela e exige acompanhamento.
Troca de token/contexto descarta resposta antiga. Contrato:
[console](../persona-v2/console.md#ações-do-consumidor-em-preparações-existentes).

Aplique ou remova o vínculo somente no rascunho. Preserve tipos, identidade, concorrência, parâmetros, etapas e limites. Trocar a fonte exige confirmação para descartar o vínculo local, sem reassociar o perfil.

## Testes

- Editor de operação SQL: cobrir contrato estruturado, valores exatos/nulos,
  bindings, casos por CAS, edição concorrente, relatório obsoleto, prévia e
  publicação preservando snapshot ativo. Console só edita casos/lê relatórios;
  runner continua separado em fixture. Chromium com hub sintético e runner
  PostgreSQL não certifica cadeia persistente dos três motores.
  Edição visual inclui chaves compostas, N:N, caminhos ausentes recusados,
  prova de outra fonte/expirada, perfil da versão exata e preservação de escrita/
  parâmetros/etapas/snapshot ativo. Seletor montado bloqueado deve inicializar
  quando liberado, sem retry de mutações ou adoção automática.

- Console de operações: testar Bearer de outra persona, referências exatas sem
  conteúdo administrativo, confirmação separada, clique duplo, resposta perdida/
  atrasada, troca de token, cancelamento sem rollback presumido e conciliação
  sem reenvio. Rotas mockadas no Chromium verificam UI, não efeitos ou cadeia SQL.

- Operações: aprovação/claim concorrente, saída tipada, contagens, limites,
  reinício do journal, confirmação perdida, sem reenvio e sem rollback presumido.
  Adaptação testa SQL aceito/recusado e preservação de identidade/valores/recortes.
  Conciliação testa marcador único, ausência/duplicidade/truncamento e revogação.
