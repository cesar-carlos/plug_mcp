# Biblioteca, templates, datasets e DDL

[Índice](README.md) · [Contrato](../persona-v2/knowledge-library.md) · [Implementação](../../src/application/persona-v2/knowledge-library.ts) · [Teste de referência](../../tests/unit/persona-v2/knowledge-library.test.ts)

[DDL](../../src/application/persona-v2/structural-ddl.ts) · [Testes de composição](../../tests/unit/persona-v2/dataset-composition.test.ts).

## Importação e autorização

- A [biblioteca](../persona-v2/knowledge-library.md#versões-e-api) exige sessão Client e papel vigente de colaborador, curador ou administrador no catálogo. Templates e datasets têm versões cifradas imutáveis. Cada dataset fixa template, versão, hash e proveniência.
- Copiar um template cria apenas um rascunho de consulta com mapeamento explícito de fonte e dialeto. Exemplos são candidatos. Não herdar casos, relatórios, aprovação, publicação ou permissões.
- [Leitura e importação delegadas](../persona-v2/knowledge-library.md#importação-por-consumidor-administrativo) exigem referência, versão e hash exatos, fonte ativa concedida, dialeto compatível, `treinar`, teto do Hub, consentimento aplicável e papel editorial vigente. Ler retorna somente conhecimento declarado e variantes do dialeto, sem listar a biblioteca, devolver linhas ou comprovar compatibilidade. `criar_rascunho_de_template` revalida a autorização e exige seleção de exemplos adicionais com os mesmos parâmetros.
- [Datasets](../persona-v2/knowledge-library.md#datasets) preservam o tipo lógico, precisão e escala declarados. Conte pontos de código Unicode sem truncar ou inferir equivalência com bytes nativos. Preserve versão, proveniência, vazio, nulo e decimal textual no formulário. Revalide no servidor.

## DDL estrutural

A [gramática de DDL](../persona-v2/knowledge-library.md#gramática-de-ddl) apenas interpreta UTF-8 válido. Preserve tipos inferidos, precisão, escala e constraints desconhecidas. Tipos desconhecidos exigem revisão humana. Nunca execute o arquivo, invente grão ou adote a estrutura sem inspeção. Preserve nomes de constraints inline e recuse o arquivo inteiro em caso de nomes repetidos na mesma tabela, marcador de identidade reservado ou limites excedidos.

## Origens editoriais

Abertura de rascunho importado é explícita e relê o destino antes de substituir
o contexto do console. Cancelamento ou destino indisponível preservam edição;
foco aguarda editor desbloqueado, sem timeout arbitrário ou nova importação.
Referência fica em memória e não concede autoridade. Contrato: knowledge-library.md.

Sementes de dataset associado ao template exigem sessão Client, origem/revisão
exatas e papel editorial vigente. A leitura não cria caso ou relatório; tipos,
campos e limites do runner são conferidos, sem truncar/converter por inferência.
Console copia só para edição em memória com confirmação de substituição.
Linhas não são expostas por MCP/Bearer/OAuth. Contrato: knowledge-library.md.

Nova origem editorial de sementes exige sessão Client. Edição delegada conserva
origem já salva, com fonte/versão e papel vigente no catálogo. Hash/status são
recalculados; omissão conserva a origem salva. Não inferir linhagem de casos
antigos nem aprovar testes por correspondência. Referência entra no hash dos
casos, sem virar autoridade ou dependência executável. Contrato: knowledge-library.md.

Escolha de dataset é explícita, pelo console Client e pela versão exata do
template de origem. Cada página revalida sessão/fonte/papel e retorna só
referências. Preparar sementes exige ID/versão/hash e confirmação de substituição;
não salva caso ou atualiza origem da importação. Delegação conserva a origem do
caso, sem poder trocá-la. Contrato: knowledge-library.md#escolher-uma-versão-de-dataset.

## Sementes e composição de casos

Composição editorial explícita permite até quatro datasets por fonte em casos
SQL/cruzamentos, por Client/CAS e referências imutáveis. Cruzamento direto fixa
publicação/hash concedida ao contrato, sem depender do rascunho da consulta.
Cada material revalida papel editorial e template. Tabelas repetidas exigem mesmo
catálogo/template/versão/hash e colunas/tipos idênticos; concatena linhas na ordem
escolhida sem deduplicar ou converter. Limites agregados 16 tabelas/100 linhas
por tabela; excesso recusa. Origem guarda todos os materiais e hashes recalculados,
preservados na edição. Não executa/publica/concede, nem infere chaves ou JOIN.

Importação direta de sementes para operação SQL exige Client, CSRF, revisão e
papel editorial vigente no catálogo. Origem operation-direct-dataset-case-origin-v1
fixa dataset/template por versão/hash e fonte/versão/dialeto; salvar reconfere
referências, compatibilidade e hashes. Não cria consulta intermediária, converte
treinamento ou herda publicação/relatório. Omitir origem na edição a preserva;
consumidores não cadastram/editam casos vinculados. Cruzamentos não aceitam esse
formato. Escolha/preparo/aplicação/gravação são ações distintas, sem execução.

Seletores editoriais SQL/cruzamento invalidam respostas e erros por geração da
seleção, inclusive saída/retorno ao mesmo contexto. Troca limpa prévia/erro,
preserva sementes aplicadas e não repete leituras. Desmontagem ignora entrega
tardia e libera bloqueio; não promete cancelamento da requisição.

Datasets de cruzamento têm origem própria por fonte, fixando consulta/revisão e
publicação/hash. Exigem Client, dependências ativas e treinamento igual ao snapshot
publicado. Aplicar muda só sementes da fonte; salvar revalida plano/fontes sem
duplicatas e recalcula hashes por origem. Omissão não apaga linhagem anterior.
Formato é exclusivo de casos de transporte, sem relatório, execução ou concessão
herdados. A alternativa direta e a composição têm formatos próprios acima.

Sementes editoriais de operação SQL exigem consulta importada da mesma persona,
fonte/dialeto, revisões explícitas e papel editorial vigente. Origem própria
operation-dataset-case-origin-v1 é reconferida ao salvar por Client/CAS; hashes
e modificação são derivados. Aplicar muda somente sementes locais, sem converter
treinamento, herdar relatórios ou executar runner. Casos SQL vinculados exigem
Client para cadastro/edição; remoção continua separada. Cruzamentos não aceitam
esse formato; ver knowledge-library.md.
Editor SQL lista versões do dataset pelo vínculo exato da consulta/template,
sem adotar a mais recente. Troca invalida prévia, preserva caso e exige preparação
e aplicação explícitas; falha não permite aplicar prévia da seleção anterior.
