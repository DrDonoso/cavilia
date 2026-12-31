import type { Account, Backlog, Capture, Kind, Locale, Models, Note } from '../api/client'
import { examples } from './examples'

export function emptyQuota(): Models['QuotaView'] {
  const now = new Date()
  return {
    classification_limit_usd: null,
    transcription_limit_minutes: null,
    classification_usd: '0',
    transcription_ms: 0,
    input_tokens: 0,
    output_tokens: 0,
    cost_partial: false,
    tokens_partial: false,
    transcription_partial: false,
    classification_paused: false,
    resets_on: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString().slice(0, 10),
  }
}

export function sample(locale: Locale) {
  const t = examples[locale]
  const user: Account = {
    id: 1,
    name: 'Alex Vega',
    username: 'alex',
    locale,
    has_password: true,
    google_linked: false,
    is_admin: true,
    email: 'alex@example.org',
    ai_quota: emptyQuota(),
  }
  const people: Account[] = [
    user,
    {
      ...user,
      id: 2,
      name: 'Sam Mora',
      username: 'sam',
      is_admin: false,
      email: 'sam@example.org',
      ai_quota: {
        ...emptyQuota(),
        classification_limit_usd: '1',
        classification_usd: '0.8',
        input_tokens: 42_000,
        output_tokens: 9500,
        transcription_limit_minutes: 60,
        transcription_ms: 885_000,
        cost_partial: true,
        classification_paused: true,
      },
    },
  ]
  const columns = ['todo', 'doing', 'done'].map((id) => ({ id, name: '' }))
  const backlogs: Backlog[] = [
    {
      id: 1,
      title: t.home,
      color: 'fern',
      role: 'owner',
      shared: false,
      saved_view: null,
      columns,
      description: t.homeDescription,
    },
    {
      id: 2,
      title: t.studio,
      color: 'iris',
      role: 'owner',
      shared: true,
      saved_view: null,
      columns,
      description: t.studioDescription,
    },
    {
      id: 3,
      title: t.trips,
      color: 'ochre',
      role: 'editor',
      shared: true,
      saved_view: null,
      columns,
      description: t.tripsDescription,
    },
    {
      id: 4,
      title: t.reading,
      color: 'blue',
      role: 'owner',
      shared: false,
      saved_view: null,
      columns,
      description: t.readingDescription,
    },
  ]
  const notes: Note[] = []
  const captures: Capture[] = []
  function add(
    space: number,
    state: number,
    kind: Kind,
    title: string,
    content: string,
    tags: string[],
    review = false,
    author = true,
  ) {
    const id = notes.length + 1
    const created = new Date(Date.now() - id * 21_600_000).toISOString()
    const suggestion = state < 0
    notes.push({
      id,
      title,
      content,
      tags,
      kind,
      archived: false,
      author,
      created_at: created,
      updated_at: created,
      column_id: suggestion ? null : columns[state].id,
      board_position: null,
      capture_id: author ? id : null,
      reviewed: !review,
      backlog_id: suggestion ? null : space,
      suggested_backlog_id: suggestion ? space || null : null,
    })
    if (!author) return
    captures.push({
      id,
      created_at: created,
      text: `${title}. ${content}`,
      transcript: null,
      error: null,
      state: 'ready',
      has_audio: false,
      audio_bytes: null,
      audio_duration_ms: null,
    })
  }
  add(1, 0, 'idea', t.nook, t.nookDetails, [t.livingRoom, t.lighting], true)
  add(2, -1, 'improvement', t.inks, t.inksDetails, [t.paper, t.color], true)
  add(3, -1, 'task', t.trail, t.trailDetails, [t.hiking], true)
  add(4, 0, 'reminder', t.gardens, t.gardensDetails, [t.essay], true)
  add(0, -1, 'idea', t.market, t.marketDetails, [t.sound], true)
  add(2, 0, 'idea', t.map, t.mapDetails, [t.illustration])
  add(2, 0, 'task', t.samples, t.samplesDetails, [t.paper])
  add(2, 1, 'improvement', t.palette, t.paletteDetails, [t.color, t.design])
  add(2, 1, 'task', t.photos, t.photosDetails, [t.photo])
  add(2, 2, 'task', t.print, t.printDetails, [t.production])
  add(2, 2, 'idea', t.references, t.referencesDetails, [t.inspiration], false, false)
  add(3, 1, 'task', t.equipment, t.equipmentDetails, [t.gear])
  add(4, 2, 'task', t.atlas, '', [t.books])
  notes[notes.length - 1].archived = true
  return { user, people, backlogs, notes, captures, columns }
}
