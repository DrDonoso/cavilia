import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  launchDestination,
  loginDestination,
  rememberGoogleLogin,
  rememberScreen,
  resumeGoogleLogin,
  saveStartScreen,
} from './launch'

function deviceStorage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('launch destinations', () => {
  it('keeps last screens per account and never remembers transient or untrusted destinations', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) })
    vi.stubGlobal('localStorage', deviceStorage())
    saveStartScreen(1, 'last')
    saveStartScreen(2, '/capture')
    rememberScreen(1, '/b/42')
    rememberScreen(2, '/notes')
    for (const path of ['/settings', '/admin', '/invite#example', '/notes?q=example', '//example.org']) {
      rememberScreen(1, path)
    }
    expect(launchDestination(1)).toBe('/b/42')
    expect(launchDestination(2)).toBe('/capture')
    expect(launchDestination(3)).toBe('/')
    saveStartScreen(1, '/')
    saveStartScreen(1, 'last')
    expect(launchDestination(1)).toBe('/')
  })

  it('can still launch the inbox if device storage is unavailable', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) })
    vi.stubGlobal('localStorage', {
      getItem() {
        throw new DOMException('Storage blocked', 'SecurityError')
      },
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(launchDestination(1)).toBe('/')
  })

  it('only carries known destinations through sign-in, without arbitrary search parameters', () => {
    const url = (path: string) => new URL(path, 'https://example.org')
    expect(loginDestination(url('/capture/write?source=example#draft'))).toBe('/capture/write')
    expect(loginDestination(url('/?launch=pwa'))).toBe('/?launch=pwa')
    expect(loginDestination(url('/invite#example'))).toBe('/')
    expect(loginDestination(url('/capture/other'))).toBe('/')
  })

  it('resumes a Google capture once and does not replace an error or an explicit link', () => {
    const location = new URL('https://example.org/capture/record')
    const history = { state: null, replaceState: vi.fn() }
    vi.stubGlobal('window', { location, history })
    vi.stubGlobal('sessionStorage', deviceStorage())
    for (const destination of ['/?auth_error=google_failed', '/settings?linked=1', '/verify-email#example']) {
      rememberGoogleLogin()
      location.href = new URL(destination, location).href
      resumeGoogleLogin()
      location.href = 'https://example.org/'
      resumeGoogleLogin()
      location.pathname = '/capture/record'
    }
    expect(history.replaceState).not.toHaveBeenCalled()
    rememberGoogleLogin()
    location.pathname = '/'
    resumeGoogleLogin()
    resumeGoogleLogin()
    expect(history.replaceState).toHaveBeenCalledExactlyOnceWith(null, '', '/capture/record')
  })
})
