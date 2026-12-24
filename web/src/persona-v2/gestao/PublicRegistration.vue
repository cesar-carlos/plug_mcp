<script setup lang="ts">
import { ref, onMounted, watch } from "vue";
import type { LoginProfile } from "./types";
const props = defineProps<{ profile: LoginProfile }>();
const emit = defineEmits<{ close: [] }>();
interface Review {
  kind: string;
  name?: string;
  email?: string;
  owner?: string;
  state: string;
  nonce: string;
}
const action = ref(props.profile === "client" ? "client" : "user");
const review = ref<Review | null>(null);
const name = ref(""),
  lastName = ref(""),
  email = ref(""),
  ownerEmail = ref(""),
  password = ref(""),
  phone = ref(""),
  reason = ref("");
const busy = ref(false),
  message = ref(""),
  poll = ref(false),
  confirmed = ref(false);
const labels: Record<string, string> = {
  pending: "Pendente",
  unknown: "Sem confirmação",
  approved: "Aprovado",
  rejected: "Recusado",
  expired: "Expirado",
  blocked: "Bloqueado",
};
watch(action, () => {
  password.value = message.value = "";
  confirmed.value = false;
});
async function execute(fn: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  message.value = "";
  try {
    await fn();
  } catch {
    message.value = "Sem confirmação. Confira seus dados e o e-mail antes de tentar novamente.";
  } finally {
    busy.value = false;
    password.value = "";
    confirmed.value = false;
  }
}
async function post<T>(path: string, payload: unknown): Promise<T> {
  const response = await fetch("/api/publico/contas" + path, {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error();
  return (await response.json()) as T;
}
onMounted(() => {
  if (new URLSearchParams(window.location.search).has("revisao"))
    void execute(async () => {
      const data = await post<{ review: Review | null }>("/revisao", {});
      review.value = data.review;
      if (!review.value) message.value = "O link expirou. Abra novamente o e-mail.";
    });
});
function submit() {
  return execute(async () => {
    const a = action.value;
    const result = await post<{ state: string; poll?: boolean }>("", {
      action: a,
      email: email.value,
      ...(a === "recover" ? {} : { password: password.value }),
      ...(a === "client" || a === "retryClient" ? { ownerEmail: ownerEmail.value } : {}),
      ...(a === "client"
        ? { name: name.value, lastName: lastName.value, mobile: phone.value || undefined }
        : {}),
      ...(a === "user" ? { celular: phone.value || undefined } : {}),
    });
    poll.value = !!result.poll;
    message.value =
      result.state === "created"
        ? "Conta criada. Aguarde a análise do cadastro."
        : "Solicitação recebida. Se aplicável, você receberá um e-mail.";
  });
}
function check() {
  return execute(async () => {
    const data = await post<{ status: string }>("/situacao", {});
    message.value = labels[data.status] ?? "Sem confirmação";
  });
}
function decide(action: string) {
  if (!review.value?.nonce || !confirmed.value) return;
  const nonce = review.value.nonce;
  review.value = null;
  return execute(async () => {
    await post("/decidir", {
      action,
      nonce,
      confirmed: true,
      ...(action === "reset"
        ? { newPassword: password.value }
        : action === "reject"
          ? { reason: reason.value }
          : {}),
    });
    message.value =
      action === "reset" ? "Senha redefinida. Entre com a nova senha." : "Decisão registrada.";
  });
}
</script>
<template>
  <section class="login-form">
    <h2>{{ review ? "Revisar solicitação" : "Acesso à conta" }}</h2>
    <fieldset :disabled="busy">
      <template v-if="review">
        <p>
          {{
            review.kind === "client_password_recovery_review"
              ? "Recuperação de senha do Cliente"
              : review.kind === "client_registration_review"
                ? "Cadastro de Cliente"
                : "Cadastro de proprietário"
          }}
          · {{ labels[review.state] }}
        </p>
        <p>{{ review.name }} {{ review.email }}</p>
        <p v-if="review.owner">Proprietário {{ review.owner }}</p>
        <template v-if="review.nonce">
          <label v-if="review.kind === 'client_password_recovery_review'"
            >Nova senha<input
              v-model="password"
              type="password"
              autocomplete="new-password"
              minlength="8"
              maxlength="128"
          /></label>
          <label v-else
            >Motivo em caso de recusa (opcional)<input v-model="reason" maxlength="500"
          /></label>
          <label
            ><input v-model="confirmed" type="checkbox" /> Conferi a solicitação e quero concluir a
            ação.</label
          >
          <button
            v-if="review.kind === 'client_password_recovery_review'"
            :disabled="!confirmed || password.length < 8"
            @click="decide('reset')"
          >
            Redefinir senha
          </button>
          <template v-else
            ><button :disabled="!confirmed" @click="decide('approve')">Aprovar cadastro</button
            ><button :disabled="!confirmed" @click="decide('reject')">
              Recusar cadastro
            </button></template
          >
        </template>
      </template>
      <form v-else @submit.prevent="submit">
        <label
          >O que deseja fazer?<select v-model="action">
            <option value="client">Criar conta Cliente</option>
            <option value="user">Criar conta de proprietário</option>
            <option value="retryClient">Reenviar cadastro Cliente</option>
            <option value="retryUser">Reenviar cadastro de proprietário</option>
            <option value="recover">Recuperar senha de Cliente</option>
          </select></label
        >
        <label v-if="action === 'client' || action === 'retryClient'"
          >E-mail do proprietário<input v-model.trim="ownerEmail" type="email" required
        /></label>
        <label
          >Seu e-mail<input v-model.trim="email" type="email" autocomplete="email" required
        /></label>
        <template v-if="action === 'client'"
          ><label>Nome<input v-model.trim="name" maxlength="120" required /></label
          ><label>Sobrenome<input v-model.trim="lastName" maxlength="120" required /></label
        ></template>
        <label v-if="action === 'client' || action === 'user'"
          >Celular com DDD (opcional)<input v-model.trim="phone" type="tel"
        /></label>
        <label v-if="action !== 'recover'"
          >Senha (8 a 128 caracteres, com maiúscula e número)<input
            v-model="password"
            type="password"
            minlength="8"
            maxlength="128"
            autocomplete="new-password"
            required
        /></label>
        <button class="login-submit">Enviar solicitação</button>
        <button v-if="poll" type="button" @click="check">Consultar situação do cadastro</button>
      </form>
      <button type="button" class="secondary" @click="emit('close')">Voltar para entrar</button>
    </fieldset>
    <p role="status">{{ message }}</p>
  </section>
</template>
<style scoped>
fieldset,
form,
label {
  display: grid;
  gap: 0.5rem;
  min-width: 0;
}
fieldset {
  padding: 0;
  border: none;
}
p {
  overflow-wrap: anywhere;
}
</style>
