import { describe, expect, it } from 'vitest'
import { locales } from '../locale'
import { entries, newsFor } from './notes'

describe('release notes', () => {
  it('makes every entry publishable and available in every supported language', () => {
    expect(entries.length).toBeGreaterThan(0)
    for (const entry of entries) {
      expect(entry.id).toMatch(/^\d{4}-\d{2}-\d{2}-[a-z0-9-]+$/)
      expect(new Date(entry.id.slice(0, 10)).toISOString().slice(0, 10)).toBe(entry.id.slice(0, 10))
      expect(['new', 'improved', 'fixed']).toContain(entry.type)
      expect(['all', 'admin']).toContain(entry.audience)
      for (const lang of locales) {
        expect(entry[lang].title.trim()).not.toBe('')
        expect(entry[lang].body.trim()).not.toBe('')
      }
    }
    expect(newsFor(false).every((entry) => entry.audience === 'all')).toBe(true)
  })
})
