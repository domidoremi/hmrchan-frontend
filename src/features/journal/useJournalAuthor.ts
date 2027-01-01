import { createVNode, getCurrentInstance, render, shallowReactive, type ShallowRef } from 'vue'
import { authorService } from '@/api/authorService'
import { searchService } from '@/api/searchService'
import { matchesPublicId } from '@/types/publicId'
import { shouldDiscardPostDetail } from '@/utils/cache/postEntityRefresh'
import { publicAuthorAvatar } from '@/utils/publicAuthorAvatar'
import JournalAuthorDialog from './JournalAuthorDialog.vue'
import { postModel, type JournalPost } from './models'
import type { JournalResourceState } from './resourceState'
import type { JournalRuntime } from './runtime'

export interface AuthorPreview {
  id: string
  name: string
  avatar: string | undefined
  count: number | null
  items: JournalPost[]
  profile: JournalResourceState
  recent: JournalResourceState
}

interface AuthorDialogOptions {
  posts: Map<string, JournalPost>
  showPosts(items: JournalPost[]): void
  readConfig(): { signal: AbortSignal; skipErrorToast: boolean }
}

export function useJournalAuthor(
  runtime: ShallowRef<JournalRuntime | null>,
  { posts, showPosts, readConfig }: AuthorDialogOptions
) {
  const appContext = getCurrentInstance()!.appContext
  let active: { host: HTMLElement; resume(): Promise<void> } | undefined

  function openAuthor(id: string, name: string, fixture: boolean) {
    const key = `author:${id || name}`
    const cached = (authorId: string) =>
      [...posts.values()].filter((post) =>
        authorId ? matchesPublicId(authorId, post.authorId) : fixture && post.author === name
      )
    const items = cached(id)
    const view = shallowReactive<AuthorPreview>({
      id,
      name,
      items,
      avatar: id ? publicAuthorAvatar(items.find((item) => item.avatar)?.avatar) : undefined,
      count: null,
      profile: fixture ? 'idle' : 'loading',
      recent: id && !fixture ? 'loading' : 'idle',
    })

    function updatePosts(next: JournalPost[]) {
      view.items = next
      showPosts(next)
    }

    function clearPosts() {
      for (const post of cached(view.id)) posts.delete(post.id)
      updatePosts([])
    }

    async function loadPosts() {
      const request = readConfig()
      try {
        const page = await authorService.listAuthorPosts(view.id, { limit: 12 }, request)
        if (request.signal.aborted) return
        if (page.items.length) updatePosts(page.items.map(postModel))
        else clearPosts()
        view.recent = 'ready'
      } catch (error) {
        if (request.signal.aborted) return
        if (shouldDiscardPostDetail(error)) clearPosts()
        view.recent = 'error'
      }
    }

    async function loadProfile() {
      const request = readConfig()
      try {
        const author = await authorService.getAuthor(view.id, request)
        if (request.signal.aborted) return
        view.avatar = publicAuthorAvatar(author.avatar_url) ?? view.avatar
        view.name = author.display_name || author.name || author.username || name
        view.count = author.post_count ?? null
        view.profile = 'ready'
      } catch {
        if (!request.signal.aborted) view.profile = 'error'
      }
    }

    async function lookup() {
      const request = readConfig()
      try {
        const found = await searchService.searchAuthors({ q: name, limit: 6 }, request)
        if (request.signal.aborted) return
        const matches = found.items.filter((author) =>
          [author.display_name, author.username, author.name].includes(name)
        )
        // A namesake may be on a later page. Only open an unambiguous match.
        if (found.has_more || matches.length !== 1 || !matches[0]) {
          view.profile = 'ready'
          return
        }
        view.id = matches[0].id
        // A display name may match cached posts by several different authors.
        updatePosts(cached(view.id))
        view.recent = 'loading'
      } catch {
        if (!request.signal.aborted) view.profile = 'error'
        return
      }
      await loadPending()
    }

    // Back and session restoration only restart requests interrupted in this view.
    async function loadPending() {
      await Promise.all([
        view.profile === 'loading' && loadProfile(),
        view.recent === 'loading' && loadPosts(),
      ])
    }

    async function resume() {
      if (view.id) await loadPending()
      else if (view.profile === 'loading') await lookup()
    }

    function retry(part: 'profile' | 'recent') {
      if (view[part] !== 'error') return
      view[part] = 'loading'
      if (part === 'recent') return loadPosts()
      return view.id ? loadProfile() : lookup()
    }

    function show() {
      const ui = runtime.value!.UI
      view.items = view.items.map((post) => posts.get(post.id) ?? post)
      const host = document.createElement('div')
      const vnode = createVNode(JournalAuthorDialog, {
        view,
        runtime: runtime.value!,
        onRetry: retry,
      })
      vnode.appContext = appContext
      render(vnode, host)
      ui.openDialog(host, 'author-dialog', {
        key,
        labelKey: 'search.type.author',
        render: show,
        unmount: () => render(null, host),
      })
      active = { host, resume }
      showPosts(view.items)
      return resume()
    }

    return show()
  }

  function deactivateAuthor() {
    // Cancel interactions immediately, but leave the rendered view in place for the exit animation.
    if (active) active.host.inert = true
    active = undefined
  }

  return { openAuthor, deactivateAuthor, resumeAuthor: () => active?.resume() }
}
