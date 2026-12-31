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
