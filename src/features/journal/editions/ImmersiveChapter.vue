<template>
  <section ref="root" class="immersive-chapter" :data-chapter="kind" tabindex="-1">
    <div ref="stage" class="chapter-stage">
      <div class="chapter-surface">
        <div ref="content" class="chapter-content"><slot /></div>
      </div>
    </div>
  </section>
</template>
<script setup lang="ts">
import { inject, onMounted, ref } from 'vue'
import { routeLocationKey } from 'vue-router'
import { useChapterScene } from './useChapterScene'
import { isHomeSectionRoute } from './homeAnchor'
import '../styles/chapters.css'
import '../styles/home-composition.css'
import '../styles/home-themes.css'

defineProps<{ kind: string }>()
const root = ref<HTMLElement>(),
  stage = ref<HTMLElement>(),
  content = ref<HTMLElement>()
useChapterScene(root, stage, content)
const route = inject(routeLocationKey, null)
onMounted(() => {
  if (route && isHomeSectionRoute(route) && root.value?.isConnected)
    route.meta.onAnchorMounted?.(root.value)
})
</script>
