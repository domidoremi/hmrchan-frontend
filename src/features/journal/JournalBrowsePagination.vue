<template>
  <p
    v-if="finished"
    ref="status"
    class="browse-pagination-status"
    role="status"
    aria-atomic="true"
    tabindex="-1"
  >
    {{ t('common.noMoreItems') }}
  </p>
  <div v-if="hasMore || pending" class="load-more">
    <button
      class="button"
      :class="{ 'button-outline': outline }"
      type="button"
      :aria-disabled="busy || undefined"
      @click="activate"
    >
      {{ busy ? t('common.loadingMore') : failed ? t('common.retry') : label }}
      <JournalIcon :name="failed ? 'refresh' : 'plus'" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import JournalIcon from './JournalIcon.vue'
import type { JournalResourceState } from './resourceState'

const props = defineProps<{
  hasMore: boolean
  state: JournalResourceState
  posts: readonly { id: string }[]
  label: string
  outline?: boolean
  loadMore: () => Promise<boolean>
  focusPost: (id: string) => boolean
}>()
const { t } = useI18n({ useScope: 'global' })
const status = useTemplateRef<HTMLParagraphElement>('status')
const pending = ref(false)
const finished = ref(false)
const busy = computed(() => pending.value || props.state === 'idle' || props.state === 'loading')
const failed = computed(() => !busy.value && props.state === 'error')
watch([() => props.hasMore, () => props.state], ([hasMore, state]) => {
  if (hasMore || (state === 'loading' && !pending.value)) finished.value = false
})

async function activate(event: MouseEvent) {
  if (busy.value || !props.hasMore) return
  const button = event.currentTarget
  if (!(button instanceof HTMLButtonElement)) return
  const known = new Set(props.posts.map(({ id }) => id))

  pending.value = true
  try {
    const sameFeedReady = await props.loadMore()
    await nextTick()
    if (!sameFeedReady || !button.isConnected) return
    finished.value = !props.hasMore
    if (finished.value) await nextTick()
    if (button.ownerDocument.activeElement !== button) return
    const firstNew = props.posts.find(({ id }) => !known.has(id))
    if (firstNew && props.focusPost(firstNew.id)) return
    if (finished.value) status.value?.focus()
  } finally {
    pending.value = false
  }
}
</script>

<style scoped>
.browse-pagination-status {
  color: var(--muted);
  text-align: center;
}
.browse-pagination-status:focus-visible {
  outline: 0.125rem solid var(--accent);
  outline-offset: 0.3125rem;
}
.load-more button[aria-disabled='true'] {
  cursor: wait;
  opacity: 0.72;
}
</style>
