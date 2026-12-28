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
        v-if="error"
        variant="error"
        :description="error.message ?? t('common.error')"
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
                <strong class="settings-overview__meta-value">{{ accountStatus.label }}</strong>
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
              @click="activeSettingsGroup = group.id"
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
                          :select-label="$t('uploader.select')"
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
                  <section id="basic-info" class="settings-section glass-surface--editorial">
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

                    <div class="form-actions">
                      <Button type="submit" :disabled="isProfileBusy || !profileChanges">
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
                      <p class="two-factor-status-value" role="status">{{ accountStatus.label }}</p>
                      <p v-if="accountStatus.hint" class="field-hint">{{ accountStatus.hint }}</p>
                    </div>

                    <div class="account-actions">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        :loading="isExportingData"
                        @click="exportAccountData"
                      >
                        <AnimatedIcon name="explore" :fallback-icon="Download" size="sm" />
                        {{ $t('profile.exportDataAction') }}
                      </Button>
                      <Button
                        v-if="accountStatus.action === 'retry'"
                        type="button"
                        variant="secondary"
                        size="sm"
                        @click="fetchDeletionStatus"
                      >
                        <AnimatedIcon name="loading" :fallback-icon="RefreshCw" size="sm" />
                        {{ $t('common.retry') }}
                      </Button>
                      <Button
                        v-else-if="accountStatus.action === 'restore'"
                        type="button"
                        variant="secondary"
                        size="sm"
                        @click="openRestoreAccountFlow"
                      >
                        <AnimatedIcon name="user" :fallback-icon="User" size="sm" />
                        {{ $t('profile.restoreAccountAction') }}
                      </Button>
                      <Button
                        v-else-if="accountStatus.action === 'delete'"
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
      @update:isOpen="showDeleteAccountDialog = $event"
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
              rows="3"
              :placeholder="$t('profile.deleteAccountReasonPlaceholder')"
            />
          </div>
          <p class="field-hint">{{ $t('profile.deleteAccountHint') }}</p>
        </div>
      </div>

      <template #footer>
        <Button type="button" variant="ghost" size="sm" @click="showDeleteAccountDialog = false">
          {{ $t('common.cancel') }}
        </Button>
        <Button
          type="button"
          variant="danger"
          size="sm"
          :loading="isDeletingAccount"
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

import { ref, computed, onBeforeUnmount, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { handleTabListKeydown } from '@/utils/tabNavigation'
import { useUpdateBlocker } from '@/utils/app-update/updateBlockers'
import { useRouter } from 'vue-router'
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
import { getUserAvatarPreviewUrl, refreshAvatarCache } from '@/composables/useUserAvatar'
import { registerPrivateSessionReset } from '@/services/privateSessionState'
import { isVerificationCancelledError } from '@/api/verificationBridge'
import Avatar from '@/components/ui/Avatar.vue'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import Textarea from '@/components/ui/Textarea.vue'
import StateIndicator from '@/components/ui/StateIndicator.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import { defineAsyncComponent } from 'vue'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import ProfileSubPageHeader from '@/components/profile/ProfileSubPageHeader.vue'
import DraftLeaveGuard from '@/components/ui/DraftLeaveGuard.vue'
import { useProfileAvatarUpload } from './profile-settings/useProfileAvatarUpload'
import Dialog from '@/components/ui/Dialog.vue'
import SettingsPanel from '@/components/layout/SettingsPanel.vue'
import JournalDisplaySettings from '@/features/journal/JournalDisplaySettings.vue'
import SketchDropUploader from '@/components/ui/SketchDropUploader.vue'
import {
  buildDataSummaryItems,
  buildRestoreAccountRouteQuery,
  editableFields,
  formatOptionalDateTime,
  resolveAuthSourceSummaryKey,
  resolveIdentityProvider,
  resolveProfileDisplayName,
  validateProfileResponse,
} from '@/views/profile-settings/profileSettingsModel'

const ImageCropper = defineAsyncComponent(() => import('@/components/ui/ImageCropper.vue'))

const router = useRouter()
const { t } = useI18n()
const authStore = useAuthStore()
const toastStore = useToastStore()
const activeSettingsGroup = ref<'account' | 'appearance' | 'privacy'>('account')

const profile = ref<UserProfile | null>(null)
// ... refs ...
const isLoading = ref(false)
const isSaving = ref(false)
const error = ref<{ message: string | null } | null>(null)
const isDeletionStatusLoading = ref(false)
const isExportingData = ref(false)
const isDeletingAccount = ref(false)
const privacySettingsCategories: Array<'privacy'> = ['privacy']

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
} = useProfileAvatarUpload(pageController.signal, (url) => {
  if (profile.value) profile.value.avatar_url = url
  if (authStore.user) authStore.user.avatar_url = url
  refreshAvatarCache()
  toastStore.success(t('profile.avatarUpdated'))
})
const profileEditInProgress = computed(
  () => isSaving.value || isUploadingAvatar.value || !!cropImageSrc.value
)
const isProfileBusy = computed(() => isLoading.value || profileEditInProgress.value)
let profileFetchController: AbortController | null = null
let profileFetchToken = 0
let deletionStatusController: AbortController | null = null
let deletionStatusToken = 0
let dataSummaryController: AbortController | null = null
let dataSummaryToken = 0
function abortSessionRequests() {
  pageController.abort()
  profileFetchController?.abort()
  deletionStatusController?.abort()
  dataSummaryController?.abort()
  resetAvatarUpload()
}

const unregisterSessionReset = registerPrivateSessionReset(abortSessionRequests)
const profileAvatarPreviewUrl = computed(() => getUserAvatarPreviewUrl(profile.value?.avatar_url))
const showDeleteAccountDialog = ref(false)
const deleteAccountReason = ref('')
type AccountDeletionStatus = Awaited<ReturnType<typeof userService.getDeletionStatus>>
const deletionStatus = ref<AccountDeletionStatus | null>(null)
const accountStatus = computed<{
  label: string
  hint: string | null
  action: 'retry' | 'delete' | 'restore' | null
}>(() => {
  if (isDeletionStatusLoading.value) {
    return { label: t('common.loading'), hint: t('profile.accountStatusLoadingHint'), action: null }
  }
  const status = deletionStatus.value
  if (typeof status?.is_deleted !== 'boolean') {
    return { label: t('profile.accountStatusUnavailable'), hint: null, action: 'retry' }
  }
  if (!status.is_deleted) {
    return {
      label: t('profile.accountActive'),
      hint: t('profile.accountActiveHint'),
      action: 'delete',
    }
  }
  const label = t('profile.accountDeletionPending')
  if (status.can_restore !== true) {
    return { label, hint: t('profile.accountRestoreUnavailableHint'), action: null }
  }
  const days = status.days_remaining
  const hint =
    typeof days === 'number' && Number.isInteger(days) && days > 0
      ? t('profile.accountDeletionPendingHint', { days })
      : t('profile.accountRestoreAvailableHint')
  return { label, hint, action: 'restore' }
})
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

const form = ref({ full_name: '', bio: '' })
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
useUpdateBlocker('profile-settings', () => isLoading.value || hasProfileDraft.value)

const normalizedIdentityProvider = computed(() => {
  return resolveIdentityProvider({
    profileProvider: profile.value?.identity_provider,
    authProvider: authStore.user?.identity_provider,
  })
})

const authSourceSummaryLabel = computed(() => {
  return t(resolveAuthSourceSummaryKey(normalizedIdentityProvider.value))
})

async function fetchProfile(options: { resetForm?: boolean } = {}) {
  const { resetForm = false } = options
  const changesAtStart = profileChanges.value
  const revisionsAtStart = { ...editRevisions }
  profileFetchController?.abort()
  const controller = new AbortController()
  profileFetchController = controller
  const requestToken = ++profileFetchToken

  isLoading.value = true
  error.value = null

  try {
    const data = await userService.getProfile({
      signal: controller.signal,
      skipErrorToast: true,
    })
    if (controller.signal.aborted || requestToken !== profileFetchToken) return
    validateProfileResponse(data)
    profile.value = data
    for (const field of editableFields) {
      if (editRevisions[field] !== revisionsAtStart[field]) continue
      if (resetForm || changesAtStart?.[field] === undefined) form.value[field] = data[field] ?? ''
    }
  } catch (err) {
    if (controller.signal.aborted || requestToken !== profileFetchToken) return
    const message = err instanceof ApiError ? err.message : null
    if (profile.value) toastStore.error(message ?? t('common.error'))
    else error.value = { message }
  } finally {
    if (requestToken === profileFetchToken) {
      isLoading.value = false
      if (profileFetchController === controller) {
        profileFetchController = null
      }
    }
  }
}

async function fetchDeletionStatus() {
  deletionStatusController?.abort()
  const controller = new AbortController()
  deletionStatusController = controller
  const requestToken = ++deletionStatusToken
  isDeletionStatusLoading.value = true
  try {
    const status = await userService.getDeletionStatus({
      signal: controller.signal,
      skipErrorToast: true,
    })
    if (controller.signal.aborted || requestToken !== deletionStatusToken) return
    deletionStatus.value = status
  } catch {
    if (controller.signal.aborted || requestToken !== deletionStatusToken) return
    deletionStatus.value = null
  } finally {
    if (requestToken === deletionStatusToken) {
      isDeletionStatusLoading.value = false
      if (deletionStatusController === controller) deletionStatusController = null
    }
  }
}

async function fetchDataSummary(options: { silent?: boolean } = {}) {
  const { silent = true } = options
  dataSummaryController?.abort()
  const controller = new AbortController()
  dataSummaryController = controller
  const requestToken = ++dataSummaryToken
  isDataSummaryLoading.value = true

  try {
    const summary = await userService.getDataSummary({
      signal: controller.signal,
      skipErrorToast: true,
    })
    if (controller.signal.aborted || requestToken !== dataSummaryToken) return
    dataSummary.value = summary as AccountDataSummary
  } catch {
    if (controller.signal.aborted || requestToken !== dataSummaryToken) return
    dataSummary.value = null
    if (!silent) {
      toastStore.error(t('common.error'))
    }
  } finally {
    if (requestToken === dataSummaryToken) {
      isDataSummaryLoading.value = false
      if (dataSummaryController === controller) dataSummaryController = null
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
  const { signal } = pageController
  const changes = profileChanges.value
  if (signal.aborted || isProfileBusy.value || !changes) return

  const submittedRevisions = { ...editRevisions }
  isSaving.value = true

  try {
    const updated = await userService.updateProfile(changes, { signal, skipErrorToast: true })
    if (signal.aborted) return
    validateProfileResponse(updated, changes)
    profile.value = updated
    for (const field of editableFields) {
      const confirmed = updated[field] ?? ''
      if (authStore.user) authStore.user[field] = confirmed
      if (editRevisions[field] === submittedRevisions[field]) form.value[field] = confirmed
    }
    toastStore.success(t('profile.updateSuccess'))
  } catch (err) {
    if (signal.aborted) return
    toastStore.error(err instanceof ApiError ? err.message : t('common.error'))
  } finally {
    isSaving.value = false
  }
}

function openDeleteAccountDialog() {
  deleteAccountReason.value = ''
  showDeleteAccountDialog.value = true
}

function buildRestoreAccountQuery(includeDeletedNotice = false) {
  return buildRestoreAccountRouteQuery({
    email: profile.value?.email,
    username: profile.value?.username,
    includeDeletedNotice,
  })
}

async function openRestoreAccountFlow() {
  await authStore.logout()
  await router.replace({
    name: 'login',
    query: buildRestoreAccountQuery(),
  })
}

async function exportAccountData() {
  const { signal } = pageController
  if (signal.aborted || isExportingData.value) return

  isExportingData.value = true
  try {
    await userService.exportData({ signal, skipErrorToast: true })
    if (signal.aborted) return
    toastStore.success(t('profile.exportDataSuccess'))
  } catch (err) {
    if (signal.aborted || isVerificationCancelledError(err)) return
    toastStore.error(err instanceof ApiError ? err.message : t('common.error'))
  } finally {
    isExportingData.value = false
  }
}

async function confirmDeleteAccount() {
  const { signal } = pageController
  if (signal.aborted || isDeletingAccount.value || accountStatus.value.action !== 'delete') return

  isDeletingAccount.value = true
  try {
    await userService.deleteAccount(deleteAccountReason.value.trim() || undefined, {
      signal,
      skipErrorToast: true,
    })
    if (signal.aborted) return
    showDeleteAccountDialog.value = false
    deleteAccountReason.value = ''
    toastStore.success(t('profile.deleteAccountSuccess'))
    await Promise.allSettled([fetchDeletionStatus(), fetchDataSummary({ silent: true })])
  } catch (err) {
    if (signal.aborted || isVerificationCancelledError(err)) return
    toastStore.error(err instanceof ApiError ? err.message : t('common.error'))
  } finally {
    if (!signal.aborted) isDeletingAccount.value = false
  }
}

function formatDateTime(value?: string | null) {
  return formatOptionalDateTime(value, '—')
}

onMounted(() => {
  void refreshSettingsData()
})

onBeforeUnmount(() => {
  unregisterSessionReset()
  abortSessionRequests()
  profileFetchController = null
  deletionStatusController = null
  dataSummaryController = null
})
</script>

<style scoped src="../styles/page-systems/profile-settings-page-view.css"></style>
