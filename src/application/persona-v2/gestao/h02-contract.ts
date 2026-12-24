/**
 * H02 access-cycle v1 as consumed by M03. Mirrors
 * plug_server `src/application/management/h02_contract.v1.ts`.
 * P00 `GestaoPedido` / `GestaoDecisao` / `GestaoComprovante` remain the MCP shapes.
 * If the hub worktree diverges, contratos.md and P00 win.
 * Typed `decide` and the in-memory cycle close CAS locally. Legacy hub REST
 * (H016/H017/H059/H060) does not consume those fields today — sending
 * attemptId + publicRef/expectedRevision is not V05 on pin REST. I01 must
 * not claim V05 on legacy HTTP until the hub route reads the body.
 */
import type {
  GestaoComprovante,
  GestaoDecisao,
  GestaoPedido,
  GestaoPedidoAcao,
  GestaoPedidoEstado,
  GestaoPublicLinkView,
  GestaoRequestSets,
} from "../../../domain/persona-v2/gestao/acesso.js";

export const H02_CONTRACT_VERSION = "h02.access-cycle.v1" as const;

export type H02PedidoEstado = GestaoPedidoEstado;
export type H02PedidoAcao = GestaoPedidoAcao;
export type H02PedidoV1 = GestaoPedido;
export type H02DecisaoV1 = GestaoDecisao;
export type H02ComprovanteV1 = GestaoComprovante;
export type H02ComprovanteEstado = GestaoComprovante["estado"];
export type H02RequestSetsV1 = GestaoRequestSets;
export type H02PublicLinkViewV1 = GestaoPublicLinkView;

export const emptyH02RequestSets = (): H02RequestSetsV1 => ({
  requested: [],
  alreadyApproved: [],
  newRequests: [],
  reopened: [],
  debounced: [],
});
