export const launchUrl = '/?launch=pwa'
const capturePaths = ['/capture', '/capture/record', '/capture/write'] as const
export type CapturePath = (typeof capturePaths)[number]
export type StartScreen = '/' | '/capture' | '/capture/record' | 'last'

export function capturePath(pathname: string) {
  return capturePaths.find((path) => path === pathname)
}

function installed() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    ('standalone' in navigator && navigator.standalone === true)
  )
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

export function startScreen(userId: number): StartScreen {
  const value = storage(() => localStorage.getItem(`cavilia:start:${userId}`))
  return value === '/capture' || value === '/capture/record' || value === 'last' ? value : '/'
}

export function saveStartScreen(userId: number, screen: StartScreen) {
  return storage(() => {
    localStorage.setItem(`cavilia:start:${userId}`, screen)
    if (screen !== 'last') localStorage.removeItem(`cavilia:last:${userId}`)
    return true
  })
}

function restorable(path: string) {
  return (
    capturePath(path) !== undefined ||
    ['/', '/notes', '/archive', '/originals'].includes(path) ||
    /^\/b\/[1-9]\d*$/.test(path)
  )
}

export function rememberScreen(userId: number, path: string) {
  if (!installed() || !restorable(path) || startScreen(userId) !== 'last') return
  storage(() => localStorage.setItem(`cavilia:last:${userId}`, path))
}

export function launchDestination(userId: number) {
  if (!installed()) return '/'
  const screen = startScreen(userId)
  if (screen !== 'last') return screen
  const last = storage(() => localStorage.getItem(`cavilia:last:${userId}`))
  return last && restorable(last) ? last : '/'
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
  if (destination === launchUrl || capturePath(destination))
    window.history.replaceState(window.history.state, '', destination)
}
