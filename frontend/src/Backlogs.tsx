import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { NavLink, useNavigate } from 'react-router-dom'
import { ArrowDown, ArrowUp, Check, Ellipsis, Plus, UsersRound, X } from 'lucide-react'
import { api, clientId, type Backlog, type Column, type Models } from './api/client'
import { columnName, useLocale } from './locale'
import { Alert, CheckRow, Dialog, Loading, useAction } from './ui'
import { useWorkspace } from './workspace'

type Tab = 'details' | 'columns' | 'members'
const colors = ['iris', 'fern', 'ochre', 'rose', 'blue', 'stone'] as const

export function BacklogLink({ backlog }: { backlog: Backlog }) {
  const { t } = useLocale()
  const owner = backlog.role === 'owner'
  const label = t(`Editar ${backlog.title}`, `Edit ${backlog.title}`)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const ref = useRef<HTMLDialogElement>(null)

  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog || !menu) return
    dialog.showModal()
    const position = () => {
      dialog.style.left = `${Math.max(8, Math.min(menu.x, innerWidth - dialog.offsetWidth - 8))}px`
      dialog.style.top = `${Math.max(8, Math.min(menu.y, innerHeight - dialog.offsetHeight - 8))}px`
    }
    position()
    dialog.querySelector<HTMLInputElement>('input[name=title]')?.select()
    const observer = new ResizeObserver(position)
    observer.observe(dialog)
    window.addEventListener('resize', position)
    return () => {
      window.removeEventListener('resize', position)
      observer.disconnect()
      dialog.close()
    }
  }, [menu])

  function openBelow(element: HTMLElement) {
    const bounds = element.getBoundingClientRect()
    setMenu({ x: bounds.left, y: bounds.bottom + 4 })
  }

  return (
    <div className="backlog-row">
      <NavLink
        className="nav-link"
        to={`/b/${backlog.id}`}
        onContextMenu={(event) => {
          if (!owner) return
          event.preventDefault()
          event.currentTarget.focus()
          if (!event.clientX && !event.clientY) openBelow(event.currentTarget)
          else setMenu({ x: event.clientX, y: event.clientY })
        }}
        onKeyDown={(event) => {
          if (owner && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
            event.preventDefault()
            openBelow(event.currentTarget)
          }
        }}
      >
        <span className={`space-dot ${backlog.color}`} />
        <span className="clip">{backlog.title}</span>
        {backlog.shared && <UsersRound className="right" size={15} aria-label={t('Compartido', 'Shared')} />}
      </NavLink>
      {owner && (
        <button
          className="icon backlog-options"
          aria-label={label}
          title={t('Cambiar nombre y color', 'Edit name and color')}
          aria-haspopup="dialog"
          aria-expanded={Boolean(menu)}
          onClick={(event) => openBelow(event.currentTarget)}
        >
          <Ellipsis />
        </button>
      )}
      {owner &&
        menu &&
        createPortal(
          <dialog
            ref={ref}
            className="backlog-menu"
            aria-label={label}
            onCancel={() => setMenu(null)}
            onClick={(event) => {
              if (event.target === event.currentTarget) setMenu(null)
            }}
          >
            <Details backlog={backlog} compact close={() => setMenu(null)} />
          </dialog>,
          document.body,
        )}
    </div>
  )
}

export function BacklogDialog({
  backlog,
  tab = 'details',
  close,
}: {
  backlog?: Backlog
  tab?: Tab
  close: () => void
}) {
  const { t } = useLocale()
  const { backlogs } = useWorkspace()
  const [active, setActive] = useState(tab)
  const fresh = backlogs.find((b) => b.id === backlog?.id)
  const tabs: Record<Tab, string> = {
    details: t('Detalles', 'Details'),
    columns: t('Columnas', 'Columns'),
    members: t('Miembros', 'Members'),
  }
  return (
    <Dialog title={backlog?.title ?? t('Nuevo backlog', 'New backlog')} onClose={close}>
      {backlog && (
        <div className="tabs form-tabs">
          {(Object.keys(tabs) as Tab[]).map((key) => (
            <button key={key} aria-pressed={active === key} onClick={() => setActive(key)}>
              {tabs[key]}
            </button>
          ))}
        </div>
      )}
      {backlog && fresh?.role !== 'owner' ? (
        <Alert error="forbidden" />
      ) : (
        <>
          {active === 'details' && <Details backlog={fresh} close={close} />}
          {active === 'columns' && fresh && <Columns backlog={fresh} close={close} />}
          {active === 'members' && fresh && <Members backlog={fresh} />}
        </>
      )}
    </Dialog>
  )
}

function Details({
  backlog,
  close,
  compact = false,
}: {
  backlog?: Backlog
  close: () => void
  compact?: boolean
}) {
  const { t } = useLocale()
  const { refresh, notify } = useWorkspace()
  const navigate = useNavigate()
  const action = useAction()
  const [color, setColor] = useState(backlog?.color ?? 'iris')
  const names = [
    t('Violeta', 'Violet'),
    t('Verde', 'Green'),
    t('Ocre', 'Ochre'),
    t('Rosa', 'Pink'),
    t('Azul', 'Blue'),
    t('Gris', 'Gray'),
  ]
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        void action.run(async () => {
          const result = await api<Backlog>(
            backlog ? `/backlogs/${backlog.id}` : '/backlogs',
            backlog ? 'PUT' : 'POST',
            {
              title: String(data.get('title')).trim(),
              description: data.get('description') ?? backlog?.description,
              color,
            },
          )
          await refresh()
          close()
          if (!backlog) navigate(`/b/${result.id}`)
          notify(
            backlog ? t('Backlog actualizado', 'Backlog updated') : t('Backlog creado', 'Backlog created'),
          )
        })
      }}
    >
      <label>
        {t('Nombre del backlog', 'Backlog name')}
        <input
          name="title"
          required
          pattern=".*\S.*"
          autoFocus
          maxLength={80}
          defaultValue={backlog?.title}
          placeholder={t('Ej. Casa', 'e.g. Home')}
        />
      </label>
      <div className="actions" role="group" aria-label="Color">
        {colors.map((c, i) => (
          <button
            key={c}
            type="button"
            aria-label={names[i]}
            title={names[i]}
            aria-pressed={color === c}
            className={`swatch ${c}`}
            onClick={() => setColor(c)}
          >
            {c === color && <Check />}
          </button>
        ))}
      </div>
      {!compact && (
        <label>
          {t('Descripción', 'Description')}
          <textarea
            rows={4}
            name="description"
            defaultValue={backlog?.description}
            maxLength={1000}
            placeholder={t('¿Qué tipo de ideas quieres guardar aquí?', 'What ideas belong here?')}
          />
          <small>
            {t(
              'La descripción ayuda a la IA a encontrar el destino correcto.',
              'This helps AI find the right backlog.',
            )}
          </small>
        </label>
      )}
      <Alert error={action.error} />
      <div className="actions end">
        <button type="button" className="secondary" onClick={close}>
          {t('Cancelar', 'Cancel')}
        </button>
        <button type="submit" className="primary" disabled={action.pending}>
          {backlog ? t('Guardar', 'Save') : t('Crear backlog', 'Create backlog')}
        </button>
      </div>
    </form>
  )
}

function Columns({ backlog, close }: { backlog: Backlog; close: () => void }) {
  const { t } = useLocale()
  const { notes, refresh } = useWorkspace()
  const action = useAction()
  const [columns, setColumns] = useState(backlog.columns)
  const [destination, setDestination] = useState('')
  const affected = notes.filter(
    (n) => n.backlog_id === backlog.id && !columns.some((c) => c.id === n.column_id),
  )
  function move(i: number, offset: number) {
    const copy = [...columns]
    const [item] = copy.splice(i, 1)
    copy.splice(i + offset, 0, item)
    setColumns(copy)
  }
  function remove(item: Column) {
    if (destination === item.id) setDestination('')
    setColumns(columns.filter((c) => c.id !== item.id))
  }
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        void action.run(async () => {
          await api(`/backlogs/${backlog.id}/columns`, 'PUT', { columns, move_to: destination || null })
          await refresh()
          close()
        })
      }}
    >
      {columns.map((column, i) => (
        <div className="actions" key={column.id}>
          <input
            value={column.name}
            aria-label={t(`Columna ${i + 1}`, `Column ${i + 1}`)}
            placeholder={columnName(column, t)}
            required={!['todo', 'doing', 'done'].includes(column.id)}
            maxLength={64}
            onChange={(e) =>
              setColumns(columns.map((c) => (c.id === column.id ? { ...c, name: e.target.value } : c)))
            }
          />
          <button
            className="icon"
            type="button"
            disabled={!i}
            aria-label={t('Subir', 'Move up')}
            onClick={() => move(i, -1)}
          >
            <ArrowUp />
          </button>
          <button
            className="icon"
            type="button"
            disabled={i === columns.length - 1}
            aria-label={t('Bajar', 'Move down')}
            onClick={() => move(i, 1)}
          >
            <ArrowDown />
          </button>
          <button
            className="icon"
            type="button"
            disabled={columns.length === 1}
            aria-label={t('Quitar columna', 'Remove column')}
            onClick={() => remove(column)}
          >
            <X />
          </button>
        </div>
      ))}
      <button
        className="quiet"
        type="button"
        disabled={columns.length >= 50}
        onClick={() => setColumns([...columns, { name: '', id: clientId() }])}
      >
        <Plus />
        {t('Añadir columna', 'Add column')}
      </button>
      {affected.length > 0 && (
        <label>
          {t(`Mover ${affected.length} notas a`, `Move ${affected.length} notes to`)}
          <select value={destination} required onChange={(e) => setDestination(e.target.value)}>
            <option value="">{t('Elige un destino', 'Choose a destination')}</option>
            {columns.map((c) => (
              <option key={c.id} value={c.id}>
                {columnName(c, t)}
              </option>
            ))}
          </select>
        </label>
      )}
      <Alert error={action.error} />
      <div className="actions end">
        <button type="submit" className="primary" disabled={action.pending}>
          {t('Guardar columnas', 'Save columns')}
        </button>
      </div>
    </form>
  )
}

export function ShareWarning({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  const { t } = useLocale()
  return (
    <CheckRow value={checked} onChange={onChange}>
      {t(
        'Entiendo que se compartirán todas las notas, incluidas las archivadas. Los originales seguirán siendo privados.',
        'I understand all notes will be shared, including archived notes. Original captures stay private.',
      )}
    </CheckRow>
  )
}

export function RoleOptions() {
  const { t } = useLocale()
  return (
    <>
      <option value="editor">{t('Editor', 'Editor')}</option>
      <option value="reader">{t('Lector', 'Reader')}</option>
    </>
  )
}

function Members({ backlog }: { backlog: Backlog }) {
  const { t } = useLocale()
  const { refresh, user } = useWorkspace()
  const [confirmed, confirm] = useState(false)
  const [username, setUsername] = useState('')
  const action = useAction()
  const path = `/backlogs/${backlog.id}/members`
  const members = useQuery({
    queryKey: ['members', backlog.id],
    queryFn: () => api<Models['Collaborator'][]>(path),
  })
  function change(name: string, role: string) {
    void action.run(async () => {
      await api(path, 'PUT', { username: name.trim(), role, confirm_share: confirmed })
      await Promise.all([members.refetch(), refresh()])
      setUsername('')
    })
  }
  return (
    <div className="stack">
      <p className="muted">
        {t(
          'Añade a alguien con cuenta. Los editores organizan y modifican notas. Los lectores solo pueden consultarlas.',
          'Add an existing user. Editors can organize and edit notes. Readers can only view them.',
        )}
      </p>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault()
          change(username, String(new FormData(event.currentTarget).get('role')))
        }}
      >
        <div className="actions member-invite">
          <input
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder={t('Usuario', 'Username')}
            aria-label={t('Usuario', 'Username')}
          />
          <select name="role" aria-label={t('Permiso', 'Role')} defaultValue="reader">
            <RoleOptions />
          </select>
          <button className="primary" disabled={action.pending || (!backlog.shared && !confirmed)}>
            <Plus />
            {t('Añadir', 'Add')}
          </button>
        </div>
        {!backlog.shared && <ShareWarning checked={confirmed} onChange={confirm} />}
      </form>
      <Alert error={members.isError ? 'offline' : action.error} />
      {members.isPending && <Loading />}
      <div>
        <div className="person">
          <strong>{user.name}</strong>
          <small className="right">{t('Propietario', 'Owner')}</small>
        </div>
        {members.data?.map((m) => (
          <div className="person" key={m.id}>
            <span className="clip">
              {m.name}
              <small>@{m.username}</small>
            </span>
            <select
              className="right"
              aria-label={t(`Permiso de ${m.name}`, `Role for ${m.name}`)}
              value={m.role}
              disabled={action.pending}
              onChange={(e) => change(m.username, e.target.value)}
            >
              <RoleOptions />
            </select>
            <button
              className="icon"
              aria-label={t('Retirar acceso', 'Remove access')}
              disabled={action.pending}
              onClick={() =>
                action.run(async () => {
                  await api(`${path}/${m.id}`, 'DELETE')
                  await members.refetch()
                })
              }
            >
              <X />
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
