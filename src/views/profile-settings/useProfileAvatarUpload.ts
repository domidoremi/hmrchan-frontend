import { ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { ApiError, userService } from '@/api'
import { useToastStore } from '@/stores'
import type { UploadQueueItem } from '@/types'
import { resolveAvatarSrc } from '@/utils/avatarPresentation'

const MAX_FILE_SIZE_MB = 5
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']

export function useProfileAvatarUpload(signal: AbortSignal, onUploaded: (url: string) => void) {
  const { t } = useI18n()
  const toastStore = useToastStore()
  const avatarUploaderRef = useTemplateRef<{ clear: () => void; focusPicker: () => void }>(
    'avatarUploaderRef'
  )
  const cropImageSrc = ref('')
  const isUploadingAvatar = ref(false)
  const failedAvatarFile = ref<File | null>(null)

  function validateAvatarUpload(file: File): string | null {
    if (!ALLOWED_TYPES.includes(file.type)) return t('profile.avatarTypeError')
    if (file.size > MAX_FILE_SIZE_MB * 1024 * 1024) {
      return t('profile.avatarSizeError', { max: MAX_FILE_SIZE_MB })
    }
    return null
  }

  function handleAvatarQueueSelected(items: UploadQueueItem[]) {
    const previewUrl = items[0]?.previewUrl
    if (!previewUrl) {
      avatarUploaderRef.value?.clear()
      toastStore.error(t('common.imageLoadFailed'))
      return
    }
    cropImageSrc.value = previewUrl
  }

  function closeCropper() {
    cropImageSrc.value = ''
    avatarUploaderRef.value?.clear()
  }

  function resetAvatarUpload() {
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
    isUploadingAvatar.value = true
    failedAvatarFile.value = null

    let uploadedUrl: string
    try {
      const uploaded = await userService.uploadAvatar(file, { signal, skipErrorToast: true })
      const url = uploaded?.url
      if (typeof url !== 'string' || !url.trim() || !resolveAvatarSrc(url)) {
        throw new Error('Invalid avatar upload response')
      }
      uploadedUrl = url
    } catch (err) {
      if (signal.aborted) return
      failedAvatarFile.value = file
      toastStore.error(err instanceof ApiError ? err.message : t('common.error'))
      return
    } finally {
      isUploadingAvatar.value = false
    }

    if (!signal.aborted) onUploaded(uploadedUrl)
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
