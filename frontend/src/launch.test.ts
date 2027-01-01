import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  launchDestination,
  loginDestination,
  quickStartEnabled,
  rememberGoogleLogin,
  resumeGoogleLogin,
  saveQuickStart,
  takeOfflineNotice,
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
  it('announces offline readiness once per account on each device', () => {
    vi.stubGlobal('localStorage', deviceStorage())
    expect(takeOfflineNotice(1)).toBe(true)
    expect(takeOfflineNotice(2)).toBe(true)
    expect(takeOfflineNotice(1)).toBe(false)
    vi.stubGlobal('localStorage', deviceStorage())
    expect(takeOfflineNotice(1)).toBe(true)
  })

  it('starts in the inbox unless this account opted into quick capture', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) })
    vi.stubGlobal('localStorage', deviceStorage())
    saveQuickStart(2, true)
    expect(launchDestination(1)).toBe('/')
    expect(launchDestination(2)).toBe('/capture')
    saveQuickStart(2, false)
    expect(launchDestination(2)).toBe('/')
  })

  it('keeps existing capture preferences enabled without accepting other saved paths', () => {
    vi.stubGlobal('localStorage', deviceStorage())
    for (const path of ['/capture', '/capture/record']) {
      localStorage.setItem('cavilia:start:1', path)
      expect(quickStartEnabled(1)).toBe(true)
    }
    localStorage.setItem('cavilia:start:1', '/capture/write')
    expect(quickStartEnabled(1)).toBe(false)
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
    expect(history.replaceState).toHaveBeenCalledExactlyOnceWith(null, '', '/capture')
  })
})
