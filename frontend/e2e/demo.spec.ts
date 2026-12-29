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
  await audio.getByRole('button', { name: 'Delete audio' }).click()
  await expect(audio).toHaveCount(0)
  await expect(page.locator('.capture-row strong').filter({ hasText: title })).toBeVisible()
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
