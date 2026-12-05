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
import { LoaderCircle } from "@lucide/vue";
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { Feature, FeatureCollection, Point } from "geojson";
import { allPlaces } from "../addresses";
import type { LatLng, ParcelSummary } from "../types";

// The worker is loaded relative to the library file by default, which breaks once Vite bundles it.
setWorkerUrl(new URL(workerUrl, location.href).href);

// Every parcel is drawn from this zoom on (all towns load then, ~1 MB gzipped).
const PARCEL_ZOOM = 15;
const LAYERS = ["all-parcels", "data-parcels"];

const props = defineProps<{ parcels: ParcelSummary[]; pin: LatLng | null }>();
const emit = defineEmits<{ select: [id: string] }>();

const el = ref<HTMLElement>();
let map: MapLibre;
let ready = false;
let allLoaded = false;
const loading = ref(true);
const pinMarker = new Marker({ color: "#134e4a" });
const tooltip = new Popup({ closeButton: false, closeOnClick: false, offset: 10 });

const point = (id: string, label: string, pos: LatLng): Feature<Point> => ({
  type: "Feature",
  properties: { id, label },
  geometry: { type: "Point", coordinates: [pos.lng, pos.lat] },
});

function drawParcels() {
  if (!ready) return;
  (map.getSource("data-parcels") as GeoJSONSource).setData({
    type: "FeatureCollection",
    features: props.parcels.map((p) => point(p.id, p.label, p)),
  });
}

async function loadAllParcels() {
  if (!ready || allLoaded || map.getZoom() < PARCEL_ZOOM) return;
  allLoaded = true;
  const places = await allPlaces().catch(() => null);
  if (!places) return void (allLoaded = false); // retry on the next zoom
  const seen = new Set<string>(); // a parcel with several addresses gets one dot
  const features = places.flatMap((p) =>
    seen.has(p.id) ? [] : (seen.add(p.id), [point(p.id, p.label, p.pos)]),
  );
  (map.getSource("all-parcels") as GeoJSONSource).setData({ type: "FeatureCollection", features });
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
    style: "https://tiles.openfreemap.org/styles/liberty",
    center: HOME.center,
    zoom: HOME.zoom,
    minZoom: 10,
    attributionControl: { compact: true },
  });
  map.addControl(new NavigationControl({ showCompass: false }), "top-right");

  map.on("load", () => {
    // MapLibre opens the compact attribution on first render; start it collapsed.
    el.value!.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
    const empty: FeatureCollection = { type: "FeatureCollection", features: [] };
    map.addSource("all-parcels", { type: "geojson", data: empty });
    map.addSource("data-parcels", { type: "geojson", data: empty });
    map.addLayer({
      id: "all-parcels",
      type: "circle",
      source: "all-parcels",
      minzoom: PARCEL_ZOOM,
      paint: {
        "circle-color": "#78716c",
        "circle-opacity": 0.6,
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 15, 3, 18, 7],
        "circle-stroke-color": "#fff",
        "circle-stroke-width": 1,
      },
    });
    map.addLayer({
      id: "data-parcels",
      type: "circle",
      source: "data-parcels",
      paint: {
        "circle-color": "#0d9488",
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 5, 18, 10],
        "circle-stroke-color": "#fff",
        "circle-stroke-width": 2,
      },
    });
    ready = true;
    loading.value = false;
    drawParcels();
    loadAllParcels();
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
    if (hit) emit("select", hit.properties.id);
    else if (map.getZoom() < PARCEL_ZOOM) map.flyTo({ center: e.lngLat, zoom: PARCEL_ZOOM + 1 });
  });

  drawPin();
});

onBeforeUnmount(() => map.remove());

watch(() => props.parcels, drawParcels);
watch(() => props.pin, drawPin);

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
