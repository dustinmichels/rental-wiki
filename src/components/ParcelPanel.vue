<script setup lang="ts">
import { Building2, Flag, Trash2 } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { api, errorText } from "../api";
import type { Manager, ParcelDetail, Place, Unit } from "../types";
import ManagerPicker from "./ManagerPicker.vue";
import RentTable from "./RentTable.vue";

const props = defineProps<{ place: Place; managers: Manager[] }>();
const emit = defineEmits<{ changed: []; managersChanged: []; openManager: [id: number] }>();

const detail = ref<ParcelDetail | null>(null);
const loadError = ref("");
const editingManager = ref(false);
const unitName = ref("");
const bedrooms = ref<number | "">("");
const bathrooms = ref<number | "">("");
const unitError = ref("");
const busy = ref(false);

// Sent with the first write so the server can create the building row.
const where = computed(() => ({
  label: props.place.label,
  lat: props.place.pos.lat,
  lng: props.place.pos.lng,
}));
// Assessor unit numbers nobody has added yet, offered as one-click suggestions.
const suggested = computed(() =>
  (props.place.units ?? []).filter((u) => !detail.value?.units.some((d) => d.name === u)),
);
// Latest rent split per bedroom, studio = 1 person; same rule as GET /api/parcels.
const perPerson = (u: Unit) => Math.round(u.rents.at(-1)!.amount / Math.max(u.bedrooms!, 1));

watch(
  () => props.place.id,
  async (id) => {
    detail.value = null;
    loadError.value = "";
    editingManager.value = false;
    try {
      detail.value = await api<ParcelDetail>(`parcels/${id}`);
    } catch (e) {
      loadError.value = errorText(e);
    }
  },
  { immediate: true },
);

function update(d: ParcelDetail) {
  detail.value = d;
  emit("changed");
}

async function addUnit() {
  unitError.value = "";
  busy.value = true;
  try {
    update(
      await api<ParcelDetail>(`parcels/${props.place.id}/units`, "POST", {
        ...where.value,
        name: unitName.value,
        bedrooms: bedrooms.value,
        bathrooms: bathrooms.value,
      }),
    );
    unitName.value = "";
    bedrooms.value = "";
    bathrooms.value = "";
  } catch (e) {
    unitError.value = errorText(e);
  } finally {
    busy.value = false;
  }
}

async function removeUnit(id: number, name: string) {
  if (!confirm(`Remove unit ${name}?`)) return;
  try {
    update(await api<ParcelDetail>(`units/${id}`, "DELETE"));
  } catch (e) {
    unitError.value = errorText(e);
  }
}

// Units flagged from this page, so their button can say so.
const flagged = ref(new Set<number>());
async function flagUnit(id: number, name: string) {
  if (!confirm(`Flag unit ${name} as wrong? It's hidden once a few people flag it.`)) return;
  try {
    update(await api<ParcelDetail>(`units/${id}/flag`, "POST"));
    flagged.value.add(id);
  } catch (e) {
    unitError.value = errorText(e);
  }
}
</script>

<template>
  <article class="flex flex-col gap-6">
    <header>
      <h2 class="flex items-center gap-2 text-2xl font-bold tracking-tight text-stone-900">
        <Building2 class="size-7 shrink-0 text-teal-700" aria-hidden="true" />
        {{ place.label }}
      </h2>
      <p class="mt-1 text-sm text-stone-500">
        <template v-if="place.style">{{ place.style }} · </template>
        <template v-if="place.count">The assessor lists {{ place.count }} units.</template>
        <template v-else>The assessor doesn't split this building into units.</template>
      </p>
    </header>

    <p v-if="loadError" class="text-sm text-red-700" role="alert">{{ loadError }}</p>
    <p v-else-if="!detail" class="text-sm text-stone-500">Loading…</p>
    <template v-else>
      <section class="rounded-2xl bg-stone-50 p-4 ring-1 ring-stone-200">
        <h3 class="mb-2 text-xs font-semibold tracking-wider text-stone-400 uppercase">
          Managed by
        </h3>
        <ManagerPicker
          v-if="editingManager"
          :managers
          :detail
          :where
          @update="
            update($event);
            editingManager = false;
          "
          @created="emit('managersChanged')"
          @cancel="editingManager = false"
        />
        <div v-else class="flex items-center justify-between gap-3">
          <button
            v-if="detail.manager"
            type="button"
            class="text-left font-semibold text-teal-800 hover:underline"
            @click="emit('openManager', detail.manager.id)"
          >
            {{ detail.manager.name }}
          </button>
          <span v-else-if="detail.individual" class="font-medium text-stone-800">
            An individual landlord
          </span>
          <span v-else class="text-stone-500">Unknown</span>
          <button type="button" class="btn-ghost py-1" @click="editingManager = true">
            {{ detail.manager || detail.individual ? "Change" : "Add" }}
          </button>
        </div>
      </section>

      <section class="flex flex-col gap-4">
        <h3 class="text-xs font-semibold tracking-wider text-stone-400 uppercase">
          Units and rents
        </h3>
        <p v-if="!detail.units.length" class="text-sm text-stone-500">
          No rents yet. Add your unit below, then log what you pay.
        </p>
        <div
          v-for="unit in detail.units"
          :key="unit.id"
          class="rounded-2xl bg-white p-3 ring-1 ring-stone-200"
        >
          <div class="mb-2 flex items-center justify-between">
            <h4 class="font-semibold text-stone-900">
              Unit {{ unit.name }}
              <span v-if="unit.bedrooms !== null" class="ml-1 text-sm font-normal text-stone-500">
                {{ unit.bedrooms ? `${unit.bedrooms} bed` : "Studio" }} · {{ unit.bathrooms }} bath
                <template v-if="unit.rents.length">
                  · ${{ perPerson(unit).toLocaleString("en-US") }}/person
                </template>
              </span>
            </h4>
            <button
              v-if="unit.mine && !unit.rents.length"
              type="button"
              class="rounded-full p-1 text-stone-400 hover:bg-stone-100 hover:text-red-700"
              :aria-label="`Remove unit ${unit.name}`"
              title="Remove unit"
              @click="removeUnit(unit.id, unit.name)"
            >
              <Trash2 class="size-4" />
            </button>
            <span v-else-if="flagged.has(unit.id)" class="text-xs text-stone-400">Flagged</span>
            <button
              v-else-if="!unit.mine"
              type="button"
              class="rounded-full p-1 text-stone-300 hover:bg-stone-100 hover:text-amber-700"
              :aria-label="`Flag unit ${unit.name} as wrong`"
              title="Flag as wrong"
              @click="flagUnit(unit.id, unit.name)"
            >
              <Flag class="size-4" />
            </button>
          </div>
          <RentTable :unit @update="update" />
        </div>

        <form
          class="flex flex-col gap-2 rounded-2xl border-2 border-dashed border-stone-200 p-3"
          @submit.prevent="addUnit()"
        >
          <span class="label">Add a unit</span>
          <div class="flex gap-2">
            <label class="label grow">
              Unit
              <input
                v-model="unitName"
                class="field"
                required
                maxlength="30"
                placeholder="2, 3R, Basement…"
              />
            </label>
            <label class="label w-20">
              Beds
              <input
                v-model="bedrooms"
                class="field"
                type="number"
                required
                min="0"
                max="20"
                step="1"
                title="0 for a studio"
              />
            </label>
            <label class="label w-20">
              Baths
              <input
                v-model="bathrooms"
                class="field"
                type="number"
                required
                min="0"
                max="20"
                step="0.5"
              />
            </label>
          </div>
          <button type="submit" class="btn self-start" :disabled="busy">Add unit</button>
          <div v-if="suggested.length" class="flex flex-wrap items-center gap-1.5 text-xs">
            <span class="text-stone-500">Assessor's units:</span>
            <button
              v-for="u in suggested.slice(0, 30)"
              :key="u"
              type="button"
              class="rounded-full bg-teal-50 px-2 py-0.5 font-medium text-teal-800 ring-1 ring-teal-200 hover:bg-teal-100"
              :disabled="busy"
              @click="unitName = u"
            >
              {{ u }}
            </button>
          </div>
          <p class="text-xs text-stone-500">Unit number or floor only. No names.</p>
          <p v-if="unitError" class="text-sm text-red-700" role="alert">{{ unitError }}</p>
        </form>
      </section>
    </template>
  </article>
</template>
