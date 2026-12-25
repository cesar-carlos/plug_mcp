<script setup lang="ts">
import CopyableId from "./CopyableId.vue";

import { managementRoleLabels } from "./next-action";
import type { ActorStatus, GestaoSession } from "./types";
const statusLabels: Record<ActorStatus, string> = {
  active: "Ativa",
  pending: "Pendente",
  rejected: "Recusada",
  blocked: "Bloqueada",
  unknown: "Não confirmada",
};
defineProps<{ session: GestaoSession | null; profile: "client" | "management" }>();
</script>
<template>
  <section class="gestao-workspace" aria-labelledby="profile-title">
    <h3 id="profile-title">Meu perfil</h3>
    <p v-if="!session" class="empty-context">Entre para ver o perfil desta sessão.</p>
    <template v-else>
      <p v-if="session.actor.displayName || session.actor.emailMasked">
        <strong
          v-if="
            session.actor.displayName !== session.actor.emailMasked &&
            !(profile === 'management' && session.actor.displayName === 'Gestão')
          "
          >{{ session.actor.displayName }}</strong
        >
        <span class="field-help">{{ session.actor.emailMasked }}</span>
      </p>
      <dl class="profile-info">
        <div>
          <dt>Perfil</dt>
          <dd>
            {{ profile === "management" ? managementRoleLabels[session.actor.role] : "Cliente" }}
          </dd>
        </div>
        <div>
          <dt>Situação da conta</dt>
          <dd>{{ statusLabels[session.actor.status] }}</dd>
        </div>
      </dl>
      <p v-if="profile === 'management' && session.actor.role === 'owner'" class="field-help">
        Você pode gerenciar seus próprios recursos. O diretório global, a auditoria e a gestão de
        dispositivos de outros clientes exigem uma conta de administrador do Hub. Se o papel mudou,
        saia e entre novamente.
      </p>
      <p
        v-else-if="
          profile === 'management' &&
          session.actor.role === 'admin' &&
          !session.capabilities?.includes('F09')
        "
        class="notice"
      >
        A administração global está indisponível nesta sessão. Confira as permissões no Hub.
      </p>
      <CopyableId :value="session.actor.id" label="Identificador da conta" />
    </template>
  </section>
</template>
<style scoped>
.profile-info {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem 2rem;
  margin: 0;
}
dt {
  color: var(--muted);
  font-size: 0.875rem;
}
dd {
  font-weight: 600;
  margin: 0.2rem 0 0;
}
p {
  margin: 0;
  overflow-wrap: anywhere;
}
strong {
  margin-right: 0.5rem;
}
</style>
