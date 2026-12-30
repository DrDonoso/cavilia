import { useEffect, useRef, useState } from 'react'
import { NavLink, Navigate, Route, Routes, useLocation, useMatch, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Archive,
  AudioLines,
  ChevronRight,
  Files,
  Inbox,
  LogOut,
  Menu,
  PanelLeft,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  X,
} from 'lucide-react'
import { api, sessionQuery, type Account, type Backlog, type Capture, type Note, type Status } from './api/client'
import { Auth } from './Auth'
import { browserLocale, LocaleContext, useLocale } from './locale'
import { Alert, Brand, Dialog, Loading, Notice, useAction } from './ui'
import { WorkspaceContext, type EditorTarget, useWorkspace } from './workspace'
import { CaptureBox, Originals } from './Capture'
import { Library, NoteEditor, SearchDialog } from './Library'
import { BacklogDialog, BacklogList } from './Backlogs'
import { Onboarding } from './Onboarding'
import { Administration, Settings } from './Settings'
import { WhatsNew } from './whatsNew/WhatsNew'

export function App() {
  const [language, setLanguage] = useState(browserLocale)
  const session = useQuery(sessionQuery)
  const locale = session.data?.user?.locale ?? language
  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])
  useEffect(() => {
    const expired = () => window.location.replace('/?auth_error=login_required')
    window.addEventListener('cavilia:expired', expired)
    return () => window.removeEventListener('cavilia:expired', expired)
  }, [])

  return (
    <LocaleContext.Provider value={locale}>
      {!session.data ? (
        session.isError ? (
          <LoadError retry={session.refetch} />
        ) : (
          <Loading />
        )
      ) : session.data.user ? (
        <Workspace key={session.data.user.id} user={session.data.user} status={session.data} />
      ) : (
        <Auth
          status={session.data}
          onLocale={setLanguage}
          onSuccess={async () => {
            await session.refetch({ throwOnError: true })
          }}
        />
      )}
    </LocaleContext.Provider>
  )
}

function LoadError({ retry }: { retry: () => void }) {
  const { t } = useLocale()
  return (
    <div className="loading">
      <Alert error="offline" />
      <button className="secondary" onClick={() => retry()}>
        {t('Reintentar', 'Retry')}
      </button>
    </div>
  )
}

function Workspace({ status, user }: { status: Status; user: Account }) {
  const [capture, showCapture] = useState(false)
  const [search, showSearch] = useState(false)
  const [note, setNote] = useState<EditorTarget | null>(null)
  const [editor, setEditor] = useState<{ backlog?: Backlog; tab?: 'details' | 'members' | 'columns' } | null>(
    null,
  )
  const [toast, setToast] = useState('')
  const timer = useRef<number>(undefined)
  const data = useQuery({
    queryKey: ['workspace', user.id],
    queryFn: async () => {
      const [backlogs, captures] = await Promise.all([
        api<Backlog[]>('/backlogs'),
        api<Capture[]>('/captures'),
      ])
      const notes = await api<Note[]>('/notes')
      return { backlogs, captures, notes }
    },
    refetchInterval: (query) =>
      query.state.data?.captures.some((c) => c.state === 'queued' || c.state === 'processing')
        ? 1600
        : 30_000,
  })
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === 'k' &&
        !document.querySelector('dialog[open]')
      ) {
        event.preventDefault()
        showSearch(true)
      }
    }
    window.addEventListener('keydown', handle)
    return () => {
      window.removeEventListener('keydown', handle)
      clearTimeout(timer.current)
    }
  }, [])
  if (!data.data) return data.isError ? <LoadError retry={data.refetch} /> : <Loading />
  function notify(message: string) {
    clearTimeout(timer.current)
    setToast(message)
    timer.current = window.setTimeout(() => setToast(''), 3200)
  }
  return (
    <WorkspaceContext.Provider
      value={{
        status,
        user,
        ...data.data,
        openNote: setNote,
        notify,
        refresh: async () => {
          await data.refetch()
        },
        openBacklog: (backlog, tab) => setEditor({ backlog, tab }),
      }}
    >
      <Shell onSearch={() => showSearch(true)} onCapture={() => showCapture(true)} offline={data.isError} />
      {note && <NoteEditor target={note} close={() => setNote(null)} />}
      {editor && <BacklogDialog {...editor} close={() => setEditor(null)} />}
      {capture && <QuickCapture close={() => showCapture(false)} />}
      {search && <SearchDialog close={() => showSearch(false)} />}
      {toast && <Notice message={toast} />}
    </WorkspaceContext.Provider>
  )
}

function QuickCapture({ close }: { close: () => void }) {
  const { t } = useLocale()
  return (
    <Dialog title={t('Nueva captura', 'Quick capture')} onClose={close}>
      <CaptureBox onSave={close} />
    </Dialog>
  )
}

function Shell({
  onSearch,
  onCapture,
  offline,
}: {
  onSearch: () => void
  onCapture: () => void
  offline: boolean
}) {
  const { user, status, backlogs, notes, captures, openBacklog } = useWorkspace()
  const { t } = useLocale()
  const location = useLocation()
  const navigate = useNavigate()
  const client = useQueryClient()
  const action = useAction()
  const content = useRef<HTMLElement>(null)
  const [guide, showGuide] = useState(false)
  const requestedGuide = useRef(false)
  const startGuide = useAction()
  const [mobileNav, toggleNav] = useState(false)
  const [collapsed, collapse] = useState(false)
  const match = useMatch('/b/:backlogId')
  const selected = backlogs.find((b) => b.id === Number(match?.params.backlogId))
  const pending =
    notes.filter((n) => !n.reviewed && !n.archived).length +
    captures.filter((c) => c.state !== 'ready').length
  const pages = [
    { to: '/', icon: Inbox, label: t('Bandeja', 'Inbox') },
    { to: '/notes', icon: Files, label: t('Todas las notas', 'All notes') },
    { to: '/originals', icon: AudioLines, label: t('Originales', 'Originals') },
    { to: '/archive', icon: Archive, label: t('Archivo', 'Archive') },
  ]
  const page = pages.find((item) => item.to === location.pathname)
  const title =
    selected?.title ??
    page?.label ??
    (location.pathname === '/admin' ? t('Administración', 'Administration') : t('Ajustes', 'Settings'))
  useEffect(() => {
    document.title = `${title} · Cavilia`
  }, [title])
  useEffect(() => {
    toggleNav(false)
    if (location.pathname !== '/') showGuide(false)
  }, [location.pathname])
  const authError = new URLSearchParams(location.search).get('auth_error')
  const inbox = location.pathname === '/'
  const loadError = authError || (offline ? 'offline' : null)
  useEffect(() => {
    if (!inbox || loadError || !status.onboarding_pending || requestedGuide.current) return
    requestedGuide.current = true
    void startGuide.run(async () => {
      const first = await api<boolean>('/onboarding/start', 'POST')
      client.setQueryData<Status>(sessionQuery.queryKey, (s) =>
        s?.user?.id === user.id ? { ...s, onboarding_pending: false } : s,
      )
      // Don't interrupt someone who already started interacting while the request was in flight.
      if (first && !guide && document.activeElement === document.body) showGuide(true)
    })
  })
  function replayGuide() {
    if (startGuide.error) requestedGuide.current = false
    startGuide.setError(null)
    showGuide(true)
    navigate('/')
  }

  return (
    <div className={`shell ${mobileNav ? 'nav-open' : ''} ${collapsed ? 'collapsed' : ''}`}>
      {mobileNav && (
        <button
          className="scrim"
          aria-label={t('Cerrar menú', 'Close menu')}
          onClick={() => toggleNav(false)}
        />
      )}
      <aside>
        <div className="side-head">
          <Brand />
          <button className="icon mobile" aria-label={t('Cerrar', 'Close')} onClick={() => toggleNav(false)}>
            <X />
          </button>
        </div>
        <nav>
          <button
            className="nav-link desktop"
            onClick={() => {
              toggleNav(false)
              onSearch()
            }}
          >
            <Search />
            {t('Buscar', 'Search')}
            <kbd>Ctrl K</kbd>
          </button>
          {pages.map(({ to, icon: Icon, label }) => (
            <NavLink to={to} key={to} className="nav-link">
              <Icon />
              {label}
              {to === '/' && pending > 0 && <span className="counter">{pending}</span>}
            </NavLink>
          ))}
          <div className="nav-heading">
            Backlogs
            <button
              className="icon"
              aria-label={t('Nuevo backlog', 'New backlog')}
              onClick={() => {
                toggleNav(false)
                openBacklog()
              }}
            >
              <Plus />
            </button>
          </div>
          {backlogs.length ? (
            <BacklogList />
          ) : (
            <button
              className="nav-link add-space"
              onClick={() => {
                toggleNav(false)
                openBacklog()
              }}
            >
              <Plus />
              {t('Crear backlog', 'Create backlog')}
            </button>
          )}
        </nav>
        <div className="side-bottom">
          {user.is_admin && (
            <NavLink to="/admin" className="nav-link">
              <ShieldCheck />
              {t('Administración', 'Administration')}
            </NavLink>
          )}
          <NavLink to="/settings" className="nav-link">
            <Settings2 />
            {t('Ajustes', 'Settings')}
          </NavLink>
          <Alert error={action.error} />
          <div className="account">
            <NavLink to="/settings">
              <span className="avatar">{user.name.slice(0, 1).toUpperCase()}</span>
              <span className="clip">
                {user.name}
                <small>@{user.username}</small>
              </span>
            </NavLink>
            <button
              className="icon"
              aria-label={t('Cerrar sesión', 'Sign out')}
              title={t('Cerrar sesión', 'Sign out')}
              disabled={action.pending}
              onClick={() =>
                action.run(async () => {
                  await api('/auth/logout', 'POST')
                  await client.cancelQueries()
                  client.clear()
                  navigate('/', { replace: true })
                  window.location.reload()
                })
              }
            >
              <LogOut />
            </button>
          </div>
          <WhatsNew defer={inbox && (guide || startGuide.pending)} />
        </div>
      </aside>
      <div className="page">
        <header className="topbar">
          <button
            className="icon mobile"
            aria-label={t('Abrir menú', 'Open menu')}
            onClick={() => toggleNav(true)}
          >
            <Menu />
          </button>
          <button
            className="icon desktop"
            aria-label={t('Alternar barra lateral', 'Toggle sidebar')}
            onClick={() => collapse(!collapsed)}
          >
            <PanelLeft />
          </button>
          <span className="crumb">
            <span className="desktop">{selected ? 'Backlogs' : 'Cavilia'}</span>
            <ChevronRight size={14} className="desktop" />
            <span className="clip">{title}</span>
          </span>
          {import.meta.env.MODE === 'demo' && <span className="demo-label">Demo</span>}
          <button className="icon mobile" aria-label={t('Buscar', 'Search')} onClick={onSearch}>
            <Search />
          </button>
          <button className="primary small" onClick={onCapture}>
            <Plus />
            {t('Capturar', 'Capture')}
          </button>
        </header>
        <main className="content" ref={content}>
          <Alert error={loadError || (inbox && startGuide.error ? 'guide_unavailable' : null)} />
          <Routes>
            <Route path="/" element={<Library mode="inbox" />} />
            <Route path="/notes" element={<Library mode="all" />} />
            <Route path="/archive" element={<Library mode="archive" />} />
            <Route path="/originals" element={<Originals />} />
            <Route path="/settings" element={<Settings onReplay={replayGuide} />} />
            {user.is_admin && <Route path="/admin" element={<Administration />} />}
            <Route
              path="/b/:backlogId"
              element={
                selected ? (
                  <Library key={selected.id} mode="backlog" backlog={selected} />
                ) : (
                  <Alert error="not_found" />
                )
              }
            />
            <Route path="*" element={<Navigate replace to="/" />} />
          </Routes>
          {inbox && guide && <Onboarding inbox={content} onClose={() => showGuide(false)} />}
        </main>
      </div>
    </div>
  )
}
