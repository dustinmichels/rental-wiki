<script setup lang="ts">
import { X } from "@lucide/vue";
import { onMounted, useTemplateRef } from "vue";

// Native modal dialog, open while mounted: render it with v-if and drop it on `close` (Esc or X).
// Esc stops here so App.vue's Escape handler doesn't also close the panel behind it.
defineProps<{ title: string; wide?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const dialog = useTemplateRef("dialog");
onMounted(() => dialog.value!.showModal());
</script>

<template>
  <dialog
    ref="dialog"
    :class="wide ? 'w-[min(48rem,calc(100vw-2rem))]' : 'w-[min(30rem,calc(100vw-2rem))]'"
    class="m-auto rounded-2xl p-5 text-stone-900 shadow-xl backdrop:bg-stone-900/40"
    @close="emit('close')"
    @keydown.esc.stop
  >
    <div class="mb-4 flex items-start justify-between gap-3">
      <h2 class="text-lg font-semibold">{{ title }}</h2>
      <button
        type="button"
        class="rounded-full p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
        aria-label="Close"
        @click="dialog!.close()"
      >
        <X class="size-5" />
      </button>
    </div>
    <slot />
  </dialog>
</template>
