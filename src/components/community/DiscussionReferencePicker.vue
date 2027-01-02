<template>
  <div class="reference-picker" @keydown.esc="cancelSearch">
    <div class="reference-bar">
      <div v-if="current" class="reference-current">
        <span>{{ t('community.referencedPost') }}</span>
        <strong>{{ current.title || t('post.untitled') }}</strong>
      </div>
      <button
        ref="toggle"
        type="button"
        class="text-button reference-toggle"
        :disabled="disabled"
        :aria-expanded="open"
        @click="toggleSearch"
      >
        {{
          open
            ? t('common.cancel')
            : current
              ? t('journal.community.changeReference')
              : t('journal.community.addReference')
        }}
      </button>
      <button
        v-if="current && !open"
        type="button"
        class="text-button reference-remove"
        :disabled="disabled"
        @click="select()"
      >
        {{ t(posts.length > 1 ? 'journal.community.removeReferences' : 'common.remove') }}
      </button>
    </div>
    <div v-if="posts.length > 1" class="reference-history">
      {{ t('journal.community.firstReferenceOnly') }}
      <ul>
        <li v-for="(post, index) in posts.slice(1)" :key="index">
          {{ post.title || t('post.untitled') }}
        </li>
      </ul>
    </div>
    <div v-if="open" ref="panel" class="reference-results">
      <input
        ref="field"
        type="search"
        class="reference-search"
        enterkeyhint="search"
        autocomplete="off"
        :aria-label="t('journal.community.findReference')"
        :placeholder="t('journal.community.findReference')"
        @input="onInput"
        @compositionstart="onInput"
        @compositionend="onInput"
        @change="onInput"
        @keydown.enter="onEnter"
      />
      <span role="status">
        <template v-if="state === 'loading'">{{ t('common.loading') }}</template>
        <template v-else-if="state === 'error'">{{
          t('journal.community.referenceError')
        }}</template>
        <template v-else-if="state === 'done' && !results.length && !cursor">{{
          t('common.noResults')
        }}</template>
      </span>
      <button
        v-for="post in results"
        :key="post.id"
        type="button"
        class="reference-option"
        @click="select(post)"
      >
        <span>{{ post.title || t('post.untitled') }}</span>
        <small v-if="post.author_name">{{ post.author_name }}</small>
      </button>
      <button
        v-if="state === 'error' || cursor"
        ref="action"
        type="button"
        class="text-button"
        :class="state === 'error' ? 'reference-retry' : 'reference-more'"
        :aria-disabled="state === 'loading' || undefined"
        @click="continueSearch"
      >
        {{ t(state === 'error' ? 'common.retry' : 'common.loadMore') }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { searchService, type PostReference } from '@/api'
import { isUuidV7String, publicIdKey } from '@/types/publicId'
import { readFeedCursor } from '@/utils/feedPagination'
import { debounce } from '@/utils/performance'
import { createTextComposition } from '@/utils/textComposition'

const { t } = useI18n()
const { disabled } = defineProps<{ disabled: boolean }>()
const posts = defineModel<PostReference[]>({ required: true })
const open = defineModel<boolean>('open', { required: true })
const current = computed(() => posts.value[0])
const toggle = useTemplateRef<HTMLButtonElement>('toggle')
const field = useTemplateRef<HTMLInputElement>('field')
const panel = useTemplateRef<HTMLElement>('panel')
const action = useTemplateRef<HTMLButtonElement>('action')
const state = ref<'idle' | 'loading' | 'error' | 'done'>('idle')
const results = shallowRef<PostReference[]>([])
const cursor = ref<string | null>(null)
const cursors = new Set<string>()
let request: AbortController | undefined

async function findPosts(query: string) {
  const controller = new AbortController()
  request = controller
  state.value = 'loading'
  try {
    const page = await searchService.searchPosts(
      { q: query, cursor: cursor.value, limit: 5 },
      { signal: controller.signal, skipErrorToast: true }
    )
    if (controller.signal.aborted) return
    const previous = cursor.value ? results.value : []
    const seen = new Set(previous.map(({ id }) => publicIdKey(id)))
    const matches = page.items.flatMap((post) => {
      if (!isUuidV7String(post.id) || seen.has(publicIdKey(post.id))) return []
      seen.add(publicIdKey(post.id))
      return [
        {
          id: post.id,
          title: (post.title?.trim() || post.content?.trim() || '').slice(0, 200),
          ...(post.author_name && { author_name: post.author_name }),
        },
      ]
    })
    results.value = [...previous, ...matches]
    cursor.value = readFeedCursor(page, cursors)
    if (cursor.value) cursors.add(cursor.value)
    state.value = 'done'
    if (action.value && document.activeElement === action.value) {
      await nextTick()
      if (controller.signal.aborted) return
      const firstNew =
        panel.value?.querySelectorAll<HTMLButtonElement>('.reference-option')[previous.length]
      const target = firstNew ?? action.value ?? field.value
      target?.focus()
    }
  } catch {
    if (!controller.signal.aborted) state.value = 'error'
  } finally {
    if (request === controller) request = undefined
  }
}
const schedule = debounce(findPosts, 300)
function reset() {
  schedule.cancel?.()
  request?.abort()
  cursor.value = null
  cursors.clear()
  results.value = []
  state.value = 'idle'
}
function search(value: string) {
  reset()
  const query = value.trim()
  if (query) {
    state.value = 'loading'
    schedule(query)
  }
}
let composition = createTextComposition(reset, search)
function onInput(event: Event) {
  if (open.value && event.currentTarget === field.value) composition.handle(event)
}
function onEnter(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229 || composition.isComposing()) return
  event.preventDefault()
  if (state.value === 'error' && !event.repeat) continueSearch()
}
function continueSearch() {
  const query = field.value?.value.trim()
  if (query && state.value !== 'loading' && (cursor.value || state.value === 'error')) {
    if (!cursor.value) field.value?.focus()
    void findPosts(query)
  }
}
function cancelSearch(event: KeyboardEvent) {
  if (!open.value || event.isComposing || event.keyCode === 229 || composition.isComposing()) return
  event.preventDefault()
  event.stopPropagation()
  toggleSearch()
}
function toggleSearch() {
  open.value = !open.value
  void nextTick(() => (open.value ? field.value : toggle.value)?.focus())
}
function select(post?: PostReference) {
  if (disabled || (post && !results.value.includes(post))) return
  posts.value = post ? [{ id: post.id, title: post.title }] : []
  open.value = false
  void nextTick(() => toggle.value?.focus())
}
watch(open, (active) => {
  if (!active) reset()
  else composition = createTextComposition(reset, search)
})
onBeforeUnmount(reset)
</script>
