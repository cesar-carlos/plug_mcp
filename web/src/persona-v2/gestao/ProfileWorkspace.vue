<script setup lang="ts">
import CopyableId from "./CopyableId.vue";

import type { GestaoSession } from "./types";
defineProps<{ session: GestaoSession | null; profile: "client" | "management" }>();
</script>
<template>
  <section class="gestao-workspace" aria-labelledby="profile-title">
    <h3 id="profile-title">Meu perfil</h3>
    <p v-if="!session" class="empty-context">Entre para ver o perfil desta sessão.</p>
    <template v-else>
      <p>
        {{ session.actor.displayName }}
        <span class="field-help">{{ session.actor.emailMasked }}</span>
      </p>
      <p>
        Situação: {{ session.actor.status }}. Papel confirmado:
        {{ profile === "management" ? session.actor.role : "cliente" }}.
      </p>
      <CopyableId :value="session.actor.id" label="Identificador da conta" />
    </template>
  </section>
</template>
