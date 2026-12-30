import { onScopeDispose, watch, type WatchSource } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter, type RouteLocationRaw } from 'vue-router'
import { useToastStore } from '@/stores'

export function useNavigationFeedback(title: () => string, context: WatchSource[]) {
  const router = useRouter()
  const { t } = useI18n()
  const toast = useToastStore()
  let navigationToken = 0

  function invalidate() {
    navigationToken += 1
  }

  watch(context, invalidate, { flush: 'sync' })
  onScopeDispose(invalidate)

  return async function navigate(target: RouteLocationRaw) {
    const token = ++navigationToken
    try {
      await router.push(target)
    } catch {
      if (token !== navigationToken) return
      toast.error(t('toast.actionFailed'), undefined, { title: title() })
    }
  }
}
