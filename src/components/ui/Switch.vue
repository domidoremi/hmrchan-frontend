<template>
  <button
    :id="switchId"
    type="button"
    role="switch"
    :aria-checked="model"
    :aria-label="label || ariaLabel"
    :disabled="disabled && !focusableWhenDisabled"
    :aria-disabled="disabled && focusableWhenDisabled ? true : undefined"
    :class="switchClass"
    v-bind="attrs"
    @click="toggle"
  >
    <span class="ui-switch__thumb" />
  </button>
</template>

<script setup lang="ts">
import { computed, useAttrs, useId } from 'vue'

defineOptions({ inheritAttrs: false, name: 'UiSwitch' })

interface Props {
  disabled?: boolean
  focusableWhenDisabled?: boolean
  label?: string
  size?: 'sm' | 'default' | 'lg'
}

const props = withDefaults(defineProps<Props>(), {
  disabled: false,
  focusableWhenDisabled: false,
  size: 'default',
})

const model = defineModel<boolean>({ default: false })
const attrs = useAttrs()
const generatedId = useId()
const switchId = computed(() => (attrs['id'] as string | undefined) ?? generatedId)
const ariaLabel = computed(() => attrs['aria-label'] as string | undefined)

const switchClass = computed(() => [
  'ui-switch',
  `ui-switch--${props.size}`,
  {
    'ui-switch--checked': model.value,
    'ui-switch--disabled': props.disabled,
  },
])

function toggle() {
  if (!props.disabled) {
    model.value = !model.value
  }
}
</script>

<style scoped>
.ui-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  cursor: pointer;
  border-radius: var(--radius-full);
  background: var(--glass-bg);
  border: 1px solid var(--glass-border);
  transition-property: background-color, border-color, box-shadow;
  transition-duration: 200ms;
  transition-timing-function: var(--ease-out);
}

.ui-switch:hover:not(.ui-switch--disabled) {
  border-color: var(--glass-border-strong);
}

.ui-switch:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px var(--color-ring);
}

/* Sizes */
.ui-switch--sm {
  width: var(--ui-switch-width-sm);
  height: var(--ui-switch-height-sm);
}

.ui-switch--default {
  width: var(--ui-switch-width-md);
  height: var(--ui-switch-height-md);
}

.ui-switch--lg {
  width: var(--ui-switch-width-lg);
  height: var(--ui-switch-height-lg);
}

/* Thumb */
.ui-switch__thumb {
  position: absolute;
  display: block;
  border-radius: var(--radius-full);
  background: var(--color-white);
  box-shadow: var(--shadow-sm);
  transition: transform 200ms var(--ease-spring);
  pointer-events: none;
}

.ui-switch--sm .ui-switch__thumb {
  width: var(--ui-switch-thumb-sm);
  height: var(--ui-switch-thumb-sm);
  left: 0.125rem;
}

.ui-switch--default .ui-switch__thumb {
  width: var(--ui-switch-thumb-md);
  height: var(--ui-switch-thumb-md);
  left: 0.125rem;
}

.ui-switch--lg .ui-switch__thumb {
  width: var(--ui-switch-thumb-lg);
  height: var(--ui-switch-thumb-lg);
  left: 0.125rem;
}

/* Checked state */
.ui-switch--checked {
  background: var(--color-primary);
  border-color: var(--color-primary);
}

.ui-switch--checked .ui-switch__thumb {
  background: var(--color-on-primary);
}

.ui-switch--checked:hover:not(.ui-switch--disabled) {
  background: var(--color-primary-dark);
  border-color: var(--color-primary-dark);
}

.ui-switch--checked.ui-switch--sm .ui-switch__thumb {
  transform: translateX(var(--ui-switch-translate-sm));
}

.ui-switch--checked.ui-switch--default .ui-switch__thumb {
  transform: translateX(var(--ui-switch-translate-md));
}

.ui-switch--checked.ui-switch--lg .ui-switch__thumb {
  transform: translateX(var(--ui-switch-translate-lg));
}

/* Disabled state */
.ui-switch--disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
