<script setup lang="ts">
import { ref } from "vue";
import { api, errorText } from "../api";
import type { Edit } from "../types";
import Modal from "./Modal.vue";

// Change log of one unit or rent from GET /api/edits, newest first, with each editor's note.
const props = defineProps<{ entity: "unit" | "rent"; id: number; title: string }>();
const emit = defineEmits<{ close: [] }>();

const rows = ref<Edit[] | null>(null);
const error = ref("");
api<Edit[]>(`edits/${props.entity}/${props.id}`).then(
  (r) => (rows.value = r),
  (e) => (error.value = errorText(e)),
);

const actions = { create: "Added", update: "Edited", delete: "Deleted", hide: "Hidden" };
const fields: Record<string, string> = {
  kind: "Type",
  name: "Unit",
  room: "Room",
  bedrooms: "Beds",
  bathrooms: "Baths",
  sqft: "Sq ft",
  sharedBath: "Shared bath",
  sharedKitchen: "Shared kitchen",
  date: "Start date",
  amount: "Rent",
};
const show = (k: string, v: unknown) =>
  v == null || v === ""
    ? "—"
    : typeof v === "boolean"
      ? v
        ? "Yes"
        : "No"
      : k === "amount"
        ? `$${Number(v).toLocaleString("en-US")}`
        : String(v);
// One line per field that changed; an add lists what was entered.
const changes = (e: Edit) =>
  Object.keys(fields)
    .filter((k) => e.after && k in e.after && e.before?.[k] !== e.after[k])
    .map((k) =>
      e.before
        ? `${fields[k]}: ${show(k, e.before[k])} → ${show(k, e.after![k])}`
        : `${fields[k]}: ${show(k, e.after![k])}`,
    );
const when = (t: string) =>
  new Date(t).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
</script>

<template>
  <Modal :title="`History: ${title}`" @close="emit('close')">
    <p v-if="error" class="text-sm text-red-700" role="alert">{{ error }}</p>
    <p v-else-if="!rows" class="text-sm text-stone-500">Loading…</p>
    <ol v-else class="flex max-h-[60vh] flex-col gap-3 overflow-y-auto text-sm">
      <li v-for="(e, i) in rows" :key="i" class="border-l-2 border-stone-200 pl-3">
        <p class="text-xs text-stone-500">
          <span class="font-semibold text-stone-700">{{ actions[e.action] }}</span>
          · {{ when(e.createdAt) }}
        </p>
        <p v-for="line in changes(e)" :key="line" class="tabular-nums">{{ line }}</p>
        <p v-if="e.note" class="mt-1 text-stone-700 italic">“{{ e.note }}”</p>
      </li>
    </ol>
  </Modal>
</template>
