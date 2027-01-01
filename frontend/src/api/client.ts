import { localCaptureEnabled, rememberGoogleLogin } from '../launch'
import type { components } from './schema'

export type Models = components['schemas']
export type Account = Models['Account']
export type Status = Models['Status']
export type Backlog = Models['BacklogView']
export type SavedView = Models['SavedView']
export type CardMove = Models['CardMove']
export type Note = Models['NoteView']
export type Capture = Models['CaptureView']
export type Column = Models['Column']
export type Kind = Note['kind']
export type Locale = Account['locale']

export const backlogColors = ['iris', 'fern', 'ochre', 'rose', 'blue', 'stone'] as const
export const sessionQuery = {
  queryKey: ['session'],
  queryFn: () => api<Status>('/auth/status', 'GET', undefined, {
    signal: localCaptureEnabled() ? AbortSignal.timeout?.(7000) : undefined,
  }),
}

export function clientId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // LAN HTTP origins can upload files and text but lack the secure-context UUID API.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('')
}

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly retryAfter?: number,
  ) {
    super(code)
  }
}

export function temporaryFailure(error: unknown) {
  return (
    error instanceof ApiError &&
    (error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500)
  )
}

type RequestOptions = { account?: number; signal?: AbortSignal }

async function request(path: string, method: string, body?: object, options?: RequestOptions) {
  const headers = new Headers({ 'X-Cavilia': '1' })
  if (options?.account !== undefined) headers.set('X-Cavilia-Account', String(options.account))
  if (body && !(body instanceof Blob)) headers.set('Content-Type', 'application/json')
  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
      signal: options?.signal,
      body: body instanceof Blob ? body : body && JSON.stringify(body),
    })
  } catch (error) {
    if (error instanceof TypeError || options?.signal?.aborted) throw new ApiError('offline', 0)
    throw error
  }
  if (!response.ok) {
    let detail: unknown
    if (response.headers.get('content-type')?.includes('application/json')) {
      try {
        detail = (await response.json())?.detail
      } catch (error) {
        // A truncated error response still carries the HTTP status and retry policy.
        if (!(error instanceof SyntaxError || error instanceof TypeError || options?.signal?.aborted)) throw error
      }
    }
    const expired = response.status === 401 && (detail === 'login_required' || options?.account !== undefined)
    if (path !== '/auth/status' && (expired || detail === 'account_changed')) {
      window.dispatchEvent(new Event('cavilia:expired'))
    }
    const fallback = response.status === 413 && path.startsWith('/data/') ? 'transfer_too_large' : 'unavailable'
    const seconds = Number(response.headers.get('Retry-After'))
    throw new ApiError(
      typeof detail === 'string' ? detail : fallback,
      response.status,
      Number.isSafeInteger(seconds) && seconds > 0 ? seconds : undefined,
    )
  }
  return response
}

export function api<T = void>(path: string, method?: string, body?: object, options?: RequestOptions): Promise<T>
export async function api(
  path: string,
  method = 'GET',
  body?: object,
  options?: RequestOptions,
): Promise<unknown> {
  const response = await request(path, method, body, options)
  if (response.status === 204) return undefined
  try {
    return await response.json()
  } catch (error) {
    if (error instanceof TypeError || options?.signal?.aborted) throw new ApiError('offline', 0)
    if (error instanceof SyntaxError) throw new ApiError('unavailable', 502)
    throw error
  }
}

export async function uploadCapture(id: string, content: string | Blob, account?: number) {
  const options = account === undefined ? undefined : { account, signal: AbortSignal.timeout?.(120_000) }
  const saved =
    typeof content === 'string'
      ? await api<Capture>('/captures/text', 'POST', { request_id: id, text: content }, options)
      : await api<Capture>(`/captures/audio/${id}`, 'POST', content, options)
  if (!Number.isSafeInteger(saved?.id)) throw new ApiError('unavailable', 502)
}

export async function exportData(options: Models['ExportOptions']) {
  const response = await request('/data/export', 'POST', options)
  if (!response.headers.get('content-type')?.startsWith('application/zip'))
    throw new ApiError('invalid_transfer', response.status)
  return response.blob()
}

export async function startGoogle(input: Models['GoogleStart']) {
  const response = await api<{ url: string }>('/auth/google', 'POST', input)
  if (input.intent === 'login') rememberGoogleLogin()
  window.location.assign(response.url)
}
