import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia'
import { defineComponent, h, onBeforeUnmount, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetPrivateSessionState } from '@/services/privateSessionState'
import { useToastStore } from '@/stores/toast'
import { useJournalSaveScope } from '../context'
import {
  createJournalFeedbackAdapter,
  notifyFavoriteChange,
  notifyFavoriteStatus,
  useJournalFeedbackScope,
} from '../feedback'

let pinia: Pinia
let wrapper: VueWrapper | undefined

beforeEach(() => {
  vi.useFakeTimers()
  pinia = createPinia()
  setActivePinia(pinia)
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  disposePinia(pinia)
  vi.useRealTimers()
})

function mountFeedback(principal?: string) {
  const identity = ref<string | undefined>(principal)
  const store = useToastStore()
  const feedback = createJournalFeedbackAdapter(store)
  let capture!: () => () => boolean
  wrapper = mount(
    defineComponent({
      setup() {
        capture = useJournalFeedbackScope(() => identity.value, feedback).capture
        useJournalSaveScope(() => identity.value, feedback.dismissFavorite)
        onBeforeUnmount(() => feedback.dispose())
        return () => h('div')
      },
    }),
    { global: { plugins: [pinia] } }
  )
  return { identity, store, feedback, capture }
}

describe('期刊消息的会话边界', () => {
  it('详情页确认新变更后移除同帖的旧撤销，状态读取和其他帖子不受影响', () => {
    const { store, feedback } = mountFeedback('account-a')
    const postId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a003'
    const previous = vi.fn()
    feedback.show('已取消收藏', { label: '撤销', favoritePostId: postId, run: previous })
    const stale = store.toasts[0]!.action!
    const other = store.success('其他提示')

    notifyFavoriteStatus(postId, false)
    notifyFavoriteChange('0195fe30-6f9d-7f31-9e6f-c9a5c478a004', true)
    expect(store.toasts).toHaveLength(2)
    notifyFavoriteChange(postId.toUpperCase(), true)
    expect(store.toasts.map(({ id }) => id)).toEqual([other])
    stale.onClick()
    expect(previous).not.toHaveBeenCalled()
  })

  it('同帖再次切换收藏后只允许撤销最新操作，保留其他帖子的撤销入口', () => {
    const { store, feedback } = mountFeedback('account-a')
    const postId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a003'
    const previous = vi.fn()
    const other = vi.fn()
    const latest = vi.fn()
    feedback.show('已收藏', { label: '撤销', favoritePostId: postId, run: previous })
    const stale = store.toasts[0]!.action!
    feedback.show('已收藏', {
      label: '撤销',
      favoritePostId: '0195fe30-6f9d-7f31-9e6f-c9a5c478a004',
      run: other,
    })
    feedback.show('已取消收藏', {
      label: '撤销',
      favoritePostId: postId.toUpperCase(),
      run: latest,
    })

    stale.onClick()
    expect(previous).not.toHaveBeenCalled()
    expect(store.toasts.map((toast) => toast.message)).toEqual(['已收藏', '已取消收藏'])
    store.toasts[0]!.action!.onClick()
    const current = store.toasts[1]!
    current.action!.onClick()
    store.removeToast(current.id)
    current.action!.onClick()
    expect(other).toHaveBeenCalledOnce()
    expect(latest).toHaveBeenCalledOnce()
  })

  it('同一帖子连续反向操作只保留最后一次撤销，不影响其他帖子和来源', async () => {
    const { store, feedback } = mountFeedback('account-a')
    function saved(id: string, value: boolean) {
      const run = vi.fn()
      notifyFavoriteChange(id, value)
      feedback.show(
        value ? '已收藏' : '已取消收藏',
        { label: '撤销', favoritePostId: id, run },
        { type: 'success' }
      )
      return { toast: store.toasts.at(-1)!, run }
    }
    const first = saved('post-a', true)
    const other = saved('post-b', true)
    const unrelated = store.success('已收藏')
    const second = saved('post-a', false)
    expect(store.toasts.map((toast) => toast.id)).toEqual([
      other.toast.id,
      unrelated,
      second.toast.id,
    ])
    const latest = saved('post-a', true)
    expect(feedback.ownedIds).toEqual([other.toast.id, latest.toast.id])
    expect(store.timings.has(first.toast.id)).toBe(false)
    expect(store.timings.has(second.toast.id)).toBe(false)
    for (const entry of [first, second, other, latest]) await entry.toast.action!.onClick()
    expect(first.run).not.toHaveBeenCalled()
    expect(second.run).not.toHaveBeenCalled()
    expect(other.run).toHaveBeenCalledOnce()
    expect(latest.run).toHaveBeenCalledOnce()
  })

  it('重新读取状态、写入失败和稍后出现的其他操作都不撤回上次收藏提示', async () => {
    const { store, feedback } = mountFeedback('account-a')
    const undo = vi.fn()
    notifyFavoriteChange('post-a', false)
    feedback.show(
      '已取消收藏',
      { label: '撤销', favoritePostId: 'post-a', run: undo },
      { type: 'success' }
    )
    const previous = store.toasts[0]!
    notifyFavoriteChange('post-a', false)
    feedback.show('保存失败', { label: '重试', run: vi.fn() }, { type: 'error' })
    notifyFavoriteChange('post-a', false)
    await Promise.resolve()
    feedback.show('已完成', { label: '查看', run: vi.fn() }, { type: 'success' })
    expect(store.toasts.map((toast) => toast.message)).toEqual(['已取消收藏', '保存失败', '已完成'])
    await previous.action!.onClick()
    expect(undo).toHaveBeenCalledOnce()
    store.removeToast(previous.id)
    await previous.action!.onClick()
    expect(undo).toHaveBeenCalledOnce()
  })

  it('卡片和详情的同一次失败只需关闭一次，关闭后再次失败仍会提示', () => {
    const { store, feedback } = mountFeedback('account-a')
    const fail = () => feedback.show('保存失败', undefined, { type: 'error' })
    fail()
    fail()
    expect(store.toasts).toHaveLength(1)
    expect(store.timings.size).toBe(1)
    const previous = store.toasts[0]!.id
    store.removeToast(previous)
    fail()
    expect(feedback.ownedIds).toHaveLength(1)
    expect(feedback.ownedIds).not.toContain(previous)
  })

  it('不合并其他来源、标题、定时或带操作的提示', () => {
    const { store, feedback } = mountFeedback('account-a')
    const error = { type: 'error' } as const
    store.error('保存失败')
    feedback.show('保存失败', undefined, error)
    feedback.show('保存失败', undefined, { ...error, title: '收藏' })
    feedback.show('保存失败', undefined, { ...error, title: '收藏', duration: 3000 })
    feedback.show('保存失败', undefined, { ...error, title: '收藏' })
    feedback.show('刷新失败', undefined, { ...error, title: '收藏' })
    feedback.show('保存失败', undefined, error)
    feedback.show('保存失败', { label: '重试', run: vi.fn() }, error)
    feedback.show('保存失败', undefined, error)
    expect(store.toasts).toHaveLength(9)
    expect(feedback.ownedIds).toHaveLength(8)
  })

  it('访客初始化保留失焦期间的提醒队列，同时使旧异步操作失效', () => {
    const { store, feedback, capture } = mountFeedback()
    const action = vi.fn()
    const operation = capture()
    feedback.show('已记下', { label: '查看', run: action })
    for (let index = 0; index < 4; index++) feedback.show(`后续提醒 ${index}`)
    const ids = store.toasts.map((toast) => toast.id)
    store.setVisibleToasts([ids[0]!])
    store.setPageHidden(true)
    store.setWindowFocused(false)

    resetPrivateSessionState()
    resetPrivateSessionState()
    vi.advanceTimersByTime(8000)

    expect(operation()).toBe(false)
    expect(store.toasts.map((toast) => toast.id)).toEqual(ids)
    expect(store.timings.get(ids[0]!)?.paused).toBe(true)
    store.toasts[0]!.action!.onClick()
    expect(action).toHaveBeenCalledOnce()
  })

  it('访客登录后清除原提醒及其动作', () => {
    const { identity, store, feedback } = mountFeedback()
    const action = vi.fn()
    feedback.show('访客提醒', { label: '查看', run: action })
    const previousAction = store.toasts[0]!.action!
    resetPrivateSessionState()
    expect(store.toasts).toHaveLength(1)

    identity.value = 'account-a'

    expect(store.toasts).toHaveLength(0)
    previousAction.onClick()
    expect(action).not.toHaveBeenCalled()
    feedback.show('账号提醒')
    expect(store.toasts.map((toast) => toast.message)).toEqual(['账号提醒'])
  })

  it('退出时在用户快照更新之前清除账号消息，重新登录也不恢复旧动作', () => {
    const { identity, store, feedback, capture } = mountFeedback('account-a')
    const action = vi.fn()
    const operation = capture()
    feedback.show('账号消息', { label: '重试', run: action })
    const previousAction = store.toasts[0]!.action!

    resetPrivateSessionState()
    expect(store.toasts).toHaveLength(0)
    expect(operation()).toBe(false)
    identity.value = undefined
    identity.value = 'account-a'
    feedback.show('新会话消息')
    previousAction.onClick()

    expect(action).not.toHaveBeenCalled()
    expect(store.toasts.map((toast) => toast.message)).toEqual(['新会话消息'])
  })

  it('账号直接切换时移除之前的消息和待执行动作', () => {
    const { identity, store, feedback } = mountFeedback('account-a')
    const action = vi.fn()
    feedback.show('甲账号消息', { label: '撤销', run: action })
    const previousAction = store.toasts[0]!.action!

    identity.value = 'account-b'
    previousAction.onClick()

    expect(store.toasts).toHaveLength(0)
    expect(action).not.toHaveBeenCalled()
  })

  it('期刊所有者卸载后移除访客提示并禁用其动作', () => {
    const { store, feedback } = mountFeedback()
    const action = vi.fn()
    feedback.show('访客提醒', { label: '查看', run: action })
    const previousAction = store.toasts[0]!.action!

    wrapper!.unmount()
    wrapper = undefined
    previousAction.onClick()
    feedback.show('卸载后的提示')

    expect(store.toasts).toHaveLength(0)
    expect(action).not.toHaveBeenCalled()
  })
})
