<script setup lang="ts">
import {
  type GeoJSONSource,
  Map as MapLibre,
  Marker,
  NavigationControl,
  Popup,
  setWorkerUrl,
} from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { Layers, LoaderCircle } from "@lucide/vue";
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { FeatureCollection } from "geojson";
import { allOutlines, allPlaces, censusAreas } from "../addresses";
import { medians } from "../areas";
import type { LatLng, ParcelSummary } from "../types";

// The worker is loaded relative to the library file by default, which breaks once Vite bundles it.
setWorkerUrl(new URL(workerUrl, location.href).href);

// Every parcel outline is drawn from this zoom on (all towns load then, ~2.5 MB gzipped).
const PARCEL_ZOOM = 15;
const MIN_ZOOM = 10;
// Zoomed out, census areas show the median of their units' latest rents: tracts, then block
// groups from BLOCK_GROUP_ZOOM until the parcels take over.
const BLOCK_GROUP_ZOOM = 13;
const AREAS = [
  { id: "tracts", minzoom: MIN_ZOOM, maxzoom: BLOCK_GROUP_ZOOM },
  { id: "blockgroups", minzoom: BLOCK_GROUP_ZOOM, maxzoom: PARCEL_ZOOM },
] as const;
const LAYERS = ["all-parcels", ...AREAS.map((a) => `${a.id}-fill`)];
// OpenFreeMap styles; the muted positron lets the parcel overlay stand out.
const BASEMAPS = ["positron", "liberty", "bright", "dark", "fiord"];
const styleUrl = (name: string) => `https://tiles.openfreemap.org/styles/${name}`;

const props = defineProps<{ parcels: ParcelSummary[]; pin: LatLng | null }>();
const emit = defineEmits<{ select: [id: string] }>();

const el = ref<HTMLElement>();
let map: MapLibre;
let ready = false;
let allLoaded = false;
let outlines: FeatureCollection = { type: "FeatureCollection", features: [] };
const loading = ref(true);
const basemap = ref(BASEMAPS[0]!);
const pinMarker = new Marker({ color: "#134e4a" });
const tooltip = new Popup({ closeButton: false, closeOnClick: false, offset: 10 });

// Detail slider: each step jumps to a zoom inside its level, and follows the map's zoom.
const DETAIL = [
  { name: "Tracts", zoom: 12 },
  { name: "Block groups", zoom: 14 },
  { name: "Parcels", zoom: 16 },
];
const levelAt = (z: number) => (z < BLOCK_GROUP_ZOOM ? 0 : z < PARCEL_ZOOM ? 1 : 2);
const level = ref(0);
const setLevel = (i: number) => map.easeTo({ zoom: DETAIL[i]!.zoom });

function drawParcels() {
  if (!ready) return;
  drawAreas();
  // Claimed (has data) parcels get a light teal fill, the rest a faint grey.
  const claimed = props.parcels.map((p) => p.id);
  map.setPaintProperty("all-parcels", "fill-color", [
    "case",
    ["in", ["get", "id"], ["literal", claimed]],
    "rgba(94, 234, 212, 0.35)",
    "rgba(120, 113, 108, 0.3)",
  ]);
}

// Recomputed from props.parcels on every change, so new rents show up right away.
async function drawAreas() {
  const levels = await Promise.all(AREAS.map((a) => censusAreas(a.id))).catch(() => null);
  if (!levels || !ready) return; // a basemap switch redraws once the new style loads
  AREAS.forEach((a, i) =>
    (map.getSource(a.id) as GeoJSONSource).setData({
      type: "FeatureCollection",
      features: medians(levels[i]!, props.parcels),
    }),
  );
}

async function loadAllParcels() {
  if (!ready || allLoaded || map.getZoom() < PARCEL_ZOOM) return;
  allLoaded = true;
  const loaded = await Promise.all([allPlaces(), allOutlines()]).catch(() => null);
  if (!loaded) return void (allLoaded = false); // retry on the next zoom
  const [places, features] = loaded;
  const labels = new Map<string, string>(); // a parcel with several addresses shows the first
  for (const p of places) if (!labels.has(p.id)) labels.set(p.id, p.label);
  for (const f of features) f.properties!.label = labels.get(f.properties!.id);
  outlines = { type: "FeatureCollection", features };
  // Mid basemap switch the source is gone; addOverlay picks `outlines` up when it re-adds it.
  if (ready) (map.getSource("all-parcels") as GeoJSONSource).setData(outlines);
}

// Our sources and layers; a new basemap style drops them, so this runs on every style load.
function addOverlay() {
  map.addSource("all-parcels", { type: "geojson", data: outlines });
  map.addLayer({
    id: "all-parcels",
    type: "fill",
    source: "all-parcels",
    minzoom: PARCEL_ZOOM,
  });
  map.addLayer({
    id: "parcel-outlines",
    type: "line",
    source: "all-parcels",
    minzoom: PARCEL_ZOOM,
    paint: {
      "line-color": "#78716c",
      "line-opacity": 0.6,
      "line-width": ["interpolate", ["linear"], ["zoom"], 15, 0.5, 18, 1.5],
    },
  });
  for (const { id, minzoom, maxzoom } of AREAS) {
    map.addSource(id, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({
      id: `${id}-fill`,
      type: "fill",
      source: id,
      minzoom,
      maxzoom,
      paint: {
        "fill-color": [
          "interpolate",
          ["linear"],
          ["coalesce", ["get", "median"], 0],
          0,
          "rgba(0, 0, 0, 0)", // no rents yet
          1,
          "#ccfbf1",
          800,
          "#5eead4",
          1300,
          "#0d9488",
          2000,
          "#134e4a",
        ],
        "fill-opacity": 0.55,
      },
    });
    map.addLayer({
      id: `${id}-line`,
      type: "line",
      source: id,
      minzoom,
      maxzoom,
      paint: { "line-color": "#0f766e", "line-opacity": 0.5, "line-width": 1 },
    });
    map.addLayer({
      id: `${id}-median`,
      type: "symbol",
      source: id,
      minzoom,
      maxzoom,
      filter: ["has", "median"],
      layout: {
        "text-field": [
          "concat",
          "$",
          ["number-format", ["get", "median"], { locale: "en-US" }],
          "/person",
        ],
        "text-font": ["Noto Sans Regular"], // in every OpenFreeMap style's glyphs
        "text-size": 12,
      },
      paint: { "text-color": "#1c1917", "text-halo-color": "#fff", "text-halo-width": 1.5 },
    });
  }
  // Border around Cambridge, Somerville and Medford: a soft halo under a dashed line.
  // Absolute: MapLibre fetches GeoJSON in its worker, where a relative URL would not resolve.
  const areaUrl = new URL(`${import.meta.env.BASE_URL}addresses/area.json`, location.href).href;
  map.addSource("area", { type: "geojson", data: areaUrl });
  map.addLayer({
    id: "area-halo",
    type: "line",
    source: "area",
    paint: { "line-color": "#0f766e", "line-opacity": 0.15, "line-width": 8 },
  });
  map.addLayer({
    id: "area-line",
    type: "line",
    source: "area",
    paint: { "line-color": "#134e4a", "line-width": 2, "line-dasharray": [3, 2] },
  });
  ready = true;
  loading.value = false;
  drawParcels();
  loadAllParcels();
}

function drawPin() {
  if (props.pin) pinMarker.setLngLat([props.pin.lng, props.pin.lat]).addTo(map);
  else pinMarker.remove();
}

// Initial view: Cambridge, Somerville and Medford, MA; the header logo flies back here.
const HOME = { center: [-71.105, 42.395] as [number, number], zoom: 12.5 };

onMounted(() => {
  map = new MapLibre({
    container: el.value!,
    style: styleUrl(basemap.value),
    center: HOME.center,
    zoom: HOME.zoom,
    minZoom: MIN_ZOOM,
    attributionControl: { compact: true },
  });
  map.addControl(new NavigationControl({ showCompass: false }), "top-right");
  level.value = levelAt(map.getZoom());
  map.on("zoom", () => (level.value = levelAt(map.getZoom())));

  map.on("style.load", addOverlay);
  map.on("load", () => {
    // MapLibre opens the compact attribution on first render; start it collapsed.
    el.value!.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
  });
  map.on("zoomend", loadAllParcels);

  map.on("mousemove", (e) => {
    const [hit] = ready ? map.queryRenderedFeatures(e.point, { layers: LAYERS }) : [];
    map.getCanvas().style.cursor = hit ? "pointer" : "";
    if (hit) tooltip.setLngLat(e.lngLat).setText(hit.properties.label).addTo(map);
    else tooltip.remove();
  });
  map.on("mouseout", () => tooltip.remove());

  map.on("click", (e) => {
    const [hit] = ready ? map.queryRenderedFeatures(e.point, { layers: LAYERS }) : [];
    const p = hit?.properties;
    if (hit?.layer.id === "all-parcels") emit("select", p!.id);
    else if (p)
      map.fitBounds(
        [
          [p.w, p.s],
          [p.e, p.n],
        ],
        { maxZoom: PARCEL_ZOOM + 1, padding: 40 },
      );
    else if (map.getZoom() < PARCEL_ZOOM) map.flyTo({ center: e.lngLat, zoom: PARCEL_ZOOM + 1 });
  });

  drawPin();
});

onBeforeUnmount(() => map.remove());

watch(() => props.parcels, drawParcels);
watch(() => props.pin, drawPin);
watch(basemap, (name) => {
  ready = false;
  tooltip.remove();
  map.setStyle(styleUrl(name), { diff: false }); // a full reload fires style.load
});

defineExpose({
  show(pos: LatLng, zoom = Math.max(map.getZoom(), 17)) {
    map.flyTo({ center: [pos.lng, pos.lat], zoom });
  },
  reset() {
    map.flyTo(HOME);
  },
});
</script>

<template>
  <!-- Inner container: Vue's class patching on the root would wipe MapLibre's own classes. -->
  <div class="relative">
    <div ref="el" class="size-full"></div>
    <!-- Square icon button; the invisible native select on top opens the basemap list. -->
    <div
      class="absolute bottom-2.5 left-2.5 grid size-8 place-items-center rounded-md border border-stone-300 bg-white text-stone-700 shadow-sm focus-within:ring-2 focus-within:ring-teal-700 hover:bg-stone-50"
      title="Basemap"
    >
      <Layers class="size-4" aria-hidden="true" />
      <select
        v-model="basemap"
        aria-label="Basemap"
        class="absolute inset-0 cursor-pointer opacity-0"
      >
        <option v-for="b in BASEMAPS" :key="b" :value="b">
          {{ b[0]!.toUpperCase() + b.slice(1) }}
        </option>
      </select>
    </div>
    <div
      class="absolute top-2.5 right-12 flex w-56 flex-col rounded-md border border-stone-300 bg-white px-3 py-1 shadow-sm"
    >
      <input
        type="range"
        min="0"
        :max="DETAIL.length - 1"
        step="1"
        :value="level"
        aria-label="Detail level"
        :aria-valuetext="DETAIL[level]!.name"
        class="w-full accent-teal-700"
        @input="setLevel(Number(($event.target as HTMLInputElement).value))"
      />
      <div class="flex justify-between text-xs text-stone-500">
        <span
          v-for="(d, i) in DETAIL"
          :key="d.name"
          :class="{ 'font-semibold text-teal-800': i === level }"
        >
          {{ d.name }}
        </span>
      </div>
    </div>
    <div
      v-if="loading"
      class="absolute inset-0 grid place-items-center bg-stone-100"
      role="status"
      aria-label="Loading map"
    >
      <LoaderCircle class="size-8 animate-spin text-stone-500" />
    </div>
  </div>
</template>
