import { lazy, StrictMode, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, Navigate, RouterProvider, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import '@fontsource-variable/inter/index.css'
import { sessionQuery } from './api/client'
import { Auth } from './Auth'
import { QuickCapture } from './Capture'
import { capturePath, launchDestination, launchUrl, resumeGoogleLogin, retireLastScreen } from './launch'
import { browserLocale, LocaleContext, messages } from './locale'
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

function Root() {
  const [language, setLanguage] = useState(browserLocale)
  const session = useQuery(sessionQuery)
  const { pathname, search } = useLocation()
  const link = pathname === '/reset-password' ? 'reset' : pathname === '/verify-email' ? 'verify' : null
  const capture = capturePath(pathname)
  const locale = session.data?.user?.locale ?? language
  const userId = session.data?.user?.id
  useEffect(() => {
    if (userId !== undefined) retireLastScreen(userId)
  }, [userId])
  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])
  useEffect(() => {
    const expired = () => {
      const path = capturePath(window.location.pathname) ?? '/'
      window.location.replace(`${path}?auth_error=login_required`)
    }
    window.addEventListener('cavilia:expired', expired)
    return () => window.removeEventListener('cavilia:expired', expired)
  }, [])

  const status = session.data
  let screen
  if (!status) {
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
  } else if (capture && capture !== pathname) {
    screen = <Navigate replace to={capture} />
  } else if (capture) {
    screen = (
      <QuickCapture
        key={`${status.user.id}:${capture}`}
        writing={capture === '/capture/write'}
        userId={status.user.id}
        maxBytes={status.max_audio_bytes}
        offline={session.isError}
      />
    )
  } else {
    screen = (
      <Suspense fallback={<Loading />}>
        <Workspace key={status.user.id} user={status.user} status={status} sessionError={session.isError} />
      </Suspense>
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
