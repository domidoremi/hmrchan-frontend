<template>
  <ConfirmDialog
    :is-open="!!pending"
    variant="warning"
    :title="title"
    :message="message"
    :confirm-text="confirmText"
    @cancel="settle(false)"
    @confirm="settle(true)"
  />
</template>

<script setup lang="ts">
import { onScopeDispose, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { defaultWindow, useEventListener } from '@vueuse/core'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'

const props = defineProps<{
  routeName: string
  dirty: boolean
  signal?: AbortSignal
  title: string
  message: string
  confirmText: string
}>()
const emit = defineEmits<{ prompt: [] }>()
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
    from.name !== props.routeName ||
    (to.name === from.name && to.params['id'] === from.params['id']) ||
    !props.dirty ||
    props.signal?.aborted ||
    to.name === 'login' ||
    to.name === 'session-unavailable'
  ) {
    settle(true)
    return true
  }
  if (decision) return decision
  emit('prompt')
  // A showModal() dialog makes the body-teleported ConfirmDialog unreachable.
  if (document.querySelector('dialog[open]')) {
    return window.confirm(`${props.title}\n${props.message}`)
  }
  // A canceled back gesture must roll back each outstanding history movement.
  decision = new Promise<boolean>((resolve) => {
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
  props.signal ? { signal: props.signal } : {}
)

function cancelPending() {
  settle(false)
}
props.signal?.addEventListener('abort', cancelPending, { once: true })
onScopeDispose(() => {
  removeGuard()
  props.signal?.removeEventListener('abort', cancelPending)
  cancelPending()
})
</script>
