import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, KeepAlive, nextTick, ref, type Ref } from 'vue'
import { mount } from '@vue/test-utils'
import { useInfiniteScroll } from '../useInfiniteScroll'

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
    const payload = {
      isIntersecting: false,
      target: document.createElement('div'),
      ...entry,
    } as IntersectionObserverEntry

    this.callback([payload], this as unknown as IntersectionObserver)
  }
}

const originalIntersectionObserver = globalThis.IntersectionObserver

function mountHost(
  loadMore: () => void | boolean | Promise<void | boolean>,
  enabled?: boolean | Ref<boolean> | (() => boolean),
  sentinelAsGetter = false,
  visible?: Ref<boolean>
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

  if (!visible) return mount(Host)
  return mount(
    defineComponent({
      setup: () => () => h(KeepAlive, null, { default: () => (visible.value ? h(Host) : null) }),
    })
  )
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

  it('返回缓存页无需等待上次翻页完成，旧请求也不能解锁新的翻页', async () => {
    const previous = Promise.withResolvers<boolean>()
    const current = Promise.withResolvers<boolean>()
    const loadMore = vi
      .fn<() => Promise<boolean>>()
      .mockReturnValueOnce(previous.promise)
      .mockReturnValueOnce(current.promise)
    const visible = ref(true)
    const wrapper = mountHost(loadMore, true, false, visible)
    await nextTick()
    const entry = { isIntersecting: true, target: wrapper.get('[data-testid="sentinel"]').element }
    const first = MockIntersectionObserver.instances[0]!
    first.trigger(entry)
    expect(loadMore).toHaveBeenCalledTimes(1)
    visible.value = false
    await nextTick()
    visible.value = true
    await nextTick()

    const second = MockIntersectionObserver.instances[1]!
    second.trigger(entry)
    expect(loadMore).toHaveBeenCalledTimes(2)
    previous.resolve(true)
    await Promise.resolve()
    expect(second.observe).toHaveBeenCalledTimes(1)
    second.trigger(entry)
    expect(loadMore).toHaveBeenCalledTimes(2)
    current.resolve(true)
    await Promise.resolve()
    expect(second.observe).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('停用已暂停的观察器后，启用开关和迟到的回调都不能触发分页', async () => {
    const loadMore = vi.fn()
    const visible = ref(true)
    const enabled = ref(true)
    const wrapper = mountHost(loadMore, enabled, false, visible)
    await nextTick()
    const first = MockIntersectionObserver.instances[0]!
    const entry = { isIntersecting: true, target: wrapper.get('[data-testid="sentinel"]').element }
    enabled.value = false
    await nextTick()
    visible.value = false
    await nextTick()
    enabled.value = true
    await nextTick()
    expect(first.disconnect).toHaveBeenCalledOnce()
    expect(MockIntersectionObserver.instances).toHaveLength(1)
    expect(first.observe).toHaveBeenCalledTimes(1)
    visible.value = true
    await nextTick()
    first.trigger(entry)
    expect(loadMore).not.toHaveBeenCalled()
    MockIntersectionObserver.instances[1]!.trigger(entry)
    expect(loadMore).toHaveBeenCalledOnce()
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
