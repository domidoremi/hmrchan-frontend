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
            :aria-describedby="errorMessage ? errorId : undefined"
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

      <p v-if="errorMessage" :id="errorId" class="field-error" role="alert">
        {{ errorMessage }}
      </p>
    </div>

    <template #footer>
      <Button variant="ghost" size="sm" @click="dismissVerification">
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

import { computed, onBeforeUnmount, ref, shallowRef, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import Input from '@/components/ui/Input.vue'
import { authService, ApiError } from '@/api'
import { clearAuthRuntimeSession } from '@/api/client/auth-runtime'
import {
  dismissVerification,
  isUnauthenticatedVerificationError,
  normalizeVerificationResponse,
  resolveVerification,
} from '@/api/verificationBridge'
import { verificationDialogState } from '@/api/verificationState'
import { captureAuthSessionSnapshot, subscribeAuthSessionScope } from '@/services/authSessionScope'

const { t, te } = useI18n()
const errorId = `verification-error-${useId()}`

const password = ref('')
const showPassword = ref(false)
const submission = shallowRef<AbortController | null>(null)
const isSubmitting = computed(() => submission.value !== null)
type VerificationErrorKey =
  'auth.stepUp.invalidPassword' | 'auth.stepUp.sessionExpired' | 'common.error'

const verificationError = ref<{ key: VerificationErrorKey } | { message: string } | null>(null)
const errorMessage = computed(() => {
  const error = verificationError.value
  return error ? ('key' in error ? t(error.key) : error.message) : ''
})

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

function cancelSubmission() {
  submission.value?.abort()
  submission.value = null
}

function resetDialog() {
  cancelSubmission()
  password.value = ''
  showPassword.value = false
  verificationError.value = null
}

watch([isOpen, currentRequest], resetDialog, { immediate: true, flush: 'sync' })
const unsubscribeAuthSession = subscribeAuthSessionScope(cancelSubmission)
onBeforeUnmount(() => {
  unsubscribeAuthSession()
  resetDialog()
})

function handlePasswordKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229 || event.repeat) return
  void submitVerification()
}

async function submitVerification() {
  const request = currentRequest.value
  if (!isOpen.value || !request || isSubmitting.value || !password.value.trim()) return

  const sessionSnapshot = captureAuthSessionSnapshot()
  const controller = new AbortController()
  submission.value = controller
  verificationError.value = null

  try {
    const response = await authService.verifyIdentity(
      password.value,
      request.action,
      request.resourceId,
      { skipErrorToast: true, signal: controller.signal }
    )
    if (controller.signal.aborted || currentRequest.value !== request) return
    resolveVerification(normalizeVerificationResponse(response, request), sessionSnapshot)
  } catch (error) {
    if (controller.signal.aborted || currentRequest.value !== request) return
    if (error instanceof ApiError && error.status === 401) {
      if (isUnauthenticatedVerificationError(error)) {
        verificationError.value = { key: 'auth.stepUp.sessionExpired' }
        dispatchSessionRejected()
      } else {
        verificationError.value = { key: 'auth.stepUp.invalidPassword' }
      }
    } else {
      verificationError.value =
        error instanceof ApiError ? { message: error.message } : { key: 'common.error' }
    }
  } finally {
    if (submission.value === controller) submission.value = null
  }
}

function handleDialogToggle(nextOpen: boolean) {
  if (!nextOpen) {
    dismissVerification()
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
