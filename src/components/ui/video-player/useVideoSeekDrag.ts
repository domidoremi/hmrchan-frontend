import { ref, type Ref } from 'vue'
import { findChangedTouch } from '@/utils/touch'

interface VideoSeekDragOptions {
  video: Readonly<Ref<HTMLVideoElement | null>>
  onStart: () => void
  seekFromPoint: (clientX: number) => void
}

export function useVideoSeekDrag(options: VideoSeekDragOptions) {
  const isSeeking = ref(false)
  let seekTouchId: number | null = null

  function startSeekDrag(event: MouseEvent | TouchEvent) {
    if (!options.video.value || isSeeking.value) return
    if ('changedTouches' in event) {
      const touch = event.changedTouches[0]
      if (!touch) return
      seekTouchId = touch.identifier
      document.addEventListener('touchmove', updateSeek, { passive: false })
      document.addEventListener('touchend', stopSeekDrag)
      document.addEventListener('touchcancel', stopSeekDrag)
    } else {
      document.addEventListener('mousemove', updateSeek)
      document.addEventListener('mouseup', stopSeekDrag)
    }
    window.addEventListener('blur', stopSeekDrag)
    isSeeking.value = true
    options.onStart()
    updateSeek(event)
  }

  function updateSeek(event: MouseEvent | TouchEvent) {
    if ('buttons' in event && event.type === 'mousemove' && (event.buttons & 1) === 0) {
      stopSeekDrag()
      return
    }
    const point = 'changedTouches' in event ? findChangedTouch(event, seekTouchId) : event
    if (!point) return
    event.preventDefault()
    options.seekFromPoint(point.clientX)
  }

  function stopSeekDrag(event?: MouseEvent | TouchEvent | FocusEvent) {
    if (event && 'button' in event && event.button !== 0) return
    if (event && 'changedTouches' in event && !findChangedTouch(event, seekTouchId)) return
    seekTouchId = null
    isSeeking.value = false
    document.removeEventListener('mousemove', updateSeek)
    document.removeEventListener('mouseup', stopSeekDrag)
    document.removeEventListener('touchmove', updateSeek)
    document.removeEventListener('touchend', stopSeekDrag)
    document.removeEventListener('touchcancel', stopSeekDrag)
    window.removeEventListener('blur', stopSeekDrag)
  }

  return { isSeeking, startSeekDrag, stopSeekDrag }
}
