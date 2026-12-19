<template>
  <Dialog
    :is-open="isOpen"
    :title="dialogTitle"
    :description="dialogDescription"
    size="sm"
    @update:isOpen="handleDialogToggle"
  >
    <div class="verification-dialog">
      <div class="form-group">
        <label for="verification_password">
          {{ $t('auth.password') }}
        </label>
        <div class="input-wrapper">
          <Input
            id="verification_password"
            v-model="password"
            :type="showPassword ? 'text' : 'password'"
            class="input-with-icon"
            autocomplete="current-password"
            :placeholder="$t('auth.passwordPlaceholder')"
            @keydown.enter="handlePasswordKeydown"
          />
          <button
            type="button"
            class="password-toggle"
            :aria-label="showPassword ? $t('common.hide') : $t('common.show')"
            :aria-pressed="showPassword"
            @click="showPassword = !showPassword"
          >
            {{ showPassword ? $t('common.hide') : $t('common.show') }}
          </button>
        </div>
      </div>

      <p v-if="errorMessage" class="field-error">
        {{ errorMessage }}
      </p>
    </div>

    <template #footer>
      <Button variant="ghost" size="sm" :disabled="isSubmitting" @click="handleCancel">
        {{ $t('common.cancel') }}
      </Button>
      <Button
        size="sm"
        :loading="isSubmitting"
        :disabled="!password.trim()"
        @click="submitVerification"
      >
        {{ currentRequest?.confirmLabel || $t('common.confirm') }}
      </Button>
    </template>
  </Dialog>
</template>

<script setup lang="ts">
defineOptions({ name: 'VerificationDialog' })

import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import Input from '@/components/ui/Input.vue'
import { authService, ApiError } from '@/api'
import { clearAuthRuntimeSession } from '@/api/client/auth-runtime'
import {
  dismissVerification,
  isUnauthenticatedVerificationError,
  resolveVerification,
  type VerificationAction,
} from '@/api/verificationBridge'
import { verificationDialogState } from '@/api/verificationState'

const { t, te } = useI18n()

const password = ref('')
const showPassword = ref(false)
const isSubmitting = ref(false)
type VerificationErrorKey =
  'auth.stepUp.invalidPassword' | 'auth.stepUp.sessionExpired' | 'common.error'

const verificationError = ref<{ key: VerificationErrorKey } | { message: string } | null>(null)
const errorMessage = computed(() => {
  const error = verificationError.value
  return error ? ('key' in error ? t(error.key) : error.message) : ''
})
let verificationController: AbortController | null = null

function cancelVerificationSubmission() {
  verificationController?.abort()
  verificationController = null
  isSubmitting.value = false
}

const isOpen = computed(() => verificationDialogState.isOpen.value)
const currentRequest = computed(() => verificationDialogState.currentRequest.value)

const actionReasonKeyMap: Record<string, string> = {
  update_security_settings: 'auth.stepUp.reasons.updateSecuritySettings',
  revoke_sessions: 'auth.stepUp.reasons.revokeSessions',
  export_data: 'auth.stepUp.reasons.exportData',
  delete_account: 'auth.stepUp.reasons.deleteAccount',
  delete_content: 'auth.stepUp.reasons.deleteContent',
  change_email: 'auth.stepUp.reasons.changeEmail',
  change_password: 'auth.stepUp.reasons.changePassword',
  manage_api_keys: 'auth.stepUp.reasons.manageApiKeys',
  admin_operation: 'auth.stepUp.reasons.adminOperation',
}

function dispatchSessionRejected(): void {
  clearAuthRuntimeSession()
  window.dispatchEvent(new CustomEvent('auth:logout', { detail: { reason: 'auth_failed' } }))
}

const dialogTitle = computed(() => currentRequest.value?.title || t('auth.stepUp.title'))

const dialogDescription = computed(() => {
  if (currentRequest.value?.description) {
    return currentRequest.value.description
  }

  const action = currentRequest.value?.action
  if (!action) {
    return t('auth.stepUp.defaultDescription')
  }

  const reasonKey = actionReasonKeyMap[action]
  if (reasonKey && te(reasonKey)) {
    return t(reasonKey)
  }

  return t('auth.stepUp.defaultDescription')
})

watch(
  [isOpen, currentRequest],
  () => {
    cancelVerificationSubmission()
    password.value = ''
    showPassword.value = false
    verificationError.value = null
  },
  { immediate: true, flush: 'sync' }
)

onBeforeUnmount(cancelVerificationSubmission)

function handlePasswordKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229 || event.repeat) return
  void submitVerification()
}

async function submitVerification() {
  const request = currentRequest.value
  if (!isOpen.value || !request || isSubmitting.value || !password.value.trim()) return

  const controller = new AbortController()
  verificationController = controller
  isSubmitting.value = true
  verificationError.value = null

  try {
    const response = await authService.verifyIdentity(
      password.value,
      request.action as VerificationAction,
      request.resourceId,
      { signal: controller.signal, skipErrorToast: true }
    )
    if (controller.signal.aborted) return

    const verificationToken = response.verification_token?.trim()
    if (!verificationToken || response.verified === false) {
      verificationError.value = { key: 'auth.stepUp.invalidPassword' }
      return
    }

    resolveVerification({
      verificationToken,
      ...(response.expires_in === undefined ? {} : { expiresIn: response.expires_in }),
      action: request.action,
      ...(request.resourceId === undefined ? {} : { resourceId: request.resourceId }),
      ...(response.step_up_required === undefined
        ? {}
        : { stepUpRequired: response.step_up_required }),
      ...(response.current_device_trusted === undefined
        ? {}
        : { currentDeviceTrusted: response.current_device_trusted }),
    })
  } catch (error) {
    if (controller.signal.aborted) return
    if (error instanceof ApiError && error.status === 401) {
      if (isUnauthenticatedVerificationError(error)) {
        dispatchSessionRejected()
        verificationError.value = { key: 'auth.stepUp.sessionExpired' }
      } else {
        verificationError.value = { key: 'auth.stepUp.invalidPassword' }
      }
    } else {
      verificationError.value =
        error instanceof ApiError ? { message: error.message } : { key: 'common.error' }
    }
  } finally {
    if (verificationController === controller) {
      verificationController = null
      isSubmitting.value = false
    }
  }
}

function handleCancel() {
  if (isSubmitting.value) return
  dismissVerification()
}

function handleDialogToggle(nextOpen: boolean) {
  if (!nextOpen) {
    handleCancel()
  }
}
</script>

<style scoped>
.verification-dialog {
  display: grid;
  gap: 1rem;
}

.form-group {
  display: grid;
  gap: 0.5rem;
}

.form-group label {
  font-size: var(--text-sm);
  font-weight: var(--font-medium);
  color: var(--color-text-secondary);
}

.input-wrapper {
  position: relative;
}

.input-wrapper .input-with-icon {
  width: 100%;
  padding-right: 4.5rem;
}

.password-toggle {
  position: absolute;
  inset-inline-end: 0.75rem;
  inset-block-start: 50%;
  transform: translateY(-50%);
  border: none;
  background: transparent;
  color: var(--color-text-tertiary);
  cursor: pointer;
  font-size: var(--text-xs);
}

.field-error {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-error);
}
</style>
