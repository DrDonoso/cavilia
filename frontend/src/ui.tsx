import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Globe2, LoaderCircle, X } from 'lucide-react'
import { ApiError, type Locale } from './api/client'
import { errorText, locales, messages, useLocale } from './locale'

export function Brand() {
  return (
    <span className="brand">
      <img src="/cavilia.svg" width="32" height="32" alt="" />
      Cavilia
    </span>
  )
}

export function LanguageOptions() {
  return locales.map((code) => (
    <option key={code} value={code} lang={code}>
      {messages[code].name}
    </option>
  ))
}

export function Language({ onChange }: { onChange: (language: Locale) => void }) {
  const { locale, t } = useLocale()
  return (
    <label className="language">
      <Globe2 size={16} />
      <select
        aria-label={t.common.language}
        value={locale}
        onChange={(event) => onChange(locales[event.currentTarget.selectedIndex])}
      >
        <LanguageOptions />
      </select>
      <ChevronDown size={14} />
    </label>
  )
}

export function Loading() {
  const { t } = useLocale()
  return (
    <div className="loading" role="status">
      <LoaderCircle className="spin" size={20} />
      {t.common.loading}
    </div>
  )
}

export function LoadError({ retry }: { retry: () => void }) {
  const { t } = useLocale()
  return (
    <div className="loading">
      <Alert error="offline" />
      <button className="secondary" onClick={() => retry()}>
        {t.common.retry}
      </button>
    </div>
  )
}

export function AudioPreview({ file }: { file: Blob }) {
  const player = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    // Never expose a document MIME type on a same-origin preview URL. Upload the original unchanged.
    const media = /^(audio|video)\//.test(file.type) || file.type === 'application/ogg'
    const preview = file.slice(0, file.size, media ? file.type : 'application/octet-stream')
    const url = URL.createObjectURL(preview)
    player.current!.src = url
    return () => URL.revokeObjectURL(url)
  }, [file])
  return <audio ref={player} controls />
}

export function Alert({ error }: { error?: string | null }) {
  const { t } = useLocale()
  return error ? (
    <p className="alert" role="alert">
      {errorText(t, error)}
    </p>
  ) : null
}

export function useAction() {
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  async function run(action: () => Promise<void>) {
    if (pending) return
    setPending(true)
    setError(null)
    try {
      await action()
    } catch (e) {
      if (e instanceof ApiError) setError(e.code)
      else {
        console.error(e)
        setError('unavailable')
      }
    } finally {
      setPending(false)
    }
  }
  return { pending, error, setError, run }
}

export function Dialog({
  title,
  onClose,
  children,
  wide = false,
  focusInput = true,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  wide?: boolean
  focusInput?: boolean
}) {
  const { t } = useLocale()
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    if (focusInput) {
      dialog
        .querySelector<HTMLElement>(
          'input[type=search], .note-title, input[name=title], .capture-box textarea',
        )
        ?.focus()
    }
    return () => dialog.close()
  }, [focusInput])
  return createPortal(
    <dialog
      ref={ref}
      aria-label={title}
      className={wide ? 'wide' : ''}
      onCancel={(e) => {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          onClose()
        }
      }}
    >
      <div className="dialog-head">
        <h2>{title}</h2>
        <button type="button" className="icon" aria-label={t.common.close} onClick={onClose}>
          <X />
        </button>
      </div>
      <div className="dialog-body">{children}</div>
    </dialog>,
    document.body,
  )
}

export function ConfirmDelete({
  title,
  item,
  children,
  action,
  onClose,
  onConfirm,
}: {
  title: string
  item: string
  children: ReactNode
  action: ReturnType<typeof useAction>
  onClose: () => void
  onConfirm: () => void
}) {
  const { t } = useLocale()
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="stack">
        <strong className="clip">{item}</strong>
        {children}
        <Alert error={action.error} />
        <div className="actions end wrap">
          <button className="quiet" onClick={onClose}>
            {t.common.cancel}
          </button>
          <button className="secondary danger" onClick={onConfirm} disabled={action.pending}>
            {title}
          </button>
        </div>
      </div>
    </Dialog>
  )
}

export function CheckRow({
  value,
  onChange,
  children,
}: {
  value: boolean
  onChange: (on: boolean) => void
  children: ReactNode
}) {
  return (
    <label className="check-row">
      <input type="checkbox" checked={value} onChange={(event) => onChange(event.target.checked)} />
      <span>{children}</span>
    </label>
  )
}

export function useNotice() {
  const [message, setMessage] = useState('')
  const timer = useRef<number>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  function notify(text: string) {
    clearTimeout(timer.current)
    setMessage(text)
    timer.current = window.setTimeout(() => setMessage(''), 3200)
  }
  const notice = message && (
    <div role="status" className="notice">
      <Check size={16} />
      {message}
    </div>
  )
  return { notify, notice }
}
