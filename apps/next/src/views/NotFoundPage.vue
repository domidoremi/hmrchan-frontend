<template>
  <div class="not-found-page">
    <div class="content">
      <h1 class="error-code gradient-text">404</h1>
      <h2 class="error-title">{{ $t('error.notFound') }}</h2>
      <p class="error-message">{{ $t('error.notFoundMessage') }}</p>
      <Button @click="goHome">
        <AnimatedIcon name="home" :fallback-icon="Home" size="sm" />
        {{ $t('error.goHome') }}
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'NotFoundPage' })

import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Home } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import { useNavigationFeedback } from '@/composables/useNavigationFeedback'

const route = useRoute()
const { t } = useI18n()
const navigate = useNavigationFeedback(() => t('error.goHome'), [() => route.fullPath])

function goHome() {
  return navigate('/')
}
</script>

<style scoped>
.not-found-page {
  min-height: var(--app-safe-block-size);
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: var(--spacing-3);
}

.error-code {
  font-size: 5rem;
  font-weight: var(--font-bold);
  line-height: 1;
  margin-bottom: var(--spacing-3);
}

@media (min-width: 640px) {
  .error-code {
    font-size: 6.25rem;
  }
}

.error-title {
  font-size: var(--text-xl);
  margin-bottom: var(--spacing-2);
}

@media (min-width: 640px) {
  .error-title {
    font-size: var(--text-2xl);
  }
}

.error-message {
  color: var(--color-text-tertiary);
  margin-bottom: var(--spacing-4);
  font-size: var(--text-sm);
}

@media (max-width: 768px) {
  .not-found-page {
    min-height: var(--app-safe-block-size-with-mobile-nav);
  }
}
</style>
