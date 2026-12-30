import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { NavLink, useMatch, useNavigate } from 'react-router-dom'
import { ArrowDown, ArrowUp, Check, Ellipsis, Pencil, Plus, Trash2, UsersRound, X } from 'lucide-react'
import { api, clientId, type Backlog, type Column, type Models } from './api/client'
import { useBacklogDrag } from './backlogDrag'
import { ActionMenu, isMobileLayout, useContextMenu } from './ContextMenu'
import type { DragPress } from './drag'
import { columnName, useLocale } from './locale'
import { Alert, CheckRow, ConfirmDelete, Dialog, Loading, useAction } from './ui'
import { useWorkspace } from './workspace'

const tabs = ['details', 'columns', 'members'] as const
type Tab = (typeof tabs)[number]
const colors = ['iris', 'fern', 'ochre', 'rose', 'blue', 'stone'] as const

function moved<T>(items: T[], from: number, to: number) {
  const copy = [...items]
  const [item] = copy.splice(from, 1)
  copy.splice(to, 0, item)
  return copy
}

export function BacklogList() {
  const { backlogs, refresh } = useWorkspace()
  const action = useAction()
  const { placement, listProps, press } = useBacklogDrag(backlogs, (from, to) =>
    action.run(async () => {
      const ids = moved(backlogs, from, to).map((b) => b.id)
      try {
        await api('/backlogs/order', 'PUT', { ids } satisfies Models['BacklogOrder'])
      } finally {
        await refresh()
      }
    }),
  )
  const from = backlogs.findIndex((b) => b.id === placement?.id)
  const items = placement && from >= 0 ? moved(backlogs, from, placement.index) : backlogs
  return (
    <>
      <div {...listProps} aria-busy={action.pending}>
        {items.map((b, index) => (
          <BacklogLink
            key={b.id}
            backlog={b}
            onPress={press(index)}
            offset={b.id === placement?.id ? placement.offset : undefined}
          />
        ))}
      </div>
      <Alert error={action.error} />
    </>
  )
}

export function BacklogLink({
  backlog,
  onOpen,
  onPress,
  offset,
}: {
  backlog: Backlog
  onOpen?: () => void
  onPress?: DragPress
  offset?: number
}) {
  const { t } = useLocale()
  const { openBacklog } = useWorkspace()
  const owner = backlog.role === 'owner'
  const label = t.backlog.actions(backlog.title)
  const menu = useContextMenu(owner)
  const [deleting, setDeleting] = useState(false)

  function open(tab: Tab) {
    onOpen?.()
    openBacklog(backlog, tab)
  }

  return (
    <div className={`backlog-row${offset === undefined ? '' : ' moving'}`}>
      <NavLink
        className="nav-link"
        to={`/b/${backlog.id}`}
        onClick={onOpen}
        {...menu.trigger}
        draggable={onPress ? false : undefined}
        style={offset === undefined ? undefined : { transform: `translateY(${offset}px)` }}
        onPointerDown={
          onPress
            ? (event) => {
                const link = event.currentTarget
                onPress(event, () => {
                  if (owner) menu.openSheet(link)
                })
              }
            : menu.trigger.onPointerDown
        }
      >
        <span className={`space-dot ${backlog.color}`} />
        <span className="clip">{backlog.title}</span>
        {backlog.shared && <UsersRound className="right" size={15} aria-label={t.backlog.shared} />}
      </NavLink>
      {owner && (
        <button
          className="icon backlog-options"
          aria-label={label}
          title={label}
          aria-haspopup="dialog"
          aria-expanded={Boolean(menu.anchor)}
          onClick={(event) => menu.openBelow(event.currentTarget)}
        >
          <Ellipsis />
        </button>
      )}
      <ActionMenu menu={menu} label={label}>
        <button onClick={() => open('details')}>
          <Pencil />
          {t.backlog.edit}
        </button>
        <button onClick={() => open('members')}>
          <UsersRound />
          {t.backlog.share}
        </button>
        <button className="danger" onClick={() => setDeleting(true)}>
          <Trash2 />
          {t.backlog.delete}
        </button>
      </ActionMenu>
      {owner && deleting && <DeleteBacklog backlog={backlog} close={() => setDeleting(false)} />}
    </div>
  )
}

function DeleteBacklog({ backlog, close }: { backlog: Backlog; close: () => void }) {
  const { t } = useLocale()
  const { refresh, notify } = useWorkspace()
  const current = useMatch(`/b/${backlog.id}`)
  const navigate = useNavigate()
  const action = useAction()
  return (
    <ConfirmDelete
      title={t.backlog.deleteTitle}
      item={backlog.title}
      action={action}
      onClose={close}
      onConfirm={() =>
        action.run(async () => {
          await api(`/backlogs/${backlog.id}`, 'DELETE')
          if (current) navigate('/', { replace: true })
          await refresh()
          close()
          notify(t.backlog.deleted)
        })
      }
    >
      <p>{t.backlog.deleteWarning}</p>
    </ConfirmDelete>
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
  return (
    <Dialog
      title={backlog?.title ?? t.backlog.new}
      onClose={close}
      focusInput={!backlog || !isMobileLayout()}
    >
      {backlog && (
        <div className="tabs form-tabs">
          {tabs.map((key) => (
            <button key={key} aria-pressed={active === key} onClick={() => setActive(key)}>
              {t.backlog[key]}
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

function Details({ backlog, close }: { backlog?: Backlog; close: () => void }) {
  const { t } = useLocale()
  const { refresh, notify } = useWorkspace()
  const navigate = useNavigate()
  const action = useAction()
  const [color, setColor] = useState(backlog?.color ?? 'iris')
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
              description: String(data.get('description')),
              color,
            },
          )
          await refresh()
          close()
          if (!backlog) navigate(`/b/${result.id}`)
          notify(backlog ? t.backlog.updated : t.backlog.created)
        })
      }}
    >
      <label>
        {t.backlog.name}
        <input
          name="title"
          required
          pattern=".*\S.*"
          maxLength={80}
          defaultValue={backlog?.title}
          placeholder={t.backlog.nameHint}
        />
      </label>
      <div className="actions" role="group" aria-label={t.backlog.color}>
        {colors.map((c) => (
          <button
            key={c}
            type="button"
            aria-label={t.colors[c]}
            title={t.colors[c]}
            aria-pressed={color === c}
            className={`swatch ${c}`}
            onClick={() => setColor(c)}
          >
            {c === color && <Check />}
          </button>
        ))}
      </div>
      <label>
        {t.backlog.description}
        <textarea
          rows={4}
          name="description"
          defaultValue={backlog?.description}
          maxLength={1000}
          placeholder={t.backlog.descriptionHint}
        />
        <small>{t.backlog.descriptionHelp}</small>
      </label>
      <Alert error={action.error} />
      <div className="actions end">
        <button type="button" className="secondary" onClick={close}>
          {t.common.cancel}
        </button>
        <button type="submit" className="primary" disabled={action.pending}>
          {backlog ? t.common.save : t.backlog.create}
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
            aria-label={t.backlog.column(i + 1)}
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
            aria-label={t.common.moveUp}
            onClick={() => setColumns(moved(columns, i, i - 1))}
          >
            <ArrowUp />
          </button>
          <button
            className="icon"
            type="button"
            disabled={i === columns.length - 1}
            aria-label={t.common.moveDown}
            onClick={() => setColumns(moved(columns, i, i + 1))}
          >
            <ArrowDown />
          </button>
          <button
            className="icon"
            type="button"
            disabled={columns.length === 1}
            aria-label={t.backlog.removeColumn}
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
        {t.backlog.addColumn}
      </button>
      {affected.length > 0 && (
        <label>
          {t.backlog.moveNotes(affected.length)}
          <select value={destination} required onChange={(e) => setDestination(e.target.value)}>
            <option value="">{t.backlog.chooseDestination}</option>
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
          {t.backlog.saveColumns}
        </button>
      </div>
    </form>
  )
}

export function ShareWarning({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  const { t } = useLocale()
  return (
    <CheckRow value={checked} onChange={onChange}>
      {t.backlog.shareWarning}
    </CheckRow>
  )
}

export function RoleOptions() {
  const { t } = useLocale()
  return (
    <>
      <option value="editor">{t.backlog.editor}</option>
      <option value="reader">{t.backlog.reader}</option>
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
      <p className="muted">{t.backlog.memberHelp}</p>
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
            placeholder={t.auth.username}
            aria-label={t.auth.username}
          />
          <select name="role" aria-label={t.backlog.role} defaultValue="reader">
            <RoleOptions />
          </select>
          <button className="primary" disabled={action.pending || (!backlog.shared && !confirmed)}>
            <Plus />
            {t.common.add}
          </button>
        </div>
        {!backlog.shared && <ShareWarning checked={confirmed} onChange={confirm} />}
      </form>
      <Alert error={members.isError ? 'offline' : action.error} />
      {members.isPending && <Loading />}
      <div>
        <div className="person">
          <strong>{user.name}</strong>
          <small className="right">{t.backlog.owner}</small>
        </div>
        {members.data?.map((m) => (
          <div className="person" key={m.id}>
            <span className="clip">
              {m.name}
              <small>@{m.username}</small>
            </span>
            <select
              className="right"
              aria-label={t.backlog.roleFor(m.name)}
              value={m.role}
              disabled={action.pending}
              onChange={(e) => change(m.username, e.target.value)}
            >
              <RoleOptions />
            </select>
            <button
              className="icon"
              aria-label={t.backlog.removeAccess}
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
