import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { defineComponent, h, nextTick, ref } from 'vue'
import { getTopFocusTrap, useFocusTrap } from '@/composables/useFocusTrap'
import Uploader from '../SketchDropUploader.vue'
import type { UploadQueueItem } from '@/types'

type Upload = (file: File, signal: AbortSignal) => Promise<{ id: string }>
const png = (name: string) => new File(['image'], name + '.png', { type: 'image/png' })
const live: (() => void)[] = []
beforeEach(() => {
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL = () => 'blob:owned'
      static override revokeObjectURL = vi.fn()
    }
  )
})
afterEach(() => {
  for (const unmount of live.splice(0)) unmount()
  vi.unstubAllGlobals()
})

function mountUploader(uploadFn?: Upload, options: { realTransitions?: boolean } = {}) {
  let queue: UploadQueueItem[] = []
  const host = document.createElement('div')
  document.body.append(host)
  const queueChange = vi.fn((items: UploadQueueItem[]) => {
    queue = items
  })
  const wrapper = mount(Uploader, {
    attachTo: host,
    props: {
      title: '',
      description: '',
      selectLabel: 'Select',
      autoUpload: Boolean(uploadFn),
      uploadFn,
      onQueueChange: queueChange,
    },
    global: {
      stubs: { TransitionGroup: !options.realTransitions },
      plugins: [
        createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false }),
      ],
    },
  })
  live.push(() => {
    wrapper.unmount()
    host.remove()
  })
  async function select(...files: File[]) {
    const input = wrapper.get('input[type=file]')
    Object.defineProperty(input.element, 'files', { configurable: true, value: files })
    await input.trigger('change')
    await flushPromises()
  }
  return { wrapper, select, queueChange, queue: () => queue }
}

it.each([0, 1, 2])(
  'keeps removal focus on a neighboring file after removing index %i',
  async (index) => {
    const app = mountUploader()
    await app.select(png('first'), png('second'), png('third'))
    const buttons = app.wrapper.findAll<HTMLButtonElement>('li button')
    const source = buttons[index]!
    source.element.focus()
    expect(document.activeElement).toBe(source.element)

    await source.trigger('click')

    expect(app.queue()).toHaveLength(2)
    expect(document.activeElement === buttons[index === 2 ? 1 : index + 1]!.element).toBe(true)
  }
)

it('returns focus to file selection after removing the last file', async () => {
  const app = mountUploader()
  await app.select(png('only'))
  const source = app.wrapper.get<HTMLButtonElement>('li button')
  source.element.focus()

  await source.trigger('click')

  expect(app.queue()).toEqual([])
  expect(document.activeElement === app.wrapper.get('.sketch-uploader__dropzone').element).toBe(
    true
  )
})

it('skips a neighboring row that is still leaving after a rapid second removal', async () => {
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn(() => 1)
  )
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const app = mountUploader(undefined, { realTransitions: true })
  await app.select(png('first'), png('second'), png('third'))
  const buttons = app.wrapper.findAll<HTMLButtonElement>('li button')
  buttons[1]!.element.focus()

  await buttons[1]!.trigger('click')

  expect(app.queue().map((item) => item.name)).toEqual(['first.png', 'third.png'])
  expect(buttons[1]!.element.closest('li')?.classList.contains('upload-item-leave-active')).toBe(
    true
  )
  expect(buttons[1]!.element.isConnected).toBe(true)
  expect(document.activeElement === buttons[2]!.element).toBe(true)

  await buttons[2]!.trigger('click')

  expect(app.queue().map((item) => item.name)).toEqual(['first.png'])
  expect(document.activeElement === buttons[0]!.element).toBe(true)
})

it.each(['success', 'failure'] as const)(
  'restores removal focus after a delayed remote deletion %s',
  async (outcome) => {
    const pending = Promise.withResolvers<void>()
    const remove = vi
      .fn<(item: UploadQueueItem) => Promise<void>>()
      .mockReturnValue(pending.promise)
    const app = mountUploader(vi.fn<Upload>().mockResolvedValue({ id: 'uploaded' }))
    await app.select(png('first'), png('second'))
    await app.wrapper.setProps({ deleteFn: remove })
    const buttons = app.wrapper.findAll<HTMLButtonElement>('li button')
    const source = buttons[0]!
    source.element.focus()
    await source.trigger('click')
    expect(source.element.disabled).toBe(true)
    // Browsers can move focus to the body when the pending button becomes disabled.
    source.element.blur()

    if (outcome === 'success') pending.resolve()
    else pending.reject(new Error('deletion failed'))
    await flushPromises()

    expect(app.queue().map((item) => item.name)).toEqual(['second.png'])
    expect(document.activeElement === buttons[1]!.element).toBe(true)
  }
)

it('preserves focus moved outside the uploader while a deletion is pending', async () => {
  const pending = Promise.withResolvers<void>()
  const remove = vi.fn<(item: UploadQueueItem) => Promise<void>>().mockReturnValue(pending.promise)
  const app = mountUploader(vi.fn<Upload>().mockResolvedValue({ id: 'uploaded' }))
  await app.select(png('first'), png('second'))
  await app.wrapper.setProps({ deleteFn: remove })
  const source = app.wrapper.get<HTMLButtonElement>('li button')
  source.element.focus()
  await source.trigger('click')
  const other = document.createElement('input')
  app.wrapper.element.after(other)
  other.focus()

  pending.resolve()
  await flushPromises()

  expect(app.queue()).toHaveLength(1)
  expect(document.activeElement).toBe(other)
})

it('does not restore focus behind a modal opened during a pending deletion', async () => {
  const pending = Promise.withResolvers<void>()
  const remove = vi.fn<(item: UploadQueueItem) => Promise<void>>().mockReturnValue(pending.promise)
  const app = mountUploader(vi.fn<Upload>().mockResolvedValue({ id: 'uploaded' }))
  await app.select(png('first'), png('second'))
  await app.wrapper.setProps({ deleteFn: remove })
  const source = app.wrapper.get<HTMLButtonElement>('li button')
  source.element.focus()
  await source.trigger('click')
  source.element.blur()

  const host = document.createElement('div')
  document.body.append(host)
  const modal = mount(
    defineComponent({
      setup() {
        const root = ref<HTMLElement | null>(null)
        useFocusTrap(root, true, { autoFocus: false, restoreFocus: false })
        return () => h('div', { ref: root, role: 'dialog' }, [h('button', 'Modal action')])
      },
    }),
    { attachTo: host }
  )
  live.push(() => {
    modal.unmount()
    host.remove()
  })
  expect(getTopFocusTrap()?.container === modal.element).toBe(true)

  pending.resolve()
  await flushPromises()

  expect(app.queue()).toHaveLength(1)
  expect(document.activeElement === document.body).toBe(true)
})

it('keeps the IDs of two concurrent uploads when the second finishes first', async () => {
  const a = Promise.withResolvers<{ id: string }>(),
    b = Promise.withResolvers<{ id: string }>()
  const upload = vi.fn<Upload>().mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise)
  const app = mountUploader(upload)
  await app.select(png('first'), png('second'))
  expect(upload).toHaveBeenCalledTimes(2)
  b.resolve({ id: 'second' })
  await flushPromises()
  a.resolve({ id: 'first' })
  await flushPromises()
  expect(app.queue().map((i) => [i.status, i.remoteId])).toEqual([
    ['success', 'first'],
    ['success', 'second'],
  ])
  expect(
    app.wrapper.emitted('uploaded')?.map(([item]) => (item as UploadQueueItem).remoteId)
  ).toEqual(['second', 'first'])
})

it('stops simulated progress updates after reaching 86 percent', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  try {
    const pending = Promise.withResolvers<{ id: string }>()
    const upload = vi.fn<Upload>().mockReturnValue(pending.promise)
    const app = mountUploader(upload)
    await app.select(png('slow'))

    vi.advanceTimersByTime(2000)
    const updatesAtLimit = app.queueChange.mock.calls.length
    expect(app.queue()[0]).toMatchObject({ progress: 86, status: 'uploading' })

    vi.advanceTimersByTime(10000)
    expect(app.queueChange).toHaveBeenCalledTimes(updatesAtLimit)
    expect(upload.mock.calls[0]?.[1].aborted).toBe(false)

    pending.resolve({ id: 'slow-upload' })
    await flushPromises()
    expect(app.queue()[0]).toMatchObject({
      progress: 100,
      status: 'success',
      remoteId: 'slow-upload',
    })
    expect(app.wrapper.emitted('uploaded')).toHaveLength(1)
  } finally {
    vi.useRealTimers()
  }
})

it('validates each batch file against previously accepted files', async () => {
  const first = png('first')
  const second = png('second')
  Object.defineProperty(first, 'size', { value: 30 * 1024 * 1024 })
  Object.defineProperty(second, 'size', { value: 25 * 1024 * 1024 })
  const validateFn = vi.fn((file: File, queuedItems: UploadQueueItem[]) => {
    const totalSize = queuedItems.reduce((sum, item) => sum + item.size, file.size)
    return totalSize > 50 * 1024 * 1024 ? 'Total size exceeded' : null
  })
  const app = mountUploader()
  await app.wrapper.setProps({ validateFn })

  await app.select(first, second)

  expect(validateFn).toHaveBeenCalledTimes(2)
  expect(validateFn.mock.calls[1]?.[1].map((item) => item.file.name)).toEqual(['first.png'])
  expect(app.queue().map((item) => item.file.name)).toEqual(['first.png'])
  expect(app.wrapper.emitted('error')).toEqual([['Total size exceeded']])
})

it('fills the remaining slot with the first valid file without reporting overflow', async () => {
  const upload = vi.fn<Upload>().mockResolvedValue({ id: 'uploaded' })
  const app = mountUploader(upload)
  const invalid = png('invalid')
  const validateFn = (file: File) => (file === invalid ? 'Invalid image' : null)
  await app.wrapper.setProps({ maxFiles: 2, validateFn })
  await app.select(png('existing'))
  await app.select(invalid, png('valid'))

  expect(app.queue().map((item) => item.name)).toEqual(['existing.png', 'valid.png'])
  expect(upload.mock.calls.map(([file]) => file.name)).toEqual(['existing.png', 'valid.png'])
  expect(app.wrapper.emitted('error')).toEqual([['Invalid image']])
})

it('stops validating when the queue fills and reports overflow once', async () => {
  const app = mountUploader()
  const validateFn = vi.fn().mockReturnValueOnce('Invalid image').mockReturnValue(null)
  await app.wrapper.setProps({ maxFiles: 1, validateFn })
  await app.select(png('invalid'), png('valid'), png('extra'), png('another'))

  expect(validateFn).toHaveBeenCalledTimes(2)
  expect(app.queue().map((item) => item.name)).toEqual(['valid.png'])
  expect(app.wrapper.emitted('error')).toEqual([['Invalid image'], ['uploader.errors.queueLimit']])
})

it('retries a failed file and ignores a late completion for a canceled file', async () => {
  const late = Promise.withResolvers<{ id: string }>()
  const upload = vi
    .fn<Upload>()
    .mockRejectedValueOnce(new Error('offline'))
    .mockReturnValueOnce(late.promise)
    .mockResolvedValueOnce({ id: 'recovered' })
  const app = mountUploader(upload)
  await app.select(png('retry'), png('cancel'))
  await app.wrapper.get('li.is-error button').trigger('click')
  await app.wrapper.get('li.is-uploading button').trigger('click')
  expect(upload.mock.calls[1]![1].aborted).toBe(true)
  late.resolve({ id: 'late' })
  await flushPromises()
  expect(app.queue().map((i) => [i.status, i.remoteId])).toEqual([
    ['success', 'recovered'],
    ['canceled', null],
  ])
})

it.each(['resolve', 'reject'] as const)(
  'retries a canceled file without reselecting it and ignores its old request after %s',
  async (outcome) => {
    const original = Promise.withResolvers<{ id: string }>()
    const retried = Promise.withResolvers<{ id: string }>()
    const upload = vi
      .fn<Upload>()
      .mockReturnValueOnce(original.promise)
      .mockReturnValueOnce(retried.promise)
    const app = mountUploader(upload)
    const file = png('canceled')
    await app.select(file)
    const itemId = app.queue()[0]?.id

    await app.wrapper.get('li.is-uploading button').trigger('click')

    expect(upload.mock.calls[0]?.[1].aborted).toBe(true)
    expect(app.queue()[0]).toMatchObject({ status: 'canceled', progress: 0 })
    const retry = app.wrapper.get<HTMLButtonElement>('[aria-label="common.retry: canceled.png"]')
    retry.element.focus()
    await retry.trigger('click')

    expect(upload.mock.calls.map(([selected]) => selected)).toEqual([file, file])
    expect(upload.mock.calls[1]?.[1].aborted).toBe(false)
    expect(document.activeElement).toBe(app.wrapper.get('.sketch-uploader__remove').element)

    if (outcome === 'resolve') original.resolve({ id: 'obsolete' })
    else original.reject(new Error('old request failed'))
    await flushPromises()

    expect(app.queue()[0]).toMatchObject({ id: itemId, status: 'uploading', remoteId: null })
    expect(app.wrapper.emitted('uploaded')).toBeUndefined()
    expect(app.wrapper.emitted('error')).toBeUndefined()

    retried.resolve({ id: 'retried' })
    await flushPromises()

    expect(app.queue()[0]).toMatchObject({ id: itemId, status: 'success', remoteId: 'retried' })
    expect(app.wrapper.emitted('uploaded')).toHaveLength(1)
    expect(app.wrapper.emitted('selected')).toHaveLength(1)
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
  }
)

async function mountPendingUploadAction(action: 'cancel' | 'retry') {
  const pending = Promise.withResolvers<{ id: string }>()
  const upload = vi.fn<Upload>().mockResolvedValueOnce({ id: 'other' })
  if (action === 'retry') upload.mockRejectedValueOnce(new Error('offline'))
  upload.mockReturnValue(pending.promise)
  const app = mountUploader(upload)
  await app.select(png('other'), png('target'))
  const row = app.wrapper.findAll('li')[1]!
  expect(row.classes()).toContain(action === 'cancel' ? 'is-uploading' : 'is-error')
  const source = row.get<HTMLButtonElement>('button').element
  const remove = row.get<HTMLButtonElement>('.sketch-uploader__remove').element
  return { app, pending, upload, row, source, remove }
}

it.each([
  ['cancel', 'action'],
  ['retry', 'action'],
  ['cancel', 'outside before'],
  ['retry', 'outside before'],
  ['cancel', 'outside after'],
  ['retry', 'outside after'],
] as const)('handles upload action focus for %s (%s)', async (action, focus) => {
  const { app, upload, row, source, remove } = await mountPendingUploadAction(action)
  const outside = document.createElement('button')
  document.body.append(outside)
  live.push(() => outside.remove())
  source.focus()
  expect(document.activeElement).toBe(source)
  if (focus === 'outside before') outside.focus()

  source.click()
  if (focus === 'outside after') outside.focus()
  await flushPromises()

  expect(source.isConnected).toBe(false)
  expect(row.get('.sketch-uploader__remove').element).toBe(remove)
  expect(app.queue()[1]?.status).toBe(action === 'cancel' ? 'canceled' : 'uploading')
  expect(upload.mock.calls.map(([file]) => file.name)).toEqual(
    action === 'retry' ? ['other.png', 'target.png', 'target.png'] : ['other.png', 'target.png']
  )
  expect(row.find('[aria-label="common.cancel: target.png"]').exists()).toBe(action === 'retry')
  expect(upload.mock.calls.at(-1)?.[1].aborted).toBe(action === 'cancel')
  expect(document.activeElement === (focus === 'action' ? remove : outside)).toBe(true)
})

it.each(['success', 'failure'] as const)(
  'preserves upload action focus when a pending upload ends with %s',
  async (outcome) => {
    const { app, pending, row, source, remove } = await mountPendingUploadAction('cancel')
    source.focus()
    expect(document.activeElement).toBe(source)

    if (outcome === 'success') pending.resolve({ id: 'target' })
    else pending.reject(new Error('offline'))
    await flushPromises()

    expect(source.isConnected).toBe(false)
    expect(app.queue()[1]?.status).toBe(outcome === 'success' ? 'success' : 'error')
    expect(row.get('.sketch-uploader__remove').element).toBe(remove)
    expect(document.activeElement === remove).toBe(true)
  }
)

it('does not steal external upload action focus when a pending upload completes', async () => {
  const { app, pending, source } = await mountPendingUploadAction('cancel')
  const outside = document.createElement('button')
  document.body.append(outside)
  live.push(() => outside.remove())
  source.focus()
  outside.focus()

  pending.resolve({ id: 'target' })
  await flushPromises()

  expect(source.isConnected).toBe(false)
  expect(app.queue()[1]?.status).toBe('success')
  expect(document.activeElement).toBe(outside)
})

it('returns the selected avatar file and clears its local preview without uploading', async () => {
  const app = mountUploader()
  const file = png('crop')
  await app.select(file)
  expect((app.wrapper.emitted('selected')?.[0]?.[0] as UploadQueueItem[])[0]?.file).toBe(file)
  expect(app.queue()[0]?.status).toBe('ready')
  app.wrapper.vm.clear()
  await nextTick()
  expect(app.queue()).toEqual([])
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:owned')
})

it('keeps an upload running while disabled and allows cancellation after enabling', async () => {
  const pending = Promise.withResolvers<{ id: string }>()
  const upload = vi.fn<Upload>().mockReturnValueOnce(pending.promise)
  const app = mountUploader(upload)
  await app.select(png('pending'))
  const signal = upload.mock.calls[0]?.[1]
  const queued = app.queue()

  await app.wrapper.setProps({ disabled: true })
  const buttons = app.wrapper.findAll<HTMLButtonElement>('li.is-uploading button')
  for (const button of buttons) {
    button.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  }
  await flushPromises()

  expect(signal?.aborted).toBe(false)
  expect(app.queue()).toMatchObject([{ id: queued[0]?.id, status: 'uploading' }])
  expect(upload).toHaveBeenCalledTimes(1)
  expect(buttons.every((button) => button.element.disabled)).toBe(true)

  await app.wrapper.setProps({ disabled: false })
  await app.wrapper.get('li.is-uploading button').trigger('click')
  expect(signal?.aborted).toBe(true)
  expect(app.queue().map((item) => item.status)).toEqual(['canceled'])
  pending.resolve({ id: 'late' })
  await flushPromises()
})

it('keeps a failed upload while disabled and allows retry after enabling', async () => {
  const upload = vi
    .fn<Upload>()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ id: 'recovered' })
  const app = mountUploader(upload)
  await app.select(png('retry'))
  const queued = app.queue()

  await app.wrapper.setProps({ disabled: true })
  const retry = app.wrapper.get<HTMLButtonElement>('li.is-error button')
  retry.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  await flushPromises()

  expect(upload).toHaveBeenCalledTimes(1)
  expect(app.queue()).toEqual(queued)
  expect(retry.element.disabled).toBe(true)

  await app.wrapper.setProps({ disabled: false })
  await app.wrapper.get('li.is-error button').trigger('click')
  await flushPromises()

  expect(upload).toHaveBeenCalledTimes(2)
  expect(app.queue().map((item) => [item.status, item.remoteId])).toEqual([
    ['success', 'recovered'],
  ])
})

it('keeps a successful upload while disabled and allows deletion after enabling', async () => {
  const upload = vi.fn<Upload>().mockResolvedValue({ id: 'uploaded' })
  const remove = vi.fn<(item: UploadQueueItem) => Promise<void>>().mockResolvedValue(undefined)
  const app = mountUploader(upload)
  await app.select(png('uploaded'))
  const queued = app.queue()

  await app.wrapper.setProps({ disabled: true, deleteFn: remove })
  const button = app.wrapper.get<HTMLButtonElement>('li.is-success button')
  button.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  await flushPromises()

  expect(remove).not.toHaveBeenCalled()
  expect(app.queue()).toEqual(queued)
  expect(button.element.disabled).toBe(true)
  expect(URL.revokeObjectURL).not.toHaveBeenCalled()

  await app.wrapper.setProps({ disabled: false })
  await app.wrapper.get('li.is-success button').trigger('click')
  await flushPromises()

  expect(remove).toHaveBeenCalledExactlyOnceWith(queued[0])
  expect(app.queue()).toEqual([])
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:owned')
})

it('clears previews and cancels active uploads programmatically while disabled', async () => {
  const pending = Promise.withResolvers<{ id: string }>()
  const upload = vi.fn<Upload>().mockReturnValueOnce(pending.promise)
  const app = mountUploader(upload)
  await app.select(png('pending'))
  const signal = upload.mock.calls[0]?.[1]
  await app.wrapper.setProps({ disabled: true })

  app.wrapper.vm.clear()
  await nextTick()

  expect(app.queue()).toEqual([])
  expect(signal?.aborted).toBe(true)
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:owned')

  pending.resolve({ id: 'late' })
  await flushPromises()
  expect(app.queue()).toEqual([])
  expect(app.wrapper.emitted('uploaded')).toBeUndefined()
})

it('deduplicates pending remote deletions and disables the remove button', async () => {
  const pending = Promise.withResolvers<void>()
  const remove = vi.fn<(item: UploadQueueItem) => Promise<void>>().mockReturnValue(pending.promise)
  const app = mountUploader(vi.fn<Upload>().mockResolvedValue({ id: 'uploaded' }))
  await app.select(png('uploaded'))
  await app.wrapper.setProps({ deleteFn: remove })
  const queued = app.queue()
  const button = app.wrapper.get<HTMLButtonElement>('li.is-success button')

  button.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  button.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  await nextTick()

  expect(remove).toHaveBeenCalledExactlyOnceWith(queued[0])
  expect(button.element.disabled).toBe(true)
  expect(button.attributes('aria-busy')).toBe('true')
  expect(app.queue()).toEqual(queued)
  expect(URL.revokeObjectURL).not.toHaveBeenCalled()

  pending.resolve()
  await flushPromises()

  expect(app.queue()).toEqual([])
  expect(app.wrapper.emitted('removed')).toEqual([[queued[0]?.id]])
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1)
})

it.each(['resolve', 'reject'] as const)(
  'ignores a remote deletion that settles with %s after clearing the queue',
  async (outcome) => {
    const pending = Promise.withResolvers<void>()
    const remove = vi
      .fn<(item: UploadQueueItem) => Promise<void>>()
      .mockReturnValue(pending.promise)
    const app = mountUploader(vi.fn<Upload>().mockResolvedValue({ id: 'uploaded' }))
    await app.select(png('old'))
    await app.wrapper.setProps({ deleteFn: remove })
    const source = app.wrapper.get<HTMLButtonElement>('li.is-success button')
    source.element.focus()
    await source.trigger('click')

    app.wrapper.vm.clear()
    await app.select(png('fresh'))
    const freshQueue = app.queue()
    const queueEvents = app.queueChange.mock.calls.length
    const freshButton = app.wrapper.get<HTMLButtonElement>('li.is-success button')
    freshButton.element.focus()

    if (outcome === 'resolve') pending.resolve()
    else pending.reject(new Error('old deletion failed'))
    await flushPromises()

    expect(app.queue()).toEqual(freshQueue)
    expect(app.queueChange).toHaveBeenCalledTimes(queueEvents)
    expect(app.wrapper.emitted('removed')).toBeUndefined()
    expect(app.wrapper.emitted('error')).toBeUndefined()
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1)
    expect(app.wrapper.get<HTMLButtonElement>('li.is-success button').element.disabled).toBe(false)
    expect(document.activeElement === freshButton.element).toBe(true)
  }
)

it.each(['resolve', 'reject'] as const)(
  'ignores a remote deletion that settles with %s after unmounting',
  async (outcome) => {
    const pending = Promise.withResolvers<void>()
    const remove = vi
      .fn<(item: UploadQueueItem) => Promise<void>>()
      .mockReturnValue(pending.promise)
    const app = mountUploader(vi.fn<Upload>().mockResolvedValue({ id: 'uploaded' }))
    await app.select(png('uploaded'))
    await app.wrapper.setProps({ deleteFn: remove })
    const source = app.wrapper.get<HTMLButtonElement>('li.is-success button')
    source.element.focus()
    await source.trigger('click')

    app.wrapper.unmount()
    const queueEvents = app.queueChange.mock.calls.length

    if (outcome === 'resolve') pending.resolve()
    else pending.reject(new Error('old deletion failed'))
    await flushPromises()

    expect(app.queueChange).toHaveBeenCalledTimes(queueEvents)
    expect(app.wrapper.emitted('removed')).toBeUndefined()
    expect(app.wrapper.emitted('error')).toBeUndefined()
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1)
  }
)

it('still reports a current deletion failure and removes its local preview', async () => {
  const remove = vi
    .fn<(item: UploadQueueItem) => Promise<void>>()
    .mockRejectedValue(new Error('deletion failed'))
  const app = mountUploader(vi.fn<Upload>().mockResolvedValue({ id: 'uploaded' }))
  await app.select(png('uploaded'))
  await app.wrapper.setProps({ deleteFn: remove })
  const itemId = app.queue()[0]?.id

  await app.wrapper.get('li.is-success button').trigger('click')
  await flushPromises()

  expect(app.wrapper.emitted('error')).toEqual([['deletion failed']])
  expect(app.wrapper.emitted('removed')).toEqual([[itemId]])
  expect(app.queue()).toEqual([])
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1)
})

it('clears successful uploads programmatically while disabled without deleting remote files', async () => {
  const upload = vi.fn<Upload>().mockResolvedValue({ id: 'uploaded' })
  const remove = vi.fn<(item: UploadQueueItem) => Promise<void>>().mockResolvedValue(undefined)
  const app = mountUploader(upload)
  await app.select(png('uploaded'))
  await app.wrapper.setProps({ disabled: true, deleteFn: remove })

  app.wrapper.vm.clear()
  await nextTick()

  expect(app.queue()).toEqual([])
  expect(remove).not.toHaveBeenCalled()
  expect(upload).toHaveBeenCalledTimes(1)
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:owned')
})
