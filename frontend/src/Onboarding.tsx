import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUp, FileText, Lock } from 'lucide-react'
import { useLocale } from './locale'
import { useWorkspace } from './workspace'

interface Props {
  inbox: RefObject<HTMLElement | null>
  onClose: () => void
}

export function Onboarding({ inbox, onClose }: Props) {
  const { t } = useLocale()
  const { notify } = useWorkspace()
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const panel = useRef<HTMLDialogElement>(null)
  const target = useRef<HTMLButtonElement>(null)
  const idea = t.guide.idea
  const progress = t.guide.progress(step)
  const instructions = [
    {
      title: t.guide.captureTitle,
      body: t.guide.captureBody,
    },
    {
      title: t.guide.organizeTitle,
      body: t.guide.organizeBody,
    },
    {
      title: t.guide.saveTitle,
      body: t.guide.saveBody,
    },
  ]

  useLayoutEffect(() => {
    const dialog = panel.current!
    window.scrollTo(0, 0)
    dialog.showModal()
    return () => dialog.close()
  }, [])

  useLayoutEffect(() => {
    const dialog = panel.current!
    const button = target.current!
    const anchor = step === 3 ? null : inbox.current?.querySelector(step === 1 ? '.capture-box' : '.list-bar')
    function position() {
      if (anchor) {
        const rect = anchor.getBoundingClientRect()
        dialog.style.setProperty('--guide-width', `${rect.width}px`)
        dialog.style.setProperty('--guide-height', `${rect.height}px`)
        dialog.style.setProperty('--guide-left', `${rect.left}px`)
        const top = Math.max(12, Math.min(rect.top, innerHeight - dialog.offsetHeight - 12))
        dialog.style.setProperty('--guide-top', `${top}px`)
      }
      const action = button.getBoundingClientRect()
      const pointer = dialog.getBoundingClientRect().right - action.right + action.width / 2
      dialog.style.setProperty('--guide-pointer', `${pointer}px`)
    }
    position()
    button.focus({ preventScroll: true })
    const observer = new ResizeObserver(position)
    observer.observe(dialog)
    observer.observe(button)
    if (anchor) observer.observe(anchor)
    window.addEventListener('resize', position)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', position)
    }
  }, [inbox, step])

  function close() {
    panel.current?.close()
    inbox.current?.querySelector('h1')?.focus({ preventScroll: true })
    onClose()
  }

  function finish() {
    close()
    notify(t.guide.finished)
  }

  return createPortal(
    <dialog
      ref={panel}
      className={`guide${step < 3 ? ' anchored' : ''}`}
      aria-label={t.guide.title}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
    >
      {step === 1 ? (
        <div className="capture-box">
          <textarea readOnly tabIndex={-1} rows={2} aria-label={t.guide.exampleIdea} value={idea} />
          <div className="capture-bar">
            <span className="tag accent">{t.guide.example}</span>
            <span className="capture-info right">
              <Lock size={13} />
              {t.capture.private}
            </span>
            <button
              ref={target}
              className="send guide-target"
              aria-label={t.capture.send}
              aria-describedby="guide-progress guide-instruction"
              onClick={() => setStep(2)}
            >
              <ArrowUp />
            </button>
          </div>
        </div>
      ) : step === 2 ? (
        <div className="guide-review">
          <div className="list-bar">
            <h2>{t.library.toReview}</h2>
          </div>
          <div className="row">
            <div className="row-title">
              <span className="row-icon">
                <FileText />
              </span>
              <div>
                <strong>{idea}</strong>
                <small>{t.guide.unsorted}</small>
              </div>
            </div>
            <button
              ref={target}
              className="quiet small guide-target"
              aria-describedby="guide-progress guide-instruction"
              onClick={() => setStep(3)}
            >
              {t.capture.organize}
            </button>
          </div>
        </div>
      ) : (
        <div className="guide-note stack">
          <h2>{t.note.new}</h2>
          <strong>{idea}</strong>
          <div className="actions wrap">
            <div>
              <small>{t.common.backlog}</small>
              <span className="meta-space">
                <span className="space-dot fern" />
                {t.guide.home}
              </span>
            </div>
            <button
              ref={target}
              className="primary right guide-target"
              aria-describedby="guide-progress guide-instruction"
              onClick={finish}
            >
              {t.common.save}
            </button>
          </div>
        </div>
      )}
      <div className="guide-tip">
        <div className="actions">
          <div className="steps" id="guide-progress">
            {[1, 2, 3].map((i) => (
              <span key={i} className={i <= step ? 'active' : ''} />
            ))}
            {progress}
          </div>
          <button className="quiet small right" onClick={close}>
            {t.guide.skip}
          </button>
        </div>
        <div id="guide-instruction">
          <h2>{instructions[step - 1].title}</h2>
          <p>{instructions[step - 1].body}</p>
        </div>
      </div>
    </dialog>,
    document.body,
  )
}
