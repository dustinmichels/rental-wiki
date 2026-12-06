<script setup lang="ts">
import { onMounted } from "vue";
import { AREAS, townName } from "./areas";

const base = import.meta.env.BASE_URL;

// Opening an area is a full page load, so warm the browser cache for it: the area page's code
// while idle, and an area's data once the pointer or focus reaches its link. The browser keeps
// prefetches across the navigation (Safari ignores them), and public/_headers lets them be reused.
onMounted(() => (window.requestIdleCallback ?? setTimeout)(() => import("./App.vue")));
const prefetched = new Set<string>();
function prefetch(towns: string[]) {
  for (const file of ["area", "tracts", "blockgroups", ...towns]) {
    if (prefetched.has(file)) continue;
    prefetched.add(file);
    const link = Object.assign(document.createElement("link"), {
      rel: "prefetch",
      href: `${base}addresses/${file}.json`,
    });
    document.head.append(link);
  }
}
</script>

<template>
  <div class="min-h-dvh bg-stone-100 text-stone-800 antialiased">
    <header class="border-b border-stone-200 bg-white/90 px-4 py-3 sm:px-6">
      <h1 class="flex items-center gap-2 text-xl font-black tracking-tight text-stone-900">
        <img :src="`${base}logo.svg`" alt="" class="size-8 rounded-lg shadow-sm" />
        Rent <span class="-ml-1 text-teal-700">Wiki</span>
      </h1>
    </header>
    <main class="mx-auto flex max-w-md flex-col gap-4 p-6">
      <p class="text-stone-500">
        Anonymously share what you pay in rent, to build transparency and tenant power.
      </p>
      <h2 class="text-lg font-semibold text-stone-900">Pick an area</h2>
      <ul class="flex flex-col gap-2">
        <li v-for="a in AREAS" :key="a.id">
          <a
            :href="`${base}${a.id}`"
            @pointerenter="prefetch(a.towns)"
            @focus="prefetch(a.towns)"
            class="block rounded-lg border border-stone-200 bg-white p-4 hover:border-teal-700 hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-teal-700"
          >
            <span class="font-semibold text-stone-900">{{ a.name }}</span>
            <span class="block text-sm text-stone-500">{{ a.towns.map(townName).join(", ") }}</span>
          </a>
        </li>
      </ul>
    </main>
  </div>
</template>
