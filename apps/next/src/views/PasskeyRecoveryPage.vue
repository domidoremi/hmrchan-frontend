<template>
  <div class="auth-page auth-page--recovery">
    <AuthEntryShell
      :title="pageTitle"
      :subtitle="pageSubtitle"
      :show-tabs="false"
      split
      @back="handleBack"
    >
      <form class="auth-form" @submit.prevent="handleSubmit">
        <div class="auth-card auth-card--stack">
          <div class="form-group">
            <label for="recovery-email">{{ $t('auth.passkeyRecovery.emailLabel') }}</label>
            <Input
              id="recovery-email"
              v-model="email"
              type="email"
              autocomplete="email"
              :disabled="step === 'verify'"
              :placeholder="$t('auth.emailPlaceholder')"
              required
            />
          </div>

          <div v-if="step === 'verify'" class="form-group">
            <label for="recovery-code">{{ $t('auth.passkeyRecovery.codeLabel') }}</label>
            <Input
              id="recovery-code"
              v-model="verificationCode"
              type="text"
              inputmode="numeric"
              autocomplete="one-time-code"
              :placeholder="$t('auth.riskVerificationCodePlaceholder')"
              required
            />
          </div>

          <div v-if="step === 'verify'" class="form-group">
            <label for="recovery-password">{{ $t('auth.passkeyRecovery.passwordLabel') }}</label>
            <Input
              id="recovery-password"
              v-model="password"
              type="password"
              autocomplete="current-password"
              :placeholder="$t('auth.passwordPlaceholder')"
            />
            <p class="field-hint">{{ $t('auth.passkeyRecovery.passwordHint') }}</p>
          </div>

          <p v-if="codeSent" class="auth-helper auth-helper--emphasis">
            {{ $t('auth.passkeyRecovery.codeSent') }}
          </p>
          <p v-if="errorMessage" class="field-error">{{ errorMessage }}</p>

          <div class="action-group">
            <Button type="submit" full-width :loading="isSubmitting">
              {{
                step === 'start'
                  ? $t('auth.passkeyRecovery.sendCodeAction')
                  : $t('auth.passkeyRecovery.verifyAction')
              }}
            </Button>
            <Button
              v-if="step === 'verify'"
              type="button"
              variant="ghost"
              full-width
              :disabled="isSubmitting"
              @click="resetToStart"
            >
              {{ $t('common.reset') }}
            </Button>
          </div>
        </div>
      </form>

      <template #footer>
        <p class="auth-footer">
          {{ $t('auth.passkeyRecovery.loginHint') }}
          <RouterLink to="/login" @click="requests.cancel">{{ $t('nav.login') }}</RouterLink>
        </p>
      </template>
    </AuthEntryShell>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'PasskeyRecoveryPage' })

import { computed, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { ApiError, authService } from '@/api'
import { AuthEntryShell } from '@/components/auth/entry'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { useAuthEntryAttempt } from '@/composables/useAuthEntryAttempt'

type Step = 'start' | 'verify'
type RecoveryError =
  ApiError | 'auth.emailRequired' | 'auth.error.codeRequired' | 'auth.error.unknown' | null

const router = useRouter()
const { t } = useI18n()

const step = ref<Step>('start')
const email = ref('')
const verificationCode = ref('')
const password = ref('')
const recoveryError = shallowRef<RecoveryError>(null)
const errorMessage = computed(() => {
  const error = recoveryError.value
  return error instanceof ApiError ? error.message : error ? t(error) : ''
})
const codeSent = ref(false)
const requests = useAuthEntryAttempt()
const isSubmitting = requests.busy

watch(
  email,
  () => {
    requests.cancel()
    recoveryError.value = null
    codeSent.value = false
  },
  { flush: 'sync' }
)

const pageTitle = computed(() =>
  step.value === 'start' ? t('auth.passkeyRecovery.title') : t('auth.passkeyRecovery.verifyTitle')
)
const pageSubtitle = computed(() =>
  step.value === 'start' ? t('auth.passkeyRecovery.subtitle') : t('auth.passkeyRecovery.verifyHint')
)

function handleBack() {
  if (step.value === 'verify') {
    resetToStart()
    return
  }

  requests.cancel()
  if (window.history.length > 1) {
    router.back()
    return
  }

  void router.replace('/login')
}

function resetToStart() {
  requests.cancel()
  step.value = 'start'
  verificationCode.value = ''
  password.value = ''
  recoveryError.value = null
}

async function handleSubmit() {
  if (isSubmitting.value) return

  recoveryError.value = null
  codeSent.value = false

  if (!email.value.trim()) {
    recoveryError.value = 'auth.emailRequired'
    return
  }

  const attempt = requests.begin()
  if (!attempt) return

  try {
    if (step.value === 'start') {
      await authService.startPasskeyRecovery(
        { identifier: email.value.trim() },
        { signal: attempt.signal }
      )
      if (!attempt.isCurrent()) return
      step.value = 'verify'
      codeSent.value = true
      return
    }

    if (!verificationCode.value.trim()) {
      recoveryError.value = 'auth.error.codeRequired'
      return
    }

    const result = await authService.verifyPasskeyRecovery(
      {
        identifier: email.value.trim(),
        verification_code: verificationCode.value.trim(),
        ...(password.value ? { password: password.value } : {}),
      },
      { signal: attempt.signal }
    )
    if (!attempt.isCurrent()) return

    await router.push({
      name: 'passkey-recovery-detail',
      params: { id: result.recovery_id },
    })
  } catch (error) {
    if (!attempt.isCurrent()) return
    recoveryError.value = error instanceof ApiError ? error : 'auth.error.unknown'
  } finally {
    attempt.dispose()
  }
}
</script>

<style scoped>
.field-hint {
  margin: 0;
}
</style>
