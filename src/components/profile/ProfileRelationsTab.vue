<template>
  <div
    class="relations-tab"
    data-testid="profile-relations-tab"
    :data-profile-relations-mode="props.mode"
  >
    <ProfileTabHeader v-if="props.showHeader" :title="tabTitle" :count="displayTotal" />

    <StateIndicator
      v-if="error && isEmpty"
      variant="error"
      :description="error"
      @action="() => fetchRelations(true)"
    />

    <div v-else-if="isLoading && isEmpty" class="relations-skeleton">
      <div v-for="i in 4" :key="i" class="skeleton-card">
        <Skeleton variant="avatar" width="3rem" height="3rem" />
        <div class="skeleton-copy">
          <Skeleton width="45%" height="1rem" />
          <Skeleton width="70%" height="0.875rem" />
          <Skeleton width="55%" height="0.875rem" />
        </div>
      </div>
    </div>

    <template v-else>
      <StateIndicator v-if="isEmpty" variant="empty" :description="emptyDescription" />

      <div v-else-if="users.length" class="relations-list">
        <article v-for="item in users" :key="item.id" class="relation-card glass-surface--elevated">
          <div class="relation-main">
            <Avatar
              :src="resolveAvatarSrc(item.avatar_url)"
              :alt="item.username"
              size="lg"
              :fallback="getAvatarFallbackLabel(item.username)"
            />

            <div class="relation-copy">
              <div class="relation-name-row">
                <h3 class="relation-name">{{ item.username }}</h3>
                <span v-if="item.id === currentUserId" class="self-badge">
                  {{ $t('profile.you') }}
                </span>
              </div>

              <p class="relation-bio">
                {{ item.bio || $t('common.noDescription') }}
              </p>

              <div class="relation-meta">
                <span>{{ $t('profile.followerCount', { count: item.follower_count ?? 0 }) }}</span>
                <span>{{
                  $t('profile.followingCount', { count: item.following_count ?? 0 })
                }}</span>
              </div>
            </div>
          </div>

          <div class="relation-actions">
            <Button type="button" variant="ghost" size="sm" @click="openUserProfile(item.id)">
              {{ $t('profile.viewPublicProfile') }}
            </Button>
            <Button
              v-if="actionLabel && item.id !== currentUserId"
              type="button"
              :variant="props.mode === 'blocked' ? 'secondary' : 'ghost'"
              size="sm"
              :loading="actionUserId === item.id"
              :disabled="actionUserId !== null"
              @click="handleRelationAction(item)"
            >
              {{ actionLabel }}
            </Button>
          </div>
        </article>
      </div>

      <LoadMoreSection
        v-if="hasMore"
        :count="users.length"
        :total="displayTotal"
        :has-more="hasMore"
        :loading="isLoading || isLoadingMore"
        :error-message="error"
        @load-more="loadMore"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { storeToRefs } from 'pinia'
import { ApiError, userRelationsService, type UserListItem } from '@/api'
import { normalizeRelationsSummaryCounts } from '@/api/summaryCounts'
import { useNavigationFeedback } from '@/composables/useNavigationFeedback'
import { usePreferredPageSize } from '@/composables/usePreferredPageSize'
import { getAvatarFallbackLabel, resolveAvatarSrc } from '@/utils/avatarPresentation'
import { useAuthStore, useToastStore } from '@/stores'
import ProfileTabHeader from '@/components/profile/ProfileTabHeader.vue'
import Avatar from '@/components/ui/Avatar.vue'
import Button from '@/components/ui/Button.vue'
import LoadMoreSection from '@/components/ui/LoadMoreSection.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import { onProfileRelationRemoved, removeProfileRelation } from './removeProfileRelation'
import { useHistoryPagination } from './useHistoryPagination'

type RelationMode = 'followers' | 'following' | 'blocked'

const props = withDefaults(
  defineProps<{
    mode: RelationMode
    showHeader?: boolean
  }>(),
  {
    showHeader: true,
  }
)

const { t } = useI18n()
const authStore = useAuthStore()
const toastStore = useToastStore()
const { user } = storeToRefs(authStore)

const {
  items: users,
  nextCursor,
  hasMore,
  isEmpty,
  applyPage,
  clear,
} = useHistoryPagination((item: UserListItem) => item)
const total = ref<number | null>(null)
const isLoading = ref(false)
const isLoadingMore = ref(false)
const loadError = ref<{ message?: string } | null>(null)
const error = computed(() =>
  loadError.value ? (loadError.value.message ?? t('common.error')) : null
)
const actionUserId = ref<string | null>(null)
let relationsController: AbortController | null = null
let summaryController: AbortController | null = null
let relationsRequestToken = 0
let relationsViewToken = 0
let externalRemovalVersion = 0

const pageSize = usePreferredPageSize({ fallback: 20, min: 10, max: 50 })
const currentUserId = computed(() => user.value?.id ?? '')
const displayTotal = computed(() => total.value ?? (users.value.length || undefined))

const tabTitle = computed(() => {
  switch (props.mode) {
    case 'followers':
      return t('profile.tabs.followers')
    case 'following':
      return t('profile.tabs.following')
    case 'blocked':
      return t('profile.tabs.blocked')
    default:
      return ''
  }
})

const navigate = useNavigationFeedback(() => tabTitle.value, [() => props.mode, currentUserId])

const emptyDescription = computed(() => {
  switch (props.mode) {
    case 'followers':
      return t('profile.noFollowers')
    case 'following':
      return t('profile.noFollowing')
    case 'blocked':
      return t('profile.noBlockedUsers')
    default:
      return ''
  }
})

const actionLabel = computed(() => {
  switch (props.mode) {
    case 'following':
      return t('profile.unfollowAction')
    case 'blocked':
      return t('profile.unblockAction')
    default:
      return ''
  }
})

function abortRelationsRequest() {
  relationsController?.abort()
  relationsController = null
  isLoading.value = false
  isLoadingMore.value = false
}

function abortRelationsSummary() {
  summaryController?.abort()
  summaryController = null
}

async function fetchRelations(reset = true): Promise<boolean> {
  if (reset) {
    abortRelationsRequest()
    abortRelationsSummary()
    isLoading.value = true
  } else {
    if (isLoading.value || isLoadingMore.value) return false
    isLoadingMore.value = true
  }

  loadError.value = null
  const controller = new AbortController()
  relationsController = controller
  const requestToken = ++relationsRequestToken
  const mode = props.mode
  const options = { limit: pageSize.value, cursor: reset ? null : nextCursor.value }
  const config = { signal: controller.signal, skipErrorToast: true }

  try {
    const response =
      mode === 'followers'
        ? await userRelationsService.getFollowers(options, config)
        : mode === 'following'
          ? await userRelationsService.getFollowing(options, config)
          : await userRelationsService.getBlockedUsers(options, config)
    if (controller.signal.aborted || requestToken !== relationsRequestToken) return false
    applyPage(response, reset)
    if (reset) {
      void refreshRelationsSummary()
    }
    return true
  } catch (err) {
    if (controller.signal.aborted || requestToken !== relationsRequestToken) return false
    const message = err instanceof ApiError ? err.message : undefined
    if (reset && !isEmpty.value) {
      toastStore.error(message ?? t('common.error'))
    } else {
      loadError.value = message === undefined ? {} : { message }
    }
    return false
  } finally {
    if (requestToken === relationsRequestToken) {
      isLoading.value = false
      isLoadingMore.value = false
      if (relationsController === controller) {
        relationsController = null
      }
    }
  }
}

async function loadMore() {
  if (!hasMore.value || isLoading.value || isLoadingMore.value) return
  await fetchRelations(false)
}

async function refreshRelationsSummary() {
  const controller = new AbortController()
  summaryController = controller
  const mode = props.mode
  try {
    const summary = await userRelationsService.getSummary({
      signal: controller.signal,
      skipErrorToast: true,
    })
    if (controller.signal.aborted) return
    const counts = normalizeRelationsSummaryCounts(summary)
    total.value =
      mode === 'followers'
        ? counts.followers
        : mode === 'following'
          ? counts.following
          : counts.blocked
  } catch {
    if (controller.signal.aborted) return
    total.value = null
  } finally {
    if (summaryController === controller) {
      summaryController = null
    }
  }
}

function openUserProfile(userId: string) {
  return navigate(
    userId === currentUserId.value
      ? '/profile'
      : { name: 'user-public-profile', params: { id: userId } }
  )
}

function removeVisibleRelation(targetId: string) {
  users.value = users.value.filter((item) => item.id !== targetId)
  const needsNextPage = users.value.length === 0 && hasMore.value
  if (needsNextPage) clear()
  return needsNextPage
}

async function handleRelationAction(target: UserListItem) {
  const mode = props.mode
  if (actionUserId.value || target.id === currentUserId.value || mode === 'followers') return

  const viewToken = relationsViewToken
  const removalVersion = externalRemovalVersion
  const previousTotal = total.value
  const isCurrentView = () => viewToken === relationsViewToken && mode === props.mode
  actionUserId.value = target.id
  try {
    await removeProfileRelation(mode, target.id)
    if (!isCurrentView()) return
    abortRelationsRequest()
    abortRelationsSummary()
    const needsNextPage = removeVisibleRelation(target.id)
    const overlappingRemoval = removalVersion !== externalRemovalVersion
    total.value =
      !overlappingRemoval && previousTotal !== null ? Math.max(0, previousTotal - 1) : null
    if (needsNextPage || overlappingRemoval) {
      void fetchRelations(true)
    }
    toastStore.success(
      t(mode === 'following' ? 'profile.unfollowSuccess' : 'profile.unblockSuccess')
    )
  } catch (err) {
    if (!isCurrentView()) return
    toastStore.error(err instanceof ApiError ? err.message : t('common.error'))
  } finally {
    if (isCurrentView()) actionUserId.value = null
  }
}

onProfileRelationRemoved((mode, targetId) => {
  // A view that joined this request already handles the result in handleRelationAction.
  if (mode !== props.mode || actionUserId.value === targetId) return
  externalRemovalVersion += 1
  removeVisibleRelation(targetId)
  total.value = null
  void fetchRelations(true)
})

onMounted(() => {
  void fetchRelations(true)
})

watch(
  () => props.mode,
  () => {
    relationsViewToken += 1
    actionUserId.value = null
    clear()
    total.value = null
    void fetchRelations(true)
  }
)

watch(pageSize, () => {
  if (isEmpty.value && !isLoading.value) return
  void fetchRelations(true)
})

onUnmounted(() => {
  relationsViewToken += 1
  abortRelationsRequest()
  abortRelationsSummary()
})
</script>

<style scoped>
.relations-tab {
  min-height: 20rem;
  --profile-tab-header-count-bg: rgba(var(--color-primary-rgb), 0.08);
  --profile-tab-header-count-border: transparent;
}

.relations-skeleton,
.relations-list {
  display: grid;
  gap: clamp(0.75rem, 2vw, 1rem);
}

.skeleton-card,
.relation-card {
  display: grid;
  gap: var(--spacing-3);
  padding: clamp(0.875rem, 2.5vw, 1.125rem);
}

.skeleton-card {
  grid-template-columns: auto 1fr;
  align-items: center;
}

.skeleton-copy {
  display: grid;
  gap: var(--spacing-2);
}

.relation-card {
  align-items: center;
}

.relation-main {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: var(--spacing-3);
  align-items: start;
}

.relation-copy {
  display: grid;
  gap: var(--spacing-2);
  min-width: 0;
}

.relation-name-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  flex-wrap: wrap;
}

.relation-name {
  margin: 0;
  font-size: var(--text-base);
  font-weight: var(--font-semibold);
  color: var(--color-text-primary);
}

.self-badge {
  display: inline-flex;
  align-items: center;
  min-block-size: calc(var(--appearance-chip-min-block-size) - 0.75rem);
  padding-block: 0.1875rem;
  padding-inline: max(0.6875rem, calc(var(--appearance-chip-padding-inline) * 0.68));
  border-radius: var(--radius-full);
  background: rgba(var(--color-primary-rgb), 0.08);
  color: var(--color-primary);
  font-size: var(--text-xs);
  font-weight: var(--font-medium);
  line-height: var(--appearance-ui-line-height);
}

.relation-bio {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: var(--text-sm);
  line-height: 1.5;
}

.relation-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem 0.75rem;
  color: var(--color-text-tertiary);
  font-size: var(--text-xs);
}

.relation-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-2);
  justify-content: flex-end;
}

@media (max-width: 640px) {
  .relation-card {
    justify-items: start;
  }

  .relation-actions {
    justify-content: flex-start;
  }
}
</style>
