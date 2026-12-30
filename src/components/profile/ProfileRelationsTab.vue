<template>
  <div
    ref="root"
    class="relations-tab"
    data-testid="profile-relations-tab"
    :data-profile-relations-mode="props.mode"
    tabindex="-1"
  >
    <ProfileTabHeader v-if="props.showHeader" :title="tabTitle" :count="displayTotal" />

    <StateIndicator
      v-if="error && isEmpty"
      variant="error"
      :description="error"
      tabindex="-1"
      @action="() => fetchRelations(true)"
    />

    <div v-else-if="isLoading && users.length === 0" class="relations-skeleton">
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
      <StateIndicator
        v-if="isEmpty"
        variant="empty"
        :description="emptyDescription"
        tabindex="-1"
      />

      <div v-else-if="users.length > 0" class="relations-list">
        <article
          v-for="item in users"
          :key="publicIdKey(item.id)"
          class="relation-card glass-surface--elevated"
          :data-pagination-id="publicIdKey(item.id)"
          tabindex="-1"
        >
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
                <span v-if="isSelf(item.id)" class="self-badge">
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
              v-if="actionLabel && !isSelf(item.id)"
              class="relation-action"
              type="button"
              :variant="props.mode === 'blocked' ? 'secondary' : 'ghost'"
              size="sm"
              :aria-disabled="Boolean(actionUserId) || undefined"
              :aria-busy="matchesPublicId(actionUserId, item.id) || undefined"
              @click="handleRelationAction(item, $event)"
            >
              <Loader2
                v-if="matchesPublicId(actionUserId, item.id)"
                :size="14"
                class="animate-spin"
                aria-hidden="true"
              />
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
        :loading="isLoadingMore"
        :error-message="error"
        @load-more="loadMore"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch, useTemplateRef } from 'vue'
import { Loader2 } from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { storeToRefs } from 'pinia'
import { ApiError, userRelationsService, type UserListItem } from '@/api'
import { normalizeRelationsSummaryCounts } from '@/api/summaryCounts'
import { matchesPublicId, publicIdKey } from '@/types/publicId'
import { usePreferredPageSize } from '@/composables/usePreferredPageSize'
import { getAvatarFallbackLabel, resolveAvatarSrc } from '@/utils/avatarPresentation'
import { useAuthStore, useToastStore } from '@/stores'
import {
  captureAuthSessionSnapshot,
  isAuthSessionSnapshotCurrent,
  subscribeAuthSessionScope,
} from '@/services/authSessionScope'
import ProfileTabHeader from '@/components/profile/ProfileTabHeader.vue'
import Avatar from '@/components/ui/Avatar.vue'
import Button from '@/components/ui/Button.vue'
import LoadMoreSection from '@/components/ui/LoadMoreSection.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import { useProfileRemovalFocus } from './useProfileRemovalFocus'
import { useProfilePaginationFocus } from './useProfilePaginationFocus'
import { removeProfileRow, useProfilePagination } from './profilePagination'
import { onProfileRelationRemoved, removeProfileRelation } from './removeProfileRelation'
import { useNavigationFeedback } from '@/composables/useNavigationFeedback'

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
const root = useTemplateRef<HTMLElement>('root')
const paginationFocus = useProfilePaginationFocus(root, '.relation-card')
const removalFocus = useProfileRemovalFocus(root, '.relation-action')

const users = ref<UserListItem[]>([])
const { nextCursor, hasMore, applyPage, clearPagination } = useProfilePagination()
const total = ref<number | null>(null)
const isLoading = ref(false)
const isLoadingMore = ref(false)
const relationsError = shallowRef<ApiError | 'common.error' | null>(null)
const error = computed(() => {
  const failure = relationsError.value
  if (failure instanceof ApiError) {
    return failure.messageKey ? t(failure.messageKey) : failure.message
  }
  return failure ? t(failure) : null
})
const actionUserId = ref<string | null>(null)
let disposed = false
let scopeVersion = 0
let activeRelationsScope: (() => boolean) | null = null
let relationsController: AbortController | null = null
let relationsRequestToken = 0
let pendingRelationRemovals: Set<string> | null = null
let summaryController: AbortController | null = null
let summaryRequestToken = 0

const pageSize = usePreferredPageSize({ fallback: 20, min: 10, max: 50 })
const currentUserId = computed(() => user.value?.id ?? '')
const isSelf = (id: string) => matchesPublicId(id, currentUserId.value)
const sessionEpoch = ref(captureAuthSessionSnapshot().epoch)
const unsubscribeSession = subscribeAuthSessionScope((session) => {
  sessionEpoch.value = session.epoch
})
const isEmpty = computed(() => users.value.length === 0 && !hasMore.value)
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

function captureRelationsScope() {
  const ownerId = currentUserId.value
  const mode = props.mode
  const version = scopeVersion
  const session = captureAuthSessionSnapshot()
  return () =>
    !disposed &&
    scopeVersion === version &&
    currentUserId.value === ownerId &&
    props.mode === mode &&
    isAuthSessionSnapshotCurrent(session)
}

function cancelRelations() {
  relationsRequestToken += 1
  relationsController?.abort()
  relationsController = null
  pendingRelationRemovals = null
}

function cancelRelationsSummary() {
  summaryRequestToken += 1
  summaryController?.abort()
  summaryController = null
}

async function fetchRelations(reset = true): Promise<boolean> {
  const isCurrent = activeRelationsScope
  if (!isCurrent?.()) return false
  if (reset) {
    cancelRelations()
    cancelRelationsSummary()
    isLoading.value = true
    isLoadingMore.value = false
  } else {
    if (isLoading.value || isLoadingMore.value) return false
    isLoadingMore.value = true
  }

  relationsError.value = null
  const controller = new AbortController()
  relationsController = controller
  const removedIds = new Set<string>()
  pendingRelationRemovals = removedIds
  const requestToken = ++relationsRequestToken
  const options = {
    limit: pageSize.value,
    cursor: reset ? null : nextCursor.value,
  }
  const config = { signal: controller.signal, skipErrorToast: true }

  try {
    const response =
      props.mode === 'followers'
        ? await userRelationsService.getFollowers(options, config)
        : props.mode === 'following'
          ? await userRelationsService.getFollowing(options, config)
          : await userRelationsService.getBlockedUsers(options, config)
    if (!isCurrent() || controller.signal.aborted || requestToken !== relationsRequestToken)
      return false
    const nextItems = Array.isArray(response.items)
      ? response.items.filter((item) => !removedIds.has(publicIdKey(item.id)))
      : []
    const rows = applyPage(response, users.value, nextItems, reset)
    const restoreFocus = reset || hasMore.value ? null : paginationFocus.prepareCompletion()
    users.value = rows
    if (reset) {
      void refreshRelationsSummary()
    }
    void restoreFocus?.(
      () => isCurrent() && !controller.signal.aborted && requestToken === relationsRequestToken
    )
    return true
  } catch (err) {
    if (!isCurrent() || controller.signal.aborted || requestToken !== relationsRequestToken)
      return false
    const message = err instanceof ApiError ? err.message : t('common.error')
    if (isEmpty.value) {
      relationsError.value = err instanceof ApiError ? err : 'common.error'
    } else {
      toastStore.error(message)
    }
    return false
  } finally {
    if (isCurrent() && requestToken === relationsRequestToken) {
      isLoading.value = false
      isLoadingMore.value = false
      if (relationsController === controller) {
        relationsController = null
        pendingRelationRemovals = null
      }
    }
  }
}

async function loadMore() {
  if (!hasMore.value || isLoading.value || isLoadingMore.value) return
  await fetchRelations(false)
}

async function refreshRelationsSummary() {
  const isCurrent = activeRelationsScope
  if (!isCurrent?.()) return
  cancelRelationsSummary()
  const controller = new AbortController()
  summaryController = controller
  const requestToken = summaryRequestToken

  try {
    const summary = await userRelationsService.getSummary({
      signal: controller.signal,
      skipErrorToast: true,
    })
    if (!isCurrent() || controller.signal.aborted || requestToken !== summaryRequestToken) return
    const counts = normalizeRelationsSummaryCounts(summary)
    total.value = counts[props.mode] ?? total.value
  } catch {
    // Keep the confirmed total, or let displayTotal follow the loaded rows.
  } finally {
    if (summaryController === controller) {
      summaryController = null
    }
  }
}

function openUserProfile(userId: string) {
  return navigate(
    isSelf(userId) ? '/profile' : { name: 'user-public-profile', params: { id: userId } }
  )
}

function removeConfirmedRelation(userId: string) {
  const index = removeProfileRow(users.value, userId, pendingRelationRemovals)
  if (typeof total.value === 'number') {
    total.value = Math.max(0, total.value - 1)
  }
  void refreshRelationsSummary()
  return index
}

async function handleRelationAction(target: UserListItem, event?: MouseEvent) {
  const isCurrent = activeRelationsScope
  const mode = props.mode
  if (!isCurrent?.() || actionUserId.value || isSelf(target.id) || mode === 'followers') return
  removalFocus.remember(event)
  const restoreFocus = removalFocus.prepareRemoval()

  actionUserId.value = target.id
  try {
    await removeProfileRelation(mode, target.id)
    if (!isCurrent()) return
    const index = removeConfirmedRelation(target.id)
    void restoreFocus(index, isCurrent)
    toastStore.success(
      t(mode === 'following' ? 'profile.unfollowSuccess' : 'profile.unblockSuccess')
    )
  } catch (err) {
    if (!isCurrent()) return
    toastStore.error(err instanceof ApiError ? err.message : t('common.error'))
  } finally {
    if (isCurrent()) actionUserId.value = null
  }
}

onProfileRelationRemoved((mode, targetId) => {
  const isCurrent = activeRelationsScope
  if (
    !isCurrent?.() ||
    mode !== props.mode ||
    (actionUserId.value && matchesPublicId(actionUserId.value, targetId))
  )
    return
  removeConfirmedRelation(targetId)
})

watch(
  [currentUserId, sessionEpoch, () => props.mode],
  () => {
    scopeVersion += 1
    activeRelationsScope = null
    cancelRelations()
    cancelRelationsSummary()
    users.value = []
    clearPagination()
    total.value = null
    relationsError.value = null
    isLoading.value = false
    isLoadingMore.value = false
    actionUserId.value = null
    if (currentUserId.value) {
      activeRelationsScope = captureRelationsScope()
      void fetchRelations(true)
    }
  },
  { immediate: true }
)

watch(pageSize, () => {
  if (users.value.length === 0 && !isLoading.value) return
  void fetchRelations(true)
})

onUnmounted(() => {
  disposed = true
  unsubscribeSession()
  cancelRelations()
  cancelRelationsSummary()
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
