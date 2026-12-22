<template>
  <div
    v-if="state !== 'ready' || empty || pending"
    ref="panel"
    class="home-resource-state"
    :data-state="state"
  >
    <p v-if="state !== 'ready' || empty" role="status" tabindex="-1">{{ message }}</p>
    <button
      v-if="state === 'error' || pending"
      type="button"
      class="button button-outline button-small"
      :aria-disabled="pending"
      :aria-label="pending ? undefined : t('journal.states.retryNamed', { label: localizedLabel })"
      @click="retry"
    >
      {{ t(pending ? 'journal.browse.retrying' : 'common.retry') }}
    </button>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { JournalResourceState } from './resourceState'
const props = defineProps<{
  state: JournalResourceState
  label: string
  labelKey?: string
  empty: boolean
  emptyMessage: string
  emptyMessageKey?: string
  resultSelector?: string
}>()
const emit = defineEmits<{ retry: [] }>()
const { t } = useI18n({ useScope: 'global' })
const localizedLabel = computed(() => (props.labelKey ? t(props.labelKey) : props.label))
const message = computed(() =>
  props.state === 'error'
    ? t('journal.states.failed', { label: localizedLabel.value })
    : props.state === 'ready'
      ? props.emptyMessageKey
        ? t(props.emptyMessageKey)
        : props.emptyMessage
      : t('journal.states.loading', { label: localizedLabel.value })
)
const panel = ref<HTMLElement>()
const pending = ref(false)
function retry() {
  if (pending.value || props.state !== 'error') return
  pending.value = true
  emit('retry')
}
// Keep the trigger mounted until the results in this panel have rendered.
watch(
  [pending, () => props.state],
  ([active, state]) => {
    if (!active || state === 'loading') return
    const root = panel.value
    if (state === 'ready' && root?.querySelector('button:focus')) {
      if (props.empty) root.querySelector('p')?.focus()
      else if (props.resultSelector)
        root.parentElement?.querySelector<HTMLElement>(props.resultSelector)?.focus()
    }
    pending.value = false
  },
  { flush: 'post' }
)
</script>
