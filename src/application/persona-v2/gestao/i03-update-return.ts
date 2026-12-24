import type { GestaoUpdateReturnReport } from "../../../domain/persona-v2/gestao/cobertura.js";

const SKIP_REASON =
  "Imagem CI e expansão online em duas versões ausentes no isolado 5408. I03 não inicia migração no startup, não publica e DV2-017 não autoriza clientes. Combinações hub anterior/MCP novo, retorno compatível e restore de backup exigem destino de teste dedicado.";

const skipCombination = (name: string): GestaoUpdateReturnReport["combinations"][number] => ({
  name,
  status: "skip",
  reason: SKIP_REASON,
});

export const I03_UPDATE_RETURN: GestaoUpdateReturnReport = {
  rehearsed: false,
  verdict: "skip",
  reason: SKIP_REASON,
  combinations: [
    skipCombination("hub_previous_mcp_new"),
    skipCombination("hub_new_mcp_previous"),
    skipCombination("both_new"),
    skipCombination("compatible_return_after_writes"),
    skipCombination("server_vs_worker"),
    skipCombination("backup_restore_disposable"),
  ],
  localHookRehearsal: "isolated_enable_disable",
};

export const i03UpdateReturnReport = (): GestaoUpdateReturnReport => I03_UPDATE_RETURN;
