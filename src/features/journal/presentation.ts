import { computed, ref, watch, type Ref } from 'vue'
import { feedSources } from '@/utils/browseState'
import { platforms, type JournalPost } from './models'

function neighborAfterRemoval(items: JournalPost[], previous: JournalPost[], id: string) {
  const removed = previous.findIndex((post) => post.id === id)
  if (removed < 0 || !items.every((post, i) => post.id === previous[i < removed ? i : i + 1]?.id))
    return
  return (items[removed] ?? items.at(-1))?.id
}

export type RemovalContext = () => { scope: string; allPosts: JournalPost[] } | undefined

export function usePostSelection(
  posts: Readonly<Ref<JournalPost[]>>,
  removalContext?: RemovalContext
) {
  const selectedId = ref('')
  watch(
    [posts, () => removalContext?.()],
    ([items, context], [previous, previousContext]) => {
      const id = selectedId.value
      if (items.some((post) => post.id === id)) return
      // A different folder can also shrink the underlying list by exactly one row.
      const neighbor =
        context &&
        context.scope === previousContext?.scope &&
        previous?.length === items.length + 1 &&
        !context.allPosts.some((post) => post.id === id)
          ? neighborAfterRemoval(items, previous, id)
          : undefined
      selectedId.value = neighbor ?? items[0]?.id ?? ''
    },
    { immediate: true }
  )
  const selected = computed(() => posts.value.find((post) => post.id === selectedId.value))
  const index = computed(() =>
    Math.max(
      0,
      posts.value.findIndex((post) => post.id === selectedId.value)
    )
  )
  function step(delta: number) {
    if (posts.value.length)
      selectedId.value =
        posts.value[(index.value + delta + posts.value.length) % posts.value.length]!.id
  }
  return { selectedId, selected, index, step }
}

export function sourceGroups(posts: JournalPost[]) {
  const counts = new Map<string, number>()
  posts.forEach((post) => counts.set(post.platform, (counts.get(post.platform) || 0) + 1))
  return [...counts]
    .map(([key, count]) => ({ key, count, label: platforms[key] || key }))
    .sort((a, b) => b.count - a.count)
}

const exploreSources = [...feedSources.filter((key) => key !== 'latest'), 'hmrchan']

export function collectionSources(posts: JournalPost[], selected: string, explore: boolean) {
  // Keep Explore buttons in place as a remote filter empties and repopulates the list.
  const keys = new Set(explore ? exploreSources : [])
  if (explore) posts.forEach((post) => keys.add(post.platform))
  else sourceGroups(posts).forEach((source) => keys.add(source.key))
  if (selected !== 'all') keys.add(selected)
  return [...keys].map((key) => ({ key, label: platforms[key] || key }))
}

export function dateLabel(value?: string, locale = 'zh-CN') {
  const date = value ? new Date(value) : null
  return date && !Number.isNaN(date.getTime())
    ? new Intl.DateTimeFormat(locale, {
        timeZone: 'Asia/Taipei',
        month: '2-digit',
        day: '2-digit',
      }).format(date)
    : ''
}

export function timelineGroups(posts: JournalPost[], locale = 'zh-CN', fallback = '动态') {
  const groups = new Map<string, JournalPost[]>()
  posts.forEach((post) => {
    const key = dateLabel(post.publishedAt) || post.time || 'undated'
    groups.set(key, [...(groups.get(key) || []), post])
  })
  return [...groups].map(([key, items]) => ({
    key,
    label: dateLabel(items[0]?.publishedAt, locale) || items[0]?.time || fallback,
    items,
  }))
}
