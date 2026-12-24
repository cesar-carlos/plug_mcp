import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  hasApprovedAccessBinding,
  iniciarCadastroFonteSchema,
} from "../../../src/application/persona-v2/gestao/persona-tool-schemas.js";
import {
  revalidateApprovedAccess,
  validateApprovedAccessBinding,
} from "../../../src/application/persona-v2/gestao/source-setup-binding.js";
import { PersonaV2Error } from "../../../src/domain/persona-v2/model.js";

describe("T01 source setup binding", () => {
  it("accepts the previous empty call and requires the three fields together", () => {
    expect(iniciarCadastroFonteSchema.parse({})).toEqual({});
    expect(hasApprovedAccessBinding({})).toBe(false);
    const requestId = randomUUID();
    const agentId = randomUUID();
    const parsed = iniciarCadastroFonteSchema.parse({
      requestId,
      accountRef: "acct_filial_sul_opaque01",
      agentId,
    });
    expect(hasApprovedAccessBinding(parsed)).toBe(true);
    expect(() => iniciarCadastroFonteSchema.parse({ requestId })).toThrow();
    expect(() => iniciarCadastroFonteSchema.parse({ requestId, extra: true })).toThrow();
  });

  it("validates an approved pair on the server and refuses a pending or missing one", async () => {
    const requestId = randomUUID();
    const agentId = randomUUID();
    const clientId = randomUUID();
    const accountRef = "acct_filial_sul_opaque01";
    const approved = await validateApprovedAccessBinding(
      { requestId, accountRef, agentId },
      {
        async readApproved() {
          return {
            requestId,
            roundId: randomUUID(),
            revision: 2,
            clientId,
            agentId,
            estado: "approved",
            accountRef,
          };
        },
      },
    );
    expect(approved).toEqual({
      requestId,
      accountRef,
      agentId,
      clientId,
      revision: 2,
    });

    await expect(
      validateApprovedAccessBinding(
        { requestId, accountRef, agentId },
        {
          async readApproved() {
            return {
              requestId,
              roundId: randomUUID(),
              revision: 2,
              clientId,
              agentId,
              estado: "pending",
              accountRef,
            };
          },
        },
      ),
    ).rejects.toBeInstanceOf(PersonaV2Error);

    await expect(
      validateApprovedAccessBinding(
        { requestId, accountRef },
        {
          async readApproved() {
            return null;
          },
        },
      ),
    ).rejects.toBeInstanceOf(PersonaV2Error);
  });
});

it("V06 revalida o pedido, a conta, o agente e a revisão antes da escrita", async () => {
  const bound = {
    requestId: randomUUID(),
    agentId: randomUUID(),
    accountRef: "acct_filial_sul_opaque01",
    clientId: randomUUID(),
    revision: 1,
  };
  const current = { ...bound, roundId: randomUUID(), estado: "approved" as const };
  await revalidateApprovedAccess(bound, { readApproved: async () => current });
  for (const delta of [
    { accountRef: "acct_filial_norte_opaque02" },
    { clientId: randomUUID() },
    { agentId: randomUUID() },
    { revision: 2 },
    { requestId: randomUUID() },
    { estado: "pending" as const },
  ]) {
    await expect(
      revalidateApprovedAccess(bound, { readApproved: async () => ({ ...current, ...delta }) }),
    ).rejects.toBeInstanceOf(PersonaV2Error);
  }
  await expect(revalidateApprovedAccess(bound, undefined)).rejects.toBeInstanceOf(PersonaV2Error);
});

it("não reaproveita a decisão se mudar a rodada ou a concessão local sob a mesma versão do token", async () => {
  const request = { requestId: randomUUID(), agentId: randomUUID(), accountRef: randomUUID() };
  const item = {
    ...request,
    localGrantId: randomUUID(),
    roundId: randomUUID(),
    revision: 1,
    estado: "approved",
    clientId: randomUUID(),
  };
  const bound = await validateApprovedAccessBinding(request, { readApproved: async () => item });
  expect(bound).toMatchObject({ localGrantId: item.localGrantId, roundId: item.roundId });
  for (const delta of [{ roundId: randomUUID() }, { localGrantId: randomUUID() }]) {
    await expect(
      revalidateApprovedAccess(bound, { readApproved: async () => ({ ...item, ...delta }) }),
    ).rejects.toMatchObject({ code: "STALE_AUTHORIZATION" });
  }
});
