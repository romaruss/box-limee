<script setup lang="ts">
import { RouterLink } from 'vue-router'

defineOptions({ inheritAttrs: false })

defineProps<{
  to: string
  external?: boolean
}>()
</script>

<template>
  <a
    v-if="external"
    v-bind="$attrs"
    :href="to"
    target="_blank"
    rel="noopener noreferrer"
  >
    <slot />
  </a>
  <RouterLink v-else v-bind="$attrs" :to="to">
    <slot />
  </RouterLink>
</template>
