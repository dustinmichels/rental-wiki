<script setup lang="ts">
import { ref } from "vue";
import { api, errorText } from "../api";
import type { Manager, ParcelDetail } from "../types";

// Who manages a building: an existing company, a new company, an individual, or unknown.
const props = defineProps<{ managers: Manager[]; detail: ParcelDetail; where: object }>();
const emit = defineEmits<{ update: [detail: ParcelDetail]; created: []; cancel: [] }>();

const NEW = -1;
const kind = ref<"company" | "individual" | "unknown">(
  props.detail.manager ? "company" : props.detail.individual ? "individual" : "unknown",
);
const managerId = ref<number | null>(props.detail.manager?.id ?? null);
const name = ref("");
const address = ref("");
const busy = ref(false);
const error = ref("");

async function save() {
  error.value = "";
  if (kind.value === "company" && managerId.value == null)
    return void (error.value = "Pick a company, or add a new one.");
  busy.value = true;
  try {
    let id = kind.value === "company" ? managerId.value : null;
    if (id === NEW) {
      id = (await api<Manager>("managers", "POST", { name: name.value, address: address.value }))
        .id;
      managerId.value = id; // a retry after a failed assignment reuses it
      emit("created");
    }
    emit(
      "update",
      await api<ParcelDetail>(`parcels/${props.detail.id}/manager`, "PUT", {
        ...props.where,
        managerId: id,
        individual: kind.value === "individual",
      }),
    );
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <form class="flex flex-col gap-3" @submit.prevent="save">
    <fieldset class="flex flex-col gap-1.5 text-sm text-stone-700">
      <legend class="sr-only">Managed by</legend>
      <label class="flex items-center gap-2">
        <input v-model="kind" type="radio" value="company" class="accent-teal-700" />
        A management company or realtor
      </label>
      <label class="flex items-center gap-2">
        <input v-model="kind" type="radio" value="individual" class="accent-teal-700" />
        An individual landlord
      </label>
      <label class="flex items-center gap-2">
        <input v-model="kind" type="radio" value="unknown" class="accent-teal-700" />
        Don't know
      </label>
    </fieldset>

    <template v-if="kind === 'company'">
      <label class="label">
        Company
        <select v-model="managerId" class="field" required>
          <option :value="null" disabled>Choose…</option>
          <option v-for="m in managers" :key="m.id" :value="m.id">{{ m.name }}</option>
          <option :value="NEW">+ Add a new company…</option>
        </select>
      </label>
      <template v-if="managerId === NEW">
        <label class="label">
          Company name
          <input
            v-model="name"
            class="field"
            required
            maxlength="100"
            placeholder="Acme Property Management"
          />
        </label>
        <label class="label">
          Office address <span class="font-normal text-stone-400">(optional)</span>
          <input
            v-model="address"
            class="field"
            maxlength="200"
            placeholder="100 Main St, Somerville, MA 02145"
          />
        </label>
      </template>
    </template>

    <p
      v-if="kind === 'individual'"
      class="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200"
    >
      Don't enter the landlord's name, phone, email or any other personal details. We only record
      that an individual manages this building.
    </p>

    <p
      v-if="error"
      class="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-red-200"
      role="alert"
    >
      {{ error }}
    </p>
    <div class="flex gap-2">
      <button type="submit" class="btn flex-1" :disabled="busy">
        {{ busy ? "Saving…" : "Save" }}
      </button>
      <button type="button" class="btn-ghost" @click="emit('cancel')">Cancel</button>
    </div>
  </form>
</template>
