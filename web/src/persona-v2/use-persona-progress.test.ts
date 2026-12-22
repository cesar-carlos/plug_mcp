import { effectScope, ref } from "vue";
import { expect, it } from "vitest";
import type { PersonaProgress } from "../../../src/domain/persona-v2/console";
import { usePersonaProgress } from "./use-persona-progress";

it.each(["sucesso", "erro"])(
  "ignora %s de uma leitura anterior após trocar de persona",
  async (outcome) => {
    const scope = effectScope();
    const base = ref("/anterior");
    const current: PersonaProgress = {
      checkedAt: "2026-10-01T00:00:00.000Z",
      currentAvailabilityVerified: false,
      steps: [],
      lastQueryAt: null,
    };
    let finish!: (value: PersonaProgress) => void;
    let fail!: (error: Error) => void;
    const pending = new Promise<PersonaProgress>((resolve, reject) => {
      finish = resolve;
      fail = reject;
    });
    const api = async <T>(url: string) =>
      (url === "/anterior/progresso" ? await pending : current) as T;
    const guide = scope.run(() => usePersonaProgress(api, base))!;
    try {
      const previous = guide.load();
      guide.reset();
      base.value = "/atual";
      await guide.load();
      expect(guide.progress.value).toEqual(current);
      if (outcome === "erro") fail(new Error("Falha anterior"));
      else finish({ ...current, checkedAt: "2026-09-01T00:00:00.000Z" });
      await previous;
      expect(guide.progress.value).toEqual(current);
      expect(guide.loading.value).toBe(false);
      expect(guide.error.value).toBe("");
    } finally {
      scope.stop();
    }
  },
);
