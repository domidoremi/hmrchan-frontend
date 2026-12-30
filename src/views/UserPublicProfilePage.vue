<template>
  <div class="user-public-profile-page">
    <div class="container">
      <div class="page-actions">
        <Button type="button" variant="ghost" size="sm" @click="goBack">
          {{ $t('common.back') }}
        </Button>
      </div>

      <StateIndicator v-if="error" variant="error" :description="error" @action="loadProfile" />

      <template v-else>
        <section class="profile-card empty-surface">
          <template v-if="isLoading">
            <div class="profile-skeleton">
              <Skeleton variant="avatar" width="5rem" height="5rem" />
              <div class="profile-skeleton-copy">
                <Skeleton width="12rem" height="1.5rem" />
                <Skeleton width="7rem" height="1rem" />
                <Skeleton width="100%" height="1rem" />
                <Skeleton width="70%" height="1rem" />
              </div>
            </div>
          </template>

          <template v-else-if="profile">
            <div class="profile-hero">
              <Avatar
                :src="resolveAvatarSrc(profile.avatar_url)"
                :alt="profile.username"
                size="xl"
                loading="eager"
                decoding="async"
                fetch-priority="high"
                :fallback="getAvatarFallbackLabel(profile.username)"
              />

              <div class="profile-copy">
                <div class="profile-name-row">
                  <h1 class="profile-name">{{ profile.username }}</h1>
                  <span v-if="isCurrentUser" class="profile-badge">{{ $t('profile.you') }}</span>
                </div>
                <p class="profile-handle">@{{ profile.username }}</p>
                <p class="profile-bio">{{ profile.bio || $t('common.noDescription') }}</p>

                <div class="profile-stats">
                  <div class="stat-item">
                    <span class="stat-label">{{ $t('profile.tabs.followers') }}</span>
                    <strong class="stat-value">{{ profile.follower_count ?? 0 }}</strong>
                  </div>
                  <div class="stat-item">
                    <span class="stat-label">{{ $t('profile.tabs.following') }}</span>
                    <strong class="stat-value">{{ profile.following_count ?? 0 }}</strong>
                  </div>
                </div>

                <div class="relation-badges">
                  <span v-if="relationState.is_followed_by" class="relation-badge">
                    {{ $t('profile.relationFollowsYou') }}
                  </span>
                  <span
                    v-if="relationState.is_blocked_by"
                    class="relation-badge relation-badge--warning"
                  >
                    {{ $t('profile.relationBlockedYou') }}
                  </span>
                  <span
                    v-if="relationState.is_blocking"
                    class="relation-badge relation-badge--warning"
                  >
                    {{ $t('profile.relationshipBlocked') }}
                  </span>
                </div>
              </div>
            </div>
          </template>
        </section>

        <section
          v-if="profile && !isLoading"
          class="profile-card profile-card--actions empty-surface content-auto-sm"
        >
          <div class="action-header">
            <div>
              <h2 class="action-title">{{ $t('profile.publicProfileTitle') }}</h2>
              <p class="action-desc">{{ $t('profile.publicProfileHint') }}</p>
            </div>
          </div>

          <div class="action-list">
            <Button v-if="isCurrentUser" type="button" size="sm" @click="goToOwnProfile">
              {{ $t('nav.profile') }}
            </Button>

            <template v-else>
              <Button
                type="button"
                size="sm"
                :loading="actionType === 'follow'"
                :disabled="relationState.is_blocked_by || Boolean(actionType)"
                @click="toggleFollow"
              >
                {{
                  relationState.is_following
                    ? $t('profile.unfollowAction')
                    : $t('profile.followAction')
                }}
              </Button>

              <Button
                type="button"
                :variant="relationState.is_blocking ? 'secondary' : 'danger'"
                size="sm"
                :loading="actionType === 'block'"
                :disabled="Boolean(actionType)"
                @click="toggleBlock"
              >
                {{
                  relationState.is_blocking
                    ? $t('profile.unblockAction')
                    : $t('profile.blockAction')
                }}
              </Button>
            </template>
          </div>
        </section>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'UserPublicProfilePage' })

import { computed, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { storeToRefs } from 'pinia'
import { ApiError, userRelationsService, type UserPublicProfile, type UserRelation } from '@/api'
import { matchesPublicId } from '@/types/publicId'
import { getAvatarFallbackLabel, resolveAvatarSrc } from '@/utils/avatarPresentation'
import { useAuthStore, useToastStore } from '@/stores'
import {
  captureAuthSessionSnapshot,
  isAuthSessionSnapshotCurrent,
  subscribeAuthSessionScope,
} from '@/services/authSessionScope'
import Avatar from '@/components/ui/Avatar.vue'
import Button from '@/components/ui/Button.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import StateIndicator from '@/components/ui/StateIndicator.vue'

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const authStore = useAuthStore()
const toastStore = useToastStore()
const { user } = storeToRefs(authStore)

const userId = computed(() =>
  route.name === 'user-public-profile' ? String(route.params['id'] ?? '') : ''
)
const currentUserId = computed(() => user.value?.id ?? '')
const isCurrentUser = computed(() => matchesPublicId(userId.value, currentUserId.value))
const sessionEpoch = ref(captureAuthSessionSnapshot().epoch)
const unsubscribeSession = subscribeAuthSessionScope((session) => {
  sessionEpoch.value = session.epoch
})
const relationScope = computed(() =>
  currentUserId.value && userId.value
    ? JSON.stringify([sessionEpoch.value, currentUserId.value, userId.value])
    : null
)

const profile = ref<UserPublicProfile | null>(null)
const relation = ref<UserRelation | null>(null)
const isLoading = ref(false)
const profileError = shallowRef<ApiError | 'common.error' | null>(null)
const error = computed(() => {
  const failure = profileError.value
  if (failure instanceof ApiError)
    return failure.messageKey ? t(failure.messageKey) : failure.message
  return failure ? t(failure) : null
})
const pendingActions = reactive(new Map<string, 'follow' | 'block'>())
const actionType = computed(() => {
  const scope = relationScope.value
  return scope ? pendingActions.get(scope) : undefined
})
let requestToken = 0
let loadedScope: string | null = null
let profileViewToken = 0
let profileRequestController: AbortController | null = null
let disposed = false
function abortProfileRequest() {
  profileRequestController?.abort()
  profileRequestController = null
}

const relationState = computed<UserRelation>(() => {
  if (relation.value) return relation.value
  return {
    is_following: profile.value?.is_following ?? false,
    is_followed_by: profile.value?.is_followed_by ?? false,
    is_blocking: profile.value?.is_blocking ?? false,
    is_blocked_by: profile.value?.is_blocked_by ?? false,
  }
})

async function loadProfile() {
  const currentRequestToken = ++requestToken
  abortProfileRequest()
  const session = captureAuthSessionSnapshot()
  const isCurrent = () =>
    !disposed && currentRequestToken === requestToken && isAuthSessionSnapshotCurrent(session)
  const scope = relationScope.value
  if (!scope) {
    profile.value = null
    relation.value = null
    profileError.value = null
    isLoading.value = false
    loadedScope = null
    return
  }
  if (isCurrentUser.value) {
    await router.replace('/profile')
    return
  }

  const controller = new AbortController()
  profileRequestController = controller
  isLoading.value = true
  profileError.value = null

  try {
    const [profileResponse, relationResponse] = await Promise.all([
      userRelationsService.getUserProfile(userId.value, {
        signal: controller.signal,
        skipErrorToast: true,
      }),
      userRelationsService.getRelation(userId.value, {
        signal: controller.signal,
        skipErrorToast: true,
      }),
    ])

    if (!isCurrent() || controller.signal.aborted) return

    profile.value = profileResponse
    relation.value = relationResponse
    loadedScope = scope
  } catch (err) {
    if (!isCurrent() || controller.signal.aborted) return
    controller.abort()
    profileError.value = err instanceof ApiError ? err : 'common.error'
  } finally {
    if (profileRequestController === controller) profileRequestController = null
    if (isCurrent()) {
      isLoading.value = false
    }
  }
}

function toggleFollow() {
  const isFollowing = relationState.value.is_following
  return updateRelation(
    'follow',
    isFollowing ? userRelationsService.unfollowUser : userRelationsService.followUser,
    isFollowing ? 'profile.unfollowSuccess' : 'profile.followSuccess'
  )
}

function toggleBlock() {
  const isBlocking = relationState.value.is_blocking
  return updateRelation(
    'block',
    isBlocking ? userRelationsService.unblockUser : userRelationsService.blockUser,
    isBlocking ? 'profile.unblockSuccess' : 'profile.blockSuccess'
  )
}

async function updateRelation(
  type: 'follow' | 'block',
  apply: (targetId: string, config?: { skipErrorToast: boolean }) => Promise<void>,
  successMessage: string
) {
  const scope = relationScope.value
  if (!scope || scope !== loadedScope || !profile.value || isLoading.value) return
  if (pendingActions.has(scope) || !matchesPublicId(profile.value.id, userId.value)) return

  const viewToken = profileViewToken
  const session = captureAuthSessionSnapshot()
  const isCurrent = () =>
    !disposed &&
    viewToken === profileViewToken &&
    isAuthSessionSnapshotCurrent(session) &&
    relationScope.value === scope &&
    pendingActions.has(scope)
  pendingActions.set(scope, type)
  try {
    await apply(profile.value.id, { skipErrorToast: true })
    if (!isCurrent()) return
    toastStore.success(t(successMessage))
    await loadProfile()
  } catch (err) {
    if (isCurrent()) {
      toastStore.error(err instanceof ApiError ? err.message : t('common.error'))
    }
  } finally {
    pendingActions.delete(scope)
  }
}

function goBack() {
  router.back()
}

function goToOwnProfile() {
  void router.push('/profile')
}

watch(
  relationScope,
  (scope) => {
    if (!scope) profileViewToken += 1
    profile.value = null
    relation.value = null
    profileError.value = null
    isLoading.value = false
    loadedScope = null
    void loadProfile()
  },
  { immediate: true, flush: 'sync' }
)
onBeforeUnmount(() => {
  disposed = true
  profileViewToken += 1
  requestToken++
  abortProfileRequest()
  unsubscribeSession()
  pendingActions.clear()
})
</script>

<style scoped>
.user-public-profile-page {
  padding-block: var(--spacing-4);
}

.container {
  display: grid;
  gap: clamp(0.875rem, 2.5vw, 1.25rem);
}

.page-actions {
  display: flex;
  justify-content: flex-start;
}

.profile-card {
  display: grid;
  gap: var(--spacing-4);
}

.profile-skeleton,
.profile-hero {
  display: grid;
  grid-template-columns: minmax(5rem, auto) minmax(0, 1fr);
  gap: clamp(1rem, 3vw, 1.5rem);
  align-items: start;
}

.profile-skeleton-copy,
.profile-copy {
  display: grid;
  gap: var(--spacing-3);
  min-inline-size: 0;
}

.profile-name-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  flex-wrap: wrap;
}

.profile-name {
  margin: 0;
  font-size: clamp(1.5rem, 3.5vw, 2rem);
  font-weight: var(--font-bold);
}

.profile-badge,
.relation-badge {
  padding: 0.125rem 0.625rem;
  border-radius: var(--radius-full);
  background: rgba(var(--color-primary-rgb), 0.08);
  border: 1px solid rgba(var(--color-primary-rgb), 0.14);
  color: var(--color-primary);
  font-size: var(--text-xs);
  font-weight: var(--font-medium);
}

.relation-badge--warning {
  background: rgba(var(--color-warning-rgb), 0.12);
  border-color: rgba(var(--color-warning-rgb), 0.18);
  color: var(--color-warning);
}

.profile-handle {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: var(--text-sm);
}

.profile-bio {
  margin: 0;
  color: var(--color-text-primary);
  line-height: 1.7;
}

.profile-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 8rem), 1fr));
  gap: var(--spacing-3);
}

.stat-item {
  display: grid;
  gap: var(--spacing-1);
  padding: var(--spacing-3);
  border: 1px solid var(--page-control-border);
  border-radius: var(--radius-lg);
  background: color-mix(in srgb, var(--page-card-bg) 90%, rgba(var(--color-primary-rgb), 0.04));
}

.stat-label {
  color: var(--color-text-tertiary);
  font-size: var(--text-xs);
}

.stat-value {
  color: var(--color-text-primary);
  font-size: clamp(1.125rem, 2vw, 1.5rem);
}

.relation-badges,
.action-list {
  display: flex;
  flex-wrap: wrap;
  gap: var(--spacing-2);
}

.action-header {
  display: grid;
  gap: var(--spacing-1);
}

.action-title {
  margin: 0;
  font-size: var(--text-lg);
  font-weight: var(--font-semibold);
}

.action-desc {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: var(--text-sm);
}

@media (max-width: 640px) {
  .profile-skeleton,
  .profile-hero {
    grid-template-columns: 1fr;
  }

  .action-list > * {
    flex: 1 1 100%;
  }
}
</style>
