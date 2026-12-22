import { computed, onScopeDispose, ref, type Ref } from "vue";
import type { PersonaProgress } from "../../../src/domain/persona-v2/console";

export function progressDestination(area: string) {
  return area === "sources" ? { name: area, query: { abrir: "cadastro" } } : { name: area };
}

export const progressStateLabels: Record<string, string> = {
  pendente: "Pendente",
  disponivel: "Disponível",
  concluido: "Concluído",
  bloqueado: "Bloqueado",
  nao_aplicavel: "Não aplicável",
};

/**
 * Busca e expõe o roteiro (`/progresso`) de uma persona. Compartilhado entre o
 * painel completo (Visão geral) e o aviso resumido visível em outras áreas,
 * para não duplicar a leitura do estado do servidor em dois lugares.
 */
export function usePersonaProgress(
  api: <T>(url: string, body?: unknown) => Promise<T>,
  base: Ref<string>,
) {
  const progress = ref<PersonaProgress>();
  const loading = ref(false);
  const error = ref("");
  let live = true;
  let generation = 0;
  onScopeDispose(() => {
    live = false;
  });
  const nextStep = computed(() =>
    progress.value?.steps.find(
      (step) => step.state !== "concluido" && step.state !== "nao_aplicavel",
    ),
  );
  const pendingCount = computed(
    () =>
      progress.value?.steps.filter(
        (step) => step.state !== "concluido" && step.state !== "nao_aplicavel",
      ).length ?? 0,
  );
  async function load(): Promise<void> {
    if (loading.value) return;
    const current = ++generation;
    loading.value = true;
    error.value = "";
    try {
      const result = await api<PersonaProgress>(`${base.value}/progresso`);
      if (live && current === generation) progress.value = result;
    } catch (cause) {
      if (!live || current !== generation) return;
      progress.value = undefined;
      error.value = cause instanceof Error ? cause.message : "Não foi possível conferir o roteiro.";
    } finally {
      if (live && current === generation) loading.value = false;
    }
  }
  function reset(): void {
    generation++;
    loading.value = false;
    progress.value = undefined;
    error.value = "";
  }
  return { progress, loading, error, nextStep, pendingCount, load, reset };
}
