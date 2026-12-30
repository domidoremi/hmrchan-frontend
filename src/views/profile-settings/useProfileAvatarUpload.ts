import { ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { ApiError, userService } from '@/api'
import { useToastStore } from '@/stores'
import type { UploadQueueItem } from '@/types'
import { resolveAvatarSrc } from '@/utils/avatarPresentation'

const MAX_FILE_SIZE_MB = 5
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']

export function useProfileAvatarUpload(
  signal: AbortSignal,
  onUploaded: (url: string) => void | Promise<void>
) {
  const { t } = useI18n()
  const toastStore = useToastStore()
  const avatarUploaderRef = useTemplateRef<{ clear: () => void; focusPicker: () => void }>(
    'avatarUploaderRef'
  )
  const cropImageSrc = ref('')
  const isUploadingAvatar = ref(false)
  const failedAvatarFile = ref<File | null>(null)
  let generation = 0
  let pendingUpload: object | null = null
  let avatarReader: FileReader | null = null
  let uploadController: AbortController | null = null
  let usesUploaderPreview = false

  function validateAvatarUpload(file: File): string | null {
    if (!ALLOWED_TYPES.includes(file.type)) return t('profile.avatarTypeError')
    if (file.size > MAX_FILE_SIZE_MB * 1024 * 1024) {
      return t('profile.avatarSizeError', { max: MAX_FILE_SIZE_MB })
    }
    return null
  }

  function handleAvatarQueueSelected(items: UploadQueueItem[]) {
    if (signal.aborted) return
    if (isUploadingAvatar.value) {
      avatarUploaderRef.value?.clear()
      return
    }
    const selected = items[0]
    if (!selected) return
    const validationError = validateAvatarUpload(selected.file)
    if (validationError) {
      toastStore.error(validationError)
      return
    }
    closeCropper()
    // Reuse the uploader preview while retaining support for file-only selections.
    if (selected.previewUrl) {
      usesUploaderPreview = true
      cropImageSrc.value = selected.previewUrl
      return
    }
    const reader = new FileReader()
    const readGeneration = generation
    const isCurrentRead = () =>
      !signal.aborted && readGeneration === generation && avatarReader === reader
    avatarReader = reader
    reader.onload = () => {
      if (!isCurrentRead()) return
      avatarReader = null
      if (typeof reader.result !== 'string' || !reader.result) {
        toastStore.error(t('error.mediaLoadFailed'))
        return
      }
      cropImageSrc.value = reader.result
    }
    reader.onerror = () => {
      if (!isCurrentRead()) return
      avatarReader = null
      toastStore.error(t('error.mediaLoadFailed'))
    }
    try {
      reader.readAsDataURL(selected.file)
    } catch {
      if (isCurrentRead()) {
        avatarReader = null
        toastStore.error(t('error.mediaLoadFailed'))
      }
    } finally {
      avatarUploaderRef.value?.clear()
    }
  }

  function closeCropper() {
    const reader = avatarReader
    avatarReader = null
    if (reader?.readyState === FileReader.LOADING) reader.abort()
    cropImageSrc.value = ''
    if (usesUploaderPreview) avatarUploaderRef.value?.clear()
    usesUploaderPreview = false
  }

  function resetAvatarUpload() {
    generation += 1
    uploadController?.abort()
    uploadController = null
    pendingUpload = null
    isUploadingAvatar.value = false
    failedAvatarFile.value = null
    closeCropper()
  }

  function handleCroppedImage(blob: Blob) {
    if (!cropImageSrc.value) return
    closeCropper()
    void uploadAvatar(new File([blob], 'avatar.png', { type: 'image/png' }))
  }

  function retryAvatarUpload() {
    if (failedAvatarFile.value) void uploadAvatar(failedAvatarFile.value)
  }

  function discardFailedAvatar() {
    failedAvatarFile.value = null
    avatarUploaderRef.value?.focusPicker()
  }

  async function uploadAvatar(file: File) {
    if (signal.aborted || isUploadingAvatar.value) return
    const request = {}
    const uploadGeneration = generation
    const isCurrent = () =>
      !signal.aborted && uploadGeneration === generation && pendingUpload === request
    pendingUpload = request
    const controller = new AbortController()
    uploadController = controller
    isUploadingAvatar.value = true
    failedAvatarFile.value = null

    let uploadCompleted = false
    try {
      const uploaded = await userService.uploadAvatar(file, {
        signal: controller.signal,
        skipErrorToast: true,
      })
      if (uploadController === controller) uploadController = null
      if (!isCurrent()) return
      const url = uploaded?.url
      if (typeof url !== 'string' || !url.trim() || !resolveAvatarSrc(url)) {
        throw new Error('Invalid avatar upload response')
      }
      uploadCompleted = true
      await onUploaded(url)
    } catch (err) {
      if (!isCurrent()) return
      // A failed refresh must not turn a completed upload into a duplicate retry.
      if (!uploadCompleted) failedAvatarFile.value = file
      toastStore.error(err instanceof ApiError ? err.message : t('common.error'))
      return
    } finally {
      if (uploadController === controller) uploadController = null
      if (isCurrent()) isUploadingAvatar.value = false
    }
  }

  return {
    closeCropper,
    cropImageSrc,
    discardFailedAvatar,
    failedAvatarFile,
    handleAvatarQueueSelected,
    handleCroppedImage,
    isUploadingAvatar,
    resetAvatarUpload,
    retryAvatarUpload,
    validateAvatarUpload,
  }
}
