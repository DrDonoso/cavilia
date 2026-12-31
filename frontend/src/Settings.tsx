import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, CirclePlay, KeyRound, Mail, RotateCw, UserPlus, X } from 'lucide-react'
import { api, sessionQuery, startGoogle, type Account, type Models, type Status } from './api/client'
import { IdentityFields, PasswordField } from './Auth'
import { RoleOptions, ShareWarning } from './Backlogs'
import { DataTransfer } from './DataTransfer'
import { audioSize, messages, useLocale } from './locale'
import { AccountRow, QuotaSummary } from './Quotas'
import { Alert, Dialog, Language, LanguageOptions, Loading, useAction } from './ui'
import { useWorkspace } from './workspace'

export function Settings({ onReplay }: { onReplay: () => void }) {
  const { locale, t } = useLocale()
  const { user, status, notify } = useWorkspace()
  const client = useQueryClient()
  useQuery({ ...sessionQuery, refetchOnMount: 'always', refetchInterval: 30_000 })
  const action = useAction()
  const reset = new Date(user.ai_quota.resets_on).toLocaleDateString(locale, {
    dateStyle: 'long',
    timeZone: 'UTC',
  })
  return (
    <section className="settings">
      <h1>{t.nav.settings}</h1>
      <h2>{t.settings.account}</h2>
      <div className="setting">
        <span>
          {user.name}
          <small>
            @{user.username} {user.email && ` · ${user.email}`}
          </small>
        </span>
        {user.is_admin && <span className="tag">{t.settings.administrator}</span>}
      </div>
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
      <div className="setting">
        {t.settings.gettingStarted}
        <button className="secondary small" onClick={onReplay} aria-haspopup="dialog">
          <CirclePlay />
          {t.settings.replay}
        </button>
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
      <DataTransfer />
      <h2>{t.settings.aiUsage}</h2>
      <p>{t.settings.reset(reset)}</p>
      <QuotaSummary quota={user.ai_quota} />
      <h2>{t.settings.privacy}</h2>
      <p>{t.settings.privateOriginals}</p>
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
      <h2>{t.settings.about}</h2>
      <div className="setting">
        Cavilia<code>{status.version}</code>
      </div>
    </section>
  )
}

export function Administration() {
  const { user, status } = useWorkspace()
  const { locale, t } = useLocale()
  const [dialog, setDialog] = useState<'user' | 'invite' | null>(null)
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
        <AccountRow account={u} key={u.id} />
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
