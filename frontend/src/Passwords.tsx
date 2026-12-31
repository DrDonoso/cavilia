import { useEffect, useState, type FormEvent } from 'react'
import { Check, Copy, Eye, EyeOff, KeyRound, Mail } from 'lucide-react'
import { api, ApiError, type Account, type Models } from './api/client'
import { useLocale } from './locale'
import { Alert, Dialog, useAction } from './ui'
import { useWorkspace } from './workspace'

export function PasswordField({ mode }: { mode: 'new' | 'login' | 'confirm' | 'current' }) {
  const { t } = useLocale()
  const [visible, show] = useState(false)
  const current = mode === 'login' || mode === 'current'
  const fields = {
    current: { label: t.access.currentPassword, name: 'current_password' },
    login: { label: t.auth.password, name: 'password' },
    new: { label: t.access.newPassword, name: 'password' },
    confirm: { label: t.auth.confirmPassword, name: 'confirm' },
  }
  return (
    <label>
      {fields[mode].label}
      <span className="password">
        <input
          type={visible ? 'text' : 'password'}
          name={fields[mode].name}
          required
          minLength={current ? 1 : 10}
          maxLength={256}
          placeholder={mode === 'new' ? t.auth.passwordHint : '••••••••••'}
          autoComplete={current ? 'current-password' : 'new-password'}
        />
        <button
          type="button"
          className="icon"
          onClick={() => show(!visible)}
          aria-label={visible ? t.auth.hidePassword : t.auth.showPassword}
        >
          {visible ? <EyeOff /> : <Eye />}
        </button>
      </span>
    </label>
  )
}

export function usePasswordAction(username = '') {
  const action = useAction()
  const name = username.trim().toLowerCase()
  const [limit, setLimit] = useState<{ name: string; until: number; seconds: number }>()
  useEffect(() => {
    if (!limit) return
    const timer = window.setTimeout(() => {
      const seconds = Math.ceil((limit.until - Date.now()) / 1000)
      setLimit(seconds > 0 ? { ...limit, seconds } : undefined)
    }, 1000)
    return () => window.clearTimeout(timer)
  }, [limit])

  function run(submit: () => Promise<void>) {
    return action.run(async () => {
      try {
        await submit()
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== 'login_limited' || !error.retryAfter) throw error
        const seconds = error.retryAfter
        setLimit({ name, seconds, until: Date.now() + seconds * 1000 })
      }
    })
  }
  return { ...action, run, wait: limit?.name === name ? limit.seconds : 0 }
}

export function PasswordAlert({ wait, error }: { wait: number; error?: string | null }) {
  const { t } = useLocale()
  if (!wait) return <Alert error={error} />
  return (
    <p className="alert password-wait" role="alert">
      {t.access.wait}
      <strong role="timer" aria-live="off">
        {Math.floor(wait / 60)}:{String(wait % 60).padStart(2, '0')}
      </strong>
    </p>
  )
}

export function PasswordSettings() {
  const { user, status } = useWorkspace()
  const { t } = useLocale()
  const [dialog, setDialog] = useState<'password' | 'email'>()
  if (!user.has_password) return null
  return (
    <>
      <div className="setting">
        {t.auth.password}
        <button className="secondary small" onClick={() => setDialog('password')} aria-haspopup="dialog">
          <KeyRound /> {t.access.change}
        </button>
      </div>
      {!user.email && status.smtp === 'ready' && (
        <div className="setting">
          {t.access.recoveryEmail}
          <button className="secondary small" onClick={() => setDialog('email')} aria-haspopup="dialog">
            <Mail /> {t.access.addEmail}
          </button>
        </div>
      )}
      {dialog && <PasswordDialog target={dialog} close={() => setDialog(undefined)} />}
    </>
  )
}

export function PasswordDialog({
  target,
  close,
}: {
  target: 'email' | 'password' | Account
  close: () => void
}) {
  const { t } = useLocale()
  const { notify } = useWorkspace()
  const action = usePasswordAction()
  const [url, setUrl] = useState('')
  const email = target === 'email'
  const change = target === 'password'
  const title = email ? t.access.addEmail : change ? t.access.change : t.access.resetFor(`@${target.username}`)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const current_password = String(data.get('current_password'))
    const password = String(data.get('password') ?? '')
    if (change && password !== data.get('confirm')) return action.setError('mismatch')
    void action.run(async () => {
      if (email) {
        await api('/auth/email', 'POST', { current_password, email: data.get('email') })
        notify(t.access.verificationSent)
      } else if (change) {
        await api('/auth/password', 'PUT', { current_password, password })
        notify(t.access.changed)
      } else {
        const link = await api<Models['ResetLink']>(`/admin/users/${target.id}/password-reset`, 'POST', {
          current_password,
        })
        setUrl(link.url)
        return
      }
      close()
    })
  }

  return (
    <Dialog title={title} onClose={close}>
      {url ? (
        <ResetLink url={url} close={close} />
      ) : (
        <form className="stack" onSubmit={submit}>
          <p className="muted">{email ? t.access.emailHint : change ? t.access.changeHint : t.access.manualHint}</p>
          {email && (
            <label>
              {t.access.recoveryEmail}
              <input type="email" name="email" autoComplete="email" maxLength={254} autoFocus required />
            </label>
          )}
          <PasswordField mode="current" />
          {change && (
            <>
              <PasswordField mode="new" />
              <PasswordField mode="confirm" />
            </>
          )}
          <PasswordAlert wait={action.wait} error={action.error} />
          <div className="actions end wrap">
            <button type="button" className="secondary" onClick={close}>
              {t.common.cancel}
            </button>
            <button type="submit" className="primary" disabled={action.pending || action.wait > 0}>
              {email ? t.access.sendLink : change ? t.common.save : t.access.generate}
            </button>
          </div>
        </form>
      )}
    </Dialog>
  )
}

function ResetLink({ url, close }: { url: string; close: () => void }) {
  const { t } = useLocale()
  const [copied, setCopied] = useState(false)
  const action = useAction()
  async function copy() {
    if (!navigator.clipboard) return action.setError('copy_failed')
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
    } catch (error) {
      if (!(error instanceof DOMException)) throw error
      action.setError('copy_failed')
    }
  }
  return (
    <div className="stack">
      <p className="muted">{t.access.linkHint}</p>
      <label>
        {t.access.resetLink}
        <input readOnly value={url} onFocus={(event) => event.currentTarget.select()} autoFocus />
      </label>
      <Alert error={action.error} />
      <div className="actions end wrap">
        <button className="secondary" onClick={close}>
          {t.common.close}
        </button>
        <button className="primary" onClick={() => action.run(copy)} disabled={action.pending}>
          {copied ? <Check /> : <Copy />} {copied ? t.access.copied : t.access.copy}
        </button>
      </div>
    </div>
  )
}
