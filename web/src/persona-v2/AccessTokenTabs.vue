<script setup lang="ts">
import { computed } from "vue";
import {
  ACCESS_TOKEN_TABS,
  ACCESS_TOKEN_TAB_SECTIONS,
  type AccessTokenTab,
} from "./access-workspace";

const props = defineProps<{
  selected: AccessTokenTab;
  hideOAuth?: boolean;
}>();
const tabs = computed(() =>
  ACCESS_TOKEN_TABS.filter((tab) => !props.hideOAuth || tab !== "chatgpt"),
);
const emit = defineEmits<{
  select: [tab: AccessTokenTab, focus?: "tab"];
}>();

function move(event: KeyboardEvent, tab: AccessTokenTab) {
  if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
  const index = tabs.value.indexOf(tab);
  const length = tabs.value.length;
  const positions: Record<string, number> = {
    ArrowRight: (index + 1) % length,
    ArrowLeft: (index + length - 1) % length,
    Home: 0,
    End: length - 1,
  };
  const target = tabs.value[positions[event.key] ?? -1];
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
      v-for="tab in tabs"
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
