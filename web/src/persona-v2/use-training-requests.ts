import { onScopeDispose, ref, watch } from "vue";
import type {
  InteractionErrorPage,
  TrainingGap,
} from "../../../src/domain/persona-v2/interaction-error-report";

type Report = InteractionErrorPage["items"][number];
type RequestSummary = Pick<Report, "id" | "skillId" | "createdAt"> & {
  gap: string;
  expired: boolean;
};
const gapLabels: Record<TrainingGap, string> = {
  metrica: "Métrica",
  relacionamento: "Relacionamento",
  regra: "Regra",
  modelo: "Modelo",
  outra: "Outra lacuna",
};

export function useTrainingRequests(
  props: { personaBase: string; api: <T>(url: string) => Promise<T> },
  run: (action: () => Promise<void>) => Promise<void>,
) {
  const requests = ref<RequestSummary[]>();
  const next = ref<string | null>(null);
  const selectedId = ref("");
  const synthesis = ref<Report["trainingRequest"]>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  function closeRequest() {
    generation++;
    clearTimeout(timer);
    selectedId.value = "";
    synthesis.value = undefined;
  }
  function clear() {
    closeRequest();
    requests.value = undefined;
    next.value = null;
  }
  watch(() => props.personaBase, clear, { flush: "sync" });
  onScopeDispose(clear);

  function endpoint() {
    return `${props.personaBase}/erros-interacao?kind=training_request`;
  }
  function remaining(item: Report) {
    const expires = Date.parse(item.createdAt) + 24 * 60 * 60 * 1000;
    return !item.textExpired && Number.isFinite(expires) ? expires - Date.now() : 0;
  }
  function assertRequest(
    item: Report | undefined,
  ): asserts item is Report & { trainingGap: TrainingGap } {
    if (!item?.trainingGap || !props.personaBase.endsWith(`/${item.personaId}`))
      throw new Error("Pedido indisponível para esta persona.");
  }
  function loadRequests(older = false) {
    return run(async () => {
      const cursor = older && next.value ? `&beforeId=${encodeURIComponent(next.value)}` : "";
      clear();
      const ticket = generation;
      const page = await props.api<InteractionErrorPage>(endpoint() + cursor);
      if (ticket !== generation) return;
      // Keep only the metadata of the current page. Recheck access before showing any text.
      requests.value = page.items.map((item) => {
        assertRequest(item);
        return {
          id: item.id,
          skillId: item.skillId,
          createdAt: item.createdAt,
          gap: gapLabels[item.trainingGap],
          expired: remaining(item) <= 0,
        };
      });
      next.value = page.nextCursor;
    });
  }
  function openRequest(id: string) {
    return run(async () => {
      closeRequest();
      const ticket = generation;
      try {
        const page = await props.api<InteractionErrorPage>(
          `${endpoint()}&reportId=${encodeURIComponent(id)}`,
        );
        if (ticket !== generation) return;
        const item = page.items[0];
        assertRequest(item);
        if (item.id !== id || page.items.length !== 1) throw new Error("Comprovante divergente.");
        selectedId.value = id;
        const ttl = remaining(item);
        const expire = () => {
          synthesis.value = undefined;
          const row = requests.value?.find((entry) => entry.id === id);
          if (row) row.expired = true;
        };
        if (ttl <= 0) return expire();
        if (!item.trainingRequest) throw new Error("Síntese indisponível.");
        const { intent, missing, acceptance } = item.trainingRequest;
        synthesis.value = { intent, missing, acceptance };
        timer = setTimeout(expire, ttl);
      } catch (error) {
        if (ticket === generation) clear();
        throw error;
      }
    });
  }
  return { requests, next, selectedId, synthesis, loadRequests, openRequest, closeRequest };
}
