import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { defineComponent } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import { useLocaleConfig } from '../useLocaleConfig'

const wrappers: ReturnType<typeof mount>[] = []

function setup() {
  const state: { api?: ReturnType<typeof useLocaleConfig> } = {}
  const wrapper = mount(
    defineComponent({
      setup() {
        state.api = useLocaleConfig()
        return () => null
      },
    }),
    {
      global: {
        plugins: [createI18n({ legacy: false, locale: 'en', messages: { en: {} } })],
      },
    }
  )
  wrappers.push(wrapper)
  if (!state.api) throw new Error('useLocaleConfig was not initialized')
  return state.api
}

afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
})

describe('useLocaleConfig date formatting', () => {
  it('parses compact and colonized UTC offsets consistently', () => {
    const { formatDateTime } = setup()

    expect(formatDateTime('2026-04-14T08:30:00+0800')).toBe(
      formatDateTime('2026-04-14T08:30:00+08:00')
    )
  })

  it.each(['', '   ', 'not-a-date'])('returns no text for invalid date %j', (value) => {
    const { formatDate, formatDateTime, formatRelativeTime, formatSmartDate } = setup()

    expect(formatDate(value)).toBe('')
    expect(formatDateTime(value)).toBe('')
    expect(formatRelativeTime(value)).toBe('')
    expect(formatSmartDate(value)).toBe('')
  })

  it('treats timestamps without an offset as UTC', () => {
    const { formatDateTime } = setup()

    expect(formatDateTime('2026-04-14T08:30:00')).toBe(formatDateTime('2026-04-14T08:30:00Z'))
  })
})
