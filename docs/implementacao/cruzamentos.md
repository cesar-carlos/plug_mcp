# Cruzamentos e dependências entre fontes

[Índice](README.md) · [Contrato](../persona-v2/federation.md) · [Implementação](../../src/application/persona-v2/federation.ts) · [Teste de referência](../../tests/unit/persona-v2/federation.test.ts)

[Publicação](../../src/application/persona-v2/published-federation.ts) · [Casos](../../src/application/persona-v2/federation-cases.ts).

## Contratos e editor

O cruzamento fixa as publicações dependentes e exige concessão para cada
skill e fonte. Combine os dados após a leitura. A página final não comprova
snapshot distribuído nem completa entradas faltantes. Mudança do grafo
exige correção explícita das referências no editor.

Cruzamentos recusam inteiros numéricos sem precisão segura na entrada local;
identificadores grandes exigem representação textual exata desde a fonte.
Não converter número arredondado em texto nem unir chaves por aproximação.

Cruzamentos reconferem prazo após autorização assíncrona e antes do dispatch
local; timer ainda na fila não autoriza nova consulta após o deadline. Não
prometer cancelamento de SQL já enviado.

Editor de cruzamentos mantém dependências e regras tipadas explícitas. Casos por
CAS preservam formato sintético ou de transporte; relatórios são somente leitura.
Console não executa runners ou aprova evidência. Publicação fixa revisão/hash,
prazo humano e dependências vigentes, sem alterar concessões ou snapshot anterior.
Contrato: [cruzamentos](../persona-v2/federation.md#editor-e-casos-administrativos).

## Testes

Na fixture persistente de cruzamento, remover o ClientAgentAccess da primeira
fonte após o segundo SELECT deve recusar a entrega por AUTHORIZATION_DENIED.
O transporte continua real; o hook só controla o instante da alteração na
autoridade de fixture. Restaurar somente o registro capturado dessa fixture
no finally, sem apresentar isso como recuperação de concessão em produção.

- Editor de cruzamento: duas consultas publicadas, etapas tipadas, casos sintéticos
  e de transporte sem conversão, CAS concorrente, relatórios obsoletos/paginados,
  revisão/publicação e snapshot ativo preservado. Testar consentimento explícito
  para dependências e token revogado. Chromium/PostgreSQL com hub sintético não
  substituem homologação persistente dos três motores ou HTTPS/ChatGPT manuais.

- Cruzamentos: concessões de todas as dependências, projeção, cardinalidade/nulos,
  decimais exatos, incompletude/limites e revalidação de fontes já lidas.
- Runner de operações usa PostgreSQL aleatório/rollback; runner de cruzamentos
  usa fixtures sintéticas. Ambos são separados do runtime consumidor.
