<script setup lang="ts">
import { RouterLink } from "vue-router";
</script>
<template>
  <span class="token-shortcuts">
    <RouterLink :to="{ name: 'tokens', query: { aba: 'usar' } }">Usar token existente</RouterLink>
    <RouterLink :to="{ name: 'tokens', query: { aba: 'novo' } }">Criar novo acesso</RouterLink>
  </span>
</template>
<style scoped>
.token-shortcuts {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem 1.25rem;
  margin-top: 0.5rem;
}
.token-shortcuts a {
  color: inherit;
  text-decoration: underline;
  font-weight: 600;
}
</style>
