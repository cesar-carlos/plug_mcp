import { computed, nextTick, onScopeDispose, ref, watch, type ComputedRef, type Ref } from "vue";
import { structureContentSchema } from "../../../src/domain/persona-v2/structure-content-schema";
import type { Content } from "./knowledge-model";
import type { ProfilePublication } from "./knowledge-model";
import type { CurationProposal } from "./curation-proposal";

export interface CurationPreview {
  confirmationHash: string;
  expiresAt: string;
  content: Content;
  patternRevision?: number;
  profileRevision?: number;
  changes: { kind: string; path: string }[];
}

export function useCurationReview(input: {
  physical?: { sourceBase: string; publication: ProfilePublication };
  api: <T>(url: string, body?: unknown) => Promise<T>;
  run: (action: () => Promise<void>) => Promise<void>;
  isLive: () => boolean;
  draftDirty: () => boolean;
  mayReview: () => boolean;
  confirmDiscard: () => Promise<boolean>;
  root: () => string;
  refresh: () => Promise<void>;
  message: Ref<string>;
  error: Ref<string>;
  emitUpdated: (resourceId: string) => void;
}): {
  selected: Ref<CurationProposal | undefined>;
  reason: Ref<string>;
  confirmed: Ref<boolean>;
  preview: Ref<CurationPreview | undefined>;
  dirty: ComputedRef<boolean>;
  select: (proposal?: CurationProposal) => Promise<void>;
  invalidate: () => void;
  review: () => Promise<void>;
  decide: (action: "incorporar" | "rejeitar") => Promise<void>;
} {
  const selected = ref<CurationProposal>();
  const confirmed = ref(false);
  const reason = ref("");
  const preview = ref<CurationPreview>();
  const dirty = computed(() => !!reason.value || confirmed.value);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  function invalidatePreview() {
    generation++;
    clearTimeout(timer);
    preview.value = undefined;
    confirmed.value = false;
  }
  function invalidate() {
    invalidatePreview();
    reason.value = "";
    selected.value = undefined;
  }
  watch(input.mayReview, invalidate, { flush: "sync" });
  watch(input.draftDirty, invalidatePreview, { flush: "sync" });
  onScopeDispose(invalidatePreview);
  async function select(proposal?: CurationProposal): Promise<void> {
    const version = generation;
    if ((reason.value || confirmed.value) && !(await input.confirmDiscard())) {
      return;
    }
    if (!input.isLive() || version !== generation) return;
    invalidate();
    selected.value = proposal;
    input.error.value = "";
    input.message.value = "";
  }
  async function review(): Promise<void> {
    if (selected.value?.state !== "pending" || input.draftDirty() || !input.mayReview()) {
      return;
    }
    const current = selected.value;
    await input.run(async () => {
      invalidatePreview();
      const version = generation;
      const data = await input.api<{
        confirmationHash: string;
        expiresAt: string;
        content: unknown;
        proposalVersion?: number;
        patternRevision?: number;
        profileRevision?: number;
        changes: { kind: string; path: string }[];
      }>(`${input.root()}/${current.id}/preview`, {});
      if (!input.isLive() || version !== generation) return;
      const revision = input.physical ? data.profileRevision : data.patternRevision;
      const ttl = Date.parse(data.expiresAt) - Date.now();
      if (
        !Number.isFinite(ttl) ||
        ttl <= 0 ||
        !Number.isInteger(revision) ||
        (!input.physical && data.proposalVersion !== current.version) ||
        !/^[a-f0-9]{64}$/.test(data.confirmationHash)
      ) {
        throw new Error("Prévia vencida ou divergente. Atualize as propostas e revise novamente.");
      }
      preview.value = { ...data, content: structureContentSchema.parse(data.content) };
      timer = setTimeout(() => {
        invalidatePreview();
        input.message.value = "Revisão expirada. Revise novamente.";
      }, ttl);
    });
  }
  async function decide(action: "incorporar" | "rejeitar"): Promise<void> {
    if (
      selected.value?.state !== "pending" ||
      !input.mayReview() ||
      !confirmed.value ||
      !reason.value.trim() ||
      input.draftDirty()
    ) {
      return;
    }
    const current = selected.value;
    const currentPreview = preview.value;
    let changed = "";
    await input.run(async () => {
      if (
        action === "incorporar" &&
        (!currentPreview || Date.parse(currentPreview.expiresAt) <= Date.now())
      ) {
        invalidatePreview();
        throw new Error("Revise o conteúdo exato antes de incorporar.");
      }
      const reasonText = reason.value.trim();
      const resourceId = "profileId" in current ? current.profileId : current.patternId;
      // Never reuse a confirmation after dispatch, even if the reply is lost.
      invalidate();
      const ticket = generation;
      const result = await input.api<{
        state: string;
        proposalId?: string;
        patternId?: string;
        profileId?: string;
        revision?: number;
        published?: boolean;
        semanticApproval?: boolean;
      }>(
        `${input.root()}/${current.id}/${action}`,
        action === "incorporar"
          ? { confirmationHash: currentPreview!.confirmationHash, reason: reasonText }
          : { expectedVersion: current.version, reason: reasonText },
      );
      if (!input.isLive() || ticket !== generation) return;
      const revision = input.physical
        ? currentPreview?.profileRevision
        : currentPreview?.patternRevision;
      const valid =
        action === "incorporar"
          ? result.state === "incorporated" &&
            result.proposalId === current.id &&
            (input.physical ? result.profileId : result.patternId) === resourceId &&
            result.revision === revision! + 1 &&
            result.published === false &&
            result.semanticApproval === false
          : result.state === "rejected" &&
            (!input.physical || (result.proposalId === current.id && result.published === false));
      if (!valid)
        throw new Error("Decisão sem confirmação. Confira a listagem antes de continuar.");
      input.message.value =
        action === "incorporar"
          ? `Proposta incorporada somente ao rascunho na revisão ${result.revision}. Teste o caso e confirme a prévia dessa revisão antes de publicar ${input.physical ? "o perfil" : "o padrão"}.`
          : "Proposta rejeitada. Conteúdo e publicações preservados.";
      if (action === "incorporar") {
        changed = resourceId;
      }
      await input.refresh();
    });
    await nextTick();
    if (input.isLive() && changed) {
      input.emitUpdated(changed);
    }
  }
  return { selected, reason, confirmed, preview, dirty, select, review, decide, invalidate };
}
