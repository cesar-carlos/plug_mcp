import type { Readable, Writable } from "node:stream";
import { z } from "zod";
import { personaEvaluationManifestSchema } from "../../tests/evaluation/persona-v2-contract.js";
import { controllerRecords, fixtureReceiptSchema } from "./transport.js";

const request = z.strictObject({
  caseId: z.string().regex(/^[a-z0-9_-]{1,80}$/),
  trial: z.int().min(1).max(10),
  completedTurns: z.literal(1).optional(),
});
type Attempt = Readonly<{ caseId: string; trial: number }>;
export interface FixtureController {
  issue(attempt: Attempt): Promise<unknown>;
  revoke(attempt: Attempt): Promise<boolean>;
  cleanup(attempt: Attempt): Promise<void>;
}

/** Serve the isolated child on its fd 3 and stdin only. The operator owns all fixture effects. */
export async function serveFixtureController(
  signals: Readable,
  input: Writable,
  manifest: unknown,
  fixture: FixtureController,
): Promise<void> {
  let active: Attempt | undefined;
  let revoked = false;
  async function release() {
    const previous = active;
    active = undefined;
    if (previous) await fixture.cleanup(previous);
  }
  async function send(value: unknown) {
    const line = JSON.stringify(value) + "\n";
    if (Buffer.byteLength(line) > 64 * 1024 || !input.writable) throw new Error();
    await new Promise<void>((resolve, reject) => {
      input.write(line, (error) => (error ? reject(error) : resolve()));
    });
  }
  input.once("error", () => signals.destroy(new Error("Fixture input closed")));
  try {
    try {
      const {
        cases,
        trials = 1,
        datasetAuthorization,
      } = personaEvaluationManifestSchema.parse(manifest);
      if (
        datasetAuthorization !== "synthetic" ||
        new Set(cases.map((c) => c.id)).size !== cases.length
      )
        throw new Error();
      let index = 0;
      for await (const raw of controllerRecords(signals)) {
        const event = request.parse(raw);
        if (event.completedTurns === 1) {
          if (
            !active ||
            revoked ||
            event.caseId !== "res_revogada" ||
            event.caseId !== active.caseId ||
            event.trial !== active.trial ||
            !cases[Math.floor((index - 1) / trials)]?.followUps?.[0]?.expected.behavior
              ?.requireTokenRevocation
          )
            throw new Error();
          revoked = true;
          if ((await fixture.revoke(active)) !== true) throw new Error();
          await send({ ...event, revoked: true });
          continue;
        }
        if (
          event.caseId !== cases[Math.floor(index / trials)]?.id ||
          event.trial !== 1 + (index % trials)
        )
          throw new Error();
        await release();
        active = Object.freeze({ caseId: event.caseId, trial: event.trial });
        revoked = false;
        index++;
        const receipt = fixtureReceiptSchema.parse(await fixture.issue(active));
        await send({ ...active, receipt });
      }
      if (index !== cases.length * trials) throw new Error();
    } finally {
      try {
        await release();
      } finally {
        signals.destroy();
        input.end();
      }
    }
  } catch {
    // Hook exceptions and schema diagnostics may contain the private receipt or token.
    throw new Error("Fixture controller failed");
  }
}
