import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useBlocker } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  AudioLines,
  Clock3,
  FileText,
  Inbox,
  LoaderCircle,
  Lock,
  Mic,
  NotebookPen,
  Paperclip,
  PenLine,
  Plus,
  RotateCw,
  Square,
  Sun,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react'
import { api, ApiError, clientId, uploadCapture, type Capture } from './api/client'
import { enqueue, removeLocal, saveDraft, storageError, type LocalCapture } from './captureStore'
import { ActionMenu, useContextMenu } from './ContextMenu'
import { DevicePanel } from './DevicePanel'
import { audioSize, useLocale } from './locale'
import { useDevice } from './Offline'
import { SwipeRow } from './SwipeRow'
import { Alert, AudioPreview, Brand, ConfirmDelete, Dialog, useAction, useNotice } from './ui'
import { useWorkspace } from './workspace'

function stopTracks(stream: MediaStream) {
  stream.getTracks().forEach((track) => track.stop())
}

function useScreenWakeLock(recording: boolean) {
  const [state, setState] = useState<'active' | 'unavailable' | null>(null)
  useEffect(() => {
    if (!recording) {
      setState(null)
      return
    }
    if (!navigator.wakeLock?.request) {
      setState('unavailable')
      return
    }
    let request: AbortController | undefined
    async function update() {
      if (document.visibilityState !== 'visible') {
        request?.abort()
        request = undefined
        setState(null)
        return
      }
      if (request) return
      request = new AbortController()
      const { signal } = request
      let lock: WakeLockSentinel
      try {
        lock = await navigator.wakeLock.request('screen')
      } catch {
        if (!signal.aborted) setState('unavailable')
        return
      }
      function release() {
        if (!lock.released) void lock.release().catch((error) => console.error('Screen wake lock', error))
      }
      // The browser may grant the request after the recording or visible period has ended.
      if (signal.aborted) return release()
      signal.addEventListener('abort', release, { once: true })
      lock.addEventListener('release', () => setState('unavailable'), { signal })
      setState(lock.released ? 'unavailable' : 'active')
    }
    void update()
    document.addEventListener('visibilitychange', update)
    return () => {
      document.removeEventListener('visibilitychange', update)
      request?.abort()
    }
  }, [recording])
  return state
}

function useCapture(maxBytes: number, onSaved: (queued: boolean) => void | Promise<void>) {
  const { t, locale } = useLocale()
  const action = useAction()
  const device = useDevice()
  const [text, setText] = useState('')
  const [audio, setAudio] = useState<{ file: Blob; interrupted: boolean } | null>(null)
  const [resumedText, setResumedText] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const current = useRef<LocalCapture | null>(null)
  const writes = useRef<Promise<string | null>>(Promise.resolve(null))
  const file = audio?.file
  const [recordedBytes, setRecordedBytes] = useState<number | null>(null)
  const recording = recordedBytes !== null
  const wakeLock = useScreenWakeLock(recording)
  const [waiting, setWaiting] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const requestId = useRef('')
  const recorder = useRef<{ stream: MediaStream; stop: () => void } | null>(null)
  const mounted = useRef(true)
  const bytes = file?.size ?? recordedBytes
  const limit = audioSize(maxBytes, locale)
  const saved = !!device && !!current.current && !saving && !saveError
  const unsafe = recording || waiting || saving || Boolean((text || file) && !saved)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (recorder.current) stopTracks(recorder.current.stream)
    }
  }, [])
  useEffect(() => {
    if (!recording) return
    const start = Date.now()
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 500)
    return () => clearInterval(timer)
  }, [recording])

  useEffect(() => {
    if (!unsafe || action.pending) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [unsafe, action.pending])

  function persist(content: string | Blob | null, interrupted = false) {
    if (!device) return
    setSaving(true)
    setSaveError(null)
    // Serialize changes even if the view unmounts, and wait for the last edit before enqueueing.
    const write: Promise<string | null> = writes.current
      .then(async () => {
        if (writes.current !== write) return null
        if (content) {
          const key = current.current ?? { id: clientId(), revision: 0 }
          current.current = await saveDraft(device.userId, key, content, interrupted)
        } else if (current.current) {
          await removeLocal(current.current)
          current.current = null
        }
        return null
      })
      .catch(storageError)
    writes.current = write
    void write.then((error) => {
      if (writes.current !== write) return
      setSaving(false)
      setSaveError(error)
      device.changed()
    })
  }

  function reset() {
    requestId.current = ''
    current.current = null
    writes.current = Promise.resolve(null)
    action.setError(null)
    setSaveError(null)
    setText('')
    setResumedText(false)
    setAudio(null)
  }

  function selectAudio(blob: Blob | null, interrupted = false) {
    requestId.current = ''
    if (blob && (blob.size > maxBytes || !blob.size)) {
      action.setError(blob.size ? 'audio_too_large' : 'invalid_audio')
      return
    }
    action.setError(null)
    setAudio(blob ? { file: blob, interrupted } : null)
    persist(blob, interrupted)
  }
  async function record() {
    action.setError(null)
    setWaiting(true)
    let stream: MediaStream | undefined
    try {
      if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        action.setError('microphone')
        return
      }
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (!mounted.current) {
        stopTracks(stream)
        return
      }
      const mimeType = [
        'audio/webm;codecs=opus',
        'audio/mp4;codecs=mp4a.40.2',
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ].find((type) => MediaRecorder.isTypeSupported(type))
      const active = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
      const chunks: Blob[] = []
      let size = 0
      let normalStop = false
      function stop() {
        if (active.state !== 'recording') return
        normalStop = true
        active.stop()
      }
      active.ondataavailable = (event) => {
        if (!mounted.current || !event.data.size) return
        chunks.push(event.data)
        size += event.data.size
        if (active.state !== 'recording') return
        setRecordedBytes(size)
        if (size >= maxBytes) stop()
      }
      active.onerror = () => {
        // MediaRecorder can deliver one last chunk between error and stop.
        normalStop = false
        stopTracks(active.stream)
      }
      active.onstop = () => {
        stopTracks(active.stream)
        recorder.current = null
        if (!mounted.current) return
        setRecordedBytes(null)
        if (!normalStop && !size) action.setError('microphone')
        else selectAudio(new Blob(chunks, { type: chunks[0]?.type || active.mimeType }), !normalStop)
      }
      active.start(1000)
      recorder.current = { stream, stop }
      setElapsed(0)
      setRecordedBytes(0)
    } catch (error) {
      console.error('Microphone', error)
      if (stream) stopTracks(stream)
      action.setError('microphone')
    } finally {
      setWaiting(false)
    }
  }
  const canSend = Boolean(text.trim() || file) && !recording && !action.pending && !waiting
  function send() {
    if (!canSend) return
    void action.run(async () => {
      const failure = await writes.current
      if (failure === 'local_changed') throw new ApiError(failure, 409)
      const entry = current.current
      let queued = false
      if (entry && device && !failure) {
        try {
          await enqueue(entry)
          queued = true
        } catch (error) {
          if (error instanceof ApiError) throw error
          setSaveError(storageError(error))
          requestId.current = entry.id
        }
      }
      if (queued && device) {
        device.changed(true)
      } else {
        // Browser tabs and devices where persistence failed can still send explicitly online.
        requestId.current ||= clientId()
        await uploadCapture(requestId.current, file ?? text, device?.userId)
        if (entry && device) {
          await removeLocal(entry)
          device.changed()
        }
      }
      reset()
      await onSaved(queued)
    })
  }
  return {
    text,
    write(value: string) {
      requestId.current = ''
      setText(value)
      if (!value) setResumedText(false)
      action.setError(null)
      persist(value)
    },
    resume(entry: LocalCapture, content: string | Blob) {
      reset()
      current.current = entry
      if (typeof content === 'string') {
        setResumedText(true)
        setText(content)
      } else setAudio({ file: content, interrupted: entry.interrupted })
    },
    async discard() {
      if (current.current && device) {
        await removeLocal(current.current)
        device.changed()
      }
      reset()
    },
    reset,
    saved,
    saving,
    saveError,
    resumedText,
    unsafe,
    localId: current.current?.id,
    file,
    interrupted: audio?.interrupted,
    selectAudio,
    elapsed,
    recording,
    wakeLock,
    waiting,
    record,
    stop: () => recorder.current?.stop(),
    limit,
    size: bytes === null ? null : t.capture.size(audioSize(bytes, locale), limit),
    error: action.error,
    pending: action.pending,
    canSend,
    send,
  }
}

export type Draft = ReturnType<typeof useCapture>

function AttachAudio({ draft, quick = false }: { draft: Draft; quick?: boolean }) {
  const { t } = useLocale()
  const input = useRef<HTMLInputElement>(null)
  const label = quick ? t.quick.attach : t.capture.upload
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="audio/*,.webm,.m4a,.ogg,.flac"
        hidden
        onChange={({ currentTarget }) => {
          const file = currentTarget.files?.item(0)
          currentTarget.value = ''
          if (file) draft.selectAudio(file)
        }}
      />
      <button
        className={quick ? 'secondary' : 'quiet small'}
        disabled={draft.waiting}
        title={`${label} · ${draft.limit}`}
        aria-label={label}
        onClick={() => input.current?.click()}
      >
        <Paperclip />
        <span className={quick ? undefined : 'upload-label'}>{label}</span>
      </button>
    </>
  )
}

function CaptureEditor({ draft, quick = false }: { draft: Draft; quick?: boolean }) {
  const { t } = useLocale()
  const [deleting, setDeleting] = useState(false)
  const deletion = useAction()
  const { recording, elapsed, file, text, waiting, pending, error, send } = draft
  return (
    <div className={`capture-box ${recording ? 'recording' : ''}`}>
      {recording ? (
        <div className="record-preview">
          <span className="record-dot" />
          <strong>
            {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}
          </strong>
          <div className="wave" aria-hidden>
            {Array.from({ length: 32 }, (_, i) => (
              <i key={i} style={{ animationDelay: `${-i * 0.17}s` }} />
            ))}
          </div>
          <button className="stop small" onClick={draft.stop}>
            <Square fill="currentColor" />
            {t.capture.stop}
          </button>
        </div>
      ) : file ? (
        <div className="record-preview">
          <AudioPreview file={file} />
          <button
            className="icon"
            onClick={() => draft.saved ? setDeleting(true) : draft.selectAudio(null)}
            aria-label={t.capture.discardAudio}
            disabled={pending || draft.saving}
          >
            <X />
          </button>
        </div>
      ) : (
        <textarea
          rows={quick ? 5 : 2}
          autoFocus={quick}
          maxLength={100000}
          aria-label={t.capture.write}
          placeholder={t.capture.placeholder}
          value={text}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') send()
          }}
          onChange={(e) => draft.write(e.target.value)}
          disabled={pending || waiting}
        />
      )}
      {(draft.interrupted || (recording && draft.wakeLock === 'unavailable')) && (
        <span className="tag incomplete" role="status">
          <TriangleAlert size={14} />
          {draft.interrupted ? t.capture.interrupted : t.capture.screenMayLock}
        </span>
      )}
      <Alert error={error} />
      <div className="capture-bar">
        {recording && draft.wakeLock === 'active' && (
          <span className="tag ready" role="status">
            <Sun size={14} />
            {t.capture.screenAwake}
          </span>
        )}
        {!quick && !file && !recording && !text && (
          <>
            <button className="soft small" onClick={draft.record} disabled={waiting}>
              {waiting ? <LoaderCircle className="spin" /> : <Mic />}
              {t.capture.record}
            </button>
            <AttachAudio draft={draft} />
          </>
        )}
        <div className="capture-info right">
          {draft.size !== null ? (
            draft.size
          ) : error === 'audio_too_large' ? (
            draft.limit
          ) : (
            <>
              <Lock size={13} />
              {t.capture.private}
            </>
          )}
        </div>
        {!recording && (
          <button className="send" aria-label={t.capture.send} disabled={!draft.canSend} onClick={send}>
            {quick && t.capture.send}
            {pending ? <LoaderCircle className="spin" /> : <ArrowUp />}
          </button>
        )}
      </div>
      {!quick && import.meta.env.MODE === 'demo' && <small className="demo-info">{t.capture.demoHint}</small>}
      {deleting && (
        <ConfirmDelete
          title={t.device.remove}
          item={t.capture.voiceNote}
          action={deletion}
          onClose={() => setDeleting(false)}
          onConfirm={() => deletion.run(async () => {
            await draft.discard()
            setDeleting(false)
          })}
        >
          <p>{t.device.removeHint}</p>
        </ConfirmDelete>
      )}
    </div>
  )
}

function DiscardDialog({ draft, leave, cancel }: { draft: Draft; leave: () => void; cancel: () => void }) {
  const { t } = useLocale()
  return (
    <Dialog title={t.quick.discard} onClose={cancel}>
      <div className="stack">
        <p>{t.quick.discardHint}</p>
        <div className="actions end wrap">
          <button className="quiet" onClick={cancel}>
            {t.common.cancel}
          </button>
          <button className="secondary danger" disabled={draft.pending || draft.saving} onClick={leave}>
            {t.quick.leave}
          </button>
        </div>
      </div>
    </Dialog>
  )
}

function LeaveGuard({ draft }: { draft: Draft }) {
  const blocker = useBlocker(draft.unsafe)
  useEffect(() => {
    if (!draft.unsafe && blocker.state === 'blocked') blocker.proceed()
  }, [blocker, draft.unsafe])
  return blocker.state === 'blocked' && draft.unsafe && !draft.saving ? (
    <DiscardDialog draft={draft} cancel={blocker.reset} leave={blocker.proceed} />
  ) : null
}

export function CaptureBox({ close }: { close?: () => void }) {
  const { status, notify, refresh } = useWorkspace()
  const device = useDevice()
  const [leaving, setLeaving] = useState(false)
  const { t } = useLocale()
  const draft = useCapture(status.max_audio_bytes, async (queued) => {
    if (!queued) {
      await refresh()
      notify(t.capture.saved)
    } else if (device?.offline) notify(t.device.queued)
    close?.()
  })
  useEffect(() => {
    if (leaving && !draft.unsafe) close?.()
  }, [leaving, draft.unsafe, close])
  const editor = (
    <>
      <CaptureEditor draft={draft} />
      {device && <DevicePanel draft={draft} device={device} />}
    </>
  )
  if (close) {
    return (
      <Dialog title={t.capture.quick} onClose={() => device && draft.unsafe ? setLeaving(true) : close()}>
        {editor}
        {leaving && !draft.saving && draft.unsafe && (
          <DiscardDialog draft={draft} leave={close} cancel={() => setLeaving(false)} />
        )}
      </Dialog>
    )
  }
  return (
    <>
      {editor}
      {device && <LeaveGuard draft={draft} />}
    </>
  )
}

export function QuickCapture({
  writing,
  userId,
  maxBytes,
  offline,
}: {
  writing: boolean
  userId: number
  maxBytes: number
  offline: boolean
}) {
  const { t } = useLocale()
  const device = useDevice()
  const { notify, notice } = useNotice()
  const client = useQueryClient()
  const draft = useCapture(maxBytes, (queued) => {
    if (queued) {
      if (device?.offline) notify(t.device.queued)
      return
    }
    client.removeQueries({ queryKey: ['workspace', userId], type: 'inactive' })
    notify(t.capture.saved)
  })
  const { file, recording, waiting, error } = draft
  const editingText = writing || draft.resumedText
  const showMic = !editingText && !recording && !file
  const title = editingText ? t.capture.write : t.quick.title
  const prompt = editingText ? t.capture.write : t.capture.placeholder

  useEffect(() => {
    document.title = `${title} · Cavilia`
  }, [title])

  return (
    <main className="quick-capture">
      <header>
        <Brand />
        {import.meta.env.MODE === 'demo' && <span className="demo-label">{t.nav.demo}</span>}
      </header>
      <section>
        <h1>{recording ? t.quick.recording : file ? t.quick.review : prompt}</h1>
        <Alert error={offline && !error && !device ? 'offline' : null} />
        {showMic ? (
          <>
            <button className="quick-mic" onClick={draft.record} disabled={waiting}>
              <span>{waiting ? <LoaderCircle className="spin" /> : <Mic />}</span>
              {waiting ? t.quick.waiting : t.quick.tap}
            </button>
            <Alert error={error} />
            {error === 'audio_too_large' && (
              <small>{t.settings.audioLimit} · {draft.limit}</small>
            )}
            <div className="quick-choices">
              <Link className="secondary" to="/capture/write" replace>
                <PenLine /> {t.quick.write}
              </Link>
              <AttachAudio draft={draft} quick />
            </div>
            <small className="quick-private">
              <Lock size={14} /> {t.note.privateInbox}
            </small>
          </>
        ) : (
          <CaptureEditor draft={draft} quick />
        )}
        {device && <DevicePanel draft={draft} device={device} />}
        {writing && (
          <Link className="quiet" to="/capture" replace>
            <ArrowLeft size={16} /> {t.quick.title}
          </Link>
        )}
        {import.meta.env.MODE === 'demo' && <small className="demo-info">{t.capture.demoHint}</small>}
      </section>
      <footer>
        {device?.offline ? (
          <button className="quiet" onClick={device.retry}><RotateCw /> {t.common.retry}</button>
        ) : (
          <Link to="/">
            <Inbox size={18} /> {t.quick.inbox} <ArrowRight size={16} />
          </Link>
        )}
      </footer>
      {notice}
      <LeaveGuard draft={draft} />
    </main>
  )
}

export function OriginalContent({ source }: { source: Capture }) {
  return (
    <div className="original-content">
      {source.has_audio && <audio controls preload="none" src={`/api/captures/${source.id}/audio`} />}
      {(source.text || source.transcript) && <p>{source.text || source.transcript}</p>}
    </div>
  )
}

function CaptureProgress({ source }: { source: Capture }) {
  const { t } = useLocale()
  if (source.text) return <LoaderCircle className="spin muted" size={18} />
  if (source.state === 'queued') {
    return (
      <span className="tag" role="status">
        <Clock3 size={14} />
        {t.capture.queued}
      </span>
    )
  }
  return (
    <span className={`tag ${source.transcript ? 'accent' : 'transcribing'}`} role="status">
      <LoaderCircle className="spin" size={14} />
      {source.transcript ? t.capture.processing : t.capture.transcribing}
    </span>
  )
}

type Deletion = 'audio' | 'transcript' | 'original'

export function CaptureRow({
  source,
  archive = false,
  onOpen,
}: {
  source: Capture
  archive?: boolean
  onOpen?: () => void
}) {
  const { t, locale } = useLocale()
  const { refresh, openNote, status } = useWorkspace()
  const menu = useContextMenu()
  const [expanded, expand] = useState(false)
  const [deleting, confirmDelete] = useState<Deletion | null>(null)
  const action = useAction()
  const busy = source.state === 'processing' || source.state === 'queued'
  const pending = source.state === 'manual' || source.state === 'failed'
  const canSplit = !busy && source.has_audio && Boolean(source.transcript)
  const retry = (source.text || source.transcript ? status.classification : status.transcription) === 'ready'
  const date = new Date(source.created_at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const content = source.text || source.transcript
  const title = content?.split('\n')[0] || t.capture.voiceNote
  const organizeLabel = archive ? t.capture.createNote : t.capture.organize
  const labels = {
    audio: t.capture.deleteAudio,
    transcript: t.capture.deleteTranscript,
    original: t.capture.deleteOriginal,
  }
  const warnings = {
    audio: t.capture.deleteAudioWarning,
    transcript: t.capture.deleteTranscriptWarning,
    original: source.text
      ? t.capture.deleteTextWarning
      : source.has_audio && source.transcript
        ? t.capture.deleteBothWarning
        : source.has_audio
          ? t.capture.deleteOnlyAudioWarning
          : t.capture.deleteOnlyTranscriptWarning,
  }
  function organize() {
    onOpen?.()
    openNote({ capture: source })
  }
  function requestDeletion(part: Deletion) {
    action.setError(null)
    confirmDelete(part)
  }
  function update(operation: 'retry' | 'dismiss' | Deletion) {
    void action.run(async () => {
      const suffix = operation === 'original' ? '' : `/${operation}`
      const method = operation === 'retry' || operation === 'dismiss' ? 'POST' : 'DELETE'
      await api(`/captures/${source.id}${suffix}`, method)
      confirmDelete(null)
      await refresh()
    })
  }
  const parts: Deletion[] = canSplit ? ['audio', 'transcript', 'original'] : ['original']
  const selection = deleting && parts.includes(deleting) ? deleting : null
  const retryButton = pending && retry && (
    <button className="quiet small" disabled={action.pending} onClick={() => update('retry')}>
      <RotateCw />
      {t.common.retry}
    </button>
  )
  const controls = (
    <>
      {retryButton}
      {pending && !archive && (
        <button className="quiet small" onClick={() => update('dismiss')} disabled={action.pending}>
          <Inbox />
          {t.capture.removeFromInbox}
        </button>
      )}
      {parts.map((part) => (
        <button
          key={part}
          className="quiet small danger"
          disabled={action.pending}
          onClick={() => requestDeletion(part)}
        >
          <Trash2 />
          {labels[part]}
        </button>
      ))}
    </>
  )
  return (
    <article className="capture-row">
      <SwipeRow
        swipeRight={
          busy
            ? undefined
            : {
                label: organizeLabel,
                releaseLabel: archive ? t.swipe.createNote : t.swipe.organize,
                icon: <NotebookPen />,
                tone: 'edit',
                onClick: organize,
              }
        }
        swipeLeft={{
          label: labels.original,
          releaseLabel: t.swipe.remove,
          icon: <Trash2 />,
          tone: 'remove',
          onClick: () => requestDeletion('original'),
        }}
        disabled={action.pending || Boolean(menu.anchor) || Boolean(selection)}
      >
        <button
          {...menu.trigger}
          className="row-title"
          aria-expanded={expanded}
          onClick={() => expand(!expanded)}
        >
          <span className="row-icon">{source.text ? <FileText /> : <AudioLines />}</span>
          <span className="clip">
            <strong>{title}</strong>
            <small>
              {date}
              {source.has_audio && source.audio_bytes !== null && (
                <span className="audio-size"> · {audioSize(source.audio_bytes, locale)}</span>
              )}
              {busy && source.text && ` · ${t.capture.processing}`}
              {!archive && !busy && ` · ${t.capture.unsorted}`}
            </small>
          </span>
        </button>
        {busy ? (
          <CaptureProgress source={source} />
        ) : (
          <button className="quiet small" onClick={organize}>
            {archive ? (
              <>
                <Plus />
                {t.note.label}
              </>
            ) : (
              organizeLabel
            )}
          </button>
        )}
      </SwipeRow>
      <ActionMenu menu={menu} label={t.capture.actions}>
        {!busy && (
          <button onClick={organize}>
            <Plus />
            {organizeLabel}
          </button>
        )}
        {controls}
      </ActionMenu>
      <Alert error={selection ? null : action.error || source.error} />
      {!expanded && source.state === 'manual' && source.error && retryButton}
      {(expanded || source.state === 'failed') && (
        <div className="detail-panel">
          <OriginalContent source={source} />
          <div className="actions wrap">{controls}</div>
        </div>
      )}
      {selection && (
        <ConfirmDelete
          title={labels[selection]}
          item={`${title} · ${date}`}
          action={action}
          onClose={() => confirmDelete(null)}
          onConfirm={() => update(selection)}
        >
          <p>
            {warnings[selection]} {selection === 'original' && t.capture.notesRemain}
          </p>
          {busy && <p>{t.capture.discardPending}</p>}
        </ConfirmDelete>
      )}
    </article>
  )
}

export function Originals() {
  const { t } = useLocale()
  const { captures } = useWorkspace()
  return (
    <section>
      <h1>{t.nav.originals}</h1>
      <p className="subtitle">{t.capture.originalsHint}</p>
      {captures.map((source) => (
        <CaptureRow key={source.id} source={source} archive />
      ))}
      {!captures.length && (
        <div className="empty">
          <AudioLines />
          {t.capture.empty}
        </div>
      )}
    </section>
  )
}
