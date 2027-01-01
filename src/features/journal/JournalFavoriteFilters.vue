<template>
  <div class="journal-favorite-filters" role="group" :aria-label="t('favorites.organizeTitle')">
    <label>
      <span>{{ t('favorites.folderLabel') }}</span>
      <select ref="folderSelect" :value="folderValue(folder)" @change="changeFolder">
        <option value="">{{ t('favorites.allFolders') }}</option>
        <option
          v-if="
            folder !== undefined && !favorites.folders.some((item) => item.folder_name === folder)
          "
          :value="folderValue(folder)"
        >
          {{ folder || t('favorites.uncategorized') }}
        </option>
        <option
          v-for="item in favorites.folders"
          :key="item.folder_name"
          :value="folderValue(item.folder_name)"
        >
          {{ item.folder_name || t('favorites.uncategorized') }}
        </option>
      </select>
    </label>
    <label>
      <span>{{ t('favorites.tagsLabel') }}</span>
      <select
        ref="tagSelect"
        :value="tag ?? ''"
        @change="emit('change', 'tag', ($event.target as HTMLSelectElement).value)"
      >
        <option value="">{{ t('favorites.allTags') }}</option>
        <option v-if="tag && !favorites.tags.some((item) => item.tag === tag)" :value="tag">
          #{{ tag }}
        </option>
        <option v-for="item in favorites.tags" :key="item.tag" :value="item.tag">
          #{{ item.tag }}
        </option>
      </select>
    </label>
    <p v-if="loading || failedFilter" class="journal-favorite-filter-status" role="status">
      {{ t(loading ? 'favorites.filtersLoading' : 'favorites.filtersFailed') }}
      <button
        v-if="failedFilter"
        ref="retry"
        type="button"
        class="text-button"
        :aria-disabled="loading"
        @click="!loading && metadataVersion++"
      >
        {{ t(loading ? 'journal.browse.retrying' : 'common.retry') }}
      </button>
    </p>
  </div>
</template>
<script setup lang="ts">
import { onScopeDispose, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore, useFavoritesStore } from '@/stores'
import { registerPrivateSessionReset } from '@/services/privateSessionState'

defineProps<{ folder: string | undefined; tag: string | undefined }>()
const emit = defineEmits<{ change: [key: 'folder' | 'uncategorized' | 'tag', value: string] }>()
const { t } = useI18n({ useScope: 'global' })
const auth = useAuthStore(),
  favorites = useFavoritesStore()
const folderSelect = useTemplateRef<HTMLSelectElement>('folderSelect')
const tagSelect = useTemplateRef<HTMLSelectElement>('tagSelect')
const retry = useTemplateRef<HTMLButtonElement>('retry')
const loading = ref(false)
const failedFilter = ref<'folder' | 'tag'>()
const metadataVersion = ref(0)
defineExpose({ refresh: () => metadataVersion.value++ })
onScopeDispose(
  registerPrivateSessionReset(() => {
    failedFilter.value = undefined
    metadataVersion.value++
  })
)
watch(
  [() => auth.user?.id, () => auth.isAuthenticated, metadataVersion],
  async ([owner, authenticated], [previousOwner], onCleanup) => {
    if (!authenticated || owner !== previousOwner) failedFilter.value = undefined
    loading.value = authenticated
    if (!authenticated) return
    let current = true
    onCleanup(() => {
      current = false
    })
    const [folders, tags] = await Promise.all([favorites.fetchFolders(), favorites.fetchTags()])
    if (!current) return
    loading.value = false
    if (folders && tags && failedFilter.value && retry.value?.matches(':focus')) {
      const target = failedFilter.value === 'folder' ? folderSelect : tagSelect
      target.value?.focus()
    }
    failedFilter.value = !folders ? 'folder' : !tags ? 'tag' : undefined
  },
  { immediate: true }
)
// Reserve the empty option for all folders. Even an empty name is a distinct group.
function folderValue(name: string | undefined) {
  return name === undefined ? '' : 'folder:' + name
}
function changeFolder(event: Event) {
  const value = (event.target as HTMLSelectElement).value
  if (value === folderValue('')) emit('change', 'uncategorized', 'true')
  else emit('change', 'folder', value.slice('folder:'.length))
}
</script>
<style scoped>
.journal-favorite-filters {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
  gap: 1rem;
  min-inline-size: 0;
  margin-block-end: 1.5rem;
  padding-block-end: 1.5rem;
  border-block-end: 1px solid var(--line);
}
.journal-favorite-filters label {
  display: grid;
  gap: 0.5rem;
  min-inline-size: 0;
  font-size: 0.8125rem;
  color: var(--muted);
}
.journal-favorite-filters label select {
  min-inline-size: 0;
  max-inline-size: 100%;
  inline-size: 100%;
  min-block-size: 44px;
  border: 1px solid var(--line);
  border-radius: 0.5rem;
  background: var(--paper);
  font-size: max(1rem, 16px);
  color: var(--ink);
}
.journal-favorite-filter-status {
  grid-column: 1 / -1;
  margin: 0;
  color: var(--muted);
  font-size: 0.8125rem;
  line-height: 1.8;
}
.journal-favorite-filter-status button {
  margin-inline-start: 0.75rem;
  min-block-size: 44px;
}
</style>
