<script setup lang="ts">
import UiIcon from "./UiIcon.vue";
</script>
<template>
  <details class="console-help">
    <summary><UiIcon name="help" />Ajuda: entenda os termos</summary>
    <dl>
      <dt>Persona</dt>
      <dd>Assistente com uma especialidade, fontes e conhecimentos próprios.</dd>
      <dt>Base ou fonte</dt>
      <dd>Conexão com os dados que a persona poderá usar.</dd>
      <dt>Skill</dt>
      <dd>Consulta ou operação ensinada à persona, com regras e limites definidos.</dd>
      <dt>Rascunho e publicação</dt>
      <dd>
        Salvar guarda a edição. Publicar disponibiliza uma versão revisada, que ainda precisa de
        permissão para ser usada.
      </dd>
      <dt>Token e concessão</dt>
      <dd>
        O token é uma chave de acesso. As concessões definem exatamente quais fontes e skills essa
        chave pode usar.
      </dd>
    </dl>
  </details>
</template>
