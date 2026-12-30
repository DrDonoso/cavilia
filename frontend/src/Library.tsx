import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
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
  ChevronDown,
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
  RotateCcw,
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
  type Column,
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
import { columnName, useLocale } from './locale'
import {
  columnCards,
  defaultView,
  filterNotes,
  placeCard,
  pruneViewColumns,
  sameView,
  sortNotes,
} from './noteOrder'
import { SwipeRow, type RowAction } from './SwipeRow'
import { Alert, CheckRow, ConfirmDelete, Dialog, useAction } from './ui'
import { useWorkspace, type EditorTarget } from './workspace'

const kindIcons = { idea: Lightbulb, task: SquareCheck, improvement: ArrowUpRight, bug: Bug, reminder: Bell }
const kinds = Object.keys(kindIcons) as Kind[]
type Mode = 'inbox' | 'all' | 'archive' | 'backlog'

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

function ViewMenu({
  label,
  icon,
  count,
  resetLabel,
  onReset,
  children,
}: {
  label: string
  icon: ReactNode
  count: number
  resetLabel: string
  onReset: () => void
  children: ReactNode
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  useLayoutEffect(() => {
    const element = menu.current
    if (!open || !element) return
    const controller = new AbortController()
    const capture = { signal: controller.signal, capture: true }
    const closeOutside = (event: Event) => {
      if (!event.composedPath().includes(element)) setOpen(false)
    }
    window.addEventListener('pointerdown', closeOutside, capture)
    window.addEventListener('click', closeOutside, capture)
    window.addEventListener('focusin', closeOutside, capture)
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        setOpen(false)
        trigger.current?.focus({ preventScroll: true })
      },
      capture,
    )
    if (matchMedia('(pointer: fine)').matches || trigger.current?.matches(':focus-visible')) {
      element.querySelector<HTMLElement>('input, select')?.focus({ preventScroll: true })
    }
    return () => controller.abort()
  }, [open])

  return (
    <div className="view-menu" ref={menu}>
      <button
        ref={trigger}
        className={`small ${open || count ? 'soft' : 'quiet'}`}
        aria-label={label}
        aria-describedby={count ? `${id}-count` : undefined}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        {icon}
        <span className="desktop">{label}</span>
        {count > 0 && (
          <span className="counter" id={`${id}-count`}>
            {count}
          </span>
        )}
      </button>
      {open && (
        <div className="context-panel view-panel" id={id} role="dialog" aria-label={label}>
          <div className="stack">
            <div className="actions wrap">
              <h3>{label}</h3>
              <button className="quiet small right" disabled={!count} onClick={onReset}>
                <RotateCcw />
                {resetLabel}
              </button>
            </div>
            {children}
          </div>
        </div>
      )}
    </div>
  )
}

type ViewOptions = { view: SavedView; change: (view: SavedView) => void }

function toggleValue<T>(selected: T[], value: T) {
  return selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value]
}

function FilterGroup({
  label,
  summary,
  children,
}: {
  label: string
  summary: string
  children: ReactNode
}) {
  return (
    <details className="filter-group" name="note-filters">
      <summary>
        <span>{label}</span>
        <span className="clip" title={summary}>
          {summary}
        </span>
        <ChevronDown size={15} />
      </summary>
      <div className="filter-choices" role="group" aria-label={label}>
        {children}
      </div>
    </details>
  )
}

function FilterOptions({
  view,
  change,
  notes,
  query,
  search,
  columns,
}: ViewOptions & {
  notes: Note[]
  query: string
  search: (query: string) => void
  columns?: Column[]
}) {
  const { t, locale } = useLocale()
  const anyOf = new Intl.ListFormat(locale, { type: 'disjunction' })
  const tags = new Set([...view.tags, ...notes.flatMap((n) => n.tags)])
  const statuses = columns?.filter((c) => view.column_ids.includes(c.id)).map((c) => columnName(c, t))
  const selectedKinds = view.kinds.map((kind) => t.kinds[kind])
  const kindSummary =
    view.kind_mode === 'include'
      ? anyOf.format(selectedKinds)
      : t.library.exceptTypes(new Intl.ListFormat(locale).format(selectedKinds))
  return (
    <>
      <input
        type="search"
        value={query}
        placeholder={t.library.searchHint}
        aria-label={t.library.search}
        onChange={(e) => search(e.target.value)}
      />
      <div className="filter-groups">
        {columns && (
          <FilterGroup
            label={t.note.status}
            summary={statuses?.length ? anyOf.format(statuses) : t.library.allStatuses}
          >
            {columns.map((column, i) => (
              <CheckRow
                key={column.id}
                value={view.column_ids.includes(column.id)}
                onChange={() => change({ ...view, column_ids: toggleValue(view.column_ids, column.id) })}
              >
                <span className={laneClass(i)}>{columnName(column, t)}</span>
              </CheckRow>
            ))}
          </FilterGroup>
        )}
        <FilterGroup label={t.note.type} summary={view.kinds.length ? kindSummary : t.library.allTypes}>
          <div className="filter-mode">
            {(['include', 'exclude'] as const).map((mode) => (
              <button
                key={mode}
                aria-pressed={view.kind_mode === mode}
                onClick={() => change({ ...view, kind_mode: mode })}
              >
                {t.library[mode]}
              </button>
            ))}
          </div>
          {kinds.map((kind) => {
            const Icon = kindIcons[kind]
            return (
              <CheckRow
                key={kind}
                value={view.kinds.includes(kind)}
                onChange={() => change({ ...view, kinds: toggleValue(view.kinds, kind) })}
              >
                <Icon size={15} />
                {t.kinds[kind]}
              </CheckRow>
            )
          })}
        </FilterGroup>
        <FilterGroup
          label={t.note.tags}
          summary={anyOf.format(view.tags.map((tag) => `#${tag}`)) || t.library.allTags}
        >
          <small>{tags.size ? t.library.anyTag : t.library.noTags}</small>
          {[...tags].sort().map((tag) => (
            <CheckRow
              key={tag}
              value={view.tags.includes(tag)}
              onChange={() => change({ ...view, tags: toggleValue(view.tags, tag) })}
            >
              #{tag}
            </CheckRow>
          ))}
        </FilterGroup>
      </div>
    </>
  )
}

function SortOptions({ view, change }: ViewOptions) {
  const { t } = useLocale()
  const options: [SavedView['sort_by'], string][] = [
    ['created_at', t.sort.created],
    ['updated_at', t.sort.updated],
    ['title', t.note.title],
    ['kind', t.note.type],
    ['column_id', t.note.status],
    ['tags', t.note.tags],
    ['reviewed', t.sort.reviewStatus],
    ['content', t.note.content],
  ]
  return (
    <>
      <label>
        {t.sort.by}
        <select
          value={view.sort_by}
          onChange={(e) => change({ ...view, sort_by: options[e.target.selectedIndex][0] })}
        >
          {options.map(([field, label]) => (
            <option key={field} value={field}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t.sort.direction}
        <select
          value={view.direction}
          onChange={(e) => change({ ...view, direction: e.target.value === 'asc' ? 'asc' : 'desc' })}
        >
          <option value="asc">{t.sort.ascending}</option>
          <option value="desc">{t.sort.descending}</option>
        </select>
      </label>
    </>
  )
}

export function Library({ mode, backlog }: { mode: Mode; backlog?: Backlog }) {
  const { t, locale } = useLocale()
  const { user, notes, captures, openBacklog, openNote, refresh, notify } = useWorkspace()
  const navigate = useNavigate()
  const leaveAction = useAction()
  const [leavingId, setLeavingId] = useState<number | null>(null)
  const saved = backlog?.saved_view
  const columns = backlog?.columns
  const [draft, setView] = useState<SavedView | null>(null)
  useLayoutEffect(() => {
    if (columns) setView((current) => current && pruneViewColumns(current, columns))
  }, [columns])
  const view = draft ?? saved ?? defaultView
  const { board, sort_by, direction } = view
  const sorted = sort_by !== defaultView.sort_by || direction !== defaultView.direction
  const unchanged = Boolean(saved && sameView(view, saved))
  const saveLabel = unchanged ? t.library.savedView : t.library.saveView
  const viewAction = useAction()
  const [deletingView, confirmDeleteView] = useState(false)
  const [query, setQuery] = useState('')
  const inbox = mode === 'inbox'
  const leaving = Boolean(backlog && leavingId === backlog.id)
  const titles = {
    inbox: t.library.inbox,
    all: t.nav.allNotes,
    archive: t.nav.archive,
    backlog: backlog?.title,
  }
  const relevant = notes.filter((n) => {
    if (mode === 'archive') return n.archived
    if (n.archived) return false
    if (inbox) return !n.reviewed
    return !backlog || n.backlog_id === backlog.id
  })
  const matching = filterNotes(relevant, query, view)
  const visible = backlog && !board && sorted ? sortNotes(matching, view, backlog.columns, locale) : matching
  const raw =
    inbox && !view.kinds.length && !view.tags.length
      ? captures.filter(
          (c) =>
            c.state !== 'ready' &&
            (c.text || c.transcript || t.capture.voiceNote)
              .toLowerCase()
              .includes(query.trim().toLowerCase()),
        )
      : []
  const groups = [view.column_ids, view.kinds, view.tags, query.trim()]
  const filterCount = groups.filter((group) => group.length > 0).length
  const filtered = filterCount > 0
  function clear() {
    setView({ ...defaultView, board, sort_by, direction })
    setQuery('')
  }
  function saveView(space: Backlog, next: SavedView | null) {
    void viewAction.run(async () => {
      try {
        await api(`/backlogs/${space.id}/view`, next ? 'PUT' : 'DELETE', next ?? undefined)
      } finally {
        await refresh()
      }
      if (!next) {
        confirmDeleteView(false)
        setQuery('')
      }
      setView((current) => (current === draft ? null : current))
      notify(next ? t.library.viewSaved : t.library.viewDeleted)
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
              {t.backlog.share}
            </button>
            <button className="icon" aria-label={t.backlog.settings} onClick={() => openBacklog(backlog)}>
              <Settings2 />
            </button>
          </div>
        )}
        {backlog && backlog.role !== 'owner' && (
          <div className="actions">
            <span className="tag">
              <UsersRound size={14} />
              {backlog.role === 'editor' ? t.backlog.editor : t.backlog.reader}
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
                  notify(t.backlog.left)
                })
              }}
            >
              <LogOut size={15} />
              {leaving ? t.backlog.confirmLeave : t.backlog.leave}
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
              {t.library.list}
            </button>
            <button aria-pressed={board} onClick={() => setView({ ...view, board: true })}>
              <Columns3 />
              {t.library.board}
            </button>
          </div>
        ) : (
          <h2>
            {inbox ? t.library.toReview : mode === 'all' ? t.library.notes : t.library.archivedNotes}{' '}
            <span className="count">{raw.length + visible.length}</span>
          </h2>
        )}
        <div className={backlog ? 'actions view-tools' : 'actions'}>
          <ViewMenu
            label={t.library.filter}
            icon={<ListFilter />}
            count={filterCount}
            resetLabel={t.library.clearFilters}
            onReset={clear}
          >
            <FilterOptions
              view={view}
              change={setView}
              notes={relevant}
              query={query}
              search={setQuery}
              columns={columns}
            />
          </ViewMenu>
          {backlog && !board && (
            <ViewMenu
              label={t.library.sort}
              icon={<ArrowUpDown />}
              count={sorted ? 1 : 0}
              resetLabel={t.sort.reset}
              onReset={() =>
                setView({ ...view, sort_by: defaultView.sort_by, direction: defaultView.direction })
              }
            >
              <SortOptions view={view} change={setView} />
            </ViewMenu>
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
                  title={t.library.deleteView}
                  aria-label={t.library.deleteView}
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
              aria-label={t.note.label}
              onClick={() => openNote({ backlog })}
            >
              <Plus />
              <span>{t.note.label}</span>
            </button>
          )}
        </div>
      </div>
      {deletingView && backlog ? (
        <ConfirmDelete
          title={t.library.deleteView}
          item={backlog.title}
          action={viewAction}
          onClose={() => confirmDeleteView(false)}
          onConfirm={() => saveView(backlog, null)}
        >
          <p>{t.library.deleteViewWarning}</p>
        </ConfirmDelete>
      ) : (
        <Alert error={viewAction.error} />
      )}
      {board && backlog ? (
        <Board backlog={backlog} notes={visible} columnIds={view.column_ids} />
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
                {filtered ? t.library.noResults : inbox ? t.library.caughtUp : t.library.noNotes}
              </strong>
              {filtered ? (
                <button className="quiet small" onClick={clear}>
                  {t.library.clearFilters}
                </button>
              ) : (
                inbox && <p>{t.library.captureHint}</p>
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
      await finish(note.archived ? t.note.restored : t.note.archived)
    })
  }
  function discard(note: Note) {
    void action.run(async () => {
      await api(`/notes/${note.id}`, 'DELETE')
      await finish(t.note.discarded)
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
          label: t.note.markReviewed,
          releaseLabel: t.swipe.markReviewed,
          icon: <Check />,
          tone: 'positive',
          onClick: () =>
            action.run(async () => {
              await api(`/notes/${note.id}/review`, 'POST')
              await refresh()
            }),
        }
      : undefined
  const canFile = backlog ? backlog.role !== 'reader' : proposal && note.archived
  const filing: RowAction | undefined = canFile
    ? {
        label: note.archived ? t.note.restore : t.note.archive,
        releaseLabel: note.archived ? t.swipe.restore : t.swipe.archive,
        icon: note.archived ? <ArchiveRestore /> : <Archive />,
        tone: note.archived ? 'positive' : 'archive',
        onClick: () => archive(note),
      }
    : undefined
  const removal: RowAction | undefined = proposal
    ? {
        label: t.note.discard,
        releaseLabel: t.swipe.remove,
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
      <ActionMenu menu={menu} label={t.note.actions}>
        <button onClick={open}>
          <NotebookPen />
          {t.note.open}
        </button>
        {moves && (
          <>
            <button onClick={moves.up} disabled={action.pending || !moves.up}>
              <ArrowUp />
              {t.common.moveUp}
            </button>
            <button onClick={moves.down} disabled={action.pending || !moves.down}>
              <ArrowDown />
              {t.common.moveDown}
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
          title={t.note.discardProposal}
          item={note.title}
          action={action}
          onClose={() => confirm(false)}
          onConfirm={() => discard(note)}
        >
          <p>{t.note.discardWarning}</p>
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

function laneClass(index: number) {
  return `lane-name lane-${index % 5}`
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
  const columnIndex = space?.columns.findIndex((c) => c.id === note.column_id) ?? -1
  const Icon = kindIcons[note.kind]
  const menu = useNoteMenu(note, onOpen)
  const edit: RowAction | undefined =
    !note.backlog_id && !note.archived
      ? {
          label: t.note.review,
          releaseLabel: t.swipe.review,
          icon: <NotebookPen />,
          tone: 'edit',
          onClick: menu.open,
        }
      : undefined
  return (
    <article className="note-row">
      <SwipeRow
        swipeRight={note.archived ? menu.filing : (menu.review ?? edit)}
        swipeLeft={note.archived ? undefined : (menu.removal ?? menu.filing)}
        disabled={menu.disabled}
      >
        <button className="row-title" {...menu.trigger} onClick={menu.open}>
          <span className={`row-icon ${note.kind}`} title={t.kinds[note.kind]}>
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
                    {t.note.unassigned}
                  </span>
                ))}
              {inBacklog && space && columnIndex >= 0 && (
                <span className={laneClass(columnIndex)}>{columnName(space.columns[columnIndex], t)}</span>
              )}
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

function Board({ backlog, notes, columnIds }: { backlog: Backlog; notes: Note[]; columnIds: string[] }) {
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
          if (columnIds.length && !columnIds.includes(column.id)) return null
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
                <h3 className={laneClass(i)}>{columnName(column, t)}</h3>
                <span className="count">{items.length}</span>
                {canEdit && (
                  <button
                    className="icon right"
                    aria-label={t.note.add}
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
                  {t.note.new}
                </button>
              )}
            </section>
          )
        })}
        {backlog.role === 'owner' && (
          <button
            className="icon"
            aria-label={t.backlog.editColumns}
            title={t.backlog.editColumns}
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
      await finish(t.note.saved)
    })
  }
  return (
    <Dialog title={note ? t.note.label : t.note.new} onClose={close} wide>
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
          aria-label={t.note.title}
          placeholder={t.note.untitled}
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
          placeholder={t.note.detailsHint}
          aria-label={t.note.content}
          value={contentText}
          onChange={(e) => setContentText(e.target.value)}
        />
        <div className="pair">
          <label>
            {t.common.backlog}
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
              {(!note || note.author) && <option value="">{t.note.privateInbox}</option>}
              {backlogs
                .filter((b) => b.role !== 'reader' || b.id === current?.id)
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title}
                    {b.shared ? ` · ${t.backlog.shared}` : ''}
                  </option>
                ))}
            </select>
          </label>
          {backlog && (
            <label>
              {t.note.status}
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
            {t.note.type}
            <select name="kind" defaultValue={note?.kind} disabled={readonly}>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {t.kinds[k]}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t.note.tags}
            <input
              readOnly={readonly}
              name="tags"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder={t.note.tagsHint}
            />
          </label>
        </div>
        {sharing && sharedTags.length > 0 && (
          <div className="metadata share-tags" aria-label={t.note.tagsToShare}>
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
              {t.note.privateOriginal}
            </summary>
            <OriginalContent source={source} />
          </details>
        )}
        {sharing && backlog && (
          <CheckRow value={confirmed} onChange={confirm}>
            {t.note.confirmShare(backlog.title)}
          </CheckRow>
        )}
        <Alert error={action.error} />
        <div className="actions wrap">
          {!readonly && note && (
            <>
              {note.backlog_id || note.archived ? (
                <button
                  type="button"
                  className="quiet small"
                  disabled={action.pending}
                  onClick={() => archive(note)}
                >
                  {note.archived ? (
                    <>
                      <ArchiveRestore />
                      {t.note.restore}
                    </>
                  ) : (
                    <>
                      <Archive />
                      {t.note.archive}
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
                  {discard ? t.note.confirmDiscard : t.note.discard}
                </button>
              )}
            </>
          )}
          <button className="secondary right" type="button" onClick={close}>
            {readonly ? t.common.close : t.common.cancel}
          </button>
          {!readonly && (
            <button className="primary" disabled={!canSave} type="submit">
              {sharing ? t.note.share : t.common.save}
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
  const results = filterNotes(notes, query).slice(0, 20)
  const spaces = backlogs.filter((b) => b.title.toLowerCase().includes(query.trim().toLowerCase()))
  const originals = query.trim()
    ? captures.filter((c) => (c.text || c.transcript)?.toLowerCase().includes(query.trim().toLowerCase()))
    : []
  return (
    <Dialog title={t.common.search} onClose={close} wide>
      <input
        type="search"
        autoFocus
        aria-label={t.library.searchAll}
        value={query}
        placeholder={t.library.searchAllHint}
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
            <AudioLines size={16} /> {t.nav.originals}
          </h3>
        )}
        {originals.slice(0, 10).map((c) => (
          <CaptureRow key={c.id} source={c} archive={c.state === 'ready'} onOpen={close} />
        ))}
        {!results.length && !spaces.length && !originals.length && (
          <div className="empty">{t.library.noResults}</div>
        )}
      </div>
    </Dialog>
  )
}
