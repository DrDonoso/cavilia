import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { holdTolerance } from './ContextMenu'
import { useLocale } from './locale'

export type RowAction = {
  label: string
  icon: ReactNode
  tone: 'positive' | 'edit' | 'archive' | 'remove'
  onClick: () => void
}

type Props = {
  children: ReactNode
  swipeRight?: RowAction
  swipeLeft?: RowAction
  disabled: boolean
}
type Contact = { id: number; x: number; y: number; origin: number; width: number; moving: boolean }
type Slide = { offset: number; stage: 'drag' | 'armed' | 'open' }
const buttonWidth = 104

export function SwipeRow({ children, swipeRight, swipeLeft, disabled }: Props) {
  const { t } = useLocale()
  const row = useRef<HTMLDivElement>(null)
  const contact = useRef<Contact | null>(null)
  const suppressClick = useRef(false)
  const [slide, setSlide] = useState<Slide | null>(null)
  const active = slide !== null
  const open = slide?.stage === 'open'
  const offset = slide?.offset ?? 0
  const revealed = offset > 0 ? swipeRight : offset < 0 ? swipeLeft : undefined
  const enabled = !disabled && Boolean(swipeLeft || swipeRight)

  function close() {
    contact.current = null
    setSlide(null)
  }

  // A refresh or a long press can change the available actions under the finger.
  useEffect(close, [disabled, swipeRight?.label, swipeLeft?.label])
  useEffect(() => {
    const element = row.current
    if (!active || !element) return
    const controller = new AbortController()
    const { signal } = controller
    const capture = { signal, capture: true }
    const closeOutside = (event: Event) => {
      if (!event.composedPath().includes(element)) close()
    }
    // A native fling can swallow the next tap on the revealed button in Chromium.
    element.addEventListener(
      'touchmove',
      (event) => {
        if (contact.current?.moving && event.cancelable) event.preventDefault()
      },
      { signal, passive: false },
    )
    window.addEventListener('scroll', close, capture)
    window.addEventListener('blur', close, { signal })
    window.addEventListener('focusin', closeOutside, capture)
    window.addEventListener(
      'pointerdown',
      (event) => {
        if (event.isPrimary) closeOutside(event)
        else close()
      },
      capture,
    )
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        close()
      },
      capture,
    )
    return () => controller.abort()
  }, [active])

  function activate(action: RowAction) {
    close()
    if (enabled) action.onClick()
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary) return
    suppressClick.current = false
    if (!enabled || (event.target instanceof Element && event.target.closest('.swipe-action'))) return
    suppressClick.current = open
    if (event.pointerType !== 'touch') {
      if (open) close()
      return
    }
    contact.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      origin: offset,
      width: event.currentTarget.getBoundingClientRect().width,
      moving: false,
    }
    setSlide({ offset, stage: 'drag' })
  }

  function track(event: PointerEvent<HTMLDivElement>) {
    const finger = contact.current
    if (!finger || finger.id !== event.pointerId) return
    const release = event.type === 'pointerup'
    const dx = event.clientX - finger.x
    const dy = event.clientY - finger.y
    if (!finger.moving) {
      if (Math.hypot(dx, dy) <= holdTolerance) {
        if (release) close()
        return
      }
      suppressClick.current = true
      if (Math.abs(dy) >= Math.abs(dx)) return close()
      finger.moving = true
    }

    const x = Math.max(-finger.width, Math.min(finger.width, finger.origin + dx))
    const action = x > 0 ? swipeRight : swipeLeft
    // Closing an open row must not trigger the action on the opposite side.
    if (!action || finger.origin * x < 0) return close()
    const armed = Math.abs(x) >= Math.min(finger.width * 0.6, 240)
    if (!release) {
      setSlide({ offset: x, stage: armed ? 'armed' : 'drag' })
    } else if (armed) {
      activate(action)
    } else if (Math.abs(x) >= buttonWidth / 2) {
      contact.current = null
      setSlide({ offset: Math.sign(x) * buttonWidth, stage: 'open' })
    } else close()
  }

  function label(action: RowAction) {
    if (slide?.stage !== 'armed') return action.label
    if (action.tone === 'remove') return t('Suelta para confirmar el borrado', 'Release to confirm deletion')
    const verb = action.label.toLowerCase()
    return t(`Suelta para ${verb}`, `Release to ${verb}`)
  }

  return (
    <div
      ref={row}
      className={`swipe-row${enabled ? ' enabled' : ''}`}
      data-stage={slide?.stage}
      onPointerDown={start}
      onPointerMove={track}
      onPointerUp={track}
      onPointerCancel={close}
      onClickCapture={(event) => {
        if (suppressClick.current && event.detail) {
          event.preventDefault()
          event.stopPropagation()
        }
      }}
    >
      {revealed && (
        <button
          type="button"
          className={`swipe-action ${revealed.tone}`}
          style={{ [offset > 0 ? 'left' : 'right']: 0, width: Math.max(buttonWidth, Math.abs(offset)) }}
          inert={!open}
          onClick={() => activate(revealed)}
        >
          {revealed.icon}
          {label(revealed)}
        </button>
      )}
      <div className="row" inert={open} style={offset ? { transform: `translateX(${offset}px)` } : undefined}>
        {children}
      </div>
    </div>
  )
}
