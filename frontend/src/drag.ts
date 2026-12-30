import { useEffect, useRef, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { holdDelay, holdTolerance } from './ContextMenu'

export type DragPress = (event: ReactPointerEvent<HTMLElement>, openMenu: () => void) => void

interface Gesture {
  hold: () => void
  preview: (x: number, y: number) => boolean
  drop: (x: number, y: number) => void
  clear: () => void
  openMenu: () => void
}

export function useDragGesture(items: readonly unknown[]) {
  const root = useRef<HTMLDivElement>(null)
  const stop = useRef<(() => void) | null>(null)
  const suppressClick = useRef(false)
  useEffect(() => () => stop.current?.(), [items])

  function start(event: ReactPointerEvent<HTMLElement>, gesture: Gesture) {
    const container = root.current
    if (!container || !event.isPrimary || event.button !== 0 || event.ctrlKey) return
    const { pointerId, pointerType, clientX: startX, clientY: startY } = event
    const touch = pointerType === 'touch'
    const controller = new AbortController()
    const { signal } = controller
    let held = false
    let moving = false
    let frame = 0
    const timer = window.setTimeout(() => {
      held = true
      gesture.hold()
    }, holdDelay)

    function finish(preventClick: boolean) {
      clearTimeout(timer)
      cancelAnimationFrame(frame)
      controller.abort()
      stop.current = null
      suppressClick.current = preventClick
      gesture.clear()
    }
    const cancel = () => finish(true)

    function preview(x: number, y: number) {
      // Keep resolving drop targets while an edge scroll moves them under a still pointer.
      if (gesture.preview(x, y)) frame = requestAnimationFrame(() => preview(x, y))
    }

    function move(e: PointerEvent) {
      if (e.pointerId !== pointerId || e.pointerType !== pointerType) return
      if (!moving && Math.hypot(e.clientX - startX, e.clientY - startY) <= holdTolerance) return
      if (touch && !held) return cancel()
      clearTimeout(timer)
      moving = true
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => preview(e.clientX, e.clientY))
    }

    function release(e: PointerEvent) {
      if (e.pointerId !== pointerId || e.pointerType !== pointerType) return
      finish(held || moving)
      if (moving) gesture.drop(e.clientX, e.clientY)
      else if (touch && held) gesture.openMenu()
    }

    stop.current = cancel
    // Leave native scrolling alone until the finger has deliberately held the item.
    container.addEventListener(
      'touchmove',
      (e) => {
        if (held && e.cancelable) e.preventDefault()
      },
      { passive: false, signal },
    )
    window.addEventListener(
      'scroll',
      () => {
        if (!moving) cancel()
      },
      { capture: true, signal },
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

  function suppress(event: MouseEvent) {
    event.preventDefault()
    event.stopPropagation()
  }

  const dragProps = {
    ref: root,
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
  return { start, dragProps }
}
