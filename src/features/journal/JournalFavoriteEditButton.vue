<template>
  <button
    v-if="isUuidV7String(post.favoriteId) && isUuidV7String(post.id)"
    type="button"
    class="icon-button journal-favorite-edit"
    data-action="edit-favorite"
    :data-favorite-id="post.favoriteId"
    :title="t('favorites.editTitle')"
    :aria-label="t('favorites.editNamed', { title: post.title })"
    aria-haspopup="dialog"
    v-bind="saveButtonState(post.id)"
  >
    <Pencil class="icon" aria-hidden="true" />
  </button>
</template>
<script setup lang="ts">
import { Pencil } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { isUuidV7String } from '@/types/publicId'
import { useSaveButtonState } from './context'
import type { JournalPost } from './models'

defineProps<{ post: JournalPost }>()
const { t } = useI18n({ useScope: 'global' })
const saveButtonState = useSaveButtonState()
</script>
