<template>
  <ConfirmDialog
    :is-open="!!pending"
    variant="warning"
    :title="$t('profile.editProfile')"
    :message="$t('spatial.draftFailed')"
    :confirm-text="$t('spatial.clearDraft')"
    @cancel="settle(false)"
    @confirm="settle(true)"
  />
</template>

<script setup lang="ts">
import { onScopeDispose, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { defaultWindow, useEventListener } from '@vueuse/core'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'

const props = defineProps<{ dirty: boolean; signal: AbortSignal }>()
const pending = shallowRef<(allow: boolean) => void>()
let decision: Promise<boolean> | undefined

function settle(allow: boolean) {
  pending.value?.(allow)
  pending.value = undefined
  decision = undefined
}

// Wait for access checks and page loading so edits made during navigation are included.
const removeGuard = useRouter().beforeResolve((to, from) => {
  if (
    from.name !== 'profile-settings' ||
    to.name === from.name ||
    !props.dirty ||
    props.signal.aborted ||
    to.name === 'login' ||
    to.name === 'session-unavailable'
  ) {
    settle(true)
    return true
  }
  // A canceled back gesture must roll back each outstanding history movement.
  decision ??= new Promise<boolean>((resolve) => {
    pending.value = resolve
  })
  return decision
})

watch(
  () => props.dirty,
  (dirty) => {
    if (!dirty) settle(true)
  }
)

useEventListener(
  () => (props.dirty ? defaultWindow : null),
  'beforeunload',
  (event) => event.preventDefault(),
  { signal: props.signal }
)

function cancelPending() {
  settle(false)
}
props.signal.addEventListener('abort', cancelPending, { once: true })
onScopeDispose(() => {
  removeGuard()
  props.signal.removeEventListener('abort', cancelPending)
  cancelPending()
})
</script>
