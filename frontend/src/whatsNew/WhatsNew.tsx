import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, type Models } from '../api/client'
import { useWorkspace } from '../workspace'
import { useLocale } from '../locale'
import { Alert, Dialog, Loading, useAction } from '../ui'
import { monthLabel, newsFor } from './notes'

export function WhatsNew({ defer }: { defer: boolean }) {
  const { t, locale } = useLocale()
  const { user, status } = useWorkspace()
  const [history, showHistory] = useState(false)
  const firstVisit = useRef(false)
  const client = useQueryClient()
  const action = useAction()
  const key = ['news', user.id]
  const query = useQuery({ queryKey: key, queryFn: () => api<Models['News'] | null>('/whats-new') })
  const release = useQuery({
    queryKey: ['version', status.version],
    queryFn: () => api<Models['VersionCheck']>('/version'),
    staleTime: 5 * 60_000,
    refetchInterval: 60 * 60_000,
  })
  const state = release.isError ? 'unknown' : release.data?.state ?? 'checking'
  const version = `${t('Versión', 'Version')} ${status.version}`
  const description = {
    checking: t('Buscando actualizaciones…', 'Checking for updates…'),
    current: t('Al día', 'Up to date'),
    outdated: t(`Disponible: ${release.data?.latest}`, `Available: ${release.data?.latest}`),
    local: t('Compilación local sin comparar', 'Local build, not compared'),
    unknown: t('No se pudo comprobar la última versión', 'Could not check the latest version'),
  }[state]
  const hint = `${description} · ${t('Ver novedades', 'What’s new')}`
  const notes = newsFor(user.is_admin)
  const unseen = query.data ? notes.filter((n) => !query.data?.seen.includes(n.id)) : []
  const visible = history ? notes : unseen
  const labels = {
    new: t('Nuevo', 'New'),
    improved: t('Mejora', 'Improvement'),
    fixed: t('Corrección', 'Fix'),
  }

  function mark(ids: string[]) {
    return action.run(async () => {
      const seen = await api<Models['News']>('/whats-new/seen', 'POST', { seen: ids })
      client.setQueryData(key, seen)
      showHistory(false)
    })
  }
  useEffect(() => {
    if (query.data === null && !firstVisit.current) {
      firstVisit.current = true
      void mark(notes.map((n) => n.id))
    }
  })
  function close() {
    if (unseen.length || query.data === null) void mark(visible.map((n) => n.id))
    else showHistory(false)
  }
  return (
    <>
      <Alert error={action.error} />
      <button
        className="version-trigger"
        title={hint}
        aria-label={`${version} · ${hint}`}
        aria-haspopup="dialog"
        onClick={() => showHistory(true)}
      >
        <span className="version-dot" data-state={state} aria-hidden="true" />
        <span className="clip">{version}</span>
      </button>
      {(history || (!defer && unseen.length > 0)) && (
        <Dialog title={t('Novedades', 'What’s new')} onClose={close}>
          <small>{version} · {description}</small>
          {query.isPending && <Loading />}
          <Alert error={query.isError ? 'offline' : action.error} />
          {visible.map((n, i) => (
            <div key={n.id} className="news">
              {(i === 0 || n.id.slice(0, 7) !== visible[i - 1].id.slice(0, 7)) && (
                <h3>{monthLabel(n.id.slice(0, 7), locale)}</h3>
              )}
              <span className="tag accent">{labels[n.type]}</span>
              <h4>{n[locale].title}</h4>
              <p>{n[locale].body}</p>
            </div>
          ))}
          <div className="actions end">
            <button className="primary" disabled={action.pending} onClick={close}>
              {t('Entendido', 'Got it')}
            </button>
          </div>
        </Dialog>
      )}
    </>
  )
}
