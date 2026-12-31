import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  AudioLines,
  BookOpen,
  Check,
  ChevronRight,
  CirclePlay,
  FolderLock,
  Inbox,
  KeyRound,
  Mail,
  Mic,
  Newspaper,
  PenLine,
  RotateCw,
  UserPlus,
  UserRound,
  X,
} from 'lucide-react'
import { api, sessionQuery, startGoogle, type Account, type Models, type Status } from './api/client'
import { IdentityFields } from './Auth'
import { RoleOptions, ShareWarning } from './Backlogs'
import { useMobileLayout } from './ContextMenu'
import { DataTransfer } from './DataTransfer'
import { saveStartScreen, startScreen } from './launch'
import { audioSize, messages, useLocale } from './locale'
import { PasswordDialog, PasswordField, PasswordSettings } from './Passwords'
import { AccountRow, QuotaSummary } from './Quotas'
import { Alert, Dialog, Language, LanguageOptions, Loading, useAction } from './ui'
import { useWorkspace } from './workspace'

type HelpActions = { onReplay: () => void; onNews: () => void }

export function Settings(actions: HelpActions) {
  const { t } = useLocale()
  const mobile = useMobileLayout()
  const navigate = useNavigate()
  const { category } = useParams()
  const { search, state } = useLocation()
  const heading = useRef<HTMLHeadingElement>(null)
  const previous = useRef(category)
  useQuery({ ...sessionQuery, refetchOnMount: 'always', refetchInterval: 30_000 })
  const categories = [
    {
      id: 'account',
      label: t.settings.account,
      hint: t.settings.accountHint,
      icon: UserRound,
      content: <AccountSettings />,
    },
    {
      id: 'capture',
      label: t.settings.captureAI,
      hint: t.settings.captureHint,
      icon: AudioLines,
      content: <CaptureSettings />,
    },
    {
      id: 'data',
      label: t.transfer.title,
      hint: t.settings.dataHint,
      icon: FolderLock,
      content: (
        <>
          <h2>{t.settings.privacy}</h2>
          <p>{t.settings.privateOriginals}</p>
          <DataTransfer />
        </>
      ),
    },
    {
      id: 'help',
      label: t.settings.help,
      hint: t.settings.helpHint,
      icon: BookOpen,
      content: <HelpSettings {...actions} />,
    },
  ]
  const selected = categories.find((item) => item.id === category)
  const active = selected ?? categories[0]

  useLayoutEffect(() => {
    const last = previous.current
    previous.current = category
    if (!mobile || last === category) return
    window.scrollTo(0, 0)
    const focus = category ? heading.current : document.getElementById(`settings-link-${last}`)
    focus?.focus({ preventScroll: true })
  }, [category, mobile])

  if (category && !selected) return <Navigate to="/settings" replace />
  if (!category && new URLSearchParams(search).get('linked') === '1')
    return <Navigate to="/settings/account" replace />

  function moveTab(event: KeyboardEvent<HTMLDivElement>) {
    const tabs = Array.from(event.currentTarget.querySelectorAll('button'))
    // Focus moves immediately, but the route can still reflect the previous keypress.
    const index = tabs.findIndex((tab) => tab === event.target)
    if (index < 0) return
    let next: number
    switch (event.key) {
      case 'ArrowRight':
        next = (index + 1) % tabs.length
        break
      case 'ArrowLeft':
        next = (index + tabs.length - 1) % tabs.length
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = tabs.length - 1
        break
      default:
        return
    }
    event.preventDefault()
    tabs[next].focus()
    tabs[next].click()
  }

  return (
    <section className="settings">
      {mobile && selected && (
        <button
          className="settings-back"
          onClick={() => state === 'settings-index' ? navigate(-1) : navigate('/settings', { replace: true })}
        >
          <ArrowLeft /> {t.settings.back}
        </button>
      )}
      <h1 ref={heading} tabIndex={-1}>{mobile && selected ? selected.label : t.nav.settings}</h1>
      {mobile && !selected && (
        <ul className="settings-index">
          {categories.map(({ id, label, hint, icon: Icon }) => (
            <li key={id}>
              <Link
                id={`settings-link-${id}`}
                to={`/settings/${id}`}
                state="settings-index"
                aria-label={label}
                aria-describedby={`settings-hint-${id}`}
              >
                <Icon aria-hidden="true" />
                <span className="grow">
                  <strong>{label}</strong>
                  <small id={`settings-hint-${id}`}>{hint}</small>
                </span>
                <ChevronRight size={17} aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {!mobile && (
        <div className="tabs form-tabs settings-tabs" role="tablist" aria-label={t.nav.settings} onKeyDown={moveTab}>
          {categories.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              id={`settings-tab-${id}`}
              role="tab"
              aria-selected={active.id === id}
              aria-controls="settings-panel"
              tabIndex={active.id === id ? 0 : -1}
              onClick={() => navigate(`/settings/${id}`, { replace: true })}
            >
              <Icon aria-hidden="true" /> {label}
            </button>
          ))}
        </div>
      )}
      {(!mobile || selected) && (
        <div
          id="settings-panel"
          className="settings-panel"
          role={mobile ? undefined : 'tabpanel'}
          aria-labelledby={mobile ? undefined : `settings-tab-${active.id}`}
          tabIndex={mobile ? undefined : 0}
        >
          {active.content}
        </div>
      )}
    </section>
  )
}

function AccountSettings() {
  const { locale, t } = useLocale()
  const { user, status, notify } = useWorkspace()
  const client = useQueryClient()
  const action = useAction()
  return (
    <>
      <div className="setting settings-profile">
        <span className="avatar" aria-hidden="true">{user.name.slice(0, 1).toUpperCase()}</span>
        <span className="grow">
          <strong>{user.name}</strong>
          <small>
            @{user.username} {user.email && ` · ${user.email}`}
          </small>
        </span>
        {user.is_admin && <span className="tag">{t.settings.administrator}</span>}
      </div>
      <PasswordSettings />
      <div className="setting">
        {t.common.language}
        <Language
          onChange={(lang) =>
            action.run(async () => {
              const updated = await api<Account>('/auth/profile', 'PUT', { locale: lang })
              client.setQueryData<Status>(sessionQuery.queryKey, { ...status, user: updated })
              notify(messages[updated.locale].common.languageUpdated)
            })
          }
        />
      </div>
      {status.google === 'ready' && (
        <div className="setting">
          Google
          {user.google_linked ? (
            <span className="tag">
              <Check size={14} />
              {t.settings.linked}
            </span>
          ) : (
            <button
              disabled={action.pending}
              className="secondary small"
              onClick={() => action.run(() => startGoogle({ intent: 'link', locale, name: '' }))}
            >
              <KeyRound />
              {t.settings.linkGoogle}
            </button>
          )}
        </div>
      )}
      <Alert error={action.error} />
    </>
  )
}

function QuickCaptureSettings() {
  const { t } = useLocale()
  const { user } = useWorkspace()
  const [start, setStart] = useState(() => startScreen(user.id))
  const [error, setError] = useState(false)
  const options = [
    ['/', t.nav.inbox],
    ['/capture', t.quick.title],
    ['/capture/record', t.quick.recorder],
    ['last', t.quick.last],
  ] as const
  return (
    <>
      <h2>{t.quick.title}</h2>
      <div className="setting quick-start">
        <label htmlFor="start-screen">{t.quick.start}</label>
        <select
          id="start-screen"
          value={start}
          aria-describedby="start-hint"
          onChange={(event) => {
            const [screen] = options[event.currentTarget.selectedIndex]
            if (!saveStartScreen(user.id, screen)) return setError(true)
            setError(false)
            setStart(screen)
          }}
        >
          {options.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <small id="start-hint">{t.quick.startHint}</small>
        <Alert error={error ? 'start_unavailable' : null} />
      </div>
      <details className="quick-shortcuts">
        <summary>{t.quick.shortcuts}</summary>
        <p>{t.quick.shortcutsHint}</p>
        <div className="actions wrap">
          <Link to="/capture/record">
            <Mic /> {t.quick.record}
          </Link>
          <Link to="/capture/write">
            <PenLine /> {t.capture.write}
          </Link>
          <Link to="/">
            <Inbox /> {t.quick.inbox}
          </Link>
        </div>
      </details>
    </>
  )
}

function CaptureSettings() {
  const { locale, t } = useLocale()
  const { user, status } = useWorkspace()
  const reset = new Date(user.ai_quota.resets_on).toLocaleDateString(locale, {
    dateStyle: 'long',
    timeZone: 'UTC',
  })
  return (
    <>
      <QuickCaptureSettings />
      <h2>{t.settings.aiUsage}</h2>
      <p>{t.settings.reset(reset)}</p>
      <QuotaSummary quota={user.ai_quota} />
      <h2>{t.settings.processing}</h2>
      <p>
        {status.transcription === 'ready'
          ? t.settings.transcriptionEnabled
          : t.settings.transcriptionDisabled}
      </p>
      <p>
        {status.classification === 'ready'
          ? t.settings.classificationEnabled
          : t.settings.classificationDisabled}
      </p>
      <div className="setting">
        {t.settings.audioLimit}
        <span>{audioSize(status.max_audio_bytes, locale)}</span>
      </div>
    </>
  )
}

function HelpSettings({ onReplay, onNews }: HelpActions) {
  const { t } = useLocale()
  const { status } = useWorkspace()
  return (
    <>
      <div className="setting">
        {t.settings.gettingStarted}
        <button className="secondary small" onClick={onReplay} aria-haspopup="dialog">
          <CirclePlay />
          {t.settings.replay}
        </button>
      </div>
      <div className="setting">
        <span>
          {t.settings.about}
          <small>{t.news.version} {status.version}</small>
        </span>
        <button className="secondary small" onClick={onNews} aria-haspopup="dialog">
          <Newspaper />
          {t.news.title}
        </button>
      </div>
    </>
  )
}

export function Administration() {
  const { user, status } = useWorkspace()
  const { locale, t } = useLocale()
  const [dialog, setDialog] = useState<'user' | 'invite' | null>(null)
  const [reset, setReset] = useState<Account>()
  const action = useAction()
  const accounts = useQuery({
    queryKey: ['accounts', user.id],
    queryFn: () => api<Account[]>('/admin/users'),
    refetchOnMount: 'always',
    refetchInterval: 30_000,
  })
  const path = '/admin/invitations'
  const invitations = useQuery({
    queryKey: ['invitations'],
    queryFn: () => api<Models['InviteView'][]>(path),
  })
  const services = {
    smtp: 'SMTP',
    google: 'Google',
    transcription: t.quotas.transcription,
    classification: t.quotas.classification,
  } as const
  const reload = async () => {
    await Promise.all([accounts.refetch(), invitations.refetch()])
  }
  return (
    <section className="settings">
      <h1>{t.nav.admin}</h1>
      {import.meta.env.MODE === 'demo' && <p>{t.admin.demoHint}</p>}
      <div className="list-bar">
        <h2>{t.admin.accounts}</h2>
        <div className="actions">
          <button
            className="secondary small"
            disabled={status.smtp !== 'ready'}
            onClick={() => setDialog('invite')}
          >
            <Mail />
            {t.admin.invite}
          </button>
          <button className="primary small" onClick={() => setDialog('user')}>
            <UserPlus />
            {t.admin.addUser}
          </button>
        </div>
      </div>
      {status.smtp !== 'ready' && <p className="muted">{t.admin.smtpHint}</p>}
      <p>{t.admin.quotaHint}</p>
      <Alert error={accounts.isError || invitations.isError ? 'offline' : action.error} />
      {accounts.isPending && <Loading />}
      {accounts.data?.map((u) => (
        <AccountRow
          account={u}
          key={u.id}
          onReset={u.has_password && (status.smtp !== 'ready' || !u.email) ? () => setReset(u) : undefined}
        />
      ))}
      {Boolean(invitations.data?.length) && <h2>{t.admin.invitations}</h2>}
      {invitations.data?.map((i) => (
        <div key={i.id} className="person">
          <span className="clip">
            {i.email}
            <small>
              {!i.sent
                ? t.admin.deliveryFailed
                : new Date(i.expires_at) < new Date()
                  ? t.admin.expired
                  : t.admin.expires(new Date(i.expires_at).toLocaleDateString(locale))}
            </small>
          </span>
          <button
            className="quiet small right"
            disabled={status.smtp !== 'ready' || action.pending}
            onClick={() =>
              action.run(async () => {
                try {
                  await api(`${path}/${i.id}/resend`, 'POST')
                } finally {
                  await reload()
                }
              })
            }
          >
            <RotateCw />
            {t.admin.resend}
          </button>
          <button
            className="icon"
            disabled={action.pending}
            aria-label={t.admin.revoke}
            onClick={() =>
              action.run(async () => {
                await api(`${path}/${i.id}`, 'DELETE')
                await reload()
              })
            }
          >
            <X />
          </button>
        </div>
      ))}
      <h2>{t.admin.services}</h2>
      <p>{t.admin.serviceHint}</p>
      {(Object.keys(services) as Array<keyof typeof services>).map((key) => (
        <div key={key} className="setting">
          {services[key]}
          <span className={`tag ${status[key]}`}>{t.admin[status[key]]}</span>
        </div>
      ))}
      {dialog && <AccountDialog invite={dialog === 'invite'} close={() => setDialog(null)} reload={reload} />}
      {reset && <PasswordDialog target={reset} close={() => setReset(undefined)} />}
    </section>
  )
}

function AccountDialog({
  invite,
  close,
  reload,
}: {
  invite: boolean
  close: () => void
  reload: () => Promise<void>
}) {
  const { t, locale } = useLocale()
  const { notify, backlogs, refresh } = useWorkspace()
  const [grants, setGrants] = useState<Models['Grant'][]>([])
  const [confirmed, confirm] = useState(false)
  const needsShare = grants.some((g) => backlogs.some((b) => b.id === g.backlog_id && !b.shared))
  const action = useAction()
  return (
    <Dialog title={invite ? t.admin.inviteByEmail : t.admin.addUser} onClose={close}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault()
          const data = new FormData(event.currentTarget)
          void action.run(async () => {
            try {
              if (invite)
                await api('/admin/invitations', 'POST', {
                  locale: data.get('locale'),
                  email: data.get('email'),
                  grants,
                  confirm_share: confirmed,
                })
              else
                await api('/admin/users', 'POST', {
                  locale: data.get('locale'),
                  name: data.get('name'),
                  username: data.get('username'),
                  password: data.get('password'),
                })
            } finally {
              await Promise.all([reload(), refresh()])
            }
            notify(invite ? t.admin.invitationSent : t.admin.accountCreated)
            close()
          })
        }}
      >
        {invite ? (
          <label>
            {t.admin.email}
            <input type="email" name="email" autoFocus required />
          </label>
        ) : (
          <>
            <IdentityFields />
            <PasswordField mode="new" />
          </>
        )}
        <label>
          {t.common.language}
          <select name="locale" defaultValue={locale}>
            <LanguageOptions />
          </select>
        </label>
        {invite &&
          backlogs
            .filter((b) => b.role === 'owner')
            .map((b) => (
              <div className="setting" key={b.id}>
                {b.title}
                <select
                  aria-label={b.title}
                  defaultValue=""
                  onChange={(e) => {
                    const role = e.target.value
                    const next = grants.filter((g) => g.backlog_id !== b.id)
                    if (role === 'reader' || role === 'editor') next.push({ backlog_id: b.id, role })
                    setGrants(next)
                    confirm(false)
                  }}
                >
                  <option value="">{t.admin.noAccess}</option>
                  <RoleOptions />
                </select>
              </div>
            ))}
        {needsShare && <ShareWarning checked={confirmed} onChange={confirm} />}
        <Alert error={action.error} />
        <div className="actions end">
          <button type="button" className="secondary" onClick={close}>
            {t.common.cancel}
          </button>
          <button className="primary" type="submit" disabled={action.pending || (needsShare && !confirmed)}>
            {invite ? t.admin.sendInvite : t.auth.createAccount}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
