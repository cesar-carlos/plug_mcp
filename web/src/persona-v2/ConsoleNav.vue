<script setup lang="ts">
import { RouterLink } from "vue-router";
import { ref } from "vue";
import UiIcon from "./UiIcon.vue";
import BrandLogo from "./BrandLogo.vue";
import { consoleAreas, consoleGroups, type ConsoleArea } from "./navigation";

const props = defineProps<{
  area: ConsoleArea;
  nextStepArea?: ConsoleArea;
  busy: boolean;
  expanded: boolean;
}>();
const emit = defineEmits<{ toggle: []; logout: [] }>();
const menuButton = ref<HTMLButtonElement>();
function closeWithEscape(event: KeyboardEvent): void {
  if (!props.expanded || !menuButton.value?.getClientRects().length) return;
  event.preventDefault();
  event.stopPropagation();
  emit("toggle");
  menuButton.value.focus();
}
</script>
<template>
  <nav aria-label="Áreas do console" class="console-navigation" @keydown.esc="closeWithEscape">
    <BrandLogo />
    <button
      ref="menuButton"
      class="mobile-menu secondary"
      type="button"
      aria-label="Menu"
      :aria-expanded="expanded"
      aria-controls="console-menu"
      @click="emit('toggle')"
    >
      <UiIcon :name="expanded ? 'close' : 'menu'" />
      <span class="mobile-area">{{ consoleAreas.find((item) => item.id === area)?.label }}</span>
    </button>
    <div id="console-menu" class="console-menu" :class="{ expanded }">
      <div v-for="group in consoleGroups" :key="group.label" class="navigation-group">
        <p class="navigation-group-title">{{ group.label }}</p>
        <RouterLink
          v-for="id in group.areas"
          :key="id"
          :to="{ name: id }"
          :aria-current="area === id ? 'page' : undefined"
          :class="{ 'nav-next-step': nextStepArea === id }"
          ><UiIcon :name="id" />{{ consoleAreas.find((item) => item.id === id)?.label
          }}<span
            v-if="nextStepArea === id"
            class="nav-indicator"
            aria-hidden="true"
            title="Próximo passo"
          ></span
        ></RouterLink>
      </div>
      <button type="button" class="navigation-logout" :disabled="busy" @click="emit('logout')">
        <UiIcon name="logout" />Sair
      </button>
    </div>
  </nav>
</template>
