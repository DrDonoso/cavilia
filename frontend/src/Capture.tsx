import { useEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  AudioLines,
  Clock3,
  FileText,
  LoaderCircle,
  Lock,
  Mic,
  Paperclip,
  Plus,
  RotateCw,
  Square,
  Trash2,
  X,
} from 'lucide-react'
import { api, clientId, type Capture } from './api/client'
import { audioSize, useLocale } from './locale'
import { Alert, useAction } from './ui'
import { useWorkspace } from './workspace'

function release(recorder: MediaRecorder) {
  recorder.stream.getTracks().forEach((track) => track.stop())
}

export function CaptureBox({ onSave }: { onSave?: () => void }) {
  const { status, notify, refresh } = useWorkspace()
  const { t, locale } = useLocale()
  const action = useAction()
  const [text, setText] = useState('')
  const [file, setFile] = useState<Blob | null>(null)
  const [preview, setPreview] = useState('')
  const [recordedBytes, setRecordedBytes] = useState<number | null>(null)
  const recording = recordedBytes !== null
  const [waiting, setWaiting] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const requestId = useRef('')
  const input = useRef<HTMLInputElement>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const mounted = useRef(true)
  const bytes = file?.size ?? recordedBytes
  const limit = audioSize(status.max_audio_bytes, locale)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (recorder.current) release(recorder.current)
    }
  }, [])
  useEffect(() => {
    if (!recording) return
    const start = Date.now()
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 500)
    return () => clearInterval(timer)
  }, [recording])
  useEffect(() => {
    if (!file) return
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  function selectAudio(blob: Blob | null) {
    requestId.current = ''
    if (blob && (blob.size > status.max_audio_bytes || !blob.size)) {
      action.setError(blob.size ? 'audio_too_large' : 'invalid_audio')
      return
    }
    action.setError(null)
    setPreview('')
    setFile(blob)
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
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      const mimeType = [
        'audio/webm;codecs=opus',
        'audio/mp4;codecs=mp4a.40.2',
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ].find((type) => MediaRecorder.isTypeSupported(type))
      const active = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
      recorder.current = active
      const chunks: Blob[] = []
      let size = 0
      let failed = false
      active.ondataavailable = (event) => {
        if (failed || !mounted.current || !event.data.size) return
        chunks.push(event.data)
        size += event.data.size
        setRecordedBytes(size)
        if (size >= status.max_audio_bytes && active.state === 'recording') active.stop()
      }
      active.onerror = () => {
        failed = true
        action.setError('microphone')
        setRecordedBytes(null)
        release(active)
      }
      active.onstop = () => {
        release(active)
        recorder.current = null
        if (!mounted.current) return
        setRecordedBytes(null)
        if (!failed) selectAudio(new Blob(chunks, { type: chunks[0]?.type || active.mimeType }))
      }
      active.start(1000)
      setElapsed(0)
      setRecordedBytes(0)
    } catch (error) {
      console.error('Microphone', error)
      stream?.getTracks().forEach((track) => track.stop())
      action.setError('microphone')
    } finally {
      setWaiting(false)
    }
  }
  const canSend = Boolean(text.trim() || file) && !recording && !action.pending && !waiting
  function send() {
    if (!canSend) return
    void action.run(async () => {
      requestId.current ||= clientId()
      if (file) await api(`/captures/audio/${requestId.current}`, 'POST', file)
      else await api('/captures/text', 'POST', { request_id: requestId.current, text })
      setText('')
      selectAudio(null)
      await refresh()
      notify(t('Captura guardada en privado', 'Saved to your private inbox'))
      onSave?.()
    })
  }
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
          <button className="stop small" onClick={() => recorder.current?.stop()}>
            <Square fill="currentColor" />
            {t('Detener', 'Stop')}
          </button>
        </div>
      ) : file ? (
        <div className="record-preview">
          <audio controls src={preview || undefined} />
          <button
            className="icon"
            onClick={() => selectAudio(null)}
            aria-label={t('Descartar audio', 'Discard audio')}
            disabled={action.pending}
          >
            <X />
          </button>
        </div>
      ) : (
        <textarea
          rows={2}
          maxLength={100000}
          aria-label={t('Escribir una idea', 'Write an idea')}
          placeholder={t('¿Qué tienes en mente?', 'What’s on your mind?')}
          value={text}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') send()
          }}
          onChange={(e) => {
            requestId.current = ''
            setText(e.target.value)
            action.setError(null)
          }}
          disabled={action.pending || waiting}
        />
      )}
      <Alert error={action.error} />
      <div className="capture-bar">
        {!file && !recording && !text && (
          <>
            <button className="soft small" onClick={record} disabled={waiting}>
              {waiting ? <LoaderCircle className="spin" /> : <Mic />}
              {t('Grabar', 'Record')}
            </button>
            <input
              ref={input}
              type="file"
              accept="audio/*,.webm,.m4a,.ogg,.flac"
              hidden
              onChange={(e) => {
                selectAudio(e.target.files?.[0] ?? null)
                e.target.value = ''
              }}
            />
            <button
              className="quiet small"
              disabled={waiting}
              title={`${t('Subir audio', 'Upload audio')} · ${limit}`}
              aria-label={t('Subir audio', 'Upload audio')}
              onClick={() => input.current?.click()}
            >
              <Paperclip />
              <span className="upload-label">{t('Subir audio', 'Upload audio')}</span>
            </button>
          </>
        )}
        <div className="capture-info right">
          {bytes !== null ? (
            `${audioSize(bytes, locale)} ${t('de', 'of')} ${limit}`
          ) : action.error === 'audio_too_large' ? (
            limit
          ) : (
            <>
              <Lock size={13} />
              {t('Privado', 'Private')}
            </>
          )}
        </div>
        {!recording && (
          <button
            className="send"
            aria-label={t('Enviar captura', 'Send capture')}
            disabled={!canSend}
            onClick={send}
          >
            {action.pending ? <LoaderCircle className="spin" /> : <ArrowUp />}
          </button>
        )}
      </div>
      {import.meta.env.MODE === 'demo' && (
        <small className="demo-info">
          {t('Demo local. La transcripción es de ejemplo.', 'Local demo. Transcripts are simulated.')}
        </small>
      )}
    </div>
  )
}

export function OriginalContent({ source }: { source: Capture }) {
  const { t } = useLocale()
  return (
    <div className="original-content">
      {source.has_audio && <audio controls preload="none" src={`/api/captures/${source.id}/audio`} />}
      {(source.text || source.transcript) && <p>{source.text || source.transcript}</p>}
      {!source.has_audio && !source.text && !source.transcript && (
        <p className="muted">{t('Audio eliminado', 'Audio deleted')}</p>
      )}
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
        {t('En cola', 'Queued')}
      </span>
    )
  }
  return (
    <span className={`tag ${source.transcript ? 'accent' : 'transcribing'}`} role="status">
      <LoaderCircle className="spin" size={14} />
      {source.transcript ? t('Procesando…', 'Processing…') : t('Transcribiendo…', 'Transcribing…')}
    </span>
  )
}

export function CaptureRow({ source, archive = false }: { source: Capture; archive?: boolean }) {
  const { t, locale } = useLocale()
  const { refresh, openNote, status } = useWorkspace()
  const [expanded, expand] = useState(false)
  const [deleting, confirmDelete] = useState(false)
  const action = useAction()
  const busy = source.state === 'processing' || source.state === 'queued'
  const retry = (source.text || source.transcript ? status.classification : status.transcription) === 'ready'
  const date = new Date(source.created_at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const content = source.text || source.transcript
  function update(operation: 'retry' | 'dismiss' | 'audio') {
    void action.run(async () => {
      await api(`/captures/${source.id}/${operation}`, operation === 'audio' ? 'DELETE' : 'POST')
      confirmDelete(false)
      await refresh()
    })
  }
  return (
    <article className="capture-row">
      <div className="row">
        <button className="row-title" aria-expanded={expanded} onClick={() => expand(!expanded)}>
          <span className="row-icon">{source.text ? <FileText /> : <AudioLines />}</span>
          <span className="clip">
            <strong>
              {content?.split('\n')[0] ||
                (source.has_audio ? t('Nota de voz', 'Voice note') : t('Audio eliminado', 'Deleted audio'))}
            </strong>
            <small>
              {date}
              {source.has_audio && source.audio_bytes !== null && (
                <span className="audio-size"> · {audioSize(source.audio_bytes, locale)}</span>
              )}
              {busy && source.text && ` · ${t('Procesando…', 'Processing…')}`}
              {!archive && !busy && ` · ${t('Sin organizar', 'Unsorted')}`}
            </small>
          </span>
        </button>
        {busy ? (
          <CaptureProgress source={source} />
        ) : (
          <button className="quiet small" onClick={() => openNote({ capture: source })}>
            {archive ? (
              <>
                <Plus />
                {t('Nota', 'Note')}
              </>
            ) : (
              t('Organizar', 'Organize')
            )}
          </button>
        )}
      </div>
      <Alert error={action.error || source.error} />
      {(expanded || source.state === 'failed') && (
        <div className="detail-panel">
          <OriginalContent source={source} />
          <div className="actions wrap">
            {retry && (source.state === 'failed' || source.state === 'manual') && (
              <button className="quiet small" disabled={action.pending} onClick={() => update('retry')}>
                <RotateCw />
                {t('Reintentar', 'Retry')}
              </button>
            )}
            {!archive && !busy && (
              <button className="quiet small" onClick={() => update('dismiss')} disabled={action.pending}>
                {t('Quitar de la bandeja', 'Remove from inbox')}
              </button>
            )}
            {source.has_audio && !deleting && (
              <button className="quiet small danger right" onClick={() => confirmDelete(true)}>
                <Trash2 />
                {t('Borrar audio', 'Delete audio')}
              </button>
            )}
          </div>
          {deleting && (
            <div className="confirmation">
              <p>
                {t(
                  'El audio se eliminará para siempre. Las notas y la transcripción se conservarán.',
                  'Audio will be permanently deleted. Notes and transcript will remain.',
                )}
              </p>
              <div className="actions end">
                <button className="quiet" onClick={() => confirmDelete(false)}>
                  {t('Cancelar', 'Cancel')}
                </button>
                <button
                  className="secondary danger"
                  onClick={() => update('audio')}
                  disabled={action.pending}
                >
                  {t('Borrar audio', 'Delete audio')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </article>
  )
}

export function Originals() {
  const { t } = useLocale()
  const { captures } = useWorkspace()
  return (
    <section>
      <h1>{t('Originales', 'Originals')}</h1>
      <p className="subtitle">
        {t(
          'Solo tú puedes consultar tus grabaciones, textos y transcripciones.',
          'Only you can access your recordings, texts and transcripts.',
        )}
      </p>
      {captures.map((source) => (
        <CaptureRow key={source.id} source={source} archive />
      ))}
      {!captures.length && (
        <div className="empty">
          <AudioLines />
          {t('Tus capturas aparecerán aquí.', 'Your captures will appear here.')}
        </div>
      )}
    </section>
  )
}
