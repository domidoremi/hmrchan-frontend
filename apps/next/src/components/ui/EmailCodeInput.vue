<template>
  <div class="email-code-input" :class="{ 'email-code-input--error': error }">
    <input
      v-for="(_, i) in digits"
      :key="i"
      :ref="(el) => setRef(el as HTMLInputElement | null, i)"
      v-model="digits[i]"
      type="text"
      inputmode="numeric"
      autocomplete="one-time-code"
      maxlength="1"
      class="code-digit"
      :class="{ 'code-digit--filled': digits[i] }"
      :disabled="disabled"
      :aria-label="`${$t('auth.twoFactorCode')} ${i + 1}`"
      :aria-invalid="error"
      :aria-describedby="describedBy"
      @compositionstart="clearResetTimer"
      @input="handleInput($event, i)"
      @keydown="handleKeydown($event, i)"
      @paste="handlePaste($event)"
      @focus="handleFocus(i)"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, watch, nextTick, onUnmounted } from 'vue'

interface Props {
  length?: number
  disabled?: boolean
  error?: boolean
  describedBy?: string | undefined
}

const props = withDefaults(defineProps<Props>(), {
  length: 6,
  disabled: false,
  error: false,
})

const emit = defineEmits<{
  complete: [code: string]
}>()

const modelValue = defineModel<string>({ default: '' })

function createDigitsFromCode(code: string): string[] {
  const normalized = code.replace(/\D/g, '').slice(0, props.length)
  return Array.from({ length: props.length }, (_, i) => normalized[i] || '')
}

const digits = ref<string[]>(createDigitsFromCode(modelValue.value))
const inputRefs: (HTMLInputElement | null)[] = []

function setRef(el: HTMLInputElement | null, i: number) {
  inputRefs[i] = el
}

function getCode(): string {
  return digits.value.join('')
}

function handleInput(event: Event, index: number) {
  const target = event.target as HTMLInputElement & { composing?: boolean }
  if ((event as InputEvent).isComposing || target.composing) return

  clearResetTimer()
  const val = digits.value[index] ?? ''
  const inserted = event instanceof InputEvent ? event.data : null
  if (inserted?.length !== 1 && val.replace(/\D/g, '').length > 1) {
    applyCode(val)
    return
  }
  if (inserted?.length === 1) digits.value[index] = inserted
  else if (val.length > 1) digits.value[index] = val.slice(-1)

  // Strip non-numeric
  if (digits.value[index] && !/^\d$/.test(digits.value[index]!)) {
    digits.value[index] = ''
  }

  modelValue.value = getCode()

  // Auto-advance to next input
  if (digits.value[index] && index < props.length - 1) {
    nextTick(() => inputRefs[index + 1]?.focus())
  }

  // Check completion
  const code = getCode()
  if (code.length === props.length) {
    emit('complete', code)
  }
}

function handleKeydown(event: KeyboardEvent, index: number) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.keyCode === 229 ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  )
    return
  if (event.key === 'Backspace') {
    if (!digits.value[index] && index > 0) {
      // Move to previous input on backspace if current is empty
      event.preventDefault()
      clearResetTimer()
      digits.value[index - 1] = ''
      inputRefs[index - 1]?.focus()
      modelValue.value = getCode()
    }
  } else if (event.key === 'ArrowLeft' && index > 0) {
    event.preventDefault()
    inputRefs[index - 1]?.focus()
  } else if (event.key === 'ArrowRight' && index < props.length - 1) {
    event.preventDefault()
    inputRefs[index + 1]?.focus()
  }
}

function handlePaste(event: ClipboardEvent) {
  event.preventDefault()
  const pasted = event.clipboardData?.getData('text')?.replace(/\D/g, '').slice(0, props.length)
  if (!pasted) return
  clearResetTimer()
  applyCode(pasted)
}

function applyCode(value: string) {
  digits.value = createDigitsFromCode(value)
  modelValue.value = getCode()

  // Focus the next empty or last filled
  const nextEmpty = digits.value.findIndex((d) => !d)
  const focusIndex = nextEmpty === -1 ? props.length - 1 : nextEmpty
  nextTick(() => inputRefs[focusIndex]?.focus())

  const code = getCode()
  if (code.length === props.length) {
    emit('complete', code)
  }
}

function handleFocus(index: number) {
  // Select content on focus for easy replacement
  nextTick(() => inputRefs[index]?.select())
}

function clearCode() {
  clearResetTimer()
  digits.value = createDigitsFromCode('')
  modelValue.value = ''
}

/** Reset all digits */
function reset() {
  clearCode()
  nextTick(() => inputRefs[0]?.focus())
}

function resetAfterError() {
  const activeInput = inputRefs.find((input) => input === document.activeElement)
  clearCode()
  if (activeInput) {
    nextTick(() => {
      if (document.activeElement === activeInput) focus()
    })
  }
}

/** Focus first input */
function focus() {
  inputRefs[0]?.focus()
}

let resetTimer: ReturnType<typeof setTimeout> | null = null

function clearResetTimer() {
  if (resetTimer) clearTimeout(resetTimer)
  resetTimer = null
}

let focusBeforeDisable: HTMLInputElement | null = null

watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) {
      // Remember focus before the browser blurs the newly disabled input.
      focusBeforeDisable = inputRefs.find((input) => input === document.activeElement) ?? null
      return
    }

    const previousInput = focusBeforeDisable
    focusBeforeDisable = null
    if (!previousInput) return

    nextTick(() => {
      if (
        !props.disabled &&
        previousInput.isConnected &&
        document.activeElement === document.body
      ) {
        previousInput.focus()
      }
    })
  }
)

watch([() => modelValue.value, () => props.length], ([code, length], [, previousLength]) => {
  const lengthChanged = length !== previousLength
  const currentCode = getCode()
  const nextDigits =
    lengthChanged && code === currentCode
      ? Array.from({ length }, (_, i) => digits.value[i] || '')
      : createDigitsFromCode(code)

  if (lengthChanged || nextDigits.join('') !== currentCode) {
    clearResetTimer()
    digits.value = nextDigits
  }

  if (lengthChanged) {
    modelValue.value = getCode()
  }
})

// Watch for external error to shake
watch(
  () => props.error,
  (hasError) => {
    clearResetTimer()
    if (hasError) {
      // Reset after shake animation
      resetTimer = setTimeout(resetAfterError, 600)
    }
  }
)

onUnmounted(clearResetTimer)

defineExpose({ reset, focus })
</script>

<style scoped>
.email-code-input {
  display: flex;
  gap: var(--spacing-2);
  justify-content: center;
}

.code-digit {
  width: 2.75rem;
  height: 3.25rem;
  text-align: center;
  font-size: var(--text-xl);
  font-weight: var(--font-bold);
  font-variant-numeric: tabular-nums;
  border: 1.5px solid var(--glass-border);
  border-radius: var(--radius-lg);
  background: var(--glass-bg-light);
  color: var(--color-text-primary);
  outline: none;
  caret-color: var(--color-primary);
  transition:
    border-color 150ms ease,
    box-shadow 150ms ease,
    background 150ms ease;
}

.code-digit:focus {
  border-color: var(--color-primary);
  box-shadow: 0 0 0 3px rgba(var(--color-primary-rgb), 0.15);
  background: var(--glass-bg-strong);
}

.code-digit--filled {
  border-color: var(--color-primary);
  background: rgba(var(--color-primary-rgb), 0.06);
}

.code-digit:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* Error shake */
.email-code-input--error {
  animation: shake 0.4s ease-in-out;
}

.email-code-input--error .code-digit {
  border-color: var(--color-error);
}

@keyframes shake {
  0%,
  100% {
    transform: translateX(0);
  }
  20%,
  60% {
    transform: translateX(-0.375rem);
  }
  40%,
  80% {
    transform: translateX(0.375rem);
  }
}

@media (max-width: 380px) {
  .code-digit {
    width: 2.375rem;
    height: 2.875rem;
    font-size: var(--text-lg);
  }

  .email-code-input {
    gap: 0.375rem;
  }
}
</style>
