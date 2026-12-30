import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, CirclePlay, KeyRound, Mail, RotateCw, UserPlus, X } from 'lucide-react'
import { api, sessionQuery, startGoogle, type Account, type Models, type Status } from './api/client'
import { IdentityFields, PasswordField } from './Auth'
import { RoleOptions, ShareWarning } from './Backlogs'
import { useLocale } from './locale'
import { AccountRow, QuotaSummary } from './Quotas'
import { Alert, Dialog, Language, Loading, useAction } from './ui'
import { useWorkspace } from './workspace'

export function Settings({ onReplay }: { onReplay: () => void }) {
  const { locale, t } = useLocale()
  const { user, status, notify } = useWorkspace()
  const client = useQueryClient()
  const session = useQuery({ ...sessionQuery, refetchOnMount: 'always', refetchInterval: 30_000 })
  const action = useAction()
  const reset = new Date(user.ai_quota.resets_on).toLocaleDateString(locale, {
    dateStyle: 'long',
    timeZone: 'UTC',
  })
  return (
    <section className="settings">
      <h1>{t('Ajustes', 'Settings')}</h1>
      <h2>{t('Cuenta', 'Account')}</h2>
      <div className="setting">
        <span>
          {user.name}
          <small>
            @{user.username} {user.email && ` · ${user.email}`}
          </small>
        </span>
        {user.is_admin && <span className="tag">{t('Administrador', 'Administrator')}</span>}
      </div>
      <div className="setting">
        {t('Idioma', 'Language')}
        <Language
          onChange={(lang) =>
            action.run(async () => {
              const updated = await api<Account>('/auth/profile', 'PUT', { locale: lang })
              client.setQueryData<Status>(['session'], { ...status, user: updated })
              notify(lang === 'es' ? 'Idioma actualizado' : 'Language updated')
            })
          }
        />
      </div>
      <div className="setting">
        {t('Primeros pasos', 'Getting started')}
        <button className="secondary small" onClick={onReplay} aria-haspopup="dialog">
          <CirclePlay />
          {t('Repetir guía', 'Replay guide')}
        </button>
      </div>
      {status.google === 'ready' && (
        <div className="setting">
          Google
          {user.google_linked ? (
            <span className="tag">
              <Check size={14} />
              {t('Vinculado', 'Linked')}
            </span>
          ) : (
            <button
              disabled={action.pending}
              className="secondary small"
              onClick={() => action.run(() => startGoogle({ intent: 'link', locale, name: '' }))}
            >
              <KeyRound />
              {t('Vincular Google', 'Link Google')}
            </button>
          )}
        </div>
      )}
      <Alert error={session.isError ? 'offline' : action.error} />
      <h2>{t('Consumo de IA', 'AI usage')}</h2>
      <p>{t(`Próxima renovación: ${reset} (UTC).`, `Resets on ${reset} (UTC).`)}</p>
      <QuotaSummary quota={user.ai_quota} />
      <h2>{t('Captura y privacidad', 'Capture and privacy')}</h2>
      <p>
        {t(
          'Solo tú puedes acceder al original. Confirma cada nota antes de publicarla en un backlog compartido.',
          'Only you can access the original capture. Confirm individual notes before sharing them with a backlog.',
        )}
      </p>
      <p>
        {status.transcription === 'ready'
          ? t(
              'Las grabaciones se envían al servicio de transcripción configurado por el administrador.',
              'Recordings are sent to the transcription service configured by your administrator.',
            )
          : t(
              'La transcripción está desactivada. Puedes escuchar y organizar los audios manualmente.',
              'Transcription is off. You can listen to recordings and organize them manually.',
            )}
      </p>
      <p>
        {status.classification === 'ready'
          ? t(
              'El clasificador recibe el texto o la transcripción, los nombres, descripciones y etiquetas de los backlogs en los que puedes escribir.',
              'The classifier receives your text or transcript plus names, descriptions and tags of writable backlogs.',
            )
          : t('La clasificación automática está desactivada.', 'Automatic filing is off.')}
      </p>
      <div className="setting">
        {t('Límite por audio', 'Audio size limit')}
        <span>{status.max_audio_bytes / 1_000_000} MB</span>
      </div>
      <h2>{t('Acerca de', 'About')}</h2>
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
    transcription: t('Transcripción', 'Transcription'),
    classification: t('Clasificación', 'Classification'),
  } as const
  const labels = {
    ready: t('Configurado', 'Configured'),
    incomplete: t('Configuración incompleta', 'Incomplete configuration'),
    disabled: t('Desactivado', 'Off'),
  }
  const reload = async () => {
    await Promise.all([accounts.refetch(), invitations.refetch()])
  }
  return (
    <section className="settings">
      <h1>{t('Administración', 'Administration')}</h1>
      {import.meta.env.MODE === 'demo' && (
        <p>
          {t(
            'Demo: consumo de IA simulado y sin envío de correos. Utiliza solo datos ficticios.',
            'Demo: AI usage is simulated and no mail is sent. Use fictional details only.',
          )}
        </p>
      )}
      <div className="list-bar">
        <h2>{t('Cuentas', 'Accounts')}</h2>
        <div className="actions">
          <button
            className="secondary small"
            disabled={status.smtp !== 'ready'}
            onClick={() => setDialog('invite')}
          >
            <Mail />
            {t('Invitar', 'Invite')}
          </button>
          <button className="primary small" onClick={() => setDialog('user')}>
            <UserPlus />
            {t('Crear usuario', 'Add user')}
          </button>
        </div>
      </div>
      {status.smtp !== 'ready' && (
        <p className="muted">
          {t(
            'Configura SMTP para invitar por correo. El alta con usuario y contraseña no lo necesita.',
            'Set up SMTP to send invitations. You can create local accounts without email.',
          )}
        </p>
      )}
      <p>
        {t(
          'Las cuotas de IA se renuevan el primer día de cada mes (UTC). Los importes los comunica el proveedor.',
          'AI quotas reset on the first day of each month (UTC). Costs are reported by the provider.',
        )}
      </p>
      <Alert error={accounts.isError || invitations.isError ? 'offline' : action.error} />
      {accounts.isPending && <Loading />}
      {accounts.data?.map((u) => (
        <AccountRow account={u} key={u.id} />
      ))}
      {Boolean(invitations.data?.length) && <h2>{t('Invitaciones', 'Invitations')}</h2>}
      {invitations.data?.map((i) => (
        <div key={i.id} className="person">
          <span className="clip">
            {i.email}
            <small>
              {!i.sent
                ? t('Envío fallido', 'Delivery failed')
                : new Date(i.expires_at) < new Date()
                  ? t('Caducada', 'Expired')
                  : `${t('Caduca', 'Expires')} ${new Date(i.expires_at).toLocaleDateString(locale)}`}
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
            {t('Reenviar', 'Resend')}
          </button>
          <button
            className="icon"
            disabled={action.pending}
            aria-label={t('Revocar invitación', 'Revoke invitation')}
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
      <h2>{t('Servicios opcionales', 'Optional services')}</h2>
      <p>
        {t(
          'Se configuran desde las variables de entorno del servidor.',
          'Configure these with server environment variables.',
        )}
      </p>
      {(Object.keys(services) as Array<keyof typeof services>).map((key) => (
        <div key={key} className="setting">
          {services[key]}
          <span className={`tag ${status[key]}`}>{labels[status[key]]}</span>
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
    <Dialog
      title={invite ? t('Invitar por correo', 'Invite by email') : t('Crear usuario', 'Add user')}
      onClose={close}
    >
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
            notify(
              invite ? t('Invitación enviada', 'Invitation sent') : t('Cuenta creada', 'Account created'),
            )
            close()
          })
        }}
      >
        {invite ? (
          <label>
            {t('Correo', 'Email')}
            <input type="email" name="email" autoFocus required />
          </label>
        ) : (
          <>
            <IdentityFields />
            <PasswordField mode="new" />
          </>
        )}
        <label>
          {t('Idioma', 'Language')}
          <select name="locale" defaultValue={locale}>
            <option value="en">English</option>
            <option value="es">Español</option>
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
                  <option value="">{t('Sin acceso', 'No access')}</option>
                  <RoleOptions />
                </select>
              </div>
            ))}
        {needsShare && <ShareWarning checked={confirmed} onChange={confirm} />}
        <Alert error={action.error} />
        <div className="actions end">
          <button type="button" className="secondary" onClick={close}>
            {t('Cancelar', 'Cancel')}
          </button>
          <button className="primary" type="submit" disabled={action.pending || (needsShare && !confirmed)}>
            {invite ? t('Enviar invitación', 'Send invitation') : t('Crear cuenta', 'Create account')}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
