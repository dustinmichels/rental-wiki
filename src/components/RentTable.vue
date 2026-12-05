<script setup lang="ts">
import { X } from "@lucide/vue";
import { computed, ref } from "vue";
import { api, errorText } from "../api";
import type { ParcelDetail, Unit } from "../types";

// Spreadsheet-style rent history for one unit: every cell saves on change; the last row adds one.
const props = defineProps<{ unit: Unit }>();
const emit = defineEmits<{ update: [detail: ParcelDetail] }>();

const newMonth = ref("");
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

const put = (month: string, amount: number) =>
  api<ParcelDetail>(`units/${props.unit.id}/rents/${month}`, "PUT", { amount });
const del = (month: string) => api<ParcelDetail>(`units/${props.unit.id}/rents/${month}`, "DELETE");
// Accept pasted amounts like "$2,875.00".
const parseAmount = (value: string) => Number(value.replace(/[$,\s]/g, ""));

function setAmount(month: string, value: string) {
  run(() => put(month, parseAmount(value)));
}

function setMonth(old: string, month: string) {
  if (!month || props.unit.rents.some((r) => r.month === month)) {
    if (month) error.value = `There is already a rent for ${month}`;
    return void version.value++;
  }
  const amount = props.unit.rents.find((r) => r.month === old)!.amount;
  // Add the new month before removing the old one, so a failure loses nothing.
  run(async () => (await put(month, amount), del(old)));
}

function remove(month: string) {
  if (confirm(`Delete the rent for ${month}?`)) run(() => del(month));
}

async function add() {
  if (!newMonth.value || !newAmount.value.trim())
    return void (error.value = "Enter both a month and a rent.");
  if (props.unit.rents.some((r) => r.month === newMonth.value))
    return void (error.value = `There is already a rent for ${newMonth.value}; edit it above.`);
  if (await run(() => put(newMonth.value, parseAmount(newAmount.value)))) {
    newMonth.value = "";
    newAmount.value = "";
  }
}
</script>

<template>
  <div>
    <table class="w-full table-fixed border-collapse text-sm">
      <thead>
        <tr class="text-left text-xs font-semibold tracking-wider text-stone-400 uppercase">
          <th class="w-[38%] px-1 pb-1 font-semibold">Month</th>
          <th class="w-[27%] px-1 pb-1 font-semibold">Rent / month</th>
          <th class="px-1 pb-1 font-semibold">Change</th>
          <th class="w-8"></th>
        </tr>
      </thead>
      <tbody :key="version">
        <tr v-for="(r, i) in unit.rents" :key="r.month" class="border-t border-stone-200">
          <td class="p-0">
            <input
              type="month"
              class="cell"
              :value="r.month"
              :aria-label="`Month for row ${i + 1}`"
              :disabled="busy"
              @change="setMonth(r.month, ($event.target as HTMLInputElement).value)"
            />
          </td>
          <td class="p-0">
            <input
              type="text"
              inputmode="decimal"
              class="cell"
              :value="r.amount"
              :aria-label="`Rent for ${r.month}`"
              :disabled="busy"
              @change="setAmount(r.month, ($event.target as HTMLInputElement).value)"
            />
          </td>
          <td class="truncate px-2 text-xs" :class="changes[i]!.color">
            {{ changes[i]!.text }}
          </td>
          <td class="text-center">
            <button
              type="button"
              class="rounded-full p-1 text-stone-400 hover:bg-stone-100 hover:text-red-700"
              :aria-label="`Delete rent for ${r.month}`"
              title="Delete row"
              :disabled="busy"
              @click="remove(r.month)"
            >
              <X class="size-4" />
            </button>
          </td>
        </tr>
        <tr class="border-t border-dashed border-stone-300 bg-stone-50/60">
          <td class="p-0">
            <input
              v-model="newMonth"
              type="month"
              class="cell"
              aria-label="New month"
              placeholder="YYYY-MM"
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
  </div>
</template>
