import { ApiError } from './api/client'

type DraftKey = { id: string; revision: number }
type StoredContent = string | { data: ArrayBuffer; type: string }
export type LocalCapture = DraftKey & {
  userId: number
  updated: number
  title: string | null
  bytes: number
  interrupted: boolean
  state: 'draft' | 'pending' | 'sending' | 'failed'
  error: string | null
  retryAt: number
}

let opening: Promise<IDBDatabase> | undefined

function open() {
  return opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('cavilia-captures', 1)
    request.onupgradeneeded = () => {
      const entries = request.result.createObjectStore('entries', { keyPath: ['userId', 'id'] })
      entries.createIndex('owner', 'userId')
      request.result.createObjectStore('content')
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = db.onclose = () => {
        opening = undefined
        db.close()
      }
      resolve(db)
    }
  }).catch((error) => {
    opening = undefined
    throw error
  })
}

function read<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

// A successful put is not a durable save: wait for metadata and content to commit together.
async function transaction<T>(
  mode: IDBTransactionMode,
  work: (entries: IDBObjectStore, content: IDBObjectStore) => Promise<T>,
) {
  const db = await open()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(['entries', 'content'], mode)
    let result: T
    tx.oncomplete = () => resolve(result)
    tx.onabort = () => reject(tx.error ?? new DOMException('Storage transaction aborted', 'AbortError'))
    work(tx.objectStore('entries'), tx.objectStore('content')).then(
      (value) => {
        result = value
      },
      (error) => {
        reject(error)
        if (!tx.error) tx.abort()
      },
    )
  })
}

export function listCaptures(userId: number): Promise<LocalCapture[]> {
  return transaction('readonly', (entries) => read(entries.index('owner').getAll(userId)))
}

export function loadContent(entry: LocalCapture) {
  return transaction('readonly', async (_, content) => {
    const value: StoredContent | undefined = await read(content.get([entry.userId, entry.id]))
    if (typeof value === 'string') return value
    if (!value || value.data.byteLength !== entry.bytes) throw new ApiError('local_unavailable', 404)
    return new Blob([value.data], { type: value.type })
  })
}

export function storageError(error: unknown) {
  if (error instanceof ApiError) return error.code
  console.error('Saving local capture', error instanceof Error ? error.name : 'Unknown error')
  return error instanceof DOMException && error.name === 'QuotaExceededError' ? 'local_full' : 'local_unavailable'
}

function changed(): never {
  throw new ApiError('local_changed', 409)
}

export async function saveDraft(userId: number, key: DraftKey, content: string | Blob, interrupted: boolean) {
  // WebKit can reject Blob/File writes in IndexedDB. Read the bytes before starting the transaction.
  const value: StoredContent = typeof content === 'string'
    ? content
    : { data: await content.arrayBuffer(), type: content.type }
  return transaction('readwrite', async (entries, payloads) => {
    const index = [userId, key.id]
    const previous: LocalCapture | undefined = await read(entries.get(index))
    if ((previous?.revision ?? 0) !== key.revision || (previous && previous.state !== 'draft')) changed()
    const draft: LocalCapture = {
      userId,
      id: key.id,
      revision: key.revision + 1,
      updated: Date.now(),
      title: typeof content === 'string' ? content.trim().split('\n', 1)[0].slice(0, 120) : null,
      bytes: typeof content === 'string' ? 0 : content.size,
      interrupted,
      state: 'draft',
      error: null,
      retryAt: 0,
    }
    entries.put(draft)
    payloads.put(value, index)
    return draft
  })
}

// Re-read under the write lock so another editor cannot overwrite a sent or discarded draft.
function update(entry: LocalCapture, change: (current: LocalCapture) => LocalCapture | null) {
  return transaction('readwrite', async (entries, content) => {
    const index = [entry.userId, entry.id]
    const current: LocalCapture | undefined = await read(entries.get(index))
    if (!current || current.revision !== entry.revision) changed()
    const next = change(current)
    if (next) entries.put({ ...next, revision: current.revision + 1 })
    else {
      entries.delete(index)
      content.delete(index)
    }
  })
}

export function removeLocal(entry: LocalCapture) {
  if (entry.state === 'sending') changed()
  return update(entry, () => null)
}

export function enqueue(entry: LocalCapture) {
  return update(entry, (current) => {
    if (current.state === 'sending' || current.error === 'capture_deleted') changed()
    if (current.title === '') throw new ApiError('invalid_input', 422)
    return { ...current, state: 'pending', updated: Date.now(), error: null, retryAt: 0 }
  })
}

export function nextUpload(items: LocalCapture[]) {
  return items
    .filter((item) => item.state === 'sending' || item.state === 'pending')
    .sort((a, b) => a.updated - b.updated || a.id.localeCompare(b.id))
    .at(0)
}

export function claimUpload(userId: number, exclusive: boolean) {
  return transaction('readwrite', async (entries) => {
    const item = nextUpload(await read(entries.index('owner').getAll(userId)))
    if (!item) return null
    // A Web Lock is released on close. Without one, outlive the upload timeout before reclaiming.
    if (item.retryAt > Date.now() && !(exclusive && item.state === 'sending')) {
      return { wait: item.retryAt }
    }
    const sending: LocalCapture = {
      ...item,
      state: 'sending',
      revision: item.revision + 1,
      retryAt: Date.now() + 135_000,
    }
    entries.put(sending)
    return { entry: sending }
  })
}

export function finishUpload(entry: LocalCapture, failure?: { code: string; retryAt?: number }) {
  return update(entry, (current) => {
    if (!failure) return null
    return {
      ...current,
      state: failure.retryAt !== undefined ? 'pending' : 'failed',
      error: failure.code,
      retryAt: failure.retryAt ?? 0,
    }
  })
}
