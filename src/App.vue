<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { allPlaces } from "./addresses";
import { api } from "./api";
import AddressSearch from "./components/AddressSearch.vue";
import ManagerPanel from "./components/ManagerPanel.vue";
import MapView from "./components/MapView.vue";
import ParcelPanel from "./components/ParcelPanel.vue";
import type { Manager, ParcelSummary, Place } from "./types";

const base = import.meta.env.BASE_URL;

const parcels = ref<ParcelSummary[]>([]);
const managers = ref<(Manager & { buildings: number })[]>([]);
// At most one of these is set: the sidebar shows that building or company, else the home list.
const place = ref<Place | null>(null);
const managerId = ref<number | null>(null);
const mapView = ref<InstanceType<typeof MapView>>();

const pin = computed(() => place.value?.pos ?? null);

const loadParcels = async () => (parcels.value = await api<ParcelSummary[]>("parcels"));
const loadManagers = async () => (managers.value = await api<typeof managers.value>("managers"));

function openPlace(p: Place) {
  managerId.value = null;
  place.value = p;
  mapView.value?.show(p.pos);
}

async function openParcel(id: string) {
  const p = (await allPlaces()).find((p) => p.id === id);
  if (p) openPlace(p);
}

function openManager(id: number) {
  place.value = null;
  managerId.value = id;
}

function home() {
  place.value = null;
  managerId.value = null;
}

// The open building or company lives in the URL (?parcel=… or ?manager=…) so it can be shared
// and back/forward work.
const urlState = () => {
  const q = new URLSearchParams(location.search);
  return { parcel: q.get("parcel"), manager: Number(q.get("manager")) || null };
};

function openFromUrl() {
  const { parcel, manager } = urlState();
  if (parcel) openParcel(parcel);
  else if (manager) openManager(manager);
  else home();
}

watch([() => place.value?.id ?? null, managerId], ([parcel, manager]) => {
  const now = urlState();
  if (parcel === now.parcel && manager === now.manager) return;
  const url = new URL(location.href);
  url.search = parcel ? `?parcel=${parcel}` : manager ? `?manager=${manager}` : "";
  history.pushState(null, "", url);
});

onMounted(() => {
  addEventListener("popstate", openFromUrl);
  openFromUrl();
  loadParcels();
  loadManagers();
});
</script>

<template>
  <div class="flex h-dvh flex-col bg-stone-100 text-stone-800 antialiased">
    <header
      class="z-10 flex items-center gap-3 border-b border-stone-200 bg-white/90 px-4 py-3 backdrop-blur sm:px-6"
    >
      <h1>
        <button
          type="button"
          class="group flex items-center gap-2 rounded-lg text-xl font-black tracking-tight text-stone-900 transition-transform duration-150 focus-visible:outline-2 focus-visible:outline-teal-700 motion-safe:active:scale-90"
          @click="
            home();
            mapView?.reset();
          "
        >
          <img
            :src="`${base}logo.svg`"
            alt=""
            class="size-8 rounded-lg shadow-sm transition-transform duration-200 motion-safe:group-hover:scale-110"
          />
          rental<span class="-ml-2 text-teal-700">·wiki</span>
        </button>
      </h1>
      <p class="hidden text-sm text-stone-500 md:block">
        What renters actually pay in Somerville · Cambridge · Medford
      </p>
    </header>
    <main class="flex min-h-0 flex-1 flex-col md:flex-row">
      <aside
        class="order-2 min-h-0 flex-1 overflow-y-auto border-t border-stone-200 bg-white p-5 md:order-1 md:w-md md:flex-none md:border-t-0 md:border-r"
      >
        <button
          v-if="place || managerId"
          class="-ml-3 mb-3 rounded-full px-4 py-2 text-base font-medium text-stone-600 hover:bg-teal-50 hover:text-teal-800"
          @click="home"
        >
          ← All buildings
        </button>
        <ParcelPanel
          v-if="place"
          :place
          :managers
          @changed="
            loadParcels();
            loadManagers();
          "
          @managers-changed="loadManagers"
          @open-manager="openManager"
        />
        <ManagerPanel v-else-if="managerId" :id="managerId" @open-parcel="openParcel" />
        <div v-else class="flex flex-col gap-6">
          <section class="flex flex-col gap-2">
            <h2 class="text-2xl font-bold tracking-tight text-stone-900">Find your building</h2>
            <p class="text-sm text-stone-500">
              Search an address, or zoom in and click any dot on the map. No account needed.
            </p>
            <AddressSearch @pick="openPlace" />
          </section>
          <section>
            <h2 class="mb-2 text-xs font-semibold tracking-wider text-stone-400 uppercase">
              {{ parcels.length }} {{ parcels.length === 1 ? "building" : "buildings" }} with rents
            </h2>
            <ul class="flex flex-col gap-1">
              <li v-for="p in parcels" :key="p.id">
                <button
                  type="button"
                  class="flex w-full justify-between gap-3 rounded-xl px-3 py-2 text-left hover:bg-stone-50 hover:text-teal-800"
                  @click="openParcel(p.id)"
                >
                  <span class="truncate font-medium">{{ p.label }}</span>
                  <span class="shrink-0 text-sm text-stone-500">
                    {{ p.units }} {{ p.units === 1 ? "unit" : "units" }}
                  </span>
                </button>
              </li>
            </ul>
          </section>
          <section v-if="managers.length">
            <h2 class="mb-2 text-xs font-semibold tracking-wider text-stone-400 uppercase">
              Management companies
            </h2>
            <ul class="flex flex-col gap-1">
              <li v-for="m in managers" :key="m.id">
                <button
                  type="button"
                  class="flex w-full justify-between gap-3 rounded-xl px-3 py-2 text-left hover:bg-stone-50 hover:text-teal-800"
                  @click="openManager(m.id)"
                >
                  <span class="truncate font-medium">{{ m.name }}</span>
                  <span class="shrink-0 text-sm text-stone-500">
                    {{ m.buildings }} {{ m.buildings === 1 ? "building" : "buildings" }}
                  </span>
                </button>
              </li>
            </ul>
          </section>
        </div>
      </aside>
      <MapView
        ref="mapView"
        class="order-1 h-[45dvh] md:order-2 md:h-auto md:flex-1"
        :parcels
        :pin
        @select="openParcel"
      />
    </main>
  </div>
</template>
