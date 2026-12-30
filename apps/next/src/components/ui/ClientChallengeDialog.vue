<template>
  <Dialog
    :is-open="isOpen"
    :title="$t('auth.verifyTitle')"
    size="sm"
    allow-overflow
    @update:isOpen="handleDialogToggle"
  >
    <div class="client-challenge-dialog">
      <p v-if="isPreparing" class="client-challenge-dialog__hint">
        {{ $t('auth.clientChallengeLoading') }}
      </p>

      <TurnstileWidget
        v-else-if="resolvedSiteKey"
        ref="turnstileRef"
        :site-key="resolvedSiteKey"
        action="client_verify"
        appearance="execute"
        execution="execute"
        auto-execute
        @verify="handleTurnstileVerify"
        @expire="handleTurnstileExpire"
        @error="handleTurnstileError"
      />

      <p v-else class="client-challenge-dialog__hint">
        {{ $t('auth.clientChallengeLoading') }}
      </p>

      <p v-if="errorMessage" class="field-error">{{ errorMessage }}</p>
      <p v-if="errorDetail" class="client-challenge-dialog__detail">{{ errorDetail }}</p>
    </div>

    <template #footer>
      <Button
        v-if="errorMessage"
        variant="secondary"
        size="sm"
        :disabled="isSubmitting"
        @click="handleRetry"
      >
        {{ $t('common.retry') }}
      </Button>
      <Button variant="ghost" size="sm" :disabled="isSubmitting" @click="handleCancel">
        {{ $t('common.cancel') }}
      </Button>
    </template>
  </Dialog>
</template>

<script setup lang="ts">
defineOptions({ name: 'ClientChallengeDialog' })

import { computed, onBeforeUnmount, ref, watch, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import TurnstileWidget from '@/components/ui/TurnstileWidget.vue'
import { ApiError } from '@/api'
import { clientSecurityService } from '@/api/clientSecurityService'
import { extractTurnstileErrorCode, getTurnstileErrorMessageKey } from '@/utils/turnstile'
import {
  clientChallengeState,
  dismissClientChallenge,
  resolveClientChallenge,
  setClientChallengeSiteKey,
} from '@/api/clientChallengeBridge'

const { t } = useI18n()

const isSubmitting = ref(false)
const isPreparing = ref(false)
const challengeError = ref<{ key: string } | { message: string } | null>(null)
const errorMessage = computed(() => {
  const error = challengeError.value
  return error ? ('key' in error ? t(error.key) : error.message) : ''
})
const errorDetail = ref('')
let statusController: AbortController | null = null
let verificationController: AbortController | null = null
let disposed = false

function cancelChallengeRequests() {
  statusController?.abort()
  statusController = null
  verificationController?.abort()
  verificationController = null
  isPreparing.value = false
  isSubmitting.value = false
}

const turnstileRef = useTemplateRef<{
  reset: () => void
  rerender?: () => void
  execute?: () => Promise<string>
}>('turnstileRef')

const isOpen = computed(() => clientChallengeState.isOpen.value)
const resolvedSiteKey = computed(() => clientChallengeState.turnstileSiteKey.value)

watch(
  isOpen,
  (open) => {
    cancelChallengeRequests()
    challengeError.value = null
    errorDetail.value = ''
    if (open) void ensureSiteKey()
  },
  { immediate: true, flush: 'sync' }
)

onBeforeUnmount(() => {
  disposed = true
  cancelChallengeRequests()
})

async function ensureSiteKey() {
  if (disposed || !isOpen.value || resolvedSiteKey.value || isPreparing.value) return

  const controller = new AbortController()
  statusController = controller
  isPreparing.value = true
  challengeError.value = null
  errorDetail.value = ''

  try {
    const status = await clientSecurityService.getStatus({ signal: controller.signal })
    if (controller.signal.aborted) return
    if (status.turnstile_site_key) {
      setClientChallengeSiteKey(status.turnstile_site_key)
    }
    if (!status.challenge_required) {
      resolveClientChallenge()
    }
  } catch (error) {
    if (controller.signal.aborted) return
    challengeError.value =
      error instanceof ApiError ? { message: error.message } : { key: 'auth.error.turnstileFailed' }
    errorDetail.value = error instanceof Error ? error.message : ''
  } finally {
    if (statusController === controller) {
      statusController = null
      isPreparing.value = false
    }
  }
}

async function handleTurnstileVerify(token: string) {
  if (disposed || !isOpen.value || isSubmitting.value) return

  const controller = new AbortController()
  verificationController = controller
  isSubmitting.value = true
  challengeError.value = null
  errorDetail.value = ''

  try {
    await clientSecurityService.verify(token, { signal: controller.signal })
    if (controller.signal.aborted) return
    resolveClientChallenge()
  } catch (error) {
    if (controller.signal.aborted) return
    challengeError.value =
      error instanceof ApiError ? { message: error.message } : { key: 'auth.error.turnstileFailed' }
    errorDetail.value = error instanceof Error ? error.message : ''
  } finally {
    if (verificationController === controller) {
      verificationController = null
      isSubmitting.value = false
    }
  }
}

function handleTurnstileExpire() {
  if (disposed || !isOpen.value) return
  challengeError.value = { key: 'auth.error.turnstileRequired' }
  errorDetail.value = ''
}

function handleTurnstileError(error?: Error) {
  if (disposed || !isOpen.value) return
  challengeError.value = { key: getTurnstileErrorMessageKey(error) }
  errorDetail.value = extractTurnstileErrorCode(error) || ''
}

async function handleRetry() {
  if (disposed || !isOpen.value || isSubmitting.value) return
  challengeError.value = null
  errorDetail.value = ''

  if (!resolvedSiteKey.value) {
    await ensureSiteKey()
    return
  }

  if (turnstileRef.value?.rerender) {
    turnstileRef.value.rerender()
    return
  }

  turnstileRef.value?.reset()
}

function handleCancel() {
  if (disposed || !isOpen.value || isSubmitting.value) return
  dismissClientChallenge()
}

function handleDialogToggle(nextOpen: boolean) {
  if (!nextOpen) {
    handleCancel()
  }
}
</script>

<style scoped>
.client-challenge-dialog {
  display: grid;
  gap: 1rem;
}

.client-challenge-dialog__hint {
  margin: 0;
  color: var(--color-text-secondary);
  font-size: 0.95rem;
  line-height: 1.55;
}

.client-challenge-dialog__detail {
  margin: -0.5rem 0 0;
  color: var(--color-text-tertiary);
  font-size: var(--text-xs);
  line-height: 1.5;
}
</style>
