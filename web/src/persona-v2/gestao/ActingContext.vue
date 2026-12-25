<script setup lang="ts">
import { managementRoleLabels } from "./next-action";
import type { ManagementRole } from "./types";

defineProps<{
  label: string;
  profile: "client" | "management";
  role?: ManagementRole;
  ownerName: string;
  actingName: string;
  additional: boolean;
}>();
</script>
<template>
  <p class="acting-context" role="status">
    <span v-if="profile === 'management'" class="acting-profile">{{
      managementRoleLabels[role ?? "none"]
    }}</span>
    {{ label }}
    <span v-if="additional" class="field-help"
      >A conta adicional não substitui o responsável {{ ownerName || actingName }}.</span
    >
  </p>
</template>
