import { BlobReader, BlobWriter, ZipWriter } from '@zip.js/zip.js'
import { ApiError, type Models } from '../api/client'
import {
  audioTypes,
  decodeManifest,
  exportOptions,
  maxManifestBytes,
  maxRecordings,
  readTransfer,
  summary,
  type Manifest,
} from '../transfer'
import type { WorkspaceState } from '../workspace'

type State = Pick<WorkspaceState, 'status' | 'backlogs' | 'captures' | 'notes'> & {
  audio: Map<number, Blob>
  importedShared: Set<number>
}

const imported = new Set<string>()

export async function exportData(state: State, input: unknown) {
  const result = exportOptions.safeParse(input)
  if (!result.success) throw new ApiError('invalid_input', 422)
  const options: Models['ExportOptions'] = result.data
  const backlogs = state.backlogs
    .filter((b) => b.role === 'owner')
    .map(({ id, title, description, color, columns, saved_view, shared }) => ({
      id,
      title,
      description,
      color,
      columns,
      saved_view,
      was_shared: shared || state.importedShared.has(id),
    }))
  const owned = new Set(backlogs.map((b) => b.id))
  const recordings = new Map<string, Blob>()
  const captures: Manifest['captures'] = []
  for (const c of state.captures) {
    let audio = null
    if (options.include_audio && c.has_audio) {
      const blob = state.audio.get(c.id)
      if (!blob) throw new ApiError('transfer_missing_audio', 410)
      const mime = blob.type.split(';')[0]
      const extension = [...audioTypes].find(([, type]) => type === mime)?.[0]
      if (!extension) throw new ApiError('invalid_audio', 415)
      audio = `audio/${c.id}.${extension}`
      recordings.set(audio, blob)
    }
    if (audio || c.text || c.transcript) {
      captures.push({
        id: c.id,
        text: c.text,
        transcript: c.transcript,
        created_at: c.created_at,
        state: c.state === 'ready' ? 'ready' : 'manual',
        audio,
      })
    }
  }
  const sources = new Set(captures.map((c) => c.id))
  const notes: Manifest['notes'] = []
  for (const n of state.notes) {
    const assigned = n.backlog_id !== null && owned.has(n.backlog_id)
    if (!n.author && !(assigned && options.include_collaborators)) continue
    notes.push({
      title: n.title,
      content: n.content,
      kind: n.kind,
      tags: n.tags,
      archived: n.archived,
      reviewed: assigned && n.reviewed,
      created_at: n.created_at,
      updated_at: n.updated_at,
      backlog_id: assigned ? n.backlog_id : null,
      column_id: assigned ? n.column_id : null,
      board_position: assigned ? n.board_position : null,
      capture_id: n.author && n.capture_id && sources.has(n.capture_id) ? n.capture_id : null,
      suggested_backlog_id:
        n.author && n.suggested_backlog_id && owned.has(n.suggested_backlog_id)
          ? n.suggested_backlog_id
          : null,
    })
  }
  const data = decodeManifest({
    format: 'cavilia',
    format_version: 1,
    app_version: state.status.version,
    exported_at: new Date().toISOString(),
    options,
    backlogs,
    captures: captures.reverse(),
    notes: notes.reverse(),
  })
  const manifest = new Blob([JSON.stringify(data)])
  const total = [...recordings.values()].reduce((size, file) => size + file.size, manifest.size)
  if (
    manifest.size > maxManifestBytes ||
    recordings.size > maxRecordings ||
    total > state.status.max_transfer_bytes
  )
    throw new ApiError('transfer_too_large', 413)
  const zip = new ZipWriter(new BlobWriter('application/zip'), { useWebWorkers: false })
  await zip.add('manifest.json', new BlobReader(manifest))
  for (const [name, blob] of recordings) await zip.add(name, new BlobReader(blob), { level: 0 })
  const file = await zip.close()
  if (file.size > state.status.max_transfer_bytes) throw new ApiError('transfer_too_large', 413)
  return file
}

export async function importData(state: State, file: Blob, nextId: () => number) {
  const { data, audio } = await readTransfer(file, state.status, true)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())).join('-')
  if (imported.has(digest)) throw new ApiError('already_imported', 409)
  const backlogs = new Map<number, number>()
  const captures = new Map<number, number>()
  for (const { id, was_shared, ...board } of data.backlogs) {
    const local = nextId()
    backlogs.set(id, local)
    if (was_shared) state.importedShared.add(local)
    state.backlogs.push({ ...board, id: local, role: 'owner', shared: false })
  }
  for (const c of data.captures) {
    const id = nextId()
    captures.set(c.id, id)
    const blob = audio.get(c.id)
    if (blob) state.audio.set(id, blob)
    state.captures.unshift({
      id,
      text: c.text,
      transcript: c.transcript,
      state: c.state,
      created_at: c.created_at,
      error: null,
      has_audio: Boolean(blob),
      audio_bytes: blob?.size ?? null,
      audio_duration_ms: null,
    })
  }
  for (const n of data.notes) {
    state.notes.unshift({
      ...n,
      id: nextId(),
      author: true,
      backlog_id: n.backlog_id ? backlogs.get(n.backlog_id)! : null,
      suggested_backlog_id: n.suggested_backlog_id ? backlogs.get(n.suggested_backlog_id)! : null,
      capture_id: n.capture_id ? captures.get(n.capture_id)! : null,
    })
  }
  imported.add(digest)
  return summary(data)
}
