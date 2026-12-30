import { useEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { Backlog } from './api/client'
import { holdDelay } from './ContextMenu'

type Placement = { id: number; index: number; offset?: number }
export type BacklogPress = (event: ReactPointerEvent<HTMLElement>, edit: () => void) => void

export function useBacklogDrag(backlogs: Backlog[], save: (from: number, to: number) => Promise<void>) {
  const [placement, place] = useState<Placement | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const stop = useRef<(() => void) | null>(null)
  const suppressClick = useRef(false)
  useEffect(() => () => stop.current?.(), [backlogs])

  function press(from: number): BacklogPress {
    return (event, edit) => {
      const rows = list.current
      const nav = rows?.closest('nav')
      if (!rows || !nav || placement || !event.isPrimary || event.button !== 0 || event.ctrlKey) return
      const { pointerId, clientX: startX, clientY: startY } = event
      const touch = event.pointerType === 'touch'
      const id = backlogs[from].id
      const grab = startY - rows.children[from].getBoundingClientRect().top
      const controller = new AbortController()
      const { signal } = controller
      let held = false
      let moving = false
      let frame = 0
      const timer = window.setTimeout(() => {
        held = true
        place({ id, index: from, offset: 0 })
      }, holdDelay)

      function finish(preventClick: boolean) {
        clearTimeout(timer)
        cancelAnimationFrame(frame)
        controller.abort()
        stop.current = null
        suppressClick.current = preventClick
        place(null)
      }
      const cancel = () => finish(true)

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

      const preview = (x: number, y: number) => {
        const rect = nav.getBoundingClientRect()
        if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
          const before = nav.scrollTop
          if (y < rect.top + 32) {
            const hidden = rect.top - rows.getBoundingClientRect().top
            if (hidden > 0) nav.scrollTop -= Math.min(6, hidden)
          } else if (y > rect.bottom - 32) nav.scrollTop += 6
          if (before !== nav.scrollTop) frame = requestAnimationFrame(() => preview(x, y))
        }
        place(locate(x, y))
      }

      function move(e: PointerEvent) {
        if (e.pointerId !== pointerId) return
        if (!moving && Math.hypot(e.clientX - startX, e.clientY - startY) < 10) return
        if (touch && !held) return cancel()
        clearTimeout(timer)
        moving = true
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(() => preview(e.clientX, e.clientY))
      }

      function release(e: PointerEvent) {
        if (e.pointerId !== pointerId) return
        const target = moving && locate(e.clientX, e.clientY)
        finish(held || moving)
        if (target && target.index !== from) {
          place({ id, index: target.index })
          void save(from, target.index).finally(() => place(null))
        } else if (touch && held && !moving) edit()
      }

      stop.current = cancel
      // Leave native scrolling alone until the finger has deliberately held the row.
      rows.addEventListener(
        'touchmove',
        (e) => {
          if (held && e.cancelable) e.preventDefault()
        },
        { passive: false, signal },
      )
      nav.addEventListener(
        'scroll',
        () => {
          if (!moving) cancel()
        },
        { signal },
      )
      window.addEventListener('pointermove', move, { signal })
      window.addEventListener('pointerup', release, { signal })
      window.addEventListener('pointercancel', cancel, { signal })
      window.addEventListener('pointerdown', cancel, { signal, capture: true })
      window.addEventListener('blur', cancel, { signal })
      window.addEventListener(
        'keydown',
        (e) => {
          if (e.key === 'Escape') cancel()
        },
        { signal },
      )
    }
  }

  function suppress(event: MouseEvent) {
    event.preventDefault()
    event.stopPropagation()
  }

  const listProps = {
    ref: list,
    onPointerDownCapture() {
      suppressClick.current = false
    },
    onClickCapture(event: MouseEvent) {
      if (suppressClick.current && event.detail) suppress(event)
    },
    onContextMenuCapture(event: MouseEvent) {
      if (stop.current || suppressClick.current) suppress(event)
    },
  }
  return { listProps, press, placement }
}
