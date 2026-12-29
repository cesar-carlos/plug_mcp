import { computed, onScopeDispose, ref, watch, type ComputedRef, type Ref } from "vue";
import {
  knowledgeSearchStatus,
  type KnowledgeExplorerRun,
  type KnowledgeSearchMatch,
} from "./knowledge-explorer";

export interface KnowledgeSearchProps {
  call: <T>(tool: string, args: unknown) => Promise<T>;
  run: KnowledgeExplorerRun;
  invalidate: () => void;
  failEpoch: number;
}

export interface KnowledgeSearchEmit {
  (
    event: "feedback",
    match: KnowledgeSearchMatch,
    item: KnowledgeSearchMatch["items"][number],
  ): void;
  (event: "status", value: string): void;
}

interface PublishedMatch extends KnowledgeSearchMatch {
  purpose: string;
  sourceIds: string[];
  matchedTerms: string[];
  relevance?: number;
}

export interface KnowledgeSearchState {
  question: Ref<string>;
  matches: Ref<PublishedMatch[]>;
  tied: ComputedRef<boolean>;
  loading: Ref<boolean>;
  search: () => Promise<void>;
}

export function useKnowledgeSearch(
  props: KnowledgeSearchProps,
  emit: KnowledgeSearchEmit,
): KnowledgeSearchState {
  const question = ref("");
  const matches = ref<PublishedMatch[]>([]);
  const tied = computed(() => {
    const [first, second] = matches.value;
    return typeof first?.relevance === "number" && first.relevance === second?.relevance;
  });
  const loading = ref(false);
  let generation = 0;
  function reset(): void {
    generation++;
    matches.value = [];
    loading.value = false;
  }
  watch(
    question,
    () => {
      props.invalidate();
      reset();
      emit("status", "");
    },
    { flush: "sync" },
  );
  watch(() => props.failEpoch, reset, { flush: "sync" });
  onScopeDispose(reset);
  async function search(): Promise<void> {
    const pergunta = question.value.trim();
    if (!pergunta || loading.value) {
      return;
    }
    const version = ++generation;
    matches.value = [];
    loading.value = true;
    try {
      await props.run(async (current) => {
        if (generation !== version || !current()) {
          return;
        }
        const data = await props.call<{ matches: PublishedMatch[]; complete: boolean }>(
          "buscar_contexto",
          { pergunta },
        );
        if (generation !== version || !current()) {
          return;
        }
        matches.value = data.matches;
        emit("status", knowledgeSearchStatus(data.matches.length, data.complete));
      });
    } finally {
      if (generation === version) {
        loading.value = false;
      }
    }
  }
  return { question, matches, tied, loading, search };
}
