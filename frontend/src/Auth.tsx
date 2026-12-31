import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Check, KeyRound, Link2Off, LockKeyhole, MailCheck } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { api, startGoogle, type Locale, type Status } from './api/client'
import { loginDestination } from './launch'
import { useLocale } from './locale'
import { PasswordAlert, PasswordField, usePasswordAction } from './Passwords'
import { Alert, Brand, Language, useAction } from './ui'

export function IdentityFields({ name = '', username = '' }: { name?: string; username?: string }) {
  const { t } = useLocale()
  return (
    <>
      <label>
        {t.auth.displayName}
        <input
          name="name"
          autoComplete="name"
          defaultValue={name}
          placeholder={t.auth.nameHint}
          maxLength={80}
        />
      </label>
      <label>
        {t.auth.username}
        <input
          name="username"
          autoComplete="username"
          defaultValue={username}
          placeholder={t.auth.usernameHint}
          autoCapitalize="none"
          spellCheck={false}
          required
          minLength={3}
          maxLength={48}
          pattern="[a-zA-Z0-9][a-zA-Z0-9_.\-]{2,47}"
        />
        <small>{t.auth.usernameRules}</small>
      </label>
    </>
  )
}

export function Auth({
  status,
  link,
  onLocale,
  onSuccess,
}: {
  status: Status
  link: 'reset' | 'verify' | null
  onLocale: (locale: Locale) => void
  onSuccess: () => Promise<void>
}) {
  const { t } = useLocale()
  const { pathname } = useLocation()
  const forgot = status.smtp === 'ready' && pathname === '/forgot-password'
  const mode = status.initialized && (link ?? (forgot ? 'request' : null))
  return (
    <main className="auth">
      <header>
        <Brand />
        {!status.user && <Language onChange={onLocale} />}
      </header>
      <section className="auth-art">
        <div>
          <img src="/thread.svg" alt="" width="520" height="310" />
          <p>
            {t.auth.catchIdea}
            <br />
            <em>{t.auth.pickUpThread}</em>
          </p>
        </div>
      </section>
      <section className="auth-main">
        <div className="auth-form">
          {mode ? (
            <RecoveryForm key={mode} mode={mode} />
          ) : (
            <SignIn status={status} onSuccess={onSuccess} />
          )}
        </div>
      </section>
    </main>
  )
}

function SignIn({ status, onSuccess }: { status: Status; onSuccess: () => Promise<void> }) {
  const { locale, t } = useLocale()
  const navigate = useNavigate()
  const location = useLocation()
  const [username, setUsername] = useState('')
  const action = usePasswordAction(username)
  const setup = !status.initialized
  const invite = !setup && location.pathname === '/invite'
  const create = setup || invite
  const [step, setStep] = useState(1)
  const [identity, setIdentity] = useState({ name: '', username: '' })
  const token = location.hash.slice(1)
  const authError = new URLSearchParams(location.search).get('auth_error')
  const heading = setup
    ? step === 1
      ? t.auth.createProfile
      : t.auth.secureAccount
    : invite
      ? t.auth.acceptInvite
      : t.auth.signInTitle

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const profile = { name: String(data.get('name') ?? ''), username: String(data.get('username') ?? '') }
    if (setup && step === 1) {
      setIdentity(profile)
      action.setError(null)
      setStep(2)
      return
    }
    const password = String(data.get('password'))
    if (setup && password !== data.get('confirm')) return action.setError('mismatch')
    void action.run(async () => {
      if (setup) await api('/auth/setup', 'POST', { ...identity, password, locale })
      else if (invite) await api('/auth/accept', 'POST', { ...profile, password, locale, token })
      else await api('/auth/login', 'POST', { username: profile.username, password })
      navigate(create ? '/' : loginDestination(location), { replace: true })
      await onSuccess()
    })
  }

  return (
    <>
      {setup && (
        <div className="steps">
          <span className="active" />
          <span className={step === 2 ? 'active' : ''} />
          {t.auth.step(step)}
        </div>
      )}
      <h1>{heading}</h1>
      <p className="muted">
        {setup
          ? step === 1
            ? t.auth.firstAccount
            : t.auth.choosePassword(identity.username)
          : invite
            ? t.auth.inviteHint
            : t.auth.welcomeBack}
      </p>
      <form key={step} onSubmit={submit} className="stack">
        {create && step === 1 && <IdentityFields {...identity} />}
        {!create && (
          <label>
            {t.auth.username}
            <input
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
              maxLength={48}
              onChange={(event) => setUsername(event.currentTarget.value)}
            />
          </label>
        )}
        {(!setup || step === 2) && <PasswordField mode={create ? 'new' : 'login'} />}
        {setup && step === 2 && <PasswordField mode="confirm" />}
        {!create && status.smtp === 'ready' && (
          <button type="button" className="forgot" onClick={() => navigate('/forgot-password')}>
            {t.access.forgot}
          </button>
        )}
        <PasswordAlert
          wait={action.wait}
          error={action.error || authError || (invite && !token ? 'invalid_invitation' : null)}
        />
        <div className="actions">
          {setup && step === 2 && (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                action.setError(null)
                setStep(1)
              }}
            >
              <ArrowLeft />
              {t.auth.back}
            </button>
          )}
          <button
            className="primary grow"
            type="submit"
            disabled={action.pending || action.wait > 0 || (invite && !token)}
          >
            {setup && step === 1 ? t.auth.continue : create ? t.auth.createAccount : t.auth.signIn}
            <ArrowRight />
          </button>
        </div>
        {!setup && status.google === 'ready' && (
          <>
            <div className="divider">{t.auth.or}</div>
            <button
              type="button"
              className="secondary"
              disabled={action.pending}
              onClick={(e) => {
                const form = e.currentTarget.form!
                const username = form.querySelector<HTMLInputElement>('[name=username]')!
                if (invite && !username.reportValidity()) return
                void action.run(() =>
                  startGoogle({
                    intent: invite ? 'invite' : 'login',
                    locale,
                    name: String(new FormData(form).get('name') || ''),
                    username: invite ? username.value : null,
                    token: invite ? token : null,
                  }),
                )
              }}
            >
              <KeyRound />
              {t.auth.google}
            </button>
          </>
        )}
      </form>
      <div className="auth-foot">
        <LockKeyhole size={14} />
        {setup ? t.auth.noPublicSignup : t.auth.byInvitation}
      </div>
    </>
  )
}

function RecoveryForm({ mode }: { mode: 'request' | 'reset' | 'verify' }) {
  const { t } = useLocale()
  const { error, setError, pending, run } = useAction()
  const { hash, pathname } = useLocation()
  const navigate = useNavigate()
  const [token, setToken] = useState(hash.slice(1))
  const [done, setDone] = useState(false)
  useEffect(() => {
    if (!hash) return
    setToken(hash.slice(1))
    setDone(false)
    setError(null)
    navigate(pathname, { replace: true })
  }, [hash, pathname, navigate, setError])

  const request = mode === 'request'
  const reset = mode === 'reset'
  const invalid = !request && (!token || error === 'invalid_account_link')
  const destination = done && mode === 'verify' ? '/settings/account' : '/'
  const back = (
    <button type="button" className="quiet" onClick={() => window.location.replace(destination)}>
      <ArrowLeft /> {t.access.back}
    </button>
  )

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const password = data.get('password')
    if (reset && password !== data.get('confirm')) return setError('mismatch')
    void run(async () => {
      if (request) await api('/auth/password/forgot', 'POST', { identifier: data.get('identifier') })
      else if (reset) await api('/auth/password/reset', 'POST', { token, password })
      else await api('/auth/email/verify', 'POST', { token })
      setToken('')
      setDone(true)
    })
  }

  if (done || invalid) {
    const result = done ? mode : 'invalid'
    const [title, detail] = {
      invalid: [t.access.invalid, t.errors.invalid_account_link],
      request: [t.access.checkEmail, t.access.requestSent],
      reset: [t.access.resetDone, t.access.signInAgain],
      verify: [t.access.verified, t.access.verifiedHint],
    }[result]
    return (
      <>
        <span className="auth-result">{!done ? <Link2Off /> : request ? <MailCheck /> : <Check />}</span>
        <h1>{title}</h1>
        <p className="muted" role="status">
          {detail}
        </p>
        {back}
      </>
    )
  }
  return (
    <>
      <h1>{request ? t.access.requestTitle : reset ? t.access.resetTitle : t.access.verifyTitle}</h1>
      <p className="muted">
        {request ? t.access.requestHint : reset ? t.access.resetHint : t.access.verifyHint}
      </p>
      <form className="stack" onSubmit={submit}>
        {request && (
          <label>
            {t.access.identifier}
            <input
              name="identifier"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={254}
              required
            />
          </label>
        )}
        {reset && (
          <>
            <PasswordField mode="new" />
            <PasswordField mode="confirm" />
          </>
        )}
        <Alert error={error} />
        <button type="submit" className="primary" disabled={pending}>
          {request ? t.access.sendLink : reset ? t.access.reset : t.access.verify}
          <ArrowRight />
        </button>
        {back}
      </form>
    </>
  )
}
