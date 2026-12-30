import { createContext, useContext } from 'react'
import type { Column, Locale } from './api/client'
import { de } from './locales/de'
import { en, type Messages } from './locales/en'
import { es } from './locales/es'
import { fr } from './locales/fr'

export const messages = { es, en, de, fr } satisfies Record<Locale, Messages>
export const locales = Object.keys(messages) as Locale[]
export const LocaleContext = createContext<Locale>('en')

export function browserLocale(language = navigator.language): Locale {
  const primary = language.split('-')[0].toLowerCase()
  return locales.find((locale) => locale === primary) ?? 'en'
}

export function useLocale() {
  const locale = useContext(LocaleContext)
  return { locale, t: messages[locale] }
}

export function audioSize(bytes: number, locale: Locale) {
  const units = messages[locale].capture
  if (bytes < 1000) return `${bytes} ${units.bytes}`
  const mb = bytes >= 1_000_000
  const value = bytes / (mb ? 1_000_000 : 1000)
  return `${value.toLocaleString(locale, { maximumFractionDigits: 2 })} ${mb ? units.megabytes : units.kilobytes}`
}

export function decimalInput(value: string | null, locale: Locale) {
  if (value === null) return ''
  // Preserve every digit of the API's decimal string, without grouping or rounding.
  const parts = new Intl.NumberFormat(locale).formatToParts(1.1)
  return value.replace('.', parts.find((part) => part.type === 'decimal')!.value)
}

export function columnName(column: Column, t: Messages) {
  if (column.name) return column.name
  if (column.id === 'todo' || column.id === 'doing' || column.id === 'done') return t.columns[column.id]
  return column.id
}

export function errorText(t: Messages, code: string) {
  const errors: Record<string, string> = t.errors
  return Object.hasOwn(errors, code) ? errors[code] : t.errors.unavailable
}
