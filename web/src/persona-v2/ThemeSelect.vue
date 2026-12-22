<script setup lang="ts">
import { setTheme, themePreference } from "./use-theme";
import UiIcon from "./UiIcon.vue";
function change(event: Event): void {
  const value = (event.target as HTMLSelectElement).value;
  if (value === "system" || value === "light" || value === "dark") {
    setTheme(value);
  }
}
</script>
<template>
  <label class="theme-select"
    ><UiIcon name="theme" /><span class="sr-only">Aparência</span>
    <select :value="themePreference" @change="change">
      <option value="system">Sistema</option>
      <option value="light">Claro</option>
      <option value="dark">Escuro</option>
    </select>
  </label>
</template>
