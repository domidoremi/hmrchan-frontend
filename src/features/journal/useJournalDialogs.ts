import {
  computed,
  onBeforeUnmount,
  onMounted,
  provide,
  watch,
  type InjectionKey,
  type ShallowRef,
} from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { authorService } from '@/api/authorService'
import { postService, type PostDetailResponse } from '@/api/postService'
import { searchService } from '@/api/searchService'
import { useAuthStore, useFavoritesStore } from '@/stores'
import { isUuidV7String, matchesPublicId, publicIdKey } from '@/types/publicId'
import { getMediaStreamUrl, getMediaThumbnailUrl } from '@/utils/mediaOptimizer'
import { postMediaPath } from '@/utils/postMediaLink'
import {
  AUTHOR_AVATAR_FALLBACK,
  loadPublicAuthorAvatar,
  publicAuthorAvatar,
} from '@/utils/publicAuthorAvatar'
import { useJournalPostTime } from './useJournalPostTime'
import { journalSourceLabel } from './controlLabels'
import { createSearchComposition } from './searchComposition'
import type { useJournalSaveScope } from './context'
import { postModel, platforms, type JournalPost } from './models'
import {
  announceFavorite,
  favoriteForUndo,
  journalFavoriteFeedback,
  notifyFavoriteChange,
  notifyFavoriteStatus,
} from './feedback'
import { useJournalAccount } from './useJournalAccount'
import type { JournalRuntime } from './runtime'

export const journalDialogsKey: InjectionKey<ReturnType<typeof useJournalDialogs>> =
  Symbol('journal-dialogs')

export function useJournalDialogs(
  runtime: ShallowRef<JournalRuntime | null>,
  saves: ReturnType<typeof useJournalSaveScope>
) {
  const { locale, t } = useI18n({ useScope: 'global' })
  const { now, timeLabel: journalPostTimeLabel } = useJournalPostTime()
  const route = useRoute(),
    router = useRouter(),
    auth = useAuthStore(),
    favorites = useFavoritesStore()
  const fixture = computed(
    () => import.meta.env.DEV && route.query['journal-fixture'] === 'reference'
  )
  const posts = new Map<string, JournalPost>()
  // The feed can evict or replace posts while their dialog controls are still visible.
  const dialogPosts = new Map<string, JournalPost>()
  const searches = new Map<string, { items: JournalPost[]; more: boolean }>()
  const { pending: pendingSaves, latestChanges } = saves
  const pendingLikes = new Set<string>()
  const liked = new Map<string, { active: boolean; count: number | undefined }>()
  const confirmed = new Map<string, { saved: boolean }>()
  const operations = useJournalAccount(runtime, 'dialog', () => {
    pendingLikes.clear()
    liked.clear()
    confirmed.clear()
    for (const post of posts.values()) delete post.liked
    for (const post of dialogPosts.values()) delete post.liked
    refreshSaves()
    for (const button of document.querySelectorAll<HTMLElement>('[data-dialog-like]')) {
      button.setAttribute('aria-pressed', 'false')
      button.removeAttribute('aria-busy')
    }
  })
  const lifetime = new AbortController()
  let searchRequest: AbortController | undefined, timer: ReturnType<typeof setTimeout> | undefined
  let resumeSearch: (() => void) | undefined
  let dialogRead: AbortController | undefined,
    galleryPost: JournalPost | undefined,
    galleryIndex = 0
  let galleryImages: { src: string; thumb: string; mediaId: string | null }[] = []
  let pendingDetail: { id: string; showGallery: boolean } | undefined
  const ui = () => runtime.value!.UI
  const esc = (value: unknown) => ui().escape(value)
  const icon = (name: string) => ui().icon(name)
  const active = (name: string) => Boolean(document.querySelector(`#app-dialog.${name}[open]`))
  let searchState: {
    kind: 'loading' | 'error' | 'results'
    query: string
    count: number
    more: boolean
  } = { kind: 'loading', query: '', count: 0, more: false }
  function searchSummary() {
    if (searchState.kind === 'loading') return t('common.loading')
    if (searchState.kind === 'error') return t('common.loadingFailed')
    return searchState.query
      ? t('journal.search.results', { count: searchState.count, more: searchState.more ? '+' : '' })
      : t('journal.search.recent')
  }
  const config = (signal = lifetime.signal) => ({ signal, skipErrorToast: true })
  const lines = (value: string) => esc(value).replace(/\n/g, '<br>')
  function portrait(
    post: { avatar?: string | null | undefined; authorId?: string | null | undefined },
    size: number
  ) {
    const source = publicAuthorAvatar(post.avatar)
    return `<img data-author-avatar="${esc(post.authorId ?? '')}"${source ? ` src="${esc(source)}"` : ''} alt="" width="${size}" height="${size}" decoding="async" referrerpolicy="no-referrer">`
  }
  function hydratePortraits(excludedAuthorIds: ReadonlySet<string> = new Set()) {
    for (const image of document.querySelectorAll<HTMLImageElement>(
      '#app-dialog img[data-author-avatar]'
    )) {
      const fallback = () => {
        if (image.isConnected) image.src = AUTHOR_AVATAR_FALLBACK
      }
      image.addEventListener('error', fallback, { once: true })
      if (excludedAuthorIds.has(image.dataset['authorAvatar'] ?? '')) continue
      if (image.getAttribute('src')) continue
      void loadPublicAuthorAvatar(image.dataset['authorAvatar']).then((source) => {
        if (image.isConnected) image.src = source ?? AUTHOR_AVATAR_FALLBACK
      })
    }
  }
  function remember(items: JournalPost[]) {
    for (const item of items) posts.set(item.id, item)
    while (posts.size > 120) posts.delete(posts.keys().next().value!)
  }
  function findPost(id: string) {
    return dialogPosts.get(id) ?? posts.get(id)
  }
  function readConfig() {
    dialogRead ??= new AbortController()
    return config(dialogRead.signal)
  }
  function resultRows(items: JournalPost[], time = false) {
    return items
      .map(
        (post) =>
          `<button class="search-result" data-dialog-post="${esc(post.id)}">${post.image ? `<img src="${esc(post.image)}" alt="" width="44" height="50">` : icon('file')}<span>${esc(post.title)}<small>${time ? `<span class="dialog-post-time" data-post-time="${esc(post.id)}">${esc(journalPostTimeLabel(post, t, locale.value))}</span>` : `${esc(platforms[post.platform] || post.platform)} · ${esc(post.author)}`}</small></span>${icon('chevron')}</button>`
      )
      .join('')
  }
  function replaceSearchResults(container: Element, content: string) {
    if (container.contains(document.activeElement))
      document.querySelector<HTMLInputElement>('#global-search')?.focus({ preventScroll: true })
    container.innerHTML = content
  }
  function paintSearch(query: string, data: { items: JournalPost[]; more: boolean }) {
    const container = document.querySelector('#search-results')
    if (!container) return
    searchState = { kind: 'results', query, count: data.items.length, more: data.more }
    const visible = data.items.slice(0, 6)
    dialogPosts.clear()
    for (const post of visible) dialogPosts.set(post.id, post)
    replaceSearchResults(
      container,
      `<p class="results-count">${esc(searchSummary())}</p>${resultRows(visible) || `<p class="dialog-copy search-empty">${esc(t('common.noResults'))}</p>`}`
    )
    ui().hydrate(container)
  }
  function cancelSearch() {
    clearTimeout(timer)
    timer = undefined
    searchRequest?.abort()
    searchRequest = undefined
  }
  async function search(query: string) {
    cancelSearch()
    const controller = new AbortController()
    searchRequest = controller
    const valid = () =>
      !controller.signal.aborted &&
      active('search-dialog') &&
      (document.querySelector<HTMLInputElement>('#global-search')?.value ?? '') === query
    const cached = searches.get(query)
    if (cached) {
      const items = cached.items.slice(0, 6).map((item) => posts.get(item.id) ?? item)
      for (const item of items) posts.delete(item.id)
      remember(items)
      paintSearch(query, cached)
      if (searchRequest === controller) searchRequest = undefined
      return
    }
    const container = document.querySelector('#search-results')
    searchState = { kind: 'loading', query, count: 0, more: false }
    if (container)
      replaceSearchResults(container, `<p class="results-count">${esc(searchSummary())}</p>`)
    try {
      let items: JournalPost[],
        more = false
      if (import.meta.env.DEV && fixture.value) {
        const reference = await import('./reference-data.json')
        items = reference.posts
          .map((post) => ({
            ...post,
            image: post.image ? '/journal/' + post.image : null,
            avatar: null,
            authorId: null,
          }))
          .filter((post) =>
            `${post.title} ${post.author} ${post.tags.join(' ')} ${post.type}`
              .toLowerCase()
              .includes(query.toLowerCase())
          )
      } else {
        const response = query.trim()
          ? await searchService.searchPosts(
              { q: query.trim(), limit: 6 },
              config(controller.signal)
            )
          : await postService.listPosts({ limit: 6 }, config(controller.signal))
        items = response.items.map(postModel)
        more = response.has_more
      }
      if (!valid()) return
      remember(items)
      const data = { items, more }
      searches.set(query, data)
      if (searches.size > 30) searches.delete(searches.keys().next().value!)
      paintSearch(query, data)
    } catch {
      if (valid() && container) {
        searchState = { kind: 'error', query, count: 0, more: false }
        replaceSearchResults(
          container,
          `<p class="dialog-copy search-error">${esc(searchSummary())}</p><button class="text-button" data-search-retry>${esc(t('common.retry'))}</button>`
        )
      }
    } finally {
      if (searchRequest === controller) searchRequest = undefined
    }
  }
  function openSearch(initial = '') {
    let query = initial
    ui().openDialog(
      `<h2 id="dialog-title">${esc(t('common.search'))}</h2><label class="explore-search">${icon('search')}<input id="global-search" type="search" placeholder="${esc(t('search.placeholder'))}" aria-label="${esc(t('journal.search.inputLabel'))}" value="${esc(initial)}" autofocus></label><div id="search-results" class="search-results" aria-live="polite"></div><div class="dialog-actions search-all-actions"><button class="button button-dark" data-search-all disabled>${esc(t('journal.search.allResults'))}</button></div>`,
      'search-dialog',
      { key: 'search', labelKey: 'common.search', render: () => openSearch(query) }
    )
    const input = document.querySelector<HTMLInputElement>('#global-search')!
    const submit = document.querySelector<HTMLButtonElement>('[data-search-all]')!
    let pending = false
    const refreshSubmit = () => {
      submit.disabled = pending || composition.isComposing() || !input.value.trim()
      if (pending) submit.setAttribute('aria-busy', 'true')
      else submit.removeAttribute('aria-busy')
    }
    const scheduleSearch = () => {
      cancelSearch()
      if (searchState.kind === 'results' && searchState.query !== input.value) {
        dialogPosts.clear()
        const results = document.querySelector('#search-results')
        if (results) replaceSearchResults(results, '')
      }
      query = input.value
      refreshSubmit()
      timer = setTimeout(() => {
        timer = undefined
        void search(query)
      }, 250)
    }
    const composition = createSearchComposition(() => {
      cancelSearch()
      refreshSubmit()
    }, scheduleSearch)
    for (const event of ['input', 'compositionstart', 'compositionend'])
      input.addEventListener(event, composition.handle)
    const stillOpen = () => !lifetime.signal.aborted && input.isConnected && active('search-dialog')
    async function showAll() {
      const term = input.value.trim()
      if (pending || composition.isComposing() || !term || !stillOpen()) return
      pending = true
      refreshSubmit()
      const failed = () => {
        if (stillOpen() && input.value.trim() === term) ui().toast(t('toast.actionFailed'))
      }
      try {
        const failure = await router.push({ name: 'search', query: { q: term } })
        if (!stillOpen()) return
        if (failure && !(route.name === 'search' && route.query['q'] === term)) failed()
        else ui().closeDialog(true)
      } catch {
        failed()
      } finally {
        pending = false
        refreshSubmit()
      }
    }
    submit.addEventListener('click', () => void showAll())
    input.addEventListener('keydown', (event) => {
      if (
        event.key !== 'Enter' ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        composition.isComposing()
      )
        return
      event.preventDefault()
      void showAll()
    })
    resumeSearch = () => {
      if (!composition.isComposing()) scheduleSearch()
    }
    refreshSubmit()
    void search(initial)
    input.focus({ preventScroll: true })
  }
  function saved(id: string) {
    return (
      confirmed.get(publicIdKey(id))?.saved ??
      favorites.items.some((item) => matchesPublicId(item.post_id, id))
    )
  }
  function saveButton(post: JournalPost, dark = true) {
    const value = saved(post.id)
    const busy = pendingSaves.has(publicIdKey(post.id)) ? ' aria-busy="true"' : ''
    return `<button class="button ${dark ? 'button-dark' : 'button-outline'} button-small detail-save ${value ? 'saved' : ''}" data-dialog-save="${esc(post.id)}"${busy} aria-pressed="${value}" aria-label="${esc(t(value ? 'journal.actions.removeFavorite' : 'journal.actions.addFavorite', { title: post.title }))}">${icon('bookmark')}<span class="dialog-save-label">${esc(t(value ? 'journal.actions.saved' : 'post.favorite'))}</span></button>`
  }
  function refreshSaves() {
    for (const button of document.querySelectorAll<HTMLElement>('[data-dialog-save]')) {
      const id = button.dataset['dialogSave']!
      const value = saved(id)
      if (pendingSaves.has(publicIdKey(id))) button.setAttribute('aria-busy', 'true')
      else button.removeAttribute('aria-busy')
      button.classList.toggle('saved', value)
      button.setAttribute('aria-pressed', String(value))
      const title = findPost(id)?.title
      button.setAttribute(
        'aria-label',
        title === undefined
          ? t(value ? 'post.unfavorite' : 'post.favorite')
          : t(value ? 'journal.actions.removeFavorite' : 'journal.actions.addFavorite', { title })
      )
      const label = button.querySelector('.dialog-save-label')
      if (label) label.textContent = t(value ? 'journal.actions.saved' : 'post.favorite')
    }
  }
  function detailVideo(src: string, poster: string | null) {
    const current = document.querySelector<HTMLVideoElement>('#app-dialog[open] .detail-video')
    // openDialog replaces the contents even when the same post's detail arrives.
    const video = current?.getAttribute('src') === src ? current : document.createElement('video')
    if (video === current) video.remove()
    else {
      video.className = 'detail-video'
      video.setAttribute('aria-labelledby', 'dialog-title')
      video.controls = true
      video.playsInline = true
      video.preload = 'none'
      video.src = src
    }
    if (poster) video.poster = poster
    else video.removeAttribute('poster')
    return video
  }
  function likeButton(post: JournalPost) {
    if (post.likes === null) return ''
    const state = liked.get(post.id)
    const busy = pendingLikes.has(post.id) ? ' aria-busy="true"' : ''
    return `<button class="button button-outline button-small" data-dialog-like="${esc(post.id)}"${busy} aria-label="${esc(t('journal.actions.likePost'))}" aria-describedby="dialog-like-count" aria-pressed="${state?.active ?? post.liked ?? false}">${icon('heart')}<span id="dialog-like-count">${state?.count ?? post.communityLikes ?? post.likes}</span></button>`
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
      const panel = document.createElement('div')
      panel.className = 'dialog-image-error'
      const message = document.createElement('span')
      message.setAttribute('role', 'status')
      message.textContent = t('journal.gallery.imageUnavailable')
      const retry = document.createElement('button')
      retry.type = 'button'
      retry.className = 'button button-outline button-small'
      retry.textContent = t('common.retry')
      panel.append(message, retry)
      container.append(panel)
      image.classList.add('dialog-image-failed')
      if (zoom) {
        if (document.activeElement === zoom) retry.focus({ preventScroll: true })
        zoom.disabled = true
        zoom.setAttribute('aria-pressed', 'false')
        zoom.setAttribute('aria-label', t('common.zoomIn'))
        dialog.classList.remove('gallery-zoomed')
      }
      retry.addEventListener(
        'click',
        () => {
          if (!panel.closest('#app-dialog[open]')) return
          if (zoom) zoom.disabled = false
          if (document.activeElement === retry) {
            const target =
              zoom ?? container.querySelector<HTMLButtonElement>('[data-dialog-gallery]')
            target?.focus({ preventScroll: true })
          }
          panel.remove()
          image.classList.remove('dialog-image-failed')
          image.addEventListener('error', handleError, { once: true })
          image.src = source
        },
        { once: true }
      )
    }
    image.addEventListener('error', handleError, { once: true })
  }
  function renderPost(post: JournalPost, restore?: () => void) {
    remember([post])
    const video = post.videoSrc ? detailVideo(post.videoSrc, post.image) : null
    const media =
      !video && post.image
        ? `<button class="detail-photo-open" data-dialog-gallery="${esc(post.id)}" aria-label="${esc(t('journal.gallery.open'))}"><img class="detail-photo" src="${esc(post.originalImage || post.image)}" alt="${esc(post.title)}" width="400" height="500"><span>${icon('expand')} <span class="detail-photo-label">${esc(t('journal.gallery.open'))}</span></span></button>`
        : ''
    const copy =
      post.text.trim() && post.text.trim() !== post.title.trim()
        ? `<p class="dialog-copy">${lines(post.text)}</p>`
        : ''
    ui().openDialog(
      `<div class="post-detail${video || media ? '' : ' post-detail--text'}">${video || media ? `<div class="detail-media">${media}</div>` : ''}<div class="detail-copy"><div class="post-meta"><span class="platform"><i class="platform-dot platform-${esc(post.platform)}"></i><span class="detail-platform-label" data-platform="${esc(post.platform)}">${esc(journalSourceLabel(post.platform, platforms[post.platform] || post.platform, t))}</span></span><span class="dialog-post-time" data-post-time="${esc(post.id)}">${esc(journalPostTimeLabel(post, t, locale.value))}</span></div><h2 id="dialog-title">${esc(post.title)}</h2>${copy}<div class="detail-tags">${post.tags.map((tag) => `<button class="badge badge-purple" data-search-term="${esc(tag)}"># ${esc(tag)}</button>`).join('')}</div>${post.author || post.authorId ? `<button class="detail-author" data-author-id="${esc(post.authorId || '')}" data-author-query="${esc(post.author)}">${portrait(post, 33)}<span>${esc(post.author || t('search.type.author'))}</span>${icon('arrow-up-right')}</button>` : ''}<div class="detail-actions">${saveButton(post)}${likeButton(post)}<a class="text-button" href="${esc(postMediaPath(post.id, post.mediaId))}" aria-label="${esc(t('journal.actions.openPostNamed', { title: post.title }))}">${icon('arrow-up-right')}</a></div></div></div>`,
      video || media ? 'detail-dialog' : 'detail-dialog detail-dialog--text',
      {
        key: `post:${post.id}`,
        labelKey: 'nav.postDetail',
        render: restore ?? (() => renderPost(post)),
      }
    )
    if (video) document.querySelector('#app-dialog .detail-media')?.append(video)
    const photo = document.querySelector<HTMLImageElement>('#app-dialog .detail-photo')
    if (photo && post.image) bindDialogImage(photo, post.originalImage || post.image, post.image)
    dialogPosts.set(post.id, post)
    hydratePortraits()
  }
  async function openPost(post: JournalPost) {
    const likeSnapshot = liked.get(post.id)
    let full: JournalPost | undefined
    renderPost(post, () => {
      if (full) renderPost(full)
      else void openPost(post)
    })
    if (!isUuidV7String(post.id)) return
    const request = readConfig()
    const loading = { id: post.id, showGallery: false }
    pendingDetail = loading
    try {
      const response = await postService.getPost(post.id, request)
      if (request.signal.aborted || !active('detail-dialog')) return
      full = postModel(response)
      // A read started before a confirmed mutation must not replace that result.
      const currentLike = liked.get(full.id)
      if (currentLike && currentLike !== likeSnapshot) {
        full.liked = currentLike.active
        full.communityLikes = currentLike.count
      } else if (full.liked !== undefined) {
        liked.set(full.id, { active: full.liked, count: full.communityLikes })
      }
      if (loading.showGallery) showGallery(full, response.media_files)
      else renderPost(full)
      if (auth.isAuthenticated) {
        const currentSession = operations.capture()
        const key = publicIdKey(post.id)
        const snapshot = confirmed.get(key)
        const value = await favorites.getFavoriteStatus(post.id)
        if (currentSession() && value !== undefined && confirmed.get(key) === snapshot) {
          notifyFavoriteStatus(post.id, value)
        }
      }
    } catch {
      if (request.signal.aborted) return
      pendingDetail = undefined
      ui().toast(t('journal.toast.postFailed'))
      if (loading.showGallery) showGallery(post)
    }
  }
  function galleryLinkLabel(post: JournalPost, mediaId: string | null) {
    return mediaId
      ? t('journal.gallery.openInPost')
      : t('journal.actions.openPostNamed', { title: post.title })
  }
  function renderGallery(index: number, focus?: string) {
    if (!galleryPost || !galleryImages.length) return
    galleryIndex = (index + galleryImages.length) % galleryImages.length
    const post = galleryPost,
      item = galleryImages[galleryIndex]!,
      current = galleryIndex,
      images = galleryImages
    const linkLabel = galleryLinkLabel(post, item.mediaId)
    ui().openDialog(
      `<div class="gallery-toolbar"><div><span class="eyebrow">${esc(t('journal.views.gallery'))}</span><h2 id="dialog-title">${esc(post.title)}</h2></div><div><button class="icon-button" data-gallery-zoom aria-label="${esc(t('common.zoomIn'))}" aria-pressed="false">${icon('expand')}</button>${saveButton(post, false)}<a class="icon-button" href="${esc(postMediaPath(post.id, item.mediaId))}" title="${esc(linkLabel)}" aria-label="${esc(linkLabel)}">${icon('arrow-up-right')}</a></div></div><div class="gallery-stage"><button class="gallery-arrow gallery-arrow-prev icon-button" data-real-gallery-step="-1" aria-label="${esc(t('journal.gallery.previous'))}" ${images.length < 2 ? 'disabled' : ''}>${icon('arrow-left')}</button><div class="gallery-image-area"><img class="gallery-image" src="${esc(item.src)}" alt="${esc(post.title)}" width="900" height="1200"></div><button class="gallery-arrow gallery-arrow-next icon-button" data-real-gallery-step="1" aria-label="${esc(t('journal.gallery.next'))}" ${images.length < 2 ? 'disabled' : ''}>${icon('arrow')}</button></div><div class="gallery-footer"><div class="gallery-counter" aria-live="polite">${String(current + 1).padStart(2, '0')}<span> / ${String(images.length).padStart(2, '0')}</span></div><div class="gallery-filmstrip" aria-label="${esc(t('journal.gallery.thumbnails'))}">${images.map((image, i) => `<button data-real-gallery-index="${i}" class="${i === current ? 'active' : ''}" aria-pressed="${i === current}" aria-label="${esc(t('journal.gallery.viewIndex', { index: i + 1 }))}"><img src="${esc(image.thumb)}" alt="" width="35" height="44"></button>`).join('')}</div><button class="text-button" data-dialog-post="${esc(post.id)}"><span class="gallery-details-label">${esc(t('journal.gallery.previewPost'))}</span> ${icon('arrow')}</button></div>`,
      'gallery-dialog journal-real-gallery',
      {
        key: 'real-gallery',
        labelKey: 'journal.views.gallery',
        render: () => {
          galleryPost = post
          galleryImages = images
          renderGallery(current)
        },
      }
    )
    dialogPosts.set(post.id, post)
    const img = document.querySelector<HTMLImageElement>('#app-dialog .gallery-image')
    if (img) bindDialogImage(img, item.src, item.thumb)
    for (const thumb of document.querySelectorAll<HTMLImageElement>(
      '#app-dialog .gallery-filmstrip img'
    )) {
      thumb.addEventListener(
        'error',
        () => {
          const button = thumb.parentElement
          if (button) button.textContent = String(Number(button.dataset['realGalleryIndex']) + 1)
        },
        { once: true }
      )
    }
    if (focus) document.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true })
    document
      .querySelector('.gallery-filmstrip .active')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  async function openGallery(post: JournalPost) {
    if (!post.image) return
    if (pendingDetail?.id === post.id) {
      pendingDetail.showGallery = true
      return
    }
    if (isUuidV7String(post.id)) {
      const request = readConfig()
      pendingDetail = { id: post.id, showGallery: true }
      try {
        const response = await postService.getPost(post.id, request)
        if (request.signal.aborted) return
        return showGallery(postModel(response), response.media_files)
      } catch {
        if (request.signal.aborted) return
        ui().toast(t('common.imageLoadFailed'))
      }
    }
    showGallery(post)
  }
  function showGallery(current: JournalPost, media: PostDetailResponse['media_files'] = []) {
    if (current.videoSrc) return renderPost(current)
    const images: typeof galleryImages = media
      .filter((file) => /^image(?:\/|$)/i.test(file.file_type))
      .map((file) => ({
        mediaId: file.id,
        src: getMediaStreamUrl(file.id),
        thumb: getMediaThumbnailUrl(file.id, 'large'),
      }))
    if (!images.length && current.image) {
      images.push({
        src: current.originalImage || current.image,
        thumb: current.image,
        mediaId: current.mediaId ?? null,
      })
    }
    if (!images.length) {
      ui().toast(t('journal.gallery.noImages'))
      if (active('detail-dialog')) renderPost(current)
      return
    }
    remember([current])
    galleryPost = current
    galleryImages = images
    renderGallery(
      Math.max(
        0,
        images.findIndex(({ mediaId }) => matchesPublicId(mediaId, current.mediaId))
      )
    )
  }
  // The full detail can replace the clicked button while the same post stays open.
  const account = (id: string) =>
    operations.requireAccount(
      () =>
        !lifetime.signal.aborted &&
        dialogPosts.has(id) &&
        (active('detail-dialog') || active('journal-real-gallery'))
    )
  watch(pendingSaves, refreshSaves, { flush: 'sync' })
  async function toggleSave(id: string, requested: boolean) {
    const key = publicIdKey(id)
    if (!isUuidV7String(id) || pendingSaves.has(key)) return
    const changeAtClick = latestChanges.get(key)
    const currentSession = await account(id)
    if (!currentSession?.() || pendingSaves.has(key) || latestChanges.get(key) !== changeAtClick)
      return
    pendingSaves.add(key)
    try {
      const previous = await favorites.getFavoriteStatus(id)
      if (!currentSession() || latestChanges.get(key) !== changeAtClick) return
      if (previous === undefined) {
        ui().toast(t('journal.toast.saveFailed'), undefined, { type: 'error' })
        return
      }
      if (previous === requested) {
        notifyFavoriteChange(id, previous)
        return
      }
      const originalPosition = favorites.items.findIndex((item) =>
        matchesPublicId(item.post_id, id)
      )
      const cached = favorites.items[originalPosition]
      const result = previous
        ? await favorites.removeFavoriteByPostId(id, journalFavoriteFeedback)
        : await favorites.addFavorite(id, undefined, journalFavoriteFeedback)
      if (!currentSession() || latestChanges.get(key) !== changeAtClick) return
      if (!result.success) {
        ui().toast(t('journal.toast.saveFailed'), undefined, { type: 'error' })
        return
      }
      const change = announceFavorite(id, requested)
      const receipt = result.data
      if (previous && !receipt) return
      const button = document.querySelector(`[data-dialog-save="${id}" i]`)
      if (button) runtime.value?.Experience.savedFeedback(button, id, requested)
      if (!receipt || !matchesPublicId(receipt.post_id, id) || !isUuidV7String(receipt.id)) {
        if (!previous) ui().toast(t('journal.toast.favoriteAdded'), undefined, { type: 'success' })
        return
      }
      ui().toast(
        t(previous ? 'journal.toast.favoriteRemoved' : 'journal.toast.favoriteAdded'),
        {
          label: t('spatial.undo'),
          favoritePostId: id,
          run: async () => {
            if (!currentSession() || latestChanges.get(key) !== change) return
            if (pendingSaves.has(key)) throw new Error('journal-action-busy')
            pendingSaves.add(key)
            try {
              const result = previous
                ? await favorites.restoreFavorite(
                    favoriteForUndo(receipt, cached),
                    Math.max(0, originalPosition),
                    journalFavoriteFeedback
                  )
                : await favorites.removeFavoriteByPostId(id, journalFavoriteFeedback, receipt.id)
              if (!currentSession() || latestChanges.get(key) !== change) return
              if (!result.success) throw new Error('journal-action-failed')
              announceFavorite(id, previous)
            } finally {
              if (currentSession()) pendingSaves.delete(key)
            }
          },
        },
        { type: 'success' }
      )
    } finally {
      if (currentSession()) pendingSaves.delete(key)
    }
  }
  async function toggleLike(id: string, requested: boolean) {
    if (!isUuidV7String(id) || pendingLikes.has(id)) return
    const currentSession = await account(id)
    if (!currentSession?.() || pendingLikes.has(id)) return
    if ((liked.get(id)?.active ?? findPost(id)?.liked) === requested) return
    pendingLikes.add(id)
    const selector = `[data-dialog-like="${id}"]`
    document.querySelector(selector)?.setAttribute('aria-busy', 'true')
    try {
      const response = await (requested
        ? postService.likePost(id, config())
        : postService.unlikePost(id, config()))
      if (!currentSession()) return
      liked.set(id, { active: response.is_liked, count: response.community_like_count })
      const post = findPost(id)
      if (post) {
        post.liked = response.is_liked
        post.communityLikes = response.community_like_count
      }
      // Content refresh can replace the control while the request is pending.
      for (const control of document.querySelectorAll(selector)) {
        control.setAttribute('aria-pressed', String(response.is_liked))
        const count = control.querySelector('span')
        if (count) count.textContent = String(response.community_like_count)
      }
    } catch {
      if (currentSession()) ui().toast(t('journal.toast.likeFailed'), undefined, { type: 'error' })
    } finally {
      if (currentSession()) {
        pendingLikes.delete(id)
        document.querySelector(selector)?.removeAttribute('aria-busy')
      }
    }
  }
  async function openAuthor(id: string, name: string) {
    const viewKey = `author:${id || name}`
    let items = [...posts.values()].filter((post) =>
      id ? post.authorId === id : post.author === name
    )
    let avatar = id ? items.find((item) => item.avatar)?.avatar : undefined,
      count: number | null = null
    const render = (loaded = false) => {
      const visible = items.map((item) => posts.get(item.id) ?? item)
      for (const item of visible) posts.delete(item.id)
      remember(visible)
      ui().openDialog(
        `<div class="profile-summary">${portrait({ avatar, authorId: id }, 85)}<h2 id="dialog-title">${esc(name || t('search.type.author'))}</h2>${count !== null ? `<p class="author-post-count" data-count="${count}">${esc(t('author.postCount', { count }))}</p>` : ''}${isUuidV7String(id) ? `<a class="button button-dark" href="/author/${esc(id)}"><span class="author-profile-label">${esc(t('nav.authorDetail'))}</span> ${icon('arrow-up-right')}</a>` : ''}</div><div class="search-results">${resultRows(visible, true)}</div>`,
        'author-dialog',
        {
          key: viewKey,
          labelKey: 'search.type.author',
          render: loaded ? () => render(true) : () => void openAuthor(id, name),
        }
      )
      for (const post of visible) dialogPosts.set(post.id, post)
      hydratePortraits(id ? new Set([id]) : undefined)
    }
    render()
    const request = readConfig()
    try {
      if (!id) {
        if (fixture.value) return
        const found = await searchService.searchAuthors({ q: name, limit: 6 }, request)
        if (request.signal.aborted) return
        const matches = found.items.filter((author) =>
          [author.display_name, author.username, author.name].includes(name)
        )
        if (matches.length !== 1 || !matches[0]) return
        id = matches[0].id
      }
      const [profile, recent] = await Promise.allSettled([
        authorService.getAuthor(id, request),
        authorService.listAuthorPosts(id, { limit: 12 }, request),
      ])
      if (request.signal.aborted || !active('author-dialog')) return
      if (recent.status === 'fulfilled') {
        items = recent.value.items.map(postModel)
        remember(items)
      }
      if (profile.status === 'fulfilled' && profile.value.id === id) {
        const author = profile.value
        avatar = publicAuthorAvatar(author.avatar_url) ?? avatar ?? AUTHOR_AVATAR_FALLBACK
        name = author.display_name || author.name || author.username || name
        count = author.post_count ?? null
      } else avatar ??= AUTHOR_AVATAR_FALLBACK
      render(true)
      if (profile.status === 'rejected' && recent.status === 'rejected') {
        ui().toast(t('journal.toast.authorFailed'))
      }
    } catch {
      if (!request.signal.aborted) ui().toast(t('journal.toast.authorFailed'))
    }
  }
  function click(event: MouseEvent) {
    const button =
      event.target instanceof Element ? event.target.closest<HTMLElement>('button,a') : null
    if (!button) return
    const data = button.dataset
    if (data['dialogPost']) {
      const post = findPost(data['dialogPost'])
      if (post) void openPost(post)
    }
    if (data['dialogGallery']) {
      const post = findPost(data['dialogGallery'])
      if (post) void openGallery(post)
    }
    if (data['dialogSave'])
      void toggleSave(data['dialogSave'], button.getAttribute('aria-pressed') !== 'true')
    if (data['dialogLike'])
      void toggleLike(data['dialogLike'], button.getAttribute('aria-pressed') !== 'true')
    if (data['authorQuery'] || data['authorId'])
      void openAuthor(data['authorId'] || '', data['authorQuery'] || '')
    if (data['realGalleryStep'])
      renderGallery(
        galleryIndex + Number(data['realGalleryStep']),
        `[data-real-gallery-step="${data['realGalleryStep']}"]`
      )
    if (data['realGalleryIndex'] !== undefined)
      renderGallery(
        Number(data['realGalleryIndex']),
        `[data-real-gallery-index="${data['realGalleryIndex']}"]`
      )
    if (data['searchTerm'] !== undefined) {
      const input = document.querySelector<HTMLInputElement>('#global-search')
      if (input) {
        input.value = data['searchTerm']
        input.dispatchEvent(new Event('input', { bubbles: true }))
        input.focus()
      } else openSearch(data['searchTerm'])
    }
    if (button.hasAttribute('data-search-retry'))
      void search(document.querySelector<HTMLInputElement>('#global-search')?.value || '')
  }
  function refreshPostTimes(root: Element) {
    for (const node of root.querySelectorAll<HTMLElement>('[data-post-time]')) {
      const post = findPost(node.dataset['postTime']!)
      if (post) node.textContent = journalPostTimeLabel(post, t, locale.value)
    }
  }
  function refreshLocalizedControls() {
    const root = document.querySelector('#app-dialog[open] #dialog-content')
    if (!root || !runtime.value) return
    const text = (selector: string, value: string) => {
      const node = root.querySelector(selector)
      if (node) node.textContent = value
    }
    if (active('search-dialog')) {
      text('#dialog-title', t('common.search'))
      const input = root.querySelector<HTMLInputElement>('#global-search')
      if (input) {
        input.placeholder = t('search.placeholder')
        input.setAttribute('aria-label', t('journal.search.inputLabel'))
      }
      text('.results-count', searchSummary())
      text('.search-empty', t('common.noResults'))
      text('.search-error', t('common.loadingFailed'))
      text('[data-search-retry]', t('common.retry'))
      text('[data-search-all]', t('journal.search.allResults'))
    }
    refreshPostTimes(root)
    refreshSaves()
    text('.dialog-image-error [role="status"]', t('journal.gallery.imageUnavailable'))
    text('.dialog-image-error button', t('common.retry'))
    if (active('detail-dialog')) {
      text('.detail-photo-label', t('journal.gallery.open'))
      root
        .querySelector('[data-dialog-like]')
        ?.setAttribute('aria-label', t('journal.actions.likePost'))
      const photo = root.querySelector('[data-dialog-gallery]')
      if (photo) photo.setAttribute('aria-label', t('journal.gallery.open'))
      const platform = root.querySelector<HTMLElement>('.detail-platform-label')
      if (platform) {
        const key = platform.dataset['platform']!
        platform.textContent = journalSourceLabel(key, platforms[key] || key, t)
      }
      const link = root.querySelector('.detail-actions a[href]')
      const title = root.querySelector('#dialog-title')?.textContent ?? ''
      if (link) link.setAttribute('aria-label', t('journal.actions.openPostNamed', { title }))
    }
    if (active('journal-real-gallery')) {
      text('.gallery-toolbar .eyebrow', t('journal.views.gallery'))
      for (const [step, key] of [
        ['-1', 'journal.gallery.previous'],
        ['1', 'journal.gallery.next'],
      ] as const) {
        const button = root.querySelector(`[data-real-gallery-step="${step}"]`)
        if (button) button.setAttribute('aria-label', t(key))
      }
      const filmstrip = root.querySelector('.gallery-filmstrip')
      if (filmstrip) filmstrip.setAttribute('aria-label', t('journal.gallery.thumbnails'))
      for (const button of root.querySelectorAll<HTMLElement>('[data-real-gallery-index]'))
        button.setAttribute(
          'aria-label',
          t('journal.gallery.viewIndex', {
            index: Number(button.dataset['realGalleryIndex']) + 1,
          })
        )
      text('.gallery-details-label', t('journal.gallery.previewPost'))
      const link = root.querySelector<HTMLAnchorElement>('.gallery-toolbar a')
      if (link && galleryPost) {
        link.title = galleryLinkLabel(galleryPost, galleryImages[galleryIndex]?.mediaId ?? null)
        link.setAttribute('aria-label', link.title)
      }
    }
    if (active('author-dialog')) {
      text('.author-profile-label', t('nav.authorDetail'))
      const count = root.querySelector<HTMLElement>('.author-post-count')
      if (count)
        count.textContent = t('author.postCount', { count: Number(count.dataset['count']) })
    }
  }
  const changed = () => {
    const video = document.querySelector<HTMLVideoElement>('#app-dialog .detail-video')
    if (video && !video.paused) video.pause()
    dialogRead?.abort()
    dialogRead = undefined
    pendingDetail = undefined
    cancelSearch()
  }
  onMounted(() => {
    document.addEventListener('click', click, { signal: lifetime.signal })
    document.addEventListener(
      'dialogwillchange',
      () => {
        dialogPosts.clear()
        resumeSearch = undefined
        changed()
      },
      { signal: lifetime.signal }
    )
    document.addEventListener(
      'journalsearch',
      (event) => openSearch((event as CustomEvent<string>).detail || ''),
      { signal: lifetime.signal }
    )
    document.addEventListener(
      'journalauthor',
      (event) => {
        void openAuthor('', (event as CustomEvent<string>).detail)
      },
      { signal: lifetime.signal }
    )
    document.addEventListener(
      'journalfavoritechange',
      (event) => {
        const value = (event as CustomEvent<{ id: string; saved: boolean }>).detail
        if (!isUuidV7String(value?.id) || typeof value.saved !== 'boolean') return
        confirmed.set(publicIdKey(value.id), { saved: value.saved })
        refreshSaves()
      },
      { signal: lifetime.signal }
    )
    document.addEventListener(
      'keydown',
      (event) => {
        if (
          !['ArrowLeft', 'ArrowRight'].includes(event.key) ||
          galleryImages.length < 2 ||
          event.defaultPrevented ||
          event.isComposing ||
          event.keyCode === 229 ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey ||
          !active('journal-real-gallery') ||
          (event.target instanceof Element && event.target.closest('input,textarea,select'))
        )
          return
        event.preventDefault()
        const delta = event.key === 'ArrowLeft' ? -1 : 1
        renderGallery(galleryIndex + delta, `[data-real-gallery-step="${delta}"]`)
      },
      { signal: lifetime.signal }
    )
  })
  watch(locale, refreshLocalizedControls, { flush: 'post' })
  watch(now, () => {
    const root = runtime.value && document.querySelector('#app-dialog[open] #dialog-content')
    if (root) refreshPostTimes(root)
  })
  watch(() => route.fullPath, changed)
  watch(
    () => auth.user?.id,
    (next, previous) => {
      const restoreSearch =
        next && !previous && active('search-dialog') && (timer || searchRequest)
          ? resumeSearch
          : undefined
      changed()
      searches.clear()
      if (previous) runtime.value?.UI.closeDialog(true)
      else restoreSearch?.()
    },
    { flush: 'sync' }
  )
  watch(() => favorites.items, refreshSaves, { deep: true })
  onBeforeUnmount(() => {
    lifetime.abort()
    changed()
  })
  const dialogs = { openSearch, openPost, openAuthor, remember }
  provide(journalDialogsKey, dialogs)
  return dialogs
}
