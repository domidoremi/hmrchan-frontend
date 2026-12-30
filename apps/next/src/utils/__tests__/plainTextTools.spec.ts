import { describe, expect, it } from 'vitest'
import { applyPlainTextSnippet } from '../plainTextTools'

describe('plain-text toolbar insertion', () => {
  it.each([
    { action: 'quote', expected: 'before > selected text after' },
    { action: 'code', expected: 'before ```text\nselected text\n``` after' },
  ] as const)('preserves selected text when applying $action', ({ action, expected }) => {
    const result = applyPlainTextSnippet('before selected text after', action, 7, 20)

    expect(result.value).toBe(expected)
    expect(result.value.slice(result.caretStart, result.caretEnd)).toBe('selected text')
  })

  it.each([
    { action: 'quote', expected: '> 第一行\n> \n> last line', selected: '第一行\n> \n> last line' },
    {
      action: 'code',
      expected: '```text\n第一行\n\nlast line\n```',
      selected: '第一行\n\nlast line',
    },
  ] as const)(
    'keeps every selected line when applying $action',
    ({ action, expected, selected }) => {
      const source = '第一行\n\nlast line'
      const result = applyPlainTextSnippet(source, action, 0, source.length)

      expect(result.value).toBe(expected)
      expect(result.value.slice(result.caretStart, result.caretEnd)).toBe(selected)
    }
  )

  it.each([
    { action: 'emoji', value: 'draft ✨ ', caret: 8 },
    { action: 'mention', value: 'draft @', caret: 7 },
    { action: 'link', value: 'draft https://', caret: 14 },
    { action: 'quote', value: 'draft > ', caret: 8 },
    { action: 'code', value: 'draft ```text\n\n```', caret: 14 },
  ] as const)(
    'keeps the existing empty-selection $action insertion',
    ({ action, value, caret }) => {
      expect(applyPlainTextSnippet('draft', action, 5, 5)).toEqual({
        value,
        caretStart: caret,
        caretEnd: caret,
      })
    }
  )

  it.each([
    { action: 'emoji', value: 'before ✨  after', caret: 9 },
    { action: 'mention', value: 'before @ after', caret: 8 },
    { action: 'link', value: 'before https:// after', caret: 15 },
  ] as const)(
    'still replaces the selection for the short $action snippet',
    ({ action, value, caret }) => {
      expect(applyPlainTextSnippet('before selected text after', action, 7, 20)).toEqual({
        value,
        caretStart: caret,
        caretEnd: caret,
      })
    }
  )
})
