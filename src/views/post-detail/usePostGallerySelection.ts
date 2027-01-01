import { computed, ref, shallowRef, useTemplateRef, watch, type Ref } from 'vue'
import { useRoute } from 'vue-router'
import type { PostDetailResponse } from '@/api/postService'
import { matchesPublicId, publicIdKey } from '@/types/publicId'
import { resolveMediaSources } from '@/utils/mediaOptimizer'
import { mediaSelectionKey } from '@/utils/mediaSelection'
import { createResizeObserver } from '@/utils/modernAPIs'

interface ReturnSelection {
  postId: string
  query: string
  key: string
  type: string
}

export function usePostGallerySelection(post: Readonly<Ref<PostDetailResponse | null>>) {
  const route = useRoute()
  const mediaQuery = computed(() => {
    const id = route.query['mediaId']
    return typeof id === 'string' ? publicIdKey(id.trim()) : ''
  })
  const activeMediaIndex = ref(0)
  const linkedMediaId = ref(mediaQuery.value)
  const pendingReturn = shallowRef<ReturnSelection | null>(null)
  const holdSelection = computed(() => Boolean(linkedMediaId.value || pendingReturn.value))

  // A new visit to the same media link is different from Back to an existing entry.
  let entryKey = window.navigation?.currentEntry?.key
  function changeTarget(nextId: string, prevId: string, previousQuery: string) {
    if (!nextId) {
      // Back to the same URL should keep a manual choice made after following a link.
      const file = post.value?.media_files?.[activeMediaIndex.value]
      const key = file && mediaSelectionKey(file)
      if (prevId && file && key && !holdSelection.value) {
        pendingReturn.value = { postId: prevId, query: previousQuery, key, type: file.file_type }
      }
      linkedMediaId.value = ''
      return
    }
    const currentKey = window.navigation?.currentEntry?.key
    const isReturn =
      !prevId &&
      matchesPublicId(nextId, pendingReturn.value?.postId) &&
      pendingReturn.value?.query === mediaQuery.value &&
      (!mediaQuery.value || entryKey === currentKey)
    if (!isReturn) pendingReturn.value = null
    entryKey = currentKey
    linkedMediaId.value = isReturn ? '' : mediaQuery.value
  }

  function releaseTarget() {
    linkedMediaId.value = ''
    pendingReturn.value = null
  }

  // A cached summary may not yet contain the requested file. Never use the query as a source URL.
  function targetIndex(detail: PostDetailResponse, isFinal: boolean) {
    const link = linkedMediaId.value
    const restore = pendingReturn.value
    if (!link && !restore) return -1
    const index =
      detail.media_files?.findIndex((file) =>
        link
          ? matchesPublicId(file.id || resolveMediaSources(file).mediaId, link)
          : matchesPublicId(mediaSelectionKey(file), restore?.key) &&
            file.file_type === restore?.type
      ) ?? -1
    if (link && index < 0 && isFinal) {
      linkedMediaId.value = ''
      return 0
    }
    if (index >= 0 || isFinal) pendingReturn.value = null
    return index
  }

  const rail = useTemplateRef<HTMLElement>('thumbnailRail')
  function revealThumbnail() {
    const container = rail.value
    const selected = container?.querySelector('.thumbnail-btn.active')
    if (!container || !selected || container.scrollWidth <= container.clientWidth) return
    // scrollIntoView would also scroll the document, including when returning to a comment.
    const bounds = container.getBoundingClientRect()
    const item = selected.getBoundingClientRect()
    if (item.left < bounds.left) container.scrollLeft += item.left - bounds.left
    else if (item.right > bounds.right) container.scrollLeft += item.right - bounds.right
  }
  watch(rail, (container, _, onCleanup) => {
    if (!container) return
    const observer = createResizeObserver(revealThumbnail)
    observer?.observe(container)
    onCleanup(() => observer?.disconnect())
  })
  watch([rail, activeMediaIndex, () => post.value?.media_files], revealThumbnail, { flush: 'post' })

  return {
    activeMediaIndex,
    mediaQuery,
    linkedMediaId,
    holdSelection,
    changeTarget,
    releaseTarget,
    targetIndex,
  }
}
