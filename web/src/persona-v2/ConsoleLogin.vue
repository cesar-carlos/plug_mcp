<script setup lang="ts">
import { ref, watch } from "vue";
import { RouterLink } from "vue-router";
import UiIcon from "./UiIcon.vue";
import BrandLogo from "./BrandLogo.vue";
import ThemeSelect from "./ThemeSelect.vue";
import LoginArtwork from "./LoginArtwork.vue";
import PublicRegistration from "./gestao/PublicRegistration.vue";
import type { LoginProfile } from "./gestao/types";
const props = defineProps<{
  busy: boolean;
  error: string;
  message: string;
  managementAvailable: boolean;
}>();
const revealed = ref(false);
const signup = ref(
  typeof window !== "undefined" && new URLSearchParams(window.location.search).has("revisao"),
);
watch(
  () => props.busy,
  () => {
    revealed.value = false;
  },
);
const email = defineModel<string>("email", { required: true });
const password = defineModel<string>("password", { required: true });
const profile = defineModel<LoginProfile>("profile", { required: true });
const emit = defineEmits<{ submit: [] }>();
</script>
<template>
  <div class="login-view">
    <div class="login-hero">
      <BrandLogo />
      <div class="hero-center">
        <LoginArtwork />
        <p>Conecte suas bases.<br /><span>Treine suas personas.</span></p>
      </div>
    </div>
    <div class="login-content">
      <ThemeSelect />
      <PublicRegistration
        v-if="managementAvailable && signup"
        :profile="profile"
        @close="signup = false"
      />
      <form v-else class="login-form" @submit.prevent="emit('submit')">
        <h2>Boas-vindas</h2>
        <fieldset
          v-if="managementAvailable || profile === 'management'"
          class="login-profile"
          :disabled="busy"
        >
          <legend>Perfil de entrada</legend>
          <label class="login-profile-option">
            <input v-model="profile" type="radio" name="login-profile" value="client" />
            <span
              ><strong>Cliente</strong
              ><span class="field-help">Conta Client, personas e bases</span></span
            >
          </label>
          <label class="login-profile-option">
            <input v-model="profile" type="radio" name="login-profile" value="management" />
            <span
              ><strong>Gestão do servidor</strong
              ><span class="field-help">Conta User, sem Client ou persona</span></span
            >
          </label>
        </fieldset>
        <p>
          {{
            profile === "management"
              ? "Entre com sua conta User do Hub. A administração global exige o papel de administrador no Hub."
              : "Entre com sua conta Client"
          }}
        </p>
        <p v-if="error" role="alert" class="error area-error" tabindex="-1">{{ error }}</p>
        <p v-if="message" role="status" class="notice">{{ message }}</p>
        <label
          >E-mail<span class="login-field"
            ><UiIcon name="mail" /><input
              v-model="email"
              type="email"
              autocomplete="username"
              placeholder="nome@empresa.com"
              required /></span
        ></label>
        <div class="password-field">
          <label
            >Senha<span class="login-field"
              ><UiIcon name="lock" /><input
                v-model="password"
                :type="revealed ? 'text' : 'password'"
                autocomplete="current-password"
                placeholder="Digite sua senha"
                required /></span
          ></label>
          <button
            type="button"
            class="reveal-password"
            :aria-label="revealed ? 'Ocultar senha' : 'Mostrar senha'"
            :disabled="busy"
            @click="revealed = !revealed"
          >
            <UiIcon :name="revealed ? 'hidden' : 'eye'" />
          </button>
        </div>
        <button class="login-submit" :disabled="busy">
          {{ busy ? "Entrando…" : "Entrar" }}<UiIcon name="arrow" />
        </button>
        <p v-if="managementAvailable" class="login-public-links">
          <button type="button" class="secondary" :disabled="busy" @click="signup = true">
            Criar conta ou recuperar acesso
          </button>
          <RouterLink to="/revisao-acesso">Abrir revisão recebida por e-mail</RouterLink>
        </p>
        <p class="field-help">
          Informe credenciais apenas nesta página. Não compartilhe senhas ou códigos em conversas.
        </p>
      </form>
    </div>
  </div>
</template>
