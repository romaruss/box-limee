<script setup lang="ts">
import { onMounted } from 'vue'
import { LIMEE_APP_URL } from '@/config/app'

onMounted(() => {
  window.location.replace(LIMEE_APP_URL)
})
</script>

<template>
  <section class="page-wrap items-center justify-center">
    <div class="app-card max-w-md p-6 text-center">
      <span class="text-4xl" aria-hidden="true">🖍️</span>
      <h1 class="mt-3 font-display text-2xl font-bold text-brand-700">La lavagna ora è Limee</h1>
      <p class="mt-2 text-sm text-slate-500">
        Reindirizzamento in corso. Se non parte automaticamente, apri il link qui sotto.
      </p>
      <a
        :href="LIMEE_APP_URL"
        class="mt-4 inline-flex min-h-[2.75rem] items-center rounded-2xl bg-brand-600 px-4 py-2 font-bold text-white shadow-fun"
      >
        Apri Limee ↗
      </a>
    </div>
  </section>
</template>
