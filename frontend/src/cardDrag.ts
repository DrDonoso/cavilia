import { useState } from 'react'
import type { CardMove, Note } from './api/client'
import { useDragGesture, type DragPress } from './drag'

export type CardTarget = Pick<CardMove, 'column_id' | 'anchor_id' | 'side'>
interface Drag {
  note: Note
  target: CardTarget | null
  pointer?: { x: number; y: number }
}

function locate(board: HTMLElement, source: HTMLElement, x: number, y: number): CardTarget | null {
  const lane = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-column-id]')
  const column_id = lane?.dataset.columnId
  if (!lane || lane.parentElement !== board || !column_id) return null
  const cards = Array.from(lane.querySelectorAll<HTMLElement>('[data-card-id]'))
  if (!cards.length) return { column_id, anchor_id: null, side: 'after' }

  const from = cards.indexOf(source)
  const hit = cards.findIndex((card) => y <= card.getBoundingClientRect().bottom)
  const index = hit === -1 ? cards.length - 1 : hit
  const anchor = cards[index]
  const rect = anchor.getBoundingClientRect()
  const distance = y - (rect.top + rect.height / 2)
  // A drop on the center of a neighbor should move in the direction of the drag.
  const after = Math.abs(distance) <= 1 ? index > from : distance > 0
  const slot = index + Number(after)
  if (from !== -1 && (slot === from || slot === from + 1)) return null
  return { column_id, anchor_id: Number(anchor.dataset.cardId), side: after ? 'after' : 'before' }
}

function scrollAtEdge(board: HTMLElement, x: number, y: number) {
  const rect = board.getBoundingClientRect()
  if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return false
  const left = board.scrollLeft
  const top = window.scrollY
  if (x < rect.left + 32) board.scrollLeft -= 8
  else if (x > rect.right - 32) board.scrollLeft += 8
  if (y < 40) window.scrollBy(0, -8)
  else if (y > window.innerHeight - 40) window.scrollBy(0, 8)
  return left !== board.scrollLeft || top !== window.scrollY
}

export function useCardDrag(notes: Note[], move: (note: Note, target: CardTarget) => void) {
  const { start, dragProps } = useDragGesture(notes)
  const [drag, setDrag] = useState<Drag | null>(null)

  function press(note: Note): DragPress {
    return (event, openMenu) => {
      const board = dragProps.ref.current
      const card = event.currentTarget
      if (!board) return
      start(event, {
        openMenu,
        hold: () => setDrag({ note, target: null }),
        clear: () => setDrag(null),
        preview(x, y) {
          const scrolling = scrollAtEdge(board, x, y)
          setDrag({ note, target: locate(board, card, x, y), pointer: { x, y } })
          return scrolling
        },
        drop(x, y) {
          const target = locate(board, card, x, y)
          if (target) move(note, target)
        },
      })
    }
  }
  return { drag, dragProps, press }
}
