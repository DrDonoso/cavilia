import type { Locale } from '../api/client'

interface Entry {
  type: 'new' | 'improved' | 'fixed'
  audience: 'all' | 'admin'
  es: { title: string; body: string }
  en: { title: string; body: string }
}
const files = import.meta.glob<Entry>('./notes/*.json', { eager: true, import: 'default' })
export const entries = Object.entries(files)
  .map(([path, value]) => ({ ...value, id: path.slice('./notes/'.length, -5) }))
  .sort((a, b) => b.id.localeCompare(a.id))

export function newsFor(isAdmin: boolean) {
  return entries.filter((entry) => entry.audience === 'all' || isAdmin)
}

export function monthLabel(month: string, locale: Locale) {
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(
    new Date(`${month}-01T12:00:00`),
  )
}
