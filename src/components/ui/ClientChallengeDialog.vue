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
const errorMessage = ref('')
const errorDetail = ref('')
let requestController: AbortController | null = null
let disposed = false

const turnstileRef = useTemplateRef<{
  reset: () => void
  rerender?: () => void
  execute?: () => Promise<string>
}>('turnstileRef')

const isOpen = computed(() => clientChallengeState.isOpen.value)
const resolvedSiteKey = computed(() => clientChallengeState.turnstileSiteKey.value)

function resetRequestState() {
  requestController?.abort()
  requestController = null
  isPreparing.value = false
  isSubmitting.value = false
  errorMessage.value = ''
  errorDetail.value = ''
}

function isCurrentRequest(controller: AbortController) {
  return !disposed && isOpen.value && requestController === controller && !controller.signal.aborted
}

watch(
  isOpen,
  (open) => {
    resetRequestState()
    if (open) void ensureSiteKey()
  },
  { immediate: true, flush: 'sync' }
)

onBeforeUnmount(() => {
  disposed = true
  resetRequestState()
})

async function ensureSiteKey() {
  if (disposed || !isOpen.value || resolvedSiteKey.value || isPreparing.value) return

  const controller = new AbortController()
  requestController = controller
  isPreparing.value = true
  errorMessage.value = ''
  errorDetail.value = ''

  try {
    const status = await clientSecurityService.getStatus({ signal: controller.signal })
    if (!isCurrentRequest(controller)) return
    if (status.turnstile_site_key) {
      setClientChallengeSiteKey(status.turnstile_site_key)
    }
    if (!status.challenge_required) {
      resolveClientChallenge()
    }
  } catch (error) {
    if (!isCurrentRequest(controller)) return
    errorMessage.value = error instanceof ApiError ? error.message : t('auth.error.turnstileFailed')
    errorDetail.value = error instanceof Error ? error.message : ''
  } finally {
    if (isCurrentRequest(controller)) {
      isPreparing.value = false
      requestController = null
    }
  }
}

async function handleTurnstileVerify(token: string) {
  if (disposed || !isOpen.value || isPreparing.value || isSubmitting.value) return

  const controller = new AbortController()
  requestController = controller
  isSubmitting.value = true
  errorMessage.value = ''
  errorDetail.value = ''

  try {
    await clientSecurityService.verify(token, { signal: controller.signal })
    if (!isCurrentRequest(controller)) return
    resolveClientChallenge()
  } catch (error) {
    if (!isCurrentRequest(controller)) return
    errorMessage.value = error instanceof ApiError ? error.message : t('auth.error.turnstileFailed')
    errorDetail.value = error instanceof Error ? error.message : ''
  } finally {
    if (isCurrentRequest(controller)) {
      isSubmitting.value = false
      requestController = null
    }
  }
}

function handleTurnstileExpire() {
  if (disposed || !isOpen.value) return
  errorMessage.value = t('auth.error.turnstileRequired')
  errorDetail.value = ''
}

function handleTurnstileError(error?: Error) {
  if (disposed || !isOpen.value) return
  errorMessage.value = t(getTurnstileErrorMessageKey(error))
  errorDetail.value = extractTurnstileErrorCode(error) || ''
}

async function handleRetry() {
  if (disposed || !isOpen.value || isSubmitting.value) return
  errorMessage.value = ''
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
