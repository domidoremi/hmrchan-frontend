import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { nextTick } from 'vue'
import Uploader from '../SketchDropUploader.vue'
import type { UploadQueueItem } from '@/types'
import { COMMENT_IMAGE_LIMITS, commentService } from '@/api/commentService'

vi.mock('@/api/client', () => ({ apiClient: {} }))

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

function mountUploader(
  uploadFn?: Upload,
  options: {
    maxFiles?: number
    validateFn?: (file: File, items: UploadQueueItem[]) => string | null
  } = {}
) {
  let queue: UploadQueueItem[] = []
  const wrapper = mount(Uploader, {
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
        createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false }),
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
