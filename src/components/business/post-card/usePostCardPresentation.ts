import { computed, type Component } from 'vue'
import { Globe } from '@lucide/vue'
import { IconYoutube, IconX, IconTiktok, IconInstagram } from '@/components/icons'
import type { PostListItem } from '@/api'
import {
  isTitleDerivedFromContent,
  normalizeTag,
  resolveDisplayAuthorName,
  resolveDisplayExcerpt,
  resolveDisplayTitle,
  resolvePlatformAnimation,
  resolvePlatformLabel,
} from './postCardModel'

const platformIconMap: Record<string, Component> = {
  youtube: IconYoutube,
  twitter: IconX,
  tiktok: IconTiktok,
  instagram: IconInstagram,
  bilibili: Globe,
  pixiv: Globe,
  weibo: Globe,
}

export function usePostCardPresentation(
  props: Readonly<{
    post: PostListItem
    showContent?: boolean
    showExcerpt?: boolean
  }>,
  t: (key: string) => string
) {
  const displayAuthorName = computed(() =>
    resolveDisplayAuthorName({
      authorName: props.post.author_name ?? null,
      authorUsername: props.post.author_username ?? null,
    })
  )

  const titleFromContent = computed(() =>
    isTitleDerivedFromContent({
      title: props.post.title ?? null,
      description: props.post.description ?? null,
    })
  )

  const displayTitle = computed(() =>
    resolveDisplayTitle({
      title: props.post.title ?? null,
      description: props.post.description ?? null,
      titleFromContent: titleFromContent.value,
    })
  )

  const displayExcerpt = computed(() =>
    resolveDisplayExcerpt({
      description: props.post.description ?? null,
      titleFromContent: titleFromContent.value,
    })
  )

  const cardExcerpt = computed(() => {
    if (!props.showContent) return ''
    if (!props.showExcerpt) return ''
    return displayExcerpt.value
  })

  const cardTags = computed(() =>
    (props.post.tags ?? [])
      .map((tag) => normalizeTag(tag))
      .filter(Boolean)
      .slice(0, 2)
  )

  const platformIcon = computed(() => {
    const platform = props.post.platform?.toLowerCase()
    return platform ? (platformIconMap[platform] ?? Globe) : Globe
  })

  const platformAnimation = computed(() => resolvePlatformAnimation(props.post.platform))
  const platformLabel = computed(() => resolvePlatformLabel(props.post.platform))

  const srOnlyCardLabel = computed(() => {
    const actionLabel = t('post.viewDetail')
    const subject = displayTitle.value || platformLabel.value
    return subject ? `${subject} · ${actionLabel}` : actionLabel
  })

  return {
    displayAuthorName,
    displayTitle,
    cardExcerpt,
    cardTags,
    srOnlyCardLabel,
    platformIcon,
    platformAnimation,
    platformLabel,
  }
}
