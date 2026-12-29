<template>
  <div class="profile-layout">
    <RouterView v-slot="{ Component, route: childRoute }">
      <Transition
        v-if="canShowPage(childRoute.meta)"
        :key="session.epoch"
        name="profile-slide"
        mode="out-in"
      >
        <component :is="Component" :key="childRoute.name ?? childRoute.path" />
      </Transition>
      <section v-else class="profile-session">
        <h1>
          {{
            $t(session.principalId ? 'auth.sessionUnavailable.title' : 'auth.stepUp.sessionExpired')
          }}
        </h1>
        <RouterLink
          v-if="session.principalId"
          replace
          :to="{
            path: childRoute.path,
            query: childRoute.query,
            hash: childRoute.hash,
            force: true,
          }"
        >
          {{ $t('common.retry') }}
        </RouterLink>
        <RouterLink v-else :to="buildLoginRedirect(childRoute.fullPath)">
          {{ $t('auth.loginButton') }}
        </RouterLink>
      </section>
    </RouterView>
  </div>
</template>

<script setup lang="ts">
import { onScopeDispose, shallowRef } from 'vue'
import type { RouteMeta } from 'vue-router'
import { buildLoginRedirect } from '@/router/routeSecurityPolicy'
import { captureAuthSessionSnapshot, subscribeAuthSessionScope } from '@/services/authSessionScope'

defineOptions({ name: 'ProfileLayout' })

// A sign-out and sign-in to the same account can share a render tick.
const session = shallowRef(captureAuthSessionSnapshot())
onScopeDispose(
  subscribeAuthSessionScope((snapshot) => {
    session.value = snapshot
  })
)

function canShowPage(meta: RouteMeta) {
  if (!session.value.principalId) return false
  return meta.securityLevel !== 'sensitive' || meta.sensitiveSessionEpoch === session.value.epoch
}
</script>

<style scoped>
.profile-layout {
  min-height: var(--app-safe-block-size);
}

.profile-session {
  display: grid;
  justify-items: center;
  gap: var(--spacing-3);
  padding: var(--spacing-8) var(--spacing-3);
  text-align: center;
}

.profile-session h1 {
  font-size: var(--text-xl);
}

.profile-session a {
  padding: var(--spacing-3);
  text-decoration: underline;
}

/* Slide transition for sub-page navigation */
.profile-slide-enter-active,
.profile-slide-leave-active {
  transition:
    opacity var(--duration-normal) var(--ease-smooth),
    translate var(--duration-normal) var(--ease-out-smooth);
}

.profile-slide-enter-from {
  opacity: 0;
  translate: 1rem 0;
}

.profile-slide-leave-to {
  opacity: 0;
  translate: -1rem 0;
}

@media (max-width: 768px) {
  .profile-layout {
    min-height: var(--app-safe-block-size-with-mobile-nav);
  }
}
</style>

<style>
@import '@/styles/page-systems/profile-page-system.css' layer(page-systems);
</style>
