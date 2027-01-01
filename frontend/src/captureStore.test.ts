import { describe, expect, it } from 'vitest'
import { ApiError, temporaryFailure } from './api/client'
import { nextUpload, type LocalCapture } from './captureStore'

function entry(state: LocalCapture['state'], updated: number): LocalCapture {
  return {
    userId: 1,
    id: String(updated),
    revision: 1,
    updated,
    title: 'Sample',
    bytes: 0,
    interrupted: false,
    state,
    error: null,
    retryAt: 0,
  }
}

describe('upload selection', () => {
  it('skips drafts and rejected captures and handles an interrupted upload before newer items', () => {
    const queued = entry('pending', 4)
    const interrupted = entry('sending', 3)
    const waiting = [entry('failed', 1), entry('draft', 2)]
    expect(nextUpload(waiting)).toBeUndefined()
    expect(nextUpload([queued, ...waiting, interrupted])).toBe(interrupted)
    expect(nextUpload([queued, ...waiting])).toBe(queued)
  })

  it('only retries connectivity, timeout, throttling and server failures automatically', () => {
    const retry = (status: number) => temporaryFailure(new ApiError('unavailable', status))
    expect([0, 408, 429, 503].every(retry)).toBe(true)
    expect([401, 403, 409, 410, 413, 415, 422].some(retry)).toBe(false)
    expect(temporaryFailure(new DOMException('Full', 'QuotaExceededError'))).toBe(false)
  })
})
