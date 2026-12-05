<script setup lang="ts">
import { BriefcaseBusiness } from "@lucide/vue";
import { ref, watch } from "vue";
import { api, errorText } from "../api";
import type { Manager, ParcelSummary } from "../types";

type Profile = Manager & { buildings: Omit<ParcelSummary, "units">[] };

const props = defineProps<{ id: number }>();
const emit = defineEmits<{ openParcel: [id: string] }>();

const profile = ref<Profile | null>(null);
const error = ref("");

watch(
  () => props.id,
  async (id) => {
    profile.value = null;
    error.value = "";
    try {
      profile.value = await api<Profile>(`managers/${id}`);
    } catch (e) {
      error.value = errorText(e);
    }
  },
  { immediate: true },
);
</script>

<template>
  <p v-if="error" class="text-sm text-red-700" role="alert">{{ error }}</p>
  <p v-else-if="!profile" class="text-sm text-stone-500">Loading…</p>
  <article v-else class="flex flex-col gap-5">
    <header>
      <h2 class="flex items-center gap-2 text-2xl font-bold tracking-tight text-stone-900">
        <BriefcaseBusiness class="size-7 shrink-0 text-teal-700" aria-hidden="true" />
        {{ profile.name }}
      </h2>
      <p class="mt-1 text-sm text-stone-500">Management company</p>
      <p v-if="profile.address" class="mt-2 text-stone-700">{{ profile.address }}</p>
    </header>
    <section>
      <h3 class="mb-2 text-xs font-semibold tracking-wider text-stone-400 uppercase">
        {{ profile.buildings.length }}
        {{ profile.buildings.length === 1 ? "building" : "buildings" }} managed
      </h3>
      <ul class="flex flex-col gap-1">
        <li v-for="b in profile.buildings" :key="b.id">
          <button
            type="button"
            class="w-full rounded-xl px-3 py-2 text-left text-stone-800 hover:bg-stone-50 hover:text-teal-800"
            @click="emit('openParcel', b.id)"
          >
            {{ b.label }}
          </button>
        </li>
      </ul>
    </section>
  </article>
</template>
