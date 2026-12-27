<template>
  <div class="search-bar" :class="{ focused: isFocused, expanded: isExpanded }">
    <div class="search-input-wrapper">
      <AnimatedIcon name="search" :fallback-icon="Search" size="md" class="search-icon" />
      <input
        ref="inputRef"
        v-model="query"
        type="text"
        role="combobox"
        aria-autocomplete="list"
        :aria-expanded="!!showDropdown"
        :aria-controls="hasVisibleOptions ? listboxId : undefined"
        :aria-activedescendant="activeOptionId"
        class="search-input"
        :aria-label="$t('common.search')"
        :placeholder="$t('search.placeholder')"
        @focus="handleFocus"
        @click="isExpanded = true"
        @blur="handleBlur"
        @compositionstart="handleCompositionStart"
        @input="handleInput"
        @keydown.enter="handleEnter"
        @keydown.escape="handleClose"
        @keydown.down="selectNext"
        @keydown.up="selectPrev"
      />
      <ControlButton
        v-if="query"
        class="clear-btn"
        size="square"
        icon-only
        :aria-label="$t('common.clear')"
        @click="clearQuery"
      >
        <template #start>
          <AnimatedIcon name="sparkle" :fallback-icon="X" size="sm" />
        </template>
      </ControlButton>
      <button
        type="button"
        class="search-submit-btn"
        :aria-label="$t('common.search')"
        :disabled="!query.trim()"
        @click="handleSearch()"
      >
        <AnimatedIcon name="search" :fallback-icon="Search" size="sm" />
        <span class="search-submit-text">{{ $t('common.search') }}</span>
      </button>
    </div>

    <Transition name="dropdown">
      <div v-if="showDropdown" ref="dropdownRef" class="search-dropdown empty-surface">
        <div v-if="isLoading" class="dropdown-loading">
          <span class="spinner spinner-sm" />
        </div>

        <template v-else>
          <div v-if="visibleHistory.length > 0" class="dropdown-section">
            <div ref="historyHeader" class="search-dropdown__header">
              <span>{{ $t('search.history') }}</span>
              <ControlButton
                class="clear-history-btn"
                size="compact"
                @focus="focusHistoryClear"
                @blur="handleBlur"
                @mousedown.left.prevent
                @keydown.escape.stop.prevent="dismissHistory"
                @click="clearHistory"
              >
                {{ $t('search.clearHistory') }}
              </ControlButton>
            </div>
            <div :id="listboxId" role="listbox" :aria-label="$t('search.history')">
              <button
                v-for="(item, index) in visibleHistory"
                :id="`${listboxId}-${index}`"
                :key="item"
                type="button"
                role="option"
                :aria-selected="selectedIndex === index"
                tabindex="-1"
                class="dropdown-item"
                :class="{ selected: selectedIndex === index }"
                @mousedown.left.prevent
                @click="handleSearch(item)"
              >
                <AnimatedIcon name="explore" :fallback-icon="History" size="sm" class="item-icon" />
                <span class="item-text">{{ item }}</span>
              </button>
            </div>
          </div>

          <div v-if="visibleSuggestions.length > 0" class="dropdown-section">
            <div class="search-dropdown__header">
              <span>{{ $t('search.suggestions') }}</span>
            </div>
            <div :id="listboxId" role="listbox" :aria-label="$t('search.suggestions')">
              <button
                v-for="(suggestion, index) in visibleSuggestions"
                :id="`${listboxId}-${index}`"
                :key="suggestion.text"
                type="button"
                role="option"
                :aria-selected="selectedIndex === index"
                tabindex="-1"
                class="dropdown-item"
                :class="{ selected: selectedIndex === index }"
                @mousedown.left.prevent
                @click="selectSuggestion(suggestion)"
              >
                <AnimatedIcon
                  :name="getSuggestionAnimation(suggestion.type)"
                  :fallback-icon="getSuggestionIcon(suggestion.type)"
                  size="sm"
                  class="item-icon"
                />
                <span class="item-text">{{ suggestion.text }}</span>
                <span class="item-type">{{ getSuggestionLabel(suggestion.type) }}</span>
              </button>
            </div>
          </div>

          <div v-if="!hasSearchText && searchHistory.length === 0" class="dropdown-empty">
            <AnimatedIcon name="search" :fallback-icon="Search" size="lg" class="empty-icon" />
            <p>{{ $t('search.startTyping') }}</p>
          </div>
        </template>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import {
  ref,
  computed,
  watch,
  onDeactivated,
  onMounted,
  onUnmounted,
  useId,
  useTemplateRef,
} from 'vue'
import { isNavigationFailure, NavigationFailureType, useRouter, useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Search, X, History, FileText, User, Tag } from '@lucide/vue'
import { searchService, type SearchSuggestion } from '@/api/searchService'
import { useDebouncedRef } from '@/composables/useDebouncedRef'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import ControlButton from '@/components/appearance/ControlButton.vue'

let suggestionController: AbortController | null = null
let suggestionRequestToken = 0

function abortActiveSuggestionRequest() {
  if (suggestionController) {
    suggestionController.abort()
    suggestionController = null
  }
  suggestionRequestToken += 1
}

function abortSuggestionRequest() {
  cancelSuggestionDebounce()
  abortActiveSuggestionRequest()
}

const router = useRouter()
const route = useRoute()
const { t } = useI18n()

const inputRef = useTemplateRef<HTMLInputElement>('inputRef')
const dropdownRef = useTemplateRef<HTMLDivElement>('dropdownRef')
const historyHeader = useTemplateRef<HTMLDivElement>('historyHeader')
const listboxId = `search-options-${useId()}`
const query = ref('')
let searchRevision = 0
watch(
  query,
  () => {
    searchRevision += 1
  },
  { flush: 'sync' }
)
const suggestionRevision = ref(0)
const isFocused = ref(false)
const isExpanded = ref(false)
const isLoading = ref(false)
const suggestions = ref<SearchSuggestion[]>([])
const selectedIndex = ref(-1)
const {
  debounced: debouncedSuggestionRevision,
  cancel: cancelSuggestionDebounce,
  flush: flushSuggestionDebounce,
} = useDebouncedRef(suggestionRevision, 300)

const HISTORY_KEY = 'search_history'
const MAX_HISTORY = 10
const HISTORY_EXPIRY_DAYS = 30

interface HistoryItem {
  term: string
  timestamp: number
}

const searchHistory = ref<HistoryItem[]>([])
let storedHistory: string | null = null

const hasSearchText = computed(() => Boolean(query.value.trim()))
const showDropdown = computed(
  () =>
    isExpanded.value &&
    (hasSearchText.value
      ? isLoading.value || suggestions.value.length > 0
      : Boolean(query.value) || searchHistory.value.length > 0)
)
const visibleHistory = computed(() =>
  hasSearchText.value ? [] : searchHistory.value.slice(0, 5).map((item) => item.term)
)
const visibleSuggestions = computed(() => (hasSearchText.value ? suggestions.value : []))
const visibleOptions = computed(() => [
  ...visibleHistory.value,
  ...visibleSuggestions.value.map((suggestion) => suggestion.text ?? suggestion.label ?? ''),
])
const hasVisibleOptions = computed(
  () => !!showDropdown.value && !isLoading.value && visibleOptions.value.length > 0
)
const activeOptionId = computed(() =>
  hasVisibleOptions.value &&
  selectedIndex.value >= 0 &&
  selectedIndex.value < visibleOptions.value.length
    ? `${listboxId}-${selectedIndex.value}`
    : undefined
)

watch(
  activeOptionId,
  (id) => {
    const dropdown = dropdownRef.value
    if (!id || !dropdown) return
    const option = dropdown.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!option) return

    const top = option.offsetTop
    const bottom = top + option.offsetHeight
    if (top < dropdown.scrollTop) dropdown.scrollTop = top
    else if (bottom > dropdown.scrollTop + dropdown.clientHeight) {
      dropdown.scrollTop = bottom - dropdown.clientHeight
    }
  },
  { flush: 'post' }
)

function readHistoryItem(value: unknown, now: number): HistoryItem | null {
  if (typeof value === 'string') return { term: value.trim(), timestamp: now }
  if (!value || typeof value !== 'object') return null
  const { term, timestamp }: Partial<Record<keyof HistoryItem, unknown>> = value
  if (typeof term !== 'string' || typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
    return null
  }
  const age = now - timestamp
  if (age < 0 || age >= HISTORY_EXPIRY_DAYS * 24 * 60 * 60 * 1000) return null
  return { term: term.trim(), timestamp }
}

function persistHistory(value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(HISTORY_KEY)
    else window.localStorage.setItem(HISTORY_KEY, value)
    storedHistory = value
  } catch {
    // Keep session-only edits until storage actually changes.
  }
}

function loadHistory(saved: string | null) {
  storedHistory = saved
  searchHistory.value = []
  if (!saved) return
  let parsed: unknown
  try {
    parsed = JSON.parse(saved)
  } catch {
    persistHistory(null)
    return
  }
  if (!Array.isArray(parsed)) return

  const now = Date.now()
  const history = new Map<string, HistoryItem>()
  for (const value of parsed) {
    const item = readHistoryItem(value, now)
    if (!item?.term || history.has(item.term)) continue
    history.set(item.term, item)
    if (history.size === MAX_HISTORY) break
  }
  searchHistory.value = Array.from(history.values())
  const normalized = JSON.stringify(searchHistory.value)
  if (normalized !== saved) persistHistory(normalized)
}

function syncHistory(event?: StorageEvent) {
  if (event && event.key !== null && event.key !== HISTORY_KEY) return false
  let saved: string | null
  try {
    if (event && event.storageArea !== window.localStorage) return false
    saved = window.localStorage.getItem(HISTORY_KEY)
  } catch {
    // An unreadable history is not an empty one. Avoid overwriting it.
    return false
  }
  if (saved === storedHistory) return true
  loadHistory(saved)
  if (hasSearchText.value) return true
  selectedIndex.value = -1
  if (!searchHistory.value.length && historyHeader.value?.contains(document.activeElement)) {
    dismissHistory()
  }
  return true
}

function saveHistory(term: string, canPersist: boolean) {
  const items = searchHistory.value.filter((item) => item.term !== term)
  items.unshift({ term, timestamp: Date.now() })
  searchHistory.value = items.slice(0, MAX_HISTORY)
  if (canPersist) persistHistory(JSON.stringify(searchHistory.value))
}

function focusHistoryClear() {
  clearBlurTimer()
  selectedIndex.value = -1
}

function dismissHistory() {
  inputRef.value?.focus()
  isExpanded.value = false
}

function clearHistory() {
  selectedIndex.value = -1
  searchHistory.value = []
  persistHistory(null)
  dismissHistory()
}

let blurTimer: ReturnType<typeof setTimeout> | null = null
function clearBlurTimer() {
  if (blurTimer === null) return
  clearTimeout(blurTimer)
  blurTimer = null
}

function handleFocus() {
  searchRevision += 1
  clearBlurTimer()
  isFocused.value = true
  isExpanded.value = true
}

function handleBlur() {
  // Only delay closing the dropdown, not suspending new suggestion requests.
  isFocused.value = false
  clearBlurTimer()
  blurTimer = setTimeout(() => {
    isExpanded.value = false
    selectedIndex.value = -1
    blurTimer = null
  }, 200)
}

function resetSuggestions() {
  abortSuggestionRequest()
  suggestions.value = []
  selectedIndex.value = -1
  isLoading.value = false
}

function handleClose(event?: KeyboardEvent) {
  if (event?.isComposing || event?.keyCode === 229) return
  resetSuggestions()
  query.value = ''
  isFocused.value = false
  isExpanded.value = false
  inputRef.value?.blur()
}

function clearQuery() {
  resetSuggestions()
  query.value = ''
  inputRef.value?.focus()
}

async function fetchSuggestions(normalizedQuery: string) {
  const controller = new AbortController()
  suggestionController = controller
  const requestToken = ++suggestionRequestToken
  try {
    const result = await searchService.getSuggestions(normalizedQuery, {
      limit: 10,
      signal: controller.signal,
      skipErrorToast: true,
    })
    if (controller.signal.aborted || requestToken !== suggestionRequestToken) return
    suggestions.value = result.map((item) => ({ ...item, text: item.text ?? item.label }))
  } catch {
    if (controller.signal.aborted || requestToken !== suggestionRequestToken) return
    suggestions.value = []
  } finally {
    if (requestToken === suggestionRequestToken && suggestionController === controller) {
      suggestionController = null
      isLoading.value = false
    }
  }
}

function handleCompositionStart() {
  searchRevision += 1
  resetSuggestions()
}

function handleInput(event: Event) {
  if (event instanceof InputEvent && event.isComposing) return
  isExpanded.value = isFocused.value
  if (!query.value.trim()) {
    resetSuggestions()
    return
  }

  abortActiveSuggestionRequest()
  selectedIndex.value = -1
  suggestionRevision.value += 1
  isLoading.value = true
}

async function handleSearch(historyTerm?: string) {
  // A different tab may have changed history before its storage event arrives.
  const canPersist = syncHistory()
  if (historyTerm !== undefined) {
    if (!visibleHistory.value.includes(historyTerm)) return
    query.value = historyTerm
  }
  const term = query.value.trim()
  if (!term) return

  const revision = ++searchRevision
  resetSuggestions()
  saveHistory(term, canPersist)

  // Create a navigable history entry when user confirms (Enter)
  const failure = await router.push({ name: 'search', query: { q: term } })
  if (failure && !isNavigationFailure(failure, NavigationFailureType.duplicated)) return
  if (revision !== searchRevision) return
  handleClose()
}

function handleEnter(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  if (activeOptionId.value) {
    const option = visibleOptions.value[selectedIndex.value]
    if (!hasSearchText.value) return void handleSearch(option)
    query.value = option ?? query.value
  }
  void handleSearch()
}

function selectSuggestion(suggestion: SearchSuggestion) {
  query.value = suggestion.text ?? suggestion.label ?? ''
  handleSearch()
}

function selectNext(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  isExpanded.value = true
  if (!hasVisibleOptions.value) return
  event.preventDefault()
  const total = visibleOptions.value.length
  selectedIndex.value = (selectedIndex.value + 1) % total
}

function selectPrev(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  isExpanded.value = true
  if (!hasVisibleOptions.value) return
  event.preventDefault()
  const total = visibleOptions.value.length
  selectedIndex.value = selectedIndex.value <= 0 ? total - 1 : selectedIndex.value - 1
}

function getSuggestionIcon(type: string) {
  switch (type) {
    case 'post':
      return FileText
    case 'author':
      return User
    case 'tag':
      return Tag
    default:
      return Search
  }
}

function getSuggestionAnimation(type: string) {
  switch (type) {
    case 'post':
      return 'explore'
    case 'author':
      return 'user'
    case 'tag':
      return 'sparkle'
    default:
      return 'search'
  }
}

function getSuggestionLabel(type: string) {
  switch (type) {
    case 'post':
      return t('search.type.post')
    case 'author':
      return t('search.type.author')
    case 'tag':
      return t('search.type.tag')
    default:
      return ''
  }
}

watch([debouncedSuggestionRevision, isFocused], ([revision, focused]) => {
  if (!focused || revision !== suggestionRevision.value) return
  if (isLoading.value && !suggestionController) void fetchSuggestions(query.value.trim())
})

onDeactivated(() => {
  searchRevision += 1
  clearBlurTimer()
  isFocused.value = false
  isExpanded.value = false
  selectedIndex.value = -1
  abortActiveSuggestionRequest()
  // Mark pending input ready while unfocused so only the next focus resumes it.
  flushSuggestionDebounce()
})

onUnmounted(() => {
  window.removeEventListener('storage', syncHistory)
  searchRevision += 1
  abortSuggestionRequest()
  clearBlurTimer()
})

onMounted(() => {
  syncHistory()
  window.addEventListener('storage', syncHistory)

  // Sync initial query from URL
  const q = route.query['q']
  query.value = typeof q === 'string' ? q : ''
})

watch(
  () => route.query['q'],
  (q) => {
    const next = typeof q === 'string' ? q : ''
    if (isFocused.value || next === query.value) return
    clearBlurTimer()
    isExpanded.value = false
    resetSuggestions()
    query.value = next
  }
)

defineExpose({
  focus: () => inputRef.value?.focus(),
  clear: clearQuery,
})
</script>

<style scoped>
.search-bar {
  --search-surface-bg: var(--chrome-surface-bg-soft);
  --search-surface-bg-strong: var(--chrome-surface-bg);
  --search-surface-border: var(--chrome-surface-border);
  --search-surface-border-strong: var(--chrome-surface-border-strong);
  --search-chip-bg: var(--chrome-chip-bg);
  --search-chip-border: var(--chrome-chip-border);
  --search-chip-text: var(--chrome-chip-text);
  --search-action-bg: var(--chrome-action-bg);
  --search-action-bg-hover: var(--chrome-action-bg-hover);
  --search-action-border: var(--chrome-action-border);
  --search-action-border-strong: var(--chrome-action-border-strong);
  position: relative;
  width: 100%;
  min-inline-size: 0;
  max-width: min(90vw, 25rem);
}

.search-input-wrapper {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  padding-block: max(0.5rem, var(--ui-control-padding-y-sm));
  padding-inline: max(0.875rem, var(--ui-control-padding-x-sm));
  background: var(--search-surface-bg);
  border: 1px solid var(--search-surface-border);
  border-radius: var(--ui-radius-input, var(--radius-lg));
  box-shadow: var(--chrome-surface-shadow);
  backdrop-filter: blur(var(--blur-sm));
  -webkit-backdrop-filter: blur(var(--blur-sm));
  transition:
    background var(--duration-fast) var(--ease-out),
    border-color var(--duration-fast) var(--ease-out),
    box-shadow var(--duration-fast) var(--ease-out);
}

.search-bar.focused .search-input-wrapper {
  background: var(--search-surface-bg-strong);
  border-color: var(--search-surface-border-strong);
  box-shadow:
    0 0 0 3px rgba(var(--color-primary-rgb), 0.12),
    var(--chrome-surface-shadow);
}

.search-icon {
  color: var(--color-text-secondary);
  flex-shrink: 0;
}

.search-input {
  flex: 1;
  min-inline-size: 0;
  min-block-size: 2.75rem;
  border: none;
  background: transparent;
  font-size: var(--text-sm);
  line-height: var(--appearance-ui-line-height);
  color: var(--color-text);
  outline: none;
}

.search-input::placeholder {
  color: var(--color-text-muted);
}

.clear-btn.page-control {
  min-inline-size: var(--ui-control-height-sm);
  block-size: var(--ui-control-height-sm);
  padding: var(--ui-control-padding-y-sm);
  border: 1px solid transparent;
  color: var(--color-text-secondary);
  border-radius: var(--ui-radius-button, var(--radius-sm));
  box-shadow: none;
  line-height: var(--appearance-ui-line-height);
  transition:
    background var(--duration-fast) var(--ease-out),
    border-color var(--duration-fast) var(--ease-out),
    color var(--duration-fast) var(--ease-out),
    box-shadow var(--duration-fast) var(--ease-out);
}

.clear-btn.page-control:hover,
.clear-btn.page-control:focus-visible {
  background: var(--search-action-bg-hover);
  border-color: var(--search-action-border);
  color: var(--color-primary);
  transform: none;
  box-shadow: none;
}

.search-submit-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-1);
  min-inline-size: var(--ui-control-min-inline-size);
  min-block-size: calc(var(--ui-control-height-sm) + 0.125rem);
  padding-inline: var(--ui-control-padding-x-sm);
  padding-block: var(--ui-control-padding-y-sm);
  border-radius: var(--ui-radius-button, var(--radius-md));
  border: 1px solid var(--search-action-border);
  background: var(--search-action-bg);
  color: var(--color-text-secondary);
  line-height: var(--appearance-ui-line-height);
  transition:
    background var(--duration-fast) var(--ease-out),
    border-color var(--duration-fast) var(--ease-out),
    color var(--duration-fast) var(--ease-out);
}

.search-submit-btn:hover:not(:disabled) {
  background: var(--search-action-bg-hover);
  border-color: var(--search-action-border-strong);
  color: var(--color-primary);
}

.search-submit-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.search-submit-text {
  display: none;
  font-size: var(--text-xs);
  font-weight: var(--font-medium);
  transform: translateY(var(--appearance-baseline-shift));
}

@media (min-width: 640px) {
  .search-submit-text {
    display: inline;
  }
}

@media (max-width: 640px) {
  .search-input-wrapper {
    gap: var(--spacing-2);
    padding-inline: max(0.75rem, var(--spacing-2));
  }

  .search-submit-btn {
    min-inline-size: calc(var(--ui-control-height-sm) + 0.125rem);
    padding-inline: 0.625rem;
  }
}

.search-dropdown {
  position: absolute;
  top: calc(100% + var(--spacing-2));
  left: 0;
  right: 0;
  padding: 0;
  max-height: 25rem;
  overflow-y: auto;
  z-index: var(--z-dropdown);
  border: 1px solid var(--search-surface-border);
  border-radius: var(--ui-radius-dropdown, var(--radius-xl));
  background: var(--search-surface-bg-strong);
  box-shadow: var(--chrome-surface-shadow);
  backdrop-filter: blur(var(--blur-sm));
  -webkit-backdrop-filter: blur(var(--blur-sm));
}

.search-dropdown.empty-surface {
  animation: none;
}

.dropdown-loading {
  display: flex;
  justify-content: center;
  padding: var(--spacing-4);
}

.dropdown-section {
  padding: max(var(--spacing-2), calc(var(--appearance-surface-padding-sm) - 0.125rem));
}

.dropdown-section + .dropdown-section {
  border-top: 1px solid var(--chrome-muted-border);
}

.search-dropdown__header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-block: 0.625rem;
  padding-inline: 0.75rem;
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.clear-history-btn.page-control {
  min-block-size: var(--ui-control-height-sm);
  min-inline-size: var(--ui-control-compact-min-inline-size);
  padding-inline: var(--ui-control-padding-x-sm);
  padding-block: var(--ui-control-padding-y-sm);
  border: 1px solid transparent;
  border-radius: var(--ui-radius-button, var(--radius-full));
  font-size: var(--text-xs);
  color: var(--color-text-muted);
  box-shadow: none;
  line-height: var(--appearance-ui-line-height);
  transition:
    color var(--duration-fast) var(--ease-out),
    background var(--duration-fast) var(--ease-out),
    border-color var(--duration-fast) var(--ease-out),
    box-shadow var(--duration-fast) var(--ease-out);
}

.clear-history-btn.page-control:hover,
.clear-history-btn.page-control:focus-visible {
  color: var(--color-primary);
  background: var(--search-action-bg-hover);
  border-color: var(--search-action-border);
  transform: none;
  box-shadow: none;
}

.dropdown-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  width: 100%;
  padding-block: 0.625rem;
  padding-inline: 0.875rem;
  border-radius: var(--radius-md);
  border: 1px solid transparent;
  text-align: left;
  transition:
    background var(--duration-fast) var(--ease-out),
    border-color var(--duration-fast) var(--ease-out),
    color var(--duration-fast) var(--ease-out);
}

.dropdown-item:hover,
.dropdown-item.selected {
  background: var(--chrome-muted-bg);
  border-color: var(--chrome-muted-border-strong);
}

.item-icon {
  color: var(--color-text-secondary);
  flex-shrink: 0;
}

.item-text {
  flex: 1;
  font-size: var(--text-sm);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.item-type {
  font-size: var(--text-xs);
  color: var(--color-text-muted);
  padding: 0.125rem 0.5rem;
  border: 1px solid var(--search-chip-border);
  border-radius: var(--radius-full);
  background: var(--search-chip-bg);
}

.dropdown-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-2);
  padding: var(--spacing-6);
  color: var(--color-text-secondary);
  border-radius: var(--radius-lg);
  background: linear-gradient(180deg, transparent, rgba(var(--color-primary-rgb), 0.03));
}

.empty-icon {
  opacity: 0.5;
}

.dropdown-enter-active,
.dropdown-leave-active {
  transition:
    opacity var(--transition-fast),
    transform var(--transition-fast);
}

.dropdown-enter-from,
.dropdown-leave-to {
  opacity: 0;
  transform: translateY(-0.5rem);
}
</style>
