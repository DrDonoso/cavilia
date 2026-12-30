import { expect, test } from '@playwright/test'

test('audio shows its size and each processing stage before creating a single note', async ({ page }) => {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles({
    name: 'studio.wav',
    mimeType: 'audio/wav',
    buffer: Buffer.alloc(123_450),
  })
  await expect(page.getByText('123.45 KB of 25 MB')).toBeVisible()
  await page.getByRole('button', { name: 'Send capture' }).click()
  const audio = page.locator('.capture-row').filter({ hasText: '123.45 KB' })
  const stage = audio.getByRole('status')
  await expect(stage).toHaveText('Queued')
  await expect(stage).toHaveCSS('color', 'rgb(100, 99, 107)')
  await expect(stage).toHaveText('Transcribing…')
  await expect(stage).toHaveCSS('color', 'rgb(36, 92, 158)')
  await expect(stage).toHaveText('Processing…')
  await expect(stage).toHaveCSS('color', 'rgb(96, 75, 193)')
  const title = 'Explore new ideas for the studio'
  await expect(audio).toContainText(title)
  await expect(page.locator('.note-row').getByText(title)).toHaveCount(1)
  await expect(audio).toHaveCount(0)

  await page.getByRole('link', { name: 'Originals' }).click()
  await expect(audio).toBeVisible()
  await expect(stage).toHaveCount(0)
  await audio.getByText(title).click()
  await audio.getByRole('button', { name: 'Delete audio' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete audio' }).click()
  await expect(audio).toHaveCount(0)
  await expect(page.locator('.capture-row strong').filter({ hasText: title })).toBeVisible()
})

test('a transcript can be removed separately before deleting the remaining original', async ({ page }) => {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles({
    name: 'capture.wav',
    mimeType: 'audio/wav',
    buffer: Buffer.from('demo recording'),
  })
  await page.getByRole('button', { name: 'Send capture' }).click()
  const transcript = 'Explore new ideas for the studio'
  await expect(page.locator('.note-row').getByText(transcript)).toBeVisible({ timeout: 12_000 })
  await page.getByRole('link', { name: 'Originals' }).click()
  const row = page.locator('.capture-row').first()
  await row.getByText(transcript).click({ button: 'right' })
  const menu = page.getByRole('dialog', { name: 'Original actions' })
  await expect(menu.getByRole('button', { name: 'Delete audio' })).toBeVisible()
  await menu.getByRole('button', { name: 'Delete transcript' }).click()
  const confirm = page.getByRole('dialog', { name: 'Delete transcript' })
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  await row.getByText(transcript).click()
  await row.getByRole('button', { name: 'Delete transcript' }).click()
  await confirm.getByRole('button', { name: 'Delete transcript' }).click()
  await expect(row.getByText('Voice note')).toBeVisible()
  await expect(row.locator('audio')).toBeVisible()
  await expect(page.getByText(transcript)).toHaveCount(0)
  await row.locator('.row-title').press('Shift+F10')
  await menu.getByRole('button', { name: 'Delete original' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete original' }).click()
  await expect(page.getByText('Voice note')).toHaveCount(0)
  await page.getByRole('link', { name: 'Inbox' }).click()
  await page.getByText(transcript).click()
  await expect(page.getByRole('textbox', { name: 'Content' })).toHaveValue(transcript)
  await expect(page.getByText('Private original')).toHaveCount(0)
})

test('search keeps its query and notes when deleting a text original', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('A reading nook by the window')).toBeVisible()
  await page.keyboard.press('Control+k')
  const search = page.getByRole('searchbox')
  await search.fill('reading nook')
  const original = page.locator('.search-results .capture-row .row-title')
  await original.click({ button: 'right' })
  await expect(page.getByRole('dialog', { name: 'Original actions' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(original).toBeFocused()
  await original.press('Shift+F10')
  await page.getByRole('button', { name: 'Delete original' }).click()
  await page
    .getByRole('dialog', { name: 'Delete original' })
    .getByRole('button', { name: 'Delete original' })
    .click()
  await expect(original).toHaveCount(0)
  await expect(search).toHaveValue('reading nook')
  await expect(page.locator('.search-results .note-row')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await page.getByRole('link', { name: 'Originals' }).click()
  await expect(page.getByText(/A reading nook/)).toHaveCount(0)
})

test('dragging with a mouse does not reveal or trigger touch actions', async ({ page }) => {
  await page.goto('/')
  const row = page.locator('.note-row').first()
  await expect(row.getByRole('button', { name: 'Mark reviewed' })).toBeVisible()
  const { x, y } = await row.evaluate((el) => el.getBoundingClientRect())
  await page.mouse.move(x + 50, y + 30)
  await page.mouse.down()
  await page.mouse.move(x + 340, y + 30, { steps: 5 })
  await expect(row.locator('.swipe-action')).toHaveCount(0)
  await page.mouse.up()
  await expect(row).toContainText('A reading nook by the window')
})

test('sorting a filtered list and explicitly saving the view leaves searches transient', async ({ page }) => {
  await page.goto('/b/2')
  const titles = page.locator('.note-row strong')
  await expect(titles.first()).toHaveText('Illustrated neighborhood map')
  const sort = page.getByRole('button', { name: 'Sort', exact: true })
  await sort.click()
  const field = page.getByRole('combobox', { name: 'Sort by' })
  await field.selectOption('title')
  await expect(titles.first()).toHaveText('Refine the collection palette')
  await page.getByRole('combobox', { name: 'Direction' }).selectOption('asc')
  await page.getByRole('button', { name: 'Filter', exact: true }).click()
  await page.getByRole('combobox', { name: 'Type' }).selectOption('task')
  await expect(titles).toHaveText(['Book the print studio', 'Order paper samples', 'Photograph the process'])
  await page.getByRole('combobox', { name: 'Tag' }).selectOption('photo')
  const search = page.getByRole('searchbox')
  await search.fill('not part of the view')
  await expect(titles).toHaveCount(0)
  const board = page.getByRole('button', { name: 'Board', exact: true })
  await board.click()
  await expect(sort).toHaveCount(0)
  const save = page.waitForRequest('**/api/backlogs/2/view')
  await page.getByRole('button', { name: 'Save view' }).click()
  expect((await save).postDataJSON()).toEqual({
    board: true,
    sort_by: 'title',
    direction: 'asc',
    kind: 'task',
    tag: 'photo',
  })
  await expect(page.getByRole('button', { name: 'Saved view', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await page.getByRole('link', { name: 'All notes' }).click()
  await expect(sort).toHaveCount(0)
  await page.getByRole('link', { name: /Design studio/ }).click()
  await expect(board).toHaveAttribute('aria-pressed', 'true')
  await expect(search).toHaveValue('')
  await expect(page.locator('.card-title')).toHaveText(['Photograph the process'])
  await page.getByRole('button', { name: 'List', exact: true }).click()
  await sort.click()
  await expect(field).toHaveValue('title')
  await expect(page.getByRole('combobox', { name: 'Direction' })).toHaveValue('asc')
  await page.getByRole('button', { name: 'Delete saved view' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete saved view' }).click()
  await expect(titles).toHaveCount(6)
  await expect(titles.first()).toHaveText('Illustrated neighborhood map')
})

test('card drops use visible neighbors and the menu works without dragging', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 950 })
  await page.goto('/b/2')
  await page.getByRole('button', { name: 'Board', exact: true }).click()
  const board = page.locator('.board')
  const todo = board.locator('.lane').first()
  const cards = todo.locator('.card')
  const titles = todo.locator('.card-title')
  const map = 'Illustrated neighborhood map'
  const paper = 'Order paper samples'
  const collection = 'Reference collection'
  let writes = 0
  page.on('request', (request) => {
    if (request.url().endsWith('/position')) writes++
  })
  await expect(titles).toHaveText([map, paper])
  const point = await cards.first().evaluate((item) => {
    const rect = item.getBoundingClientRect()
    return { x: rect.left + 30, y: rect.top + 15 }
  })
  await cards.last().hover()
  await page.mouse.down()
  await page.mouse.move(point.x, point.y, { steps: 4 })
  await expect(cards.first()).toHaveAttribute('data-drop', 'before')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(board.locator('[data-drop], .moving')).toHaveCount(0)
  await cards.first().dragTo(cards.first(), { targetPosition: { x: 25, y: 15 } })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(titles).toHaveText([map, paper])
  expect(writes).toBe(0)

  await cards.last().dragTo(cards.first())
  await expect(titles).toHaveText([paper, map])
  await expect(board).toHaveAttribute('aria-busy', 'false')
  await cards.first().press('Shift+F10')
  const menu = page.getByRole('dialog', { name: 'Note actions' })
  await expect(menu.getByRole('button', { name: 'Move up' })).toBeDisabled()
  await menu.getByRole('button', { name: 'Move down' }).press('Enter')
  await expect(titles).toHaveText([map, paper])
  await expect(board).toHaveAttribute('aria-busy', 'false')

  await page.getByText(collection).dragTo(cards.last())
  await expect(titles).toHaveText([map, paper, collection])
  await expect(board).toHaveAttribute('aria-busy', 'false')
  await page.getByRole('button', { name: 'Filter', exact: true }).click()
  await page.getByRole('combobox', { name: 'Type' }).selectOption('idea')
  await expect(titles).toHaveText([map, collection])
  await cards.last().dragTo(cards.first())
  await expect(titles).toHaveText([collection, map])
  await expect(board).toHaveAttribute('aria-busy', 'false')
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(titles).toHaveText([collection, map, paper])
  expect(writes).toBe(4)
  await page.getByRole('button', { name: 'List', exact: true }).click()
  await expect(page.locator('.note-row strong').first()).toHaveText(map)
})

test('note actions follow review and archive state across lists and board cards', async ({ page }) => {
  await page.goto('/')
  const title = page.getByText('A reading nook by the window')
  await title.click({ button: 'right' })
  const menu = page.getByRole('dialog', { name: 'Note actions' })
  await menu.getByRole('button', { name: 'Mark reviewed' }).click()
  await expect(title).toHaveCount(0)
  await page.getByText('Try natural inks for the covers').click({ button: 'right' })
  await expect(menu.getByRole('button', { name: 'Archive' })).toHaveCount(0)
  await menu.getByRole('button', { name: 'Discard' }).click()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByText('Try natural inks for the covers')).toBeVisible()
  await page.getByRole('link', { name: 'Home', exact: true }).click()
  await page.getByRole('button', { name: 'Board', exact: true }).click()
  await title.dragTo(page.locator('.lane').nth(1))
  await expect(page.locator('.lane').nth(1)).toContainText('A reading nook')
  await title.click({ button: 'right' })
  await expect(menu.getByRole('button', { name: 'Mark reviewed' })).toHaveCount(0)
  await menu.getByRole('button', { name: 'Archive' }).click()
  await expect(title).toHaveCount(0)
  await page.getByRole('link', { name: 'Archive' }).click()
  await title.click({ button: 'right' })
  await menu.getByRole('button', { name: 'Restore' }).click()
  await expect(title).toHaveCount(0)
})

test('dragging a shared backlog previews the order and only saves on drop', async ({ page }) => {
  await page.goto('/b/1')
  const nav = page.getByRole('navigation')
  const links = nav.locator('.backlog-row .nav-link')
  const initial = ['Home', 'Design studio', 'Weekend trips', 'Reading list']
  const reordered = ['Weekend trips', 'Home', 'Design studio', 'Reading list']
  await expect(links).toHaveText(initial)
  const target = await links.first().evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return { x: rect.left + 40, y: rect.top + rect.height / 2 }
  })
  let writes = 0
  page.on('request', (request) => {
    if (request.url().endsWith('/api/backlogs/order')) writes++
  })

  async function drag() {
    await nav.getByRole('link', { name: /Weekend trips/ }).hover()
    await page.mouse.down()
    await expect(nav.locator('.moving')).toHaveText('Weekend trips')
    await page.mouse.move(target.x, target.y, { steps: 5 })
    await expect(links).toHaveText(reordered)
    expect(writes).toBe(0)
  }

  await drag()
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(links).toHaveText(initial)
  await drag()
  await page.mouse.up()
  await expect(nav.locator('.moving')).toHaveCount(0)
  await expect(page).toHaveURL('/b/1')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.keyboard.press('Control+k')
  await expect(page.locator('.search-results .backlog-row .nav-link')).toHaveText(reordered)
  expect(writes).toBe(1)
})

test('right-click edits a backlog in place without changing its description or the current view', async ({
  page,
}) => {
  await page.goto('/b/1')
  const home = page.getByRole('link', { name: 'Home', exact: true })
  await home.click({ button: 'right' })
  const menu = page.getByRole('dialog', { name: 'Edit Home' })
  const name = menu.getByRole('textbox', { name: 'Backlog name' })
  await expect(name).toBeFocused()
  await expect(name).toHaveValue('Home')
  await expect(menu.getByRole('button', { name: 'Green' })).toHaveAttribute('aria-pressed', 'true')
  await name.fill('  Garden  ')
  await menu.getByRole('button', { name: 'Blue' }).click()
  await menu.getByRole('button', { name: 'Save' }).click()
  const garden = page.getByRole('link', { name: 'Garden', exact: true })
  await expect(garden).toHaveAttribute('aria-current', 'page')
  await expect(garden.locator('.space-dot')).toHaveClass(/blue/)
  await expect(page.getByRole('heading', { name: 'Garden' })).toBeVisible()
  await expect(page.getByText('Repairs, shopping and small home improvements.')).toBeVisible()

  const studio = page.getByRole('link', { name: /Design studio/ })
  await studio.click({ button: 'right' })
  await page.getByRole('textbox', { name: 'Backlog name' }).fill('Discard me')
  await page.keyboard.press('Escape')
  await expect(studio).toBeVisible()
  await studio.press('Shift+F10')
  await expect(page.getByRole('textbox', { name: 'Backlog name' })).toHaveValue('Design studio')
  await page.mouse.click(5, 5)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('link', { name: /Weekend trips/ }).click({ button: 'right' })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page).toHaveURL(/\/b\/1$/)
})

test('reviewing a suggested shared note needs confirmation and does not change its source', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByText('Try natural inks for the covers').click()
  const share = page.getByRole('button', { name: 'Share note' })
  await expect(share).toBeDisabled()
  await page.getByRole('checkbox').check()
  await share.click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('link', { name: /Design studio/ }).click()
  await page.getByRole('button', { name: 'Board', exact: true }).click()
  await expect(page.getByText('Try natural inks for the covers')).toBeVisible()
  await page.getByRole('link', { name: 'Originals' }).click()
  await expect(page.getByText(/Try natural inks for the covers\./)).toBeVisible()
})

test('demo resets on reload, search includes tags and the history is readable', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('navigation').getByRole('button', { name: /Search/ })).toBeVisible()
  await page.getByRole('textbox', { name: 'Write an idea' }).fill('Home: clean shelves #books;Sketch a map')
  await page.getByRole('button', { name: 'Send capture' }).click()
  await expect(page.getByText('Sketch a map')).toBeVisible()
  await page.keyboard.press('Control+k')
  await page.getByRole('searchbox').fill('#books')
  await expect(
    page.getByRole('dialog').getByText('Home: clean shelves #books', { exact: true }),
  ).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const version = page.getByRole('button', { name: /Version .*Up to date.*What’s new/ })
  await expect(version).toHaveText(/^Version \d{8}/)
  await expect(version.locator('.version-dot')).toHaveCSS('background-color', 'rgb(35, 148, 86)')
  await expect(page.locator('.account + .version-trigger:last-child')).toBeVisible()
  await version.click()
  await expect(page.getByText('One inbox for voice and text')).toBeVisible()
  await page.reload()
  await expect(page.getByText('A reading nook by the window')).toBeVisible()
  await expect(page.getByText('Sketch a map')).toHaveCount(0)
})

test('share confirmation reveals full multiline content and tags, and members can leave shared backlogs', async ({
  page,
}) => {
  await page.goto('/')
  await page.getByText('Try natural inks for the covers').click()
  const content = page.getByRole('textbox', { name: 'Content' })
  await content.fill('Visible line\n\n\n\n\n\n\nHidden line below fold')
  await page
    .getByRole('textbox', { name: 'Tags' })
    .fill('paper, color, trailing-tag-one, trailing-tag-two, trailing-tag-three')
  expect(
    await content.evaluate((el) => el.scrollHeight <= el.clientHeight + 2),
  ).toBe(true)
  const shareTags = page.getByLabel('Tags to share')
  await expect(shareTags).toContainText('#trailing-tag-three')
  await page.keyboard.press('Escape')

  await page.getByRole('link', { name: /Weekend trips/ }).click()
  await page.getByRole('button', { name: 'Leave', exact: true }).click()
  await page.getByRole('button', { name: 'Confirm leave', exact: true }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('link', { name: /Weekend trips/ })).toHaveCount(0)
})
