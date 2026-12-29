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
        {t('Nombre', 'Display name')}
        <input
          name="name"
          autoComplete="name"
          defaultValue={name}
          placeholder={t('Tu nombre', 'Your name')}
          maxLength={80}
        />
      </label>
      <label>
        {t('Usuario', 'Username')}
        <input
          name="username"
          autoComplete="username"
          defaultValue={username}
          placeholder={t('nombre.apellido', 'your.username')}
          autoCapitalize="none"
          spellCheck={false}
          required
          minLength={3}
          maxLength={48}
          pattern="[a-zA-Z0-9][a-zA-Z0-9_.\-]{2,47}"
        />
        <small>
          {t(
            'Mínimo 3 caracteres. Letras sin acentos, números, punto, guion o guion bajo.',
            'At least 3 characters. Use letters, numbers, dots, hyphens or underscores.',
          )}
        </small>
      </label>
    </>
  )
}

export function PasswordField({ mode }: { mode: 'new' | 'login' | 'confirm' }) {
  const { t } = useLocale()
  const [visible, show] = useState(false)
  return (
    <label>
      {mode === 'confirm' ? t('Repite la contraseña', 'Confirm password') : t('Contraseña', 'Password')}
      <span className="password">
        <input
          type={visible ? 'text' : 'password'}
          name={mode === 'confirm' ? 'confirm' : 'password'}
          required
          minLength={mode === 'login' ? 1 : 10}
          maxLength={256}
          placeholder={mode === 'new' ? t('Mínimo 10 caracteres', 'At least 10 characters') : '••••••••••'}
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
        />
        <button
          type="button"
          className="icon"
          onClick={() => show(!visible)}
          aria-label={
            visible ? t('Ocultar contraseña', 'Hide password') : t('Mostrar contraseña', 'Show password')
          }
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
      ? t('Crea tu perfil', 'Create your profile')
      : t('Protege tu cuenta', 'Secure your account')
    : invite
      ? t('Acepta tu invitación', 'Accept your invitation')
      : t('Inicia sesión', 'Sign in')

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
            {t('Suelta la idea.', 'Catch the idea.')}
            <br />
            <em>{t('Retoma el hilo.', 'Pick up the thread.')}</em>
          </p>
        </div>
      </section>
      <section className="auth-main">
        <div className="auth-form">
          {setup && (
            <div className="steps">
              <span className="active" />
              <span className={step === 2 ? 'active' : ''} />
              {t(`Paso ${step} de 2`, `Step ${step} of 2`)}
            </div>
          )}
          <h1>{heading}</h1>
          <p className="muted">
            {setup
              ? step === 1
                ? t(
                    'Esta primera cuenta será la administradora de Cavilia. También tendrás tu propia bandeja privada.',
                    'This first account will manage Cavilia. You’ll also have your own private inbox.',
                  )
                : t(
                    `Elige una contraseña para @${identity.username}.`,
                    `Choose a password for @${identity.username}.`,
                  )
              : invite
                ? t(
                    'Elige tu nombre de usuario y cómo quieres acceder.',
                    'Choose a username and how to sign in.',
                  )
                : t('Vuelve a tus ideas y backlogs.', 'Get back to your ideas and backlogs.')}
          </p>
          <form key={step} onSubmit={submit} className="stack">
            {create && step === 1 && <IdentityFields {...identity} />}
            {!create && (
              <label>
                {t('Usuario', 'Username')}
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
                  {t('Atrás', 'Back')}
                </button>
              )}
              <button className="primary grow" type="submit" disabled={action.pending || (invite && !token)}>
                {setup && step === 1
                  ? t('Continuar', 'Continue')
                  : create
                    ? t('Crear cuenta', 'Create account')
                    : t('Entrar', 'Sign in')}
                <ArrowRight />
              </button>
            </div>
            {!setup && status.google === 'ready' && (
              <>
                <div className="divider">{t('o', 'or')}</div>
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
                  {t('Continuar con Google', 'Continue with Google')}
                </button>
              </>
            )}
          </form>
          <div className="auth-foot">
            <LockKeyhole size={14} />
            {setup
              ? t(
                  'Sin registro público. Tú decides a quién invitar.',
                  'No public sign-up. You decide who to invite.',
                )
              : t('Acceso solo para usuarios invitados.', 'Access is by invitation only.')}
          </div>
        </div>
      </section>
    </main>
  )
}
