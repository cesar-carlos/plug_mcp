# Índice de implementação

Para uma correção, escolha a linha pelo sintoma ou pela área alterada. Cada ficha liga as regras específicas ao contrato, ao código de entrada e a um teste ou verificador. Consulte as [regras globais](../../AGENTS.md) uma vez por tarefa.

**Gestão do plug_server** · [F01–F10, contas, permissões, OAuth administrativo e integrações](../features/gestao-plug-server/README.md). Atalhos para [diagnóstico F04](../features/gestao-plug-server/f04.md), [ações F07](../features/gestao-plug-server/f07.md), [SQL F08](../features/gestao-plug-server/f08.md) e [administração global F09](../features/gestao-plug-server/f09.md).

## Console e acesso

- [Console, navegação, acessibilidade e layout](console.md) · `PersonaConsole.vue`
- [Personas, bases, identidade e exclusão](fontes.md) · `source-registration.ts`
- [Emissão, edição, rotação e delegação de tokens](tokens.md) · `delegated-tokens.ts`
- [OAuth da persona, consentimento e setups de fonte](oauth.md) · `oauth.ts`
- [Rascunhos, casos e publicação de skills](catalogo.md) · `catalog.ts`

## Conhecimento e respostas da IA

- [Plano paralelo IA01 a IA08](../features/qualidade-ia/README.md) · [Avaliação](../features/qualidade-ia/ia01.md) · [Busca inteligente](../features/qualidade-ia/ia02.md)
- [Inspeção, ERP, perfis físicos e relações](estrutura.md) · `schema-inspection.ts`
- [Propostas, busca, grafo e histórico compartilhado](curadoria.md) · `knowledge-curation.ts`
- [Biblioteca, templates, datasets e DDL](biblioteca.md) · `knowledge-library.ts`
- [Orientação da IA, recortes, tópicos e avaliação](treinamento.md) · `runtime-instructions.ts`
- [Falhas MCP, supportId, logs e relatos de interação](diagnostico.md) · `interaction-error-report.ts`

## Dados e execução

- [SELECT, dialetos, recortes, paginação e limites](consultas.md) · `source-query.ts`
- [Cache de consultas, Redis e singleflight](cache.md) · `query-reuse.ts`
- [Cruzamentos e dependências entre fontes](cruzamentos.md) · `federation.ts`
- [Operações SQL, DML, aprovação e comprovantes](operacoes.md) · `sql-operations.ts`
- [Integrações externas REST e MCP remoto](externas.md) · `external-integrations.ts`
- [Anexos JSON, binários e download](anexos.md) · `attachments.ts`
- [Geração de relatórios PDF](pdf.md) · `pdf-reports.ts`

## Infraestrutura e distribuição

- [Worker, revisão, retenção, outbox e cofre](worker.md) · `worker-loop.ts`
- [Plugin privado e clientes ChatGPT](plugin.md) · `package-chatgpt-plugin.ts`
- [Deploy de teste, migrações online e CI](deploy.md) · `deploy-persona-test.mjs`
- [Publicação por operador, SSH e fixtures privadas](operador.md) · `run-persona-ssh-publication.ts`
- [Cadeia MCP, Hub e agente nos três motores](homologacao.md) · `run-persona-chain-homologation.ps1`
- [Manutenção da entrada legada explícita](legado.md) · `main-legacy.ts`

## Como limitar a leitura

- Ao mudar apenas o foco de um botão, use a ficha do console, o componente e o teste de navegação. Ao mudar quem pode clicar, inclua a autorização da ação.
- Para localizar uma ficha sem carregar o índice todo, filtre a área com `rg -i "oauth|token" docs/implementacao/README.md`. Para uma tarefa numerada use `rg -i "F08" docs/features/gestao-plug-server/README.md`.
- Para contratos longos, liste os títulos com `rg -n "^#{2,3} " docs/persona-v2/console.md`. Leia do título escolhido até o próximo do mesmo nível. Para ver apenas o início da ficha, use `Get-Content -Encoding utf8 docs/implementacao/fontes.md -TotalCount 6`.
- No PowerShell, o exemplo abaixo retorna só as regras de cancelamento de uma consulta. Para outro tema, mude o caminho e o início do título.

```powershell
$texto = Get-Content -Raw -Encoding utf8 docs/features/gestao-plug-server/f08.md
[regex]::Match($texto, '(?ms)^## R017 .*?(?=^## |\z)').Value
```

- Para erros, registre o sintoma, a camada responsável e a regressão. Escolha os [testes](../../.cursor/rules/testing.mdc) pelo impacto. Ao delegar, envie o caminho da ficha, objetivo, limites da mudança, arquivos compartilhados e cenário de aceite.
- Se mudar apenas textos ou regras de projeto, siga a [validação documental](../README.md#validação-automática). Para decidir prioridades, consulte o [plano](../persona-v2/remaining-plan.md#qualidade-das-respostas-da-ia). Para revisar uma alegação de entrega, confira a [evidência](../persona-v2/validation.md) da revisão.

## Manutenção deste índice

Mantenha uma linha por tema. Atualize a seção existente quando o comportamento mudar. Coloque decisões e regressões específicas na ficha, procedimentos no contrato e resultados datados no índice de evidências. Use links Markdown relativos para código e testes, verificados por `npm run docs:check`. Reserve o arquivo global para obrigações que se aplicam a qualquer tarefa.
