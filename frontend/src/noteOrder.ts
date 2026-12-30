import type { CardMove, Column, Locale, Note, SavedView } from './api/client'
import { kindLabels, translate } from './locale'

export const defaultView: SavedView = {
  board: false,
  sort_by: 'created_at',
  direction: 'desc',
  kind: null,
  tag: null,
}

export function sortNotes(
  notes: Note[],
  { sort_by, direction }: SavedView,
  columns: Column[],
  locale: Locale,
) {
  const sign = direction === 'asc' ? 1 : -1
  const text = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' })
  const types = kindLabels(translate(locale))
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
