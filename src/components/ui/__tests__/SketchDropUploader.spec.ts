import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { nextTick } from 'vue'
import Uploader from '../SketchDropUploader.vue'
import type { UploadQueueItem } from '@/types'
import { COMMENT_IMAGE_LIMITS, commentService } from '@/api/commentService'
import * as focusTraps from '@/composables/useFocusTrap'

vi.mock('@/api/client', () => ({ apiClient: {} }))

type Upload = (file: File, signal: AbortSignal) => Promise<{ id: string }>
const png = (name: string) => new File(['image'], name + '.png', { type: 'image/png' })
const live: (() => void)[] = []
beforeEach(() => {
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL = vi.fn(() => 'blob:owned')
      static override revokeObjectURL = vi.fn()
    }
  )
})
afterEach(() => {
  for (const unmount of live.splice(0)) unmount()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function mountUploader(
  uploadFn?: Upload,
  options: {
    maxFiles?: number
    validateFn?: (file: File, items: UploadQueueItem[]) => string | null
  } = {}
) {
  let queue: UploadQueueItem[] = []
  const wrapper = mount(Uploader, {
    attachTo: document.body,
    props: {
      title: '',
      description: '',
      selectLabel: 'Select',
      autoUpload: Boolean(uploadFn),
      uploadFn,
      ...options,
      onQueueChange: (items: UploadQueueItem[]) => {
        queue = items
      },
    },
    global: {
      plugins: [
        createI18n({
          legacy: false,
          locale: 'en',
          messages: { en: { common: { cancel: 'Cancel', retry: 'Retry', remove: 'Remove' } } },
          missingWarn: false,
          fallbackWarn: false,
        }),
      ],
    },
  })
  live.push(() => wrapper.unmount())
  async function select(...files: File[]) {
    const input = wrapper.get('input[type=file]')
    Object.defineProperty(input.element, 'files', { configurable: true, value: files })
    await input.trigger('change')
    await flushPromises()
  }
  return { wrapper, select, queue: () => queue }
}

it('keeps the visible dropzone as the only file picker in keyboard navigation', async () => {
  const { wrapper } = mountUploader()
  const input = wrapper.get<HTMLInputElement>('input[type=file]').element
  const open = vi.fn()
  input.addEventListener('click', open)
  expect(input.hidden).toBe(true)
  const picker = wrapper.get<HTMLButtonElement>('button')
  expect(picker.element.tabIndex).toBe(0)
  expect(picker.text()).toContain('Select')
  picker.element.click()
  expect(open).toHaveBeenCalledOnce()

  await wrapper.setProps({ disabled: true })
  picker.element.click()
  expect(open).toHaveBeenCalledOnce()
})

it('identifies the file described by each queue action', async () => {
  const pending = Promise.withResolvers<{ id: string }>()
  const upload = vi
    .fn<Upload>()
    .mockReturnValueOnce(pending.promise)
    .mockRejectedValueOnce(new Error('offline'))
  const app = mountUploader(upload)
  await app.select(png('first'), png('second'))

  const rows = app.wrapper.findAll('li')
  expect(rows).toHaveLength(2)
  const ids = rows.map((row) => row.get('.sketch-uploader__name').attributes('id'))
  expect(new Set(ids).size).toBe(2)
  for (const [index, row] of rows.entries()) {
    expect(ids[index]).toBeTruthy()
    expect(row.get('img').attributes('alt')).toBe('')
    expect(row.findAll('button').map((button) => button.attributes('aria-describedby'))).toEqual([
      ids[index],
      ids[index],
    ])
  }
})

it('keeps focus on the same file when upload actions change', async () => {
  const first = Promise.withResolvers<{ id: string }>()
  const second = Promise.withResolvers<{ id: string }>()
  const retry = Promise.withResolvers<{ id: string }>()
  const upload = vi
    .fn<Upload>()
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
    .mockReturnValueOnce(retry.promise)
  const app = mountUploader(upload)
  await app.select(png('first'), png('second'))
  const row = app.wrapper.get('li')
  const action = (label: string) => row.get<HTMLButtonElement>(`[aria-label="${label}"]`).element
  action('Cancel').focus()
  first.reject(new Error('offline'))
  await flushPromises()
  expect(document.activeElement).toBe(action('Retry'))

  action('Retry').click()
  await flushPromises()
  expect(document.activeElement).toBe(action('Cancel'))
  action('Cancel').click()
  await flushPromises()
  expect(document.activeElement).toBe(action('Retry'))

  second.resolve({ id: 'second' })
  await flushPromises()
  expect(document.activeElement).toBe(action('Retry'))
})

it('moves focus to an adjacent file during removal and back to the picker when empty', async () => {
  const app = mountUploader()
  await app.select(png('first'), png('second'), png('third'))
  const first = app.wrapper.get<HTMLButtonElement>('li:first-child button').element
  const second = app.wrapper.get<HTMLButtonElement>('li:nth-child(2) button').element
  const third = app.wrapper.get<HTMLButtonElement>('li:last-child button').element
  second.focus()
  second.click()
  await nextTick()
  expect(document.activeElement).toBe(third)
  third.click()
  await nextTick()
  expect(document.activeElement).toBe(first)
  first.click()
  await nextTick()
  expect(document.activeElement).toBe(app.wrapper.get('.sketch-uploader__dropzone').element)
})

it('does not move uploader focus behind a covering dialog', async () => {
  const app = mountUploader()
  await app.select(png('first'), png('second'))
  const remove = app.wrapper.get<HTMLButtonElement>('li:first-child button').element
  const next = app.wrapper.get<HTMLButtonElement>('li:last-child button').element
  remove.focus()
  const dialog = document.createElement('div')
  document.body.appendChild(dialog)
  const top = vi.spyOn(focusTraps, 'getTopFocusTrap').mockReturnValue({
    container: dialog,
    focusFirst: vi.fn(),
  })
  const focusNext = vi.spyOn(next, 'focus')
  try {
    remove.click()
    await nextTick()
    expect(app.queue()).toHaveLength(1)
    expect(focusNext).not.toHaveBeenCalled()
    expect(document.activeElement).not.toBe(next)
  } finally {
    top.mockRestore()
    focusNext.mockRestore()
    dialog.remove()
  }
})

it('releases accepted preview URLs when a later file validator throws', async () => {
  const failure = new Error('Validation could not complete')
  const app = mountUploader(undefined, {
    validateFn: (file) => {
      if (file.name === 'second.png') throw failure
      return null
    },
  })
  const reportError = vi.fn()
  app.wrapper.vm.$.appContext.config.errorHandler = reportError
  await app.select(png('first'), png('second'))
  expect(reportError.mock.calls[0]?.[0]).toBe(failure)
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:owned')
  expect(app.queue()).toEqual([])
  expect(app.wrapper.emitted('selected')).toBeUndefined()
})

it('requires a fresh Enter press after removal moves focus to another file or the picker', async () => {
  const app = mountUploader()
  await app.select(png('first'), png('second'))
  const first = app.wrapper.get<HTMLButtonElement>('li:first-child button').element
  const second = app.wrapper.get<HTMLButtonElement>('li:last-child button').element
  const picker = app.wrapper.get('.sketch-uploader__dropzone').element
  const keydown = (key: string, repeat: boolean) =>
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true })
    )

  first.focus()
  for (const [remove, target] of [
    [first, second],
    [second, picker],
  ] as const) {
    remove.click()
    await nextTick()
    expect(document.activeElement).toBe(target)
    expect(keydown('Enter', true)).toBe(false)
    expect(keydown('Tab', true)).toBe(true)
    expect(keydown('Enter', false)).toBe(true)
  }
})

it('does not reclaim focus after a failed remote deletion', async () => {
  const pending = Promise.withResolvers<void>()
  const app = mountUploader(vi.fn<Upload>().mockResolvedValue({ id: 'uploaded' }))
  await app.wrapper.setProps({ deleteFn: () => pending.promise })
  await app.select(png('first'), png('second'))
  const remove = app.wrapper.get<HTMLButtonElement>('[aria-label="Remove"]').element
  remove.focus()
  remove.click()
  await nextTick()
  expect(document.activeElement).toBe(app.wrapper.get('li:last-child button').element)

  const picker = app.wrapper.get<HTMLButtonElement>('.sketch-uploader__dropzone').element
  picker.focus()
  pending.reject(new Error('offline'))
  await flushPromises()
  expect(document.activeElement).toBe(picker)
  expect(
    app.wrapper.get<HTMLButtonElement>('li:first-child [aria-label="Retry"]').element.disabled
  ).toBe(false)
})

it('stops emitting simulated progress at the limit and still reports completion', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const pending = Promise.withResolvers<{ id: string }>()
  const app = mountUploader(() => pending.promise)
  await app.select(png('slow'))

  await vi.advanceTimersByTimeAsync(1_500)
  expect(app.queue()[0]).toMatchObject({ progress: 86, status: 'uploading' })
  const changes = app.wrapper.emitted('queueChange')?.length
  await vi.advanceTimersByTimeAsync(9_000)
  expect(app.wrapper.emitted('queueChange')?.length).toBe(changes)
  expect(vi.getTimerCount()).toBe(0)

  pending.resolve({ id: 'done' })
  await flushPromises()
  expect(app.queue()[0]).toMatchObject({ progress: 100, status: 'success', remoteId: 'done' })
  expect(app.wrapper.emitted('uploaded')).toHaveLength(1)
})

it('announces the file status when an asynchronous upload completes', async () => {
  const pending = Promise.withResolvers<{ id: string }>()
  const app = mountUploader(() => pending.promise)
  await app.select(png('photo'))

  const status = app.wrapper.get('[role="status"]')
  expect(status.attributes('aria-atomic')).toBe('true')
  expect(status.text()).toBe('uploader.status.uploading')

  pending.resolve({ id: 'uploaded' })
  await flushPromises()
  expect(status.text()).toBe('uploader.status.success')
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

it('retries a canceled file in a full queue without reselecting or duplicating it', async () => {
  const first = Promise.withResolvers<{ id: string }>()
  const retry = Promise.withResolvers<{ id: string }>()
  const upload = vi
    .fn<Upload>()
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(retry.promise)
  const app = mountUploader(upload)
  await app.wrapper.setProps({ maxFiles: 1 })
  const file = png('camera')
  await app.select(file)
  const original = app.queue()[0]!
  await app.wrapper.get('[aria-label="Cancel"]').trigger('click')
  expect(upload).toHaveBeenCalledOnce()
  expect(upload.mock.calls[0]![1].aborted).toBe(true)
  await app.wrapper.get('.is-canceled [aria-label="Retry"]').trigger('click')
  expect(upload).toHaveBeenCalledTimes(2)
  expect(upload.mock.calls[1]![0]).toBe(file)
  expect(upload.mock.calls[1]![1].aborted).toBe(false)

  first.resolve({ id: 'stale' })
  await flushPromises()
  expect(app.queue()).toMatchObject([{ id: original.id, status: 'uploading', remoteId: null }])
  expect(app.wrapper.emitted('uploaded')).toBeUndefined()
  retry.resolve({ id: 'current' })
  await flushPromises()
  expect(app.queue()).toMatchObject([{ id: original.id, status: 'success', remoteId: 'current' }])
  expect(app.wrapper.emitted('uploaded')).toHaveLength(1)
  expect(app.wrapper.emitted('selected')).toHaveLength(1)
  expect(URL.createObjectURL).toHaveBeenCalledOnce()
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

it.each(['picker', 'drop'] as const)(
  'checks the total comment-image size across one %s batch before uploading',
  async (selection) => {
    const upload = vi.fn<Upload>().mockImplementation(async (file) => ({ id: file.name }))
    const app = mountUploader(upload, {
      maxFiles: COMMENT_IMAGE_LIMITS.MAX_IMAGES_PER_COMMENT,
      validateFn(file, queued) {
        const result = commentService.validateImageFiles([...queued.map((item) => item.file), file])
        return result.valid ? null : (result.error ?? 'invalid')
      },
    })
    const files = Array.from({ length: 6 }, (_, index) => {
      const file = png(String(index))
      Object.defineProperty(file, 'size', {
        value: COMMENT_IMAGE_LIMITS.MAX_FILE_SIZE_MB * 1024 * 1024,
      })
      return file
    })
    await app.select(files[0]!)
    if (selection === 'picker') await app.select(...files.slice(1))
    else {
      await app.wrapper.get('.sketch-uploader__dropzone').trigger('drop', {
        dataTransfer: { files: files.slice(1) },
      })
      await flushPromises()
    }

    expect(app.queue().map((item) => item.file)).toEqual(files.slice(0, 5))
    expect(upload).toHaveBeenCalledTimes(5)
    expect(app.wrapper.emitted('error')).toEqual([['comment.image.totalSizeTooLarge']])
  }
)

it('uses remaining slots for valid files after rejecting an earlier file in the same batch', async () => {
  const app = mountUploader(undefined, {
    maxFiles: 2,
    validateFn: (file) => (file.name.startsWith('bad') ? 'unsupported' : null),
  })
  const existing = png('existing')
  const valid = png('valid')
  await app.select(existing)
  await app.select(png('bad'), valid, png('overflow'))

  expect(app.queue().map((item) => item.file)).toEqual([existing, valid])
  expect(app.wrapper.emitted('error')).toEqual([['unsupported'], ['uploader.errors.queueLimit']])
})
it('does not offer to accept dragged text as a file', async () => {
  const { wrapper } = mountUploader()
  const zone = wrapper.get('.sketch-uploader__dropzone')
  const textDrag = { dataTransfer: { types: ['text/plain'], dropEffect: 'copy' } }

  await zone.trigger('dragenter', textDrag)
  await zone.trigger('dragover', textDrag)
  expect(zone.classes()).not.toContain('is-drag-active')
  expect(textDrag.dataTransfer.dropEffect).toBe('none')
})

it('clears file drag feedback when disabled and waits for a new drag event on re-enable', async () => {
  const { wrapper } = mountUploader()
  const zone = wrapper.get('.sketch-uploader__dropzone')
  const fileDrag = { dataTransfer: { types: ['Files'] } }
  await zone.trigger('dragenter', fileDrag)
  expect(zone.classes()).toContain('is-drag-active')

  await wrapper.setProps({ disabled: true })
  expect(zone.classes()).not.toContain('is-drag-active')
  await wrapper.setProps({ disabled: false })
  expect(zone.classes()).not.toContain('is-drag-active')
  await zone.trigger('dragover', fileDrag)
  expect(zone.classes()).toContain('is-drag-active')
  await zone.trigger('dragleave')
  expect(zone.classes()).not.toContain('is-drag-active')
})

it('ignores late selections and drops while disabled and after unmount', async () => {
  const upload = vi.fn<Upload>().mockResolvedValue({ id: 'uploaded' })
  const app = mountUploader(upload)
  const input = app.wrapper.get<HTMLInputElement>('input[type=file]').element
  const dropzone = app.wrapper.get('.sketch-uploader__dropzone').element
  const file = png('late')

  async function dispatchLateEvents() {
    Object.defineProperty(input, 'files', { configurable: true, value: [file] })
    input.dispatchEvent(new Event('change', { bubbles: true }))
    const drop = Object.assign(new Event('drop'), { dataTransfer: { files: [file] } })
    dropzone.dispatchEvent(drop)
    await flushPromises()
  }

  await app.wrapper.setProps({ disabled: true })
  await dispatchLateEvents()
  expect(URL.createObjectURL).not.toHaveBeenCalled()
  expect(upload).not.toHaveBeenCalled()
  expect(app.queue()).toEqual([])

  await app.wrapper.setProps({ disabled: false })
  await app.select(file)
  expect(upload).toHaveBeenCalledExactlyOnceWith(file, expect.any(AbortSignal))

  app.wrapper.unmount()
  await dispatchLateEvents()
  expect(URL.createObjectURL).toHaveBeenCalledOnce()
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:owned')
  expect(upload).toHaveBeenCalledOnce()
})

it('aborts a pending upload and clears its resources when unmounted', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const pending = Promise.withResolvers<{ id: string }>()
  const upload = vi.fn<Upload>().mockReturnValue(pending.promise)
  const app = mountUploader(upload)
  const file = png('pending')

  await app.select(file)

  const signal = upload.mock.calls[0]![1]
  expect(signal.aborted).toBe(false)
  expect(vi.getTimerCount()).toBe(1)

  app.wrapper.unmount()

  expect(signal.aborted).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:owned')
  const queueChanges = app.wrapper.emitted('queueChange')?.length

  pending.resolve({ id: 'late' })
  await flushPromises()

  expect(app.wrapper.emitted('uploaded')).toBeUndefined()
  expect(app.wrapper.emitted('error')).toBeUndefined()
  expect(app.wrapper.emitted('queueChange')).toHaveLength(queueChanges!)
})

it('locks queue actions while disabled and restores them afterward', async () => {
  const pending = Promise.withResolvers<{ id: string }>()
  const upload = vi
    .fn<Upload>()
    .mockReturnValueOnce(pending.promise)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ id: 'uploaded' })
    .mockResolvedValueOnce({ id: 'retried' })
  const remove = vi.fn().mockResolvedValue(undefined)
  const app = mountUploader(upload)
  await app.wrapper.setProps({ deleteFn: remove })
  await app.select(png('pending'), png('failed'), png('uploaded'))

  const cancel = app.wrapper.get<HTMLButtonElement>('[aria-label="Cancel"]')
  const retry = app.wrapper.get<HTMLButtonElement>('[aria-label="Retry"]')
  const removeUploaded = app.wrapper.get<HTMLButtonElement>('.is-success [aria-label="Remove"]')
  await app.wrapper.setProps({ disabled: true })
  expect(
    app.wrapper.findAll<HTMLButtonElement>('button').every((button) => button.element.disabled)
  ).toBe(true)

  cancel.element.click()
  retry.element.click()
  removeUploaded.element.click()
  await flushPromises()
  expect(upload).toHaveBeenCalledTimes(3)
  expect(upload.mock.calls[0]![1].aborted).toBe(false)
  expect(remove).not.toHaveBeenCalled()
  expect(app.queue()).toHaveLength(3)

  await app.wrapper.setProps({ disabled: false })
  await cancel.trigger('click')
  await retry.trigger('click')
  await removeUploaded.trigger('click')
  await flushPromises()
  expect(upload.mock.calls[0]![1].aborted).toBe(true)
  expect(upload).toHaveBeenCalledTimes(4)
  expect(remove).toHaveBeenCalledOnce()
  expect(app.queue().map((item) => item.status)).toEqual(['canceled', 'success'])
})

it('keeps a failed deletion available for retry and sends one request at a time', async () => {
  const pending = Promise.withResolvers<void>()
  const remove = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValueOnce(undefined)
  const app = mountUploader(vi.fn<Upload>().mockResolvedValue({ id: 'uploaded' }))
  await app.wrapper.setProps({ deleteFn: remove })
  await app.select(png('uploaded'))
  const item = app.queue()[0]!
  const button = app.wrapper.get<HTMLButtonElement>('[aria-label="Remove"]')

  button.element.click()
  button.element.click()
  await nextTick()
  expect(remove).toHaveBeenCalledExactlyOnceWith(item)
  expect(button.element.disabled).toBe(true)
  expect(button.attributes('aria-busy')).toBe('true')
  expect(app.queue()).toEqual([{ ...item, status: 'removing' }])

  pending.reject(new Error('offline'))
  await flushPromises()
  const retry = app.wrapper.get<HTMLButtonElement>('[aria-label="Retry"]')
  expect(retry.element.disabled).toBe(false)
  expect(app.wrapper.emitted('error')).toEqual([['offline']])
  expect(app.wrapper.emitted('removed')).toBeUndefined()
  expect(URL.revokeObjectURL).not.toHaveBeenCalled()
  expect(app.queue()).toEqual([
    { ...item, status: 'remove-error', error: 'uploader.errors.removeFailed' },
  ])

  await retry.trigger('click')
  await flushPromises()
  expect(remove).toHaveBeenCalledTimes(2)
  expect(app.queue()).toEqual([])
  expect(app.wrapper.emitted('removed')).toEqual([[item.id]])
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:owned')
})

it.each(['success', 'failure'] as const)(
  'ignores a late deletion %s after the queue is cleared',
  async (outcome) => {
    const pending = Promise.withResolvers<void>()
    const app = mountUploader(vi.fn<Upload>().mockResolvedValue({ id: 'uploaded' }))
    await app.wrapper.setProps({ deleteFn: () => pending.promise })
    await app.select(png('uploaded'))
    await app.wrapper.get('[aria-label="Remove"]').trigger('click')
    app.wrapper.vm.clear()
    const queueChanges = app.wrapper.emitted('queueChange')?.length

    if (outcome === 'success') pending.resolve()
    else pending.reject(new Error('offline'))
    await flushPromises()

    expect(app.queue()).toEqual([])
    expect(app.wrapper.emitted('queueChange')).toHaveLength(queueChanges!)
    expect(app.wrapper.emitted('removed')).toBeUndefined()
    expect(app.wrapper.emitted('error')).toBeUndefined()
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:owned')
  }
)
