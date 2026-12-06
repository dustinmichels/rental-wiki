<script setup lang="ts">
import { Download, Info, Mail } from "@lucide/vue";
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
const about = ref(false);
const mapView = ref<InstanceType<typeof MapView>>();
const exportMenu = ref<HTMLDetailsElement>();

// Close the export menu on any click except its own toggle (picking a format counts).
function closeExport(e: MouseEvent) {
  const menu = exportMenu.value;
  if (menu?.open && !menu.querySelector("summary")!.contains(e.target as Node)) menu.open = false;
}

// Address is base64-decoded on click so it never appears in plain text in the source or bundle.
function contact() {
  const to = atob("Znc1Y212ampxQG1vem1haWwuY29t");
  location.href = `mailto:${to}?subject=${encodeURIComponent("INQUIRY ABOUT RENTWIKI.ORG")}`;
}

const pin = computed(() => place.value?.pos ?? null);

const loadParcels = async () => (parcels.value = await api<ParcelSummary[]>("parcels"));
const loadManagers = async () => (managers.value = await api<typeof managers.value>("managers"));

function openPlace(p: Place) {
  managerId.value = null;
  about.value = false;
  place.value = p;
  mapView.value?.show(p.pos);
}

async function openParcel(id: string) {
  const p = (await allPlaces()).find((p) => p.id === id);
  if (p) openPlace(p);
}

function openManager(id: number) {
  place.value = null;
  about.value = false;
  managerId.value = id;
}

function home() {
  place.value = null;
  managerId.value = null;
  about.value = false;
}

function openAbout() {
  place.value = null;
  managerId.value = null;
  about.value = true;
}

// The open building, company, or about page lives in the URL (?parcel=…, ?manager=…, ?about)
// so it can be shared and back/forward work.
const urlState = () => {
  const q = new URLSearchParams(location.search);
  return {
    parcel: q.get("parcel"),
    manager: Number(q.get("manager")) || null,
    about: q.has("about"),
  };
};

function openFromUrl() {
  const { parcel, manager, about } = urlState();
  if (parcel) openParcel(parcel);
  else if (manager) openManager(manager);
  else if (about) openAbout();
  else home();
}

watch([() => place.value?.id ?? null, managerId, about], ([parcel, manager, about]) => {
  const now = urlState();
  if (parcel === now.parcel && manager === now.manager && about === now.about) return;
  const url = new URL(location.href);
  url.search = parcel
    ? `?parcel=${parcel}`
    : manager
      ? `?manager=${manager}`
      : about
        ? "?about"
        : "";
  history.pushState(null, "", url);
});

// Esc clears the selection, unless the key belongs to a form field (e.g. closing search suggestions).
function onKey(e: KeyboardEvent) {
  if (e.key !== "Escape" || e.defaultPrevented) return;
  if ((e.target as HTMLElement).closest("input, textarea, select, [contenteditable]")) return;
  home();
}

onMounted(() => {
  addEventListener("popstate", openFromUrl);
  addEventListener("keydown", onKey);
  addEventListener("click", closeExport);
  openFromUrl();
  loadParcels();
  loadManagers();
});
</script>

<template>
  <div class="flex h-dvh flex-col bg-stone-100 text-stone-800 antialiased">
    <header
      class="z-10 flex items-center gap-3 border-b border-stone-200 bg-white/90 px-4 py-3 backdrop-blur sm:px-6 md:grid md:grid-cols-[minmax(max-content,1fr)_auto_minmax(max-content,1fr)]"
    >
      <h1 class="justify-self-start">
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
          Rent <span class="-ml-1 text-teal-700">Wiki</span>
        </button>
      </h1>
      <p class="hidden text-center text-sm leading-tight text-balance md:block">
        <span class="text-stone-500">
          Open database of rent over time, to build transparency and tenant power. Currently limited
          to Somerville, Cambridge, and Medford, MA.
        </span>
      </p>
      <div class="ml-auto flex items-center justify-self-end">
        <details v-if="parcels.length" ref="exportMenu" class="relative">
          <summary
            class="flex cursor-pointer list-none items-center gap-1.5 rounded-full px-4 py-2 text-sm font-medium text-stone-600 hover:bg-teal-50 hover:text-teal-800 [&::-webkit-details-marker]:hidden"
          >
            <Download class="size-4" aria-hidden="true" />
            Export
          </summary>
          <div
            class="absolute right-0 mt-1 flex w-36 flex-col rounded-xl border border-stone-200 bg-white p-1 text-sm shadow-lg"
          >
            <a
              v-for="f in ['csv', 'geojson']"
              :key="f"
              :href="`/api/export/${f}`"
              download
              class="flex items-center gap-2 rounded-lg px-3 py-2 hover:bg-stone-50 hover:text-teal-800"
            >
              <Download class="size-4 shrink-0 text-stone-400" aria-hidden="true" />
              {{ f === "csv" ? "CSV" : "GeoJSON" }}
            </a>
          </div>
        </details>
        <button
          type="button"
          class="flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-medium text-stone-600 hover:bg-teal-50 hover:text-teal-800"
          @click="openAbout"
        >
          <Info class="size-4" aria-hidden="true" />
          About
        </button>
      </div>
    </header>
    <main class="flex min-h-0 flex-1 flex-col md:flex-row">
      <aside
        class="order-2 min-h-0 flex-1 overflow-y-auto border-t border-stone-200 bg-white p-5 md:order-1 md:w-md md:flex-none md:border-t-0 md:border-r"
      >
        <button
          v-if="place || managerId || about"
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
        <section v-else-if="about" class="flex flex-col gap-3">
          <h2 class="text-2xl font-bold tracking-tight text-stone-900">
            About Camberville Rental Wiki
          </h2>
          <p class="text-stone-600">
            Landlords are free to hike rents as they please, especially when new tenants move in who
            don't know what the previous renters paid.
          </p>
          <p class="text-stone-600">
            This community-run wiki of rental history shifts the balance of power. Knowing what
            others pay in your neighborhood, and how that has changed over time, lets you push back
            against unfair rent hikes.
          </p>
          <p class="text-sm text-stone-500">
            By: Dustin Michels ·
            <a
              href="https://dustinmichels.com/"
              target="_blank"
              rel="noopener"
              class="text-teal-700 underline hover:text-teal-900"
              >Website</a
            >
            ·
            <a
              href="https://github.com/dustinmichels"
              target="_blank"
              rel="noopener"
              class="text-teal-700 underline hover:text-teal-900"
              >GitHub</a
            >
          </p>
          <button type="button" class="btn self-start" @click="contact">
            <Mail class="size-4" aria-hidden="true" />
            Contact
          </button>
        </section>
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
              {{ parcels.length }}
              {{ parcels.length === 1 ? "building" : "buildings" }} with rents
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
                    {{ m.buildings }}
                    {{ m.buildings === 1 ? "building" : "buildings" }}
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
