<script setup lang="ts">
import { Building2, History, Pencil, Trash2 } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { api, errorText } from "../api";
import type { Manager, ParcelDetail, Place, Unit } from "../types";
import ManagerPicker from "./ManagerPicker.vue";
import RentTable from "./RentTable.vue";
import HistoryModal from "./HistoryModal.vue";
import Modal from "./Modal.vue";

const props = defineProps<{ place: Place; managers: Manager[] }>();
const emit = defineEmits<{ changed: []; managersChanged: []; openManager: [id: number] }>();

const detail = ref<ParcelDetail | null>(null);
const loadError = ref("");
const editingManager = ref(false);
// house: the whole building, no unit name. room: one bedroom, so no beds/baths.
const kind = ref<"house" | "unit" | "room">("unit");
const unitName = ref("");
const roomName = ref("");
const bedrooms = ref<number | "">("");
const bathrooms = ref<number | "">("");
const sqft = ref<number | "">("");
const sharedBath = ref(true);
const sharedKitchen = ref(true);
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
  (props.place.units ?? []).filter(
    (u) => !detail.value?.units.some((d) => d.name === u && d.kind === "unit"),
  ),
);
// Latest rent split per bedroom, studio = 1 person, rooms as-is; same rule as GET /api/parcels.
const perPerson = (u: Unit) => {
  const amount = u.rents.at(-1)!.amount;
  return u.kind === "room" ? amount : Math.round(amount / Math.max(u.bedrooms!, 1));
};
const unitTitle = (u: Unit) => {
  if (u.kind === "house") return "Whole house";
  if (u.kind === "unit") return `Unit ${u.name}`;
  return [u.room ? `Room ${u.room}` : "Room", u.name && `unit ${u.name}`]
    .filter(Boolean)
    .join(", ");
};
// Size, layout and rent per person, for the card heading.
const shared = (v: boolean | null, what: string) =>
  v !== null && `${v ? "shared" : "private"} ${what}`;
const facts = (u: Unit) =>
  [
    u.kind !== "room" && u.bedrooms !== null && (u.bedrooms ? `${u.bedrooms} bed` : "Studio"),
    u.kind !== "room" && u.bedrooms !== null && u.bathrooms !== null && `${u.bathrooms} bath`,
    u.sqft !== null && `${u.sqft} sq ft`,
    shared(u.sharedBath, "bath"),
    shared(u.sharedKitchen, "kitchen"),
    u.rents.length && `$${perPerson(u).toLocaleString("en-US")}/person`,
  ]
    .filter(Boolean)
    .join(" · ");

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
        kind: kind.value,
        name: unitName.value,
        room: roomName.value,
        bedrooms: bedrooms.value,
        bathrooms: bathrooms.value === "" ? null : bathrooms.value,
        sqft: kind.value === "room" && sqft.value !== "" ? sqft.value : null,
        sharedBath: sharedBath.value,
        sharedKitchen: sharedKitchen.value,
      }),
    );
    unitName.value = "";
    roomName.value = "";
    bedrooms.value = "";
    bathrooms.value = "";
    sqft.value = "";
  } catch (e) {
    unitError.value = errorText(e);
  } finally {
    busy.value = false;
  }
}

async function removeUnit(id: number, title: string) {
  if (!confirm(`Remove ${title}?`)) return;
  try {
    update(await api<ParcelDetail>(`units/${id}`, "DELETE"));
  } catch (e) {
    unitError.value = errorText(e);
  }
}

// The unit being changed in the pencil dialog (a note is required), and the one whose history is
// open.
const editing = ref<Unit | null>(null);
const edit = ref({
  name: "",
  room: "",
  bedrooms: "" as number | "",
  bathrooms: "" as number | "",
  sqft: "" as number | "",
  sharedBath: true,
  sharedKitchen: true,
  note: "",
});
const editError = ref("");
const history = ref<Unit | null>(null);

function startEdit(u: Unit) {
  editError.value = "";
  editing.value = u;
  edit.value = {
    name: u.name,
    room: u.room,
    bedrooms: u.bedrooms ?? "",
    bathrooms: u.bathrooms ?? "",
    sqft: u.sqft ?? "",
    sharedBath: u.sharedBath ?? true,
    sharedKitchen: u.sharedKitchen ?? true,
    note: "",
  };
}

async function saveUnit() {
  editError.value = "";
  busy.value = true;
  try {
    const { bathrooms, sqft, ...rest } = edit.value;
    update(
      await api<ParcelDetail>(`units/${editing.value!.id}`, "PATCH", {
        ...rest,
        bathrooms: bathrooms === "" ? null : bathrooms,
        sqft: sqft === "" ? null : sqft,
      }),
    );
    editing.value = null;
  } catch (e) {
    editError.value = errorText(e);
  } finally {
    busy.value = false;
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
      <section class="rounded-xl bg-stone-50 px-3 py-2 ring-1 ring-stone-200">
        <div class="flex items-center gap-3">
          <h3 class="shrink-0 text-xs font-semibold tracking-wider text-stone-400 uppercase">
            Managed by
          </h3>
          <template v-if="!editingManager">
            <button
              v-if="detail.manager"
              type="button"
              class="min-w-0 truncate text-left font-semibold text-teal-800 hover:underline"
              @click="emit('openManager', detail.manager.id)"
            >
              {{ detail.manager.name }}
            </button>
            <span v-else-if="detail.individual" class="font-medium text-stone-800">
              An individual landlord
            </span>
            <span v-else class="text-stone-500">Unknown</span>
            <button type="button" class="btn-ghost ml-auto py-1" @click="editingManager = true">
              {{ detail.manager || detail.individual ? "Change" : "Add" }}
            </button>
          </template>
        </div>
        <ManagerPicker
          v-if="editingManager"
          class="mt-2"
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
              {{ unitTitle(unit) }}
              <span v-if="facts(unit)" class="ml-1 text-sm font-normal text-stone-500">
                {{ facts(unit) }}
              </span>
            </h4>
            <div class="flex">
              <button
                v-if="unit.edited"
                type="button"
                class="rounded-full p-1 text-stone-400 hover:bg-stone-100 hover:text-teal-700"
                :aria-label="`History of ${unitTitle(unit)}`"
                title="Edit history"
                @click="history = unit"
              >
                <History class="size-4" />
              </button>
              <button
                type="button"
                class="rounded-full p-1 text-stone-400 hover:bg-stone-100 hover:text-teal-700"
                :aria-label="`Edit ${unitTitle(unit)}`"
                title="Edit"
                @click="startEdit(unit)"
              >
                <Pencil class="size-4" />
              </button>
              <button
                v-if="unit.mine && !unit.rents.length"
                type="button"
                class="rounded-full p-1 text-stone-400 hover:bg-stone-100 hover:text-red-700"
                :aria-label="`Remove ${unitTitle(unit)}`"
                title="Remove unit"
                @click="removeUnit(unit.id, unitTitle(unit))"
              >
                <Trash2 class="size-4" />
              </button>
            </div>
          </div>
          <RentTable :unit @update="update" />
        </div>

        <form
          class="flex flex-col gap-2 rounded-2xl border-2 border-dashed border-stone-200 p-3"
          @submit.prevent="addUnit()"
        >
          <span class="label">Add rent for...</span>
          <div class="flex gap-4 text-sm text-stone-700" role="radiogroup" aria-label="Renting">
            <label class="flex items-center gap-1.5">
              <input v-model="kind" type="radio" name="kind" value="house" />
              House
            </label>
            <label class="flex items-center gap-1.5">
              <input v-model="kind" type="radio" name="kind" value="unit" />
              Unit
            </label>
            <label class="flex items-center gap-1.5">
              <input v-model="kind" type="radio" name="kind" value="room" />
              Room
            </label>
          </div>
          <div class="flex items-end gap-2">
            <label v-if="kind !== 'house'" class="label grow">
              <span>
                Unit
                <span v-if="kind === 'unit'" class="text-red-700" aria-hidden="true">*</span>
                <span v-else class="font-normal text-stone-400">(optional)</span>
              </span>
              <input
                v-model="unitName"
                class="field"
                :required="kind === 'unit'"
                maxlength="30"
                placeholder="2, 3R, Basement…"
              />
            </label>
            <template v-if="kind === 'room'">
              <label class="label w-36">
                <span class="whitespace-nowrap">
                  Room <span class="font-normal text-stone-400">(optional)</span>
                </span>
                <input v-model="roomName" class="field" maxlength="30" placeholder="A, Front…" />
              </label>
              <label class="label w-36">
                <span class="whitespace-nowrap">
                  Sq ft <span class="font-normal text-stone-400">(optional)</span>
                </span>
                <input v-model="sqft" class="field" type="number" min="1" max="2000" step="1" />
              </label>
            </template>
            <template v-else>
              <label class="label w-20">
                <span>Beds <span class="text-red-700" aria-hidden="true">*</span></span>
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
              <label class="label w-36">
                <span class="whitespace-nowrap">
                  Baths <span class="font-normal text-stone-400">(optional)</span>
                </span>
                <input
                  v-model="bathrooms"
                  class="field"
                  type="number"
                  min="0"
                  max="20"
                  step="0.5"
                />
              </label>
            </template>
          </div>
          <div v-if="kind === 'room'" class="flex gap-4 text-sm text-stone-700">
            <label class="flex items-center gap-1.5">
              <input v-model="sharedBath" type="checkbox" />
              Shared bathroom
            </label>
            <label class="flex items-center gap-1.5">
              <input v-model="sharedKitchen" type="checkbox" />
              Shared kitchen
            </label>
          </div>
          <p v-if="kind !== 'room'" class="text-xs text-stone-500">
            <span class="text-red-700">*</span> required
          </p>
          <p v-else class="text-xs text-stone-500">
            A single bedroom rented on its own. Leave the unit blank if it's in a house.
          </p>
          <button type="submit" class="btn self-start" :disabled="busy">Add {{ kind }}</button>
          <div
            v-if="suggested.length && kind !== 'house'"
            class="flex flex-wrap items-center gap-1.5 text-xs"
          >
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

        <Modal v-if="editing" :title="`Edit ${unitTitle(editing)}`" @close="editing = null">
          <form class="flex flex-col gap-3" @submit.prevent="saveUnit">
            <div class="flex items-end gap-2">
              <label v-if="editing.kind !== 'house'" class="label grow">
                Unit
                <input
                  v-model="edit.name"
                  class="field"
                  :required="editing.kind === 'unit'"
                  maxlength="30"
                />
              </label>
              <template v-if="editing.kind === 'room'">
                <label class="label w-36">
                  Room
                  <input v-model="edit.room" class="field" maxlength="30" />
                </label>
                <label class="label w-24">
                  Sq ft
                  <input
                    v-model="edit.sqft"
                    class="field"
                    type="number"
                    min="1"
                    max="2000"
                    step="1"
                  />
                </label>
              </template>
              <template v-else>
                <label class="label w-20">
                  Beds
                  <input
                    v-model="edit.bedrooms"
                    class="field"
                    type="number"
                    required
                    min="0"
                    max="20"
                    step="1"
                    title="0 for a studio"
                  />
                </label>
                <label class="label w-24">
                  Baths
                  <input
                    v-model="edit.bathrooms"
                    class="field"
                    type="number"
                    min="0"
                    max="20"
                    step="0.5"
                  />
                </label>
              </template>
            </div>
            <div v-if="editing.kind === 'room'" class="flex gap-4 text-sm text-stone-700">
              <label class="flex items-center gap-1.5">
                <input v-model="edit.sharedBath" type="checkbox" />
                Shared bathroom
              </label>
              <label class="flex items-center gap-1.5">
                <input v-model="edit.sharedKitchen" type="checkbox" />
                Shared kitchen
              </label>
            </div>
            <label class="label">
              Why are you changing it?
              <textarea v-model="edit.note" class="field" rows="3" required maxlength="500" />
            </label>
            <p class="text-xs text-stone-500">
              The old values and your note stay in the edit history.
            </p>
            <p v-if="editError" class="text-sm text-red-700" role="alert">{{ editError }}</p>
            <div class="flex justify-end gap-2">
              <button type="button" class="btn-ghost" @click="editing = null">Cancel</button>
              <button type="submit" class="btn" :disabled="busy">Save</button>
            </div>
          </form>
        </Modal>
        <HistoryModal
          v-if="history"
          entity="unit"
          :id="history.id"
          :title="unitTitle(history)"
          @close="history = null"
        />
      </section>
    </template>
  </article>
</template>
