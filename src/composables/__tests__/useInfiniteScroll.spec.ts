import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, KeepAlive, nextTick, ref, type Ref } from 'vue'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { useInfiniteScroll } from '../useInfiniteScroll'

enableAutoUnmount(afterEach)

class MockIntersectionObserver {
  static instances: MockIntersectionObserver[] = []

  callback: IntersectionObserverCallback
  observe = vi.fn<(target: Element) => void>()
  unobserve = vi.fn<(target: Element) => void>()
  disconnect = vi.fn<() => void>()

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback
    MockIntersectionObserver.instances.push(this)
  }

  trigger(entry: Partial<IntersectionObserverEntry> = {}) {
    this.triggerMany([entry])
  }

  triggerMany(entries: Partial<IntersectionObserverEntry>[]) {
    const payload = entries.map(
      (entry) =>
        ({
          isIntersecting: false,
          target: document.createElement('div'),
          ...entry,
        }) as IntersectionObserverEntry
    )

    this.callback(payload, this as unknown as IntersectionObserver)
  }
}

const originalIntersectionObserver = globalThis.IntersectionObserver

function mountHost(
  loadMore: () => void | boolean | Promise<void | boolean>,
  enabled?: boolean | Ref<boolean> | (() => boolean),
  sentinelAsGetter = false
) {
  const sentinel = ref<HTMLElement | null>(null)

  const Host = defineComponent({
    setup() {
      useInfiniteScroll(
        sentinelAsGetter ? () => sentinel.value : sentinel,
        loadMore,
        enabled === undefined ? {} : { enabled }
      )
      return () => h('div', [h('div', { ref: sentinel, 'data-testid': 'sentinel' })])
    },
  })

  return mount(Host)
}

function mountSwitchingSentinelHost(
  loadMore: () => void | boolean | Promise<void | boolean>,
  enabled?: boolean | Ref<boolean> | (() => boolean)
) {
  const primarySentinel = ref<HTMLElement | null>(null)
  const secondarySentinel = ref<HTMLElement | null>(null)
  const useSecondarySentinel = ref(false)

  const Host = defineComponent({
    setup() {
      useInfiniteScroll(
        () => (useSecondarySentinel.value ? secondarySentinel.value : primarySentinel.value),
        loadMore,
        enabled === undefined ? {} : { enabled }
      )

      return () =>
        h('div', [
          useSecondarySentinel.value
            ? h('div', {
                key: 'secondary-sentinel',
                ref: secondarySentinel,
                'data-testid': 'sentinel-secondary',
              })
            : h('div', {
                key: 'primary-sentinel',
                ref: primarySentinel,
                'data-testid': 'sentinel-primary',
              }),
        ])
    },
  })

  return {
    wrapper: mount(Host),
    useSecondarySentinel,
  }
}

describe('useInfiniteScroll', () => {
  beforeEach(() => {
    MockIntersectionObserver.instances = []
    globalThis.IntersectionObserver =
      MockIntersectionObserver as unknown as typeof IntersectionObserver
  })

  afterEach(() => {
    vi.clearAllMocks()
    if (originalIntersectionObserver) {
      globalThis.IntersectionObserver = originalIntersectionObserver
    } else {
      delete (globalThis as Partial<typeof globalThis>).IntersectionObserver
    }
  })

  it('enabled=true 时应创建 observer 并触发 loadMore', async () => {
    const loadMore = vi.fn()
    const wrapper = mountHost(loadMore, true)

    await nextTick()

    expect(MockIntersectionObserver.instances).toHaveLength(1)

    const observer = MockIntersectionObserver.instances[0]!
    const sentinel = wrapper.get('[data-testid="sentinel"]').element

    expect(observer.observe).toHaveBeenCalledWith(sentinel)

    observer.trigger({ isIntersecting: true, target: sentinel })
    await Promise.resolve()

    expect(loadMore).toHaveBeenCalledTimes(1)

    wrapper.unmount()
  })

  it.each([
    { changes: [true, false], shouldLoad: false },
    { changes: [false, true], shouldLoad: true },
  ])('同一回调包含多次相交状态变更时应采用最后状态：$changes', async ({ changes, shouldLoad }) => {
    const loadMore = vi.fn()
    const wrapper = mountHost(loadMore, true)
    await nextTick()

    const observer = MockIntersectionObserver.instances[0]!
    const sentinel = wrapper.get('[data-testid="sentinel"]').element

    observer.triggerMany(changes.map((isIntersecting) => ({ target: sentinel, isIntersecting })))
    await Promise.resolve()

    expect(loadMore).toHaveBeenCalledTimes(shouldLoad ? 1 : 0)
    wrapper.unmount()
  })

  it('enabled=false 时不应创建 observer', async () => {
    const loadMore = vi.fn()
    const wrapper = mountHost(loadMore, false)

    await nextTick()

    expect(MockIntersectionObserver.instances).toHaveLength(0)
    expect(loadMore).not.toHaveBeenCalled()

    wrapper.unmount()
  })

  it('应支持 Ref<boolean> 形式的 enabled 开关', async () => {
    const loadMore = vi.fn()
    const enabled = ref(false)
    const wrapper = mountHost(loadMore, enabled)

    await nextTick()
    expect(MockIntersectionObserver.instances).toHaveLength(0)

    enabled.value = true
    await nextTick()

    expect(MockIntersectionObserver.instances).toHaveLength(1)

    const observer = MockIntersectionObserver.instances[0]!
    const sentinel = wrapper.get('[data-testid="sentinel"]').element

    observer.trigger({ isIntersecting: true, target: sentinel })
    await Promise.resolve()

    expect(loadMore).toHaveBeenCalledTimes(1)

    enabled.value = false
    await nextTick()

    observer.trigger({ isIntersecting: true, target: sentinel })
    await Promise.resolve()

    expect(loadMore).toHaveBeenCalledTimes(1)
    expect(observer.unobserve).toHaveBeenCalledWith(sentinel)
    expect(observer.disconnect).not.toHaveBeenCalled()

    wrapper.unmount()
  })

  it('应支持 getter 形式的 enabled 开关', async () => {
    const loadMore = vi.fn()
    const enabled = ref(false)
    const wrapper = mountHost(loadMore, () => enabled.value)

    await nextTick()
    expect(MockIntersectionObserver.instances).toHaveLength(0)

    enabled.value = true
    await nextTick()

    expect(MockIntersectionObserver.instances).toHaveLength(1)

    const observer = MockIntersectionObserver.instances[0]!
    const sentinel = wrapper.get('[data-testid="sentinel"]').element

    observer.trigger({ isIntersecting: true, target: sentinel })
    await Promise.resolve()

    expect(loadMore).toHaveBeenCalledTimes(1)

    wrapper.unmount()
  })

  it('应支持 getter 形式的 sentinel 引用', async () => {
    const loadMore = vi.fn()
    const wrapper = mountHost(loadMore, true, true)

    await nextTick()
    expect(MockIntersectionObserver.instances).toHaveLength(1)

    const observer = MockIntersectionObserver.instances[0]!
    const sentinel = wrapper.get('[data-testid="sentinel"]').element

    observer.trigger({ isIntersecting: true, target: sentinel })
    await Promise.resolve()

    expect(loadMore).toHaveBeenCalledTimes(1)

    wrapper.unmount()
  })

  it('enabled 从 false 切换到 true 时不应重复 re-observe', async () => {
    const loadMore = vi.fn()
    const enabled = ref(false)
    const wrapper = mountHost(loadMore, enabled)

    await nextTick()
    expect(MockIntersectionObserver.instances).toHaveLength(0)

    enabled.value = true
    await nextTick()

    const observer = MockIntersectionObserver.instances[0]!
    const sentinel = wrapper.get('[data-testid="sentinel"]').element

    expect(observer.observe).toHaveBeenCalledTimes(1)
    expect(observer.observe).toHaveBeenCalledWith(sentinel)
    expect(observer.unobserve).not.toHaveBeenCalled()

    wrapper.unmount()
  })

  it('sentinel 持续可见时应只在成功加载后重新 arm observer', async () => {
    const loadMore = vi.fn(async () => true)
    const wrapper = mountHost(loadMore, true)

    await nextTick()

    const observer = MockIntersectionObserver.instances[0]!
    const sentinel = wrapper.get('[data-testid="sentinel"]').element

    observer.trigger({ isIntersecting: true, target: sentinel })
    await Promise.resolve()
    await Promise.resolve()

    expect(loadMore).toHaveBeenCalledTimes(1)
    expect(observer.disconnect).not.toHaveBeenCalled()
    expect(observer.unobserve).toHaveBeenCalledTimes(1)
    expect(observer.unobserve).toHaveBeenCalledWith(sentinel)
    expect(observer.observe).toHaveBeenCalledTimes(2)

    wrapper.unmount()
  })

  it('loadMore 进行中时不应重复触发', async () => {
    const pendingLoad: { resolve?: (value: void | boolean) => void } = {}
    const loadMore = vi.fn(
      () =>
        new Promise<void | boolean>((resolve) => {
          pendingLoad.resolve = resolve
        })
    )
    const wrapper = mountHost(loadMore, true)

    await nextTick()

    const observer = MockIntersectionObserver.instances[0]!
    const sentinel = wrapper.get('[data-testid="sentinel"]').element

    observer.trigger({ isIntersecting: true, target: sentinel })
    observer.trigger({ isIntersecting: true, target: sentinel })
    await Promise.resolve()

    expect(loadMore).toHaveBeenCalledTimes(1)

    pendingLoad.resolve?.(true)
    await Promise.resolve()
    await Promise.resolve()

    wrapper.unmount()
  })

  it('enabled 恢复时应复用已有 observer 实例', async () => {
    const loadMore = vi.fn()
    const enabled = ref(true)
    const wrapper = mountHost(loadMore, enabled)

    await nextTick()

    expect(MockIntersectionObserver.instances).toHaveLength(1)

    const observer = MockIntersectionObserver.instances[0]!
    const sentinel = wrapper.get('[data-testid="sentinel"]').element

    enabled.value = false
    await nextTick()
    enabled.value = true
    await nextTick()

    expect(MockIntersectionObserver.instances).toHaveLength(1)
    expect(observer.unobserve).toHaveBeenCalledWith(sentinel)
    expect(observer.observe).toHaveBeenCalledTimes(2)
    expect(observer.disconnect).not.toHaveBeenCalled()

    wrapper.unmount()
  })

  it.each(['success', 'no-more', 'failure'] as const)(
    'rearms a resumed visible sentinel after an earlier load ends with %s',
    async (outcome) => {
      const pending = Promise.withResolvers<boolean>()
      const loadMore = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue(false)
      const enabled = ref(true)
      const wrapper = mountHost(loadMore, enabled)
      await nextTick()
      const observer = MockIntersectionObserver.instances[0]!
      const sentinel = wrapper.get('[data-testid="sentinel"]').element
      observer.trigger({ target: sentinel, isIntersecting: true })

      enabled.value = false
      await nextTick()
      enabled.value = true
      await nextTick()
      observer.trigger({ target: sentinel, isIntersecting: true })
      expect(loadMore).toHaveBeenCalledOnce()
      expect(observer.observe).toHaveBeenCalledTimes(2)

      if (outcome === 'failure') pending.reject(new Error('Previous load failed'))
      else pending.resolve(outcome === 'success')
      await Promise.resolve()
      await Promise.resolve()

      expect(observer.observe).toHaveBeenCalledTimes(3)
      expect(observer.observe).toHaveBeenLastCalledWith(sentinel)
      observer.trigger({ target: sentinel, isIntersecting: true })
      await Promise.resolve()
      expect(loadMore).toHaveBeenCalledTimes(2)
      expect(observer.observe).toHaveBeenCalledTimes(3)
      wrapper.unmount()
    }
  )

  it('disabled observer is disconnected when its scope unmounts', async () => {
    const enabled = ref(true)
    const wrapper = mountHost(vi.fn(), enabled)

    await nextTick()

    const observer = MockIntersectionObserver.instances[0]!
    enabled.value = false
    await nextTick()
    expect(observer.disconnect).not.toHaveBeenCalled()

    wrapper.unmount()

    expect(observer.disconnect).toHaveBeenCalledOnce()
  })

  it.each(['enabled', 'sentinel', 'manual'] as const)(
    'does not resume cached observation after an inactive %s change until activation',
    async (change) => {
      const visible = ref(true)
      const enabled = ref(true)
      const sentinel = ref<HTMLElement | null>(null)
      const secondary = ref(false)
      const loadMore = vi.fn().mockResolvedValue(false)
      let controls!: ReturnType<typeof useInfiniteScroll>
      const list = defineComponent({
        setup() {
          controls = useInfiniteScroll(sentinel, loadMore, { enabled })
          return () => h('div', { key: String(secondary.value), ref: sentinel })
        },
      })
      const otherPage = defineComponent({ render: () => h('p', 'Other page') })
      const wrapper = mount(
        defineComponent({
          setup: () => () => h(KeepAlive, () => h(visible.value ? list : otherPage)),
        })
      )
      await nextTick()
      const observer = MockIntersectionObserver.instances[0]!
      const oldTarget = sentinel.value!

      visible.value = false
      await nextTick()
      expect(observer.disconnect).toHaveBeenCalledOnce()
      if (change === 'enabled') {
        enabled.value = false
        await nextTick()
        enabled.value = true
      } else if (change === 'sentinel') {
        secondary.value = true
      } else {
        controls.startObserving()
      }
      await nextTick()

      expect(MockIntersectionObserver.instances).toHaveLength(1)
      expect(controls.isObserving.value).toBe(false)
      observer.trigger({ target: oldTarget, isIntersecting: true })
      await Promise.resolve()
      expect(loadMore).not.toHaveBeenCalled()

      visible.value = true
      await nextTick()
      const resumed = MockIntersectionObserver.instances[1]!
      expect(resumed.observe).toHaveBeenCalledExactlyOnceWith(sentinel.value)
      expect(controls.isObserving.value).toBe(true)
      resumed.trigger({ target: sentinel.value!, isIntersecting: true })
      await Promise.resolve()
      expect(loadMore).toHaveBeenCalledOnce()

      enabled.value = false
      await nextTick()
      expect(controls.isObserving.value).toBe(false)
      wrapper.unmount()
    }
  )

  it('does not recreate an observer through retained controls after disposal', async () => {
    const sentinel = document.createElement('div')
    let controls!: ReturnType<typeof useInfiniteScroll>
    const wrapper = mount(
      defineComponent({
        setup() {
          controls = useInfiniteScroll(() => sentinel, vi.fn())
          return () => h('div')
        },
      })
    )
    await nextTick()
    wrapper.unmount()
    controls.startObserving()

    expect(MockIntersectionObserver.instances).toHaveLength(1)
    expect(controls.isObserving.value).toBe(false)
  })

  it('sentinel 变更时应复用 observer 并忽略旧节点回调', async () => {
    const loadMore = vi.fn()
    const { wrapper, useSecondarySentinel } = mountSwitchingSentinelHost(loadMore, true)

    await nextTick()

    expect(MockIntersectionObserver.instances).toHaveLength(1)

    const observer = MockIntersectionObserver.instances[0]!
    const primarySentinel = wrapper.get('[data-testid="sentinel-primary"]').element

    useSecondarySentinel.value = true
    await nextTick()

    const secondarySentinel = wrapper.get('[data-testid="sentinel-secondary"]').element

    expect(observer.unobserve).toHaveBeenCalledWith(primarySentinel)
    expect(observer.observe).toHaveBeenLastCalledWith(secondarySentinel)
    expect(observer.disconnect).not.toHaveBeenCalled()

    observer.trigger({ isIntersecting: true, target: primarySentinel })
    await Promise.resolve()
    expect(loadMore).not.toHaveBeenCalled()

    observer.trigger({ isIntersecting: true, target: secondarySentinel })
    await Promise.resolve()
    expect(loadMore).toHaveBeenCalledTimes(1)

    wrapper.unmount()
  })

  it.each(['success', 'no-more', 'failure'] as const)(
    '旧节点加载以 %s 结束后应重新观察加载期间已可见的新节点',
    async (outcome) => {
      const pendingLoad = Promise.withResolvers<boolean>()
      const loadMore = vi.fn().mockReturnValueOnce(pendingLoad.promise).mockResolvedValue(false)
      const { wrapper, useSecondarySentinel } = mountSwitchingSentinelHost(loadMore, true)
      await nextTick()

      const observer = MockIntersectionObserver.instances[0]!
      const primarySentinel = wrapper.get('[data-testid="sentinel-primary"]').element
      observer.trigger({ isIntersecting: true, target: primarySentinel })

      useSecondarySentinel.value = true
      await nextTick()
      const secondarySentinel = wrapper.get('[data-testid="sentinel-secondary"]').element
      observer.trigger({ isIntersecting: true, target: secondarySentinel })
      expect(loadMore).toHaveBeenCalledTimes(1)

      if (outcome === 'failure') pendingLoad.reject(new Error('Previous list failed'))
      else pendingLoad.resolve(outcome === 'success')
      await Promise.resolve()
      await Promise.resolve()

      expect(observer.observe).toHaveBeenCalledTimes(3)
      expect(observer.observe).toHaveBeenLastCalledWith(secondarySentinel)
      observer.trigger({ isIntersecting: true, target: secondarySentinel })
      await Promise.resolve()
      expect(loadMore).toHaveBeenCalledTimes(2)

      wrapper.unmount()
    }
  )

  it('新节点在旧加载完成前移出视口时不应重新观察或加载', async () => {
    const pendingLoad = Promise.withResolvers<boolean>()
    const loadMore = vi.fn().mockReturnValueOnce(pendingLoad.promise).mockResolvedValue(false)
    const { wrapper, useSecondarySentinel } = mountSwitchingSentinelHost(loadMore, true)
    await nextTick()

    const observer = MockIntersectionObserver.instances[0]!
    const primarySentinel = wrapper.get('[data-testid="sentinel-primary"]').element
    observer.trigger({ isIntersecting: true, target: primarySentinel })
    useSecondarySentinel.value = true
    await nextTick()
    const secondarySentinel = wrapper.get('[data-testid="sentinel-secondary"]').element
    observer.trigger({ isIntersecting: true, target: secondarySentinel })
    observer.trigger({ isIntersecting: false, target: secondarySentinel })
    pendingLoad.resolve(true)
    await Promise.resolve()
    await Promise.resolve()

    expect(observer.observe).toHaveBeenCalledTimes(2)
    expect(loadMore).toHaveBeenCalledTimes(1)

    wrapper.unmount()
  })

  it.each(['disable', 'unmount'] as const)(
    '切换节点后发生 %s 时不应在旧加载结束后重新观察',
    async (action) => {
      const pendingLoad = Promise.withResolvers<boolean>()
      const loadMore = vi.fn().mockReturnValueOnce(pendingLoad.promise).mockResolvedValue(false)
      const enabled = ref(true)
      const { wrapper, useSecondarySentinel } = mountSwitchingSentinelHost(loadMore, enabled)
      await nextTick()

      const observer = MockIntersectionObserver.instances[0]!
      const primarySentinel = wrapper.get('[data-testid="sentinel-primary"]').element
      observer.trigger({ isIntersecting: true, target: primarySentinel })
      useSecondarySentinel.value = true
      await nextTick()
      const secondarySentinel = wrapper.get('[data-testid="sentinel-secondary"]').element
      observer.trigger({ isIntersecting: true, target: secondarySentinel })

      if (action === 'disable') {
        enabled.value = false
        await nextTick()
      } else {
        wrapper.unmount()
      }
      pendingLoad.resolve(true)
      await Promise.resolve()
      await Promise.resolve()

      expect(observer.observe).toHaveBeenCalledTimes(2)
      expect(loadMore).toHaveBeenCalledTimes(1)

      if (action === 'disable') wrapper.unmount()
    }
  )

  it('同一节点的加载失败后不应自动重试', async () => {
    const loadMore = vi.fn().mockRejectedValue(new Error('List failed'))
    const wrapper = mountHost(loadMore, true)
    await nextTick()

    const observer = MockIntersectionObserver.instances[0]!
    const sentinel = wrapper.get('[data-testid="sentinel"]').element
    observer.trigger({ isIntersecting: true, target: sentinel })
    await Promise.resolve()
    await Promise.resolve()

    expect(observer.observe).toHaveBeenCalledTimes(1)
    expect(loadMore).toHaveBeenCalledTimes(1)

    wrapper.unmount()
  })

  it.each([false, true])('observer 重建后应忽略旧加载与过期回调（%s）', async (staleEntry) => {
    const pendingLoad = Promise.withResolvers<boolean>()
    const loadMore = vi.fn().mockReturnValueOnce(pendingLoad.promise).mockResolvedValue(false)
    const sentinel = ref<HTMLElement | null>(null)
    let controls!: ReturnType<typeof useInfiniteScroll>
    const wrapper = mount(
      defineComponent({
        setup() {
          controls = useInfiniteScroll(sentinel, loadMore)
          return () => h('div', { ref: sentinel })
        },
      })
    )
    await nextTick()

    const observer = MockIntersectionObserver.instances[0]!
    observer.trigger({ isIntersecting: true, target: wrapper.element })
    controls.stopObserving()
    controls.startObserving()
    const nextObserver = MockIntersectionObserver.instances[1]!
    nextObserver.trigger({ isIntersecting: true, target: wrapper.element })
    expect(loadMore).toHaveBeenCalledTimes(1)
    if (staleEntry) observer.trigger({ isIntersecting: false, target: wrapper.element })

    pendingLoad.reject(new Error('Previous observation failed'))
    await Promise.resolve()
    await Promise.resolve()

    expect(observer.disconnect).toHaveBeenCalledOnce()
    expect(observer.observe).toHaveBeenCalledTimes(1)
    expect(nextObserver.observe).toHaveBeenCalledTimes(2)
    nextObserver.trigger({ isIntersecting: true, target: wrapper.element })
    await Promise.resolve()
    expect(loadMore).toHaveBeenCalledTimes(2)

    wrapper.unmount()
  })
})
