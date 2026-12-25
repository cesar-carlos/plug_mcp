<script setup lang="ts">
const paths = {
  personas:
    "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M17 3.5a4 4 0 0 1 0 7.2M18 15.3a4 4 0 0 1 4 4V21",
  overview: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  sources:
    "M20 5.5c0 4.5-16 4.5-16 0s16-4.5 16 0ZM4 5.5v13c0 4.5 16 4.5 16 0v-13M4 12c0 4.5 16 4.5 16 0",
  integrations:
    "M8 12l4 4M4 20l3-3M10 10l4-4 4 4-4 4M16 4l2-2M20 8l2-2M6 11l7 7-1 1a5 5 0 0 1-7-7z",
  knowledge: "M12 6q-4-3-10-2v15q6-1 10 2 4-3 10-2V4q-6-1-10 2v15",
  training: "M2 9l10-5 10 5-10 5zM6 11v6q6 5 12 0v-6M22 9v7",
  catalog: "M12 2 2 7l10 5 10-5zM2 12l10 5 10-5M2 17l10 5 10-5",
  accounts:
    "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M20 8a3 3 0 1 1-6 0 3 3 0 1 1 6 0M22 21v-2a4 4 0 0 0-3-3.87",
  agents: "M12 3l9 4.5v9L12 21l-9-4.5v-9zM12 12l9-4.5M12 12v9M12 12L3 7.5",
  inbox: "M4 4h16v16H4zM4 10h16M9 14h6",
  "gestao-global": "M12 2 3 6v5c0 5 4 9 9 11 5-2 9-6 9-11V6zM8 12l3 3 5-6",
  "gestao-profile": "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20a8 8 0 0 1 16 0",
  tokens: "M13 12a6 6 0 1 0-2-3L2 18v4h5v-3h3v-3l3-3zM16 7h.01",
  queries:
    "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM6 9l3 3-3 3M13 15h4",
  operations: "M8 4H5v16h14V4h-3M9 2h6v4H9zM9 13l2 2 4-5",
  history: "M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2",
  logout: "M10 4H4v16h6M9 12h12M16 7l5 5-5 5",
  menu: "M3 6h18M3 12h18M3 18h18",
  close: "M6 6l12 12M6 18 18 6",
  plus: "M5 12h14M12 5v14",
  arrow: "M4 12h16M14 6l6 6-6 6",
  theme: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 3v18M15 5v14M18 6v12",
  help: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4 3q-1 .5-1 2M12 17h.01",
  mail: "M3 5h18v14H3zM3 6l9 7 9-7",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3M12 15v2",
  eye: "M2 12q10-16 20 0-10 16-20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  hidden: "M3 3l18 18M9 5q8-2 13 7l-3 4M6 6l-4 6q6 10 15 6M10 10a3 3 0 0 0 4 4",
  search: "M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5",
  check: "M5 12l4 4L19 6",
  refresh: "M4 11a8 8 0 1 1 1 5M4 5v6h6",
  guide: "M9 5h12M9 12h12M9 19h12M3 5h.1M3 12h.1M3 19h.1",
};
defineProps<{ name: keyof typeof paths }>();
</script>
<template>
  <svg
    class="ui-icon"
    aria-hidden="true"
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    <path :d="paths[name]" />
  </svg>
</template>
