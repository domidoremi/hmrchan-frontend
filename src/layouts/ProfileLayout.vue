<template>
  <div class="profile-layout">
    <RouterView v-slot="{ Component, route: childRoute }">
      <Transition
        v-if="authStore.user?.id"
        :key="`${authStore.user.id}:${sessionVersion}`"
        name="profile-slide"
        mode="out-in"
      >
        <component :is="Component" :key="childRoute.name ?? childRoute.path" />
      </Transition>
      <RouterLink v-else :to="buildLoginRedirect(childRoute.fullPath)">
        {{ $t('auth.loginButton') }}
      </RouterLink>
    </RouterView>
  </div>
</template>

<script setup lang="ts">
import { onScopeDispose, ref } from 'vue'
import { buildLoginRedirect } from '@/router/routeSecurityPolicy'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { useAuthStore } from '@/stores/auth'

defineOptions({ name: 'ProfileLayout' })

const authStore = useAuthStore()
// A new session for the same user also resets the stores behind the mounted page.
const sessionVersion = ref(0)
onScopeDispose(registerPrivateSessionReset(() => sessionVersion.value++))
</script>

<style scoped>
.profile-layout {
  min-height: var(--app-safe-block-size);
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
