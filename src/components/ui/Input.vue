<template>
  <input
    ref="inputRef"
    v-model="inputModel"
    :id="inputId"
    :class="inputClass"
    :type="type"
    :disabled="disabled"
    :readonly="readonly"
    v-bind="attrs"
    :aria-invalid="error ? 'true' : ariaInvalid"
  />
</template>

<script setup lang="ts">
import { computed, useAttrs, useId, useTemplateRef, type AriaAttributes } from 'vue'

defineOptions({ inheritAttrs: false, name: 'UiInput' })

interface Props {
  value?: string | number
  type?: string
  size?: 'sm' | 'default' | 'lg'
  disabled?: boolean
  readonly?: boolean
  error?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  type: 'text',
  size: 'default',
  disabled: false,
  readonly: false,
  error: false,
})

const model = defineModel<string | number>()
const inputRef = useTemplateRef<HTMLInputElement>('inputRef')
const inputModel = computed({
  get: () => props.value ?? model.value,
  set: (value) => {
    model.value = typeof value === 'number' ? (inputRef.value?.value ?? String(value)) : value
  },
})

const attrs = useAttrs()
const generatedId = useId()
const inputId = computed(() => (attrs['id'] as string | undefined) ?? generatedId)

const ariaInvalid = computed(() => attrs['aria-invalid'] as AriaAttributes['aria-invalid'])

const inputClass = computed(() => [
  'ui-input',
  `ui-input--${props.size}`,
  {
    'ui-input--error': props.error || ariaInvalid.value === true || ariaInvalid.value === 'true',
    'ui-input--disabled': props.disabled,
    'ui-input--readonly': props.readonly,
  },
])
</script>

<style scoped>
.ui-input {
  width: 100%;
  box-sizing: border-box;
  min-block-size: var(--ui-control-height-md);
  border-radius: var(--ui-radius-input, var(--radius));
  border: 1px solid var(--glass-border);
  background:
    linear-gradient(145deg, rgba(255, 255, 255, 0.92), rgba(255, 255, 255, 0.72)),
    var(--glass-bg-light);
  color: var(--color-foreground);
  font-size: var(--text-sm);
  line-height: var(--appearance-ui-line-height);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.45);
  transition-property: border-color, box-shadow, background-color;
  transition-duration: 150ms;
  transition-timing-function: var(--ease-out);
}

.ui-input::placeholder {
  color: var(--color-muted-foreground);
}

.ui-input:focus {
  outline: none;
  border-color: var(--color-ring);
  box-shadow: 0 0 0 3px rgba(var(--color-primary-rgb), 0.12);
  background:
    linear-gradient(145deg, rgba(255, 255, 255, 0.98), rgba(255, 255, 255, 0.78)), var(--glass-bg);
}

.ui-input--sm {
  min-block-size: var(--ui-control-height-sm);
  padding-block: max(0.375rem, calc(var(--ui-control-padding-y-sm) - 0.125rem));
  padding-inline: var(--ui-control-padding-x-sm);
  font-size: var(--text-xs);
}

.ui-input--default {
  min-block-size: var(--ui-control-height-md);
  padding-block: max(0.5rem, calc(var(--ui-control-padding-y-md) - 0.125rem));
  padding-inline: var(--ui-control-padding-x-md);
}

.ui-input--lg {
  min-block-size: var(--ui-control-height-lg);
  padding-block: max(0.625rem, calc(var(--ui-control-padding-y-lg) - 0.125rem));
  padding-inline: var(--ui-control-padding-x-lg);
  font-size: var(--text-base);
}

.ui-input--error,
.ui-input[aria-invalid='true'] {
  border-color: var(--color-error);
}

.ui-input--error:focus,
.ui-input[aria-invalid='true']:focus {
  box-shadow: 0 0 0 3px rgba(var(--color-error-rgb), 0.14);
}

.ui-input--disabled,
.ui-input:disabled {
  opacity: 0.5;
  cursor: not-allowed;
  background: var(--glass-bg-subtle);
}

.ui-input--readonly {
  opacity: 0.75;
  cursor: default;
  background: var(--glass-bg-subtle);
}

@media (max-width: 768px) {
  .ui-input {
    font-size: 1rem;
  }
}

@media (hover: hover) and (pointer: fine) {
  .ui-input:hover:not(:disabled):not(.ui-input--readonly) {
    border-color: var(--glass-border-strong);
    background:
      linear-gradient(145deg, rgba(255, 255, 255, 0.96), rgba(255, 255, 255, 0.74)), var(--glass-bg);
  }
}
</style>
