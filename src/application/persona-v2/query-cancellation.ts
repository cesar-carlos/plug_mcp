import { randomUUID } from "node:crypto";
import { PersonaV2Error, type ConsumerIdentity } from "../../domain/persona-v2/model.js";
import type { CancellationDispatch } from "../../domain/ports/source-query.port.js";

const denied = () =>
  new PersonaV2Error(
    "CAPABILITY_UNAVAILABLE",
    "Consulta indisponível para cancelamento nesta instância. A ausência de confirmação não autoriza repetir a consulta.",
  );
const subject = (identity: ConsumerIdentity) =>
  JSON.stringify([
    identity.personaId,
    identity.personaVersion,
    identity.tokenId,
    identity.tokenVersion,
    identity.grant?.id,
    identity.grant?.expiresAt,
  ]);
interface Reservation {
  subject: string;
  sourceId: string;
  skillIds: string;
  until: number;
  started: boolean;
  claimed: boolean;
  dispatch?: CancellationDispatch;
}
export interface QueryControl {
  bind(dispatch: CancellationDispatch): () => void;
}
// Only direct, caller-reserved SELECTs have a control. No RPC id crosses the MCP boundary.
export class QueryCancellations {
  private readonly entries = new Map<string, Reservation>();
  reserve(
    identity: ConsumerIdentity,
    sourceId: string,
    skillIds: readonly string[],
  ): { consultaId: string; validadeSegundos: number } {
    const now = Date.now(),
      owner = subject(identity);
    let count = 0;
    for (const [id, item] of this.entries) {
      if (item.until <= now) this.entries.delete(id);
      else if (item.subject === owner) count++;
    }
    if (count >= 16 || this.entries.size >= 2048) throw denied();
    const consultaId = randomUUID();
    this.entries.set(consultaId, {
      subject: owner,
      sourceId,
      skillIds: JSON.stringify(skillIds),
      until: now + 30000,
      started: false,
      claimed: false,
    });
    return { consultaId, validadeSegundos: 30 };
  }
  async run<T>(
    identity: ConsumerIdentity,
    id: string,
    sourceId: string | undefined,
    skillIds: readonly string[] | undefined,
    action: (control: QueryControl) => Promise<T>,
  ): Promise<T> {
    const item = this.get(identity, id);
    if (item.started || item.sourceId !== sourceId || item.skillIds !== JSON.stringify(skillIds))
      throw denied();
    item.started = true;
    item.until = Date.now() + 60000;
    try {
      return await action({
        bind: (dispatch) => {
          if (this.get(identity, id) !== item || item.dispatch || item.claimed) throw denied();
          item.dispatch = dispatch;
          return () => {
            delete item.dispatch;
          };
        },
      });
    } finally {
      delete item.dispatch;
      this.entries.delete(id);
    }
  }
  private get(identity: ConsumerIdentity, id: string): Reservation {
    const item = this.entries.get(id);
    if (!item || item.until <= Date.now() || item.subject !== subject(identity)) throw denied();
    return item;
  }
  async cancel(
    identity: ConsumerIdentity,
    id: string,
  ): Promise<{ estado: "confirmado_pelo_agente" | "incerto"; reenvio: false }> {
    const item = this.get(identity, id);
    const dispatch = item.dispatch;
    if (!dispatch || item.claimed) throw denied();
    item.claimed = true;
    const check = () => {
      if (this.get(identity, id) !== item || item.dispatch !== dispatch) throw denied();
    };
    let attempted = false;
    try {
      const confirmed = await dispatch(() => {
        check();
        attempted = true;
        return Promise.resolve();
      });
      return { estado: confirmed ? "confirmado_pelo_agente" : "incerto", reenvio: false };
    } catch {
      if (!attempted) throw denied();
      return { estado: "incerto", reenvio: false };
    }
  }
}
