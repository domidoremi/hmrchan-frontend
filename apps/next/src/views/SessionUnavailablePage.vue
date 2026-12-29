<template>
  <section class="session-unavailable">
    <h1>{{ t('auth.sessionUnavailable.title') }}</h1>
    <p v-if="target">{{ t('auth.sessionUnavailable.description') }}</p>
    <div class="session-unavailable__actions">
      <Button v-if="target" :aria-disabled="busy || undefined" @click="retry">
        {{ t('common.retry') }}
      </Button>
      <RouterLink v-if="target && !isAuthenticated" :to="buildLoginRedirect(target)">
        {{ t('auth.loginButton') }}
      </RouterLink>
      <RouterLink v-else to="/">{{ t('error.goHome') }}</RouterLink>
    </div>
    <p role="status">
      {{ status }}
    </p>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { onBeforeRouteLeave, RouterLink, useRouter } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import { buildLoginRedirect, resolveSessionRetryTarget } from '@/router/routeSecurityPolicy'
import { ensureAuthStoreLoaded, useAuthSurface } from '@/services/authSurface'

const { t } = useI18n()
const router = useRouter()
const { isAuthenticated } = useAuthSurface()
const busy = ref(false)
const retryFailed = ref(false)
let leaveVersion = 0

onBeforeRouteLeave(() => {
  leaveVersion++
})

const target = computed(() => {
  const route = router.currentRoute.value
  if (route.name !== 'session-unavailable') return null

  return resolveSessionRetryTarget(router, route.query['redirect'])
})
const status = computed(() => {
  if (busy.value) return t('auth.sessionUnavailable.checking')
  return retryFailed.value && target.value ? t('error.tryAgain') : ''
})

async function retry() {
  const destination = target.value
  if (!destination || busy.value) return

  const current = router.currentRoute.value
  const version = leaveVersion
  busy.value = true
  retryFailed.value = false
  try {
    const auth = await ensureAuthStoreLoaded({ initialize: true })
    if (
      version === leaveVersion &&
      router.currentRoute.value === current &&
      (auth.isInitialized || auth.isAuthenticated)
    ) {
      await router.replace(destination)
    }
  } catch {
    // Keep retry available if the session or destination cannot load.
  } finally {
    retryFailed.value = router.currentRoute.value === current
    busy.value = false
  }
}
</script>

<style scoped>
.session-unavailable {
  display: grid;
  justify-items: center;
  gap: var(--spacing-3);
  max-inline-size: 32rem;
  margin-inline: auto;
  padding: var(--spacing-5) var(--spacing-3);
  padding-block-start: var(--spacing-8);
  text-align: center;
}

.session-unavailable h1 {
  font-size: var(--text-xl);
  font-weight: var(--font-bold);
}

.session-unavailable p {
  color: var(--color-text-secondary);
}

.session-unavailable__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-3);
}

.session-unavailable__actions a {
  text-decoration: underline;
}
</style>
