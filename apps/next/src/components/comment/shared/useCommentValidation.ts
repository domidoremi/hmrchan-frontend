import { computed, useId, type Ref } from 'vue'
import { validateComment } from '@/utils/security'

const maxLength = 2000

export function useCommentValidation(content: Ref<string>, t: (key: string) => string) {
  const id = useId()
  const validation = computed(() => {
    // Toolbar edits and prefilled replies bypass the textarea's native maxlength.
    if (content.value.length > maxLength) {
      return { valid: false, error: 'comment.validation.tooLong' }
    }
    return validateComment(content.value, { maxLength })
  })
  const isContentValid = computed(() => validation.value.valid)
  const validationError = computed(() => {
    const key = validation.value.error
    return key && content.value.trim() ? { id, message: t(key) } : undefined
  })

  return { maxLength, isContentValid, validationError }
}
