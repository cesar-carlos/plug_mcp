<script setup lang="ts">
import UiIcon from "./UiIcon.vue";
import type { Persona } from "./model";
import PersonaCreateForm from "./PersonaCreateForm.vue";

defineProps<{
  active: boolean;
  matches: readonly Persona[];
  selectedId: string;
  hasPersonas: boolean;
  busy: boolean;
  invalidField: (field: string) => boolean;
}>();
const open = defineModel<boolean>("open", { required: true });
const name = defineModel<string>("name", { required: true });
const specialty = defineModel<string>("specialty", { required: true });
const instructions = defineModel<string>("instructions", { required: true });
const emit = defineEmits<{
  submit: [];
  select: [id: string];
  icon: [file: File | undefined];
}>();
</script>
<template>
  <div v-show="active" class="directory">
    <div v-if="!hasPersonas && !open" class="empty-personas">
      <UiIcon name="personas" />
      <h3>Crie sua primeira persona</h3>
      <p>Defina um nome e uma especialidade. Você pode conectar as bases depois.</p>
    </div>
    <details
      class="new-persona"
      :open="open"
      @toggle="open = ($event.target as HTMLDetailsElement).open"
    >
      <summary><UiIcon :name="open ? 'close' : 'plus'" />Criar uma persona</summary>
      <PersonaCreateForm
        v-model:name="name"
        v-model:specialty="specialty"
        v-model:instructions="instructions"
        :busy="busy"
        :invalid-field="invalidField"
        @submit="emit('submit')"
        @icon="emit('icon', $event)"
      />
    </details>
    <template v-if="hasPersonas">
      <slot />
      <ul class="persona-grid" aria-label="Personas cadastradas">
        <li v-for="item in matches" :key="item.id">
          <button
            type="button"
            class="persona-card"
            :aria-current="item.id === selectedId ? 'true' : undefined"
            :disabled="busy"
            @click="emit('select', item.id)"
          >
            <span class="card-head">
              <span class="monogram" aria-hidden="true">{{
                item.name.trim().slice(0, 1).toLocaleUpperCase("pt-BR")
              }}</span>
              <span class="persona-status" :class="{ suspended: !item.active }">{{
                item.active ? "Ativa" : "Suspensa"
              }}</span>
            </span>
            <strong>{{ item.name }}</strong>
            <span class="specialty">{{ item.specialty }}</span>
            <span class="open-persona">Abrir persona<UiIcon name="arrow" /></span>
          </button>
        </li>
      </ul>
    </template>
  </div>
</template>
