import type { GestaoFonteCadastroStore } from "../../../domain/ports/gestao-fonte.port.js";
import type {
  PersonaRepositoryPort,
  PersonaTransaction,
} from "../../../domain/ports/persona-v2.port.js";
import { PersonaV2Error } from "../../../domain/persona-v2/model.js";

type Store = GestaoFonteCadastroStore;

/**
 * Each operation borrows a transaction only while executing local queries.
 * Login, access checks and metadata discovery run between these calls.
 */
export const createPostgresGestaoCadastroStore = (
  repository: Pick<PersonaRepositoryPort, "transaction">,
): Store => {
  const run = <T>(
    personaId: string,
    action: (store: Store, tx: PersonaTransaction) => Promise<T>,
  ): Promise<T> =>
    repository.transaction({ personaIds: [personaId], tokenIds: [] }, async (tx) => {
      if (!tx.gestaoFonte)
        throw new PersonaV2Error(
          "CAPABILITY_UNAVAILABLE",
          "Persistência de cadastro indisponível.",
        );
      return action(tx.gestaoFonte, tx);
    });
  return {
    savePreview: (input) => run(input.personaId, (store) => store.savePreview(input)),
    saveVerifiedPreview: (preview, update) =>
      run(preview.personaId, async (store, tx) => {
        const persona = await tx.findPersona(preview.personaId);
        if (
          !persona?.active ||
          persona.ownerId !== preview.ownerId ||
          update.personaId !== preview.personaId ||
          update.attemptId !== preview.attemptId ||
          update.state !== "preview"
        ) {
          throw new PersonaV2Error("AUTHORIZATION_DENIED", "Prévia inválida para esta tentativa.");
        }
        await store.savePreview(preview);
        return store.updateAttempt(update);
      }),
    preview: (id, personaId) => run(personaId, (store) => store.preview(id, personaId)),
    consumePreview: (id, personaId, now) =>
      run(personaId, (store) => store.consumePreview(id, personaId, now)),
    cancelPreview: (id, personaId, now) =>
      run(personaId, (store) => store.cancelPreview(id, personaId, now)),
    saveSourceClient: (value) => run(value.personaId, (store) => store.saveSourceClient(value)),
    sourceClient: (personaId, id) => run(personaId, (store) => store.sourceClient(personaId, id)),
    deleteSourceClient: (personaId, id) =>
      run(personaId, (store) => store.deleteSourceClient(personaId, id)),
    recordAttempt: (value) => run(value.personaId, (store) => store.recordAttempt(value)),
    attempt: (personaId, id) => run(personaId, (store) => store.attempt(personaId, id)),
    updateAttempt: (value) => run(value.personaId, (store) => store.updateAttempt(value)),
    listAttempts: (personaId, ownerId) =>
      run(personaId, (store) => store.listAttempts(personaId, ownerId)),
    peekPreviewSecrets: (id, personaId) =>
      run(personaId, (store) => store.peekPreviewSecrets(id, personaId)),
    takePreviewSecrets: (id, personaId) =>
      run(personaId, (store) => store.takePreviewSecrets(id, personaId)),
    commitRegistration: (input) => run(input.personaId, (store) => store.commitRegistration(input)),
  };
};
