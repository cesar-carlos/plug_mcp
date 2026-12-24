/**
 * Coordinated pause points for Q01 races.
 * V05: after expired selection, at decision.
 * V04: before send.
 * V22: before delivery.
 */
export const GESTAO_Q01_BARRIERS = [
  "afterExpiredSelection",
  "beforeSend",
  "atDecision",
  "beforeDelivery",
] as const;

export type GestaoQ01BarrierName = (typeof GESTAO_Q01_BARRIERS)[number];

interface BarrierState {
  enabled: boolean;
  waiters: (() => void)[];
}

const empty = (): BarrierState => ({ enabled: false, waiters: [] });

export class GestaoQ01Barriers {
  private readonly states = new Map<GestaoQ01BarrierName, BarrierState>(
    GESTAO_Q01_BARRIERS.map((name) => [name, empty()]),
  );

  enable(name: GestaoQ01BarrierName): void {
    this.state(name).enabled = true;
  }

  disable(name: GestaoQ01BarrierName): void {
    const state = this.state(name);
    state.enabled = false;
    this.release(name);
  }

  isEnabled(name: GestaoQ01BarrierName): boolean {
    return this.state(name).enabled;
  }

  waitingCount(name: GestaoQ01BarrierName): number {
    return this.state(name).waiters.length;
  }

  async hold(name: GestaoQ01BarrierName): Promise<void> {
    const state = this.state(name);
    if (!state.enabled) {
      return;
    }
    await new Promise<void>((resolve) => {
      state.waiters.push(resolve);
    });
  }

  release(name: GestaoQ01BarrierName): void {
    const state = this.state(name);
    const waiters = state.waiters.splice(0, state.waiters.length);
    for (const resume of waiters) {
      resume();
    }
  }

  reset(): void {
    for (const name of GESTAO_Q01_BARRIERS) {
      this.disable(name);
    }
  }

  private state(name: GestaoQ01BarrierName): BarrierState {
    const current = this.states.get(name);
    if (!current) {
      throw new Error(`Barreira Q01 desconhecida: ${name}`);
    }
    return current;
  }
}
