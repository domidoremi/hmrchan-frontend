import { describe, expect, it } from 'vitest'
import { generateCacheKey } from '../config'

describe('cache parameter keys', () => {
  it('keeps parameter delimiters inside their original values', () => {
    expect(generateCacheKey('search', { q: 'spring&sort=new' })).not.toBe(
      generateCacheKey('search', { q: 'spring', sort: 'new' })
    )
    expect(generateCacheKey('search', { 'q=title': 'spring' })).not.toBe(
      generateCacheKey('search', { q: 'title=spring' })
    )
  })

  it('distinguishes literal escape sequences from encoded delimiters', () => {
    expect(generateCacheKey('search', { q: 'spring&summer' })).not.toBe(
      generateCacheKey('search', { q: 'spring%26summer' })
    )
  })

  it('retains canonical ordering and ignores absent parameters', () => {
    expect(generateCacheKey('search', { q: '春', limit: 20, cursor: null })).toBe(
      generateCacheKey('search', { limit: 20, q: '春', cursor: undefined })
    )
    expect(generateCacheKey('search', {})).toBe(generateCacheKey('search', { q: null }))
  })

  it('does not reuse records written using the ambiguous legacy format', () => {
    expect(generateCacheKey('search', { q: 'spring' })).not.toBe('search:q=spring')
  })
})
