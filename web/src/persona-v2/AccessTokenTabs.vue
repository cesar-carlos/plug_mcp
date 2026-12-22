<script setup lang="ts">
import {
  ACCESS_TOKEN_TABS,
  ACCESS_TOKEN_TAB_SECTIONS,
  type AccessTokenTab,
} from "./access-workspace";

defineProps<{
  selected: AccessTokenTab;
}>();
const emit = defineEmits<{
  select: [tab: AccessTokenTab, focus?: "tab"];
}>();

function move(event: KeyboardEvent, tab: AccessTokenTab) {
  if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
  const index = ACCESS_TOKEN_TABS.indexOf(tab);
  const length = ACCESS_TOKEN_TABS.length;
  const positions: Record<string, number> = {
    ArrowRight: (index + 1) % length,
    ArrowLeft: (index + length - 1) % length,
    Home: 0,
    End: length - 1,
  };
  const target = ACCESS_TOKEN_TABS[positions[event.key] ?? -1];
  if (target) {
    event.preventDefault();
    emit("select", target, "tab");
  }
}

const labels: Record<AccessTokenTab, string> = {
  list: "Tokens cadastrados",
  new: "Novo token",
  connect: "Copiar e usar token",
  chatgpt: "Conectar no ChatGPT",
  connections: "Conexões e delegação",
};
</script>
<template>
  <nav class="access-tabs" role="tablist" aria-label="Seções de tokens e conexões">
    <button
      v-for="tab in ACCESS_TOKEN_TABS"
      :id="`tab-${ACCESS_TOKEN_TAB_SECTIONS[tab]}`"
      :key="tab"
      type="button"
      role="tab"
      class="secondary"
      :aria-controls="ACCESS_TOKEN_TAB_SECTIONS[tab]"
      :tabindex="selected === tab ? 0 : -1"
      :aria-selected="selected === tab"
      @keydown="move($event, tab)"
      @click="emit('select', tab)"
    >
      {{ labels[tab] }}
    </button>
  </nav>
</template>
