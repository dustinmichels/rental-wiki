<script setup lang="ts">
import { ArrowLeft, ChevronRight, Download, Info, Menu, Plus } from "@lucide/vue";
import { computed, nextTick, onMounted, ref, shallowRef, watch, watchEffect } from "vue";
import AboutContent from "./components/AboutContent.vue";
import { places } from "./addresses";
import { api } from "./api";
import { AREAS, areaFromPath, median, TOWNS, townName } from "./areas";
import AddressSearch from "./components/AddressSearch.vue";
import ManagerPanel from "./components/ManagerPanel.vue";
import MapView from "./components/MapView.vue";
import Modal from "./components/Modal.vue";
import ParcelPanel from "./components/ParcelPanel.vue";
import type { Manager, ParcelSummary, Place } from "./types";

const base = import.meta.env.BASE_URL;

// The list and map show only rents starting in this year.
const thisYear = new Date().getFullYear();
const year = ref(thisYear);
const dataYears = ref<number[]>([]);
const years = computed(() => [...new Set([thisYear, ...dataYears.value])].sort((a, b) => b - a));
const parcels = ref<ParcelSummary[]>([]);
const managers = ref<(Manager & { buildings: number })[]>([]);
// At most one of these is set: the sidebar shows that building, company, page or full list,
// else the home summary.
const place = ref<Place | null>(null);
const managerId = ref<number | null>(null);
const about = ref(false);
const aboutModal = ref(false); // mobile: About opens over the map instead of in the sidebar
const list = ref<"units" | "managers" | null>(null);
const mapView = ref<InstanceType<typeof MapView>>();
const exportMenu = ref<HTMLDetailsElement>();
const navMenu = ref<HTMLDetailsElement>(); // mobile hamburger

// Close the export and mobile menus on any click except their own toggle (picking an item counts).
function closeMenus(e: MouseEvent) {
  for (const menu of [exportMenu.value, navMenu.value])
    if (menu?.open && !menu.querySelector("summary")!.contains(e.target as Node)) menu.open = false;
}

const pin = computed(() => place.value?.pos ?? null);

// Only the selected area's addresses load. The area is the path (/boston); main.ts mounts this
// page only for an area path.
const area = shallowRef(urlState().area!); // shallow: compared by identity with AREAS entries
const areaParcels = computed(() =>
  parcels.value.filter((p) => area.value.towns.some((t) => p.label.endsWith(`, ${townName(t)}`))),
);
const unitCount = computed(() => areaParcels.value.reduce((n, p) => n + p.units, 0));
// Fetch and index the area's address files while idle so the first search doesn't wait on them.
const preload = () => {
  const idle = window.requestIdleCallback ?? setTimeout; // Safari lacks requestIdleCallback
  idle(() => places(area.value.towns).catch(() => {}));
};
watch(area, preload);

// Median per-person rent per city for the selected and previous year; `pct` scales the bars to
// the highest.
const cities = computed(() => {
  const stats = (rows: ParcelSummary[], city: string) => {
    const rents = rows.filter((p) => p.label.endsWith(`, ${city}`)).flatMap((p) => p.perPerson);
    return { count: rents.length, median: rents.length ? median(rents) : 0 };
  };
  const rows = area.value.towns.map(townName).map((city) => ({
    city,
    years: [
      { year: year.value, ...stats(parcels.value, city) },
      { year: year.value - 1, ...stats(prevParcels.value, city) },
    ],
  }));
  const max = Math.max(1, ...rows.flatMap((r) => r.years.map((y) => y.median)));
  return rows.map((r) => ({
    ...r,
    years: r.years.map((y) => ({ ...y, pct: (y.median / max) * 100 })),
  }));
});
const prevParcels = ref<ParcelSummary[]>([]); // the year before `year`, for the charts
const loadParcels = async () => {
  const y = year.value;
  const [rows, prev] = await Promise.all([
    api<ParcelSummary[]>(`parcels?year=${y}`),
    api<ParcelSummary[]>(`parcels?year=${y - 1}`),
  ]);
  // drop answers for a year no longer selected
  if (y === year.value) [parcels.value, prevParcels.value] = [rows, prev];
  dataYears.value = await api<number[]>("years");
};
watch(year, loadParcels);
const loadManagers = async () => (managers.value = await api<typeof managers.value>("managers"));

function openPlace(p: Place) {
  managerId.value = null;
  about.value = false;
  list.value = null;
  place.value = p;
  mapView.value?.show(p.pos);
}

async function openParcel(id: string) {
  let p = (await places(area.value.towns)).find((p) => p.id === id);
  // A shared link may point into the other area (so Boston loads only for a Boston building):
  // switch to it.
  for (const a of p ? [] : AREAS.filter((a) => a !== area.value)) {
    p = (await places(a.towns)).find((p) => p.id === id);
    if (!p) continue;
    area.value = a; // same tick as openPlace: one history entry, and the map skips framing the area
    break;
  }
  if (p) openPlace(p);
}

function openManager(id: number) {
  place.value = null;
  about.value = false;
  list.value = null;
  managerId.value = id;
}

function home() {
  place.value = null;
  managerId.value = null;
  about.value = false;
  list.value = null;
}

function openAbout() {
  home();
  about.value = true;
}

function openList(which: "units" | "managers") {
  home();
  list.value = which;
}

// Back to the home list with the address search focused: rents are added from a building's page.
async function addData() {
  home();
  await nextTick();
  document.getElementById("address-search")?.focus();
}

// The area is the path; the open building, company, page or list live in the query
// (?parcel=…, ?manager=…, ?about, ?list=…) so they can be shared and back/forward work.
function urlState() {
  const q = new URLSearchParams(location.search);
  const list = q.get("list");
  return {
    area: areaFromPath(location.pathname),
    parcel: q.get("parcel"),
    manager: Number(q.get("manager")) || null,
    about: q.has("about"),
    list: list === "units" || list === "managers" ? (list as "units" | "managers") : null,
  };
}

function openFromUrl() {
  const { area: a, parcel, manager, about, list } = urlState();
  if (!a) return location.reload(); // Back to the home page, which main.ts mounts
  area.value = a;
  if (parcel) openParcel(parcel);
  else if (manager) openManager(manager);
  else if (about) openAbout();
  else if (list) openList(list);
  else home();
}

watch(
  [area, () => place.value?.id ?? null, managerId, about, list],
  ([area, parcel, manager, about, list]) => {
    const now = urlState();
    if (
      area === now.area &&
      parcel === now.parcel &&
      manager === now.manager &&
      about === now.about &&
      list === now.list
    )
      return;
    const page = parcel
      ? `parcel=${parcel}`
      : manager
        ? `manager=${manager}`
        : about
          ? "about"
          : list
            ? `list=${list}`
            : "";
    const url = new URL(location.href);
    url.pathname = `/${area.id}`;
    url.search = page && `?${page}`;
    // A building link that only gained its area replaces the entry, so Back doesn't reopen it.
    if (parcel && parcel === now.parcel) history.replaceState(null, "", url);
    else history.pushState(null, "", url);
  },
);

// Esc clears the selection, unless the key belongs to a form field (e.g. closing search suggestions).
function onKey(e: KeyboardEvent) {
  if (e.key !== "Escape" || e.defaultPrevented) return;
  if ((e.target as HTMLElement).closest("input, textarea, select, [contenteditable]")) return;
  home();
}

onMounted(() => {
  addEventListener("popstate", openFromUrl);
  addEventListener("keydown", onKey);
  addEventListener("click", closeMenus);
  watchEffect(() => (document.title = `RentWiki · ${area.value.name}`));
  openFromUrl();
  loadParcels();
  loadManagers();
  preload();
});
</script>

<template>
  <div class="flex h-dvh flex-col bg-stone-100 text-stone-800 antialiased">
    <header
      class="z-10 flex items-center gap-3 border-b border-stone-200 bg-white/90 px-4 py-3 backdrop-blur sm:px-6 md:grid md:grid-cols-[1fr_auto_1fr]"
    >
      <h1 class="shrink-0 justify-self-start">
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
      <div class="ml-auto flex min-w-0 items-center gap-2 md:ml-0">
        <select v-model="area" aria-label="Area" class="field w-auto min-w-0" @change="home">
          <option v-for="a in AREAS" :key="a.name" :value="a">{{ a.name }}</option>
        </select>
        <select v-model="year" aria-label="Year" class="field w-auto">
          <option v-for="y in years" :key="y" :value="y">{{ y }}</option>
        </select>
      </div>
      <details ref="navMenu" class="relative md:hidden">
        <summary
          class="flex cursor-pointer list-none rounded-full p-2 text-stone-600 hover:bg-teal-50 hover:text-teal-800 [&::-webkit-details-marker]:hidden"
          aria-label="Menu"
        >
          <Menu class="size-5" aria-hidden="true" />
        </summary>
        <div
          class="absolute right-0 z-20 mt-1 flex w-44 flex-col rounded-xl border border-stone-200 bg-white p-1 text-sm shadow-lg"
        >
          <button
            type="button"
            class="flex items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-stone-50 hover:text-teal-800"
            @click="aboutModal = true"
          >
            <Info class="size-4 shrink-0 text-stone-400" aria-hidden="true" />
            About
          </button>
        </div>
      </details>
      <Modal v-if="aboutModal" title="About Rent Wiki" @close="aboutModal = false">
        <div class="flex flex-col gap-2"><AboutContent /></div>
      </Modal>
      <div class="hidden items-center justify-self-end md:flex">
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
        <button type="button" class="btn ml-2 hidden shrink-0 lg:inline-flex" @click="addData">
          <Plus class="size-4" aria-hidden="true" />
          Add data
        </button>
      </div>
    </header>
    <main class="flex min-h-0 flex-1 flex-col md:flex-row">
      <aside
        class="order-2 flex min-h-0 flex-1 flex-col overflow-y-auto border-t border-stone-200 bg-white p-4 md:order-1 md:w-120 md:flex-none md:border-t-0 md:border-r"
      >
        <div class="mb-3 flex items-center justify-between gap-3">
          <p class="text-sm leading-tight text-balance text-stone-500">
            Anonymously share what you pay in rent, to build transparency and tenant power.
          </p>
          <a
            :href="base"
            class="inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium text-teal-700 ring-1 ring-stone-300 hover:bg-teal-50 hover:text-teal-900"
          >
            <ArrowLeft class="size-4" aria-hidden="true" />
            All areas
          </a>
        </div>
        <button
          v-if="place || managerId || about || list"
          class="-ml-3 mb-2 self-start rounded-full px-3 py-1.5 text-base font-medium text-stone-600 hover:bg-teal-50 hover:text-teal-800"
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
        <section v-else-if="about" class="flex grow flex-col gap-2">
          <h2 class="text-xl font-bold tracking-tight text-stone-900">About Rent Wiki</h2>
          <AboutContent />
        </section>
        <section v-else-if="list === 'units'">
          <h2 class="mb-2 text-xs font-semibold tracking-wider text-stone-400 uppercase">
            {{ unitCount }} {{ unitCount === 1 ? "unit" : "units" }} listed for {{ year }}
          </h2>
          <ul class="flex flex-col">
            <li v-for="p in areaParcels" :key="p.id">
              <button
                type="button"
                class="flex w-full justify-between gap-3 rounded-lg px-3 py-1.5 text-left hover:bg-stone-50 hover:text-teal-800"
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
        <section v-else-if="list === 'managers'">
          <h2 class="mb-2 text-xs font-semibold tracking-wider text-stone-400 uppercase">
            {{ managers.length }}
            {{ managers.length === 1 ? "management company" : "management companies" }} listed
          </h2>
          <ul class="flex flex-col">
            <li v-for="m in managers" :key="m.id">
              <button
                type="button"
                class="flex w-full justify-between gap-3 rounded-lg px-3 py-1.5 text-left hover:bg-stone-50 hover:text-teal-800"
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
        <div v-else class="flex flex-1 flex-col gap-4">
          <section class="flex flex-col gap-2">
            <h2 class="text-xl font-bold tracking-tight text-stone-900">Find your building</h2>
            <p class="text-sm text-stone-500">
              Search an address, or zoom in and click any dot on the map. No account needed.
            </p>
            <AddressSearch :towns="area.towns" @pick="openPlace" />
          </section>
          <nav class="flex flex-col">
            <button
              type="button"
              class="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-1.5 text-left font-medium hover:bg-stone-50 hover:text-teal-800"
              @click="openList('units')"
            >
              {{ unitCount }} {{ unitCount === 1 ? "unit" : "units" }} listed for {{ year }}
              <ChevronRight class="size-5 shrink-0 text-stone-400" aria-hidden="true" />
            </button>
            <button
              v-if="managers.length"
              type="button"
              class="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-1.5 text-left font-medium hover:bg-stone-50 hover:text-teal-800"
              @click="openList('managers')"
            >
              {{ managers.length }}
              {{ managers.length === 1 ? "management company" : "management companies" }} listed
              <ChevronRight class="size-5 shrink-0 text-stone-400" aria-hidden="true" />
            </button>
          </nav>
          <section class="mt-auto rounded-xl bg-stone-50 p-3 ring-1 ring-stone-200">
            <h2 class="mb-2 text-xs font-semibold tracking-wider text-stone-400 uppercase">
              Median rent per person
            </h2>
            <dl class="flex flex-col gap-2">
              <div v-for="c in cities" :key="c.city">
                <dt class="mb-0.5 text-sm font-medium text-stone-700">{{ c.city }}</dt>
                <dd
                  v-for="(y, i) in c.years"
                  :key="y.year"
                  class="flex items-center gap-2 text-xs text-stone-500"
                >
                  <span class="w-8 shrink-0">{{ y.year }}</span>
                  <span class="h-2.5 flex-1 rounded-full bg-stone-200">
                    <span
                      class="block h-full rounded-full"
                      :class="i ? 'bg-teal-300' : 'bg-teal-600'"
                      :style="{ width: `${y.pct}%` }"
                    />
                  </span>
                  <span class="w-28 shrink-0 text-right">
                    <template v-if="y.count">
                      ${{ y.median.toLocaleString("en-US") }} · {{ y.count }}
                      {{ y.count === 1 ? "unit" : "units" }}
                    </template>
                    <template v-else>No rents yet</template>
                  </span>
                </dd>
              </div>
            </dl>
          </section>
        </div>
      </aside>
      <MapView
        ref="mapView"
        class="order-1 h-[45dvh] md:order-2 md:h-auto md:flex-1"
        :parcels="areaParcels"
        :towns="area.towns"
        :pin
        @select="openParcel"
      />
    </main>
  </div>
</template>
