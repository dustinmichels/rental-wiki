<script setup lang="ts">
import { Check, ChevronRight, Code, Download, Info, Mail, Plus } from "@lucide/vue";
import { computed, nextTick, onMounted, ref, shallowRef, watch } from "vue";
import { places } from "./addresses";
import { api } from "./api";
import { AREAS, median, TOWNS, townName } from "./areas";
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
const dataInfo = ref(false);
const privacy = [
  "No accounts or sign-up",
  "No cookies, ads, or analytics",
  "IP addresses are never stored",
];
const list = ref<"units" | "managers" | null>(null);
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

// Only the selected area's addresses load. Boston is in the URL (?area=boston).
const area = shallowRef(urlState().area); // shallow: compared by identity with AREAS entries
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

// The area (unless the default), and the open building, company, page or list live in the URL
// (?area=…, ?parcel=…, ?manager=…, ?about, ?list=…) so they can be shared and back/forward work.
function urlState() {
  const q = new URLSearchParams(location.search);
  const list = q.get("list");
  return {
    area: AREAS.find((a) => a.id === q.get("area")) ?? AREAS[0]!,
    parcel: q.get("parcel"),
    manager: Number(q.get("manager")) || null,
    about: q.has("about"),
    list: list === "units" || list === "managers" ? (list as "units" | "managers") : null,
  };
}

function openFromUrl() {
  const { area: a, parcel, manager, about, list } = urlState();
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
    const q = [area === AREAS[0] ? "" : `area=${area.id}`, page].filter(Boolean).join("&");
    const url = new URL(location.href);
    url.search = q && `?${q}`;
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
  addEventListener("click", closeExport);
  openFromUrl();
  loadParcels();
  loadManagers();
  preload();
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
          Anonymously share what you pay in rent, to build transparency and tenant power.
          <em>Currently serving the Boston area.</em>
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
        class="order-2 flex min-h-0 flex-1 flex-col overflow-y-auto border-t border-stone-200 bg-white p-4 md:order-1 md:w-120 md:flex-none md:border-t-0 md:border-r"
      >
        <div class="mb-3 flex items-center justify-between gap-3">
          <div class="flex items-center gap-2">
            <select v-model="area" aria-label="Area" class="field w-auto" @change="home">
              <option v-for="a in AREAS" :key="a.name" :value="a">{{ a.name }}</option>
            </select>
            <select v-model="year" aria-label="Year" class="field w-auto">
              <option v-for="y in years" :key="y" :value="y">{{ y }}</option>
            </select>
          </div>
          <button type="button" class="btn hidden shrink-0 md:inline-flex" @click="addData">
            <Plus class="size-4" aria-hidden="true" />
            Add data
          </button>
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
          <p class="text-stone-600">
            When a lease turns over, landlords can raise the rent as much as they like, and new
            tenants rarely know what the last ones paid.
          </p>
          <p class="text-stone-600">
            Rent Wiki is a shared record of what people actually pay, built by renters. See what
            your neighbors pay and how rents have changed over time, so you can spot an unfair
            increase and push back.
          </p>
          <div class="mt-2 flex flex-col gap-2 rounded-xl border border-stone-200 bg-stone-50 p-4">
            <a
              href="https://github.com/dustinmichels/rental-wiki"
              target="_blank"
              rel="noopener"
              class="flex items-center gap-2 font-semibold text-teal-700 hover:text-teal-900"
            >
              <Code class="size-5" aria-hidden="true" />
              Open source on GitHub
            </a>
            <ul class="flex flex-col gap-1 text-sm text-stone-600">
              <li v-for="item in privacy" :key="item" class="flex items-center gap-2">
                <Check class="size-4 shrink-0 text-teal-600" aria-hidden="true" />
                {{ item }}
              </li>
            </ul>
            <button
              type="button"
              class="self-start text-sm text-teal-700 underline hover:text-teal-900"
              @click="dataInfo = true"
            >
              How your data is handled
            </button>
          </div>
          <Modal v-if="dataInfo" title="How your data is handled" @close="dataInfo = false">
            <div class="flex flex-col gap-3 text-sm text-stone-600">
              <p>
                Rent Wiki runs on Cloudflare Workers and stores data in a Cloudflare D1 database.
                There are no accounts, cookies, ads, or analytics. What gets stored:
              </p>
              <ul class="list-disc pl-5">
                <li>
                  What you enter: units, rents, bedrooms, bathrooms, management companies, and edit
                  notes. All of it is public.
                </li>
                <li>
                  A random ID kept in your browser, stored on the server only as a hash, so you can
                  fix or delete your own entries for 24 hours.
                </li>
                <li>
                  A keyed hash of your IP address in the edit log, never the address itself, so
                  changes can be reviewed and abuse traced.
                </li>
                <li>The time of each change, and a log of every edit so mistakes can be undone.</li>
              </ul>
              <p>
                The code is open source on
                <a
                  href="https://github.com/dustinmichels/rental-wiki"
                  target="_blank"
                  rel="noopener"
                  class="text-teal-700 underline hover:text-teal-900"
                  >GitHub</a
                >, so you can check all of this yourself.
              </p>
            </div>
          </Modal>
          <p class="mt-auto pt-4 text-sm text-stone-500">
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
