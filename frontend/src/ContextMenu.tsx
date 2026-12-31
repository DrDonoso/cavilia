import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type HTMLAttributes,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'

type Anchor = { x: number; y: number } | 'sheet'
export const holdDelay = 500
export const holdTolerance = 10

const mobileQuery = '(pointer: coarse), (max-width: 860px)'

export function isMobileLayout() {
  return matchMedia(mobileQuery).matches
}

function subscribeLayout(onChange: () => void) {
  const query = matchMedia(mobileQuery)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

export function useMobileLayout() {
  return useSyncExternalStore(subscribeLayout, isMobileLayout)
}

export function useContextMenu(enabled = true) {
  const [anchor, setAnchor] = useState<Anchor | null>(null)
  const press = useRef<{ x: number; y: number; cancel: () => void } | null>(null)
  const held = useRef(false)
  useEffect(() => () => press.current?.cancel(), [enabled])

  function openBelow(element: HTMLElement) {
    if (isMobileLayout()) return openSheet(element)
    const bounds = element.getBoundingClientRect()
    setAnchor({ x: bounds.left, y: bounds.bottom + 4 })
  }

  function openSheet(element: HTMLElement) {
    element.focus({ preventScroll: true })
    setAnchor('sheet')
  }

  const trigger: HTMLAttributes<HTMLElement> = enabled
    ? {
        'aria-haspopup': 'dialog',
        'aria-expanded': Boolean(anchor),
        onContextMenu(event) {
          event.preventDefault()
          if (
            held.current ||
            press.current ||
            (event.nativeEvent instanceof PointerEvent && event.nativeEvent.pointerType === 'touch')
          )
            return
          event.currentTarget.focus({ preventScroll: true })
          if (!event.clientX && !event.clientY) openBelow(event.currentTarget)
          else setAnchor({ x: event.clientX, y: event.clientY })
        },
        onKeyDown(event) {
          if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
            event.preventDefault()
            openBelow(event.currentTarget)
          }
        },
        onPointerDown(event) {
          held.current = false
          if (event.pointerType !== 'touch' || !event.isPrimary) return
          const target = event.currentTarget
          const timer = window.setTimeout(() => {
            cancel()
            held.current = true
            openSheet(target)
          }, holdDelay)
          function cancel() {
            clearTimeout(timer)
            window.removeEventListener('pointerdown', cancel, true)
            window.removeEventListener('scroll', cancel, true)
            press.current = null
          }
          press.current = { x: event.clientX, y: event.clientY, cancel }
          window.addEventListener('pointerdown', cancel, true)
          window.addEventListener('scroll', cancel, true)
        },
        onPointerMove(event) {
          const start = press.current
          if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > holdTolerance)
            start.cancel()
        },
        onPointerUp: () => press.current?.cancel(),
        onPointerCancel: () => press.current?.cancel(),
        onClickCapture(event) {
          if (held.current && event.detail) {
            event.preventDefault()
            event.stopPropagation()
          }
        },
      }
    : {}

  return { trigger, anchor: enabled ? anchor : null, openBelow, openSheet, close: () => setAnchor(null) }
}

type PanelProps = {
  menu: ReturnType<typeof useContextMenu>
  label: string
  children: ReactNode
}

export function ActionMenu(props: PanelProps) {
  const { anchor } = props.menu
  return anchor && <OpenPanel {...props} anchor={anchor} />
}

function OpenPanel({ menu, label, children, anchor }: PanelProps & { anchor: Anchor }) {
  const ref = useRef<HTMLDialogElement>(null)
  const backdrop = useRef(false)
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    dialog.showModal()
    if (anchor === 'sheet') return () => dialog.close()
    const position = () => {
      dialog.style.left = `${Math.max(8, Math.min(anchor.x, innerWidth - dialog.offsetWidth - 8))}px`
      dialog.style.top = `${Math.max(8, Math.min(anchor.y, innerHeight - dialog.offsetHeight - 8))}px`
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(dialog)
    window.addEventListener('resize', position)
    return () => {
      window.removeEventListener('resize', position)
      observer.disconnect()
      dialog.close()
    }
  }, [anchor])

  return createPortal(
    <dialog
      ref={ref}
      className={`context-panel${anchor === 'sheet' ? ' sheet' : ''}`}
      aria-label={label}
      onCancel={(event) => {
        event.stopPropagation()
        menu.close()
      }}
      onKeyDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => {
        backdrop.current = event.target === event.currentTarget
      }}
      onClick={(event) => {
        if (backdrop.current && event.target === event.currentTarget) menu.close()
      }}
    >
      <div
        className="context-actions"
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest('button')) menu.close()
        }}
      >
        {children}
      </div>
    </dialog>,
    document.body,
  )
}
