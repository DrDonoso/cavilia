import { useRef, useState } from 'react'
import { Download, FileArchive, LoaderCircle, LockKeyhole, Upload } from 'lucide-react'
import { api, exportData, type Models } from './api/client'
import { audioSize, useLocale } from './locale'
import { Alert, CheckRow, Dialog, useAction } from './ui'
import { useWorkspace } from './workspace'

type Preview = {
  file: File
  exportedAt: string
  version: number
  counts: Models['ImportSummary']
}

export function DataTransfer() {
  const { t, locale } = useLocale()
  const { status, refresh, notify } = useWorkspace()
  const [audio, setAudio] = useState(true)
  const [collaborators, setCollaborators] = useState(false)
  const [preview, setPreview] = useState<Preview | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const exporting = useAction()
  const importing = useAction()
  const busy = exporting.pending || importing.pending
  const limit = status.max_transfer_bytes
  const size =
    limit < 1_000_000_000
      ? audioSize(limit, locale)
      : new Intl.NumberFormat(locale, { style: 'unit', unit: 'gigabyte' }).format(limit / 1_000_000_000)

  function download() {
    importing.setError(null)
    void exporting.run(async () => {
      const zip = await exportData({ include_audio: audio, include_collaborators: collaborators })
      const link = document.createElement('a')
      link.href = URL.createObjectURL(zip)
      link.download = `cavilia-${new Date().toISOString().slice(0, 10)}.zip`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    })
  }

  function inspect(file: File) {
    exporting.setError(null)
    void importing.run(async () => {
      const { readTransfer, summary } = await import('./transfer')
      const { data } = await readTransfer(file, status)
      setPreview({ file, counts: summary(data), exportedAt: data.exported_at, version: data.format_version })
    })
  }

  function close() {
    if (importing.pending) return
    importing.setError(null)
    setPreview(null)
  }

  function confirm(file: File) {
    void importing.run(async () => {
      await api<Models['ImportSummary']>('/data/import', 'POST', file.slice(0, file.size, 'application/zip'))
      await refresh()
      setPreview(null)
      notify(t.transfer.imported)
    })
  }

  return (
    <section className="transfer" aria-labelledby="transfer-title">
      <header>
        <h2 id="transfer-title">{t.transfer.title}</h2>
        <small>{t.transfer.limit(size)}</small>
      </header>
      <div className="transfer-grid">
        <div>
          <h3>{t.transfer.export}</h3>
          <p>{t.transfer.scope}</p>
          <fieldset disabled={busy}>
            <CheckRow value={audio} onChange={setAudio}>
              {t.transfer.audio}
            </CheckRow>
            <CheckRow value={collaborators} onChange={setCollaborators}>
              {t.transfer.collaborators}
            </CheckRow>
          </fieldset>
          {!audio && <small>{t.transfer.noAudio}</small>}
          {collaborators && <small>{t.transfer.ownOriginals}</small>}
          <button className="primary small" disabled={busy} onClick={download}>
            {exporting.pending ? <LoaderCircle className="spin" /> : <Download />}
            {exporting.pending ? t.transfer.preparing : t.transfer.download}
          </button>
        </div>
        <div>
          <h3>{t.transfer.import}</h3>
          <p>{t.transfer.chooseHint}</p>
          <p>{t.transfer.privateCopies}</p>
          <input
            type="file"
            accept=".zip,application/zip"
            hidden
            ref={input}
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) inspect(file)
              event.target.value = ''
            }}
          />
          <button className="secondary small" disabled={busy} onClick={() => input.current?.click()}>
            {importing.pending && !preview ? <LoaderCircle className="spin" /> : <Upload />}
            {importing.pending && !preview ? t.transfer.reading : t.transfer.choose}
          </button>
        </div>
      </div>
      <small className="transfer-privacy">
        <LockKeyhole size={14} />
        {t.transfer.privacy}
      </small>
      {!preview && <Alert error={exporting.error || importing.error} />}
      {preview && (
        <Dialog title={t.transfer.preview} onClose={close}>
          <div className="stack">
            <div className="actions">
              <FileArchive size={26} />
              <div className="clip">
                <strong>{preview.file.name}</strong>
                <small>
                  {new Date(preview.exportedAt).toLocaleString(locale)} · {audioSize(preview.file.size, locale)}
                  {' · v'}{preview.version}
                </small>
              </div>
            </div>
            <dl className="transfer-counts">
              <div>
                <dt>{t.nav.backlogs}</dt>
                <dd>{preview.counts.backlogs}</dd>
              </div>
              <div>
                <dt>{t.library.notes}</dt>
                <dd>{preview.counts.notes}</dd>
              </div>
              <div>
                <dt>{t.nav.originals}</dt>
                <dd>{preview.counts.captures}</dd>
              </div>
              <div>
                <dt>{t.transfer.recordings}</dt>
                <dd>{preview.counts.recordings}</dd>
              </div>
            </dl>
            <p>{t.transfer.privateCopies}</p>
            <Alert error={importing.error} />
            <div className="actions end wrap">
              <button className="quiet" disabled={importing.pending} onClick={close}>
                {t.common.cancel}
              </button>
              <button
                className="primary"
                disabled={importing.pending || importing.error === 'already_imported'}
                onClick={() => confirm(preview.file)}
              >
                {importing.pending && <LoaderCircle className="spin" />}
                {importing.pending ? t.transfer.importing : t.transfer.confirm}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  )
}
