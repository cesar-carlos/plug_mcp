# Personas, bases, identidade e exclusão

Para conectar uma conta adicional a partir de um pedido aprovado pela IA, consulte o [fluxo entre dois navegadores](../features/gestao-plug-server/persona-runtime.md#conta-adicional-em-dois-navegadores), a [validação da contribuição](../../src/application/persona-v2/gestao/source-contributions.ts) e o [painel do Client](../../web/src/persona-v2/gestao/SourceContributions.vue).

[Índice](README.md) · [Contrato](../persona-v2/console.md#identificação-de-bases-e-cadastros-com-o-mesmo-nome) · [Implementação](../../src/application/persona-v2/source-registration.ts) · [Teste de referência](../../tests/unit/persona-v2/source-onboarding.test.ts)

[Onboarding, suspensão e substituição](../persona-v2/onboarding.md#suspensão-recuperação-e-substituição-de-fontes) · [Prova da fonte](../persona-v2/source-identity.md) · [Console](../../web/src/persona-v2/use-console-sources.ts) · [Teste de manutenção](../../tests/persona-v2-browser/ui-sources.spec.ts).

## Autoridade do vínculo

- Responsável = hubOrigin + client.id. Persona pode existir sem fonte. Credencial
  e concessão pertencem ao vínculo. Compartilhamento estrutural é o
  [DV2-008](../persona-v2/decisions.md#dv2-008--conhecimento-compartilhado-por-padrão-e-base)
  e não amplia token nem entrega resultado.
- Recurso novo não entra em token existente. Delegação só restringe.
- Edição usa CAS. Troca de credencial prova a mesma base fora da transação MCP
  e suspende as publicações afetadas. Falha de transporte não reassocia treino.
- Suspender persona bloqueia uso, suspende publicações e revoga conexões
  derivadas. Recuperar por sessão Client/CAS não remove suspensões nem
  ressuscita tokens/conexões revogados; contexto e preview antigos ficam obsoletos.
- Banco vem da policy. Prova é nativa, com a exceção DV2-007 no SQL Anywhere:
  UUID provisionado pelo DBA. Locator é recusado. O runtime não cria o marcador.
- Suspender fonte afeta só o vínculo e dependências. Recuperar exige nova prova
  da mesma identidade pelo hub/agente e não remove suspensões. Substituir cria
  novo vínculo/credencial na mesma transação do histórico, sem transferir treino
  ou concessões; o vínculo substituído nunca é reativado ou reassociado.
- `expectedSource` e `sourceIdentity` v1 acompanham a conexão executora, sem
  reconexão. Prova divergente suspende vínculos e dependências.

- Manutenção de persona/fonte exige responsável vigente e CAS; verificar nova
  credencial pelo hub/agente fora da transação e repetir o portão antes de gravar.
  Rotação descarta JWT/login em voo da credencial, sem devolver segredos ao console.

## Cadastros homônimos e exclusão

Bases homônimas devem ser distinguíveis por banco, ambiente e ID no console e
no seletor de conhecimento. Nome repetido não comprova identidade duplicada.
Indicar treinamentos diretos pelo ID da fonte no rascunho (`training.sourceId`),
nunca pelo nome do banco. Dependência conhecida ou publicação no impacto impede
confirmar a exclusão na tela. A ausência de ambas não dispensa a verificação
transacional no servidor. Atalhos de cadastro e acesso preservam edições e não
levam credenciais na URL nem executam ações.
Busca não inclui credenciais; suspensão exige revisão de impacto e confirmação,
preservando cadastro, histórico e banco externo, sem exclusão automática.
Exclusão explícita de cadastro elegível no console exige responsável/Client, CSRF,
ID confirmado e CAS. Remove fonte e credencial local na mesma transação, sem RPC.
Recusa dependências relacionais/JSON e memória cifrada sem índice de origem;
preserva identidade mínima da auditoria e fonte física compartilhada. Não fazer
cascade, transferir treinamento ou reutilizar ID excluído. Confirmação perdida
exige releitura, sem retry automático. Contrato: docs/persona-v2/console.md.

A área Bases reutiliza o workspace de conhecimento para escolher ERP/versão após
identificar a fonte. Seleção é local e protegida contra descarte; inspeção e
compatibilidade usam hub/agente. Não persistir seleção como adoção implícita,
copiar conteúdo do catálogo ou ampliar concessões. Vínculo executável continua
exigindo adoção no rascunho, publicação e autorização vigentes.

## Testes de descoberta e troca de contexto

- Fixtures HTTP do hub reutilizam contratos tipados quando disponíveis e passam
  pelo adapter real. A resposta positiva deve fixar a identidade pedida; regressões
  negativas mantêm recusa de identidade ausente/trocada. Não afrouxar o adapter
  para acomodar fixture desatualizada.

- Descoberta: motor divergente, base homônima substituída, suspensão transitiva,
  migração 0005 e sem rebinding. SQL Anywhere recusa locator e marcador ausente;
  UUID provisionado exige testes de reinício, troca homônima, SELECT mínimo e
  bloqueio de alterações do marcador, sem DDL automático.
  Prova na conexão executora: divergência bloqueia SELECT/DML antes do SQL de
  negócio; mudança após SELECT descarta linhas; timeout tardio não executa SQL.
  Duplicata durável não reexecuta mesmo após correção do destino.
- Firebird deve ser recusado nas entradas v2, sem adaptação para outro motor.

Após confirmar descarte e recarregar uma fonte, o teste Chromium aguarda o
formulário antigo fechar antes de reabrir Gerenciar. Não clicar no details antigo
enquanto a resposta de releitura está pendente nem aumentar timeouts para isso.
