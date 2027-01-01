import { useEffect, useEffectEvent, useState } from 'react'
import {
  Check,
  ChevronDown,
  CloudOff,
  FileText,
  LoaderCircle,
  Mic,
  Plus,
  RotateCw,
  Smartphone,
  Trash2,
} from 'lucide-react'
import type { Draft } from './Capture'
import { enqueue, loadContent, removeLocal, type LocalCapture } from './captureStore'
import { takeOfflineNotice } from './launch'
import { audioSize, useLocale } from './locale'
import type { Device } from './Offline'
import { Alert, AudioPreview, ConfirmDelete, Dialog, useAction, useNotice } from './ui'

type Editor = { draft: Draft; device: Device }

function OfflineReadyNotice({ userId }: { userId: number }) {
  const { t } = useLocale()
  const { notify, notice } = useNotice()
  const show = useEffectEvent(() => notify(t.device.readyNotice))
  useEffect(() => {
    const announce = () => {
      if (document.visibilityState === 'visible' && takeOfflineNotice(userId)) show()
    }
    if (document.visibilityState === 'visible') return announce()
    document.addEventListener('visibilitychange', announce, { once: true })
    return () => document.removeEventListener('visibilitychange', announce)
  }, [userId])
  return notice
}

export function DevicePanel({ draft, device }: Editor) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false)
  const drafts = device.items.filter((item) => item.state === 'draft')
  const pending = device.items.filter((item) => item.state !== 'draft').reverse()
  const failed = pending.some((item) => item.state === 'failed')
  const close = () => setOpen(false)
  return (
    <div className="device-panel">
      <div className="device-bar">
        {(device.offline || failed) && (
          <div role="status" className="device-status">
            {device.offline && (
              <span className="device-warning">
                <CloudOff /> {t.device.offline}
              </span>
            )}
            {pending.length > 0 && (
              <span className={failed ? 'danger' : undefined}>
                {failed ? t.device.attention : t.device.pending} · {pending.length}
              </span>
            )}
          </div>
        )}
        <button
          className="device-open"
          onClick={() => setOpen(true)}
          disabled={draft.recording || draft.waiting || draft.pending}
          aria-haspopup="dialog"
        >
          <Smartphone /> {t.device.title} <span className="counter">{device.items.length}</span>
        </button>
      </div>
      {(draft.saving || draft.saved) && (
        <div className="device-bar">
          <span className="device-status" role="status">
            {draft.saving ? <><LoaderCircle className="spin" /> {t.device.saving}</> : <><Check /> {t.device.saved}</>}
          </span>
          {draft.saved && (
            <button className="device-open" onClick={draft.reset} disabled={draft.pending}>
              <Plus /> {t.device.fresh}
            </button>
          )}
        </div>
      )}
      <Alert error={draft.saveError || device.error} />
      {device.ready && !device.offline && !draft.saveError && <OfflineReadyNotice userId={device.userId} />}
      {open && (
        <Dialog title={t.device.title} onClose={close} focusInput={false}>
          <div className="stack">
            <small>{t.device.hint}</small>
            {device.error && (
              <div className="actions wrap">
                <Alert error={device.error} />
                <button onClick={device.retry} className="secondary small">{t.common.retry}</button>
              </div>
            )}
            {!device.error && !device.items.length && <p className="muted">{t.device.empty}</p>}
            {[drafts, pending].map((items, index) => items.length > 0 && (
              <section key={index}>
                <h3>
                  {index === 0 ? t.device.drafts : t.device.pending} <span className="count">{items.length}</span>
                </h3>
                {items.map((item) => (
                  <DeviceRow key={`${item.id}:${item.revision}`} item={item} draft={draft} device={device} close={close} />
                ))}
              </section>
            ))}
          </div>
        </Dialog>
      )}
    </div>
  )
}

function DeviceRow({ item, draft, device, close }: Editor & { item: LocalCapture; close: () => void }) {
  const { t, locale } = useLocale()
  const [deleting, setDeleting] = useState(false)
  const [content, setContent] = useState<string | Blob | null>(null)
  const action = useAction()
  const sending = item.state === 'sending'
  const busy = sending || action.pending
  const title = item.title === null ? t.capture.voiceNote : item.title || t.capture.write
  const date = new Date(item.updated).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })

  function preview() {
    void action.run(async () => {
      setContent(content === null ? await loadContent(item) : null)
    })
  }
  function resume() {
    void action.run(async () => {
      draft.resume(item, content ?? await loadContent(item))
      close()
    })
  }
  function retry() {
    void action.run(async () => {
      if (item.state === 'failed') {
        await enqueue(item)
        device.changed(true)
      } else device.retry()
    })
  }
  function remove() {
    void action.run(async () => {
      await removeLocal(item)
      if (draft.localId === item.id) draft.reset()
      device.changed()
      setDeleting(false)
    })
  }
  return (
    <article className="device-row" aria-label={title}>
      <button className="device-preview" aria-expanded={content !== null} disabled={action.pending} onClick={preview}>
        {item.title === null ? <Mic /> : <FileText />}
        <span className="grow clip">
          <strong>{title}</strong>
          <small>{date}{item.bytes > 0 && ` · ${audioSize(item.bytes, locale)}`}</small>
        </span>
        <ChevronDown />
      </button>
      {content !== null && (typeof content === 'string' ? <p>{content}</p> : <AudioPreview file={content} />)}
      {item.interrupted && <small className="device-warning">{t.capture.interrupted}</small>}
      <Alert error={action.error || (item.state === 'failed' ? item.error : null)} />
      <div className="actions end wrap">
        {item.state === 'draft' ? (
          <button className="soft small" onClick={resume} disabled={busy || draft.unsafe}>
            {t.device.resume}
          </button>
        ) : sending ? (
          <span className="device-status"><LoaderCircle className="spin" /> {t.device.sending}</span>
        ) : item.error !== 'capture_deleted' && (
          <button className="secondary small" onClick={retry} disabled={busy}>
            <RotateCw /> {t.common.retry}
          </button>
        )}
        <button
          className="icon danger"
          aria-label={t.device.remove}
          title={t.device.remove}
          disabled={busy || draft.saving}
          onClick={() => setDeleting(true)}
        >
          <Trash2 />
        </button>
      </div>
      {deleting && (
        <ConfirmDelete
          title={t.device.remove}
          item={title}
          action={action}
          onClose={() => setDeleting(false)}
          onConfirm={remove}
        >
          <p>{t.device.removeHint}</p>
        </ConfirmDelete>
      )}
    </article>
  )
}
