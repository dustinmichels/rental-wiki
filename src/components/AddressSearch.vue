<script setup lang="ts">
import { ref, watch } from "vue";
import { searchAddresses } from "../addresses";
import type { Place } from "../types";

const props = defineProps<{ towns: string[] }>(); // the selected area
const emit = defineEmits<{ pick: [place: Place] }>();

const address = ref("");
const suggestions = ref<Place[]>([]);
const active = ref(-1);
const error = ref("");
let timer: ReturnType<typeof setTimeout> | undefined;
let query = 0; // ignore results of older keystrokes

function closeSuggestions() {
  clearTimeout(timer);
  query++;
  suggestions.value = [];
  active.value = -1;
}

function suggest() {
  closeSuggestions();
  error.value = "";
  const q = address.value.trim();
  if (q.length < 3) return;
  const mine = query;
  timer = setTimeout(() => {
    searchAddresses(q, 6, props.towns, (found) => {
      if (mine === query) suggestions.value = found;
    }).catch(() => (error.value = "Could not load addresses. Try again."));
  }, 200);
}

watch(() => props.towns, closeSuggestions); // they may be outside the new area

function move(step: number) {
  active.value = Math.max(-1, Math.min(suggestions.value.length - 1, active.value + step));
}

function pick(place: Place) {
  closeSuggestions();
  address.value = place.label;
  emit("pick", place);
}

async function find() {
  const chosen = suggestions.value[active.value] ?? suggestions.value[0];
  if (chosen) return pick(chosen);
  const q = address.value.trim();
  if (!q) return;
  let found: Place[] = [];
  await searchAddresses(q, 1, props.towns, (f) => (found = f)).catch(() => {});
  if (found[0]) pick(found[0]);
  else error.value = "No building found. Start with the house number, e.g. 123 Main St.";
}
</script>

<template>
  <div class="flex flex-col gap-1.5">
    <div class="relative">
      <input
        id="address-search"
        v-model="address"
        class="field"
        role="combobox"
        aria-label="Building address"
        aria-autocomplete="list"
        aria-controls="address-options"
        :aria-expanded="suggestions.length > 0"
        :aria-activedescendant="active >= 0 ? `address-option-${active}` : undefined"
        autocomplete="off"
        placeholder="123 Main St, Somerville"
        @input="suggest"
        @blur="closeSuggestions"
        @keydown.down.prevent="move(1)"
        @keydown.up.prevent="move(-1)"
        @keydown.esc="closeSuggestions"
        @keydown.enter.prevent="find"
      />
      <ul
        v-if="suggestions.length"
        id="address-options"
        role="listbox"
        class="absolute inset-x-0 top-full z-10 mt-1 overflow-hidden rounded-xl bg-white text-sm shadow-lg ring-1 ring-stone-200"
      >
        <li
          v-for="(s, i) in suggestions"
          :id="`address-option-${i}`"
          :key="`${s.id} ${s.label}`"
          role="option"
          :aria-selected="i === active"
          class="cursor-pointer px-3 py-2"
          :class="i === active ? 'bg-teal-50 text-teal-800' : 'text-stone-700 hover:bg-stone-50'"
          @mousedown.prevent="pick(s)"
        >
          {{ s.label }}
        </li>
      </ul>
    </div>
    <p v-if="error" class="text-sm text-red-700" role="alert">{{ error }}</p>
  </div>
</template>
