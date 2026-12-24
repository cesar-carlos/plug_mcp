# I03 — cobertura, atualização e retorno (isolado)

Worktree: `plug_worktrees/plug_mcp/gestao-i03`. Porta **5408**. Pin
`HUB_CONTRACT_REF` `5229675a25cc617c493d533e8d43a87e73dee715` intacto.

Comando: `npm run test:gestao-i03`

I03 reconcilia contratos, mapa e evidências **documentadas** dos módulos
isolados (`gestao-f01`…`gestao-f10`, `gestao-integrate`). Não funde esses
worktrees. Não é primeira entrega funcional. Não é aceite integral da matriz
V*. Produção permanece no-op (`PRODUCTION_GESTAO_HOOKS = {}`, sem
`/management/*`).

Skip ≠ pass. Testes desta suíte não se somam às suítes F/I02.

Atualização e retorno (V21) ficam **skip**: imagem CI e expansão online em
duas versões ausentes neste recorte. O gancho `i03Coverage` ligar/desligar
é ensaio local, não V21.

DV2-017 continua só destino de teste. Integração não autoriza publicação nem
clientes.
