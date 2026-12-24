import type { CryptoPort } from "../domain/ports/crypto.port.js";
import { PersonaV2Error, type ConsumerIdentity } from "../domain/persona-v2/model.js";
import type { GestaoSourceSetupBinding } from "../application/persona-v2/gestao/source-setup-binding.js";
import type {
  GestaoSourceSetupResult,
  GestaoSourceSetupStart,
} from "../application/persona-v2/setup.js";
import type { PersonaSetup } from "../domain/ports/persona-security.port.js";
import { setupSourceSchema } from "../application/persona-v2/setup.js";

const SETUP_TTL_MS = 15 * 60 * 1000;

export interface IsolatedGestaoSetupOwner {
  readonly clientId: string;
  readonly active: boolean;
}

export interface IsolatedGestaoSourceSetupsInput {
  readonly crypto: CryptoPort;
  readonly now: () => Date;
  readonly origin: string;
  readonly loginOwner: (email: string, password: string) => Promise<IsolatedGestaoSetupOwner>;
  readonly ownerClientId: (personaId: string) => Promise<string | null>;
}

interface StoredSetup {
  readonly value: PersonaSetup;
  readonly resultRef: string;
}

/**
 * Isolated `/app/setup/:code` store. One-time, bound target, no production write.
 */
export class IsolatedGestaoSourceSetups {
  private readonly byHash = new Map<string, StoredSetup>();
  private readonly results = new Map<
    string,
    { status: GestaoSourceSetupResult["status"]; sourceId: string | null }
  >();

  constructor(private readonly input: IsolatedGestaoSourceSetupsInput) {}

  visible(
    _identity: ConsumerIdentity,
    permission:
      "gerenciar_fontes" | "gerenciar_tokens" | "gerenciar_integracoes" = "gerenciar_fontes",
  ): Promise<boolean> {
    return Promise.resolve(permission === "gerenciar_fontes");
  }

  startSourceCreate(
    identity: ConsumerIdentity,
    approvedAccess?: GestaoSourceSetupBinding,
  ): GestaoSourceSetupStart {
    return this.create(identity, approvedAccess);
  }

  inspectResult(resultRef: string, grantedIds: readonly string[] = []): GestaoSourceSetupResult {
    const row = this.results.get(resultRef);
    if (!row) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Resultado de cadastro indisponível.");
    }
    return {
      resultRef,
      status: row.status,
      sourceId: row.sourceId,
      granted: row.sourceId !== null && grantedIds.includes(row.sourceId),
    };
  }

  start(): Promise<GestaoSourceSetupStart> {
    return Promise.reject(
      new PersonaV2Error(
        "CAPABILITY_UNAVAILABLE",
        "Rotação de fonte não está ligada neste isolado.",
      ),
    );
  }

  startIntegration(): Promise<GestaoSourceSetupStart> {
    return Promise.reject(
      new PersonaV2Error(
        "CAPABILITY_UNAVAILABLE",
        "Cadastro de integração não está ligado neste isolado.",
      ),
    );
  }

  inspect(code: string): Promise<PersonaSetup> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(code)) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Setup inválido.");
    }
    const stored = this.byHash.get(this.input.crypto.sha256Hex(code));
    if (!stored || stored.value.consumedAt || stored.value.expiresAt <= this.input.now()) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Setup expirou ou já foi usado.");
    }
    return Promise.resolve(stored.value);
  }

  async complete(
    code: string,
    csrf: string,
    credentials: { email: string; password: string },
    raw: unknown,
  ): Promise<{ completed: true; sourceId: string; credentialsReturned: false }> {
    const value = await this.inspect(code);
    if (!/^[A-Za-z0-9_-]{43}$/.test(csrf) || this.input.crypto.sha256Hex(csrf) !== value.csrfHash) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "CSRF inválido.");
    }
    const owner = await this.input.loginOwner(credentials.email, credentials.password);
    if (!owner.active) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Responsável ou delegação divergente.");
    }
    const expectedOwner = await this.input.ownerClientId(value.identity.personaId);
    if (expectedOwner !== owner.clientId) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Responsável ou delegação divergente.");
    }
    const fields = setupSourceSchema.safeParse(raw);
    if (value.approvedAccess) {
      const agentId =
        fields.success && typeof fields.data.agentId === "string"
          ? fields.data.agentId
          : value.approvedAccess.agentId;
      if (agentId !== value.approvedAccess.agentId) {
        throw new PersonaV2Error("AUTHORIZATION_DENIED", "O alvo do setup não pode ser trocado.");
      }
    } else if (!fields.success) {
      throw new PersonaV2Error("INVALID_PLAN", "Dados da base incompletos.");
    }
    const hash = this.input.crypto.sha256Hex(code);
    const stored = this.byHash.get(hash);
    if (!stored || stored.value.consumedAt) {
      throw new PersonaV2Error("AUTHORIZATION_DENIED", "Setup expirou ou já foi usado.");
    }
    const sourceId = this.input.crypto.randomId();
    this.byHash.set(hash, {
      ...stored,
      value: { ...stored.value, consumedAt: this.input.now() },
    });
    this.results.set(stored.resultRef, { status: "committed", sourceId });
    return { completed: true, sourceId, credentialsReturned: false };
  }

  private create(
    identity: ConsumerIdentity,
    approvedAccess?: GestaoSourceSetupBinding,
  ): GestaoSourceSetupStart {
    const code = this.input.crypto.randomToken(32);
    const csrf = this.input.crypto.randomToken(32);
    const resultRef = this.input.crypto.randomId();
    const value: PersonaSetup = {
      hash: this.input.crypto.sha256Hex(code),
      csrfHash: this.input.crypto.sha256Hex(csrf),
      identity,
      delegationVersion: 1,
      purpose: "source_create",
      resultRef,
      ...(approvedAccess ? { approvedAccess } : {}),
      expiresAt: new Date(this.input.now().getTime() + SETUP_TTL_MS),
      consumedAt: null,
    };
    this.byHash.set(value.hash, { value, resultRef });
    this.results.set(resultRef, { status: "pending", sourceId: null });
    return {
      url: `${this.input.origin}/app/setup/${code}#${csrf}`,
      expiresAt: value.expiresAt.toISOString(),
      purpose: "source_create",
      requiresOwnerLogin: true,
      oneTime: true,
      resultRef,
    };
  }
}
