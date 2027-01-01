import { lazy, StrictMode, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, Navigate, RouterProvider, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import '@fontsource-variable/inter/index.css'
import { ApiError, sessionQuery, temporaryFailure, type Status } from './api/client'
import { Auth } from './Auth'
import { QuickCapture } from './Capture'
import {
  captureAccount,
  captureAccountKey,
  capturePath,
  forgetCaptureAccount,
  launchDestination,
  launchUrl,
  localCaptureEnabled,
  rememberCaptureAccount,
  resumeGoogleLogin,
  retireLastScreen,
  type CaptureAccount,
} from './launch'
import { browserLocale, LocaleContext, messages } from './locale'
import { DeviceCaptures } from './Offline'
import { LoadError, Loading } from './ui'
import './style.css'

const Workspace = lazy(() =>
  import('./App').catch((error: unknown) => {
    if (!(error instanceof TypeError)) throw error
    console.error('Loading the workspace', error)
    return { default: () => <LoadError retry={() => window.location.reload()} /> }
  }),
)
const client = new QueryClient({
  defaultOptions: { queries: { retry: false, networkMode: 'always', staleTime: 15_000 } },
})

function revokeSession() {
  forgetCaptureAccount()
  // React Query retains the last successful result if the next status request also fails.
  client.setQueryData<Status>(sessionQuery.queryKey, (previous) =>
    previous?.user ? { ...previous, user: null, onboarding_pending: false } : previous,
  )
}

function Root() {
  const [language, setLanguage] = useState(browserLocale)
  const [local, setLocal] = useState<CaptureAccount | null>(null)
  const [remembered, setRemembered] = useState(false)
  const session = useQuery(sessionQuery)
  const denied = session.error instanceof ApiError && [401, 403].includes(session.error.status)
  const status = denied ? undefined : session.data
  const { pathname, search, hash } = useLocation()
  const link = pathname === '/reset-password' ? 'reset' : pathname === '/verify-email' ? 'verify' : null
  const capture = capturePath(pathname)
  const installed = localCaptureEnabled()
  const allowFallback =
    installed && !link && !hash && !['/invite', '/forgot-password'].includes(pathname) &&
    (!search || pathname + search === launchUrl)
  const fallback = !status && !denied && allowFallback ? local : null
  const userId = status?.user?.id ?? fallback?.userId
  const maxBytes = status?.max_audio_bytes ?? fallback?.maxBytes
  const locale = status?.user?.locale ?? fallback?.locale ?? language

  useEffect(() => {
    if (userId !== undefined) retireLastScreen(userId)
  }, [userId])
  useEffect(() => {
    if (denied) {
      revokeSession()
      setLocal(null)
      setRemembered(false)
    } else if (status && !session.error) {
      setLocal(null)
      setRemembered(rememberCaptureAccount(status))
    } else if (session.error) {
      setLocal(allowFallback && temporaryFailure(session.error) ? captureAccount() : null)
    }
  }, [status, session.error, allowFallback, denied])
  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])
  useEffect(() => {
    const expired = () => {
      revokeSession()
      const path = capturePath(window.location.pathname) ?? '/'
      window.location.replace(`${path}?auth_error=login_required`)
    }
    const accountChanged = (event: StorageEvent) => {
      if (event.key !== null && event.key !== captureAccountKey) return
      if (userId && userId !== captureAccount()?.userId) window.location.replace('/')
    }
    window.addEventListener('cavilia:expired', expired)
    window.addEventListener('storage', accountChanged)
    return () => {
      window.removeEventListener('cavilia:expired', expired)
      window.removeEventListener('storage', accountChanged)
    }
  }, [userId])

  let screen
  if (fallback && !capture) {
    screen = <Navigate replace to="/capture" />
  } else if (capture && userId && capture !== pathname) {
    screen = <Navigate replace to={capture} />
  } else if (capture && userId && maxBytes) {
    screen = (
      <QuickCapture
        key={`${userId}:${capture}`}
        writing={capture === '/capture/write'}
        userId={userId}
        maxBytes={maxBytes}
        offline={!!fallback || session.isError}
      />
    )
  } else if (!status) {
    screen = session.isError ? <LoadError retry={session.refetch} /> : <Loading />
  } else if (!status.user || link) {
    screen = (
      <Auth
        status={status}
        link={link}
        onLocale={setLanguage}
        onSuccess={async () => {
          await session.refetch({ throwOnError: true })
        }}
      />
    )
  } else if (pathname + search === launchUrl) {
    screen = <Navigate replace to={launchDestination(status.user.id)} />
  } else {
    screen = (
      <Suspense fallback={<Loading />}>
        <Workspace key={status.user.id} user={status.user} status={status} sessionError={session.isError} />
      </Suspense>
    )
  }
  if (installed && userId && !link) {
    screen = (
      <DeviceCaptures
        key={userId}
        userId={userId}
        remembered={!!fallback || remembered}
        sessionError={!!fallback || session.isError}
      >
        {screen}
      </DeviceCaptures>
    )
  }
  return <LocaleContext.Provider value={locale}>{screen}</LocaleContext.Provider>
}

async function start() {
  resumeGoogleLogin()
  if (import.meta.env.MODE === 'demo') {
    const { worker } = await import('./demo/worker')
    await worker.start({ onUnhandledRequest: 'bypass', quiet: true })
  } else if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('/sw.js').catch((error) => console.error('Service worker', error))
  }
  const router = createBrowserRouter([{ path: '*', element: <Root /> }])
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  )
}

start().catch((error) => {
  console.error(error)
  const locale = browserLocale()
  document.documentElement.lang = locale
  document.getElementById('root')!.textContent = messages[locale].common.startupFailed
})
