import { beforeEach, expect, vi } from 'vitest'

export function mockCalendarDownloads() {
  const create = vi.fn<(file: Blob) => string>()
  const revoke = vi.fn<(url: string) => void>()
  const download = () =>
    document.querySelector<HTMLAnchorElement>('.notifications-dialog a[download]')

  beforeEach(() => {
    create.mockClear().mockImplementation(() => 'blob:calendar-' + create.mock.calls.length)
    revoke.mockClear()
    vi.stubGlobal(
      'URL',
      class extends URL {
        static override createObjectURL = create
        static override revokeObjectURL = revoke
      }
    )
  })

  async function readCalendar(target: number | HTMLAnchorElement) {
    const index =
      typeof target === 'number'
        ? target
        : create.mock.results.findIndex((result) => result.value === target.getAttribute('href'))
    const file = create.mock.calls[index]![0]
    expect(file.type).toBe('text/calendar;charset=utf-8')
    const text = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsText(file)
    })
    return text.replaceAll('\r\n ', '')
  }

  return { create, revoke, download, readCalendar }
}
