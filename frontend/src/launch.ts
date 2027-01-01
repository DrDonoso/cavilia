import type { Locale, Status } from './api/client'
import { locales } from './locale'

export const launchUrl = '/?launch=pwa'
const oldRecorder = '/capture/record'

export function capturePath(pathname: string) {
  if (pathname === oldRecorder) return '/capture'
  if (pathname === '/capture' || pathname === '/capture/write') return pathname
}

function installed() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    ('standalone' in navigator && navigator.standalone === true)
  )
}

export function localCaptureEnabled() {
  return import.meta.env.PROD && import.meta.env.MODE !== 'demo' && installed()
}

function storage<T>(access: () => T) {
  try {
    return access()
  } catch (error) {
    if (!(error instanceof DOMException)) throw error
    console.warn('Browser storage unavailable', error.name)
    return null
  }
}

export function quickStartEnabled(userId: number) {
  const value = storage(() => localStorage.getItem(`cavilia:start:${userId}`))
  return value === '/capture' || value === oldRecorder
}

export function saveQuickStart(userId: number, enabled: boolean) {
  return storage(() => {
    const key = `cavilia:start:${userId}`
    if (enabled) localStorage.setItem(key, '/capture')
    else localStorage.removeItem(key)
    return true
  })
}

export function retireLastScreen(userId: number) {
  storage(() => {
    localStorage.removeItem(`cavilia:last:${userId}`)
    const key = `cavilia:start:${userId}`
    if (localStorage.getItem(key) === 'last') localStorage.removeItem(key)
  })
}

export function launchDestination(userId: number) {
  return installed() && quickStartEnabled(userId) ? '/capture' : '/'
}

export function takeOfflineNotice(userId: number) {
  return storage(() => {
    const key = `cavilia:offline-notice:${userId}`
    if (localStorage.getItem(key)) return false
    localStorage.setItem(key, '1')
    return true
  })
}

export const captureAccountKey = 'cavilia:capture-account'
export type CaptureAccount = { userId: number; locale: Locale; maxBytes: number }

export function captureAccount(): CaptureAccount | null {
  const value = storage(() => localStorage.getItem(captureAccountKey))
  if (!value) return null
  try {
    const profile: Partial<CaptureAccount> | null = JSON.parse(value)
    if (
      profile?.userId && Number.isSafeInteger(profile.userId) && profile.userId > 0 &&
      profile.maxBytes && Number.isSafeInteger(profile.maxBytes) && profile.maxBytes > 0 &&
      profile.locale && locales.includes(profile.locale)
    ) {
      return { userId: profile.userId, maxBytes: profile.maxBytes, locale: profile.locale }
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
  }
  console.warn('Invalid local capture profile')
  return null
}

export function forgetCaptureAccount() {
  storage(() => localStorage.removeItem(captureAccountKey))
}

export function rememberCaptureAccount({ user, max_audio_bytes }: Status) {
  if (import.meta.env.MODE === 'demo') return false
  // A normal tab may share the installed app's session, but never grants offline access.
  if (!user || !localCaptureEnabled()) {
    if (!user || captureAccount()?.userId !== user.id) forgetCaptureAccount()
    return false
  }
  const profile: CaptureAccount = { userId: user.id, locale: user.locale, maxBytes: max_audio_bytes }
  return storage(() => {
    localStorage.setItem(captureAccountKey, JSON.stringify(profile))
    return true
  }) === true
}

export function loginDestination({ pathname, search }: Pick<Location, 'pathname' | 'search'>) {
  return pathname + search === launchUrl ? launchUrl : capturePath(pathname) ?? '/'
}

// Google sign-in returns to the root in the same tab. Never store arbitrary URLs or fragments.
const loginKey = 'cavilia:after-login'

export function rememberGoogleLogin() {
  const destination = loginDestination(window.location)
  storage(() => {
    if (destination === '/') sessionStorage.removeItem(loginKey)
    else sessionStorage.setItem(loginKey, destination)
  })
}

export function resumeGoogleLogin() {
  const destination = storage(() => {
    const path = sessionStorage.getItem(loginKey)
    if (path) sessionStorage.removeItem(loginKey)
    return path
  })
  const { pathname, search, hash } = window.location
  if (pathname !== '/' || search || hash || !destination) return
  const path = destination === launchUrl ? launchUrl : capturePath(destination)
  if (path) window.history.replaceState(window.history.state, '', path)
}
