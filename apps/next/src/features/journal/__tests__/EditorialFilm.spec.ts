import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import EditorialFilm from '../editions/EditorialFilm.vue'
import type { JournalPost } from '../models'
import { createJournalTestI18n } from './journalTestI18n'
import { nextTick, ref } from 'vue'
import { chapterKey, type ChapterContext } from '../editions/chapterContext'

vi.mock('@/utils/modernAPIs', () => ({
  createResizeObserver: () => ({ observe: vi.fn(), disconnect: vi.fn() }),
  createVisibilityObserver: (
    onChange: (entries: Pick<IntersectionObserverEntry, 'isIntersecting'>[]) => void
  ) => ({
    observe: () => onChange([{ isIntersecting: true }]),
    disconnect: vi.fn(),
  }),
}))

const posts: JournalPost[] = ['first', 'second', 'third'].map((id) => ({
  id,
  title: id,
  text: '',
  author: 'Photo author',
  authorId: null,
  image: `/journal/${id}.webp`,
  avatar: '',
  platform: 'official',
  type: '图片',
  time: '',
  likes: null,
  tags: [],
}))
let wrapper: VueWrapper | undefined
const originalScrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTo')

beforeEach(() => {
  document.body.dataset['motion'] = 'reduced'
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this.classList.contains('film-track') ? 500 : 0
  })
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this.classList.contains('film-track') ? 972 : 0
  })
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this.classList.contains('film-frame') ? 300 : 0
  })
  vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    if (!this.classList.contains('film-frame')) return 0
    return [...this.parentElement!.children].indexOf(this) * 320 + 16
  })
  vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
    configurable: true,
    value(this: HTMLElement, options: ScrollToOptions | number) {
      const requested = typeof options === 'number' ? options : (options.left ?? 0)
      this.scrollLeft = Math.max(0, Math.min(this.scrollWidth - this.clientWidth, requested))
    },
  })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.restoreAllMocks()
  if (originalScrollTo) Object.defineProperty(HTMLElement.prototype, 'scrollTo', originalScrollTo)
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo')
  delete document.body.dataset['motion']
  vi.unstubAllGlobals()
})

describe('EditorialFilm entering the reading viewport', () => {
  let sectionTop: number
  let sectionHeight: number

  async function layout() {
    vi.stubGlobal('innerHeight', 900)
    vi.stubGlobal('scrollY', 1000)
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    sectionTop = 280
    sectionHeight = 778
    const film = await renderFilm()
    const track = film.get<HTMLElement>('.film-track').element
    const box = (top: number, height: number) =>
      ({ top, bottom: top + height, height, left: 100, right: 600, width: 500 }) as DOMRect
    vi.spyOn(film.element, 'getBoundingClientRect').mockImplementation(() =>
      box(sectionTop, sectionHeight)
    )
    vi.spyOn(track, 'getBoundingClientRect').mockImplementation(() =>
      box(sectionTop + 80, sectionHeight - 160)
    )
    vi.spyOn(film.get('.film-heading').element, 'getBoundingClientRect').mockImplementation(() =>
      box(sectionTop + 18, 52)
    )
    vi.spyOn(film.get('.film-position').element, 'getBoundingClientRect').mockImplementation(() =>
      box(sectionTop + sectionHeight - 62, 44)
    )
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation((options) => {
      sectionTop -= (options as ScrollToOptions).top! - window.scrollY
    })
    const wheel = (deltaY = 120, clientX = 350) => {
      const event = new WheelEvent('wheel', {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY: Math.max(180, Math.min(700, sectionTop + 300)),
        deltaY,
      })
      track.dispatchEvent(event)
      return event
    }
    return { film, track, scroll, wheel }
  }

  it('keeps scrolling the page while the bottom information is still below the viewport', async () => {
    const { track, scroll, wheel } = await layout()
    expect(wheel().defaultPrevented).toBe(false)
    expect(track.scrollLeft).toBe(0)
    expect(scroll).not.toHaveBeenCalled()
  })

  it('finishes entering the panel before consuming the next gesture horizontally', async () => {
    const { track, scroll, wheel } = await layout()
    sectionTop = 100
    sectionHeight = 900
    expect(wheel().defaultPrevented).toBe(true)
    expect(scroll).toHaveBeenCalledWith({ top: 1100, behavior: 'instant' })
    expect(sectionTop).toBe(0)
    expect(track.scrollLeft).toBe(0)
    expect(wheel().defaultPrevented).toBe(true)
    expect(track.scrollLeft).toBe(120)
  })

  it('releases at the first and last image and when the pointer uses the edge', async () => {
    const { track, wheel } = await layout()
    sectionTop = 0
    expect(wheel(-120).defaultPrevented).toBe(false)
    expect(wheel(120, 110).defaultPrevented).toBe(false)
    track.scrollLeft = track.scrollWidth - track.clientWidth
    expect(wheel().defaultPrevented).toBe(false)
  })

  it('never captures vertical browsing when a short viewport cannot display the panel', async () => {
    const { track, scroll, wheel } = await layout()
    vi.stubGlobal('innerHeight', 400)
    sectionTop = 40
    sectionHeight = 432
    expect(wheel().defaultPrevented).toBe(false)
    expect(track.scrollLeft).toBe(0)
    expect(scroll).not.toHaveBeenCalled()
  })

  it('aligns when returning from below without wrapping at the first image', async () => {
    const { track, scroll, wheel } = await layout()
    sectionHeight = 900
    sectionTop = -100
    track.scrollLeft = 200
    expect(wheel(-120).defaultPrevented).toBe(true)
    expect(scroll).toHaveBeenCalledWith({ top: 900, behavior: 'instant' })
    expect(track.scrollLeft).toBe(200)
    expect(wheel(-120).defaultPrevented).toBe(true)
    expect(track.scrollLeft).toBe(80)
  })
})

async function renderFilm(chapter?: ChapterContext) {
  wrapper = mount(EditorialFilm, {
    attachTo: document.body,
    props: { posts },
    global: {
      provide: chapter ? { [chapterKey as symbol]: chapter } : {},
      plugins: [createJournalTestI18n('en')],
      stubs: { JournalImage: true, JournalIcon: true },
    },
  })
  await flushPromises()
  return wrapper
}

describe.each([false, true])('EditorialFilm pointer gestures (chapter %s)', (chapterEnabled) => {
  async function renderPointerFilm() {
    const chapter: ChapterContext = {
      enabled: ref(chapterEnabled),
      height: ref(700),
      progress: ref(0),
      travel: ref(0),
      seek: vi.fn(),
    }
    const film = await renderFilm(chapter)
    const track = film.get<HTMLElement>('.film-track').element
    const captured = new Set<number>()
    const capture = vi.fn((id: number) => captured.add(id))
    const release = vi.fn((id: number) => captured.delete(id))
    Object.defineProperties(track, {
      setPointerCapture: { configurable: true, value: capture },
      hasPointerCapture: { configurable: true, value: (id: number) => captured.has(id) },
      releasePointerCapture: { configurable: true, value: release },
    })
    track.scrollLeft = 160
    return { track, chapter, capture, release, captured }
  }

  function pointer(target: EventTarget, type: string, options: PointerEventInit = {}) {
    const event = new PointerEvent(type, {
      bubbles: type !== 'pointerleave',
      cancelable: type !== 'pointerleave',
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      buttons: 1,
      clientX: 300,
      clientY: 100,
      ...options,
    })
    target.dispatchEvent(event)
    return event
  }

  it.each([
    ['mouse', false],
    ['mouse', true],
    ['pen', false],
    ['pen', true],
  ] as const)(
    'keeps the original %s pointer in charge (dragging %s)',
    async (pointerType, started) => {
      const { track, chapter, capture, release } = await renderPointerFilm()
      const originalPointer = { pointerType, isPrimary: true }
      pointer(track, 'pointerdown', originalPointer)
      pointer(track, 'pointermove', { ...originalPointer, clientX: started ? 260 : 305 })
      await nextTick()

      const otherPointer = {
        pointerId: 2,
        pointerType: pointerType === 'pen' ? 'mouse' : 'pen',
        isPrimary: true,
      }
      pointer(track, 'pointerdown', { ...otherPointer, clientX: 400 })
      const otherMove = pointer(track, 'pointermove', { ...otherPointer, clientX: 350 })
      pointer(track, 'pointerup', { ...otherPointer, clientX: 350, buttons: 0 })
      await nextTick()

      expect.soft(track.scrollLeft).toBe(started ? 200 : 160)
      expect.soft(track.classList.contains('is-dragging')).toBe(started)
      expect.soft(otherMove.defaultPrevented).toBe(false)
      expect.soft(capture).toHaveBeenCalledTimes(started ? 1 : 0)
      expect.soft(release).not.toHaveBeenCalled()

      const move = pointer(track, 'pointermove', { ...originalPointer, clientX: 200 })
      await nextTick()
      expect.soft(track.scrollLeft).toBe(260)
      expect.soft(track.classList.contains('is-dragging')).toBe(true)
      expect.soft(move.defaultPrevented).toBe(true)
      expect.soft(capture).toHaveBeenCalledExactlyOnceWith(1)
      expect
        .soft(vi.mocked(chapter.seek).mock.calls)
        .toEqual(chapterEnabled ? (started ? [[200 / 472], [260 / 472]] : [[260 / 472]]) : [])

      pointer(track, 'pointerup', { ...originalPointer, clientX: 200, buttons: 0 })
      await nextTick()
      expect(track.classList.contains('is-dragging')).toBe(false)
      expect(release).toHaveBeenCalledExactlyOnceWith(1)
    }
  )

  it('discards a pending press after leaving before a later outside press returns', async () => {
    const { track, chapter, capture } = await renderPointerFilm()
    pointer(track, 'pointerdown')
    pointer(track, 'pointermove', { clientX: 305 })
    expect(track.scrollLeft).toBe(160)
    expect(capture).not.toHaveBeenCalled()

    pointer(track, 'pointerleave', { clientX: 306 })
    pointer(document.body, 'pointerup', { clientX: 340, buttons: 0 })
    pointer(document.body, 'pointerdown', { clientX: 340 })
    const move = pointer(track, 'pointermove', { clientX: 250 })
    await nextTick()

    expect.soft(track.scrollLeft).toBe(160)
    expect.soft(track.classList.contains('is-dragging')).toBe(false)
    expect.soft(capture).not.toHaveBeenCalled()
    expect.soft(chapter.seek).not.toHaveBeenCalled()
    expect.soft(move.defaultPrevented).toBe(false)

    pointer(track, 'pointerdown')
    pointer(track, 'pointermove', { clientX: 270 })
    await nextTick()
    expect(track.scrollLeft).toBe(190)
    expect(track.classList.contains('is-dragging')).toBe(true)
    expect(capture).toHaveBeenCalledExactlyOnceWith(1)
  })

  it.each([false, true])(
    'ends the primary press while another button remains held (dragging %s)',
    async (started) => {
      const { track, chapter, capture, release } = await renderPointerFilm()
      pointer(track, 'pointerdown')
      pointer(track, 'pointermove', {
        button: 2,
        buttons: 3,
        clientX: started ? 260 : 305,
      })
      await nextTick()
      expect(track.scrollLeft).toBe(started ? 200 : 160)
      expect(track.classList.contains('is-dragging')).toBe(started)

      const end = pointer(track, 'pointermove', { buttons: 2, clientX: 220 })
      await nextTick()
      expect.soft(track.classList.contains('is-dragging')).toBe(false)
      expect.soft(end.defaultPrevented).toBe(false)
      expect.soft(capture).toHaveBeenCalledTimes(started ? 1 : 0)
      expect.soft(release).toHaveBeenCalledTimes(started ? 1 : 0)

      const endedLeft = track.scrollLeft
      const seekCount = vi.mocked(chapter.seek).mock.calls.length
      pointer(track, 'pointermove', { buttons: 2, clientX: 200 })
      pointer(track, 'pointerup', { button: 2, buttons: 0 })
      expect.soft(track.scrollLeft).toBe(endedLeft)
      expect.soft(chapter.seek).toHaveBeenCalledTimes(seekCount)

      pointer(track, 'pointerdown')
      pointer(track, 'pointermove', { clientX: 270 })
      await nextTick()
      expect(track.scrollLeft).toBe(endedLeft + 30)
      expect(track.classList.contains('is-dragging')).toBe(true)
      expect(capture).toHaveBeenCalledTimes(started ? 2 : 1)
    }
  )

  it.each(['pointerup', 'pointercancel', 'lostpointercapture'])(
    'keeps a pen drag after its photo transfers capture until %s',
    async (end) => {
      const { track, chapter, capture, release, captured } = await renderPointerFilm()
      const photo = track.querySelector('.film-photo')!
      pointer(photo, 'pointerdown', { pointerType: 'pen' })
      pointer(photo, 'pointermove', { pointerType: 'pen', clientX: 260 })
      await nextTick()
      expect(track.scrollLeft).toBe(200)
      expect(track.classList.contains('is-dragging')).toBe(true)
      expect(capture).toHaveBeenCalledExactlyOnceWith(1)

      pointer(photo, 'lostpointercapture', { pointerType: 'pen', clientX: 260 })
      const move = pointer(track, 'pointermove', { pointerType: 'pen', clientX: 200 })
      await nextTick()
      expect.soft(track.scrollLeft).toBe(260)
      expect.soft(track.classList.contains('is-dragging')).toBe(true)
      expect.soft(move.defaultPrevented).toBe(true)
      expect.soft(release).not.toHaveBeenCalled()
      expect
        .soft(vi.mocked(chapter.seek).mock.calls)
        .toEqual(chapterEnabled ? [[200 / 472], [260 / 472]] : [])

      if (end === 'lostpointercapture') captured.delete(1)
      pointer(end === 'lostpointercapture' ? track : photo, end, {
        pointerType: 'pen',
        clientX: 200,
        buttons: 0,
      })
      await nextTick()
      expect(track.classList.contains('is-dragging')).toBe(false)
      expect(release).toHaveBeenCalledTimes(end === 'lostpointercapture' ? 0 : 1)
      const endedLeft = track.scrollLeft
      const endedSeeks = vi.mocked(chapter.seek).mock.calls.length
      const laterMove = pointer(track, 'pointermove', { pointerType: 'pen', clientX: 150 })
      expect(track.scrollLeft).toBe(endedLeft)
      expect(chapter.seek).toHaveBeenCalledTimes(endedSeeks)
      expect(laterMove.defaultPrevented).toBe(false)
    }
  )

  it('retains an ordinary captured drag while its pointer leaves the track', async () => {
    const { track, chapter, capture, release } = await renderPointerFilm()
    pointer(track, 'pointerdown')
    pointer(track, 'pointerleave', { pointerId: 2 })
    pointer(track, 'pointermove', { clientX: 260 })
    await nextTick()
    expect(track.scrollLeft).toBe(200)
    expect(track.classList.contains('is-dragging')).toBe(true)
    expect(capture).toHaveBeenCalledExactlyOnceWith(1)

    pointer(track, 'pointerleave', { clientX: 240 })
    expect(release).not.toHaveBeenCalled()
    const move = pointer(track, 'pointermove', { clientX: 200 })
    await nextTick()
    expect(track.scrollLeft).toBe(260)
    expect(track.classList.contains('is-dragging')).toBe(true)
    expect(move.defaultPrevented).toBe(true)
    expect(vi.mocked(chapter.seek).mock.calls).toEqual(
      chapterEnabled ? [[200 / 472], [260 / 472]] : []
    )

    pointer(track, 'pointerup', { clientX: 200, buttons: 0 })
    await nextTick()
    expect(track.classList.contains('is-dragging')).toBe(false)
    expect(release).toHaveBeenCalledExactlyOnceWith(1)
    const endedLeft = track.scrollLeft
    pointer(track, 'pointermove', { clientX: 150 })
    expect(track.scrollLeft).toBe(endedLeft)
  })
})

describe('EditorialFilm without visibility or animation-frame notifications', () => {
  it('follows the chapter timeline without consuming wheel gestures and retains keyboard navigation', async () => {
    const progress = ref(0)
    const chapter: ChapterContext = {
      enabled: ref(true),
      height: ref(700),
      progress,
      travel: ref(0),
      seek: vi.fn(),
    }
    const film = await renderFilm(chapter)
    const track = film.get<HTMLElement>('.film-track')
    expect(chapter.travel.value).toBe(472)
    progress.value = 0.5
    await nextTick()
    expect(track.element.scrollLeft).toBe(236)
    progress.value = 1
    await nextTick()
    expect(track.element.scrollLeft).toBe(472)
    progress.value = 0
    await nextTick()
    expect(track.element.scrollLeft).toBe(0)
    track.element.scrollLeft = 80
    await track.trigger('scroll')
    expect(chapter.seek).not.toHaveBeenCalled()
    const wheel = new WheelEvent('wheel', { deltaY: 120, cancelable: true, bubbles: true })
    track.element.dispatchEvent(wheel)
    expect(wheel.defaultPrevented).toBe(false)
    await track.trigger('keydown', { key: 'End' })
    expect(chapter.seek).toHaveBeenCalled()
    expect(document.activeElement).toBe(film.findAll('.film-photo')[2]!.element)
  })
  it('enables reduced-motion browsing as soon as the album is mounted', async () => {
    const film = await renderFilm()
    expect(film.get('.film-heading button:last-child').attributes('disabled')).toBeUndefined()
    expect(film.get('.film-position input').attributes('disabled')).toBeUndefined()
    expect(film.get('.film-position input').element).toHaveProperty('value', '0')
    expect(window.requestAnimationFrame).not.toHaveBeenCalled()
  })

  it('keeps keyboard focus and progress accurate at both ends and when scrubbing', async () => {
    const film = await renderFilm()
    const track = film.get('.film-track')
    const photos = film.findAll('.film-photo')
    const progress = film.get<HTMLInputElement>('.film-position input')
    await track.trigger('keydown', { key: 'End' })
    expect(document.activeElement).toBe(photos[2]!.element)
    expect(progress.element.value).toBe('1000')
    await photos[2]!.trigger('keydown', { key: 'Home' })
    expect(document.activeElement).toBe(photos[0]!.element)
    expect(progress.element.value).toBe('0')
    await progress.setValue('500')
    expect(track.element.scrollLeft).toBe(236)
    expect(progress.element.value).toBe('500')
    expect(window.requestAnimationFrame).not.toHaveBeenCalled()
  })

  it('refreshes the current image and controls when a hidden album returns with fewer photos', async () => {
    let hidden = false
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
    const film = await renderFilm()
    const track = film.get<HTMLElement>('.film-track')
    const progress = film.get<HTMLInputElement>('.film-position input')
    let scrollWidth = 972
    vi.spyOn(track.element, 'scrollWidth', 'get').mockImplementation(() => scrollWidth)
    await track.trigger('keydown', { key: 'End' })
    expect(film.get('.film-counter b').text()).toBe('03')
    expect(progress.element.value).toBe('1000')

    hidden = true
    document.dispatchEvent(new Event('visibilitychange'))
    scrollWidth = 500
    track.element.scrollLeft = 0
    const remaining = { ...posts[0]!, author: 'Remaining photo author' }
    await film.setProps({ posts: [remaining] })
    await flushPromises()
    await track.trigger('scroll')
    expect(film.get('.film-counter b').text()).toBe('03')

    hidden = false
    document.dispatchEvent(new Event('visibilitychange'))
    await nextTick()

    expect.soft(film.get('.film-counter b').text()).toBe('01')
    expect.soft(film.get('.film-counter span').text()).toBe('/ 01')
    expect.soft(film.get('.film-current-author').text()).toBe(remaining.author)
    expect
      .soft(
        film
          .findAll('.film-frame.is-current .film-photo')
          .map((photo) => photo.attributes('data-open'))
      )
      .toEqual([remaining.id])
    expect.soft(progress.element.value).toBe('0')
    expect.soft(progress.element.disabled).toBe(true)
    expect
      .soft(
        film
          .findAll<HTMLButtonElement>('.film-heading button')
          .map((button) => button.element.disabled)
      )
      .toEqual([true, true])
    expect(window.requestAnimationFrame).not.toHaveBeenCalled()
  })

  it('stops refreshing the film viewport after unmount', async () => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    const film = await renderFilm()
    const setViewportStyle = vi.spyOn(
      film.get<HTMLElement>('.editorial-film').element.style,
      'setProperty'
    )
    film.unmount()
    wrapper = undefined
    setViewportStyle.mockClear()

    document.dispatchEvent(new Event('visibilitychange'))
    await nextTick()

    expect(setViewportStyle).not.toHaveBeenCalled()
    expect(window.requestAnimationFrame).not.toHaveBeenCalled()
  })
})
