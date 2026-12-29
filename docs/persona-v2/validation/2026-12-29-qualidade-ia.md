# Qualidade da IA e busca — 29 de dezembro de 2026

[Quadro e responsáveis](../../features/qualidade-ia/README.md) · [Critérios de integração](../../features/qualidade-ia/ia08.md)

Base local `98c0ff5c` com as alterações desta rodada, Node 26.15.0, PostgreSQL 16
e Redis 7 descartáveis. Contrato do Hub fixado em `5229675a25cc617c493d533e8d43a87e73dee715`.
Sem ERP, dados de clientes, deploy ou mudança de aceite.

## O que mudou

- **IA01a–c** — Os [14 casos](../../features/qualidade-ia/casos.md) cobrem 20 turnos, cinco casos de ajuste e nove reservados. A avaliação aceitava falhas de autenticação como prova de recusa, podia ignorar divergências de página e não comprovava todas as linhas exigidas. Regressões distinguem erro de autenticação, revogação, consulta negada, resposta parcial e falha do Hub. O CLI usa módulos separados. O transporte passou pelo MCP HTTP e PostgreSQL com Hub simulado. As respostas de modelo e julgador foram simuladas.
- **IA02a–d** — No [mesmo catálogo sintético](../../features/qualidade-ia/busca.md), o recall@3 passou de 1/4 para 4/4 no ajuste e de 5/6 para 6/6 no reservado. A posição final foi a primeira nos dez casos. As duas perguntas ambíguas mantiveram as alternativas e nenhum dos três controles negativos retornou resultados. O índice não mudou. O teste persistente comparou a ordem com outras concessões e outra persona.
- **IA03** — No editor, a prévia compara as revisões sem publicar ou criar índice. Os testes rejeitam versão alterada, outra persona e suspensão. No navegador a largura de 390 px revelou excesso de 5 px. A remoção da margem lateral dos cartões resolveu o problema e o teste verifica a largura. A busca da conexão permanece limitada ao token.
- **IA04** — As [duas regras de faturamento líquido](../../features/qualidade-ia/indicadores.md) produzem valores diferentes na mesma amostra. O dicionário preserva origem e política de devoluções. A cópia exige conferência da versão, mesma base, mesmo dialeto e mapeamento de campos. Sem relatório do operador, uma definição não certifica a execução.
- **IA05a–b** — Exercitados relatos, deduplicação, cota, expiração e feedback por item publicado. O console separa a consulta de um pedido da revisão da proposta. Nenhuma decisão editorial comprova melhora da resposta.

## Custo local da descoberta

Em 120 chamadas sequenciais com índice aquecido, as medianas inicial e final
foram 3,21 e 1,86 ms. Os percentis 95 foram 4,71 e 2,90 ms. A variação do
heap após coleta foi de 132.360 e 99.520 bytes, com RSS final de 123.224.064
e 125.886.464 bytes, respectivamente. São amostras sob carga local variável,
sem garantia de desempenho. O [procedimento](../../features/qualidade-ia/busca.md#resultado-da-busca-integrada)
usa as quatro perguntas de ajuste.

## Verificações da primeira rodada

As suítes têm sobreposição. Os resultados de cada comando são independentes.

- `npm test` passou em 3.781 testes de 392 arquivos em 328,58 s. Há 26 casos explicitamente ignorados nas suítes de gestão que dependem de outras condições, como agentes reais, serviços externos e réplicas. Não entram no total de aprovados.
- O console passou em 467 testes de 96 arquivos. Na interface com APIs simuladas passaram os 84 cenários em 43,9 s. A primeira rodada revelou perda da confirmação de cópia do indicador durante a atualização do rascunho. A regressão reproduz a ordem de atualização no Vue e confirma o aviso também no navegador. O console legado passou em 17 cenários e os navegadores de gestão I02 e Q01 em nove e um, respectivamente.
- `npm run test:evaluation` passou em 301 testes de 13 arquivos. Os testes de IA01 cobrem também os caminhos negativos do CLI.
- `npm run test:persona-v2:postgres` passou em 407 testes e `npm run test:persona-v2:cache` em oito. A repetição focada do transporte exigiu recusa real de consulta após retirada da política e confirmou um único envio.
- `npm run test:migrations` verificou banco novo, atualização, OAuth e limpeza. Nenhuma migração foi introduzida.
- `npm run management:rehearse` comparou o binário preparado de `b5b286a7` com a candidata. Foram 57 verificações de prontidão, dez durante a expansão, sem falhas. O retorno ao binário preparado e os quatro ciclos do worker passaram.
- A suíte integrada do console passou em 63 cenários em 6,5 min e a de OAuth em 11 cenários. A correção do aviso de cópia foi testada em uma compilação separada para preservar o servidor em execução. Após `npm run release:build`, passaram novamente os 84 cenários de interface (39,4 s) e os dois fluxos integrados de simulação e curadoria.
- TypeScript, ESLint, Prettier, documentação, compilador, treinamento do MCP, inventário de gestão, contrato do Hub e verificação local do pacote portátil passaram. O teste de inicialização confirmou servidor, worker e PNG nativo. O build do console advertiu sobre o tamanho de blocos e anotações de dependências.
- `npm run test:gestao-i02` passou em 19 testes ao repetir isoladamente um estouro do tempo limite sob carga, sem alterar os limites ou o contrato do Hub.

## Segunda rodada local

Mantida a mesma base de código e criadas novas fixtures descartáveis. Os
resultados abaixo incluem repetições de suítes e não devem ser somados.

- **Rodada completa** — `npm test` concluiu em 276,78 s com 3.825 testes aprovados em 394 arquivos e 26 casos de gestão ignorados explicitamente. A suíte PostgreSQL passou em 409 testes de 31 arquivos em 347,67 s. Redis passou em oito testes em 1,02 s. Também passaram a verificação das migrações, o treinamento, o contrato fixado do Hub e o inventário local de gestão.

- **IA01d** — O teste PostgreSQL materializou Sul e Norte em bancos descartáveis distintos. Conferiu as 12 notas, 15 itens e quatro títulos, além das respostas dos 11 turnos factuais com consultas fixas independentes. Isso verifica as regras de negócio. A cadeia nativa requer instâncias separadas e nova prova das identidades.
- **Controle das tentativas** — Uma reprovação no primeiro turno de revogação podia deixar o controlador esperando o sinal de continuação. Com a solicitação de recibos por tentativa, o processo filho concluiu seis tentativas em ordem, inclusive reprovação seguida de revogação e recusa HTTP 401. Os testes também exigem a limpeza e rejeitam sinais fora de ordem.
- **IA01e** — Um pacote de teste promoveu a expansão preparada 0061 sem alterar seus bytes. Em banco descartável, o recurso respondeu 409 antes da expansão e ficou disponível depois. A prontidão foi verificada antes, depois e ao reiniciar a versão preparada. Verificados conflito concorrente, revisões, CSRF, troca de persona, perda de acesso, gravação do resumo pelo operador e rejeição de duplicata. O editor preserva uma edição que exceda 64 KiB em UTF-8. A interface identifica a espera pela expansão sem sugerir conflito de edição.
- **IA02e** — O comparador privado e o painel distinguem ausência de evidência, falha, simulação e medição. Duas rodadas com a mesma mudança de concessão entre repetições mostravam 18 tentativas inalteradas. A regressão confirma que a comparação agora fica indisponível e o resumo é preservado. O comparador detalha mudanças por dimensão. Nenhum resultado deste ensaio mede um modelo real.
- **Testes focados** — Passaram os 345 testes de avaliação, os 490 testes do console e os 19 testes I02 com o Hub histórico. Os comandos separados de gestão I01, I03, diretório, web, F01–F10 e Q01 concluíram com as dispensas explícitas dos próprios arquivos de teste.
- **Navegador** — Passaram 88 cenários de interface, 63 do console integrado, 11 de OAuth, 17 do console legado, nove de I02 e um de Q01. Os quatro cenários do painel foram repetidos após a compilação final. A interface foi exercitada também em 360 px. As APIs do painel foram simuladas no navegador e verificadas separadamente com PostgreSQL e HTTP.
- **Transição de versões** — O ensaio 0057 para 0060 verificou 72 respostas de prontidão, 20 durante a expansão, sem falha. Passaram o retorno à versão preparada e quatro ciclos do worker. Esse ensaio é distinto da prova isolada da expansão 0061, que permanece em `expand/`.
- **Verificações técnicas** — TypeScript, ESLint do servidor, testes, scripts de avaliação e console, compilação e inicialização passaram após os ajustes de tipos e lint. O pacote portátil passou no perfil local com URL sintética, sem comprovar instalação no cliente. O build web ainda informa blocos grandes e anotações de dependências.

## Decisões e limites

O responsável pediu manter a medição real de IA01d pendente e concluir as
verificações locais. Ao retomar, ligar o controlador à emissão, revogação e
limpeza na cadeia com revisões, concessões e identidades verificadas. Identificar
o consumidor e o julgador isolados. Preservar a referência para IA02e.
Qualidade da IA **sem medição**. IA05c depende da publicação reavaliada.
Manter a busca lexical. IA06 e IA07 só avançam se aparecerem falhas persistentes
que justifiquem essas mudanças.

Os testes live precisam de credenciais e ambiente próprios. A homologação dos
três motores e os ensaios de instalação e recuperação do agente em Windows
continuam adiados. Os testes locais não substituem a cadeia nativa, a CI ou
o aceite de clientes.
