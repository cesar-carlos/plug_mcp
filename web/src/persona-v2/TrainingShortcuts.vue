<script setup lang="ts">
defineProps<{
  label: string;
  sections: ReadonlyArray<readonly [string, string]>;
}>();
function jumpTo(id: string) {
  const target = document.getElementById("training-" + id);
  if (target?.tagName === "SUMMARY" && target.parentElement instanceof HTMLDetailsElement) {
    target.parentElement.open = true;
  }
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "start" });
}
</script>

<template>
  <div class="training-jumps" role="group" :aria-label="label">
    <button
      v-for="[id, title] in sections"
      :key="id"
      type="button"
      :aria-controls="'training-' + id"
      @click="jumpTo(id)"
    >
      {{ title }}
    </button>
  </div>
</template>
