import { delay, http, HttpResponse } from 'msw'
import { setupWorker } from 'msw/browser'
import {
  ApiError,
  type Backlog,
  type Capture,
  type CardMove,
  type Models,
  type Note,
  type SavedView,
  type Status,
} from '../api/client'
import { browserLocale } from '../locale'
import { columnCards, placeCard, pruneViewColumns } from '../noteOrder'
import { newsFor } from '../whatsNew/notes'
import { examples } from './examples'
import { emptyQuota, sample } from './sample'

const { user, people, backlogs, notes, captures, columns } = sample(browserLocale())
const status: Status = {
  initialized: true,
  user,
  onboarding_pending: false,
  google: 'disabled',
  smtp: 'ready',
  transcription: 'ready',
  classification: 'ready',
  max_audio_bytes: 25_000_000,
  max_transfer_bytes: 1_000_000_000,
  version: '20261229',
}
const audio = new Map<number, Blob>()
const importedShared = new Set<number>()
const sent = new Map<string, Capture>()
const invitations: Models['InviteView'][] = []
const resetLinks = new Map<number, { token: string; expires: number }>()
const members = new Map<number, Models['Collaborator'][]>([
  [2, [{ id: 2, username: 'sam', name: 'Sam Mora', role: 'editor' }]],
])
const seen = { seen: newsFor(true).map((n) => n.id) }
let serial = 100
const ok = () => new HttpResponse(null, { status: 204 })
const fail = (detail: string, status = 400) => HttpResponse.json({ detail }, { status })

function createNote(input: Models['NewNote']): Note {
  const { title, content, kind, backlog_id, tags, archived, capture_id, column_id } = input
  const space = backlogs.find((b) => b.id === backlog_id)
  const time = new Date().toISOString()
  const note: Note = {
    id: ++serial,
    title,
    content,
    kind,
    tags,
    backlog_id,
    capture_id: capture_id ?? null,
    column_id: space ? (column_id ?? space.columns[0].id) : null,
    board_position: null,
    archived,
    created_at: time,
    updated_at: time,
    author: true,
    reviewed: Boolean(space),
    suggested_backlog_id: null,
  }
  notes.unshift(note)
  return note
}

async function capture(request: Request, isText: boolean, requestId: string) {
  const account = request.headers.get('X-Cavilia-Account')
  if (account !== null && Number(account) !== user.id) return fail('account_changed', 409)
  const text: Models['TextCapture'] | undefined = isText ? await request.json() : undefined
  const blob = isText ? null : await request.blob()
  const key = text?.request_id || requestId
  const previous = sent.get(key)
  if (previous)
    return captures.includes(previous) ? HttpResponse.json(previous) : fail('capture_deleted', 410)
  const source: Capture = {
    id: ++serial,
    created_at: new Date().toISOString(),
    text: text?.text ?? null,
    state: blob ? 'queued' : 'ready',
    has_audio: Boolean(blob),
    audio_bytes: blob?.size ?? null,
    audio_duration_ms: blob ? 12_500 : null,
    transcript: null,
    error: null,
  }
  captures.unshift(source)
  sent.set(key, source)
  if (blob) audio.set(source.id, blob)
  return processCapture(source)
}

function quotaError(source: Capture) {
  const q = user.ai_quota
  if (source.text || source.transcript) {
    if (q.classification_paused) return 'classification_paused'
    if (q.classification_limit_usd !== null) {
      const limit = Number(q.classification_limit_usd)
      if (limit === 0) return 'classification_disabled'
      if (Number(q.classification_usd) >= limit) return 'classification_quota_exceeded'
    }
  } else if (q.transcription_limit_minutes !== null) {
    if (q.transcription_limit_minutes === 0) return 'transcription_disabled'
    if (source.audio_duration_ms === null) return 'transcription_duration_unknown'
    if (q.transcription_ms + source.audio_duration_ms > q.transcription_limit_minutes * 60_000)
      return 'transcription_quota_exceeded'
  }
  return null
}

function processCapture(source: Capture) {
  const value = source.text || source.transcript
  source.error = quotaError(source)
  if (source.error) {
    source.state = 'manual'
  } else if (value) {
    const q = user.ai_quota
    q.input_tokens += 1200
    q.output_tokens += 150
    q.classification_usd = (Number(q.classification_usd) + 0.0035).toFixed(10)
    organize(source, value)
    source.state = 'ready'
  } else {
    source.state = 'queued'
    void processAudio(source, examples[user.locale].transcript)
  }
  return HttpResponse.json(source)
}

async function processAudio(source: Capture, value: string) {
  await delay(1000)
  if (!source.has_audio) return
  source.error = quotaError(source)
  if (source.error) {
    source.state = 'manual'
    return
  }
  user.ai_quota.transcription_ms += source.audio_duration_ms ?? 0
  source.state = 'processing'
  await delay(2500)
  if (!source.has_audio) return
  source.transcript = value
  await delay(2500)
  if (!source.has_audio) return
  processCapture(source)
}

function organize(source: Capture, value: string) {
  for (const part of value
    .split(/[\n;]+/)
    .map((s) => s.trim())
    .filter(Boolean)) {
    const candidates = backlogs.filter(
      (b) => b.role === 'owner' && part.toLowerCase().includes(b.title.toLowerCase()),
    )
    const choice = candidates.length === 1 ? candidates[0] : null
    const suggest = choice && (choice.shared || importedShared.has(choice.id))
    const note = createNote({
      title: part.slice(0, 90),
      content: part,
      kind: 'idea',
      tags: part.match(/#[\p{L}\d_-]+/gu)?.map((tag) => tag.slice(1)) ?? [],
      backlog_id: choice && !suggest ? choice.id : null,
      capture_id: source.id,
      archived: false,
      confirm_share: false,
    })
    note.reviewed = false
    if (choice && suggest) note.suggested_backlog_id = choice.id
  }
}

function deleteContent(source: Capture, part?: string) {
  if (part && (source.state === 'queued' || source.state === 'processing')) return fail('processing', 409)
  if (part === 'audio' && !source.has_audio) return fail('not_found', 404)
  if (part === 'transcript' && !source.transcript) return fail('not_found', 404)
  if (!part || part === 'audio') {
    source.has_audio = false
    source.audio_bytes = null
    source.audio_duration_ms = null
    audio.delete(source.id)
  }
  if (!part || part === 'transcript') {
    source.transcript = null
    source.error = null
    if (source.state === 'failed') source.state = 'manual'
  }
  if (!part) source.text = null
  if (!source.has_audio && !source.text && !source.transcript) {
    captures.splice(captures.indexOf(source), 1)
    for (const note of notes) if (note.capture_id === source.id) note.capture_id = null
  }
  return ok()
}

async function orderBacklogs(request: Request) {
  const { ids }: Models['BacklogOrder'] = await request.json()
  if (!Array.isArray(ids) || ids.some((id) => !Number.isInteger(id) || id <= 0))
    return fail('invalid_input', 422)
  const positions = new Map(ids.map((id, index) => [id, index]))
  if (positions.size !== ids.length) return fail('invalid_input', 422)
  if (ids.length !== backlogs.length || backlogs.some((b) => !positions.has(b.id)))
    return fail('backlogs_changed', 409)
  backlogs.sort((a, b) => positions.get(a.id)! - positions.get(b.id)!)
  return ok()
}

async function moveCard(request: Request, note: Note) {
  const move: CardMove = await request.json()
  const space = backlogs.find((b) => b.id === move.backlog_id)
  if (!space || space.role === 'reader') return fail('not_found', 404)
  if (!space.columns.some((c) => c.id === move.column_id)) return fail('invalid_column', 409)
  if (note.backlog_id !== space.id || note.archived || note.column_id !== move.from_column_id)
    return fail('board_changed', 409)
  const active = notes.filter((n) => n.backlog_id === space.id && !n.archived)
  const cards = columnCards(active, move.column_id)
  const next = placeCard(cards, note, move)
  if (!next) return fail('board_changed', 409)
  if (next.every((card, i) => card === cards[i])) return ok()
  if (note.column_id !== move.column_id) {
    note.column_id = move.column_id
    note.updated_at = new Date().toISOString()
    note.reviewed = true
  }
  next.forEach((card, i) => {
    card.board_position = i
  })
  return ok()
}

function removeBacklog(space: Backlog) {
  backlogs.splice(backlogs.indexOf(space), 1)
  const deleting = space.role === 'owner'
  if (deleting) {
    members.delete(space.id)
    for (const invite of invitations) {
      invite.grants = invite.grants.filter((grant) => grant.backlog_id !== space.id)
    }
  }
  for (let i = notes.length - 1; i >= 0; i--) {
    const note = notes[i]
    if (note.suggested_backlog_id === space.id) note.suggested_backlog_id = null
    if (note.backlog_id !== space.id) continue
    if (deleting && note.author) {
      note.backlog_id = null
      note.column_id = null
      note.board_position = null
      note.reviewed = false
    } else notes.splice(i, 1)
  }
  return ok()
}

async function backlogApi(request: Request, id: number, sub: string, target: string) {
  const space = backlogs.find((b) => b.id === id)
  if (request.method === 'GET' && !id) return HttpResponse.json(backlogs)
  if (request.method === 'POST') {
    const data: Models['BacklogInput'] = await request.json()
    const added: Backlog = { ...data, id: ++serial, shared: false, role: 'owner', columns, saved_view: null }
    backlogs.push(added)
    return HttpResponse.json(added)
  }
  if (request.method === 'DELETE' && !sub) {
    if (!space || space.role !== 'owner') return fail('not_found', 404)
    return removeBacklog(space)
  }
  if (request.method === 'DELETE' && sub === 'members' && space && space.role !== 'owner') {
    if (Number(target) !== user.id) return fail('forbidden')
    return removeBacklog(space)
  }
  if (space && sub === 'view') {
    if (request.method === 'DELETE') space.saved_view = null
    else if (request.method === 'PUT') {
      const { board, sort_by, direction, kinds, kind_mode, tags, column_ids }: SavedView =
        await request.json()
      if (column_ids.some((id) => !space.columns.some((column) => column.id === id)))
        return fail('invalid_column', 409)
      space.saved_view = { board, sort_by, direction, kinds, kind_mode, tags, column_ids }
    } else return fail('not_found', 404)
    return ok()
  }
  if (!space || space.role !== 'owner') return fail('forbidden')
  if (!sub) {
    const data: Models['BacklogInput'] = await request.json()
    Object.assign(space, data)
    return HttpResponse.json(space)
  }
  if (sub === 'columns') {
    const data: Models['BoardInput'] = await request.json()
    for (const note of notes.filter((n) => n.backlog_id === id)) {
      if (!data.columns.some((c) => c.id === note.column_id)) {
        if (!data.move_to) return fail('column_in_use')
        note.column_id = data.move_to
        note.board_position = null
        note.updated_at = new Date().toISOString()
      }
    }
    space.columns = data.columns
    if (space.saved_view) space.saved_view = pruneViewColumns(space.saved_view, space.columns)
    return HttpResponse.json(space)
  }
  const group = members.get(id) ?? []
  if (request.method === 'GET') return HttpResponse.json(group)
  if (request.method === 'DELETE') {
    members.set(
      id,
      group.filter((m) => m.id !== Number(target)),
    )
    return ok()
  }
  const data: Models['MemberInput'] = await request.json()
  const person = people.find((p) => p.username === data.username)
  if (!person) return fail('user_unknown')
  if (person.id === user.id) return fail('already_owner')
  if (!space.shared && !data.confirm_share) return fail('confirm_share')
  space.shared = true
  const member = { username: person.username, name: person.name, id: person.id, role: data.role }
  members.set(id, [...group.filter((p) => p.id !== person.id), member])
  return HttpResponse.json(member)
}

async function adminApi(request: Request, sub: string, id: number, part: string, action: string) {
  if (!user.is_admin) return fail('forbidden', 403)
  if (sub === 'users') {
    if (part === 'password-reset' && request.method === 'POST') {
      const person = people.find((p) => p.id === id)
      if (!person) return fail('not_found', 404)
      if (!person.has_password || (status.smtp === 'ready' && person.email))
        return fail('manual_reset_unavailable', 409)
      const token = crypto.randomUUID()
      resetLinks.set(id, { token, expires: Date.now() + 30 * 60_000 })
      return HttpResponse.json({ url: `${location.origin}/reset-password#${token}` })
    }
    if (part === 'ai-quota') {
      const person = people.find((p) => p.id === id)
      if (!person) return fail('not_found', 404)
      if (request.method === 'POST' && action === 'resume') {
        person.ai_quota.classification_paused = false
      } else if (request.method === 'PUT' && !action) {
        const data: Models['QuotaLimits'] = await request.json()
        const usd = data.classification_limit_usd
        const minutes = data.transcription_limit_minutes
        if (
          (usd !== null && !/^\d{1,10}(\.\d{1,10})?$/.test(String(usd))) ||
          (minutes !== null && (!Number.isInteger(minutes) || minutes < 0 || minutes > 2_147_483_647))
        )
          return fail('invalid_input', 422)
        person.ai_quota.classification_limit_usd = usd === null ? null : String(usd)
        person.ai_quota.transcription_limit_minutes = minutes
      } else return fail('not_found', 404)
      return HttpResponse.json(person)
    }
    if (request.method === 'GET') return HttpResponse.json(people)
    const { username, name, locale }: Models['AccountInput'] = await request.json()
    if (people.some((p) => p.username === username)) return fail('account_exists')
    const account = {
      ...user,
      id: ++serial,
      name: name || username,
      username,
      locale,
      is_admin: false,
      email: null,
      ai_quota: emptyQuota(),
    }
    people.push(account)
    return HttpResponse.json(account)
  }
  if (request.method === 'GET') return HttpResponse.json(invitations)
  if (request.method === 'DELETE') {
    const index = invitations.findIndex((i) => i.id === id)
    if (index >= 0) invitations.splice(index, 1)
    return ok()
  }
  const expires_at = new Date(Date.now() + 7 * 86400000).toISOString()
  if (id) {
    const invite = invitations.find((i) => i.id === id)
    if (!invite) return fail('not_found')
    invite.expires_at = expires_at
    return HttpResponse.json(invite)
  }
  const { email, grants = [], locale }: Models['InviteInput'] = await request.json()
  if (invitations.some((i) => i.email === email)) return fail('invitation_exists')
  const invite = { id: ++serial, email, grants, locale, expires_at, sent: true }
  for (const b of backlogs) if (grants.some((g) => g.backlog_id === b.id)) b.shared = true
  invitations.push(invite)
  return HttpResponse.json(invite)
}

// A single catch-all keeps even unsupported API calls inside this tab.
export const worker = setupWorker(
  http.all('/api/*', async ({ request }) => {
    const [area, key, sub, target, action] = new URL(request.url).pathname.slice(5).split('/')
    const method = request.method
    const today = new Date().toISOString().slice(0, 10)
    for (const person of people) {
      const q = person.ai_quota
      if (today >= q.resets_on) {
        person.ai_quota = {
          ...emptyQuota(),
          classification_limit_usd: q.classification_limit_usd,
          transcription_limit_minutes: q.transcription_limit_minutes,
          classification_paused: q.classification_paused,
        }
      }
    }
    if (area === 'backlogs' && key === 'order' && method === 'PUT') return orderBacklogs(request)
    const id = Number(key)
    if (area === 'auth') {
      if (key === 'status') return HttpResponse.json(status)
      if (key === 'logout') return ok()
      // The demo has no credentials or external mail. Never persist submitted passwords.
      if (key === 'password' && !sub && method === 'PUT') return HttpResponse.json(user)
      if (key === 'password' && sub === 'forgot' && method === 'POST')
        return status.smtp === 'ready' ? ok() : fail('smtp_unavailable', 409)
      if (key === 'password' && sub === 'reset' && method === 'POST') {
        const body = await request.json()
        if (!body || typeof body !== 'object' || !('token' in body)) return fail('invalid_input', 422)
        for (const [userId, link] of resetLinks) {
          if (link.token === body.token && link.expires > Date.now()) {
            resetLinks.delete(userId)
            return ok()
          }
        }
        return fail('invalid_account_link')
      }
      if (key === 'email' && method === 'POST') {
        if (sub === 'verify') return fail('invalid_account_link')
        if (status.smtp !== 'ready') return fail('smtp_unavailable', 409)
        return user.email ? fail('account_exists', 409) : ok()
      }
      if (key === 'profile') {
        user.locale = ((await request.json()) as Models['Profile']).locale
        return HttpResponse.json(user)
      }
    }
    if (area === 'onboarding' && key === 'start' && method === 'POST') {
      const pending = status.onboarding_pending
      status.onboarding_pending = false
      return HttpResponse.json(pending)
    }
    if (area === 'version') return HttpResponse.json({ state: 'current', latest: status.version })
    if (area === 'whats-new') return HttpResponse.json(seen)
    if (area === 'data' && method === 'POST') {
      const { exportData, importData } = await import('./transfer')
      const state = { status, backlogs, notes, captures, audio, importedShared }
      try {
        if (key === 'export') {
          const file = await exportData(state, await request.json())
          return new HttpResponse(file, { headers: { 'Content-Type': 'application/zip' } })
        }
        if (key === 'import')
          return HttpResponse.json(await importData(state, await request.blob(), () => ++serial))
      } catch (error) {
        if (error instanceof ApiError) return fail(error.code, error.status)
        throw error
      }
    }
    if (area === 'admin') return adminApi(request, key, Number(sub), target, action)
    if (area === 'backlogs') return backlogApi(request, id, sub, target)
    if (area === 'captures') {
      if (!key) return HttpResponse.json(captures)
      if (key === 'text' || key === 'audio') return capture(request, key === 'text', sub)
      const source = captures.find((c) => c.id === id)
      if (!source) return fail('not_found', 404)
      if (method === 'DELETE' && (!sub || sub === 'audio' || sub === 'transcript'))
        return deleteContent(source, sub)
      if (method === 'POST' && (sub === 'dismiss' || sub === 'retry')) {
        if (source.state !== 'manual' && source.state !== 'failed') return fail('processing', 409)
        if (sub === 'retry') {
          const reason = quotaError(source)
          return reason ? fail(reason, 409) : processCapture(source)
        }
        source.state = 'ready'
        source.error = null
        return ok()
      }
      if (method === 'GET' && sub === 'audio') {
        const blob = audio.get(id)
        if (blob) return new HttpResponse(blob, { headers: { 'Content-Type': blob.type } })
        return fail('not_found', 404)
      }
    }
    if (area === 'notes') {
      if (method === 'GET') return HttpResponse.json(notes)
      if (!id && method === 'POST') {
        const input = (await request.json()) as Models['NewNote']
        if (input.capture_id != null) {
          const source = captures.find((c) => c.id === input.capture_id)
          if (!source) return fail('not_found', 404)
          if (source.state === 'queued' || source.state === 'processing') return fail('processing', 409)
          source.state = 'ready'
          source.error = null
        }
        return HttpResponse.json(createNote(input))
      }
      const note = notes.find((n) => n.id === id)
      if (!note) return fail('not_found')
      if (sub === 'position' && method === 'PUT') return moveCard(request, note)
      if (sub === 'review') {
        note.reviewed = true
        return ok()
      }
      if (method === 'DELETE') {
        notes.splice(notes.indexOf(note), 1)
        return ok()
      }
      const data = (await request.json()) as Models['NoteInput']
      if (
        backlogs.some((b) => b.id === data.backlog_id && b.shared) &&
        data.backlog_id !== note.backlog_id &&
        !data.confirm_share
      )
        return fail('confirm_share')
      if (
        data.backlog_id !== note.backlog_id ||
        data.column_id !== note.column_id ||
        data.archived !== note.archived
      )
        note.board_position = null
      Object.assign(note, data, {
        reviewed: Boolean(data.backlog_id),
        suggested_backlog_id: null,
        updated_at: new Date().toISOString(),
      })
      return HttpResponse.json(note)
    }
    return fail('not_found')
  }),
)
