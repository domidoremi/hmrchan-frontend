<template>
  <div class="settings-page profile-sub-page">
    <div class="container">
      <ProfileSubPageHeader
        :title="$t('profile.settings')"
        :subtitle="$t('profile.settingsSubtitle')"
      >
        <template #actions>
          <Button
            variant="ghost"
            size="sm"
            type="button"
            :disabled="isProfileBusy"
            @click="refreshSettingsData"
          >
            <AnimatedIcon name="loading" :fallback-icon="RefreshCw" size="sm" />
            {{ $t(isLoading ? 'common.loading' : 'common.refresh') }}
          </Button>
        </template>
      </ProfileSubPageHeader>

      <StateIndicator
        v-if="profileError && !profile"
        variant="error"
        :description="error ?? t('common.error')"
        @action="fetchProfile()"
      />

      <template v-else-if="isLoading && !profile">
        <div class="settings-skeleton">
          <div class="settings-section glass-surface--base">
            <div class="skeleton-header">
              <Skeleton width="100px" height="20px" />
            </div>
            <div class="skeleton-avatar-section">
              <Skeleton variant="avatar" width="80px" height="80px" />
              <Skeleton width="140px" height="40px" />
            </div>
          </div>
          <div class="settings-section glass-surface--base">
            <div class="skeleton-header">
              <Skeleton width="120px" height="20px" />
            </div>
            <div class="skeleton-form">
              <Skeleton width="100%" height="48px" />
              <Skeleton width="100%" height="48px" />
              <Skeleton width="100%" height="100px" />
            </div>
          </div>
        </div>
      </template>

      <template v-else-if="profile">
        <div v-if="error" class="settings-refresh-error" role="alert">
          <p>{{ error ?? t('common.error') }}</p>
          <Button variant="ghost" :disabled="isProfileBusy" @click="fetchProfile()">
            {{ $t('common.retry') }}
          </Button>
        </div>
        <div class="settings-dashboard">
          <section class="settings-overview glass-surface--editorial">
            <div class="settings-overview__copy">
              <p class="settings-overview__eyebrow">{{ $t('profile.summary') }}</p>
              <h2 class="settings-overview__title">{{ userDisplayName }}</h2>
              <p class="settings-overview__subtitle">{{ $t('profile.settingsHint') }}</p>
            </div>

            <div class="settings-overview__meta">
              <div class="settings-overview__meta-item">
                <span class="settings-overview__meta-label">{{ $t('email.currentEmail') }}</span>
                <strong class="settings-overview__meta-value">{{ profile.email }}</strong>
              </div>
              <div class="settings-overview__meta-item">
                <span class="settings-overview__meta-label">{{
                  $t('profile.loginMethodTitle')
                }}</span>
                <strong class="settings-overview__meta-value">{{ authSourceSummaryLabel }}</strong>
              </div>
              <div class="settings-overview__meta-item">
                <span class="settings-overview__meta-label">{{
                  $t('profile.accountStatusLabel')
                }}</span>
                <strong class="settings-overview__meta-value">{{ accountStatusLabel }}</strong>
              </div>
            </div>
          </section>

          <div
            class="settings-group-switcher"
            role="tablist"
            @keydown="handleTabListKeydown"
            :aria-label="$t('profile.settings')"
          >
            <button
              v-for="group in settingsDashboardGroups"
              :key="group.id"
              :id="`settings-tab-${group.id}`"
              :aria-controls="`settings-panel-${group.id}`"
              type="button"
              class="settings-group-switcher__item"
              :class="{ 'settings-group-switcher__item--active': activeSettingsGroup === group.id }"
              :aria-selected="activeSettingsGroup === group.id"
              :tabindex="activeSettingsGroup === group.id ? 0 : -1"
              role="tab"
              @click="selectSettingsGroup(group.id)"
            >
              <div class="settings-group-switcher__icon">
                <AnimatedIcon :name="group.iconName" :fallback-icon="group.icon" size="sm" />
              </div>
              <div class="settings-group-switcher__copy">
                <strong>{{ group.title }}</strong>
              </div>
            </button>
          </div>

          <div class="settings-layout">
            <div class="settings-main">
              <div
                v-show="activeSettingsGroup === 'account'"
                id="settings-panel-account"
                role="tabpanel"
                aria-labelledby="settings-tab-account"
                class="settings-group-panel"
              >
                <form class="settings-form" @submit.prevent="saveProfile">
                  <!-- Avatar Section -->
                  <section id="avatar-section" class="settings-section glass-surface--editorial">
                    <div class="settings-section-head">
                      <div class="settings-section-icon">
                        <AnimatedIcon name="user" :fallback-icon="User" size="sm" />
                      </div>
                      <div>
                        <h2 class="settings-section-title">{{ $t('profile.avatar') }}</h2>
                        <p class="settings-section-desc">{{ $t('profile.avatarSectionHint') }}</p>
                      </div>
                    </div>
                    <div class="avatar-section">
                      <div class="avatar-wrapper">
                        <Avatar
                          class="avatar-preview"
                          :src="profileAvatarPreviewUrl"
                          :alt="profile.username"
                          size="custom"
                          loading="eager"
                        >
                          <template #fallback>
                            <AnimatedIcon name="user" :fallback-icon="User" size="xl" />
                          </template>
                        </Avatar>
                        <div class="avatar-badge">
                          <AnimatedIcon name="sparkle" :fallback-icon="Camera" size="sm" />
                        </div>
                      </div>
                      <div class="avatar-info">
                        <p class="avatar-hint">
                          {{ $t('profile.avatarHint') }}
                        </p>
                        <SketchDropUploader
                          ref="avatarUploaderRef"
                          mode="avatar"
                          class="avatar-uploader"
                          :title="$t('profile.uploadAvatar')"
                          :description="$t('profile.avatarSectionHint')"
                          :select-label="
                            $t(isUploadingAvatar ? 'common.loading' : 'uploader.select')
                          "
                          :hint="$t('profile.avatarMetaHint')"
                          accept="image/jpeg,image/png,image/gif,image/webp"
                          :multiple="false"
                          :max-files="1"
                          :auto-upload="false"
                          :disabled="isProfileBusy"
                          :validate-fn="validateAvatarUpload"
                          @error="toastStore.error($event)"
                          @selected="handleAvatarQueueSelected"
                        />
                        <p v-if="isUploadingAvatar" class="avatar-hint" role="status">
                          {{ $t('uploader.status.uploading') }}
                        </p>
                        <div v-else-if="failedAvatarFile" class="avatar-retry">
                          <p class="avatar-hint">{{ $t('uploader.errors.uploadFailed') }}</p>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            :disabled="isProfileBusy"
                            @click="!isProfileBusy && retryAvatarUpload()"
                          >
                            {{ $t('common.retry') }}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            :disabled="isProfileBusy"
                            @click="discardFailedAvatar"
                          >
                            {{ $t('profile.discardAvatarChange') }}
                          </Button>
                        </div>
                        <div class="avatar-meta">
                          <span>{{ $t('profile.avatarMetaHint') }}</span>
                          <span class="meta-dot" />
                          <span>{{ $t('profile.avatarMetaPrivacy') }}</span>
                        </div>
                      </div>
                    </div>
                  </section>

                  <!-- Basic Info Section -->
                  <section
                    id="basic-info"
                    ref="basicInfo"
                    class="settings-section glass-surface--editorial"
                  >
                    <div class="settings-section-head">
                      <div class="settings-section-icon">
                        <AnimatedIcon name="explore" :fallback-icon="FileText" size="sm" />
                      </div>
                      <div>
                        <h2 class="settings-section-title">{{ $t('profile.basicInfo') }}</h2>
                        <p class="settings-section-desc">{{ $t('profile.basicInfoHint') }}</p>
                      </div>
                    </div>

                    <!-- Username (readonly) -->
                    <div class="form-group">
                      <label for="username">
                        <AnimatedIcon name="explore" :fallback-icon="AtSign" size="sm" />
                        {{ $t('profile.username') }}
                      </label>
                      <div class="input-wrapper input-readonly">
                        <Input
                          id="username"
                          :model-value="profile.username"
                          type="text"
                          class="input-with-icon"
                          autocomplete="username"
                          disabled
                          readonly
                        />
                        <AnimatedIcon
                          name="sparkle"
                          :fallback-icon="Lock"
                          size="sm"
                          class="input-icon-right"
                        />
                      </div>
                      <p class="field-hint">{{ $t('profile.usernameReadonly') }}</p>
                    </div>

                    <!-- Display Name -->
                    <div class="form-group">
                      <label for="full_name">
                        <AnimatedIcon name="user" :fallback-icon="User" size="sm" />
                        {{ $t('profile.fullName') }}
                      </label>
                      <div class="input-wrapper">
                        <Input
                          id="full_name"
                          v-model="form.full_name"
                          type="text"
                          class="input-with-icon"
                          maxlength="255"
                          :placeholder="$t('profile.fullNamePlaceholder')"
                          autocomplete="name"
                          @update:model-value="editRevisions.full_name++"
                        />
                      </div>
                      <p class="field-hint">{{ $t('profile.displayNameHint') }}</p>
                    </div>

                    <!-- Bio -->
                    <div class="form-group">
                      <label for="bio">
                        <AnimatedIcon name="explore" :fallback-icon="FileText" size="sm" />
                        {{ $t('profile.bio') }}
                      </label>
                      <div class="input-wrapper">
                        <Textarea
                          id="bio"
                          v-model="form.bio"
                          class="bio-textarea"
                          maxlength="500"
                          rows="4"
                          :placeholder="$t('profile.bioPlaceholder')"
                          @update:model-value="editRevisions.bio++"
                        />
                      </div>
                      <div class="field-hint-row">
                        <p class="field-hint">{{ $t('profile.bioHint') }}</p>
                        <span
                          class="char-count"
                          :class="{ 'char-count--warning': (form.bio?.length || 0) > 450 }"
                        >
                          {{ form.bio?.length || 0 }}/500
                        </span>
                      </div>
                    </div>

                    <p v-if="profileChanges && !isSaving" role="status" class="field-hint">
                      {{ $t('profile.unsavedChanges') }}
                    </p>
                    <div class="form-actions">
                      <Button type="submit" :disabled="profileEditInProgress || !profileChanges">
                        <span v-if="isSaving" class="spinner spinner-sm" />
                        <AnimatedIcon v-else name="sparkle" :fallback-icon="Save" size="sm" />
                        {{ $t('common.save') }}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        :disabled="isProfileBusy"
                        @click="fetchProfile({ resetForm: true })"
                      >
                        <AnimatedIcon name="loading" :fallback-icon="RefreshCw" size="sm" />
                        {{ $t('common.reset') }}
                      </Button>
                    </div>
                  </section>
                </form>
              </div>

              <section
                v-show="activeSettingsGroup === 'appearance'"
                id="settings-panel-appearance"
                role="tabpanel"
                aria-labelledby="settings-tab-appearance"
                class="settings-section settings-section--embedded glass-surface--editorial"
              >
                <div class="settings-section-head">
                  <div class="settings-section-icon">
                    <AnimatedIcon name="sparkle" :fallback-icon="Palette" size="sm" />
                  </div>
                  <div>
                    <h2 class="settings-section-title">{{ $t('settings.categoryAppearance') }}</h2>
                    <p class="settings-section-desc">{{ $t('settings.display') }}</p>
                  </div>
                </div>

                <JournalDisplaySettings />
              </section>

              <div
                v-show="activeSettingsGroup === 'privacy'"
                id="settings-panel-privacy"
                role="tabpanel"
                aria-labelledby="settings-tab-privacy"
                class="settings-group-panel"
              >
                <section
                  class="settings-section settings-section--embedded glass-surface--editorial"
                >
                  <div class="settings-section-head">
                    <div class="settings-section-icon">
                      <AnimatedIcon name="sparkle" :fallback-icon="Download" size="sm" />
                    </div>
                    <div>
                      <h2 class="settings-section-title">{{ $t('settings.categoryPrivacy') }}</h2>
                      <p class="settings-section-desc">{{ $t('settings.privacy') }}</p>
                    </div>
                  </div>

                  <SettingsPanel
                    :compact="false"
                    :embedded="true"
                    :show-header="false"
                    :allowed-categories="privacySettingsCategories"
                  />
                </section>

                <section
                  id="account-section"
                  class="settings-section glass-surface--editorial account-section"
                >
                  <div class="settings-section-head">
                    <div class="settings-section-icon">
                      <AnimatedIcon name="explore" :fallback-icon="Download" size="sm" />
                    </div>
                    <div>
                      <h2 class="settings-section-title">{{ $t('profile.accountToolsTitle') }}</h2>
                      <p class="settings-section-desc">{{ $t('profile.accountToolsHint') }}</p>
                    </div>
                  </div>

                  <div class="account-status-card">
                    <div class="account-status-copy">
                      <p class="two-factor-status-label">{{ $t('profile.accountStatusLabel') }}</p>
                      <p class="two-factor-status-value" role="status">{{ accountStatusLabel }}</p>
                      <p v-if="accountStatusHint" class="field-hint">{{ accountStatusHint }}</p>
                    </div>

                    <div class="account-actions">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        :loading="!!exportController"
                        @click="exportAccountData"
                      >
                        <AnimatedIcon name="explore" :fallback-icon="Download" size="sm" />
                        {{ $t('profile.exportDataAction') }}
                      </Button>
                      <Button
                        v-if="canRetryStatus"
                        type="button"
                        variant="secondary"
                        size="sm"
                        @click="fetchDeletionStatus()"
                      >
                        <AnimatedIcon name="loading" :fallback-icon="RefreshCw" size="sm" />
                        {{ $t('common.retry') }}
                      </Button>
                      <Button
                        v-else-if="canRestoreAccount"
                        type="button"
                        variant="secondary"
                        size="sm"
                        :loading="isRestoringAccount"
                        @click="openRestoreAccountFlow"
                      >
                        <AnimatedIcon name="user" :fallback-icon="User" size="sm" />
                        {{ $t('profile.restoreAccountAction') }}
                      </Button>
                      <Button
                        v-else-if="canDeleteAccount"
                        type="button"
                        variant="danger"
                        size="sm"
                        @click="openDeleteAccountDialog"
                      >
                        <AnimatedIcon name="explore" :fallback-icon="Trash2" size="sm" />
                        {{ $t('profile.deleteAccountAction') }}
                      </Button>
                    </div>
                  </div>

                  <div class="account-summary-card">
                    <div class="account-summary-card__header">
                      <div>
                        <p class="two-factor-status-label">{{ $t('profile.dataSummaryTitle') }}</p>
                        <p class="field-hint">{{ $t('profile.dataSummaryHint') }}</p>
                      </div>

                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        :loading="isDataSummaryLoading"
                        @click="refreshAccountDataSummary"
                      >
                        <AnimatedIcon name="loading" :fallback-icon="RefreshCw" size="sm" />
                        {{ $t('common.refresh') }}
                      </Button>
                    </div>

                    <div class="account-meta-grid">
                      <div class="account-meta-item">
                        <span class="account-meta-label">{{ $t('profile.accountCreatedAt') }}</span>
                        <span class="account-meta-value">
                          {{
                            dataSummary?.created_at
                              ? formatDateTime(dataSummary.created_at)
                              : formatDateTime(profile.created_at)
                          }}
                        </span>
                      </div>
                      <div class="account-meta-item">
                        <span class="account-meta-label">{{
                          $t('profile.accountSummaryUsername')
                        }}</span>
                        <span class="account-meta-value"
                          >@{{ dataSummary?.username || profile.username }}</span
                        >
                      </div>
                      <div class="account-meta-item">
                        <span class="account-meta-label">{{
                          $t('profile.accountSummaryEmail')
                        }}</span>
                        <span class="account-meta-value">{{
                          dataSummary?.email || profile.email
                        }}</span>
                      </div>
                    </div>

                    <div v-if="dataSummary" class="account-count-grid">
                      <div
                        v-for="item in dataSummaryItems"
                        :key="item.key"
                        class="account-count-item glass-surface--base"
                      >
                        <span class="account-count-value">{{ item.value }}</span>
                        <span class="account-count-label">{{ item.label }}</span>
                      </div>
                    </div>
                    <p v-else-if="!isDataSummaryLoading" class="field-hint">
                      {{ $t('profile.dataSummaryUnavailable') }}
                    </p>
                  </div>
                </section>
              </div>
            </div>
          </div>
        </div>
      </template>
    </div>

    <Teleport to="body">
      <ImageCropper
        v-if="cropImageSrc"
        :image-src="cropImageSrc"
        @crop="handleCroppedImage"
        @cancel="closeCropper"
      />
    </Teleport>

    <Dialog
      :is-open="showDeleteAccountDialog"
      :title="$t('profile.deleteAccountConfirmTitle')"
      :description="$t('profile.deleteAccountConfirmDesc')"
      size="sm"
      :show-close="!isDeletingAccount"
      :close-on-overlay="!isDeletingAccount"
      :close-on-escape="!isDeletingAccount"
      @update:isOpen="closeDeleteAccountDialog"
    >
      <div class="report-form">
        <div class="form-group">
          <label for="delete_account_reason">
            <AnimatedIcon name="explore" :fallback-icon="FileText" size="sm" />
            {{ $t('profile.deleteAccountReasonLabel') }}
          </label>
          <div class="input-wrapper">
            <Textarea
              id="delete_account_reason"
              v-model="deleteAccountReason"
              :disabled="isDeletingAccount"
              rows="3"
              :placeholder="$t('profile.deleteAccountReasonPlaceholder')"
            />
          </div>
          <p class="field-hint">{{ $t('profile.deleteAccountHint') }}</p>
        </div>
      </div>

      <template #footer>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          :disabled="isDeletingAccount"
          @click="closeDeleteAccountDialog"
        >
          {{ $t('common.cancel') }}
        </Button>
        <Button
          type="button"
          variant="danger"
          size="sm"
          :loading="isDeletingAccount"
          :disabled="!canDeleteAccount || isDeletingAccount"
          @click="confirmDeleteAccount"
        >
          {{ $t('profile.deleteAccountAction') }}
        </Button>
      </template>
    </Dialog>
    <DraftLeaveGuard
      route-name="profile-settings"
      :dirty="hasProfileDraft && !!authStore.user"
      :signal="pageController.signal"
      :title="$t('profile.editProfile')"
      :message="$t('spatial.draftFailed')"
      :confirm-text="$t('spatial.clearDraft')"
    />
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'ProfileSettingsPage' })

import { ref, computed, nextTick, onMounted, onBeforeUnmount, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { handleTabListKeydown } from '@/utils/tabNavigation'
// ... icons imports ...
import {
  User,
  Camera,
  FileText,
  AtSign,
  Lock,
  Save,
  RefreshCw,
  Download,
  Trash2,
  Palette,
} from '@lucide/vue'
import { userService, type UserProfile, ApiError } from '@/api'
import { useAuthStore, useToastStore } from '@/stores'
import {
  captureAuthSessionSnapshot,
  subscribeAuthSessionScope,
  type AuthSessionSnapshot,
} from '@/services/authSessionScope'
import { getUserAvatarPreviewUrl, refreshAvatarCache } from '@/composables/useUserAvatar'
import { isVerificationCancelledError } from '@/api/verificationBridge'
import { useAccountDeletion } from '@/views/profile-settings/useAccountDeletion'
import Avatar from '@/components/ui/Avatar.vue'
import { useUpdateBlocker } from '@/utils/app-update/updateBlockers'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import DraftLeaveGuard from '@/components/ui/DraftLeaveGuard.vue'
import { useProfileAvatarUpload } from './profile-settings/useProfileAvatarUpload'
import { useProfileSettingsNavigation } from './profile-settings/useProfileSettingsNavigation'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import Textarea from '@/components/ui/Textarea.vue'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import { defineAsyncComponent, shallowRef } from 'vue'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import ProfileSubPageHeader from '@/components/profile/ProfileSubPageHeader.vue'
import Dialog from '@/components/ui/Dialog.vue'
import SettingsPanel from '@/components/layout/SettingsPanel.vue'
import JournalDisplaySettings from '@/features/journal/JournalDisplaySettings.vue'
import SketchDropUploader from '@/components/ui/SketchDropUploader.vue'
import {
  buildDataSummaryItems,
  buildRestoreAccountRouteQuery,
  editableFields,
  validateProfileResponse,
  formatOptionalDateTime,
  resolveAuthSourceSummaryKey,
  resolveIdentityProvider,
  resolveProfileDisplayName,
} from '@/views/profile-settings/profileSettingsModel'

const ImageCropper = defineAsyncComponent(() => import('@/components/ui/ImageCropper.vue'))

const { t, locale } = useI18n()
const authStore = useAuthStore()
const toastStore = useToastStore()
const { activeSettingsGroup, selectSettingsGroup } = useProfileSettingsNavigation()

const profile = ref<UserProfile | null>(null)
// ... refs ...
const isLoading = ref(false)
const isSaving = ref(false)
const profileError = shallowRef<ApiError | 'common.error' | null>(null)
const error = computed(() => {
  const failure = profileError.value
  if (failure instanceof ApiError) {
    return failure.messageKey ? t(failure.messageKey) : failure.message
  }
  return failure ? t(failure) : null
})
const exportController = shallowRef<AbortController | null>(null)
const isRestoringAccount = ref(false)
const privacySettingsCategories: Array<'privacy'> = ['privacy']

let profileFetchController: AbortController | null = null
let settingsSession = captureAuthSessionSnapshot()
let disposed = false
const pageController = new AbortController()
const {
  closeCropper,
  cropImageSrc,
  discardFailedAvatar,
  failedAvatarFile,
  handleAvatarQueueSelected,
  handleCroppedImage,
  isUploadingAvatar,
  resetAvatarUpload,
  retryAvatarUpload,
  validateAvatarUpload,
} = useProfileAvatarUpload(pageController.signal, async (url) => {
  const session = settingsSession
  if (!isCurrentSession(session)) return
  if (profile.value) profile.value.avatar_url = url
  if (authStore.user) authStore.user.avatar_url = url
  refreshAvatarCache()
  await authStore.fetchCurrentUser()
  if (isCurrentSession(session)) toastStore.success(t('profile.avatarUpdated'))
})
const profileEditInProgress = computed(
  () => isSaving.value || isUploadingAvatar.value || !!cropImageSrc.value
)
const isProfileBusy = computed(() => isLoading.value || profileEditInProgress.value)
const profileAvatarPreviewUrl = computed(() => getUserAvatarPreviewUrl(profile.value?.avatar_url))
const {
  accountStatusLabel,
  accountStatusHint,
  canDeleteAccount,
  canRestoreAccount,
  canRetryStatus,
  isDeletingAccount,
  showDeleteAccountDialog,
  deleteAccountReason,
  openDeleteAccountDialog,
  closeDeleteAccountDialog,
  confirmDeleteAccount,
  fetchDeletionStatus,
  resetAccountDeletion,
} = useAccountDeletion(() => isCurrentSession(settingsSession), fetchDataSummary)
let summaryController: AbortController | null = null
type AccountDataSummary = Awaited<ReturnType<typeof userService.getDataSummary>> & {
  username?: string
  email?: string
  created_at?: string
  data_counts?: Record<string, number>
}
const dataSummary = ref<AccountDataSummary | null>(null)
const isDataSummaryLoading = ref(false)
const userDisplayName = computed(() =>
  resolveProfileDisplayName({
    fullName: profile.value?.full_name,
    username: profile.value?.username,
  })
)
const settingsDashboardGroups = computed(() => [
  {
    id: 'account' as const,
    title: t('profile.basicInfo'),
    description: t('profile.basicInfoHint'),
    icon: User,
    iconName: 'user',
  },
  {
    id: 'appearance' as const,
    title: t('settings.categoryAppearance'),
    description: t('settings.display'),
    icon: Palette,
    iconName: 'sparkle',
  },
  {
    id: 'privacy' as const,
    title: t('settings.categoryPrivacy'),
    description: t('profile.accountToolsHint'),
    icon: Download,
    iconName: 'explore',
  },
])
const dataSummaryItems = computed(() => {
  return buildDataSummaryItems(dataSummary.value?.data_counts).map((item) => ({
    key: item.key,
    label: t(item.labelKey),
    value: item.value,
  }))
})

function profileEditableValues(data: UserProfile | null) {
  return { full_name: data?.full_name ?? '', bio: data?.bio ?? '' }
}

const form = ref(profileEditableValues(null))
const editRevisions = { full_name: 0, bio: 0 }
const profileChanges = computed(() => {
  if (!profile.value) return null
  const changes: Partial<typeof form.value> = {}
  for (const field of editableFields) {
    if (form.value[field] !== (profile.value[field] ?? '')) changes[field] = form.value[field]
  }
  return Object.keys(changes).length ? changes : null
})
const hasProfileDraft = computed(
  () => profileEditInProgress.value || !!profileChanges.value || !!failedAvatarFile.value
)
useUpdateBlocker(
  'profile-settings',
  () => !pageController.signal.aborted && (isLoading.value || hasProfileDraft.value)
)
function isCurrentSession(session: AuthSessionSnapshot) {
  return (
    !disposed &&
    !authStore.isLoggingOut &&
    !pageController.signal.aborted &&
    session === settingsSession &&
    session.principalId === authStore.user?.id
  )
}

function applyProfile(
  data: UserProfile,
  baseline: ReturnType<typeof profileEditableValues>,
  previousAvatar: UserProfile['avatar_url'],
  revisions: typeof editRevisions
) {
  const avatar = profile.value?.avatar_url
  profile.value =
    avatar !== undefined && avatar !== previousAvatar ? { ...data, avatar_url: avatar } : data
  const saved = profileEditableValues(data)
  for (const field of ['full_name', 'bio'] as const) {
    if (editRevisions[field] === revisions[field] && form.value[field] === baseline[field])
      form.value[field] = saved[field]
  }
}

const normalizedIdentityProvider = computed(() => {
  return resolveIdentityProvider({
    profileProvider: profile.value?.identity_provider,
    authProvider: authStore.user?.identity_provider,
  })
})

const authSourceSummaryLabel = computed(() => {
  return t(resolveAuthSourceSummaryKey(normalizedIdentityProvider.value))
})

function cancelProfileFetch() {
  profileFetchController?.abort()
  profileFetchController = null
  isLoading.value = false
}

async function fetchProfile(options: { resetForm?: boolean } = {}) {
  const session = settingsSession
  if (!isCurrentSession(session) || profileEditInProgress.value) return
  cancelProfileFetch()
  const controller = new AbortController()
  profileFetchController = controller
  // Refresh only clean fields. Reset may replace the draft that existed at click time.
  const revisions = { ...editRevisions }
  const baseline = options.resetForm ? { ...form.value } : profileEditableValues(profile.value)
  const previousAvatar = profile.value?.avatar_url
  isLoading.value = true
  profileError.value = null

  try {
    const data = await userService.getProfile({
      signal: controller.signal,
      skipErrorToast: true,
    })
    if (controller.signal.aborted || !isCurrentSession(session)) return
    validateProfileResponse(data)
    applyProfile(data, baseline, previousAvatar, revisions)
  } catch (err) {
    if (controller.signal.aborted || !isCurrentSession(session)) return
    profileError.value = err instanceof ApiError ? err : 'common.error'
    if (profile.value) toastStore.error(error.value ?? t('common.error'))
  } finally {
    if (profileFetchController === controller) {
      isLoading.value = false
      profileFetchController = null
    }
  }
}

function cancelDataSummary() {
  summaryController?.abort()
  summaryController = null
  isDataSummaryLoading.value = false
}

async function fetchDataSummary(options: { silent?: boolean } = {}) {
  const session = settingsSession
  if (!isCurrentSession(session)) return
  cancelDataSummary()
  const controller = new AbortController()
  summaryController = controller
  isDataSummaryLoading.value = true

  try {
    const summary = await userService.getDataSummary({
      signal: controller.signal,
      skipErrorToast: true,
    })
    if (controller.signal.aborted || !isCurrentSession(session)) return
    dataSummary.value = summary as AccountDataSummary
  } catch {
    if (controller.signal.aborted || !isCurrentSession(session)) return
    dataSummary.value = null
    if (options.silent === false) toastStore.error(t('common.error'))
  } finally {
    if (summaryController === controller) {
      summaryController = null
      isDataSummaryLoading.value = false
    }
  }
}

async function refreshAccountDataSummary() {
  await fetchDataSummary({ silent: false })
}

async function refreshSettingsData() {
  await Promise.allSettled([
    fetchProfile(),
    fetchDeletionStatus(),
    fetchDataSummary({ silent: true }),
  ])
}

async function saveProfile() {
  const session = settingsSession
  const generation = settingsRefreshVersion
  const isSaveCurrent = () => generation === settingsRefreshVersion && isCurrentSession(session)
  const changes = profileChanges.value
  if (!isCurrentSession(session) || profileEditInProgress.value || !changes || !profile.value)
    return
  cancelProfileFetch()
  const previousAvatar = profile.value.avatar_url
  const submitted = { ...form.value }
  const revisions = { ...editRevisions }
  isSaving.value = true
  try {
    const updated = await userService.updateProfile(changes, { skipErrorToast: true })
    if (!isSaveCurrent()) return
    validateProfileResponse(updated, changes)
    applyProfile(updated, submitted, previousAvatar, revisions)
    if (authStore.user) Object.assign(authStore.user, profileEditableValues(updated))
    profileError.value = null
    if (!profileChanges.value) toastStore.success(t('profile.updateSuccess'))
  } catch (err) {
    if (!isSaveCurrent()) return
    toastStore.error(err instanceof ApiError ? err.message : t('common.error'))
  } finally {
    if (isSaveCurrent()) isSaving.value = false
  }
}
async function openRestoreAccountFlow() {
  const session = settingsSession
  if (!isCurrentSession(session) || !canRestoreAccount.value || isRestoringAccount.value) return
  const query = buildRestoreAccountRouteQuery({
    email: profile.value?.email,
    username: profile.value?.username,
    includeDeletedNotice: false,
  })
  isRestoringAccount.value = true
  try {
    await authStore.logout({ name: 'login', query, replace: true })
  } finally {
    if (isCurrentSession(session)) isRestoringAccount.value = false
  }
}

async function exportAccountData() {
  const session = settingsSession
  if (exportController.value || !profile.value || !isCurrentSession(session)) return

  const controller = new AbortController()
  exportController.value = controller
  try {
    await userService.exportData({ signal: controller.signal, skipErrorToast: true })
    if (!controller.signal.aborted && isCurrentSession(session))
      toastStore.success(t('profile.exportDataSuccess'))
  } catch (err) {
    if (
      controller.signal.aborted ||
      !isCurrentSession(session) ||
      isVerificationCancelledError(err)
    )
      return
    toastStore.error(err instanceof ApiError ? err.message : t('common.error'))
  } finally {
    if (exportController.value === controller) exportController.value = null
  }
}

function formatDateTime(value?: string | null) {
  return formatOptionalDateTime(value, '—', locale.value)
}

let settingsRefreshVersion = 0
function resetSettingsState() {
  settingsRefreshVersion++
  cancelProfileFetch()
  profile.value = null
  form.value = profileEditableValues(null)
  profileError.value = null
  isSaving.value = false
  resetAccountDeletion()
  cancelDataSummary()
  dataSummary.value = null
  exportController.value?.abort()
  exportController.value = null
  isRestoringAccount.value = false
  resetAvatarUpload()
  editRevisions.full_name += 1
  editRevisions.bio += 1
}

let settingsRefreshQueued = false
function queueSettingsRefresh() {
  if (settingsRefreshQueued) return
  settingsRefreshQueued = true
  // Scope changes precede the store user and its private-state reset.
  void nextTick(() => {
    settingsRefreshQueued = false
    if (isCurrentSession(settingsSession)) void refreshSettingsData()
  })
}

const stopSessionObservation = subscribeAuthSessionScope((session) => {
  settingsSession = session
  resetSettingsState()
  queueSettingsRefresh()
})

const unregisterSessionReset = registerPrivateSessionReset(() => {
  resetSettingsState()
})

watch(
  () => authStore.user?.id,
  (userId, previousUserId) => {
    if (userId === previousUserId) return
    resetSettingsState()
    queueSettingsRefresh()
  },
  { flush: 'sync' }
)

onMounted(() => {
  if (isCurrentSession(settingsSession)) void refreshSettingsData()
})

onBeforeUnmount(() => {
  disposed = true
  pageController.abort()
  resetAvatarUpload()
  unregisterSessionReset()
  stopSessionObservation()
  exportController.value?.abort()
  cancelProfileFetch()
  cancelDataSummary()
  resetAccountDeletion()
})
</script>

<style scoped src="../styles/page-systems/profile-settings-page-view.css"></style>
