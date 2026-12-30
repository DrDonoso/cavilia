import { useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Eye, EyeOff, KeyRound, LockKeyhole } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { api, startGoogle, type Locale, type Status } from './api/client'
import { useLocale } from './locale'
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

export function PasswordField({ mode }: { mode: 'new' | 'login' | 'confirm' }) {
  const { t } = useLocale()
  const [visible, show] = useState(false)
  return (
    <label>
      {mode === 'confirm' ? t.auth.confirmPassword : t.auth.password}
      <span className="password">
        <input
          type={visible ? 'text' : 'password'}
          name={mode === 'confirm' ? 'confirm' : 'password'}
          required
          minLength={mode === 'login' ? 1 : 10}
          maxLength={256}
          placeholder={mode === 'new' ? t.auth.passwordHint : '••••••••••'}
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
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

export function Auth({
  status,
  onLocale,
  onSuccess,
}: {
  status: Status
  onLocale: (locale: Locale) => void
  onSuccess: () => Promise<void>
}) {
  const { locale, t } = useLocale()
  const navigate = useNavigate()
  const location = useLocation()
  const action = useAction()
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
      navigate('/', { replace: true })
      await onSuccess()
    })
  }

  return (
    <main className="auth">
      <header>
        <Brand />
        <Language onChange={onLocale} />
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
                />
              </label>
            )}
            {(!setup || step === 2) && <PasswordField mode={create ? 'new' : 'login'} />}
            {setup && step === 2 && <PasswordField mode="confirm" />}
            <Alert error={action.error || authError || (invite && !token ? 'invalid_invitation' : null)} />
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
              <button className="primary grow" type="submit" disabled={action.pending || (invite && !token)}>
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
        </div>
      </section>
    </main>
  )
}
