import type { CardMove, Column, Locale, Note, SavedView } from './api/client'
import { messages } from './locale'

export const defaultView: SavedView = {
  board: false,
  sort_by: 'created_at',
  direction: 'desc',
  kinds: [],
  kind_mode: 'include',
  tags: [],
  column_ids: [],
}

function sameSelection(a: string[], b: string[]) {
  if (a.length !== b.length) return false
  const selected = new Set(a)
  return b.every((value) => selected.has(value))
}

export function sameView(view: SavedView, saved: SavedView) {
  return (
    view.board === saved.board &&
    view.sort_by === saved.sort_by &&
    view.direction === saved.direction &&
    sameSelection(view.column_ids, saved.column_ids) &&
    sameSelection(view.kinds, saved.kinds) &&
    view.kind_mode === saved.kind_mode &&
    sameSelection(view.tags, saved.tags)
  )
}

export function pruneViewColumns(view: SavedView, columns: Column[]) {
  const column_ids = view.column_ids.filter((id) => columns.some((column) => column.id === id))
  return column_ids.length === view.column_ids.length ? view : { ...view, column_ids }
}

export function filterNotes(notes: Note[], query: string, view = defaultView) {
  const term = query.trim().toLowerCase()
  const { column_ids, kinds, kind_mode } = view
  const tags = new Set(view.tags)
  return notes.filter((note) => {
    if (column_ids.length && (!note.column_id || !column_ids.includes(note.column_id))) return false
    if (kinds.length) {
      const selected = kinds.includes(note.kind)
      if (kind_mode === 'include' ? !selected : selected) return false
    }
    if (tags.size && !note.tags.some((tag) => tags.has(tag))) return false
    return (
      !term ||
      [note.title, note.content, ...note.tags.map((tag) => `#${tag}`)].some((text) =>
        text.toLowerCase().includes(term),
      )
    )
  })
}

export function sortNotes(
  notes: Note[],
  { sort_by, direction }: SavedView,
  columns: Column[],
  locale: Locale,
) {
  const sign = direction === 'asc' ? 1 : -1
  const text = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' })
  const types = messages[locale].kinds
  const states = new Map(columns.map((column, index) => [column.id, index]))
  const stateIndex = (note: Note) => states.get(note.column_id ?? '') ?? columns.length
  function compare(a: Note, b: Note) {
    switch (sort_by) {
      case 'created_at':
      case 'updated_at':
        return Date.parse(a[sort_by]) - Date.parse(b[sort_by])
      case 'title':
      case 'content':
        return text.compare(a[sort_by], b[sort_by])
      case 'kind':
        return text.compare(types[a.kind], types[b.kind])
      case 'column_id':
        return stateIndex(a) - stateIndex(b)
      case 'tags':
        return text.compare(a.tags[0] ?? '', b.tags[0] ?? '')
      case 'reviewed':
        return Number(a.reviewed) - Number(b.reviewed)
    }
  }
  return [...notes].sort((a, b) => {
    if (sort_by === 'tags') {
      if (a.tags.length && !b.tags.length) return -1
      if (b.tags.length && !a.tags.length) return 1
    }
    return sign * compare(a, b) || Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id
  })
}

export function columnCards(notes: Note[], columnId: string) {
  // Unpositioned cards keep the API's newest-first order above the ranked cards.
  return notes
    .filter((note) => note.column_id === columnId)
    .sort((a, b) => (a.board_position ?? -1) - (b.board_position ?? -1))
}

export function placeCard(
  cards: Note[],
  card: Note,
  { anchor_id, side }: Pick<CardMove, 'anchor_id' | 'side'>,
) {
  const result = cards.filter((item) => item.id !== card.id)
  let index = side === 'before' ? 0 : result.length
  if (anchor_id !== null) {
    index = result.findIndex((item) => item.id === anchor_id)
    if (index === -1) return null
    if (side === 'after') index++
  }
  result.splice(index, 0, card)
  return result
}
