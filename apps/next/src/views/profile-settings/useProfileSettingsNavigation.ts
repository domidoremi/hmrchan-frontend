import { ref, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { SETTINGS_DASHBOARD_GROUPS } from './profileSettingsModel'

type SettingsGroup = (typeof SETTINGS_DASHBOARD_GROUPS)[number]['id']

export function useProfileSettingsNavigation() {
  const route = useRoute()
  const router = useRouter()
  const activeSettingsGroup = ref<SettingsGroup>('account')
  const basicInfo = useTemplateRef<HTMLElement>('basicInfo')

  watch(
    basicInfo,
    (section) => {
      if (section) route.meta.onAnchorMounted?.(section)
    },
    { flush: 'post' }
  )

  watch(
    () => route.hash,
    (hash) => {
      if (hash === '#basic-info') activeSettingsGroup.value = 'account'
    }
  )

  function selectSettingsGroup(group: SettingsGroup) {
    activeSettingsGroup.value = group
    if (group !== 'account' && route.hash === '#basic-info') {
      void router.replace({ query: route.query, hash: '' })
    }
  }

  return { activeSettingsGroup, selectSettingsGroup }
}
