import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AudioLines, Play, SlidersHorizontal, Sparkles } from 'lucide-react'
import { api, sessionQuery, type Account, type Models, type Status } from './api/client'
import { useLocale } from './locale'
import { Alert, Dialog, useAction } from './ui'
import { useWorkspace } from './workspace'

export function QuotaSummary({ quota }: { quota: Models['QuotaView'] }) {
  const { locale, t } = useLocale()
  const budget = quota.classification_limit_usd
  const minutes = quota.transcription_limit_minutes
  const usd = (value: string) =>
    Number(value).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 10 }) + ' USD'
  const unlimited = t('Sin límite', 'Unlimited')
  const off = t('Desactivada', 'Off')
  const time = Math.floor(quota.transcription_ms / 60_000)
  const seconds = (quota.transcription_ms % 60_000) / 1000
  const partial = t('Parcial', 'Partial')
  const classification = t('Clasificación', 'Classification')
  const transcription = t('Transcripción', 'Transcription')
  return (
    <div className="quota-summary">
      <div>
        <div className="quota-label">
          <Sparkles size={15} /> {classification}
          {quota.cost_partial && <span className="tag incomplete">{partial}</span>}
        </div>
        <strong>{usd(quota.classification_usd)}</strong>
        {' / '}
        {budget === null ? unlimited : Number(budget) === 0 ? off : usd(budget)}
        {budget !== null && Number(budget) > 0 && (
          <progress aria-label={classification} value={Number(quota.classification_usd)} max={Number(budget)} />
        )}
        <small>
          {t('Entrada', 'Input')}: {quota.input_tokens.toLocaleString(locale)} · {t('Salida', 'Output')}:{' '}
          {quota.output_tokens.toLocaleString(locale)} tokens{quota.tokens_partial && ` · ${partial}`}
        </small>
        {quota.classification_paused && (
          <small className="danger">
            {t('En pausa: falta confirmar el coste.', 'Paused: cost needs review.')}
          </small>
        )}
      </div>
      <div>
        <div className="quota-label">
          <AudioLines size={15} /> {transcription}
          {quota.transcription_partial && <span className="tag incomplete">{partial}</span>}
        </div>
        <strong>
          {time.toLocaleString(locale)} min{seconds > 0 && ` ${seconds.toLocaleString(locale)} s`}
        </strong>
        {' / '}
        {minutes === null ? unlimited : minutes === 0 ? off : `${minutes.toLocaleString(locale)} min`}
        {minutes !== null && minutes > 0 && (
          <progress aria-label={transcription} value={quota.transcription_ms} max={minutes * 60_000} />
        )}
      </div>
    </div>
  )
}

export function AccountRow({ account }: { account: Account }) {
  const { t, locale } = useLocale()
  const { user, notify } = useWorkspace()
  const [editing, edit] = useState(false)
  const client = useQueryClient()
  const action = useAction()
  const quota = account.ai_quota
  const path = `/admin/users/${account.id}/ai-quota`
  const name = `@${account.username}`

  function update(limits?: Models['QuotaLimits']) {
    void action.run(async () => {
      const updated = limits
        ? await api<Account>(path, 'PUT', limits)
        : await api<Account>(`${path}/resume`, 'POST')
      if (account.id === user.id) {
        client.setQueryData<Status>(sessionQuery.queryKey, (s) => s && { ...s, user: updated })
      }
      await client.invalidateQueries({ queryKey: ['accounts', user.id] })
      edit(false)
      notify(limits ? t('Cuotas guardadas', 'Quotas saved') : t('Pausa levantada', 'Pause lifted'))
    })
  }

  return (
    <article className="quota-account" aria-label={name}>
      <div className="person">
        <span className="avatar">{account.name.slice(0, 1).toUpperCase()}</span>
        <span className="clip grow">
          {account.name} {account.id === user.id && t('(tú)', '(you)')}
          <small>
            {name} {account.email && ` · ${account.email}`}
          </small>
        </span>
        {account.is_admin && <span className="tag">{t('Administrador', 'Administrator')}</span>}
        <button
          className="secondary small"
          disabled={action.pending}
          aria-label={t(`Editar cuotas de ${name}`, `Edit quotas for ${name}`)}
          onClick={() => {
            action.setError(null)
            edit(true)
          }}
        >
          <SlidersHorizontal /> {t('Cuotas', 'Quotas')}
        </button>
      </div>
      <QuotaSummary quota={quota} />
      {quota.classification_paused && (
        <div className="quota-review">
          {t(
            'Revisa el precio en el proveedor. Reanudar conserva el gasto conocido y no reenvía capturas.',
            'Check pricing with the provider. Resuming keeps known spend and does not resend captures.',
          )}
          <button className="secondary small" disabled={action.pending} onClick={() => update()}>
            <Play /> {t('Reanudar', 'Resume')}
          </button>
        </div>
      )}
      {!editing && <Alert error={action.error} />}
      {editing && (
        <Dialog title={t(`Cuotas de IA de ${name}`, `AI quotas for ${name}`)} onClose={() => edit(false)}>
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault()
              const data = new FormData(event.currentTarget)
              const budget = String(data.get('usd')).replace(',', '.')
              const minutes = data.get('minutes')
              update({
                classification_limit_usd: budget || null,
                transcription_limit_minutes: minutes ? Number(minutes) : null,
              })
            }}
          >
            <p className="muted">
              {t(
                'Deja un campo vacío para no limitar el servicio o escribe 0 para desactivarlo. Cambiar la cuota no reinicia el consumo del mes.',
                'Leave a field blank for unlimited use, or enter 0 to turn that service off. Editing a quota does not reset this month’s usage.',
              )}
            </p>
            <label>
              {t('Clasificación (USD al mes)', 'Classification (USD per month)')}
              <input
                autoFocus
                name="usd"
                inputMode="decimal"
                pattern="[0-9]{1,10}([.,][0-9]{1,10})?"
                placeholder={t('Sin límite', 'Unlimited')}
                defaultValue={quota.classification_limit_usd?.replace('.', locale === 'es' ? ',' : '.') ?? ''}
              />
              <small>
                {t(
                  'La última clasificación puede superar el límite. Si no se conoce el coste, se pausarán las siguientes hasta que las reanudes.',
                  'The last classification may exceed the limit. An unknown cost pauses further classifications until you resume them.',
                )}
              </small>
            </label>
            <label>
              {t('Transcripción (minutos al mes)', 'Transcription (minutes per month)')}
              <input
                type="number"
                name="minutes"
                min="0"
                max="2147483647"
                step="1"
                placeholder={t('Sin límite', 'Unlimited')}
                defaultValue={quota.transcription_limit_minutes ?? ''}
              />
              <small>
                {t(
                  'Si no queda tiempo para todo el audio, se guarda sin transcribir.',
                  'If the full recording does not fit, it is saved without transcription.',
                )}
              </small>
            </label>
            <Alert error={action.error} />
            <div className="actions end">
              <button className="secondary" type="button" onClick={() => edit(false)}>
                {t('Cancelar', 'Cancel')}
              </button>
              <button className="primary" type="submit" disabled={action.pending}>
                {t('Guardar cuotas', 'Save quotas')}
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </article>
  )
}
