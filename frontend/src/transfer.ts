import { BlobReader, BlobWriter, TextWriter, ZipReader, type FileEntry } from '@zip.js/zip.js'
import * as z from 'zod/mini'
import { ApiError, backlogColors, type Models, type Status } from './api/client'

export const maxManifestBytes = 32_000_000
export const maxRecordings = 10_000

const key = z.int32().check(z.positive())
const kind = z.enum(['idea', 'task', 'improvement', 'bug', 'reminder'])
const time = z.iso.datetime({ offset: true })
const tags = z.array(z.string().check(z.maxLength(60)))
const columnId = z.string().check(z.regex(/^[a-zA-Z0-9_-]{1,64}$/))
const savedView = z.strictObject({
  board: z.boolean(),
  sort_by: z.enum(['created_at', 'updated_at', 'title', 'kind', 'column_id', 'tags', 'reviewed', 'content']),
  direction: z.enum(['asc', 'desc']),
  kinds: z.array(kind),
  kind_mode: z.enum(['include', 'exclude']),
  tags,
  column_ids: z.array(columnId),
})
const backlog = z.strictObject({
  id: key,
  title: z.string().check(z.minLength(1), z.maxLength(80)),
  description: z.string().check(z.maxLength(1000)),
  color: z.enum(backlogColors),
  columns: z.array(z.strictObject({ id: columnId, name: z.string() })).check(z.minLength(1), z.maxLength(50)),
  was_shared: z.boolean(),
  saved_view: z.nullable(savedView),
})
const original = z.nullable(z.string().check(z.minLength(1), z.maxLength(100_000)))
const capture = z.strictObject({
  id: key,
  text: original,
  transcript: original,
  audio: z.nullable(z.string()),
  created_at: time,
  state: z.enum(['manual', 'ready']),
})
const note = z.strictObject({
  title: z.string().check(z.minLength(1), z.maxLength(200)),
  content: z.string().check(z.maxLength(100_000)),
  kind,
  tags,
  created_at: time,
  updated_at: time,
  archived: z.boolean(),
  reviewed: z.boolean(),
  backlog_id: z.nullable(key),
  suggested_backlog_id: z.nullable(key),
  column_id: z.nullable(columnId),
  board_position: z.nullable(z.int32().check(z.nonnegative())),
  capture_id: z.nullable(key),
})
const header = z.object({ format: z.literal('cavilia'), format_version: key })
export const exportOptions = z.strictObject({
  include_audio: z._default(z.boolean(), true),
  include_collaborators: z._default(z.boolean(), false),
})
const v1 = z.strictObject({
  format: z.literal('cavilia'),
  format_version: z.literal(1),
  exported_at: time,
  app_version: z.string(),
  options: exportOptions,
  backlogs: z.array(backlog),
  captures: z.array(capture),
  notes: z.array(note),
})
export type Manifest = z.infer<typeof v1>
export const audioTypes = new Map([
  ['m4a', 'audio/mp4'],
  ['webm', 'audio/webm'],
  ['wav', 'audio/wav'],
  ['mp3', 'audio/mpeg'],
  ['ogg', 'audio/ogg'],
  ['flac', 'audio/flac'],
])

function invalid(): never {
  throw new ApiError('invalid_transfer', 422)
}

export function decodeManifest(value: unknown): Manifest {
  const info = header.safeParse(value)
  if (!info.success) invalid()
  if (info.data.format_version > 1) throw new ApiError('newer_transfer', 422)
  const result = v1.safeParse(value)
  if (!result.success) invalid()
  const data = result.data
  const boards = new Map<number, Set<string>>()
  for (const b of data.backlogs) {
    const columns = new Set(b.columns.map((c) => c.id))
    if (boards.has(b.id) || columns.size !== b.columns.length) invalid()
    if (b.saved_view?.column_ids.some((id) => !columns.has(id))) invalid()
    boards.set(b.id, columns)
  }
  const sources = new Set(data.captures.map((c) => c.id))
  if (sources.size !== data.captures.length) invalid()
  for (const n of data.notes) {
    if (n.capture_id !== null && !sources.has(n.capture_id)) invalid()
    if (n.backlog_id === null) {
      if (n.column_id !== null || n.board_position !== null || n.reviewed) invalid()
      if (n.suggested_backlog_id !== null && !boards.has(n.suggested_backlog_id)) invalid()
    } else if (
      !n.column_id ||
      !boards.get(n.backlog_id)?.has(n.column_id) ||
      n.suggested_backlog_id !== null ||
      (n.archived && n.board_position !== null)
    ) {
      invalid()
    }
  }
  return data
}

export function summary(data: Manifest): Models['ImportSummary'] {
  return {
    backlogs: data.backlogs.length,
    notes: data.notes.length,
    captures: data.captures.length,
    recordings: data.captures.filter((c) => c.audio !== null).length,
  }
}

// Preview only reads the directory and manifest. Only the backend-free demo needs the audio blobs.
export async function readTransfer(file: Blob, limits: Status, readAudio = false) {
  if (file.size > limits.max_transfer_bytes) throw new ApiError('transfer_too_large', 413)
  const reader = new ZipReader(new BlobReader(file), {
    useWebWorkers: false,
    strictness: 'strict',
    checkCrc32: true,
    checkOverlappingEntry: true,
  })
  try {
    const files = new Map<string, FileEntry>()
    let size = 0
    for await (const entry of reader.getEntriesGenerator()) {
      if (entry.directory || entry.encrypted || entry.symlink || ![0, 8].includes(entry.compressionMethod))
        invalid()
      size += entry.uncompressedSize
      if (size > limits.max_transfer_bytes || files.size > maxRecordings)
        throw new ApiError('transfer_too_large', 413)
      files.set(entry.filename, entry)
    }
    const entry = files.get('manifest.json')
    if (!entry) invalid()
    if (entry.uncompressedSize > maxManifestBytes) throw new ApiError('transfer_too_large', 413)
    const data = decodeManifest(JSON.parse(await entry.getData(new TextWriter())))
    const audio = new Map<number, Blob>()
    files.delete('manifest.json')
    for (const c of data.captures) {
      if (Boolean(c.text) === Boolean(c.transcript || c.audio)) invalid()
      if (c.audio === null) continue
      const recording = files.get(c.audio)
      const ext = c.audio.split('.').pop()
      const type = ext && audioTypes.get(ext)
      if (!recording || !data.options.include_audio || !type || c.audio !== `audio/${c.id}.${ext}`) invalid()
      if (recording.uncompressedSize > limits.max_audio_bytes) throw new ApiError('audio_too_large', 413)
      if (readAudio) audio.set(c.id, await recording.getData(new BlobWriter(type)))
      files.delete(c.audio)
    }
    if (files.size) invalid()
    return { data, audio }
  } catch (error) {
    if (error instanceof ApiError) throw error
    // ZIP and JSON errors may contain private filenames or text.
    invalid()
  } finally {
    await reader.close()
  }
}
