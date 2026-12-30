import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

const password = crypto.randomUUID()
const readerPassword = crypto.randomUUID()

test.describe.configure({ mode: 'serial' })

test('first run, capture retry, manual filing, recording and local sign-in', async ({ page }) => {
  await page.goto('/')
  await page.getByPlaceholder('Your name').fill('Review User')
  await page.getByPlaceholder('your.username').fill('review')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.locator('[name=password]').fill(password)
  await page.locator('[name=confirm]').fill(password)
  await page.getByRole('button', { name: 'Create account' }).click()
  const guide = page.getByRole('dialog', { name: 'Getting started' })
  await expect(guide.getByRole('button', { name: 'Send capture' })).toBeFocused()
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(guide.getByRole('button', { name: 'Organize' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(guide.getByText('Home (example)')).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('status')).toContainText('Practice complete')
  for (const area of ['captures', 'notes', 'backlogs']) {
    expect(await (await page.request.get(`/api/${area}`)).json()).toEqual([])
  }
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible()
  await expect(guide).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Version .*Local build/ })).toBeVisible()
  await page.getByRole('button', { name: 'New backlog', exact: true }).click()
  await page.getByLabel('Backlog name').fill('Workshop')
  await page.getByRole('dialog').getByRole('button', { name: 'Create backlog' }).click()
  await expect(page.getByRole('heading', { name: 'Workshop' })).toBeVisible()
  await page.getByRole('link', { name: 'Inbox' }).click()
  const input = page.getByRole('textbox', { name: 'Write an idea' })
  await page.evaluate(() => Object.defineProperty(crypto, 'randomUUID', { value: undefined }))
  await input.fill('Bring notebooks')
  await page.route('**/api/captures/text', (route) => route.abort(), { times: 1 })
  await page.getByRole('button', { name: 'Send capture' }).click()
  await expect(page.getByRole('alert')).toContainText('Unable to reach')
  await expect(input).toHaveValue('Bring notebooks')
  await page.getByRole('button', { name: 'Send capture' }).click()
  await page.getByRole('button', { name: 'Organize', exact: true }).click()
  await page.getByRole('combobox', { name: 'Backlog' }).selectOption({ label: 'Workshop' })
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('You’re all caught up')).toBeVisible()
  await page.getByRole('button', { name: 'Record', exact: true }).click()
  await expect(page.locator('.record-preview strong')).toHaveText(/0:0[1-9]/)
  const meter = page.locator('.capture-info')
  await expect(meter).toHaveText(/^[1-9][\d.]* (B|KB|MB) of 25 MB$/)
  const initial = await meter.innerText()
  await expect(meter).not.toHaveText(initial)
  await page.getByRole('button', { name: 'Stop' }).click()
  await expect(page.locator('.record-preview audio')).toBeVisible()
  const [size] = (await meter.innerText()).split(' of ')
  await page.getByRole('button', { name: 'Send capture' }).click()
  await expect(page.getByText('Voice note')).toBeVisible()
  await expect(page.locator('.capture-row')).toContainText(size)
  const originals = await (await page.request.get('/api/captures')).json()
  expect(originals[0].audio_duration_ms).toBeGreaterThan(0)
  await expect(page.locator('.capture-row').getByRole('status')).toHaveCount(0)
  await page.getByText('Voice note').click({ button: 'right' })
  await page.getByRole('button', { name: 'Remove from inbox' }).click()
  await expect(page.getByText('You’re all caught up')).toBeVisible()
  await page.getByRole('link', { name: 'Originals' }).click()
  await page.getByText('Voice note').click()
  await page.locator('audio').evaluate(async (audio: HTMLAudioElement) => {
    await audio.play()
  })
  await page.route('**/api/captures/*', (route) => route.abort(), { times: 1 })
  await page.getByRole('button', { name: 'Delete original' }).click()
  const deletion = page.getByRole('dialog', { name: 'Delete original' })
  await deletion.getByRole('button', { name: 'Delete original' }).click()
  await expect(deletion.getByRole('alert')).toContainText('Unable to reach')
  await deletion.getByRole('button', { name: 'Delete original' }).click()
  await expect(page.getByText('Voice note')).toHaveCount(0)
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.route('**/api/version', (route) =>
    route.fulfill({ json: { state: 'outdated', latest: '20261229.02' } }),
  )
  await page.locator('[name=username]').fill('review')
  await page.locator('[name=password]').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  const outdated = page.getByRole('button', { name: /Version .*Available: 20261229\.02/ })
  await expect(outdated.locator('.version-dot')).toHaveCSS('background-color', 'rgb(229, 122, 21)')
  await page.getByRole('link', { name: 'Workshop' }).click()
  await expect(page.getByText('Bring notebooks')).toBeVisible()
  await page.getByRole('link', { name: 'Administration' }).click()
  await expect(page.getByRole('button', { name: 'Invite' })).toBeDisabled()
  await page.getByRole('button', { name: 'Add user' }).click()
  await page.locator('[name=username]').fill('reader')
  await page.locator('[name=password]').fill(readerPassword)
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByText('@reader')).toBeVisible()
  await page.getByRole('button', { name: 'Edit quotas for @reader' }).click()
  await page.getByRole('textbox', { name: /Classification \(USD/ }).fill('0.05')
  await page.getByRole('spinbutton', { name: /Transcription/ }).fill('20')
  await page.getByRole('button', { name: 'Save quotas' }).click()
  await expect(page.getByRole('article', { name: '@reader' })).toContainText('0.00 USD / 0.05 USD')
  await page.getByRole('link', { name: 'Workshop' }).click()
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  await page.getByRole('textbox', { name: 'Username' }).fill('reader')
  const add = page.getByRole('button', { name: 'Add', exact: true })
  await expect(add).toBeDisabled()
  await page.getByRole('checkbox').check()
  await add.click()
  await expect(page.getByText('@reader')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.locator('[name=username]').fill('reader')
  await page.locator('[name=password]').fill(readerPassword)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await guide.getByRole('button', { name: 'Skip' }).click()
  await page.reload()
  await expect(page.getByText('Bring notebooks')).toBeVisible()
  await expect(guide).toHaveCount(0)
  await page.getByRole('link', { name: 'Settings' }).click()
  await expect(page.getByRole('link', { name: 'Administration' })).toHaveCount(0)
  await expect(page.locator('.quota-summary')).toContainText('0.00 USD / 0.05 USD')
  await expect(page.locator('.quota-summary')).toContainText('0 min / 20 min')
  await page.getByRole('link', { name: /Workshop/ }).click()
  await expect(page.getByRole('button', { name: 'Share', exact: true })).toHaveCount(0)
  await page.getByText('Bring notebooks').click({ button: 'right' })
  const menu = page.getByRole('dialog', { name: 'Note actions' })
  await expect(menu.getByRole('button', { name: 'Archive' })).toHaveCount(0)
  await expect(menu.getByRole('button', { name: 'Mark reviewed' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByText('Bring notebooks').click()
  await expect(page.getByRole('textbox', { name: 'Title' })).not.toBeEditable()
  await expect(page.getByText('Private original')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByRole('link', { name: 'Originals' }).click()
  await expect(page.getByText('Your captures will appear here.')).toBeVisible()
})

test('a failed guide request leaves the inbox usable and replay retries it', async ({ page }) => {
  const headers = { 'X-Cavilia': '1' }
  const account = { username: 'practice', password: crypto.randomUUID() }
  await page.request.post('/api/auth/login', { headers, data: { username: 'review', password } })
  const created = await page.request.post('/api/admin/users', { headers, data: account })
  expect(created.status()).toBe(201)
  await page.request.post('/api/auth/login', { headers, data: account })
  await page.route('**/api/onboarding/start', (route) => route.abort(), { times: 1 })
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('Replay guide')
  await expect(page.getByRole('textbox', { name: 'Write an idea' })).toBeEditable()
  await page.getByRole('link', { name: 'Settings' }).click()
  const retry = page.waitForResponse('**/api/onboarding/start')
  await page.getByRole('button', { name: 'Replay guide' }).click()
  expect(await (await retry).json()).toBe(true)
  await page.getByRole('button', { name: 'Skip' }).click()
  expect((await (await page.request.get('/api/auth/status')).json()).onboarding_pending).toBe(false)
})

test('a rejected drop restores the previous order and a saved order survives reload', async ({ page }) => {
  const headers = { 'X-Cavilia': '1' }
  const login = await page.request.post('/api/auth/login', { headers, data: { username: 'review', password } })
  expect(login.status()).toBe(200)
  const create = await page.request.post('/api/backlogs', { headers, data: { title: 'Reading' } })
  expect(create.status()).toBe(201)
  await page.goto('/')
  const links = page.getByRole('navigation').locator('.backlog-row .nav-link')
  await expect(links).toHaveText(['Workshop', 'Reading'])
  await page.route(
    '**/api/backlogs/order',
    (route) => route.fulfill({ status: 409, json: { detail: 'backlogs_changed' } }),
    { times: 1 },
  )
  await links.last().dragTo(links.first())
  await expect(page.getByRole('alert')).toContainText('Your backlog list has changed')
  await expect(links).toHaveText(['Workshop', 'Reading'])

  const saved = page.waitForResponse('**/api/backlogs/order')
  await links.last().dragTo(links.first())
  expect((await saved).status()).toBe(204)
  await page.reload()
  await expect(links).toHaveText(['Reading', 'Workshop'])
})

test('saved views are private but card positions survive reload for all members', async ({ page }) => {
  const headers = { 'X-Cavilia': '1' }
  const login = await page.request.post('/api/auth/login', { headers, data: { username: 'review', password } })
  expect(login.status()).toBe(200)
  await page.goto('/')
  await page.getByRole('link', { name: /Workshop/ }).click()
  await page.getByRole('button', { name: 'Note', exact: true }).click()
  await page.getByRole('textbox', { name: 'Title' }).fill('Test the projector')
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Share note' }).click()
  const board = page.getByRole('button', { name: 'Board', exact: true })
  await board.click()
  await page.getByRole('button', { name: 'Save view' }).click()
  await expect(page.getByRole('button', { name: 'Saved view', exact: true })).toBeDisabled()
  const todo = page.locator('.lane').first()
  const cards = todo.locator('.card')
  const titles = todo.locator('.card-title')
  const initial = ['Test the projector', 'Bring notebooks']
  await expect(titles).toHaveText(initial)
  await page.route(
    '**/api/notes/*/position',
    (route) => route.fulfill({ status: 409, json: { detail: 'board_changed' } }),
    { times: 1 },
  )
  await cards.last().dragTo(cards.first())
  await expect(page.getByRole('alert')).toContainText('The board has changed')
  await expect(titles).toHaveText(initial)
  const saved = page.waitForResponse('**/api/notes/*/position')
  await cards.last().dragTo(cards.first())
  expect((await saved).status()).toBe(204)
  await page.reload()
  await expect(board).toHaveAttribute('aria-pressed', 'true')
  const order = ['Bring notebooks', 'Test the projector']
  await expect(titles).toHaveText(order)

  const reader = await page.request.post('/api/auth/login', {
    headers,
    data: { username: 'reader', password: readerPassword },
  })
  expect(reader.status()).toBe(200)
  await page.reload()
  await expect(board).toHaveAttribute('aria-pressed', 'false')
  await board.click()
  await expect(titles).toHaveText(order)
  await cards.first().press('Shift+F10')
  const menu = page.getByRole('dialog', { name: 'Note actions' })
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('button', { name: /Move (up|down)/ })).toHaveCount(0)
})

test('every supported audio format can be sent and played back', async ({ request }) => {
  const headers = { 'X-Cavilia': '1' }
  const login = await request.post('/api/auth/login', {
    headers,
    data: { username: 'review', password },
  })
  expect(login.status()).toBe(200)
  for (const [extension, type] of Object.entries({
    m4a: 'audio/mp4',
    webm: 'audio/webm',
    wav: 'audio/wav',
    mp3: 'audio/mpeg',
    ogg: 'audio/ogg',
    flac: 'audio/flac',
  })) {
    const data = readFileSync(new URL(`audio/sample.${extension}`, import.meta.url))
    const sent = await request.post(`/api/captures/audio/${crypto.randomUUID()}`, { headers, data })
    expect(sent.status(), extension).toBe(201)
    const { id, audio_duration_ms } = await sent.json()
    expect(audio_duration_ms, extension).toBeGreaterThan(0)
    const played = await request.get(`/api/captures/${id}/audio`)
    expect(played.headers()['content-type']).toBe(type)
    expect(await played.body()).toEqual(data)
  }
})
