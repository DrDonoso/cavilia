import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  AudioLines,
  Bell,
  Bookmark,
  BookmarkCheck,
  Bug,
  Check,
  CircleDashed,
  CirclePlus,
  Columns3,
  Folder,
  Inbox,
  Lightbulb,
  List,
  ListFilter,
  Lock,
  LogOut,
  NotebookPen,
  Plus,
  Search,
  Settings2,
  Sparkles,
  SquareCheck,
  Trash2,
  UsersRound,
  X,
} from 'lucide-react'
import {
  api,
  type Backlog,
  type CardMove,
  type Kind,
  type Models,
  type Note,
  type SavedView,
} from './api/client'
import { BacklogLink } from './Backlogs'
import { useCardDrag, type CardTarget } from './cardDrag'
import { CaptureBox, CaptureRow, OriginalContent } from './Capture'
import { ActionMenu, useContextMenu } from './ContextMenu'
import type { DragPress } from './drag'
import { columnName, kindLabels, useLocale } from './locale'
import { columnCards, defaultView, placeCard, sortNotes } from './noteOrder'
import { SwipeRow, type RowAction } from './SwipeRow'
import { Alert, CheckRow, ConfirmDelete, Dialog, useAction } from './ui'
import { useWorkspace, type EditorTarget } from './workspace'

const kindIcons = { idea: Lightbulb, task: SquareCheck, improvement: ArrowUpRight, bug: Bug, reminder: Bell }
const kinds = Object.keys(kindIcons) as Kind[]
type Mode = 'inbox' | 'all' | 'archive' | 'backlog'

function matches(note: Note, query: string) {
  return [note.title, note.content, ...note.tags.map((tag) => `#${tag}`)].some((value) =>
    value.toLowerCase().includes(query.trim().toLowerCase()),
  )
}

function fields(note: Note): Models['NoteInput'] {
  const { title, content, kind, tags, backlog_id, column_id, archived } = note
  return { title, content, kind, tags, backlog_id, column_id, archived, confirm_share: false }
}

function parseTags(value: string) {
  const clean = value
    .split(',')
    .map((tag) =>
      tag
        .replace(/[\r\n\t]+/g, ' ')
        .trim()
        .replace(/^#+/, '')
        .trim()
        .toLowerCase(),
    )
    .filter(Boolean)
  return [...new Set(clean)]
}

function fitTextarea(element: HTMLTextAreaElement | null, expand: boolean) {
  if (!element) return
  if (!expand) {
    element.style.height = ''
    return
  }
  if (element.clientWidth === 0) return
  element.style.height = 'auto'
  element.style.height = `${element.scrollHeight}px`
}

function SortOptions({ view, change }: { view: SavedView; change: (view: SavedView) => void }) {
  const { t } = useLocale()
  const options: [SavedView['sort_by'], string][] = [
    ['created_at', t('Fecha de creación', 'Created')],
    ['updated_at', t('Última modificación', 'Last modified')],
    ['title', t('Título', 'Title')],
    ['kind', t('Tipo', 'Type')],
    ['column_id', t('Estado', 'Status')],
    ['tags', t('Etiquetas', 'Tags')],
    ['reviewed', t('Revisada o pendiente', 'Review status')],
    ['content', t('Contenido', 'Content')],
  ]
  return (
    <div className="filters sort-options">
      <select
        aria-label={t('Ordenar por', 'Sort by')}
        value={view.sort_by}
        onChange={(e) => change({ ...view, sort_by: options[e.target.selectedIndex][0] })}
      >
        {options.map(([field, label]) => (
          <option key={field} value={field}>
            {label}
          </option>
        ))}
      </select>
      <select
        aria-label={t('Dirección', 'Direction')}
        value={view.direction}
        onChange={(e) => change({ ...view, direction: e.target.value === 'asc' ? 'asc' : 'desc' })}
      >
        <option value="asc">{t('Ascendente', 'Ascending')}</option>
        <option value="desc">{t('Descendente', 'Descending')}</option>
      </select>
      {(view.sort_by !== defaultView.sort_by || view.direction !== defaultView.direction) && (
        <button
          className="icon"
          aria-label={t('Restablecer orden', 'Reset sort')}
          onClick={() => change({ ...view, sort_by: defaultView.sort_by, direction: defaultView.direction })}
        >
          <X />
        </button>
      )}
    </div>
  )
}

export function Library({ mode, backlog }: { mode: Mode; backlog?: Backlog }) {
  const { t, locale } = useLocale()
  const { user, notes, captures, openBacklog, openNote, refresh, notify } = useWorkspace()
  const navigate = useNavigate()
  const leaveAction = useAction()
  const [leavingId, setLeavingId] = useState<number | null>(null)
  const saved = backlog?.saved_view
  const [draft, setView] = useState<SavedView | null>(null)
  const view = draft ?? saved ?? defaultView
  const { board, kind, tag, sort_by, direction } = view
  const sorted = sort_by !== defaultView.sort_by || direction !== defaultView.direction
  const unchanged =
    saved?.board === board &&
    saved.kind === kind &&
    saved.tag === tag &&
    saved.sort_by === sort_by &&
    saved.direction === direction
  const saveLabel = unchanged ? t('Vista guardada', 'Saved view') : t('Guardar vista', 'Save view')
  const viewAction = useAction()
  const [deletingView, confirmDeleteView] = useState(false)
  const [filters, toggleFilters] = useState(Boolean(kind || tag))
  const [sorting, toggleSorting] = useState(false)
  const [query, setQuery] = useState('')
  const inbox = mode === 'inbox'
  const leaving = Boolean(backlog && leavingId === backlog.id)
  const titles = {
    inbox: t('Bandeja de entrada', 'Inbox'),
    all: t('Todas las notas', 'All notes'),
    archive: t('Archivo', 'Archive'),
    backlog: backlog?.title,
  }
  const relevant = notes.filter((n) => {
    if (mode === 'archive') return n.archived
    if (n.archived) return false
    if (inbox) return !n.reviewed
    return !backlog || n.backlog_id === backlog.id
  })
  const tags = new Set(relevant.flatMap((n) => n.tags))
  if (tag) tags.add(tag)
  const matching = relevant.filter(
    (n) => (!kind || n.kind === kind) && (!tag || n.tags.includes(tag)) && matches(n, query),
  )
  const visible = backlog && !board && sorted ? sortNotes(matching, view, backlog.columns, locale) : matching
  const raw =
    inbox && !kind && !tag
      ? captures.filter(
          (c) =>
            c.state !== 'ready' &&
            (c.text || c.transcript || t('Nota de voz', 'Voice note'))
              .toLowerCase()
              .includes(query.trim().toLowerCase()),
        )
      : []
  const filtered = Boolean(kind || tag || query)
  function clear() {
    setView({ ...view, kind: null, tag: null })
    setQuery('')
  }
  function saveView(space: Backlog, next: SavedView | null) {
    void viewAction.run(async () => {
      await api(`/backlogs/${space.id}/view`, next ? 'PUT' : 'DELETE', next ?? undefined)
      await refresh()
      if (!next) {
        confirmDeleteView(false)
        toggleFilters(false)
        toggleSorting(false)
        setQuery('')
      }
      setView((current) => (current === draft ? null : current))
      notify(next ? t('Vista guardada', 'View saved') : t('Vista eliminada', 'View deleted'))
    })
  }
  return (
    <section>
      <div className="page-title">
        <div className="title-line">
          {backlog && <span className={`space-dot ${backlog.color}`} />}
          <h1 tabIndex={inbox ? -1 : undefined}>{titles[mode]}</h1>
        </div>
        {backlog?.role === 'owner' && (
          <div className="actions">
            <button className="secondary small" onClick={() => openBacklog(backlog, 'members')}>
              <UsersRound />
              {t('Compartir', 'Share')}
            </button>
            <button
              className="icon"
              aria-label={t('Configurar backlog', 'Backlog settings')}
              onClick={() => openBacklog(backlog)}
            >
              <Settings2 />
            </button>
          </div>
        )}
        {backlog && backlog.role !== 'owner' && (
          <div className="actions">
            <span className="tag">
              <UsersRound size={14} />
              {backlog.role === 'editor' ? t('Editor', 'Editor') : t('Lector', 'Reader')}
            </span>
            <button
              type="button"
              className={`quiet small${leaving ? ' danger' : ''}`}
              disabled={leaveAction.pending}
              onClick={() => {
                if (!leaving) {
                  setLeavingId(backlog.id)
                  return
                }
                void leaveAction.run(async () => {
                  await api(`/backlogs/${backlog.id}/members/${user.id}`, 'DELETE')
                  setLeavingId(null)
                  await refresh()
                  navigate('/')
                  notify(t('Has salido del backlog', 'Left backlog'))
                })
              }}
            >
              <LogOut size={15} />
              {leaving ? t('Confirmar salida', 'Confirm leave') : t('Salir', 'Leave')}
            </button>
          </div>
        )}
      </div>
      <Alert error={leaveAction.error} />
      {backlog?.description && <p className="subtitle">{backlog.description}</p>}
      {inbox && <CaptureBox />}
      <div className="list-bar">
        {backlog ? (
          <div className="tabs">
            <button aria-pressed={!board} onClick={() => setView({ ...view, board: false })}>
              <List />
              {t('Lista', 'List')}
            </button>
            <button aria-pressed={board} onClick={() => setView({ ...view, board: true })}>
              <Columns3 />
              {t('Tablero', 'Board')}
            </button>
          </div>
        ) : (
          <h2>
            {inbox
              ? t('Por revisar', 'To review')
              : mode === 'all'
                ? t('Notas', 'Notes')
                : t('Notas archivadas', 'Archived notes')}{' '}
            <span className="count">{raw.length + visible.length}</span>
          </h2>
        )}
        <div className={backlog ? 'actions view-tools' : 'actions'}>
          <button
            className={`quiet small ${filtered ? 'selected' : ''}`}
            aria-label={t('Filtrar', 'Filter')}
            aria-expanded={filters}
            onClick={() => toggleFilters(!filters)}
          >
            <ListFilter />
            <span className="desktop">{t('Filtrar', 'Filter')}</span>
          </button>
          {backlog && !board && (
            <button
              className={`quiet small ${sorted ? 'selected' : ''}`}
              aria-label={t('Ordenar', 'Sort')}
              aria-expanded={sorting}
              onClick={() => toggleSorting(!sorting)}
            >
              <ArrowUpDown />
              <span className="desktop">{t('Ordenar', 'Sort')}</span>
            </button>
          )}
          {backlog && (
            <div className="view-save">
              <button
                className={`quiet small ${unchanged ? 'selected' : ''}`}
                aria-label={saveLabel}
                title={saveLabel}
                disabled={viewAction.pending || unchanged}
                onClick={() => saveView(backlog, view)}
              >
                {unchanged ? <BookmarkCheck /> : <Bookmark />}
                <span className="desktop">{saveLabel}</span>
              </button>
              {saved && (
                <button
                  className="icon"
                  title={t('Borrar vista guardada', 'Delete saved view')}
                  aria-label={t('Borrar vista guardada', 'Delete saved view')}
                  disabled={viewAction.pending}
                  onClick={() => confirmDeleteView(true)}
                >
                  <X />
                </button>
              )}
            </div>
          )}
          {mode !== 'archive' && !inbox && backlog?.role !== 'reader' && (
            <button
              className="secondary small new-note"
              aria-label={t('Nota', 'Note')}
              onClick={() => openNote({ backlog })}
            >
              <Plus />
              <span>{t('Nota', 'Note')}</span>
            </button>
          )}
        </div>
      </div>
      {deletingView && backlog ? (
        <ConfirmDelete
          title={t('Borrar vista guardada', 'Delete saved view')}
          item={backlog.title}
          action={viewAction}
          onClose={() => confirmDeleteView(false)}
          onConfirm={() => saveView(backlog, null)}
        >
          <p>
            {t(
              'Volverás a la lista sin filtros, con las notas más recientes primero. El tablero no cambiará.',
              'You’ll return to the unfiltered list, newest first. The board won’t change.',
            )}
          </p>
        </ConfirmDelete>
      ) : (
        <Alert error={viewAction.error} />
      )}
      {filters && (
        <div className="filters">
          <input
            type="search"
            value={query}
            placeholder={t('Buscar en la vista…', 'Search this view…')}
            aria-label={t('Buscar en la vista', 'Search this view')}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select
            aria-label={t('Tipo', 'Type')}
            value={kind ?? ''}
            onChange={(e) => setView({ ...view, kind: kinds.find((k) => k === e.target.value) ?? null })}
          >
            <option value="">{t('Todos los tipos', 'All types')}</option>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {kindLabels(t)[k]}
              </option>
            ))}
          </select>
          <select
            aria-label={t('Etiqueta', 'Tag')}
            value={tag ?? ''}
            onChange={(e) => setView({ ...view, tag: e.target.value || null })}
          >
            <option value="">{t('Todas las etiquetas', 'All tags')}</option>
            {[...tags].sort().map((item) => (
              <option key={item} value={item}>
                #{item}
              </option>
            ))}
          </select>
          {filtered && (
            <button className="icon" onClick={clear} aria-label={t('Limpiar filtros', 'Clear filters')}>
              <X />
            </button>
          )}
        </div>
      )}
      {backlog && !board && sorting && <SortOptions view={view} change={setView} />}
      {board && backlog ? (
        <Board backlog={backlog} notes={visible} />
      ) : (
        <>
          {raw.map((source) => (
            <CaptureRow key={source.id} source={source} />
          ))}
          {visible.map((note) => (
            <NoteRow key={note.id} note={note} inBacklog={Boolean(backlog)} />
          ))}
          {!visible.length && !raw.length && (
            <div className="empty">
              {filtered ? <Search /> : inbox ? <Inbox /> : mode === 'archive' ? <Archive /> : <Folder />}
              <strong>
                {filtered
                  ? t('Sin resultados', 'No results')
                  : inbox
                    ? t('Estás al día', 'You’re all caught up')
                    : t('Todavía no hay notas', 'No notes yet')}
              </strong>
              {filtered ? (
                <button className="quiet small" onClick={clear}>
                  {t('Limpiar filtros', 'Clear filters')}
                </button>
              ) : (
                inbox && (
                  <p>
                    {t(
                      'Graba o escribe una idea arriba. Podrás decidir después dónde guardarla.',
                      'Record or write an idea above. Decide where it belongs later.',
                    )}
                  </p>
                )
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}

function useNoteActions(close?: () => void) {
  const { t } = useLocale()
  const { refresh, notify } = useWorkspace()
  const action = useAction()
  async function finish(message: string) {
    await refresh()
    notify(message)
    close?.()
  }
  function archive(note: Note) {
    void action.run(async () => {
      await api(`/notes/${note.id}`, 'PUT', { ...fields(note), archived: !note.archived })
      await finish(
        note.archived ? t('Nota restaurada', 'Note restored') : t('Nota archivada', 'Note archived'),
      )
    })
  }
  function discard(note: Note) {
    void action.run(async () => {
      await api(`/notes/${note.id}`, 'DELETE')
      await finish(t('Propuesta descartada', 'Proposal discarded'))
    })
  }
  return { action, finish, archive, discard }
}

interface CardActions {
  press: DragPress
  up?: () => void
  down?: () => void
}

function useNoteMenu(note: Note, onOpen?: () => void, moves?: CardActions) {
  const { t } = useLocale()
  const { backlogs, openNote, refresh } = useWorkspace()
  const { action, archive, discard } = useNoteActions()
  const menu = useContextMenu()
  const [confirming, confirm] = useState(false)
  const backlog = backlogs.find((b) => b.id === note.backlog_id)
  const proposal = !note.backlog_id && note.author
  function open() {
    onOpen?.()
    openNote({ note })
  }
  const review: RowAction | undefined =
    !note.reviewed && note.backlog_id && !note.archived
      ? {
          label: t('Marcar como revisada', 'Mark reviewed'),
          icon: <Check />,
          tone: 'positive',
          onClick: () =>
            action.run(async () => {
              await api(`/notes/${note.id}/review`, 'POST')
              await refresh()
            }),
        }
      : undefined
  const filing: RowAction | undefined =
    backlog && backlog.role !== 'reader'
      ? {
          label: note.archived ? t('Restaurar', 'Restore') : t('Archivar', 'Archive'),
          icon: note.archived ? <ArchiveRestore /> : <Archive />,
          tone: note.archived ? 'positive' : 'archive',
          onClick: () => archive(note),
        }
      : undefined
  const removal: RowAction | undefined = proposal
    ? {
        label: t('Descartar', 'Discard'),
        icon: <Trash2 />,
        tone: 'remove',
        onClick: () => {
          action.setError(null)
          confirm(true)
        },
      }
    : undefined
  const controls = (
    <>
      <ActionMenu menu={menu} label={t('Acciones de la nota', 'Note actions')}>
        <button onClick={open}>
          <NotebookPen />
          {t('Abrir nota', 'Open note')}
        </button>
        {moves && (
          <>
            <button onClick={moves.up} disabled={action.pending || !moves.up}>
              <ArrowUp />
              {t('Subir', 'Move up')}
            </button>
            <button onClick={moves.down} disabled={action.pending || !moves.down}>
              <ArrowDown />
              {t('Bajar', 'Move down')}
            </button>
          </>
        )}
        {[review, filing, removal].map(
          (item) =>
            item && (
              <button
                key={item.label}
                className={item.tone === 'remove' ? 'danger' : undefined}
                onClick={item.onClick}
                disabled={action.pending}
              >
                {item.icon}
                {item.label}
              </button>
            ),
        )}
      </ActionMenu>
      {proposal && confirming ? (
        <ConfirmDelete
          title={t('Descartar propuesta', 'Discard proposal')}
          item={note.title}
          action={action}
          onClose={() => confirm(false)}
          onConfirm={() => discard(note)}
        >
          <p>
            {t(
              'Se eliminará la propuesta, no el original.',
              'Only the proposal will be deleted, not the original.',
            )}
          </p>
        </ConfirmDelete>
      ) : (
        <Alert error={action.error} />
      )}
    </>
  )
  return {
    trigger: menu.trigger,
    openSheet: menu.openSheet,
    controls,
    open,
    review,
    filing,
    removal,
    disabled: action.pending || Boolean(menu.anchor) || (proposal && confirming),
  }
}

function NoteRow({
  note,
  inBacklog = false,
  onOpen,
}: {
  note: Note
  inBacklog?: boolean
  onOpen?: () => void
}) {
  const { t, locale } = useLocale()
  const { backlogs } = useWorkspace()
  const space = backlogs.find((b) => b.id === (note.backlog_id ?? note.suggested_backlog_id))
  const column = space?.columns.find((c) => c.id === note.column_id)
  const Icon = kindIcons[note.kind]
  const menu = useNoteMenu(note, onOpen)
  const edit: RowAction | undefined =
    !note.backlog_id && !note.archived
      ? { label: t('Revisar', 'Review'), icon: <NotebookPen />, tone: 'edit', onClick: menu.open }
      : undefined
  return (
    <article className="note-row">
      <SwipeRow
        swipeRight={note.archived ? menu.filing : menu.review ?? edit}
        swipeLeft={note.archived ? undefined : menu.removal ?? menu.filing}
        disabled={menu.disabled}
      >
        <button className="row-title" {...menu.trigger} onClick={menu.open}>
          <span className={`row-icon ${note.kind}`} title={kindLabels(t)[note.kind]}>
            <Icon />
          </span>
          <span className="clip">
            <strong>{note.title}</strong>
            <span className="metadata">
              {!inBacklog &&
                (space ? (
                  <span className="meta-space">
                    {note.suggested_backlog_id ? (
                      <Sparkles size={13} />
                    ) : (
                      <span className={`space-dot ${space.color}`} />
                    )}
                    {space.title}
                  </span>
                ) : (
                  <span className="meta-space">
                    <CircleDashed size={13} />
                    {t('Sin asignar', 'Unassigned')}
                  </span>
                ))}
              {column && inBacklog && <span className="meta-space">{columnName(column, t)}</span>}
              {note.tags.slice(0, 2).map((tag) => (
                <span className="tag" key={tag}>
                  {tag}
                </span>
              ))}
              {note.tags.length > 2 && <small>+{note.tags.length - 2}</small>}
            </span>
          </span>
        </button>
        <time className="row-date" dateTime={note.created_at}>
          {new Date(note.created_at).toLocaleDateString(locale, { month: 'short', day: 'numeric' })}
        </time>
        {menu.review && (
          <button
            className="icon review"
            title={menu.review.label}
            aria-label={menu.review.label}
            disabled={menu.disabled}
            onClick={menu.review.onClick}
          >
            {menu.review.icon}
          </button>
        )}
        {edit && (
          <button className="quiet small" onClick={edit.onClick}>
            {edit.label}
          </button>
        )}
      </SwipeRow>
      {menu.controls}
    </article>
  )
}

function NoteCard({
  note,
  moves,
  moving,
  marker,
}: {
  note: Note
  moves?: CardActions
  moving: boolean
  marker?: CardMove['side']
}) {
  const Icon = kindIcons[note.kind]
  const menu = useNoteMenu(note, undefined, moves)
  return (
    <>
      <button
        className={`card${moving ? ' moving' : ''}`}
        data-card-id={note.id}
        data-drop={marker}
        {...menu.trigger}
        onPointerDown={
          moves
            ? (event) => {
                const card = event.currentTarget
                moves.press(event, () => menu.openSheet(card))
              }
            : menu.trigger.onPointerDown
        }
        onClick={menu.open}
      >
        <span className="card-title">
          <Icon size={16} />
          {note.title}
        </span>
        {note.content && <span className="excerpt">{note.content}</span>}
        {note.tags.length > 0 && (
          <span className="metadata">
            {note.tags.map((tag) => (
              <span className="tag" key={tag}>
                #{tag}
              </span>
            ))}
          </span>
        )}
      </button>
      {menu.controls}
    </>
  )
}

function Board({ backlog, notes }: { backlog: Backlog; notes: Note[] }) {
  const { t } = useLocale()
  const { openNote, openBacklog, refresh, notes: allNotes } = useWorkspace()
  const canEdit = backlog.role !== 'reader'
  const action = useAction()
  const [pending, setPending] = useState<{ id: number; target: CardTarget } | null>(null)
  const pendingCard = pending && notes.find((note) => note.id === pending.id)
  const { drag, dragProps, press } = useCardDrag(allNotes, move)

  function move(note: Note, target: CardTarget) {
    if (!canEdit || !note.column_id || action.pending) return
    const data: CardMove = { backlog_id: backlog.id, from_column_id: note.column_id, ...target }
    void action.run(async () => {
      setPending({ id: note.id, target })
      try {
        await api(`/notes/${note.id}/position`, 'PUT', data)
      } finally {
        await refresh()
        setPending(null)
      }
    })
  }

  function cardActions(items: Note[], index: number, column_id: string): CardActions | undefined {
    if (!canEdit || action.pending) return
    const note = items[index]
    const relative = (anchor: Note, side: CardTarget['side']) =>
      move(note, { column_id, anchor_id: anchor.id, side })
    return {
      press: press(note),
      up: index > 0 ? () => relative(items[index - 1], 'before') : undefined,
      down: index < items.length - 1 ? () => relative(items[index + 1], 'after') : undefined,
    }
  }

  return (
    <>
      <Alert error={action.error} />
      <div className={`board${drag ? ' dragging' : ''}`} {...dragProps} aria-busy={action.pending}>
        {backlog.columns.map((column, i) => {
          const over = drag?.target?.column_id === column.id ? drag.target : null
          let items = columnCards(notes, column.id)
          if (pending && pendingCard) {
            if (pending.target.column_id === column.id)
              items = placeCard(items, pendingCard, pending.target) ?? items
            else if (pendingCard.column_id === column.id) items = items.filter((n) => n.id !== pending.id)
          }
          return (
            <section className={`lane${over ? ' over' : ''}`} key={column.id} data-column-id={column.id}>
              <div className="lane-head" data-drop={over?.anchor_id === null ? 'after' : undefined}>
                <h3 className={`lane-name lane-${i % 5}`}>
                  <i />
                  {columnName(column, t)}
                </h3>
                <span className="count">{items.length}</span>
                {canEdit && (
                  <button
                    className="icon right"
                    aria-label={t('Añadir nota', 'Add note')}
                    onClick={() => openNote({ backlog, column: column.id })}
                  >
                    <Plus />
                  </button>
                )}
              </div>
              {items.map((note, index) => (
                <NoteCard
                  key={note.id}
                  note={note}
                  moves={cardActions(items, index, column.id)}
                  moving={drag?.note.id === note.id}
                  marker={over?.anchor_id === note.id ? over.side : undefined}
                />
              ))}
              {canEdit && (
                <button className="quiet small" onClick={() => openNote({ backlog, column: column.id })}>
                  <Plus />
                  {t('Nueva nota', 'New note')}
                </button>
              )}
            </section>
          )
        })}
        {backlog.role === 'owner' && (
          <button
            className="icon"
            aria-label={t('Editar columnas', 'Edit columns')}
            title={t('Editar columnas', 'Edit columns')}
            onClick={() => openBacklog(backlog, 'columns')}
          >
            <CirclePlus />
          </button>
        )}
      </div>
      {drag?.pointer && (
        <div
          className="card-preview clip"
          aria-hidden="true"
          style={{ left: drag.pointer.x, top: drag.pointer.y }}
        >
          {drag.note.title}
        </div>
      )}
    </>
  )
}

export function NoteEditor({ target, close }: { target: EditorTarget; close: () => void }) {
  const { t } = useLocale()
  const { backlogs, captures } = useWorkspace()
  const { action, finish, archive, discard: discardNote } = useNoteActions(close)
  const { note } = target
  const source = target.capture ?? captures.find((c) => c.id === note?.capture_id)
  const original = target.capture?.text || target.capture?.transcript || ''
  const current = backlogs.find((b) => b.id === note?.backlog_id)
  const suggestion = backlogs.find((b) => b.id === note?.suggested_backlog_id && b.role !== 'reader')
  const [destination, setDestination] = useState(current?.id ?? target.backlog?.id ?? suggestion?.id ?? null)
  const backlog = backlogs.find((b) => b.id === destination)
  const [column, setColumn] = useState(note?.column_id ?? target.column ?? backlog?.columns[0]?.id)
  const [titleText, setTitleText] = useState(note?.title ?? original.split('\n')[0].slice(0, 100))
  const [contentText, setContentText] = useState(note?.content ?? original)
  const [tagsText, setTagsText] = useState(note?.tags.join(', ') ?? '')
  const [confirmed, confirm] = useState(false)
  const [discard, confirmDiscard] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  const titleRef = useRef<HTMLTextAreaElement>(null)
  const contentRef = useRef<HTMLTextAreaElement>(null)
  const readonly = current?.role === 'reader' || Boolean(note?.backlog_id && !current)
  const sharing = Boolean(backlog?.shared && backlog.id !== note?.backlog_id)
  const sharedTags = parseTags(tagsText)
  const canSave = !readonly && !action.pending && (!sharing || confirmed)

  useLayoutEffect(() => {
    fitTextarea(titleRef.current, sharing)
    fitTextarea(contentRef.current, sharing)
  }, [sharing, titleText, contentText])

  useEffect(() => {
    if (!sharing || !formRef.current) return
    let lastWidth = 0
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0
      if (width > 0 && Math.abs(width - lastWidth) > 1) {
        lastWidth = width
        fitTextarea(titleRef.current, true)
        fitTextarea(contentRef.current, true)
      }
    })
    observer.observe(formRef.current)
    return () => observer.disconnect()
  }, [sharing])

  function submit(form: HTMLFormElement) {
    if (!canSave) return
    const data = new FormData(form)
    const payload: Models['NewNote'] = {
      title: titleText.trim(),
      content: contentText.trim(),
      kind: kinds.find((k) => k === data.get('kind')) ?? 'idea',
      tags: tagsText
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean),
      backlog_id: destination,
      column_id: column ?? null,
      confirm_share: confirmed,
      archived: note?.archived ?? false,
      capture_id: source?.id,
    }
    void action.run(async () => {
      await api(note ? `/notes/${note.id}` : '/notes', note ? 'PUT' : 'POST', payload)
      await finish(t('Nota guardada', 'Note saved'))
    })
  }
  return (
    <Dialog title={note ? t('Nota', 'Note') : t('Nueva nota', 'New note')} onClose={close} wide>
      <form
        ref={formRef}
        className={`stack note-editor${sharing ? ' sharing' : ''}`}
        onSubmit={(event) => {
          event.preventDefault()
          submit(event.currentTarget)
        }}
      >
        <textarea
          ref={titleRef}
          className="note-title"
          name="title"
          aria-label={t('Título', 'Title')}
          placeholder={t('Sin título', 'Untitled')}
          rows={2}
          required
          maxLength={200}
          readOnly={readonly}
          value={titleText}
          onChange={(e) => setTitleText(e.target.value)}
        />
        <textarea
          ref={contentRef}
          className="note-content"
          name="content"
          rows={5}
          maxLength={100000}
          readOnly={readonly}
          placeholder={t('Añade detalles…', 'Add details…')}
          aria-label={t('Contenido', 'Content')}
          value={contentText}
          onChange={(e) => setContentText(e.target.value)}
        />
        <div className="pair">
          <label>
            Backlog
            <select
              value={destination ?? ''}
              disabled={readonly}
              onChange={(e) => {
                const id = Number(e.target.value) || null
                setDestination(id)
                setColumn(backlogs.find((b) => b.id === id)?.columns[0]?.id)
                confirm(false)
              }}
            >
              {(!note || note.author) && <option value="">{t('Bandeja privada', 'Private inbox')}</option>}
              {backlogs
                .filter((b) => b.role !== 'reader' || b.id === current?.id)
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title}
                    {b.shared ? ` · ${t('Compartido', 'Shared')}` : ''}
                  </option>
                ))}
            </select>
          </label>
          {backlog && (
            <label>
              {t('Estado', 'Status')}
              <select value={column} onChange={(e) => setColumn(e.target.value)} disabled={readonly}>
                {backlog.columns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {columnName(c, t)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <div className="pair">
          <label>
            {t('Tipo', 'Type')}
            <select name="kind" defaultValue={note?.kind} disabled={readonly}>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {kindLabels(t)[k]}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('Etiquetas', 'Tags')}
            <input
              readOnly={readonly}
              name="tags"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder={t('Separadas por comas', 'Comma separated')}
            />
          </label>
        </div>
        {sharing && sharedTags.length > 0 && (
          <div className="metadata share-tags" aria-label={t('Etiquetas a compartir', 'Tags to share')}>
            {sharedTags.map((item) => (
              <span className="tag" key={item}>
                #{item}
              </span>
            ))}
          </div>
        )}
        {source && (
          <details className="source" open={Boolean(target.capture?.has_audio && !original)}>
            <summary>
              <Lock size={13} />
              {t('Original privado', 'Private original')}
            </summary>
            <OriginalContent source={source} />
          </details>
        )}
        {sharing && (
          <CheckRow value={confirmed} onChange={confirm}>
            {t(
              `Compartir el título, contenido y etiquetas con los miembros de «${backlog?.title}». El original seguirá siendo privado.`,
              `Share this title, content and tags with members of “${backlog?.title}”. The original stays private.`,
            )}
          </CheckRow>
        )}
        <Alert error={action.error} />
        <div className="actions wrap">
          {!readonly && note && (
            <>
              {note.backlog_id ? (
                <button
                  type="button"
                  className="quiet small"
                  disabled={action.pending}
                  onClick={() => archive(note)}
                >
                  {note.archived ? (
                    <>
                      <ArchiveRestore />
                      {t('Restaurar', 'Restore')}
                    </>
                  ) : (
                    <>
                      <Archive />
                      {t('Archivar', 'Archive')}
                    </>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  className="quiet small danger"
                  disabled={action.pending}
                  onClick={() => {
                    if (!discard) {
                      confirmDiscard(true)
                      return
                    }
                    discardNote(note)
                  }}
                >
                  <Trash2 />
                  {discard ? t('Confirmar descarte', 'Confirm discard') : t('Descartar', 'Discard')}
                </button>
              )}
            </>
          )}
          <button className="secondary right" type="button" onClick={close}>
            {readonly ? t('Cerrar', 'Close') : t('Cancelar', 'Cancel')}
          </button>
          {!readonly && (
            <button className="primary" disabled={!canSave} type="submit">
              {sharing ? t('Compartir nota', 'Share note') : t('Guardar', 'Save')}
            </button>
          )}
        </div>
      </form>
    </Dialog>
  )
}

export function SearchDialog({ close }: { close: () => void }) {
  const { notes, backlogs, captures } = useWorkspace()
  const { t } = useLocale()
  const [query, search] = useState('')
  const results = notes.filter((n) => matches(n, query)).slice(0, 20)
  const spaces = backlogs.filter((b) => b.title.toLowerCase().includes(query.trim().toLowerCase()))
  const originals = query.trim()
    ? captures.filter((c) => (c.text || c.transcript)?.toLowerCase().includes(query.trim().toLowerCase()))
    : []
  return (
    <Dialog title={t('Buscar', 'Search')} onClose={close} wide>
      <input
        type="search"
        autoFocus
        aria-label={t('Buscar en Cavilia', 'Search Cavilia')}
        value={query}
        placeholder={t('Notas, etiquetas, backlogs y originales…', 'Notes, tags, backlogs and originals…')}
        onChange={(e) => search(e.target.value)}
      />
      <div className="search-results">
        {spaces.map((b) => (
          <BacklogLink key={b.id} backlog={b} onOpen={close} />
        ))}
        {results.map((n) => (
          <NoteRow key={n.id} note={n} onOpen={close} />
        ))}
        {originals.length > 0 && (
          <h3>
            <AudioLines size={16} /> {t('Originales', 'Originals')}
          </h3>
        )}
        {originals.slice(0, 10).map((c) => (
          <CaptureRow key={c.id} source={c} archive={c.state === 'ready'} onOpen={close} />
        ))}
        {!results.length && !spaces.length && !originals.length && (
          <div className="empty">{t('Sin resultados', 'No results')}</div>
        )}
      </div>
    </Dialog>
  )
}
