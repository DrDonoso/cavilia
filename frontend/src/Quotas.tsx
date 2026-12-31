import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AudioLines, KeyRound, Play, SlidersHorizontal, Sparkles } from 'lucide-react'
import { api, sessionQuery, type Account, type Models, type Status } from './api/client'
import { decimalInput, useLocale } from './locale'
import { Alert, Dialog, useAction } from './ui'
import { useWorkspace } from './workspace'

export function QuotaSummary({ quota }: { quota: Models['QuotaView'] }) {
  const { locale, t } = useLocale()
  const budget = quota.classification_limit_usd
  const minutes = quota.transcription_limit_minutes
  const usd = (value: string) =>
    Number(value).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 10 }) + ' USD'
  const { unlimited, off, partial, classification, transcription } = t.quotas
  const time = Math.floor(quota.transcription_ms / 60_000)
  const seconds = (quota.transcription_ms % 60_000) / 1000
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
          {t.quotas.input}: {quota.input_tokens.toLocaleString(locale)} · {t.quotas.output}:{' '}
          {quota.output_tokens.toLocaleString(locale)} {t.quotas.tokens}
          {quota.tokens_partial && ` · ${partial}`}
        </small>
        {quota.classification_paused && <small className="danger">{t.quotas.paused}</small>}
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

export function AccountRow({ account, onReset }: { account: Account; onReset?: () => void }) {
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
      notify(limits ? t.quotas.saved : t.quotas.resumed)
    })
  }

  return (
    <article className="quota-account" aria-label={name}>
      <div className="person">
        <span className="avatar">{account.name.slice(0, 1).toUpperCase()}</span>
        <span className="clip grow">
          {account.name} {account.id === user.id && t.quotas.you}
          <small>
            {name} {account.email && ` · ${account.email}`}
          </small>
        </span>
        {account.is_admin && <span className="tag">{t.settings.administrator}</span>}
        {onReset && (
          <button
            className="secondary small"
            aria-label={t.access.resetFor(name)}
            aria-haspopup="dialog"
            onClick={onReset}
          >
            <KeyRound /> {t.access.reset}
          </button>
        )}
        <button
          className="secondary small"
          disabled={action.pending}
          aria-label={t.quotas.edit(name)}
          onClick={() => {
            action.setError(null)
            edit(true)
          }}
        >
          <SlidersHorizontal /> {t.quotas.label}
        </button>
      </div>
      <QuotaSummary quota={quota} />
      {quota.classification_paused && (
        <div className="quota-review">
          {t.quotas.review}
          <button className="secondary small" disabled={action.pending} onClick={() => update()}>
            <Play /> {t.quotas.resume}
          </button>
        </div>
      )}
      {!editing && <Alert error={action.error} />}
      {editing && (
        <Dialog title={t.quotas.forUser(name)} onClose={() => edit(false)}>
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
            <p className="muted">{t.quotas.help}</p>
            <label>
              {t.quotas.budget}
              <input
                autoFocus
                name="usd"
                inputMode="decimal"
                pattern="[0-9]{1,10}([.,][0-9]{1,10})?"
                placeholder={t.quotas.unlimited}
                defaultValue={decimalInput(quota.classification_limit_usd, locale)}
              />
              <small>{t.quotas.budgetHint}</small>
            </label>
            <label>
              {t.quotas.minutes}
              <input
                type="number"
                name="minutes"
                min="0"
                max="2147483647"
                step="1"
                placeholder={t.quotas.unlimited}
                defaultValue={quota.transcription_limit_minutes ?? ''}
              />
              <small>{t.quotas.minutesHint}</small>
            </label>
            <Alert error={action.error} />
            <div className="actions end">
              <button className="secondary" type="button" onClick={() => edit(false)}>
                {t.common.cancel}
              </button>
              <button className="primary" type="submit" disabled={action.pending}>
                {t.quotas.save}
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </article>
  )
}
