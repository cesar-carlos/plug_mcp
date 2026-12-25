<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from "vue";
import type { SessionAccount } from "./types";

type Invitation = {
  id: string;
  persona: string;
  personaId: string;
  clientId: string;
  agentId: string;
  name: string;
  purpose: string;
  environment: string;
  dialect: string;
  expiresAt: string;
  role: "owner" | "source";
  ready: boolean;
  database?: string;
  review?: string;
  similar?: Array<{ id: string; name: string; environment: string; purpose: string }>;
};
const props = defineProps<{
  accounts: readonly SessionAccount[];
  api: <T>(url: string, body?: unknown) => Promise<T>;
  run: (action: () => Promise<void>) => Promise<void>;
  busy: boolean;
}>();
const endpoint = "/api/admin/contas/contribuicoes";
const rows = ref<Invitation[]>([]);
const selected = ref("");
const notice = ref("");
let generation = 0;
let timer: number | undefined;
function clear() {
  generation++;
  window.clearTimeout(timer);
  selected.value = "";
  rows.value = [];
  notice.value = "";
}
watch(() => props.accounts, clear);
onBeforeUnmount(clear);

function refresh() {
  clear();
  const version = generation;
  void props.run(async () => {
    const result = await props.api<{ items: Invitation[] }>(endpoint);
    if (generation !== version) return;
    rows.value = result.items;
    if (!rows.value.length) {
      notice.value = "Nenhuma conexão pendente para a conta de entrada.";
      return;
    }
    const expiry = Math.min(...rows.value.map((row) => Date.parse(row.expiresAt)));
    timer = window.setTimeout(
      () => {
        clear();
        notice.value = "Prazo encerrado. Consulte as solicitações novamente.";
      },
      Math.max(0, expiry - Date.now()),
    );
  });
}
function submit(row: Invitation, event: Event) {
  const form = event.currentTarget as HTMLFormElement;
  const formData = new FormData(form);
  const discard = (event as SubmitEvent).submitter?.getAttribute("name") === "discard";
  const cmd = discard
    ? { step: "discard" }
    : row.role === "owner"
      ? { step: "confirm", review: row.review }
      : {
          step: "authorize",
          email: formData.get("email"),
          password: formData.get("password"),
          clientToken: formData.get("clientToken"),
        };
  form.reset();
  clear();
  const version = generation;
  void props.run(async () => {
    const result = await props.api<{ sourceId?: string }>(endpoint, {
      id: row.id,
      confirmed: true,
      ...cmd,
    });
    if (generation !== version) return;
    notice.value = discard
      ? "Solicitação descartada."
      : result.sourceId
        ? "Base cadastrada. Confira a fonte " + result.sourceId + " em Bases."
        : "Prévia enviada. Mantenha esta sessão ativa até a confirmação do responsável.";
  });
}
</script>
<template>
  <section class="gestao-workspace" aria-labelledby="contributions-heading">
    <h3 id="contributions-heading">Conexões entre contas</h3>
    <p>
      Para cadastrar uma base solicitada pela IA, cada titular entra como Cliente no próprio
      navegador. Aqui vale a conta de entrada, mesmo que você tenha selecionado outra conta.
    </p>
    <button type="button" class="secondary" :disabled="busy" @click="refresh">
      Conferir solicitações de conexão
    </button>
    <p v-if="notice" role="status">{{ notice }}</p>
    <article v-for="row in rows" :key="row.id" class="access-card">
      <h4>{{ row.name }} · {{ row.environment }}</h4>
      <p>Persona {{ row.persona }} · {{ row.personaId }}</p>
      <p>Conta da base {{ row.clientId }} · Agente {{ row.agentId }}</p>
      <p>
        {{ row.dialect }} · {{ row.purpose }} · Válida até
        {{ new Date(row.expiresAt).toLocaleString("pt-BR") }}
      </p>
      <p v-if="row.role === 'owner' && !row.ready">
        Aguardando o titular da fonte. Após a autorização, confira as solicitações novamente.
      </p>
      <p v-if="row.role === 'source' && row.ready">
        Aguardando a confirmação do responsável. Sair da sessão descarta a prévia.
      </p>
      <template v-if="row.role === 'owner' && row.ready">
        <p>
          Banco verificado <strong>{{ row.database }}</strong>. Nenhuma permissão de consulta será
          concedida automaticamente.
        </p>
        <template v-if="row.similar?.length">
          <h5>Cadastros semelhantes</h5>
          <ul>
            <li v-for="source in row.similar" :key="source.id">
              {{ source.name }} · {{ source.environment }} · {{ source.purpose }} · {{ source.id }}
            </li>
          </ul>
        </template>
      </template>
      <button v-if="selected !== row.id" type="button" :disabled="busy" @click="selected = row.id">
        Revisar solicitação
      </button>
      <form v-else autocomplete="off" @submit.prevent="submit(row, $event)">
        <template v-if="row.role === 'source' && !row.ready">
          <p>
            Informe as credenciais desta conta e o token técnico da base. O responsável verá somente
            a prévia.
          </p>
          <label
            >E-mail da conta da base<input
              type="email"
              name="email"
              required
              maxlength="320"
              autocomplete="off"
          /></label>
          <label
            >Senha da conta da base<input
              type="password"
              name="password"
              required
              maxlength="1024"
              autocomplete="off"
          /></label>
          <label
            >Token técnico da base<input
              type="password"
              name="clientToken"
              required
              maxlength="8192"
              autocomplete="off"
          /></label>
          <label
            ><input type="checkbox" required />Autorizo o armazenamento cifrado destas credenciais
            para conectar esta base à persona indicada.</label
          >
          <button :disabled="busy">Verificar e autorizar a conexão</button>
        </template>
        <template v-if="row.role === 'owner' && row.ready && row.review">
          <label
            ><input type="checkbox" required />Conferi a conta, o agente e a base da persona.</label
          >
          <button :disabled="busy">Confirmar cadastro da base</button>
        </template>
        <button type="submit" name="discard" formnovalidate class="secondary" :disabled="busy">
          Descartar solicitação
        </button>
        <button type="button" class="secondary" :disabled="busy" @click="selected = ''">
          Voltar
        </button>
      </form>
    </article>
  </section>
</template>
