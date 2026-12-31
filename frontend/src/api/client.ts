import { rememberGoogleLogin } from '../launch'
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
export const sessionQuery = { queryKey: ['session'], queryFn: () => api<Status>('/auth/status') }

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

async function request(path: string, method: string, body?: object) {
  const headers = new Headers({ 'X-Cavilia': '1' })
  if (body && !(body instanceof Blob)) headers.set('Content-Type', 'application/json')
  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
      body: body instanceof Blob ? body : body && JSON.stringify(body),
    })
  } catch (error) {
    if (error instanceof TypeError) throw new ApiError('offline', 0)
    throw error
  }
  if (!response.ok) {
    const data = response.headers.get('content-type')?.includes('application/json')
      ? await response.json()
      : null
    if (response.status === 401 && data?.detail === 'login_required') {
      window.dispatchEvent(new Event('cavilia:expired'))
    }
    const fallback = response.status === 413 && path.startsWith('/data/') ? 'transfer_too_large' : 'unavailable'
    const seconds = Number(response.headers.get('Retry-After'))
    throw new ApiError(
      typeof data?.detail === 'string' ? data.detail : fallback,
      response.status,
      Number.isSafeInteger(seconds) && seconds > 0 ? seconds : undefined,
    )
  }
  return response
}

export function api<T = void>(path: string, method?: string, body?: object): Promise<T>
export async function api(path: string, method = 'GET', body?: object): Promise<unknown> {
  const response = await request(path, method, body)
  return response.status === 204 ? undefined : response.json()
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
