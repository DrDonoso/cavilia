import { describe, expect, it } from 'vitest'
import type { Note, SavedView } from './api/client'
import { sample } from './demo/sample'
import { defaultView, sortNotes } from './noteOrder'

const columns = [
  { id: 'z', name: 'Pendiente' },
  { id: 'a', name: 'Hecho' },
]
const first: Note = {
  ...sample('es').notes[0],
  id: 1,
  title: 'Álbum 2',
  content: 'Tinta',
  created_at: '2026-01-01T09:00:00Z',
  updated_at: '2026-01-03T12:00:00Z',
  kind: 'task',
  tags: ['tinta', 'azul'],
  column_id: 'z',
  reviewed: false,
}
const second: Note = {
  ...first,
  id: 2,
  title: 'album 10',
  content: 'Papel',
  created_at: '2026-01-01T10:00:00Z',
  updated_at: '2026-01-02T12:00:00Z',
  kind: 'idea',
  tags: ['papel'],
  column_id: 'a',
  reviewed: true,
}

describe('backlog list order', () => {
  const cases: [SavedView['sort_by'], number[]][] = [
    ['title', [1, 2]],
    ['content', [2, 1]],
    ['kind', [2, 1]],
    ['column_id', [1, 2]],
    ['created_at', [1, 2]],
    ['updated_at', [2, 1]],
    ['tags', [2, 1]],
    ['reviewed', [1, 2]],
  ]
  it.each(cases)('orders by %s in either direction without changing the source', (sort_by, ascending) => {
    const notes = [second, first]
    const order = (direction: SavedView['direction']) =>
      sortNotes(notes, { ...defaultView, sort_by, direction }, columns, 'es').map((n) => n.id)
    expect(order('asc')).toEqual(ascending)
    expect(order('desc')).toEqual([...ascending].reverse())
    expect(notes).toEqual([second, first])
  })

  it('sorts kinds by the labels shown in the active language', () => {
    const view = { ...defaultView, sort_by: 'kind', direction: 'asc' } as const
    expect(sortNotes([second, first], view, columns, 'de')).toEqual([first, second])
    expect(sortNotes([first, second], view, columns, 'fr')).toEqual([second, first])
  })

  it('keeps untagged notes last and breaks ties by creation time and ID', () => {
    const notes = [
      { ...second, tags: [] },
      first,
      { ...first, id: 3 },
      { ...second, id: 4, tags: first.tags },
    ]
    for (const direction of ['asc', 'desc'] as const) {
      const view: SavedView = { ...defaultView, sort_by: 'tags', direction }
      expect(sortNotes(notes, view, columns, 'es').map((n) => n.id)).toEqual([4, 3, 1, 2])
    }
  })
})
