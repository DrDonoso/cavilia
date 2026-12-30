import { useEffect, useState, type RefObject } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowDown, LoaderCircle } from 'lucide-react'
import { holdTolerance, isMobileLayout } from './ContextMenu'
import { useLocale } from './locale'

const threshold = 80
const queries = ['session', 'workspace', 'accounts', 'invitations']

export function PullToRefresh({ page }: { page: RefObject<HTMLDivElement | null> }) {
  const { t } = useLocale()
  const client = useQueryClient()
  const [progress, setProgress] = useState<number | 'updating'>(0)
  const updating = progress === 'updating'

  useEffect(() => {
    const element = page.current
    if (!element || updating) return
    const controller = new AbortController()
    const { signal } = controller
    let start: { x: number; y: number; distance: number } | null = null

    function cancel() {
      if (!start) return
      start = null
      setProgress(0)
    }

    function blocked() {
      return (
        window.scrollY > 0 ||
        document.querySelector('dialog[open], .nav-open, .view-panel, .board.dragging') !== null
      )
    }

    function begin(event: TouchEvent) {
      cancel()
      if (
        event.touches.length !== 1 ||
        !isMobileLayout() ||
        blocked() ||
        (event.target instanceof Element &&
          event.target.closest('input, textarea, select, [contenteditable], audio, .swipe-action'))
      )
        return
      const touch = event.touches[0]
      start = { x: touch.clientX, y: touch.clientY, distance: 0 }
    }

    function move(event: TouchEvent) {
      if (!start) return
      if (event.defaultPrevented || event.touches.length !== 1 || blocked()) return cancel()
      const touch = event.touches[0]
      const dx = touch.clientX - start.x
      const dy = touch.clientY - start.y
      if (!start.distance && Math.hypot(dx, dy) <= holdTolerance) return
      if (dy <= Math.abs(dx)) return cancel()
      // Only take over a downward pull. Leave native scrolling and horizontal row actions alone.
      if (event.cancelable) event.preventDefault()
      start.distance = dy
      setProgress(Math.min(1, dy / threshold))
    }

    function release(event: TouchEvent) {
      if (!start || start.distance < threshold || event.touches.length || blocked()) return cancel()
      start = null
      setProgress('updating')
      void client
        .refetchQueries(
          {
            type: 'active',
            predicate: ({ queryKey: [key] }) => typeof key === 'string' && queries.includes(key),
          },
          { cancelRefetch: false },
        )
        .finally(() => setProgress(0))
    }

    element.addEventListener('touchstart', begin, { signal, passive: true })
    element.addEventListener('touchmove', move, { signal, passive: false })
    element.addEventListener('touchend', release, { signal })
    element.addEventListener('touchcancel', cancel, { signal })
    window.addEventListener('blur', cancel, { signal })
    return () => controller.abort()
  }, [client, page, updating])

  if (!progress) return null
  return (
    <div className="pull-refresh" role="status">
      {updating ? (
        <LoaderCircle className="spin" size={18} />
      ) : (
        <ArrowDown size={18} style={{ transform: `rotate(${progress * 180}deg)` }} />
      )}
      {updating ? t.refresh.updating : progress === 1 ? t.refresh.release : t.refresh.pull}
    </div>
  )
}
