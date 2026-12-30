import { useState } from 'react'
import type { Backlog } from './api/client'
import { useDragGesture, type DragPress } from './drag'

type Placement = { id: number; index: number; offset?: number }

export function useBacklogDrag(backlogs: Backlog[], save: (from: number, to: number) => Promise<void>) {
  const [placement, place] = useState<Placement | null>(null)
  const { start, dragProps } = useDragGesture(backlogs)

  function press(from: number): DragPress {
    return (event, openMenu) => {
      const rows = dragProps.ref.current
      const nav = rows?.closest('nav')
      if (!rows || !nav || placement) return
      const id = backlogs[from].id
      const grab = event.clientY - rows.children[from].getBoundingClientRect().top

      const locate = (x: number, y: number) => {
        const row = document.elementFromPoint(x, y)?.closest('.backlog-row')
        if (!row || row.parentElement !== rows) return null
        const index = Array.from(rows.children).indexOf(row)
        // Don't let the translated link extend the scroll area past the last drop target.
        let offset = y - row.getBoundingClientRect().top - grab
        if (index === 0) offset = Math.max(0, offset)
        if (index === rows.childElementCount - 1) offset = Math.min(0, offset)
        return { id, index, offset }
      }

      start(event, {
        openMenu,
        hold: () => place({ id, index: from, offset: 0 }),
        clear: () => place(null),
        preview(x, y) {
          const rect = nav.getBoundingClientRect()
          const before = nav.scrollTop
          if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
            if (y < rect.top + 32) {
              const hidden = rect.top - rows.getBoundingClientRect().top
              if (hidden > 0) nav.scrollTop -= Math.min(6, hidden)
            } else if (y > rect.bottom - 32) nav.scrollTop += 6
          }
          place(locate(x, y))
          return before !== nav.scrollTop
        },
        drop(x, y) {
          const target = locate(x, y)
          if (!target || target.index === from) return
          place({ id, index: target.index })
          void save(from, target.index).finally(() => place(null))
        },
      })
    }
  }
  return { listProps: dragProps, press, placement }
}
