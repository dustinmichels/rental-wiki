<script setup lang="ts">
import { ref } from "vue";
import { api, errorText } from "./api";

// "Recent changes" at /admin: every edit, newest first, each with a revert button. The token is
// the ADMIN_TOKEN secret, kept in sessionStorage for this tab only.
type AdminEdit = {
  id: number;
  entity: "parcel" | "manager" | "unit" | "rent";
  entityId: string;
  action: "create" | "update" | "delete" | "flag" | "hide";
  before: unknown;
  after: unknown;
  note: string | null;
  ip: string;
  createdAt: string;
  place: string | null;
};
const PAGE = 100; // the worker's page size

const token = ref<string>(sessionStorage.adminToken ?? "");
const ip = ref(""); // show only this IP hash's edits
const rows = ref<AdminEdit[]>([]);
const more = ref(false);
const error = ref("");

const admin = <T>(path: string, method = "GET") =>
  api<T>(path, method, undefined, { Authorization: `Bearer ${token.value}` });

async function load(older = false) {
  error.value = "";
  const q = new URLSearchParams();
  if (ip.value) q.set("ip", ip.value);
  if (older) q.set("before", String(rows.value.at(-1)!.id));
  try {
    const page = await admin<AdminEdit[]>(`admin/edits?${q}`);
    rows.value = older ? [...rows.value, ...page] : page;
    more.value = page.length === PAGE;
    sessionStorage.adminToken = token.value;
  } catch (e) {
    error.value = errorText(e);
  }
}

async function revert(e: AdminEdit) {
  if (!confirm(`Revert edit #${e.id}?`)) return;
  try {
    await admin(`admin/edits/${e.id}/revert`, "POST");
    await load();
  } catch (err) {
    error.value = errorText(err);
  }
}

// Reverts every edit from the filtered IP hash, newest first. The worker does a few per call.
async function revertAll() {
  if (!confirm(`Revert every edit from IP ${ip.value.slice(0, 8)}?`)) return;
  const failed: string[] = [];
  let next: number | null = null;
  try {
    do {
      const r: { failed: { id: number; error: string }[]; next: number | null } = await admin(
        `admin/ips/${ip.value}/revert${next ? `?before=${next}` : ""}`,
        "POST",
      );
      failed.push(...r.failed.map((f) => `#${f.id}: ${f.error}`));
      next = r.next;
    } while (next);
  } catch (err) {
    failed.push(errorText(err));
  }
  await load();
  error.value = failed.join("; ");
}

function byIp(hash: string) {
  ip.value = ip.value === hash ? "" : hash;
  load();
}

const json = (v: unknown) => (v == null ? "" : JSON.stringify(v));
const when = (t: string) =>
  new Date(t).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });

if (token.value) load();
</script>

<template>
  <main class="mx-auto max-w-6xl p-6 text-stone-900">
    <h1 class="mb-4 text-2xl font-semibold">Recent changes</h1>
    <form class="mb-4 flex flex-wrap items-center gap-2 text-sm" @submit.prevent="load()">
      <label>
        Admin token
        <input
          v-model="token"
          type="password"
          autocomplete="current-password"
          class="ml-1 rounded border border-stone-300 px-2 py-1"
        />
      </label>
      <button type="submit" class="rounded bg-stone-800 px-3 py-1 text-white">Load</button>
      <span v-if="ip" class="text-stone-600">
        Only IP {{ ip.slice(0, 8) }}
        <button type="button" class="underline" @click="byIp(ip)">show all</button>
        <button type="button" class="ml-2 underline text-red-700" @click="revertAll">
          revert all
        </button>
      </span>
    </form>
    <p v-if="error" class="mb-4 text-sm text-red-700" role="alert">{{ error }}</p>
    <table class="w-full text-left text-sm">
      <thead class="border-b border-stone-300 text-stone-500">
        <tr>
          <th class="p-1.5">#</th>
          <th class="p-1.5">When</th>
          <th class="p-1.5">What</th>
          <th class="p-1.5">Change</th>
          <th class="p-1.5">Note</th>
          <th class="p-1.5">IP</th>
          <th class="p-1.5"><span class="sr-only">Revert</span></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="e in rows" :key="e.id" class="border-b border-stone-100 align-top">
          <td class="p-1.5 text-stone-500 tabular-nums">{{ e.id }}</td>
          <td class="p-1.5 whitespace-nowrap">{{ when(e.createdAt) }}</td>
          <td class="p-1.5">
            <span class="font-semibold">{{ e.action }} {{ e.entity }} {{ e.entityId }}</span>
            <br />
            <span class="text-stone-600">{{ e.place }}</span>
          </td>
          <td class="p-1.5 font-mono text-xs break-all">
            <span v-if="e.before" class="text-red-700">{{ json(e.before) }}</span>
            <span v-if="e.before && e.after"> → </span>
            <span class="text-green-700">{{ json(e.after) }}</span>
          </td>
          <td class="p-1.5 italic">{{ e.note }}</td>
          <td class="p-1.5">
            <button type="button" class="font-mono text-xs underline" @click="byIp(e.ip)">
              {{ e.ip.slice(0, 8) }}
            </button>
          </td>
          <td class="p-1.5">
            <button
              type="button"
              class="rounded border border-stone-300 px-2 py-0.5 hover:bg-stone-100"
              @click="revert(e)"
            >
              Revert
            </button>
          </td>
        </tr>
      </tbody>
    </table>
    <button
      v-if="more"
      type="button"
      class="mt-4 rounded border border-stone-300 px-3 py-1 text-sm"
      @click="load(true)"
    >
      Older
    </button>
  </main>
</template>
