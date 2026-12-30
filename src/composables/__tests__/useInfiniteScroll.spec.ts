import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, effectScope, h, KeepAlive, nextTick, ref, type Ref } from 'vue'
import { mount } from '@vue/test-utils'
import { useInfiniteScroll } from '../useInfiniteScroll'

class MockIntersectionObserver {
  static instances: MockIntersectionObserver[] = []

  callback: IntersectionObserverCallback
  observe = vi.fn<(target: Element) => void>()
  unobserve = vi.fn<(target: Element) => void>()
  disconnect = vi.fn<() => void>()
  queuedEntries: IntersectionObserverEntry[] = []
  takeRecords = vi.fn(() => this.queuedEntries.splice(0))

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback
    MockIntersectionObserver.instances.push(this)
  }

  trigger(entry: Partial<IntersectionObserverEntry> = {}) {
    this.triggerBatch([entry])
  }

  triggerBatch(entries: Partial<IntersectionObserverEntry>[]) {
    this.queueBatch(entries)
    this.deliverQueuedEntries()
  }

  queueBatch(entries: Partial<IntersectionObserverEntry>[]) {
    const payload = entries.map(
      (entry) =>
        ({
          isIntersecting: false,
          target: document.createElement('div'),
          ...entry,
        }) as IntersectionObserverEntry
    )

    this.queuedEntries.push(...payload)
  }

  deliverQueuedEntries() {
    const entries = this.queuedEntries.splice(0)
    if (entries.length > 0) {
      this.callback(entries, this as unknown as IntersectionObserver)
    }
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

function mountKeepAliveHost(
  loadMore: () => void | boolean | Promise<void | boolean>,
  enabled?: Ref<boolean>
) {
  const visible = ref(true)

  const CachedPage = defineComponent({
    setup() {
      const sentinel = ref<HTMLElement | null>(null)

      useInfiniteScroll(sentinel, loadMore, enabled === undefined ? {} : { enabled })

      return () => h('div', [h('div', { ref: sentinel, 'data-testid': 'sentinel' })])
    },
  })

  const Host = defineComponent({
    setup: () => () =>
      h(KeepAlive, null, { default: () => (visible.value ? h(CachedPage) : null) }),
  })

  return { wrapper: mount(Host), visible }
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

  it('does not recreate an observer through a retained start callback after unmount', async () => {
    const element = document.createElement('div')
    const sentinel = ref<HTMLElement | null>(element)
    const loadMore = vi.fn()
    const Host = defineComponent({
      setup: () => useInfiniteScroll(sentinel, loadMore),
      render: () => h('div'),
    })
    const wrapper = mount(Host)
    await nextTick()
    const startObserving = wrapper.vm.startObserving
    const observer = MockIntersectionObserver.instances[0]!

    wrapper.unmount()
    startObserving()

    expect(observer.disconnect).toHaveBeenCalledOnce()
    expect(MockIntersectionObserver.instances).toHaveLength(1)
    expect(wrapper.vm.isObserving).toBe(false)
    observer.trigger({ target: element, isIntersecting: true })
    expect(loadMore).not.toHaveBeenCalled()
  })

  it('does not read enabled again when an in-flight load settles after unmount', async () => {
    const pending = Promise.withResolvers<void | boolean>()
    const enabled = vi.fn(() => true)
    const loadMore = vi.fn(() => pending.promise)
    const wrapper = mountHost(loadMore, enabled)
    await nextTick()
    const observer = MockIntersectionObserver.instances[0]!
    const sentinel = wrapper.get('[data-testid="sentinel"]').element
    observer.trigger({ target: sentinel, isIntersecting: true })
    expect(loadMore).toHaveBeenCalledOnce()

    wrapper.unmount()
    enabled.mockClear()
    pending.resolve(true)
    await Promise.resolve()
    await Promise.resolve()

    expect(enabled).not.toHaveBeenCalled()
    expect(observer.observe).toHaveBeenCalledExactlyOnceWith(sentinel)
    expect(observer.disconnect).toHaveBeenCalledOnce()
  })

  it.each([false, true])(
    'does not restart a disposed owner scope from lifecycle hooks (stopped before mount: %s)',
    async (stopBeforeMount) => {
      const ownerScope = effectScope()
      const visible = ref(true)
      const sentinel = document.createElement('div')
      const loadMore = vi.fn()
      const CachedPage = defineComponent({
        setup() {
          ownerScope.run(() => useInfiniteScroll(() => sentinel, loadMore))
          if (stopBeforeMount) ownerScope.stop()
          return () => h('div')
        },
      })
      const Host = defineComponent({
        setup: () => () =>
          h(KeepAlive, null, { default: () => (visible.value ? h(CachedPage) : null) }),
      })
      const wrapper = mount(Host)

      try {
        await nextTick()
        if (!stopBeforeMount) {
          visible.value = false
          await nextTick()
          ownerScope.stop()
          visible.value = true
          await nextTick()
        }

        expect(MockIntersectionObserver.instances).toHaveLength(1)
        const observer = MockIntersectionObserver.instances[0]!
        expect(observer.disconnect).toHaveBeenCalledOnce()
        observer.trigger({ target: sentinel, isIntersecting: true })
        expect(loadMore).not.toHaveBeenCalled()
      } finally {
        ownerScope.stop()
        wrapper.unmount()
      }
    }
  )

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
    { firstVisible: true, lastVisible: false, expectedLoads: 0 },
    { firstVisible: false, lastVisible: true, expectedLoads: 1 },
  ])(
    '批量通知应以当前 sentinel 的最后状态决定分页（$firstVisible → $lastVisible）',
    async ({ firstVisible, lastVisible, expectedLoads }) => {
      const loadMore = vi.fn()
      const wrapper = mountHost(loadMore, true)
      await nextTick()

      const observer = MockIntersectionObserver.instances[0]!
      const sentinel = wrapper.get('[data-testid="sentinel"]').element
      const unrelatedTarget = document.createElement('div')

      observer.triggerBatch([
        { target: unrelatedTarget, isIntersecting: !lastVisible },
        { target: sentinel, isIntersecting: firstVisible },
        { target: unrelatedTarget, isIntersecting: !lastVisible },
        { target: sentinel, isIntersecting: lastVisible },
        { target: unrelatedTarget, isIntersecting: !lastVisible },
      ])
      await Promise.resolve()

      expect(loadMore).toHaveBeenCalledTimes(expectedLoads)
      wrapper.unmount()
    }
  )

  it('加载期间批量通知的最终状态离屏时不应重新观察并续页', async () => {
    const pendingLoad = Promise.withResolvers<void | boolean>()
    const loadMore = vi.fn(() => pendingLoad.promise)
    const wrapper = mountHost(loadMore, true)
    await nextTick()

    const observer = MockIntersectionObserver.instances[0]!
    const sentinel = wrapper.get('[data-testid="sentinel"]').element
    observer.trigger({ target: sentinel, isIntersecting: true })
    observer.triggerBatch([
      { target: sentinel, isIntersecting: true },
      { target: sentinel, isIntersecting: false },
    ])

    pendingLoad.resolve(true)
    await Promise.resolve()
    await Promise.resolve()

    expect(loadMore).toHaveBeenCalledOnce()
    expect(observer.observe).toHaveBeenCalledExactlyOnceWith(sentinel)
    expect(observer.unobserve).not.toHaveBeenCalled()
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

  it.each(['cancelled', 'rejected'] as const)(
    '同一次观察中的加载失败后不应自动重试（%s）',
    async (outcome) => {
      const pending = Promise.withResolvers<void | boolean>()
      const loadMore = vi.fn(() => pending.promise)
      const wrapper = mountHost(loadMore, true)
      await nextTick()

      const observer = MockIntersectionObserver.instances[0]!
      const sentinel = wrapper.get('[data-testid="sentinel"]').element
      observer.trigger({ isIntersecting: true, target: sentinel })

      if (outcome === 'cancelled') pending.resolve(false)
      else pending.reject(new Error('Load stopped'))
      await Promise.resolve()
      await Promise.resolve()

      expect(loadMore).toHaveBeenCalledOnce()
      expect(observer.observe).toHaveBeenCalledExactlyOnceWith(sentinel)
      expect(observer.unobserve).not.toHaveBeenCalled()
      wrapper.unmount()
    }
  )

  it('重新启用期间的可见回调不应被尚未结束的旧加载吞掉', async () => {
    const pending = Promise.withResolvers<void | boolean>()
    const loadMore = vi.fn(() => pending.promise)
    const enabled = ref(true)
    const wrapper = mountHost(loadMore, enabled)
    await nextTick()

    const observer = MockIntersectionObserver.instances[0]!
    const sentinel = wrapper.get('[data-testid="sentinel"]').element
    observer.trigger({ isIntersecting: true, target: sentinel })
    enabled.value = false
    await nextTick()
    enabled.value = true
    await nextTick()
    observer.trigger({ isIntersecting: true, target: sentinel })
    expect(loadMore).toHaveBeenCalledOnce()

    pending.resolve(false)
    await Promise.resolve()
    await Promise.resolve()

    expect(observer.observe).toHaveBeenCalledTimes(3)
    observer.trigger({ isIntersecting: true, target: sentinel })
    expect(loadMore).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it.each(['cancelled', 'rejected'] as const)(
    'KeepAlive 恢复时应在旧加载结束后恢复可见分页（%s）',
    async (outcome) => {
      const pending = Promise.withResolvers<void | boolean>()
      const loadMore = vi.fn(() => pending.promise)
      const { wrapper, visible } = mountKeepAliveHost(loadMore)
      await nextTick()

      const firstObserver = MockIntersectionObserver.instances[0]!
      const sentinel = wrapper.get('[data-testid="sentinel"]').element
      firstObserver.trigger({ isIntersecting: true, target: sentinel })
      visible.value = false
      await nextTick()
      visible.value = true
      await nextTick()

      const resumedObserver = MockIntersectionObserver.instances[1]!
      resumedObserver.trigger({ isIntersecting: true, target: sentinel })
      expect(loadMore).toHaveBeenCalledOnce()

      if (outcome === 'cancelled') pending.resolve(false)
      else pending.reject(new Error('Load stopped'))
      await Promise.resolve()
      await Promise.resolve()

      expect(resumedObserver.observe).toHaveBeenCalledTimes(2)
      expect(resumedObserver.unobserve).toHaveBeenCalledExactlyOnceWith(sentinel)
      resumedObserver.trigger({ isIntersecting: true, target: sentinel })
      expect(loadMore).toHaveBeenCalledTimes(2)
      wrapper.unmount()
    }
  )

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

  it('enabled 恢复后不应消费暂停前排队的可见通知', async () => {
    const loadMore = vi.fn(() => false)
    const enabled = ref(true)
    const wrapper = mountHost(loadMore, enabled)

    try {
      await nextTick()
      const observer = MockIntersectionObserver.instances[0]!
      const sentinel = wrapper.get('[data-testid="sentinel"]').element
      observer.queueBatch([{ target: sentinel, isIntersecting: true }])

      enabled.value = false
      await nextTick()
      enabled.value = true
      await nextTick()

      observer.deliverQueuedEntries()
      await Promise.resolve()
      expect(loadMore).not.toHaveBeenCalled()
      expect(MockIntersectionObserver.instances).toHaveLength(1)

      observer.trigger({ target: sentinel, isIntersecting: false })
      await Promise.resolve()
      expect(loadMore).not.toHaveBeenCalled()

      observer.trigger({ target: sentinel, isIntersecting: true })
      await Promise.resolve()
      expect(loadMore).toHaveBeenCalledOnce()
    } finally {
      wrapper.unmount()
    }
  })

  it('成功加载重新观察后不应消费旧观察周期排队的可见通知', async () => {
    const pending = Promise.withResolvers<void | boolean>()
    const loadMore = vi.fn(() => (loadMore.mock.calls.length === 1 ? pending.promise : false))
    const wrapper = mountHost(loadMore, true)

    try {
      await nextTick()
      const observer = MockIntersectionObserver.instances[0]!
      const sentinel = wrapper.get('[data-testid="sentinel"]').element
      observer.trigger({ target: sentinel, isIntersecting: true })
      observer.queueBatch([
        { target: sentinel, isIntersecting: false },
        { target: sentinel, isIntersecting: true },
      ])

      pending.resolve(true)
      await Promise.resolve()
      await Promise.resolve()
      expect(observer.observe).toHaveBeenCalledTimes(2)

      observer.deliverQueuedEntries()
      await Promise.resolve()
      expect(loadMore).toHaveBeenCalledOnce()

      observer.trigger({ target: sentinel, isIntersecting: false })
      await Promise.resolve()
      expect(loadMore).toHaveBeenCalledOnce()

      observer.trigger({ target: sentinel, isIntersecting: true })
      await Promise.resolve()
      expect(loadMore).toHaveBeenCalledTimes(2)
    } finally {
      wrapper.unmount()
    }
  })

  it('KeepAlive 页面激活后应重新观察原 sentinel 并恢复自动续页', async () => {
    const loadMore = vi.fn()
    const { wrapper, visible } = mountKeepAliveHost(loadMore)

    await nextTick()

    expect(MockIntersectionObserver.instances).toHaveLength(1)

    const firstObserver = MockIntersectionObserver.instances[0]!
    const sentinel = wrapper.get('[data-testid="sentinel"]').element
    expect(firstObserver.observe).toHaveBeenCalledWith(sentinel)

    visible.value = false
    await nextTick()

    expect(firstObserver.disconnect).toHaveBeenCalledOnce()

    visible.value = true
    await nextTick()

    expect(MockIntersectionObserver.instances).toHaveLength(2)

    const resumedObserver = MockIntersectionObserver.instances[1]!
    expect(resumedObserver.observe).toHaveBeenCalledWith(sentinel)

    resumedObserver.trigger({ isIntersecting: true, target: sentinel })
    await Promise.resolve()

    expect(loadMore).toHaveBeenCalledOnce()

    wrapper.unmount()
  })

  it('KeepAlive 页面恢复后应忽略旧 observer 对同一 sentinel 的迟到回调', async () => {
    const loadMore = vi.fn()
    const { wrapper, visible } = mountKeepAliveHost(loadMore)

    await nextTick()

    const firstObserver = MockIntersectionObserver.instances[0]!
    const sentinel = wrapper.get('[data-testid="sentinel"]').element

    visible.value = false
    await nextTick()
    visible.value = true
    await nextTick()

    const resumedObserver = MockIntersectionObserver.instances[1]!
    expect(firstObserver.disconnect).toHaveBeenCalledOnce()

    firstObserver.trigger({ isIntersecting: true, target: sentinel })
    await Promise.resolve()

    expect(loadMore).not.toHaveBeenCalled()
    expect(resumedObserver.observe).toHaveBeenCalledExactlyOnceWith(sentinel)

    resumedObserver.trigger({ isIntersecting: true, target: sentinel })
    await Promise.resolve()

    expect(loadMore).toHaveBeenCalledOnce()

    wrapper.unmount()
  })

  it('分页已暂停时停用 KeepAlive 也应丢弃旧 observer 的可见回调', async () => {
    const loadMore = vi.fn()
    const enabled = ref(true)
    const { wrapper, visible } = mountKeepAliveHost(loadMore, enabled)
    await nextTick()
    const firstObserver = MockIntersectionObserver.instances[0]!
    const sentinel = wrapper.get('[data-testid="sentinel"]').element

    enabled.value = false
    await nextTick()
    visible.value = false
    await nextTick()
    enabled.value = true
    visible.value = true
    await nextTick()

    firstObserver.trigger({ isIntersecting: true, target: sentinel })
    expect(loadMore).not.toHaveBeenCalled()
    expect(firstObserver.disconnect).toHaveBeenCalledOnce()
    const resumedObserver = MockIntersectionObserver.instances[1]!
    resumedObserver.trigger({ isIntersecting: true, target: sentinel })
    expect(loadMore).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('KeepAlive 停用期间 enabled 恢复时不应重建 observer', async () => {
    const loadMore = vi.fn()
    const enabled = ref(true)
    const { wrapper, visible } = mountKeepAliveHost(loadMore, enabled)

    await nextTick()

    const firstObserver = MockIntersectionObserver.instances[0]!
    const sentinel = wrapper.get('[data-testid="sentinel"]').element

    visible.value = false
    await nextTick()
    expect(firstObserver.disconnect).toHaveBeenCalledOnce()

    enabled.value = false
    await nextTick()
    enabled.value = true
    await nextTick()

    expect(MockIntersectionObserver.instances).toHaveLength(1)

    visible.value = true
    await nextTick()

    expect(MockIntersectionObserver.instances).toHaveLength(2)
    expect(MockIntersectionObserver.instances[1]!.observe).toHaveBeenCalledExactlyOnceWith(sentinel)

    wrapper.unmount()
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

  it('加载期间替换为可见的新 sentinel 后应重新触发分页', async () => {
    const pendingLoad = Promise.withResolvers<void | boolean>()
    const loadMore = vi.fn(() =>
      loadMore.mock.calls.length === 1 ? pendingLoad.promise : Promise.resolve(true)
    )
    const { wrapper, useSecondarySentinel } = mountSwitchingSentinelHost(loadMore, true)

    await nextTick()

    const observer = MockIntersectionObserver.instances[0]!
    const primarySentinel = wrapper.get('[data-testid="sentinel-primary"]').element
    observer.trigger({ isIntersecting: true, target: primarySentinel })
    expect(loadMore).toHaveBeenCalledTimes(1)

    useSecondarySentinel.value = true
    await nextTick()

    const secondarySentinel = wrapper.get('[data-testid="sentinel-secondary"]').element
    observer.trigger({ isIntersecting: true, target: secondarySentinel })
    expect(loadMore).toHaveBeenCalledTimes(1)

    pendingLoad.resolve(true)
    await Promise.resolve()
    await Promise.resolve()

    expect(observer.observe).toHaveBeenCalledTimes(3)
    expect(observer.observe).toHaveBeenLastCalledWith(secondarySentinel)

    observer.trigger({ isIntersecting: true, target: secondarySentinel })
    await Promise.resolve()

    expect(loadMore).toHaveBeenCalledTimes(2)

    wrapper.unmount()
  })
})
