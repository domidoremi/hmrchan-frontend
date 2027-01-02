<template>
  <div class="journal-shell" :class="isNext ? 'edition-archive' : 'edition-editorial'">
    <div class="edition-workspace">
      <NextAtmosphere v-if="isNext" />
      <header
        ref="desktopHeader"
        class="edition-header"
        :class="isNext ? 'idol-header' : 'liquid-surface'"
      >
        <RouterLink v-if="!isNext" class="edition-logo" to="/" tabindex="0" aria-label="MomiChan">
          <img :src="'/journal/mascot.webp'" alt="" width="40" height="40" />
          <span class="edition-brand-name">MomiChan</span>
        </RouterLink>
        <RouterLink v-if="isNext" class="next-edition-logo" to="/">
          <span class="next-edition-mark" aria-hidden="true">n↗</span>
          <span class="next-edition-wordmark"><b>MomiChan</b> <small>Next</small></span>
        </RouterLink>
        <nav
          v-if="isNext || !isAuthRoute"
          class="desktop-navigation"
          :aria-label="t('common.primaryNavigation')"
        >
          <RouterLink
            tabindex="0"
            v-for="item in desktopNavigation"
            :key="item.path"
            :to="item.path"
            :class="{ active: isCurrent(item) }"
            :aria-current="isCurrent(item) ? 'page' : undefined"
            >{{ t(isNext ? item.archiveKey : item.mainKey) }}</RouterLink
          >
        </nav>
        <div class="header-actions">
          <button
            class="icon-button appearance-trigger"
            :aria-label="t('journal.appearance.title')"
            @click="openAppearance"
          >
            <JournalIcon name="sliders" />
          </button>
          <button class="icon-button" data-action="search" :aria-label="t('common.search')">
            <JournalIcon name="search" />
          </button>
          <button
            class="icon-button saved-schedule-trigger"
            data-action="notifications"
            :aria-label="t('journal.nav.savedSchedule')"
          >
            <JournalIcon name="calendar" />
          </button>
          <RouterLink
            v-if="isNext"
            class="icon-button favorites-trigger"
            to="/profile/favorites"
            :aria-label="t('journal.nav.collection')"
            :aria-current="pageName === 'favorites' ? 'page' : undefined"
            ><JournalIcon name="bookmark"
          /></RouterLink>
          <RouterLink
            tabindex="0"
            class="account-link"
            to="/profile"
            :aria-label="t(auth.isAuthenticated ? 'journal.nav.my' : 'nav.login')"
            ><JournalIcon name="users" /><span>{{
              isNext && auth.isAuthenticated
                ? auth.user?.username || t('journal.nav.my')
                : t(auth.isAuthenticated ? 'journal.nav.my' : 'nav.login')
            }}</span></RouterLink
          >
          <button
            v-if="!isNext"
            :ref="(element) => (menuButton = element as HTMLButtonElement | null)"
            class="mobile-menu-button icon-button"
            :aria-expanded="menuOpen"
            :aria-controls="menuOpen ? 'edition-mobile-menu' : undefined"
            :aria-label="t(menuOpen ? 'common.close' : 'journal.nav.openDirectory')"
            @click="menuOpen = !menuOpen"
          >
            <JournalIcon :name="menuOpen ? 'x' : 'menu'" />
          </button>
        </div>
      </header>
      <Transition name="directory">
        <div
          v-if="!isNext && menuOpen"
          id="edition-mobile-menu"
          :ref="(element) => (directory = element as HTMLElement | null)"
          class="mobile-directory"
        >
          <nav :aria-label="t('journal.nav.mobileNavigation')">
            <RouterLink
              tabindex="0"
              v-for="item in navigation"
              :key="item.path"
              :to="item.path"
              :aria-current="isCurrent(item) ? 'page' : undefined"
              @click="menuOpen = false"
              ><JournalIcon :name="item.icon" class="directory-icon" /><span>{{
                t(item.mainKey)
              }}</span
              ><JournalIcon name="arrow-up-right"
            /></RouterLink>
          </nav>
          <div class="directory-footer">
            <RouterLink to="/profile" @click="menuOpen = false"
              ><JournalIcon name="users" />{{
                t(auth.isAuthenticated ? 'journal.nav.myAccount' : 'journal.nav.loginOrRegister')
              }}</RouterLink
            >
            <a href="https://next.momichan.com" tabindex="0"
              >{{ t('journal.nav.goToArchive') }} ↗</a
            >
          </div>
        </div>
      </Transition>
      <ArchiveMobileNavigation
        v-if="isNext"
        v-model:open="menuOpen"
        :items="mobileNavigation"
        :additional-items="mobileExtras"
        :current="isCurrent"
        :authenticated="auth.isAuthenticated"
        @menu-button="menuButton = $event"
        @directory="directory = $event"
        @appearance="openAppearance"
      />
      <main
        id="main-content"
        tabindex="-1"
        :class="{ 'journal-legacy': !isJournalPage, 'account-workspace': isAccountPage }"
        :data-route="route.name"
      >
        <AccountNavigation v-if="isAccountPage" />
        <slot />
      </main>
      <footer
        v-if="!isAuthRoute"
        class="edition-footer"
        :class="{ 'idol-footer': isNext }"
        data-reveal
      >
        <div v-if="!isNext && !isAccountPage" class="footer-wordmark" aria-hidden="true">
          MomiChan<span>®</span>
        </div>
        <div class="footer-bottom">
          <span v-if="!isNext">© {{ new Date().getFullYear() }} MomiChan</span
          ><a :href="isNext ? 'https://momichan.com' : 'https://next.momichan.com'" tabindex="0"
            >{{ t(isNext ? 'journal.nav.goToJournal' : 'journal.nav.goToArchive') }}
            <JournalIcon name="arrow-up-right" /></a
          ><RouterLink to="/about" tabindex="0">{{ t('nav.about') }}</RouterLink
          ><RouterLink to="/contact" tabindex="0">{{ t('nav.contact') }}</RouterLink
          ><button data-action="top">{{ t('common.backToTop') }} ↑</button>
        </div>
      </footer>
    </div>
    <nav
      v-if="!isNext && !isAuthRoute"
      class="mobile-navigation"
      :class="{ 'liquid-surface': settingsStore.settings.appearancePreset === 'fluent-workspace' }"
      :aria-label="t('journal.nav.mobileNavigation')"
    >
      <RouterLink
        v-for="item in mobileNavigation"
        :key="item.path"
        :to="item.path"
        :class="{ active: isCurrent(item) }"
        :aria-current="isCurrent(item) ? 'page' : undefined"
        ><JournalIcon :name="item.icon" /><span>{{ t(item.mainKey) }}</span></RouterLink
      >
    </nav>
    <JournalAppearanceDialog v-if="appearanceOpen" @close="appearanceOpen = false" />
    <dialog id="app-dialog" ref="appDialog" aria-labelledby="dialog-title">
      <div class="dialog-head">
        <button class="icon-button" data-close :aria-label="t('common.close')">
          <JournalIcon name="x" />
        </button>
      </div>
      <div id="dialog-content" />
    </dialog>
    <div v-if="!isNext" class="reading-progress" aria-hidden="true" />
    <button
      class="back-to-top icon-button"
      data-action="top"
      :aria-label="t('common.backToTop')"
      hidden
    >
      <JournalIcon name="arrow-up" />
    </button>
  </div>
</template>
<script setup lang="ts">
import {
  defineAsyncComponent,
  computed,
  onMounted,
  onBeforeMount,
  onBeforeUnmount,
  nextTick,
  provide,
  shallowRef,
  ref,
  useTemplateRef,
  watch,
} from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import { useAuthStore, useToastStore } from '@/stores'
import { useSettingsStore } from '@/stores/settings'
import { designEdition } from '@/config/designEdition'
import { createJournalRuntime, type JournalRuntime } from './runtime'
import { createJournalFeedbackAdapter, useJournalFeedbackScope } from './feedback'
import { journalKey, journalSavesKey, useJournalSaveScope } from './context'
import { resolveJournalPage } from './journalRoute'
import { useJournalDialogs } from './useJournalDialogs'
import { canFollowDialogLink } from './dialogNavigation'
import { useJournalEvents } from './useJournalEvents'
import { useJournalDirectory } from './useJournalDirectory'
import { installDisplayPreferences } from './displayPreferences'
import JournalIcon from './JournalIcon.vue'
import AccountNavigation from './AccountNavigation.vue'
import ArchiveMobileNavigation from './editions/ArchiveMobileNavigation.vue'
const JournalAppearanceDialog = defineAsyncComponent(() => import('./JournalAppearanceDialog.vue'))
import { useI18n } from 'vue-i18n'
import './styles/index.css'
import './styles/theme-layouts.css'
import './styles/idol-chrome.css'
import './styles/idol-pages.css'
import './styles/idol-details.css'
import './styles/idol-motion.css'
import NextAtmosphere from './editions/NextAtmosphere.vue'
const route = useRoute(),
  router = useRouter(),
  auth = useAuthStore()
const feedback = createJournalFeedbackAdapter(useToastStore())
const settingsStore = useSettingsStore()
useJournalFeedbackScope(() => auth.user?.id, feedback)
const isNext = designEdition === 'archive'
const { locale, t } = useI18n({ useScope: 'global' })
const pageName = computed(() => resolveJournalPage(route) ?? 'other')
const matchesRoute = (path: string) => route.matched.some((record) => record.path === path)
const isAccountPage = computed(() => matchesRoute('/profile') && pageName.value !== 'favorites')
const authRoutes = new Set([
  'login',
  'register',
  'forgot-password',
  'reset-password',
  'verify-email',
  'auth-callback',
  'passkey-recovery',
  'passkey-recovery-detail',
])
const isAuthRoute = computed(() => authRoutes.has(String(route.name)))
const runtime = shallowRef<JournalRuntime | null>(null)
const appDialog = useTemplateRef<HTMLDialogElement>('appDialog')
// A path change closes the dialog after unmounting the page that owns its drafts.
const removeDialogGuard = router.beforeResolve((to, from) => {
  // A voluntary sign-in can have drafts. Required login redirects have no dialog link.
  if (to.name === 'login') return canFollowDialogLink(to)
  if (to.path === from.path || to.name === 'session-unavailable') return true
  if (!canFollowDialogLink(to)) return false
  const dialog = appDialog.value
  return (
    !dialog?.open || dialog.dispatchEvent(new Event('journalbeforeclose', { cancelable: true }))
  )
})
const appearanceOpen = ref(false)
const displayLifetime = new AbortController()
const { menuOpen, menuButton, directory } = useJournalDirectory(
  isNext ? '(width > 59rem)' : undefined
)
provide(journalKey, runtime)
const saves = useJournalSaveScope(() => auth.user?.id, feedback.dismissFavorite)
provide(journalSavesKey, saves)
useJournalDialogs(runtime, saves, () => settingsStore.settings.enableSwipeNavigation)
useJournalEvents(runtime)
const navigation = [
  {
    path: '/',
    key: 'home',
    mainKey: 'nav.home',
    archiveKey: 'nav.home',
    icon: 'home',
  },
  {
    path: '/explore',
    key: 'explore',
    mainKey: 'journal.nav.posts',
    archiveKey: 'journal.nav.posts',
    icon: 'compass',
  },
  {
    path: '/schedule',
    key: 'schedule',
    mainKey: 'nav.schedule',
    archiveKey: 'journal.nav.calendar',
    icon: 'calendar',
  },
  {
    path: '/community',
    key: 'community',
    mainKey: 'nav.community',
    archiveKey: 'journal.nav.discussions',
    icon: 'messages',
  },
  {
    path: '/profile/favorites',
    key: 'favorites',
    mainKey: 'nav.favorites',
    archiveKey: 'journal.nav.collection',
    icon: 'bookmark',
  },
]
const authors = {
  path: '/authors',
  key: 'authors',
  mainKey: 'nav.authors',
  archiveKey: 'nav.authors',
  icon: 'users',
}
const mobileNavigation = isNext ? navigation.filter((item) => item.key !== 'favorites') : navigation
const desktopNavigation = isNext ? mobileNavigation.toSpliced(2, 0, authors) : navigation
const mobileExtras = [authors, navigation[4]!]
const isCurrent = (item: { path: string; key: string }) =>
  pageName.value === item.key || (item.key === 'authors' && matchesRoute(item.path))
const isJournalPage = computed(() => pageName.value !== 'other')
function openAppearance() {
  menuOpen.value = false
  appearanceOpen.value = true
}
function syncChrome() {
  document.body.classList.toggle('journal-auth', isAuthRoute.value)
  document.body.dataset['page'] = pageName.value
}
onBeforeMount(() => {
  document.body.classList.add('site-body')
  document.body.classList.toggle('next-body', isNext)
  document.body.dataset['variant'] = isNext ? 'next' : 'main'
  installDisplayPreferences(displayLifetime.signal)
  document.addEventListener(
    'journalmotionchange',
    () => {
      settingsStore.setAnimationIntensity(
        document.body.dataset['motion'] === 'full' ? 'full' : 'reduced'
      )
    },
    { signal: displayLifetime.signal }
  )
  syncChrome()
})
onMounted(() => {
  runtime.value = createJournalRuntime(
    (path) => {
      void router.push(path)
    },
    { feedback, translate: (key, named) => t(key, named ?? {}) }
  )
})
watch(locale, () => runtime.value?.refreshLocalizedControls(), { flush: 'post' })
watch(
  () => route.path,
  async () => {
    appearanceOpen.value = false
    menuOpen.value = false
    syncChrome()
    await nextTick()
    runtime.value?.transition()
    runtime.value?.mount()
  }
)
onBeforeUnmount(() => {
  removeDialogGuard()
  runtime.value?.dispose()
  feedback.dispose()
  displayLifetime.abort()
  document.body.classList.remove('site-body', 'next-body', 'reading-large', 'journal-auth')
  delete document.body.dataset['variant']
  delete document.body.dataset['page']
  delete document.body.dataset['motion']
  delete document.body.dataset['motionPreference']
  delete document.body.dataset['textSize']
  delete document.body.dataset['archiveDensity']
})
</script>

<style scoped>
.desktop-navigation a {
  min-inline-size: 0;
  white-space: normal;
}
.directory-footer {
  flex-wrap: wrap;
  row-gap: 1rem;
}
</style>
