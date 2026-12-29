# Rascunhos, casos e publicação de skills

[Índice](README.md) · [Contrato](../persona-v2/catalog.md) · [Implementação](../../src/application/persona-v2/catalog.ts) · [Teste de referência](../../tests/unit/persona-v2/publication-review.test.ts)

[Regra de publicação](../../.cursor/rules/catalog.mdc) · [Casos de prova](../../src/application/persona-v2/publication-cases.ts). Aplique a regra do tipo de skill ao editar seu conteúdo.

## Revisões e publicação

Para [descoberta editorial e indicadores](../persona-v2/catalog.md#descoberta-editorial-e-indicadores),
comece pela [projeção em memória](../../src/application/persona-v2/editorial-discovery.ts)
e pelos [testes de isolamento](../../tests/persona-v2/knowledge-context.postgres.test.ts).
Separe a simulação de descoberta da confirmação de publicação.

- Rascunho, preview de uso único e snapshot imutável são estados diferentes.
  Nova publicação exige prazo futuro escolhido pelo responsável/curador humano,
  ligado à revisão/hash e ao preview. Consumidor usa plano configurado no console;
  não define data. Calendário nasce na mesma transação da publicação.
  Execução exige publicação, concessão explícita e os três portões, revalidados
  antes do envio e da entrega.

Administração por consumidor exige token/consentimento e teto explícito da
delegação ativa do responsável no hub. Renovar não amplia concessões antigas.
Prévia de publicação vincula a autoridade exata; publicar nunca substitui a
sessão humana de aprovação de lançamentos. Alcance no onboarding v2.

Leitura de casos/relatórios de consulta, operação SQL e cruzamento por MCP/HTTP delegado reutiliza autoridade
transacional do catálogo: treinar, fontes, consentimento e teto do hub vigentes.
Editar exige revisão/CAS; ler não executa runner, grava relatório ou aprova efeito.
Consulta confere revisão/pacote/casos para marcar relatórios atuais; leitura não
transforma ausência de casos obrigatórios em aprovação ou habilita edição de DML.
Edição de caso de consulta por CAS usa o schema declarativo do runner isolado;
não executa SQL, converte casos antigos ou altera publicação ativa. Falha de
referência reverte o incremento da revisão junto com a mutação.

Casos de consulta permanecem legíveis após autorização se o rascunho falhar
na validação SQL local de escopo. Manter packageHash nulo, relatórios sem
vigência e aprovação falsa. Não dispensar compilação na prévia e publicação.

## Editor de consultas

Troca de fonte no editor de consulta com sharedKnowledge exige confirmação e
remove somente o vínculo local após aceite. Cancelamento/contexto obsoleto não
altera a edição. Não reassociar prova/perfil nem mudar publicação ativa; fonte
nova exige revisão e adoção explícitas, assim como no editor de operação SQL.

Editor privado de consulta preserva table/view no recurso publicado. Ausência
antiga segue table, sem mutação ao abrir; seleção não detecta tipo físico nem
amplia policy. Correção exige nova revisão/publicação e concessão compatível.

Editor de consulta preserva IDs, intermediárias e elos ordenados N:N; reutiliza
os campos das operações. Novo ID não renomeia relações existentes nem corrige
referências silenciosamente. Rascunho pode estar incompleto; prévia valida o
caminho e não licencia JOIN direto entre suas extremidades.

Releitura de consulta é explícita pelo servidor: confirmar descarte antes de
substituir treinamento/casos/conhecimento/prazo. Falha ou resposta obsoleta não
substitui edição. Sucesso reinicia editores locais e prévia, sem gravar/publicar
ou alterar snapshot ativo; cópia da lista em memória não resolve conflito CAS.

Erros do editor de consulta associam nome/slug aos campos; recusa genérica de
training foca aviso da seção, sem atribuir erro a uma coluna não identificada.
Preservar conteúdo e foco após liberar o bloqueio de submissão.

Diagnóstico visual não reserva autoridade. Confirmação de fonte exige resposta
com fonte/dialeto exatos e indicadores explícitos de verificação por metadados.
Contagem de fontes por skill usa só dependências concedidas; confirmação parcial
não licencia execução. Limites exibidos vêm do servidor, sem defaults locais.

Painel de testes de consulta descarta resultados ao mudar contexto/revisão ou
editar treinamento. Paginação exige os mesmos hashes e revisão. Erro/revogação
não conserva relatório como diagnóstico atual; leitura não executa runner.
Editor visual preserva caso local após conflito, exige remoção confirmada e
revisão exata. Casos fora do schema não são convertidos silenciosamente; nenhuma
gravação executa sementes/SQL, aprova evidência ou altera snapshot publicado.

## Regressões

- Cobrir CAS/replay/expiração, publicação/dependências alteradas, concessões antigas,
  revogação em trânsito, fonte ambígua, schema exato e recortes dominantes.
