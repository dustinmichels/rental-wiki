<script setup lang="ts">
import { History, Pencil, X } from "@lucide/vue";
import { computed, ref } from "vue";
import { api, errorText } from "../api";
import type { ParcelDetail, Rent, Unit } from "../types";
import HistoryModal from "./HistoryModal.vue";
import Modal from "./Modal.vue";

// Spreadsheet-style rent history for one unit: rows this browser added in the last 24 hours save
// on change; anyone may change older rows through the pencil, with a note. The last row adds one.
const props = defineProps<{ unit: Unit }>();
const emit = defineEmits<{ update: [detail: ParcelDetail] }>();

// A date input can't hold a year alone, so prefill Jan 1 of this year; the user edits month and day.
const defaultDate = `${new Date().getFullYear()}-01-01`;
const newDate = ref(defaultDate);
const newAmount = ref("");
const error = ref("");
const busy = ref(false);
// Bumped after a failed edit so the inputs re-render with the saved values.
const version = ref(0);

// Change from the previous row: increases red, decreases green.
const changes = computed(() =>
  props.unit.rents.map((cur, i) => {
    const prev = props.unit.rents[i - 1];
    if (!prev) return { text: "", color: "" };
    const d = cur.amount - prev.amount;
    if (d === 0) return { text: "no change", color: "text-stone-400" };
    const pct = `${d > 0 ? "+" : ""}${((d / prev.amount) * 100).toFixed(1)}%`;
    return {
      text: `${d > 0 ? "+" : "−"}$${Math.abs(d).toLocaleString()} (${pct})`,
      color: d > 0 ? "text-red-700" : "text-emerald-700",
    };
  }),
);

async function run(steps: () => Promise<ParcelDetail>) {
  error.value = "";
  busy.value = true;
  try {
    emit("update", await steps());
    return true;
  } catch (e) {
    error.value = errorText(e);
    version.value++;
    return false;
  } finally {
    busy.value = false;
  }
}

// `note` is required when changing a row that isn't this browser's.
const put = (date: string, amount: number, note?: string) =>
  api<ParcelDetail>(`units/${props.unit.id}/rents/${date}`, "PUT", { amount, note });
const del = (date: string) => api<ParcelDetail>(`units/${props.unit.id}/rents/${date}`, "DELETE");
// Accept pasted amounts like "$2,875.00".
const parseAmount = (value: string) => Number(value.replace(/[$,\s]/g, ""));

function setAmount(date: string, value: string) {
  run(() => put(date, parseAmount(value)));
}

function setDate(old: string, date: string) {
  if (!date || props.unit.rents.some((r) => r.date === date)) {
    if (date) error.value = `There is already a rent for ${date}`;
    return void version.value++;
  }
  const amount = props.unit.rents.find((r) => r.date === old)!.amount;
  // Add the new date before removing the old one, so a failure loses nothing.
  run(async () => (await put(date, amount), del(old)));
}

function remove(date: string) {
  if (confirm(`Delete the rent for ${date}?`)) run(() => del(date));
}

// The rent being changed through the pencil dialog, and the one whose history is open.
const editing = ref<Rent | null>(null);
const editAmount = ref("");
const editNote = ref("");
const history = ref<Rent | null>(null);

function startEdit(r: Rent) {
  error.value = "";
  editing.value = r;
  editAmount.value = String(r.amount);
  editNote.value = "";
}

async function saveEdit() {
  const { date } = editing.value!;
  if (await run(() => put(date, parseAmount(editAmount.value), editNote.value)))
    editing.value = null;
}

// Parse as local midnight: a bare "YYYY-MM-DD" is UTC and would show the previous day here.
const dateLabel = (date: string) =>
  new Date(`${date}T00:00`).toLocaleDateString("en-US", { dateStyle: "medium" });

async function add() {
  const date = newDate.value;
  if (!date || !newAmount.value.trim())
    return void (error.value = "Enter both a start date and a rent.");
  if (props.unit.rents.some((r) => r.date === date))
    return void (error.value = `There is already a rent for ${date} above.`);
  if (await run(() => put(date, parseAmount(newAmount.value)))) {
    newDate.value = defaultDate;
    newAmount.value = "";
  }
}
</script>

<template>
  <div>
    <table class="w-full table-fixed border-collapse text-sm">
      <thead>
        <tr class="text-left text-xs font-semibold tracking-wider text-stone-400 uppercase">
          <th class="w-[34%] px-1 pb-1 font-semibold">Start date</th>
          <th class="w-[22%] px-1 pb-1 font-semibold">Rent/mo</th>
          <th class="px-1 pb-1 font-semibold">Change</th>
          <th class="w-16"></th>
        </tr>
      </thead>
      <tbody :key="version">
        <tr v-for="(r, i) in unit.rents" :key="r.date" class="border-t border-stone-200">
          <template v-if="r.mine">
            <td class="p-0">
              <input
                type="date"
                class="cell"
                :value="r.date"
                :aria-label="`Start date for row ${i + 1}`"
                :disabled="busy"
                @change="setDate(r.date, ($event.target as HTMLInputElement).value)"
              />
            </td>
            <td class="p-0">
              <input
                type="text"
                inputmode="decimal"
                class="cell"
                :value="r.amount"
                :aria-label="`Rent for ${r.date}`"
                :disabled="busy"
                @change="setAmount(r.date, ($event.target as HTMLInputElement).value)"
              />
            </td>
          </template>
          <template v-else>
            <td class="px-1.5 py-1.5">{{ dateLabel(r.date) }}</td>
            <td class="px-1.5 py-1.5 tabular-nums">${{ r.amount.toLocaleString("en-US") }}</td>
          </template>
          <td class="px-2 text-xs whitespace-nowrap" :class="changes[i]!.color">
            {{ changes[i]!.text }}
          </td>
          <td>
            <div class="flex justify-end">
              <button
                v-if="r.edited"
                type="button"
                class="rounded-full p-1 text-stone-400 hover:bg-stone-100 hover:text-teal-700"
                :aria-label="`History of rent for ${r.date}`"
                title="Edit history"
                @click="history = r"
              >
                <History class="size-4" />
              </button>
              <button
                v-if="r.mine"
                type="button"
                class="rounded-full p-1 text-stone-400 hover:bg-stone-100 hover:text-red-700"
                :aria-label="`Delete rent for ${r.date}`"
                title="Delete row"
                :disabled="busy"
                @click="remove(r.date)"
              >
                <X class="size-4" />
              </button>
              <button
                v-else
                type="button"
                class="rounded-full p-1 text-stone-400 hover:bg-stone-100 hover:text-teal-700"
                :aria-label="`Edit rent for ${r.date}`"
                title="Edit"
                :disabled="busy"
                @click="startEdit(r)"
              >
                <Pencil class="size-4" />
              </button>
            </div>
          </td>
        </tr>
        <tr class="border-t border-dashed border-stone-300 bg-stone-50/60">
          <td class="p-0">
            <input
              v-model="newDate"
              type="date"
              class="cell"
              aria-label="New start date"
              :disabled="busy"
            />
          </td>
          <td class="p-0">
            <input
              v-model="newAmount"
              type="text"
              inputmode="decimal"
              class="cell"
              placeholder="$"
              aria-label="New rent"
              :disabled="busy"
              @keydown.enter.prevent="add"
            />
          </td>
          <td colspan="2" class="px-1">
            <button type="button" class="btn w-full py-1" :disabled="busy" @click="add">Add</button>
          </td>
        </tr>
      </tbody>
    </table>
    <p v-if="error" class="mt-2 text-sm text-red-700" role="alert">{{ error }}</p>
    <Modal
      v-if="editing"
      :title="`Edit rent from ${dateLabel(editing.date)}`"
      @close="editing = null"
    >
      <form class="flex flex-col gap-3" @submit.prevent="saveEdit">
        <label class="label">
          Rent / month
          <input v-model="editAmount" class="field" type="text" inputmode="decimal" required />
        </label>
        <label class="label">
          Why are you changing it?
          <textarea
            v-model="editNote"
            class="field"
            rows="3"
            required
            maxlength="500"
            placeholder="e.g. I live here and the lease says $2,900"
          />
        </label>
        <p class="text-xs text-stone-500">The old value and your note stay in the edit history.</p>
        <p v-if="error" class="text-sm text-red-700" role="alert">{{ error }}</p>
        <div class="flex justify-end gap-2">
          <button type="button" class="btn-ghost" @click="editing = null">Cancel</button>
          <button type="submit" class="btn" :disabled="busy">Save</button>
        </div>
      </form>
    </Modal>
    <HistoryModal
      v-if="history"
      entity="rent"
      :id="history.id"
      :title="`rent from ${dateLabel(history.date)}`"
      @close="history = null"
    />
  </div>
</template>
