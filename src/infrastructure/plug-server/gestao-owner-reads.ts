import { z } from "zod";
import { PersonaV2Error } from "../../domain/persona-v2/model.js";

export const probes = {
  ping: "/ping",
  live: "/health/live",
  ready: "/health/ready",
  redis: "/health/redis",
  saude: "/health",
} as const;
const client = z.object({ id: z.uuid(), name: z.string().max(256), status: z.string().max(40) });
const approved = z.object({ clientId: z.uuid(), approvedAt: z.iso.datetime() });
const agentId = z.object({ agentId: z.uuid() });
const catalogAgent = agentId.extend({
  name: z.string().max(256),
  status: z.enum(["active", "inactive"]),
});
const agentDetail = catalogAgent.extend({
  profileVersion: z.int().nonnegative(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
const catalogQuery = z.strictObject({
  scope: z.literal("personal").optional(),
  search: z.string().trim().max(120).optional(),
  status: z.enum(["active", "inactive"]).optional(),
  page: z
    .string()
    .regex(/^[1-9][0-9]{0,5}$/)
    .transform(Number)
    .optional(),
  pageSize: z
    .string()
    .regex(/^(?:[1-9][0-9]?|100)$/)
    .transform(Number)
    .optional(),
});
const maxBytes = 256 * 1024;

export class GestaoOwnerReads {
  constructor(
    private readonly origin: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async probe(name: keyof typeof probes): Promise<{ available: boolean }> {
    const response = await this.get(probes[name]);
    await response.body?.cancel();
    return { available: response.ok };
  }

  clients(access: string): Promise<readonly z.infer<typeof client>[]> {
    return this.pages(access, "/me/clients", client);
  }

  async clientDetail(access: string, owner: string, id: string): Promise<z.infer<typeof client>> {
    const expected = z.uuid().parse(id);
    const payload = await this.json(await this.get("/me/clients/" + expected, access));
    const result = z
      .object({
        client: client.extend({
          role: z.literal("client"),
          userId: z.literal(owner),
          id: z.literal(expected),
        }),
      })
      .safeParse(payload);
    if (!result.success) throw new PersonaV2Error("AUTHORIZATION_DENIED", "Cliente indisponível.");
    return client.parse(result.data.client);
  }

  async installation(
    access: string,
    id: string,
  ): Promise<{ agentId: string; installationVersion: number }> {
    const expected = z.uuid().parse(id);
    const rows = await this.pages(
      access,
      "/me/agents",
      agentId.extend({ installationVersion: z.int().nonnegative() }),
      "agents",
    );
    const original = rows.filter((row) => row.agentId === expected);
    if (original.length !== 1 || !original[0])
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Agente indisponível.");
    const { installationVersion } = original[0];
    return { agentId: expected, installationVersion };
  }

  async agentDetail(access: string, id: string): Promise<z.infer<typeof agentDetail>> {
    const expected = z.uuid().parse(id);
    const owned = await this.pages(access, "/me/agents", agentId, "agents");
    if (!owned.some((item) => item.agentId === expected))
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Agente indisponível.");
    const payload = await this.json(
      await this.get("/agents/catalog/" + expected + "?scope=personal", access),
    );
    const result = z
      .object({ agent: agentDetail.extend({ agentId: z.literal(expected) }) })
      .safeParse(payload);
    if (!result.success) throw new PersonaV2Error("AUTHORIZATION_DENIED", "Agente indisponível.");
    return result.data.agent;
  }

  async approved(
    access: string,
    agentId: string,
  ): Promise<readonly { clientId: string; approved: true }[]> {
    const rows = await this.pages(
      access,
      `/me/agents/${z.uuid().parse(agentId)}/clients`,
      approved,
    );
    return rows.map(({ clientId }) => ({ clientId, approved: true }));
  }

  async catalog(
    access: string,
    rawQuery: unknown,
  ): Promise<{
    items: (z.infer<typeof catalogAgent> & { connectionObservedOnThisInstance: boolean })[];
    count: number;
    total: number;
    page: number;
    pageSize: number;
    scope: "personal";
  }> {
    const parsed = catalogQuery.safeParse(rawQuery);
    if (!parsed.success) throw new PersonaV2Error("INVALID_PLAN", "Filtros de catálogo inválidos.");
    const { search, status, page = 1, pageSize = 20 } = parsed.data;
    // Restrict even an administrator to personal rows. Never expose upstream totals.
    const owned = await this.pages(access, "/me/agents", agentId, "agents");
    const ids = new Set(owned.map((item) => item.agentId));
    const needle = search?.toLocaleLowerCase("pt-BR");
    const permitted = ids.size
      ? await this.pages(access, "/agents/catalog?scope=personal", catalogAgent, "agents")
      : [];
    const matching = permitted.filter(
      (item) =>
        ids.has(item.agentId) &&
        (!status || item.status === status) &&
        (!needle ||
          item.agentId.includes(needle) ||
          item.name.toLocaleLowerCase("pt-BR").includes(needle)),
    );
    const start = (page - 1) * pageSize;
    const selected = matching.slice(start, start + pageSize);
    const connected = selected.length
      ? await this.pages(access, "/agents?scope=personal", agentId, "agents")
      : [];
    const observed = new Set(connected.map((item) => item.agentId));
    const items = selected.map((item) => ({
      ...item,
      connectionObservedOnThisInstance: observed.has(item.agentId),
    }));
    return {
      items,
      count: items.length,
      total: matching.length,
      page,
      pageSize,
      scope: "personal" as const,
    };
  }

  private async json(response: Response): Promise<unknown> {
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new PersonaV2Error("CAPABILITY_UNAVAILABLE", "Consulta indisponível.");
    }
    const reader = response.body.getReader();
    let size = 0;
    const chunks: Uint8Array[] = [];
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (!(chunk.value instanceof Uint8Array)) {
        await reader.cancel();
        throw new PersonaV2Error("CAPABILITY_UNAVAILABLE", "Resposta inválida.");
      }
      size += chunk.value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new PersonaV2Error("CAPABILITY_UNAVAILABLE", "Resposta acima do limite.");
      }
      chunks.push(chunk.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  }
  private async pages<T>(
    access: string,
    path: string,
    entry: z.ZodType<T>,
    collection: "clients" | "agents" = "clients",
  ): Promise<T[]> {
    const result: T[] = [];
    let total: number | undefined;
    for (let page = 1; page <= 10; page++) {
      const payload = await this.json(
        await this.get(`${path}${path.includes("?") ? "&" : "?"}page=${page}&pageSize=50`, access),
      );
      const data = z
        .object({
          page: z.literal(page),
          pageSize: z.literal(50),
          count: z.int().min(0).max(50),
          total: z.int().nonnegative(),
        })
        .parse(payload);
      const rows = z
        .array(entry)
        .max(50)
        .parse((payload as Record<string, unknown>)[collection]);
      total ??= data.total;
      if (
        total > 500 ||
        total !== data.total ||
        rows.length !== data.count ||
        (!rows.length && total !== result.length)
      )
        break;
      result.push(...rows);
      if (result.length === total) return result;
      if (result.length > total) break;
    }
    throw new PersonaV2Error("CAPABILITY_UNAVAILABLE", "Listagem incompleta. Atualize a consulta.");
  }

  private get(path: string, access?: string): Promise<Response> {
    return this.fetchImpl(new URL("/api/v1" + path, this.origin), {
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: access
        ? { authorization: "Bearer " + access, accept: "application/json" }
        : { accept: "application/json" },
    });
  }
}
