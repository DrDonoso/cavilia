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
  const idea = t('Comprar pilas para el mando', 'Buy batteries for the remote')
  const progress = t(`Práctica · ${step} de 3`, `Practice · ${step} of 3`)
  const instructions = [
    {
      title: t('Captura una idea', 'Capture an idea'),
      body: t(
        'Puedes escribir o grabar en privado. Pulsa la flecha para probar. El ejemplo no se guardará.',
        'Write or record in private. Press the arrow to try it. This example won’t be saved.',
      ),
    },
    {
      title: t('Retoma la idea', 'Pick up the thread'),
      body: t(
        'Puedes decidir más tarde qué hacer con ella. Pulsa Organizar para convertirla en nota.',
        'Decide what to do with it later. Press Organize to turn the idea into a note.',
      ),
    },
    {
      title: t('Guarda por temas', 'Group your notes'),
      body: t(
        'Un backlog reúne notas sobre un tema. Pulsa Guardar para añadirla a «Casa».',
        'A backlog groups notes by topic. Press Save to put this one in “Home”.',
      ),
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
    notify(
      t('Práctica terminada. El ejemplo no se ha guardado.', 'Practice complete. The example wasn’t saved.'),
    )
  }

  return createPortal(
    <dialog
      ref={panel}
      className={`guide${step < 3 ? ' anchored' : ''}`}
      aria-label={t('Guía de inicio', 'Getting started')}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
    >
      {step === 1 ? (
        <div className="capture-box">
          <textarea
            readOnly
            tabIndex={-1}
            rows={2}
            aria-label={t('Idea de ejemplo', 'Example idea')}
            value={idea}
          />
          <div className="capture-bar">
            <span className="tag accent">{t('Ejemplo', 'Example')}</span>
            <span className="capture-info right">
              <Lock size={13} />
              {t('Privado', 'Private')}
            </span>
            <button
              ref={target}
              className="send guide-target"
              aria-label={t('Enviar captura', 'Send capture')}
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
            <h2>{t('Por revisar', 'To review')}</h2>
          </div>
          <div className="row">
            <div className="row-title">
              <span className="row-icon">
                <FileText />
              </span>
              <div>
                <strong>{idea}</strong>
                <small>{t('Ejemplo · Sin organizar', 'Example · Unsorted')}</small>
              </div>
            </div>
            <button
              ref={target}
              className="quiet small guide-target"
              aria-describedby="guide-progress guide-instruction"
              onClick={() => setStep(3)}
            >
              {t('Organizar', 'Organize')}
            </button>
          </div>
        </div>
      ) : (
        <div className="guide-note stack">
          <h2>{t('Nueva nota', 'New note')}</h2>
          <strong>{idea}</strong>
          <div className="actions wrap">
            <div>
              <small>Backlog</small>
              <span className="meta-space">
                <span className="space-dot fern" />
                {t('Casa (ejemplo)', 'Home (example)')}
              </span>
            </div>
            <button
              ref={target}
              className="primary right guide-target"
              aria-describedby="guide-progress guide-instruction"
              onClick={finish}
            >
              {t('Guardar', 'Save')}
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
            {t('Saltar', 'Skip')}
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
