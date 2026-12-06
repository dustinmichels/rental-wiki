<script setup lang="ts">
import { Check, Code, Mail } from "@lucide/vue";
import { ref } from "vue";
import Modal from "./Modal.vue";

// The About page body, shown in the sidebar on desktop and in a modal on mobile.
const dataInfo = ref(false);
const privacy = [
  "No accounts or sign-up",
  "No cookies, ads, or analytics",
  "IP addresses are never stored",
];

// Address is base64-decoded on click so it never appears in plain text in the source or bundle.
function contact() {
  const to = atob("Znc1Y212ampxQG1vem1haWwuY29t");
  location.href = `mailto:${to}?subject=${encodeURIComponent("INQUIRY ABOUT RENTWIKI.ORG")}`;
}
</script>

<template>
  <p class="text-stone-600">
    When a lease turns over, landlords can raise the rent as much as they like, and new tenants
    rarely know what the last ones paid.
  </p>
  <p class="text-stone-600">
    Rent Wiki is a shared record of what people actually pay, built by renters. See what your
    neighbors pay and how rents have changed over time, so you can spot an unfair increase and push
    back.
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
        Rent Wiki runs on Cloudflare Workers and stores data in a Cloudflare D1 database. There are
        no accounts, cookies, ads, or analytics. What gets stored:
      </p>
      <ul class="list-disc pl-5">
        <li>
          What you enter: units, rents, bedrooms, bathrooms, management companies, and edit notes.
          All of it is public.
        </li>
        <li>
          A random ID kept in your browser, stored on the server only as a hash, so you can fix or
          delete your own entries for 24 hours.
        </li>
        <li>
          A keyed hash of your IP address in the edit log, never the address itself, so changes can
          be reviewed and abuse traced.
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
</template>
