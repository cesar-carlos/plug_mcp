# Plug MCP · instruções para agentes

## Como localizar o ajuste

1. Identifique o runtime e o comportamento pedido. Confira o código, os testes e as alterações locais. Preserve o trabalho em andamento.
2. Use o [índice por tarefa](docs/implementacao/README.md) ou vá direto à [gestão do plug_server](docs/features/gestao-plug-server/README.md) por ID. Leia **só a seção aplicável** da ficha e do contrato. As regras específicas da ficha valem para o assunto tratado.
3. Amplie a leitura se mudar uma fronteira de autoridade, dados, API ou persistência. Consulte histórico, plano completo e relatórios apenas para investigar uma decisão ou evidência. Não carregue o diretório inteiro.

## Regras globais

- Prevalecem as decisões v2 deste arquivo e de [persona-v2](.cursor/rules/persona_v2.mdc), seguidas de [objetivo](.cursor/rules/product_objective.mdc), [segurança](.cursor/rules/security.mdc) e do contrato específico. Em caso de divergência, confira a [decisão](docs/persona-v2/decisions.md) e sinalize a diferença entre o previsto e o implementado.
- `src/main.ts` inicia **persona-v2**. Um responsável administra personas, fontes, skills publicadas e tokens com concessões explícitas. [Legado](docs/implementacao/legado.md) só em `src/main-legacy.ts`. Separe credenciais, dados, contratos, migrações e caches. Substitua consumidores ativos antes de remover legado.
- O Hub encaminha e o agente executa na fonte comprovada. Sem SQL livre. Rascunho, descoberta e treinamento não autorizam execução. Revalide identidade, publicação, permissões e limites antes do envio e da entrega. Delegação e OAuth só reduzem acesso.
- Segredos entram pelo navegador. Logs e auditoria só guardam metadados permitidos. Preserve aprovação humana Client de efeitos, consumo único e registro durável. Resultado incerto exige consulta de estado, nunca reenvio.
- Use fixtures isoladas. Migrações aplicadas são imutáveis, explícitas e separadas do startup. Não use bancos operacionais em testes. DV2-017 permite testes e ajustes no [test-server](docs/implementacao/deploy.md) sem clientes, em modo production e configuração própria. [Aceite de clientes](docs/persona-v2/acceptance.md) segue separado e bloqueado. Dispensas DV2-015/016 não contam como aprovação.
- Trabalhe na branch atual. Sem criar branch, fazer commit, push ou release sem pedido explícito. Worktree do MCP só com `npm run worktree:add -- nome [ref]`. Outros projetos em `../plug_worktrees/<repositório>/<nome>`. Nunca aninhe clones ou worktrees no MCP.

## Entrega

Mudança funcional exige teste automatizado novo ou ampliado. Cada bug corrigido exige regressão específica. Atualize contrato, schema, instruções do runtime, ficha e regras afetadas. Execute os checks aplicáveis e informe escopo, resultados e pendências. Para mudanças apenas textuais, execute `npm run docs:check` e confira a formatação dos arquivos alterados. Consulte [evidência e regressão](.cursor/rules/testing.mdc#obrigação-de-evidência-em-revisões-e-melhorias).

## Regras sob demanda

- Código · [estrutura](.cursor/rules/project_structure.mdc), [arquitetura](.cursor/rules/architecture.mdc), [domínio](.cursor/rules/domain_layer.mdc), [stack](.cursor/rules/project_stack.mdc), [TypeScript](.cursor/rules/typescript.mdc), [padrões](.cursor/rules/coding_standards.mdc), [desempenho](.cursor/rules/performance.mdc).
- Interfaces · [catálogo](.cursor/rules/catalog.mdc), [MCP](.cursor/rules/mcp_protocol.mdc), [HTTP](.cursor/rules/express_api.mdc), [Hub](.cursor/rules/plug_server_client.mdc).
- Entrega · [Git](.cursor/rules/git_workflow.mdc), [formatação](.cursor/rules/lint_format.mdc), [documentação](.cursor/rules/changelog_and_docs.mdc), [governança](.cursor/rules/governance.mdc).
