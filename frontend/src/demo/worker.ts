import { delay, http, HttpResponse } from 'msw'
import { setupWorker } from 'msw/browser'
import type { Backlog, Capture, Models, Note, Status } from '../api/client'
import { browserLocale, translate } from '../locale'
import { newsFor } from '../whatsNew/notes'
import { sample } from './sample'

const { user, people, backlogs, notes, captures, columns } = sample(browserLocale())
const status: Status = {
  initialized: true,
  user,
  google: 'disabled',
  smtp: 'ready',
  transcription: 'ready',
  classification: 'ready',
  max_audio_bytes: 25_000_000,
  version: '20261229',
}
const audio = new Map<number, Blob>()
const sent = new Map<string, Capture>()
const invitations: Models['InviteView'][] = []
const members = new Map<number, Models['Collaborator'][]>([
  [2, [{ id: 2, username: 'sam', name: 'Sam Mora', role: 'editor' }]],
])
const seen = { seen: newsFor(true).map((n) => n.id) }
let serial = 100
const ok = () => new HttpResponse(null, { status: 204 })
const fail = (detail: string) => HttpResponse.json({ detail }, { status: 400 })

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
  const t = translate(user.locale)
  const text: Models['TextCapture'] | undefined = isText ? await request.json() : undefined
  const blob = isText ? null : await request.blob()
  const key = text?.request_id || requestId
  if (sent.has(key)) return HttpResponse.json(sent.get(key))
  const value = text?.text ?? t('Explorar nuevas ideas para el estudio', 'Explore new ideas for the studio')
  const source: Capture = {
    id: ++serial,
    created_at: new Date().toISOString(),
    text: isText ? value : null,
    state: blob ? 'queued' : 'ready',
    has_audio: Boolean(blob),
    audio_bytes: blob?.size ?? null,
    transcript: null,
    error: null,
  }
  captures.unshift(source)
  sent.set(key, source)
  if (blob) {
    audio.set(source.id, blob)
    void processAudio(source, value)
  } else {
    organize(source, value)
  }
  return HttpResponse.json(source)
}

async function processAudio(source: Capture, value: string) {
  await delay(1000)
  if (!source.has_audio) return
  source.state = 'processing'
  await delay(2500)
  if (!source.has_audio) return
  source.transcript = value
  await delay(2500)
  organize(source, value)
  source.state = 'ready'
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
    const note = createNote({
      title: part.slice(0, 90),
      content: part,
      kind: 'idea',
      tags: part.match(/#[\p{L}\d_-]+/gu)?.map((tag) => tag.slice(1)) ?? [],
      backlog_id: choice && !choice.shared ? choice.id : null,
      capture_id: source.id,
      archived: false,
      confirm_share: false,
    })
    note.reviewed = false
    if (choice?.shared) note.suggested_backlog_id = choice.id
  }
}

async function backlogApi(request: Request, id: number, sub: string, target: string) {
  const space = backlogs.find((b) => b.id === id)
  if (request.method === 'GET' && !id) return HttpResponse.json(backlogs)
  if (request.method === 'POST') {
    const data: Models['BacklogInput'] = await request.json()
    const added: Backlog = { ...data, id: ++serial, shared: false, role: 'owner', columns }
    backlogs.push(added)
    return HttpResponse.json(added)
  }
  if (request.method === 'DELETE' && sub === 'members' && space && space.role !== 'owner') {
    if (Number(target) !== user.id) return fail('forbidden')
    backlogs.splice(backlogs.indexOf(space), 1)
    for (let i = notes.length - 1; i >= 0; i--) {
      if (notes[i].backlog_id === id) notes.splice(i, 1)
      else if (notes[i].suggested_backlog_id === id) notes[i].suggested_backlog_id = null
    }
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
      }
    }
    space.columns = data.columns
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

async function adminApi(request: Request, sub: string, id: number) {
  if (sub === 'users') {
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
    const [area, key, sub, target] = new URL(request.url).pathname.slice(5).split('/')
    const method = request.method
    const id = Number(key)
    if (area === 'auth') {
      if (key === 'status') return HttpResponse.json(status)
      if (key === 'logout') return ok()
      if (key === 'profile') {
        user.locale = ((await request.json()) as Models['Profile']).locale
        return HttpResponse.json(user)
      }
    }
    if (area === 'version') return HttpResponse.json({ state: 'current', latest: status.version })
    if (area === 'whats-new') return HttpResponse.json(seen)
    if (area === 'admin') return adminApi(request, key, Number(sub))
    if (area === 'backlogs') return backlogApi(request, id, sub, target)
    if (area === 'captures') {
      if (!key) return HttpResponse.json(captures)
      if (key === 'text' || key === 'audio') return capture(request, key === 'text', sub)
      const source = captures.find((c) => c.id === id)
      if (!source) return fail('not_found')
      if (sub === 'audio') {
        if (method === 'DELETE') {
          source.has_audio = false
          source.audio_bytes = null
          if (!source.transcript) source.state = 'ready'
          audio.delete(id)
          return ok()
        }
        const blob = audio.get(id)
        if (blob) return new HttpResponse(blob, { headers: { 'Content-Type': blob.type } })
      }
    }
    if (area === 'notes') {
      if (method === 'GET') return HttpResponse.json(notes)
      if (!id && method === 'POST')
        return HttpResponse.json(createNote((await request.json()) as Models['NewNote']))
      const note = notes.find((n) => n.id === id)
      if (!note) return fail('not_found')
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
      Object.assign(note, data, { reviewed: Boolean(data.backlog_id), suggested_backlog_id: null })
      return HttpResponse.json(note)
    }
    return fail('not_found')
  }),
)
