<script setup lang="ts">
import { ref, watch } from "vue";
import type { GestaoJson } from "./adapter";
import type { LoginProfile } from "./types";
const props = defineProps<{ api: GestaoJson; profile: LoginProfile; csrf: string }>();
const emit = defineEmits<{ changedPassword: [] }>();
const currentPassword = ref(""),
  newPassword = ref(""),
  phone = ref(""),
  name = ref(""),
  lastName = ref(""),
  message = ref(""),
  mode = ref("phone");
const busy = ref(false),
  confirmed = ref(false),
  photo = ref<HTMLInputElement>();
function reset() {
  currentPassword.value = newPassword.value = "";
  confirmed.value = false;
  if (photo.value) photo.value.value = "";
}
watch(mode, () => {
  reset();
  message.value = "";
});
async function save() {
  if (!confirmed.value || busy.value) return;
  const base = props.profile === "client" ? "/api/admin/perfil" : "/api/gestao/perfil";
  busy.value = true;
  message.value = "";
  try {
    if (mode.value === "password") {
      await props.api(base + "/senha", {
        confirmed: true,
        currentPassword: currentPassword.value,
        newPassword: newPassword.value,
      });
      emit("changedPassword");
    } else if (mode.value === "photo") {
      const file = photo.value?.files?.[0];
      if (!file || file.size > 2097152) {
        message.value = "Use uma imagem de até 2 MB.";
        return;
      }
      const upload = new FormData();
      upload.set("thumbnail", file);
      const response = await fetch(base + "/foto", {
        method: "POST",
        redirect: "error",
        body: upload,
        headers: { "X-CSRF-Token": props.csrf },
      });
      if (!response.ok) throw new Error();
    } else {
      const data =
        mode.value === "remove"
          ? { thumbnailUrl: null }
          : mode.value === "name"
            ? { name: name.value, lastName: lastName.value }
            : {
                [props.profile === "client" ? "mobile" : "celular"]:
                  mode.value === "clear" ? null : phone.value,
              };
      await props.api(base, { confirmed: true, ...data });
    }
    message.value = "Alteração salva.";
  } catch {
    message.value = "Alteração sem confirmação. Confira o perfil antes de tentar novamente.";
  } finally {
    reset();
    busy.value = false;
  }
}
</script>
<template>
  <details class="access-card">
    <summary>Editar meu perfil e senha</summary>
    <form @submit.prevent="save">
      <fieldset :disabled="busy" class="access-card">
        <p v-if="profile === 'client'">As alterações se aplicam ao Cliente que iniciou a sessão.</p>
        <label
          >Alteração<select v-model="mode">
            <option value="phone">Alterar celular</option>
            <option value="clear">Remover celular</option>
            <option value="password">Trocar senha e sair</option>
            <template v-if="profile === 'client'"
              ><option value="name">Alterar nome</option>
              <option value="photo">Enviar foto</option>
              <option value="remove">Remover foto</option></template
            >
          </select></label
        >
        <label v-if="mode === 'phone'"
          >Celular com DDD<input v-model.trim="phone" type="tel" required
        /></label>
        <template v-if="mode === 'name'"
          ><label>Nome<input v-model.trim="name" required maxlength="120" /></label
          ><label>Sobrenome<input v-model.trim="lastName" required maxlength="120" /></label
        ></template>
        <template v-if="mode === 'password'"
          ><label
            >Senha atual<input
              v-model="currentPassword"
              type="password"
              required
              autocomplete="current-password" /></label
          ><label
            >Nova senha com maiúscula e número<input
              v-model="newPassword"
              type="password"
              required
              minlength="8"
              maxlength="128"
              autocomplete="new-password" /></label
        ></template>
        <label v-if="mode === 'photo'"
          >Imagem PNG, JPG, GIF ou WebP de até 2 MB<input
            ref="photo"
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            required
        /></label>
        <label
          ><input v-model="confirmed" type="checkbox" required /> Confirmo a alteração no meu
          perfil.</label
        >
        <button :disabled="!confirmed">Salvar alteração</button>
        <p role="status">{{ message }}</p>
      </fieldset>
    </form>
  </details>
</template>
