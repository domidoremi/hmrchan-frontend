<template>
  <div class="toggle-list">
    <button
      v-for="option in options"
      :key="option.id"
      type="button"
      class="toggle-btn"
      role="switch"
      :aria-checked="option.checked"
      :aria-labelledby="`${prefix}-${option.id}-title`"
      :aria-describedby="`${prefix}-${option.id}-description`"
      @click="option.toggle"
    >
      <span class="toggle-btn-content">
        <span class="toggle-btn-icon" aria-hidden="true">
          <AnimatedIcon :fallback-icon="option.icon" size="sm" />
        </span>
        <span class="toggle-btn-text">
          <span :id="`${prefix}-${option.id}-title`" class="toggle-btn-title">
            {{ $t(option.title) }}
          </span>
          <span :id="`${prefix}-${option.id}-description`" class="toggle-btn-desc">
            {{ $t(option.description) }}
          </span>
        </span>
      </span>
      <span class="toggle-switch" :class="{ active: option.checked }" aria-hidden="true">
        <span class="toggle-knob" />
      </span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, useId } from 'vue'
import { BarChart3, Gauge, Layers, ShieldCheck, Smartphone, Sparkles } from '@lucide/vue'
import { useSettingsStore } from '@/stores'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'

const props = defineProps<{ group: 'privacy' | 'display' }>()
const store = useSettingsStore()
const prefix = useId()
const options = computed(() => {
  const { settings } = store
  if (props.group === 'privacy') {
    return [
      {
        id: 'cookies',
        title: 'settings.cookieConsent',
        description: 'settings.cookieConsentDesc',
        icon: ShieldCheck,
        checked: settings.cookieConsent === true,
        toggle: () => store.setCookieConsent(settings.cookieConsent !== true),
      },
      {
        id: 'analytics',
        title: 'settings.analyticsEnabled',
        description: 'settings.analyticsEnabledDesc',
        icon: BarChart3,
        checked: settings.analyticsEnabled,
        toggle: () => store.setAnalyticsEnabled(!settings.analyticsEnabled),
      },
      {
        id: 'performance',
        title: 'settings.performanceCookies',
        description: 'settings.performanceCookiesDesc',
        icon: Gauge,
        checked: settings.performanceCookiesEnabled,
        toggle: () => store.setPerformanceCookiesEnabled(!settings.performanceCookiesEnabled),
      },
    ]
  }

  return [
    {
      id: 'hero',
      title: 'settings.toggleHeroSection',
      description: 'settings.heroSectionDesc',
      icon: Layers,
      checked: settings.showHeroSection,
      toggle: () => store.toggleSetting('showHeroSection'),
    },
    {
      id: 'animations',
      title: 'settings.toggleAnimations',
      description: 'settings.animationsDesc',
      icon: Sparkles,
      checked: settings.enableAnimations,
      toggle: () => store.toggleSetting('enableAnimations'),
    },
    {
      id: 'swipe',
      title: 'settings.toggleSwipeNavigation',
      description: 'settings.swipeNavigationDesc',
      icon: Smartphone,
      checked: settings.enableSwipeNavigation,
      toggle: () => store.toggleSetting('enableSwipeNavigation'),
    },
  ]
})
</script>

<style scoped src="../../styles/components/settings-toggles.css"></style>
