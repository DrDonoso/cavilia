import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import '@fontsource-variable/inter/index.css'
import { App } from './App'
import { browserLocale, messages } from './locale'
import './style.css'

const client = new QueryClient({
  defaultOptions: { queries: { retry: false, networkMode: 'always', staleTime: 15_000 } },
})

async function start() {
  if (import.meta.env.MODE === 'demo') {
    const { worker } = await import('./demo/worker')
    await worker.start({ onUnhandledRequest: 'bypass', quiet: true })
  } else if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('/sw.js').catch((error) => console.error('Service worker', error))
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <BrowserRouter>
        <QueryClientProvider client={client}>
          <App />
        </QueryClientProvider>
      </BrowserRouter>
    </StrictMode>,
  )
}

start().catch((error) => {
  console.error(error)
  const locale = browserLocale()
  document.documentElement.lang = locale
  document.getElementById('root')!.textContent = messages[locale].common.startupFailed
})
