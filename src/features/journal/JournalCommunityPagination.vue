<template>
  <p
    :id="statusId"
    ref="status"
    class="community-pagination-status"
    :class="{ 'sr-only': !failed && !finished }"
    role="status"
    aria-atomic="true"
    tabindex="-1"
  >
    {{ message }}
  </p>
  <div v-if="hasMore || pending" class="load-more">
    <button
      class="button button-outline"
      type="button"
      :aria-disabled="loading || pending || undefined"
      :aria-describedby="failed ? statusId : undefined"
      @click="activate"
    >
      {{ t(pending ? 'common.loadingMore' : failed ? 'common.retry' : 'journal.community.more') }}
      <JournalIcon :name="failed ? 'refresh' : 'plus'" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import JournalIcon from './JournalIcon.vue'

const props = defineProps<{
  hasMore: boolean
  loading: boolean
  error: string
  loadMore: () => Promise<ReadonlySet<string> | undefined>
}>()
const { t } = useI18n({ useScope: 'global' })
const statusId = useId()
const status = useTemplateRef<HTMLParagraphElement>('status')
const pending = ref(false)
const finished = ref(false)
const failed = computed(() => props.hasMore && !pending.value && Boolean(props.error))
const message = computed(() => {
  if (failed.value) return t('common.loadingFailed')
  if (finished.value) return t('common.noMoreItems')
  return pending.value ? t('common.loadingMore') : ''
})
watch(
  () => props.loading,
  (loading) => {
    if (loading && !pending.value) finished.value = false
  }
)

async function activate(event: MouseEvent) {
  if (pending.value || props.loading || !props.hasMore) return
  const button = event.currentTarget
  if (!(button instanceof HTMLButtonElement)) return

  pending.value = true
  try {
    const added = await props.loadMore()
    if (added === undefined || !button.isConnected) return
    finished.value = !props.hasMore
    await nextTick()
    if (button.ownerDocument.activeElement !== button) return

    const rows = button
      .closest('[data-community-results]')
      ?.querySelectorAll<HTMLButtonElement>('[data-community-row]')
    const first = Array.from(rows ?? []).find((row) => added.has(row.dataset['communityRow'] ?? ''))
    first?.focus()
    if (finished.value && button.ownerDocument.activeElement === button) status.value?.focus()
  } finally {
    pending.value = false
  }
}
</script>

<style scoped>
.community-pagination-status {
  color: var(--muted);
  text-align: center;
}
.community-pagination-status:focus-visible {
  outline: 0.125rem solid var(--accent);
  outline-offset: 0.3125rem;
}
</style>
