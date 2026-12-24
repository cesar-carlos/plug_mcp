# Geração de relatórios PDF

[Índice](README.md) · [Contrato](../persona-v2/pdf-reports.md) · [Implementação](../../src/application/persona-v2/pdf-reports.ts) · [Teste de referência](../../tests/unit/persona-v2/pdf-renderer.test.ts)

[Formatação](../../tests/unit/persona-v2/pdf-format.test.ts) · [Transporte](../../tests/unit/persona-v2/pdf-report-transport.test.ts) · [Implantação](../../tests/unit/persona-v2/pdf-render-deployment.test.ts).

## Serviço, isolamento e entrega

Relatórios PDF gerados estão em implementação opt-in, desabilitada por padrão,
conforme docs/persona-v2/pdf-reports.md. Exigem generatedPdf/capability/exportacao
próprias, captura única precedida de claim durável e renderer sem rede/credenciais.
Deploy de teste preserva opt-in explícito `PERSONA_V2_TEST_PDF_ENABLED` do destino;
quando ativo, usa overlay PDF e aguarda renderer da imagem verificada antes do MCP.
Ativação operacional não publica contratos nem amplia concessões existentes.
Observação pós-deploy com PDF ativo inclui identidade, isolamento, saúde e logs
do renderer; servidor saudável sozinho não comprova disponibilidade de geração.
IPC PDF conta o frame completo no teto de bytes e nunca aceita como sucesso
resposta com campo de erro inválido, mesmo acompanhada de dados do arquivo.
Nunca repetir SQL por falha de job ou polling, nem afirmar snapshot por completude.
Não reutilizar autoridade JSON/BLOB; prova sintética não libera produção ou cliente.
Prévia PDF não executa SQL nem reserva autoridade; criar revalida antes da admissão.
Recuperação usa requestId da mesma conexão, sem recaptura. Listagem filtra autoridade
antes da paginação e não informa total inacessível. Métricas globais são exclusivas
do operador, agregadas e somente leitura, sem IDs/conteúdo nem limpeza automática.
PDF apresenta medidas em pt-BR com duas casas e arredondamento decimal exato;
formatos por coluna são fechados e publicados, sem inferir medida pelo alias.
Preservar códigos, nulos, captura original e fuso; não inventar conversão temporal.
Seções exigem leituras sucessivas explícitas e contrato por publicação, até quatro
capturas únicas na mesma fonte. Aplicar o menor teto global e revalidar todas no
download. Falha entre capturas não autoriza replay ou retomada de SQL. Snapshot
forte e coleta multi-lote dependem de contrato do hub, não de inferência do MCP.
Estado cancelado mantém somente autoridade cifrada até o TTL, sem handle ou payload,
com revalidação antes de informar status. Diagnóstico usa enum fechado e preserva
supportId mesmo se sua persistência falhar. IPC respeita deadline absoluto; linhas
e bytes capturados são acumulados entre seções, sem confundir teto do PDF final.
Gráficos PDF selecionam somente chartId publicado, com campos exportáveis e unidade
fixa; reutilizam captura/tabela sem nova consulta, agregação ou substituição de nulos.
Renderer usa fontes locais verificadas e pools nativos limitados; dados não podem
fornecer código, SVG, URLs ou configuração de renderização. Verificação visual
independente complementa os testes de extração e de autoridade.
