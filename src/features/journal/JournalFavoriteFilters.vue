<template>
  <div class="journal-favorite-filters" role="group" :aria-label="t('favorites.organizeTitle')">
    <label>
      <span>{{ t('favorites.folderLabel') }}</span>
      <select :value="folder ?? ''" @change="change('folder', $event)">
        <option value="">{{ t('favorites.allFolders') }}</option>
        <option
          v-if="folder && !favorites.folders.some((item) => item.folder_name === folder)"
          :value="folder"
        >
          {{ folder }}
        </option>
        <option v-for="item in favorites.folders" :key="item.folder_name" :value="item.folder_name">
          {{ item.folder_name }}
        </option>
      </select>
    </label>
    <label>
      <span>{{ t('favorites.tagsLabel') }}</span>
      <select :value="tag ?? ''" @change="change('tag', $event)">
        <option value="">{{ t('favorites.allTags') }}</option>
        <option v-if="tag && !favorites.tags.some((item) => item.tag === tag)" :value="tag">
          #{{ tag }}
        </option>
        <option v-for="item in favorites.tags" :key="item.tag" :value="item.tag">
          #{{ item.tag }}
        </option>
      </select>
    </label>
    <p v-if="metadataState !== 'ready'" class="journal-favorite-filter-status" role="status">
      {{ t(metadataState === 'loading' ? 'favorites.filtersLoading' : 'favorites.filtersFailed') }}
      <button
        v-if="metadataState === 'error'"
        type="button"
        class="text-button"
        @click="metadataVersion++"
      >
        {{ t('common.retry') }}
      </button>
    </p>
  </div>
</template>
<script setup lang="ts">
import { onScopeDispose, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAuthStore, useFavoritesStore } from '@/stores'
import { registerPrivateSessionReset } from '@/services/privateSessionState'

defineProps<{ folder: string | undefined; tag: string | undefined }>()
const emit = defineEmits<{ change: [key: 'folder' | 'tag', value: string] }>()
const { t } = useI18n({ useScope: 'global' })
const auth = useAuthStore(),
  favorites = useFavoritesStore()
const metadataState = ref<'loading' | 'error' | 'ready'>('ready')
const metadataVersion = ref(0)
onScopeDispose(registerPrivateSessionReset(() => metadataVersion.value++))
watch(
  [() => auth.user?.id, () => auth.isAuthenticated, metadataVersion],
  async ([, authenticated], _previous, onCleanup) => {
    if (!authenticated) {
      metadataState.value = 'ready'
      return
    }
    let current = true
    onCleanup(() => {
      current = false
    })
    metadataState.value = 'loading'
    const loaded = await Promise.all([favorites.fetchFolders(), favorites.fetchTags()])
    if (current) metadataState.value = loaded.every(Boolean) ? 'ready' : 'error'
  },
  { immediate: true }
)
function change(key: 'folder' | 'tag', event: Event) {
  emit('change', key, (event.target as HTMLSelectElement).value)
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
