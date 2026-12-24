import type { McpServer, CallToolResult } from "@modelcontextprotocol/server";
import type { ConsumerIdentity } from "../../domain/persona-v2/model.js";
import {
  actionCatalogSchema,
  actionRequestSchema,
  consultarPedidosDeAcessoSchema,
  consultarComTentativaSchema,
  listarAgentesDaContaSchema,
  listarContasAutorizadasSchema,
  reenviarPedidoDeAcessoSchema,
  solicitarAcessoAgenteSchema,
  solicitarComTentativaSchema,
  reenviarComTentativaSchema,
} from "../../application/persona-v2/gestao/persona-tool-schemas.js";
import type { PersonaManagementAccess } from "../../application/persona-v2/gestao/persona-management.js";

export interface GestaoPersonaMcpSurface {
  resolve(identity: ConsumerIdentity): Promise<PersonaManagementAccess | null>;
}

export const registerGestaoPersonaTools = (
  server: McpServer,
  session: PersonaManagementAccess,
  run: (action: () => Promise<unknown>) => Promise<CallToolResult>,
  annotations: {
    readonly readOnlyHint: boolean;
    readonly destructiveHint: boolean;
    readonly idempotentHint: boolean;
    readonly openWorldHint: boolean;
  },
): void => {
  const discovered = new Set<string>(session.tools);
  const invoke = (name: string) => async (args: Record<string, unknown>) =>
    run(() => session.invoke(name, args));

  if (discovered.has("listar_acoes_autorizadas"))
    server.registerTool(
      "listar_acoes_autorizadas",
      {
        description:
          "Liste as ações concedidas nesta conta e agente. A revisão exige o navegador Client.",
        inputSchema: actionCatalogSchema,
        annotations,
      },
      invoke("listar_acoes_autorizadas"),
    );
  if (discovered.has("solicitar_revisao_acao"))
    server.registerTool(
      "solicitar_revisao_acao",
      {
        description:
          "Solicite revisão de uma ação pelo Client em Minhas contas. Use a chave listada e um attemptId UUID por intenção. Não execute, não repita e nunca peça credenciais.",
        inputSchema: actionRequestSchema,
        annotations: { ...annotations, readOnlyHint: false, idempotentHint: false },
      },
      invoke("solicitar_revisao_acao"),
    );
  if (discovered.has("consultar_solicitacao_acao"))
    server.registerTool(
      "consultar_solicitacao_acao",
      {
        description:
          "Consulte o recibo local da própria solicitação pelo attemptId original. O envio não comprova conclusão. Não repita.",
        inputSchema: actionRequestSchema,
        annotations,
      },
      invoke("consultar_solicitacao_acao"),
    );
  if (discovered.has("listar_contas_autorizadas")) {
    server.registerTool(
      "listar_contas_autorizadas",
      {
        description:
          "Contas Client com concessão vigente nesta persona. Não mistura contas nem amplia acesso.",
        inputSchema: listarContasAutorizadasSchema,
        annotations,
      },
      invoke("listar_contas_autorizadas"),
    );
  }
  if (discovered.has("listar_agentes_da_conta")) {
    server.registerTool(
      "listar_agentes_da_conta",
      {
        description:
          "Agentes da conta escolhida, filtrados pela concessão antes da paginação. Um recorte por conta.",
        inputSchema: listarAgentesDaContaSchema,
        annotations,
      },
      invoke("listar_agentes_da_conta"),
    );
  }
  if (discovered.has("consultar_pedidos_de_acesso")) {
    server.registerTool(
      "consultar_pedidos_de_acesso",
      {
        description:
          "Pedidos da conta autorizada. Pendência não autoriza novo envio. Para um ID novo, envie agentId e attemptId originais sem paginação.",
        inputSchema: session.isolated
          ? consultarPedidosDeAcessoSchema
          : consultarComTentativaSchema,
        annotations,
      },
      invoke("consultar_pedidos_de_acesso"),
    );
  }
  if (discovered.has("solicitar_acesso_agente")) {
    server.registerTool(
      "solicitar_acesso_agente",
      {
        description:
          "Pede acesso a um único agente da conta escolhida. Não envie credenciais. Confirme a conta. Use um attemptId UUID por intenção. Não repita após falha ou resultado incerto.",
        inputSchema: session.isolated ? solicitarAcessoAgenteSchema : solicitarComTentativaSchema,
        annotations: { ...annotations, readOnlyHint: false, idempotentHint: false },
      },
      invoke("solicitar_acesso_agente"),
    );
  }
  if (discovered.has("reenviar_pedido_de_acesso")) {
    server.registerTool(
      "reenviar_pedido_de_acesso",
      {
        description:
          "Reenvia o pedido pendente de um único agente. Use requestId e revisão do pedido atual e um novo attemptId UUID. Não repetir em caso de dúvida.",
        inputSchema: session.isolated ? reenviarPedidoDeAcessoSchema : reenviarComTentativaSchema,
        annotations: { ...annotations, readOnlyHint: false, idempotentHint: false },
      },
      invoke("reenviar_pedido_de_acesso"),
    );
  }
};
