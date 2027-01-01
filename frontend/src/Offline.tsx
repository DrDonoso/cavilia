import { createContext, useContext, useEffect, useEffectEvent, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError, sessionQuery, temporaryFailure, uploadCapture } from './api/client'
import {
  claimUpload,
  finishUpload,
  listCaptures,
  loadContent,
  nextUpload,
  storageError,
  type LocalCapture,
} from './captureStore'
import { useLocale } from './locale'
import { useNotice } from './ui'

export type Device = {
  userId: number
  ready: boolean
  offline: boolean
  error: string | null
  items: LocalCapture[]
  changed: (queued?: boolean) => void
  retry: () => void
}

const DeviceContext = createContext<Device | null>(null)

export function useDevice() {
  return useContext(DeviceContext)
}

function useShellReady() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const sw = navigator.serviceWorker
    if (!sw) return
    const check = () => sw.controller?.postMessage('cavilia:check-shell')
    const receive = (event: MessageEvent) => {
      if (event.source === sw.controller && event.data === 'cavilia:shell-ready') setReady(true)
    }
    sw.addEventListener('message', receive)
    sw.addEventListener('controllerchange', check)
    check()
    return () => {
      sw.removeEventListener('message', receive)
      sw.removeEventListener('controllerchange', check)
    }
  }, [])
  return ready
}

export function DeviceCaptures({
  userId,
  remembered,
  sessionError,
  children,
}: {
  userId: number
  remembered: boolean
  sessionError: boolean
  children: ReactNode
}) {
  const { t } = useLocale()
  const client = useQueryClient()
  const { notify, notice } = useNotice()
  const shellReady = useShellReady()
  const [events] = useState(() => new EventTarget())
  const [items, setItems] = useState<LocalCapture[]>()
  const [error, setError] = useState<string | null>(null)
  const [offline, setOffline] = useState(!navigator.onLine)
  const saved = useEffectEvent((count: number) => notify(count === 1 ? t.capture.saved : t.device.sent(count)))

  useEffect(() => {
    const channel = typeof BroadcastChannel === 'undefined'
      ? null
      : new BroadcastChannel(`cavilia:captures:${userId}`)
    const listener = new AbortController()
    const { signal } = listener
    let timer: number | undefined
    let delay = 2000
    let notBefore = 0
    let running = false
    let requested = false
    let revision = 0

    function report(error: unknown) {
      if (!signal.aborted) setError(storageError(error))
    }

    async function refresh() {
      const version = ++revision
      const rows = await listCaptures(userId)
      if (!signal.aborted && version === revision) {
        setItems(rows.sort((a, b) => b.updated - a.updated))
        setError(null)
      }
      return rows
    }

    function update(sent = false) {
      void refresh().catch(report)
      if (sent) {
        const queryKey = ['workspace', userId]
        client.removeQueries({ queryKey, type: 'inactive' })
        void client.invalidateQueries({ queryKey })
      }
    }

    function publish(sent = 0) {
      if (signal.aborted) return
      update(sent > 0)
      channel?.postMessage(sent ? 'sent' : 'changed')
      if (sent) saved(sent)
    }

    function schedule(ms: number) {
      clearTimeout(timer)
      if (!signal.aborted) timer = window.setTimeout(start, Math.min(ms, 2_147_483_647))
    }

    function pause(error: ApiError) {
      if (error.status !== 429) setOffline(true)
      if (error.retryAfter) notBefore = Date.now() + 1000 * error.retryAfter
      schedule(Math.max(delay, notBefore - Date.now()))
      delay = Math.min(delay * 2, 60_000)
    }

    async function send(item: LocalCapture) {
      try {
        const content = await loadContent(item)
        if (signal.aborted) return 'paused'
        await uploadCapture(item.id, content, userId)
      } catch (error) {
        if (!(error instanceof ApiError)) throw error
        if (error.status === 401 || error.code === 'account_changed') {
          await finishUpload(item, { code: error.code, retryAt: 0 })
          return 'paused'
        }
        if (temporaryFailure(error)) {
          pause(error)
          await finishUpload(item, { code: error.code, retryAt: notBefore })
          return 'paused'
        }
        await finishUpload(item, { code: error.status === 410 ? 'capture_deleted' : error.code })
        return 'rejected'
      }
      await finishUpload(item)
      return 'sent'
    }

    async function sync(exclusive: boolean) {
      if (signal.aborted) return
      const status = await client.fetchQuery({ ...sessionQuery, staleTime: 0 })
      if (signal.aborted || status.user?.id !== userId) return
      setOffline(false)
      let sent = 0
      try {
        while (!signal.aborted) {
          const next = await claimUpload(userId, exclusive)
          if (!next) {
            delay = 2000
            return
          }
          if (next.wait !== undefined) return schedule(next.wait - Date.now())
          publish()
          const result = await send(next.entry)
          if (result === 'sent') sent++
          else publish()
          if (result === 'paused') return
        }
      } finally {
        // Refresh the workspace once, not all three lists for each item in a backlog of uploads.
        if (sent) publish(sent)
      }
    }

    function start() {
      if (signal.aborted || document.visibilityState !== 'visible') return
      if (running) {
        requested = true
        return
      }
      if (notBefore > Date.now()) return schedule(notBefore - Date.now())
      clearTimeout(timer)
      running = true
      const job = navigator.locks
        ? navigator.locks.request(`cavilia:send:${userId}`, () => sync(true))
        : sync(false)
      void job
        .catch((error) => {
          if (signal.aborted) return
          if (error instanceof ApiError && temporaryFailure(error)) pause(error)
          else report(error)
        })
        .finally(() => {
          running = false
          if (requested) {
            requested = false
            start()
          }
        })
    }

    function resume() {
      if (document.visibilityState !== 'visible') return
      update()
      start()
    }

    if (channel) channel.onmessage = (event) => update(event.data === 'sent')
    events.addEventListener('changed', () => publish(), { signal })
    events.addEventListener('send', start, { signal })
    events.addEventListener('retry', resume, { signal })
    events.addEventListener('lost', () => {
      if (!running) schedule(delay)
    }, { signal })
    window.addEventListener('offline', () => setOffline(true), { signal })
    window.addEventListener('online', resume, { signal })
    document.addEventListener('visibilitychange', resume, { signal })
    void refresh().then((rows) => {
      if (nextUpload(rows)) start()
    }).catch(report)
    return () => {
      listener.abort()
      clearTimeout(timer)
      channel?.close()
    }
  }, [client, events, userId])

  useEffect(() => {
    if (sessionError) events.dispatchEvent(new Event('lost'))
  }, [sessionError, events])

  return (
    <DeviceContext.Provider value={{
      userId,
      ready: remembered && shellReady && !!items && !error,
      offline: offline || sessionError,
      error,
      items: items ?? [],
      changed(queued) {
        events.dispatchEvent(new Event('changed'))
        if (queued) events.dispatchEvent(new Event('send'))
      },
      retry: () => events.dispatchEvent(new Event('retry')),
    }}>
      {children}
      {notice}
    </DeviceContext.Provider>
  )
}
