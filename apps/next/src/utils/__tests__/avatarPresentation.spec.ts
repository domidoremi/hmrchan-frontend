import { afterEach, describe, expect, it, vi } from 'vitest'
import { getAvatarFallbackLabel, resolveAvatarSrc } from '../avatarPresentation'

afterEach(() => vi.unstubAllGlobals())

describe('avatarPresentation', () => {
  it('normalizes avatar urls through the shared helper', () => {
    expect(resolveAvatarSrc('/uploads/avatars/test.jpg')).toBeUndefined()
    expect(resolveAvatarSrc('https://i.ytimg.com/vi/demo/maxresdefault.jpg')).toBe(
      'https://i.ytimg.com/vi/demo/hqdefault.jpg'
    )
  })

  it('returns undefined for blocked high-risk external avatar urls', () => {
    expect(resolveAvatarSrc('https://p16-sign-sg.tiktokcdn.com/avatar.jpeg')).toBeUndefined()
    expect(resolveAvatarSrc('https://pbs.twimg.com/profile_images/demo/avatar.jpg')).toBeUndefined()
  })

  it('returns undefined when there is no usable avatar source', () => {
    expect(resolveAvatarSrc(null)).toBeUndefined()
    expect(resolveAvatarSrc(undefined)).toBeUndefined()
    expect(resolveAvatarSrc('')).toBeUndefined()
  })

  it('builds a fallback label from the first non-empty candidate', () => {
    expect(getAvatarFallbackLabel(null, '  ', 'momi')).toBe('M')
    expect(getAvatarFallbackLabel(undefined, 'Alice', 'bob')).toBe('A')
    expect(getAvatarFallbackLabel(null, undefined, '')).toBe('?')
  })

  it.each([
    ['😀 reader', '😀'],
    ['𠮷田', '𠮷'],
    ['e\u0301lodie', 'E\u0301'],
    ['🇯🇵 reader', '🇯🇵'],
    ['👩🏽‍💻 reader', '👩🏽‍💻'],
  ])('preserves the first grapheme of %s', (name, expected) => {
    expect(getAvatarFallbackLabel(null, `  ${name}  `, 'Alice')).toBe(expected)
  })

  it.each([
    ['😀 reader', '😀'],
    ['𠮷田', '𠮷'],
    ['alice', 'A'],
  ])('keeps complete code points without Intl.Segmenter for %s', (name, expected) => {
    vi.stubGlobal('Intl', Object.create(Intl, { Segmenter: { value: undefined } }))

    expect(getAvatarFallbackLabel(name)).toBe(expected)
  })
})
