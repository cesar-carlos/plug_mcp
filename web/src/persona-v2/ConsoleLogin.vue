<script setup lang="ts">
import { ref, watch } from "vue";
import UiIcon from "./UiIcon.vue";
import BrandLogo from "./BrandLogo.vue";
import ThemeSelect from "./ThemeSelect.vue";
import LoginArtwork from "./LoginArtwork.vue";
const props = defineProps<{ busy: boolean; error: string; message: string }>();
const revealed = ref(false);
watch(
  () => props.busy,
  () => {
    revealed.value = false;
  },
);
const email = defineModel<string>("email", { required: true });
const password = defineModel<string>("password", { required: true });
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
      <form class="login-form" @submit.prevent="emit('submit')">
        <h2>Boas-vindas</h2>
        <p>Entre com sua conta Client</p>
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
      </form>
    </div>
  </div>
</template>
