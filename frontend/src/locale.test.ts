import { describe, expect, it } from 'vitest'
import { audioSize, browserLocale, columnName, decimalInput, errorText, messages } from './locale'

describe('language selection and formatting', () => {
  it.each([
    ['de-AT', 'de'],
    ['FR-ca', 'fr'],
    ['es-MX', 'es'],
    ['en-GB', 'en'],
    ['it-IT', 'en'],
    ['des', 'en'],
  ])('matches the primary language of %s or falls back to English', (tag, expected) => {
    expect(browserLocale(tag)).toBe(expected)
  })

  it.each(['de', 'fr'] as const)('preserves the full decimal quota when editing in %s', (locale) => {
    expect(decimalInput('9876543210.0123456789', locale)).toBe('9876543210,0123456789')
    expect(decimalInput('0', locale)).toBe('0')
    expect(decimalInput(null, locale)).toBe('')
  })

  it('formats audio sizes with local units and separators', () => {
    expect(audioSize(1_250_000, 'fr')).toBe('1,25 Mo')
    expect(audioSize(12_300, 'de')).toBe('12,3 KB')
    expect(audioSize(1_250_000, 'en')).toBe('1.25 MB')
  })

  it('translates default columns but leaves custom names alone', () => {
    const column = { id: 'doing', name: '' }
    expect(columnName(column, messages.de)).toBe('In Arbeit')
    expect(columnName(column, messages.fr)).toBe('En cours')
    expect(columnName({ ...column, name: 'QA' }, messages.fr)).toBe('QA')
  })

  it('uses the selected language for both known errors and the generic error', () => {
    expect(errorText(messages.fr, 'invalid_login')).toContain('mot de passe')
    expect(errorText(messages.de, 'unexpected')).toContain('Versuche es erneut')
  })
})
