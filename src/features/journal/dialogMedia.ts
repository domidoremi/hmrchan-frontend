import type { Router } from 'vue-router'
import type { PostDetailResponse } from '@/api/postService'
import { normalizePostDetailGallery } from '@/utils/mediaGallery'
import { journalFileSources, postModel, type JournalPost } from './models'
import { createHorizontalSwipe } from './horizontalSwipe'

export interface GalleryItem {
  mediaId: string | null
  previewOnly?: boolean
  video: boolean
  src: string
  thumb: string
}

export interface DialogDetail {
  post: JournalPost
  items: GalleryItem[]
  origin?: { exploreFrom: number } | { favoriteFrom: number } | undefined
}

export function dialogPostLocation(router: Router, href: string, state: DialogDetail['origin']) {
  if (!state) return { location: href, fullPath: href }
  const { path, query } = router.resolve(href)
  const location = { path, query, state }
  return { location, fullPath: router.resolve(location).fullPath }
}

export function resolveDetail(
  response: PostDetailResponse,
  origin?: DialogDetail['origin']
): DialogDetail {
  const detail = normalizePostDetailGallery(response)
  const items = (detail.media_files ?? []).map((file) => {
    const { streamUrl, posterUrl } = journalFileSources(file)
    return { mediaId: file.id, video: file.file_type === 'video', src: streamUrl, thumb: posterUrl }
  })
  return { post: postModel(detail), items, origin }
}

export function bindGallerySwipe(
  photo: HTMLImageElement,
  enabled: () => boolean,
  step: (direction: number) => void
) {
  const lifetime = new AbortController()
  const options = { signal: lifetime.signal, passive: true }
  const available = () =>
    enabled() &&
    (window.visualViewport?.scale ?? 1) <= 1 &&
    !photo.classList.contains('dialog-image-failed') &&
    photo.closest('#app-dialog[open]:not(.gallery-zoomed)')
  const { touchStart, touchEnd, touchCancel } = createHorizontalSwipe((delta) => {
    if (available()) step(delta)
  })
  // A second finger may land outside the photo, then lift before the first one.
  document.addEventListener('touchstart', touchCancel, { ...options, capture: true })
  photo.addEventListener(
    'touchstart',
    (event) => {
      if (available()) touchStart(event)
    },
    options
  )
  photo.addEventListener('touchend', touchEnd, options)
  photo.addEventListener('touchcancel', touchCancel, options)
  photo.addEventListener('contextmenu', touchCancel, options)
  return () => lifetime.abort()
}

export function createDialogMedia(t: (key: string) => string) {
  function videoPlayer(src: string, poster: string | null, detailId?: string) {
    const current = detailId
      ? document.querySelector<HTMLVideoElement>('#app-dialog[open] .detail-video')
      : null
    // openDialog replaces the contents even when the same post's detail arrives.
    const video =
      current &&
      current.dataset['detailId'] === detailId &&
      current.getAttribute('src') === src &&
      !current.error
        ? current
        : document.createElement('video')
    if (video === current) video.remove()
    else {
      video.className = detailId ? 'detail-video' : 'gallery-video'
      if (detailId) video.dataset['detailId'] = detailId
      video.setAttribute('aria-labelledby', 'dialog-title')
      video.controls = true
      video.playsInline = true
      video.preload = 'none'
      video.addEventListener('error', () => {
        const area = video.closest<HTMLElement>(
          '#app-dialog[open] .detail-video-area, #app-dialog[open] .gallery-image-area'
        )
        if (!area || area.querySelector('.dialog-video-error')) return
        const playingControlFocused = document.activeElement === video
        const retry = retryPanel(area, 'video', (focused) => {
          if (focused) video.focus({ preventScroll: true })
          video.load()
        })
        if (playingControlFocused) retry.focus({ preventScroll: true })
      })
      video.src = src
    }
    if (poster) video.poster = poster
    else video.removeAttribute('poster')
    return video
  }

  function retryPanel(
    container: HTMLElement,
    kind: 'image' | 'video',
    retryMedia: (focused: boolean) => void
  ) {
    const panel = document.createElement('div')
    panel.className = 'dialog-' + kind + '-error'
    const message = document.createElement('span')
    message.setAttribute('role', 'status')
    message.textContent = t(
      kind === 'video' ? 'journal.gallery.videoUnavailable' : 'journal.gallery.imageUnavailable'
    )
    const retry = document.createElement('button')
    retry.type = 'button'
    retry.className = 'button button-outline button-small'
    retry.textContent = t('common.retry')
    panel.append(message, retry)
    container.append(panel)
    retry.addEventListener(
      'click',
      () => {
        if (!panel.closest('#app-dialog[open]')) return
        const focused = document.activeElement === retry
        panel.remove()
        retryMedia(focused)
      },
      { once: true }
    )
    return retry
  }
  function bindDialogImage(image: HTMLImageElement, source: string, preview: string) {
    const container = image.closest<HTMLElement>('.detail-media, .gallery-image-area')!
    const zoom = container
      .closest('#app-dialog')
      ?.querySelector<HTMLButtonElement>('[data-gallery-zoom]')
    const fallback = new URL(preview, document.baseURI).href
    function handleError() {
      const dialog = image.closest('#app-dialog[open]')
      if (!dialog) return
      if (image.src !== fallback) {
        image.addEventListener('error', handleError, { once: true })
        image.src = preview
        return
      }
      // Place retry beside the photo opener, never inside another button.
      const retry = retryPanel(container, 'image', (focused) => {
        if (zoom) zoom.disabled = false
        if (focused) {
          const target = zoom ?? container.querySelector<HTMLButtonElement>('[data-dialog-gallery]')
          target?.focus({ preventScroll: true })
        }
        image.classList.remove('dialog-image-failed')
        image.addEventListener('error', handleError, { once: true })
        image.src = source
      })
      image.classList.add('dialog-image-failed')
      if (zoom) {
        if (document.activeElement === zoom) retry.focus({ preventScroll: true })
        zoom.disabled = true
        zoom.setAttribute('aria-pressed', 'false')
        zoom.setAttribute('aria-label', t('common.zoomIn'))
        dialog.classList.remove('gallery-zoomed')
      }
    }
    image.addEventListener('error', handleError, { once: true })
  }

  function bindThumbnails() {
    for (const thumb of document.querySelectorAll<HTMLImageElement>(
      '#app-dialog .gallery-filmstrip img'
    )) {
      thumb.addEventListener(
        'error',
        () => {
          const button = thumb.parentElement
          if (!button) return
          if (button.querySelector('.gallery-video-badge')) thumb.remove()
          else button.textContent = String(Number(button.dataset['realGalleryIndex']) + 1)
        },
        { once: true }
      )
    }
  }

  return { videoPlayer, bindDialogImage, bindThumbnails }
}
