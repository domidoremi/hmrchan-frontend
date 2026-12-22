import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { useCoverPlayback } from '../editions/useCoverPlayback'
import type { JournalPost } from '../models'
import { chapterKey, type ChapterContext } from '../editions/chapterContext'

const visibility = vi.hoisted(() => ({
  callbacks: [] as IntersectionObserverCallback[],
  disconnect: vi.fn(),
  observe: vi.fn(),
  unobserve: vi.fn(),
}))
vi.mock('@/utils/modernAPIs', () => ({
  createVisibilityObserver: (callback: IntersectionObserverCallback) => {
    visibility.callbacks.push(callback)
    return visibility
  },
}))

let wrapper: VueWrapper | undefined
let playback: ReturnType<typeof useCoverPlayback>
let hidden = false
const posts: JournalPost[] = ['first', 'second', 'third'].map((id) => ({
  id,
  title: id,
  text: id,
  image: null,
  author: 'Author',
  authorId: null,
  avatar: '',
  time: '',
  likes: null,
  platform: 'x',
  type: '文字',
  tags: [],
}))

async function render(chapter?: ChapterContext) {
  wrapper = mount(
    defineComponent({
      setup() {
        playback = useCoverPlayback(ref(posts))
        return () => h('section', { ref: playback.setRoot })
      },
    }),
    {
      attachTo: document.body,
      global: { provide: chapter ? { [chapterKey as symbol]: chapter } : {} },
    }
  )
  reportVisibility(wrapper.element, true)
  await nextTick()
}
function reportVisibility(target: Element, ...states: boolean[]) {
  visibility.callbacks[0]!(
    states.map((isIntersecting) => ({ target, isIntersecting }) as IntersectionObserverEntry),
    visibility as unknown as IntersectionObserver
  )
}
function motion(value: 'full' | 'reduced') {
  document.body.dataset['motion'] = value
  document.dispatchEvent(new CustomEvent('journalmotionchange', { detail: value }))
}
function touchPoint(identifier: number, clientX: number, clientY: number) {
  return { identifier, clientX, clientY } as Touch
}
function touchEvent(changedTouches: Touch[], touches: Touch[] = []) {
  return { changedTouches, touches } as unknown as TouchEvent
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  visibility.callbacks.length = 0
  hidden = false
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
  document.body.innerHTML = '<dialog id="app-dialog"></dialog>'
  document.body.dataset['motion'] = 'full'
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
  document.body.classList.remove('app-dialog-open', 'journal-directory-open')
  delete document.body.dataset['motion']
})

describe('recommendation playback', () => {
  it('uses chapter progress in both directions and maps manual choices to the same timeline', async () => {
    const progress = ref(0)
    const chapter: ChapterContext = {
      enabled: ref(true),
      height: ref(700),
      progress,
      travel: ref(0),
      seek: vi.fn(),
    }
    await render(chapter)
    expect(playback.playing.value).toBe(false)
    expect(chapter.travel.value).toBe(840)
    progress.value = 0.1
    await nextTick()
    expect(playback.position(0)).toBeCloseTo(-0.2)
    expect(playback.position(1)).toBeCloseTo(0.8)
    expect(playback.selectedId.value).toBe('first')
    progress.value = 0.2
    await nextTick()
    expect(playback.position(0)).toBeCloseTo(-0.4)
    expect(playback.selectedId.value).toBe('first')
    expect(playback.copyStyle(0).opacity).toBe(1)
    expect(playback.copyStyle(1).opacity).toBe(0)
    progress.value = 1
    await nextTick()
    expect(playback.selectedId.value).toBe('third')
    expect(chapter.seek).not.toHaveBeenCalled()
    progress.value = 0.5
    await nextTick()
    expect(playback.selectedId.value).toBe('second')
    playback.step(-1)
    expect(chapter.seek).toHaveBeenCalledWith(0, true)
    playback.step(-1, false)
    expect(chapter.seek).toHaveBeenLastCalledWith(1, false)
    expect(playback.position(2)).toBe(0)
    playback.selectSheet('first')
    playback.selectSheet('third')
    expect(chapter.seek).toHaveBeenLastCalledWith(1, true)
    playback.paused.value = true
    progress.value = 0
    await nextTick()
    expect(playback.selectedId.value).toBe('third')
    expect(vi.getTimerCount()).toBe(0)
  })
  it('binds wheel browsing when recommendations arrive after mount and releases the final card', async () => {
    const delayed = ref<JournalPost[]>([])
    wrapper = mount(
      defineComponent({
        setup() {
          playback = useCoverPlayback(delayed)
          return () =>
            delayed.value.length
              ? h('section', { ref: playback.setRoot }, [h('div', { class: 'cover-scene' })])
              : null
        },
      }),
      { attachTo: document.body }
    )
    delayed.value = posts
    await nextTick()
    await nextTick()
    const scene = wrapper.find('.cover-scene').element as HTMLElement
    vi.spyOn(scene, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      right: 700,
      top: 100,
      bottom: 500,
      width: 600,
      height: 400,
    } as DOMRect)
    const wheel = () => {
      const event = new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        clientX: 400,
        clientY: 300,
        deltaY: 120,
      })
      scene.dispatchEvent(event)
      return event
    }
    expect(wheel().defaultPrevented).toBe(true)
    expect(playback.selectedId.value).toBe('second')
    await vi.advanceTimersByTimeAsync(500)
    wheel()
    expect(playback.selectedId.value).toBe('third')
    expect(wheel().defaultPrevented).toBe(false)
    wrapper.unmount()
    wrapper = undefined
    expect(wheel().defaultPrevented).toBe(false)
  })

  it('starts a fresh reading interval after hover and focus pauses', async () => {
    await render()
    await vi.advanceTimersByTimeAsync(3000)
    playback.hovered.value = true
    await nextTick()
    await vi.advanceTimersByTimeAsync(7000)
    expect(playback.selectedId.value).toBe('first')
    playback.hovered.value = false
    await nextTick()
    await vi.advanceTimersByTimeAsync(6499)
    expect(playback.selectedId.value).toBe('first')
    await vi.advanceTimersByTimeAsync(1)
    expect(playback.selectedId.value).toBe('second')
    playback.focused.value = true
    await nextTick()
    await vi.advanceTimersByTimeAsync(13000)
    expect(playback.selectedId.value).toBe('second')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('pauses while a dialog is open and resumes when it closes', async () => {
    await render()
    const dialog = document.querySelector<HTMLDialogElement>('#app-dialog')!
    dialog.open = true
    await Promise.resolve()
    await nextTick()
    expect(playback.playing.value).toBe(false)
    await vi.advanceTimersByTimeAsync(13000)
    expect(playback.selectedId.value).toBe('first')
    dialog.open = false
    await Promise.resolve()
    await nextTick()
    expect(playback.playing.value).toBe(true)
    await vi.advanceTimersByTimeAsync(6500)
    expect(playback.selectedId.value).toBe('second')
  })

  it.each(['before mount', 'during playback'] as const)(
    'pauses for a mobile directory opened %s and resumes with a full interval',
    async (when) => {
      if (when === 'before mount') document.body.classList.add('journal-directory-open')
      await render()
      if (when === 'during playback') {
        await vi.advanceTimersByTimeAsync(3000)
        document.body.classList.add('journal-directory-open')
        await Promise.resolve()
        await nextTick()
      }
      await vi.advanceTimersByTimeAsync(13000)
      expect(playback.selectedId.value).toBe('first')
      expect(playback.playing.value).toBe(false)
      expect(vi.getTimerCount()).toBe(0)

      document.body.classList.remove('journal-directory-open')
      await Promise.resolve()
      await nextTick()
      expect(playback.playing.value).toBe(true)
      await vi.advanceTimersByTimeAsync(6499)
      expect(playback.selectedId.value).toBe('first')
      await vi.advanceTimersByTimeAsync(1)
      expect(playback.selectedId.value).toBe('second')
    }
  )

  it('uses the last visibility change in a batch when scheduling playback', async () => {
    await render()
    const cover = wrapper!.element
    reportVisibility(cover, true, false)
    await nextTick()
    expect(cover.classList.contains('motion-offscreen')).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(6500)
    expect(playback.selectedId.value).toBe('first')
    reportVisibility(cover, false, true)
    await nextTick()
    expect(cover.classList.contains('motion-offscreen')).toBe(false)
    await vi.advanceTimersByTimeAsync(6500)
    expect(playback.selectedId.value).toBe('second')
  })

  it('waits for the replacement cover and ignores late visibility from the previous one', async () => {
    await render()
    const replacement = document.createElement('section')
    playback.setRoot(replacement)
    await nextTick()
    expect(playback.playing.value).toBe(false)
    reportVisibility(wrapper!.element, true)
    await nextTick()
    expect(playback.playing.value).toBe(false)
    reportVisibility(replacement, true)
    reportVisibility(wrapper!.element, false)
    await nextTick()
    expect(playback.playing.value).toBe(true)
  })

  it('does not run outside the viewport or in a hidden document', async () => {
    await render()
    reportVisibility(wrapper!.element, false)
    await nextTick()
    await vi.advanceTimersByTimeAsync(13000)
    expect(playback.selectedId.value).toBe('first')
    reportVisibility(wrapper!.element, true)
    hidden = true
    document.dispatchEvent(new Event('visibilitychange'))
    await nextTick()
    await vi.advanceTimersByTimeAsync(13000)
    expect(playback.selectedId.value).toBe('first')
    hidden = false
    document.dispatchEvent(new Event('visibilitychange'))
    await nextTick()
    await vi.advanceTimersByTimeAsync(6500)
    expect(playback.selectedId.value).toBe('second')
  })

  it('preserves an explicit pause through motion preference changes', async () => {
    await render()
    playback.paused.value = true
    motion('reduced')
    await nextTick()
    motion('full')
    playback.hovered.value = true
    await nextTick()
    playback.hovered.value = false
    await nextTick()
    expect(playback.playing.value).toBe(false)
    await vi.advanceTimersByTimeAsync(13000)
    expect(playback.selectedId.value).toBe('first')
    playback.paused.value = false
    await nextTick()
    await vi.advanceTimersByTimeAsync(6500)
    expect(playback.selectedId.value).toBe('second')
  })

  it('clears playback on page hide and on unmount', async () => {
    await render()
    window.dispatchEvent(new Event('pagehide'))
    await nextTick()
    expect(vi.getTimerCount()).toBe(0)
    window.dispatchEvent(new Event('pageshow'))
    await nextTick()
    expect(playback.playing.value).toBe(true)
    wrapper!.unmount()
    wrapper = undefined
    await vi.advanceTimersByTimeAsync(20000)
    expect(playback.selectedId.value).toBe('first')
    expect(visibility.disconnect).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps vertical scrolling separate from deliberate horizontal gestures', async () => {
    await render()
    const vertical = touchPoint(1, 100, 100)
    playback.touchStart(touchEvent([vertical], [vertical]))
    playback.touchEnd(touchEvent([touchPoint(1, 120, 300)]))
    expect(playback.selectedId.value).toBe('first')
    const horizontal = touchPoint(2, 250, 100)
    playback.touchStart(touchEvent([horizontal], [horizontal]))
    playback.touchEnd(touchEvent([touchPoint(2, 100, 110)]))
    expect(playback.selectedId.value).toBe('second')
    const canceled = touchPoint(3, 250, 100)
    playback.touchStart(touchEvent([canceled], [canceled]))
    playback.touchCancel()
    playback.touchEnd(touchEvent([touchPoint(3, 100, 110)]))
    expect(playback.selectedId.value).toBe('second')
  })

  it.each(['first', 'second', 'both'] as const)(
    'ignores a stationary two-finger gesture when %s ends and accepts the next single-finger swipe',
    async (ending) => {
      await render()
      const first = touchPoint(1, 100, 100)
      const second = touchPoint(2, 250, 100)
      playback.touchStart(touchEvent([first], [first]))
      playback.touchStart(touchEvent([second], [first, second]))

      const lifted = ending === 'second' ? second : first
      const remaining = ending === 'second' ? first : second
      playback.touchEnd(
        ending === 'both' ? touchEvent([first, second]) : touchEvent([lifted], [remaining])
      )
      expect(playback.selectedId.value).toBe('first')
      if (ending !== 'both') playback.touchEnd(touchEvent([remaining]))
      expect(playback.selectedId.value).toBe('first')

      const next = touchPoint(3, 250, 100)
      playback.touchStart(touchEvent([next], [next]))
      playback.touchEnd(touchEvent([touchPoint(3, 100, 110)]))
      expect(playback.selectedId.value).toBe('second')
    }
  )
})
