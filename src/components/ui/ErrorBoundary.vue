<template>
  <slot v-if="!hasError" />
  <div v-else class="error-boundary">
    <div class="error-panel glass-card">
      <div class="error-badge">
        <AnimatedIcon name="sparkle" :fallback-icon="AlertTriangle" size="lg" />
        <span>{{ $t('error.componentError') }}</span>
      </div>

      <h2 class="error-title">{{ headline }}</h2>
      <p class="error-message" role="alert">{{ errorMessage }}</p>

      <div class="error-actions">
        <Button variant="primary" @click="retry">
          <AnimatedIcon name="loading" :fallback-icon="RefreshCw" size="sm" />
          {{ $t('common.retry') }}
        </Button>
        <Button variant="secondary" @click="copyReport">
          <AnimatedIcon name="explore" :fallback-icon="Copy" size="sm" />
          {{ copyLabel }}
        </Button>
        <Button variant="ghost" @click="goHome">
          <AnimatedIcon name="home" :fallback-icon="Home" size="sm" />
          {{ $t('nav.home') }}
        </Button>
      </div>

      <div class="error-meta">
        <span>{{ $t('error.technicalDetails') }}</span>
        <span class="error-meta-divider">•</span>
        <span>{{ timestamp }}</span>
      </div>

      <details v-if="isDev && errorDetails" class="error-details">
        <summary>{{ $t('error.technicalDetails') || 'Technical details' }}</summary>
        <pre class="error-stack">{{ errorDetails }}</pre>
      </details>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onErrorCaptured, onScopeDispose, computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { AlertTriangle, RefreshCw, Home, Copy } from '@lucide/vue'
import Button from './Button.vue'
import AnimatedIcon from '@/components/animation/AnimatedIcon.vue'
import { copyToClipboard } from '@/utils/modernAPIs'
import { useNavigationFeedback } from '@/composables/useNavigationFeedback'

interface Props {
  fallbackMessage?: string
  headline?: string
  logError?: boolean
  onError?: (error: Error, info: string) => void
}

const props = withDefaults(defineProps<Props>(), {
  logError: true,
})
defineSlots<{
  default?: () => unknown
}>()

const emit = defineEmits<{
  error: [error: Error, info: string]
  retry: []
}>()

const route = useRoute()
const { t } = useI18n()
const hasError = ref(false)
const navigate = useNavigationFeedback(() => t('nav.home'), [() => route.fullPath, hasError])
const capturedMessage = ref<string | null>(null)
const errorMessage = computed(
  () => props.fallbackMessage || capturedMessage.value || t('common.error')
)
const errorDetails = ref('')
const timestamp = ref('')
const copyLabelKey = ref('error.copyReport')
const copyLabel = computed(() => t(copyLabelKey.value))
let copyRequest = 0
let copyController: AbortController | null = null

function invalidateCopy() {
  copyRequest++
  copyController?.abort()
  copyController = null
  copyLabelKey.value = 'error.copyReport'
}

onScopeDispose(invalidateCopy)

const isDev = computed(() => import.meta.env.DEV)
const headline = computed(() => props.headline || t('error.componentError'))

function normalizeCapturedError(value: unknown): Error {
  if (value instanceof Error) return value
  if (typeof value === 'string') return new Error(value)
  if (
    value &&
    typeof value === 'object' &&
    'message' in value &&
    typeof value.message === 'string'
  ) {
    return new Error(value.message)
  }
  return new Error('An unexpected error occurred')
}

onErrorCaptured((caught: unknown, instance, info: string) => {
  const error = normalizeCapturedError(caught)
  invalidateCopy()
  hasError.value = true
  const message =
    caught instanceof Error ||
    typeof caught === 'string' ||
    (caught &&
      typeof caught === 'object' &&
      'message' in caught &&
      typeof caught.message === 'string')
      ? error.message.trim()
      : ''
  capturedMessage.value = message || null
  errorDetails.value = `${error.name}: ${error.message}\n\nComponent: ${instance?.$options?.name || 'Unknown'}\nInfo: ${info}\n\nStack:\n${error.stack || 'No stack trace available'}`
  timestamp.value = new Date().toLocaleString()

  if (props.logError) {
    console.error('[ErrorBoundary] Caught error:', caught)
    console.error('[ErrorBoundary] Component info:', info)
  }

  emit('error', error, info)

  return false
})

function resetError() {
  hasError.value = false
  capturedMessage.value = null
  errorDetails.value = ''
  invalidateCopy()
}

watch(() => route.fullPath, resetError)

function retry() {
  resetError()
  emit('retry')
}

function goHome() {
  if (route.fullPath === '/') {
    retry()
    return
  }
  return navigate('/')
}

async function copyReport() {
  copyController?.abort()
  const controller = new AbortController()
  copyController = controller
  const request = ++copyRequest
  const report = `${errorMessage.value}\n${errorDetails.value}\nTime: ${timestamp.value}`
  const copied = await copyToClipboard(report, controller.signal)
  if (request !== copyRequest) return
  copyController = null
  copyLabelKey.value = copied ? 'error.copySuccess' : 'error.copyFailed'
}
</script>

<style scoped>
.error-boundary {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 20rem;
  padding: var(--spacing-6);
}

.error-panel {
  max-width: min(90vw, 32.5rem);
  width: 100%;
  padding: var(--spacing-8);
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-4);
}

.error-badge {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-2);
  padding: var(--spacing-2) var(--spacing-4);
  border-radius: var(--radius-full);
  background: rgba(var(--color-error-rgb), 0.12);
  color: var(--color-error);
  font-size: var(--text-sm);
  margin: 0 auto;
}

.error-title {
  font-size: var(--text-2xl);
  font-weight: var(--font-semibold);
  color: var(--color-text-primary);
  margin: 0;
}

.error-message {
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
  line-height: 1.6;
  margin: 0;
}

.error-actions {
  display: flex;
  justify-content: center;
  gap: var(--spacing-3);
  flex-wrap: wrap;
}

.error-meta {
  display: flex;
  justify-content: center;
  gap: var(--spacing-2);
  font-size: var(--text-xs);
  color: var(--color-text-tertiary);
}

.error-meta-divider {
  opacity: 0.6;
}

.error-details {
  margin-top: var(--spacing-2);
  text-align: left;
}

.error-details summary {
  cursor: pointer;
  font-size: var(--text-sm);
  color: var(--color-text-tertiary);
  padding: var(--spacing-2);
  border-radius: var(--radius-md);
  transition: background var(--transition-fast);
}

.error-details summary:hover {
  background: var(--glass-bg-subtle);
}

.error-stack {
  margin-top: var(--spacing-3);
  padding: var(--spacing-4);
  background: var(--color-surface-variant);
  border-radius: var(--radius-md);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--color-text-secondary);
  overflow-x: auto;
  white-space: pre-wrap;
  word-break: break-all;
  max-height: 13.75rem;
  overflow-y: auto;
}

@media (max-width: 640px) {
  .error-panel {
    padding: var(--spacing-6);
  }

  .error-actions {
    flex-direction: column;
  }

  .error-actions .btn {
    width: 100%;
  }
}
</style>
