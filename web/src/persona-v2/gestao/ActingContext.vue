<script setup lang="ts">
defineProps<{
  label: string;
  profile: "client" | "management";
  ownerName: string;
  actingName: string;
  additional: boolean;
}>();
</script>
<template>
  <p class="acting-context" role="status">
    <span class="acting-profile">{{
      profile === "management" ? "Gestão do servidor" : "Cliente"
    }}</span>
    {{ label }}
    <span v-if="additional" class="field-help"
      >A conta adicional não substitui o responsável {{ ownerName || actingName }}.</span
    >
  </p>
</template>
