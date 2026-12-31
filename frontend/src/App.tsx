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
import { PullToRefresh } from './PullToRefresh'
import { Administration, Settings } from './Settings'
import { WhatsNew } from './whatsNew/WhatsNew'

export function App() {
  const [language, setLanguage] = useState(browserLocale)
  const session = useQuery(sessionQuery)
  const { pathname } = useLocation()
  const link = pathname === '/reset-password' ? 'reset' : pathname === '/verify-email' ? 'verify' : null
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
      ) : session.data.user && !link ? (
        <Workspace
          key={session.data.user.id}
          user={session.data.user}
          status={session.data}
          sessionError={session.isError}
        />
      ) : (
        <Auth
          status={session.data}
          link={link}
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
        {t.common.retry}
      </button>
    </div>
  )
}

function Workspace({ status, user, sessionError }: { status: Status; user: Account; sessionError: boolean }) {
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
      <Shell
        onSearch={() => showSearch(true)}
        onCapture={() => showCapture(true)}
        offline={data.isError || sessionError}
      />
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
    <Dialog title={t.capture.quick} onClose={close}>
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
  const pageRoot = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLElement>(null)
  const [guide, showGuide] = useState(false)
  const [history, showHistory] = useState(false)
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
    { to: '/', icon: Inbox, label: t.nav.inbox },
    { to: '/notes', icon: Files, label: t.nav.allNotes },
    { to: '/originals', icon: AudioLines, label: t.nav.originals },
    { to: '/archive', icon: Archive, label: t.nav.archive },
  ]
  const page = pages.find((item) => item.to === location.pathname)
  const title =
    selected?.title ?? page?.label ?? (location.pathname === '/admin' ? t.nav.admin : t.nav.settings)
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
        <button className="scrim" aria-label={t.nav.closeMenu} onClick={() => toggleNav(false)} />
      )}
      <aside>
        <div className="side-head">
          <Brand />
          <button className="icon mobile" aria-label={t.common.close} onClick={() => toggleNav(false)}>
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
            {t.common.search}
            <kbd>{t.nav.shortcut}</kbd>
          </button>
          {pages.map(({ to, icon: Icon, label }) => (
            <NavLink to={to} key={to} className="nav-link">
              <Icon />
              {label}
              {to === '/' && pending > 0 && <span className="counter">{pending}</span>}
            </NavLink>
          ))}
          <div className="nav-heading">
            {t.nav.backlogs}
            <button
              className="icon"
              aria-label={t.backlog.new}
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
              {t.backlog.create}
            </button>
          )}
        </nav>
        <div className="side-bottom">
          {user.is_admin && (
            <NavLink to="/admin" className="nav-link">
              <ShieldCheck />
              {t.nav.admin}
            </NavLink>
          )}
          <NavLink to="/settings" className="nav-link">
            <Settings2 />
            {t.nav.settings}
          </NavLink>
          <Alert error={action.error} />
          <div className="account">
            <NavLink to="/settings/account">
              <span className="avatar">{user.name.slice(0, 1).toUpperCase()}</span>
              <span className="clip">
                {user.name}
                <small>@{user.username}</small>
              </span>
            </NavLink>
            <button
              className="icon"
              aria-label={t.nav.signOut}
              title={t.nav.signOut}
              disabled={action.pending}
              onClick={() =>
                action.run(async () => {
                  await api('/auth/logout', 'POST')
                  await client.cancelQueries()
                  // Leave the workspace before a client-side navigation can refetch private data.
                  window.location.replace('/')
                })
              }
            >
              <LogOut />
            </button>
          </div>
          <WhatsNew defer={inbox && (guide || startGuide.pending)} history={history} showHistory={showHistory} />
        </div>
      </aside>
      <div className="page" ref={pageRoot}>
        <header className="topbar">
          <button className="icon mobile" aria-label={t.nav.openMenu} onClick={() => toggleNav(true)}>
            <Menu />
          </button>
          <button
            className="icon desktop"
            aria-label={t.nav.toggleSidebar}
            onClick={() => collapse(!collapsed)}
          >
            <PanelLeft />
          </button>
          <span className="crumb">
            <span className="desktop">{selected ? t.nav.backlogs : 'Cavilia'}</span>
            <ChevronRight size={14} className="desktop" />
            <span className="clip">{title}</span>
          </span>
          {import.meta.env.MODE === 'demo' && <span className="demo-label">{t.nav.demo}</span>}
          <button className="icon mobile" aria-label={t.common.search} onClick={onSearch}>
            <Search />
          </button>
          <button className="primary small" onClick={onCapture}>
            <Plus />
            {t.capture.open}
          </button>
          <PullToRefresh page={pageRoot} />
        </header>
        <main className="content" ref={content}>
          <Alert error={loadError || (inbox && startGuide.error ? 'guide_unavailable' : null)} />
          <Routes>
            <Route path="/" element={<Library key="inbox" mode="inbox" />} />
            <Route path="/notes" element={<Library key="all" mode="all" />} />
            <Route path="/archive" element={<Library key="archive" mode="archive" />} />
            <Route path="/originals" element={<Originals />} />
            <Route
              path="/settings/:category?"
              element={<Settings onReplay={replayGuide} onNews={() => showHistory(true)} />}
            />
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
