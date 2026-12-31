import { readFileSync } from 'node:fs'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js'

test.use({ locale: 'es-ES' })

test('only the installed app uses the start screen and explicit shortcuts always win', async ({
  page,
  browserName,
}) => {
  const manifest = await (await page.request.get('/manifest.webmanifest')).json()
  const [record, write, inbox] = manifest.shortcuts
  await page.goto('/settings/capture')
  const start = page.getByRole('combobox', { name: 'Pantalla de inicio' })
  await start.selectOption({ label: 'Captura rápida' })
  await page.getByText('Accesos directos', { exact: true }).tap()
  for (const shortcut of manifest.shortcuts) {
    await expect(page.locator(`details a[href="${shortcut.url}"]`)).toBeVisible()
  }
  await page.goto(manifest.start_url)
  await expect(page.getByRole('heading', { name: 'Bandeja de entrada' })).toBeVisible()
  await page.addInitScript((ios) => {
    if (ios) Object.defineProperty(navigator, 'standalone', { value: true })
    else {
      const matchMedia = window.matchMedia.bind(window)
      window.matchMedia = (query) => matchMedia(query === '(display-mode: standalone)' ? 'all' : query)
    }
  }, browserName === 'webkit')
  await page.goto(manifest.start_url)
  await expect(page.getByRole('heading', { name: '¿Qué tienes en mente?' })).toBeVisible()
  await page.getByRole('link', { name: 'Ver bandeja de entrada' }).tap()
  await expect(page).toHaveURL('/')
  await page.goto('/settings/capture')
  await start.selectOption({ label: 'Grabadora' })
  await page.goto(manifest.start_url)
  await expect(page.getByRole('heading', { name: 'Grabadora' })).toBeVisible()
  await page.goto(write.url)
  await expect(page.getByRole('textbox', { name: 'Escribir una idea' })).toBeFocused()
  await page.goto(inbox.url)
  await expect(page.getByRole('heading', { name: 'Bandeja de entrada' })).toBeVisible()
  await page.goto(record.url)
  await expect(page.getByRole('heading', { name: 'Grabadora' })).toBeVisible()
})

test('last screen restores a visible backlog but not a missing one', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }))
  await page.goto('/settings/capture')
  await page.getByLabel('Pantalla de inicio').selectOption({ label: 'Última pantalla utilizada' })
  await navigate(page, 'Casa')
  await expect(page.getByRole('heading', { name: 'Casa', exact: true })).toBeVisible()
  await navigate(page, 'Ajustes')
  await page.goto('/?launch=pwa')
  await expect(page.getByRole('heading', { name: 'Casa', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Abrir menú' }).tap()
  await page.getByRole('button', { name: 'Nuevo backlog', exact: true }).tap()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox', { name: 'Nombre del backlog' }).fill('Efímero')
  await dialog.getByRole('button', { name: 'Crear backlog' }).tap()
  await expect(page.getByRole('heading', { name: 'Efímero' })).toBeVisible()
  const temporary = page.url()
  // Reloading the demo removes the new backlog, just like losing access between launches.
  await page.goto('/?launch=pwa')
  await expect(page.getByRole('heading', { name: 'Bandeja de entrada' })).toBeVisible()
  await page.goto(temporary)
  await expect(page.getByRole('alert')).toContainText('no tienes acceso')
})

test('quick capture waits for a tap and offers audio upload when microphone permission is denied', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.addInitScript(() => {
    // Some WebKit builds lack MediaRecorder. Exercise permission denial before it is constructed.
    if (typeof MediaRecorder === 'undefined') Object.defineProperty(window, 'MediaRecorder', { value: class {} })
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: async () => {
          sessionStorage.setItem('asked', 'yes')
          throw new DOMException('Denied', 'NotAllowedError')
        },
      },
    })
  })
  await page.goto('/capture/record')
  const mic = page.getByRole('button', { name: 'Pulsa para grabar' })
  await expect(mic).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => sessionStorage.getItem('asked'))).toBeNull()
  await mic.tap()
  await expect(page.getByRole('alert')).toContainText('No se pudo grabar')
  expect(await page.evaluate(() => sessionStorage.getItem('asked'))).toBe('yes')
  await expect(page.getByRole('link', { name: 'Escribir' })).toBeVisible()
  const file = page.locator('input[type=file]')
  const sample = {
    name: 'sample.wav',
    mimeType: 'audio/wav',
    buffer: readFileSync(new URL('audio/sample.wav', import.meta.url)),
  }
  await file.setInputFiles({ name: 'large.wav', mimeType: 'audio/wav', buffer: Buffer.alloc(25_000_001) })
  await expect(page.getByRole('alert')).toContainText('límite')
  await file.setInputFiles({ ...sample, mimeType: 'text/plain' })
  const preview = page.locator('audio')
  await expect(preview).toHaveAttribute('src', /^blob:/)
  const content = await preview.evaluate(async (audio: HTMLAudioElement) => {
    const blob = await (await fetch(audio.src)).blob()
    return { size: blob.size, type: blob.type }
  })
  expect(content).toEqual({ size: sample.buffer.length, type: 'application/octet-stream' })
  await page.getByRole('button', { name: 'Descartar audio' }).tap()
  await expect(mic).toBeVisible()
  await page.getByRole('link', { name: 'Captura rápida' }).tap()
  await page.locator('input[type=file]').setInputFiles(sample)
  await page.getByRole('button', { name: 'Enviar captura' }).tap()
  await expect(page.getByRole('status')).toHaveText('Captura guardada en privado')
  await expect(page).toHaveURL('/capture')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('mobile settings show a category list and return to the selected row', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('/settings')
  const main = page.getByRole('main')
  await expect(main.getByRole('tablist')).toHaveCount(0)
  await expect(main.getByRole('link')).toHaveCount(4)
  await expect(main.getByRole('combobox')).toHaveCount(0)
  const help = main.getByRole('link', { name: 'Ayuda y versión' })
  await expect(help).toHaveAccessibleDescription('Guía, novedades y versión instalada')
  await help.tap()
  await expect(main.getByRole('heading', { name: 'Ayuda y versión' })).toBeFocused()
  await main.getByRole('button', { name: 'Novedades' }).tap()
  await expect(page.getByRole('dialog', { name: 'Novedades' })).toBeVisible()
  await page.keyboard.press('Escape')
  await main.getByRole('button', { name: 'Volver a Ajustes' }).tap()
  await expect(help).toBeFocused()
  await main.getByRole('link', { name: 'Cuenta' }).tap()
  await expect(main.getByRole('combobox', { name: 'Idioma' })).toBeVisible()
  await main.getByRole('button', { name: 'Cambiar contraseña' }).tap()
  const password = page.getByRole('dialog', { name: 'Cambiar contraseña' })
  await expect(password.locator('input[name=current_password]')).toBeVisible()
  expect(await password.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await password.getByRole('button', { name: 'Cancelar' }).tap()
  await page.goBack()
  await expect(main.getByRole('link', { name: 'Cuenta' })).toBeVisible()
  await page.goto('/settings/data')
  await main.getByRole('button', { name: 'Volver a Ajustes' }).tap()
  await expect(page).toHaveURL(/\/settings$/)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('a narrow screen previews v1 locally and explains newer ZIP formats', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('/settings')
  await page.getByRole('link', { name: 'Mis datos' }).tap()
  const panel = page.getByRole('region', { name: 'Mis datos' })
  await panel.getByRole('checkbox', { name: 'Incluir mis audios' }).uncheck()
  await expect(panel).toContainText('Se omitirán los originales')
  const file = panel.locator('input[type=file]')
  async function preview(manifest: string) {
    const zip = new ZipWriter(new BlobWriter(), { useWebWorkers: false })
    await zip.add('manifest.json', new TextReader(manifest))
    await file.setInputFiles({
      name: 'cavilia.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from(await (await zip.close()).arrayBuffer()),
    })
  }
  await preview(JSON.stringify({ format: 'cavilia', format_version: 2 }))
  await expect(panel.getByRole('alert')).toContainText('Actualiza Cavilia')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await preview(readFileSync(new URL('../../tests/fixtures/transfer-v1.json', import.meta.url), 'utf8'))
  const dialog = page.getByRole('dialog', { name: 'Revisar importación' })
  await expect(dialog.locator('dd')).toHaveText(['1', '2', '1', '0'])
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await dialog.getByRole('button', { name: 'Importar copias' }).tap()
  await expect(page.getByRole('status')).toContainText('copias privadas')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test.describe('Navegador en alemán', () => {
  test.use({ locale: 'de-AT' })

  test('el menú de ordenación no recorta la acción de restablecer', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 })
    await page.goto('/b/2')
    await page.getByRole('button', { name: 'Sortieren', exact: true }).tap()
    const panel = page.getByRole('dialog', { name: 'Sortieren' })
    await expect(panel.getByRole('button', { name: 'Sortierung zurücksetzen' })).toBeInViewport({ ratio: 1 })
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  })

  test('las cuotas conservan la coma y los controles caben en una pantalla estrecha', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 })
    await page.goto('/admin')
    await expect(page.getByRole('button', { name: 'Benutzer anlegen' })).toBeInViewport({ ratio: 1 })
    const edit = page.getByRole('button', { name: 'Kontingente für @alex bearbeiten' })
    await edit.tap()
    const budget = page.getByRole('textbox', { name: /Klassifizierung \(USD/ })
    await budget.fill('1,25')
    await page.getByRole('button', { name: 'Kontingente speichern' }).tap()
    await expect(page.getByRole('article', { name: '@alex' })).toContainText('0,00 USD / 1,25 USD')
    await edit.tap()
    await expect(budget).toHaveValue('1,25')
    await page.keyboard.press('Escape')
    await page.goto('/settings')
    await page.getByRole('link', { name: 'Konto', exact: true }).tap()
    await page.getByRole('combobox', { name: 'Sprache' }).selectOption('fr')
    await page.getByRole('button', { name: 'Retour aux paramètres' }).tap()
    await page.getByRole('link', { name: 'Aide et version' }).tap()
    await page.getByRole('button', { name: 'Revoir le guide' }).tap()
    const guide = page.getByRole('dialog', { name: 'Premiers pas' })
    for (const name of ['Envoyer la capture', 'Organiser', 'Enregistrer']) {
      const button = guide.getByRole('button', { name, exact: true })
      await expect(button).toBeInViewport({ ratio: 1 })
      await button.tap()
    }
    await expect(page.getByText('Eine Leseecke am Fenster')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })
})

test('la guía permite practicar las tres acciones sin taparlas ni guardar el ejemplo', async ({ page }) => {
  await page.goto('/settings')
  await page.getByRole('link', { name: 'Ayuda y versión' }).tap()
  await page.getByRole('button', { name: 'Repetir guía' }).tap()
  const guide = page.getByRole('dialog', { name: 'Guía de inicio' })
  for (const [i, name] of ['Enviar captura', 'Organizar', 'Guardar'].entries()) {
    if (i === 1) await page.setViewportSize({ width: 320, height: 568 })
    const action = guide.getByRole('button', { name })
    await expect(action).toHaveAccessibleDescription(new RegExp(`Práctica · ${i + 1} de 3`))
    await expect(guide.getByText(`Práctica · ${i + 1} de 3`)).toBeInViewport({ ratio: 1 })
    await expect(guide.getByRole('button', { name: 'Saltar' })).toBeInViewport({ ratio: 1 })
    await expect(action).toBeInViewport({ ratio: 1 })
    await action.tap()
  }
  await expect(guide).toHaveCount(0)
  await expect(page.getByRole('status')).toContainText('El ejemplo no se ha guardado')
  await expect(page.getByText('Comprar pilas para el mando')).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: 'Escribir una idea' })).toHaveValue('')
})

test('las cuotas se editan en móvil con coma decimal y minutos independientes', async ({ page }) => {
  await page.goto('/admin')
  const account = page.getByRole('article', { name: '@alex' })
  await account.getByRole('button', { name: 'Editar cuotas de @alex' }).tap()
  const dialog = page.getByRole('dialog', { name: 'Cuotas de IA de @alex' })
  await dialog.getByRole('textbox', { name: /Clasificación/ }).fill('1,25')
  await dialog.getByRole('spinbutton', { name: /Transcripción/ }).fill('15')
  await dialog.getByRole('button', { name: 'Guardar cuotas' }).tap()
  await expect(account).toContainText('0,00 USD / 1,25 USD')
  await expect(account).toContainText('0 min / 15 min')
  await expect(account.getByRole('button', { name: 'Editar cuotas de @alex' })).toBeInViewport({ ratio: 1 })
})

test('manual recovery fits a narrow screen and is only offered for accounts without email', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await page.goto('/admin')
  await expect(page.getByRole('article', { name: '@alex' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Restablecer contraseña/ })).toHaveCount(0)
  await page.getByRole('button', { name: 'Crear usuario' }).tap()
  const dialog = page.getByRole('dialog')
  await dialog.locator('[name=username]').fill('local')
  await dialog.locator('[name=password]').fill(crypto.randomUUID())
  await dialog.getByRole('button', { name: 'Crear cuenta' }).tap()
  const reset = page.getByRole('button', { name: 'Restablecer contraseña de @local' })
  await reset.scrollIntoViewIfNeeded()
  await expect(reset).toBeInViewport({ ratio: 1 })
  await reset.tap()
  await dialog.locator('[name=current_password]').fill(crypto.randomUUID())
  await dialog.getByRole('button', { name: 'Generar enlace' }).tap()
  await expect(dialog.getByRole('button', { name: 'Copiar enlace' })).toBeInViewport({ ratio: 1 })
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('mantener pulsado abre el panel sin activar la fila y mover el dedo lo cancela', async ({
  page,
  browserName,
}) => {
  await page.goto('/originals')
  const row = page.locator('.capture-row .row-title').first()
  await expect(row).toBeVisible()
  const touch = { pointerType: 'touch', isPrimary: true, pointerId: 1, clientX: 40, clientY: 180 }
  await page.clock.install()
  await row.dispatchEvent('pointerdown', touch)
  await row.dispatchEvent('pointermove', { ...touch, clientY: 110 })
  await page.clock.fastForward(800)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await row.dispatchEvent('pointerup', touch)

  const menu = page.getByRole('dialog', { name: 'Acciones del original' })
  if (browserName === 'chromium') {
    const session = await page.context().newCDPSession(page)
    const point = await row.evaluate((element) => {
      const rect = element.getBoundingClientRect()
      return { x: rect.left + 30, y: rect.top + 20 }
    })
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
    await expect(menu).toBeVisible()
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  } else {
    await row.dispatchEvent('pointerdown', touch)
    await expect(menu).toBeVisible()
    await row.dispatchEvent('pointerup', touch)
    await row.dispatchEvent('click', { detail: 1 })
  }
  await expect(menu).toBeInViewport({ ratio: 1 })
  expect(await menu.evaluate((el) => Math.abs(el.getBoundingClientRect().bottom - innerHeight))).toBeLessThan(
    2,
  )
  await menu.getByRole('button', { name: 'Eliminar original' }).tap()
  await page.getByRole('button', { name: 'Cancelar' }).tap()
  await expect(row).toHaveAttribute('aria-expanded', 'false')
  await row.tap()
  await expect(row).toHaveAttribute('aria-expanded', 'true')
})

test('en móvil solo se muestra Buscar en la barra superior', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('banner').getByRole('button', { name: 'Buscar' })).toBeVisible()
  await page.getByRole('button', { name: 'Abrir menú' }).tap()
  const nav = page.getByRole('navigation')
  await expect(nav).toBeVisible()
  await expect(nav.getByRole('button', { name: /Buscar/ })).toBeHidden()
})

async function pointIn(link: Locator, fromRight = false) {
  return link.evaluate((el, right) => {
    const rect = el.getBoundingClientRect()
    return { x: right ? rect.right - 12 : rect.left + 40, y: rect.top + rect.height / 2 }
  }, fromRight)
}

async function touchOn(link: Locator, browserName: string, touchEvents = false) {
  const page = link.page()
  const session = browserName === 'chromium' ? await page.context().newCDPSession(page) : null
  return async (step: 'down' | 'move' | 'up' | 'cancel', point: { x: number; y: number }) => {
    const types = { down: 'touchStart', move: 'touchMove', up: 'touchEnd', cancel: 'touchCancel' } as const
    const ended = step === 'up' || step === 'cancel'
    if (session) {
      await session.send('Input.dispatchTouchEvent', {
        type: types[step],
        touchPoints: ended ? [] : [point],
      })
    } else if (touchEvents) {
      await link.dispatchEvent(types[step].toLowerCase(), {
        touches: ended ? [] : [{ identifier: 1, clientX: point.x, clientY: point.y }],
      })
    } else {
      await link.dispatchEvent(`pointer${step}`, {
        pointerType: 'touch',
        isPrimary: true,
        pointerId: 1,
        clientX: point.x,
        clientY: point.y,
      })
    }
  }
}

async function swipe(row: Locator, browserName: string, distance: number) {
  const title = row.locator('.row-title')
  await title.scrollIntoViewIfNeeded()
  const finger = await touchOn(title, browserName)
  const start = await pointIn(title, distance < 0)
  const end = { ...start, x: start.x + distance }
  await finger('down', start)
  await finger('move', end)
  await finger('up', end)
}

async function navigate(page: Page, name: string | RegExp) {
  await page.getByRole('button', { name: 'Abrir menú' }).tap()
  await page.getByRole('link', { name, exact: true }).tap()
}

async function startPull(target: Locator, browserName: string) {
  const finger = await touchOn(target, browserName, true)
  const start = await pointIn(target)
  await finger('down', start)
  return (step: 'move' | 'up' | 'cancel', distance = 110) => finger(step, { ...start, y: start.y + distance })
}

test('pulling from the top refreshes changes on release and keeps the draft', async ({
  page,
  browserName,
}) => {
  await page.goto('/')
  const draft = page.getByRole('textbox', { name: 'Escribir una idea' })
  await draft.fill('Sin enviar')
  const heading = page.getByRole('heading', { level: 1 })
  await heading.tap()
  await page.evaluate(async () => {
    const note = {
      title: 'New elsewhere',
      content: '',
      kind: 'idea',
      tags: [],
      backlog_id: null,
      archived: false,
    }
    const response = await fetch('/api/notes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Cavilia': '1' },
      body: JSON.stringify(note),
    })
    if (!response.ok) throw new Error('Failed to change demo data')
    // The demo service worker handles fetches before Playwright routing.
    const resume = new Promise<void>((resolve) =>
      window.addEventListener('resume-notes', () => resolve(), { once: true }),
    )
    const original = window.fetch
    window.fetch = async (...args) => {
      if (args[0] === '/api/notes') {
        window.fetch = original
        await resume
      }
      return original(...args)
    }
  })
  const indicator = page.getByRole('banner').getByRole('status')
  const position = await pointIn(heading)
  const pull = await startPull(heading, browserName)
  await pull('move', 40)
  await expect(indicator).toContainText('Desliza')
  await pull('move')
  await expect(indicator).toHaveText('Suelta para actualizar')
  expect(await pointIn(heading)).toEqual(position)
  await pull('up')
  await expect(indicator).toHaveText('Actualizando…')
  await expect(indicator).toBeInViewport({ ratio: 1 })
  expect(
    await indicator.evaluate(
      (el) => el.getBoundingClientRect().top >= el.closest('header')!.getBoundingClientRect().bottom,
    ),
  ).toBe(true)
  await expect(page.getByText('New elsewhere')).toHaveCount(0)
  await page.evaluate(() => window.dispatchEvent(new Event('resume-notes')))
  await expect(page.getByText('New elsewhere')).toBeVisible()
  await expect(indicator).toHaveCount(0)
  await expect(draft).toHaveValue('Sin enviar')
})

test('short, cancelled and scrolled pulls do not refresh; a failed refresh can be retried', async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 360, height: 520 })
  await page.goto('/notes')
  const heading = page.getByRole('heading', { level: 1 })
  const indicator = page.getByRole('banner').getByRole('status')
  const rows = page.locator('.note-row')
  await expect(rows.first()).toBeVisible()
  const count = await rows.count()
  await page.evaluate(() => {
    const original = window.fetch
    window.fetch = async (...args) => {
      if (args[0] === '/api/notes') {
        window.fetch = original
        return new Response(null, { status: 503 })
      }
      return original(...args)
    }
  })
  const short = await startPull(heading, browserName)
  await short('move')
  await short('move', 34)
  await short('up', 34)
  await expect(indicator).toHaveCount(0)
  const cancelled = await startPull(heading, browserName)
  await cancelled('move')
  await cancelled('cancel')
  await expect(indicator).toHaveCount(0)
  await page.evaluate(() => window.scrollTo(0, 190))
  const scrolled = await startPull(rows.nth(4), browserName)
  await scrolled('move')
  await expect(indicator).toHaveCount(0)
  await scrolled('up')
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
  for (const errors of [1, 0]) {
    const pull = await startPull(heading, browserName)
    await pull('move')
    await pull('up')
    await expect(page.getByRole('alert')).toHaveCount(errors)
    await expect(indicator).toHaveCount(0)
    await expect(rows).toHaveCount(count)
  }
})

test('pulling also refreshes Settings and Administration data', async ({ page, browserName }) => {
  for (const path of ['/settings', '/admin']) {
    await page.goto(path)
    if (path === '/settings') await page.getByRole('link', { name: 'Captura e IA' }).tap()
    const quota = page.locator('.quota-summary').first()
    await expect(quota).toBeVisible()
    await page.evaluate(async () => {
      const response = await fetch('/api/admin/users/1/ai-quota', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Cavilia': '1' },
        body: JSON.stringify({ classification_limit_usd: null, transcription_limit_minutes: 42 }),
      })
      if (!response.ok) throw new Error('Failed to update demo quota')
    })
    await expect(quota).not.toContainText('42 min')
    const pull = await startPull(page.getByRole('heading', { level: 1 }), browserName)
    await pull('move')
    const invites = path === '/admin' && page.waitForRequest('**/api/admin/invitations')
    await pull('up')
    if (invites) await invites
    await expect(quota).toContainText('42 min')
  }
})

test('el gesto del tick solo marca la nota al soltar y no la mueve de columna', async ({
  page,
  browserName,
}) => {
  await page.goto('/')
  const row = page.locator('.note-row').filter({ hasText: 'Un rincón de lectura' })
  const title = row.locator('.row-title')
  await expect(row.getByRole('button', { name: 'Marcar como revisada' })).toBeVisible()
  const count = page.locator('.list-bar .count')
  const before = Number(await count.textContent())
  let reviews = 0
  page.on('request', (request) => {
    if (request.url().endsWith('/review')) reviews++
  })
  const finger = await touchOn(title, browserName)
  const start = await pointIn(title)
  const threshold = await row.evaluate((el) => el.getBoundingClientRect().width * 0.6)
  const full = { ...start, x: start.x + Math.ceil(threshold) + 1 }
  const short = { ...start, x: start.x + Math.floor(threshold) - 1 }
  const button = row.locator('.swipe-action')
  await finger('down', start)
  await finger('move', full)
  await expect(button).toHaveText('Suelta para marcar como revisada')
  await expect.poll(async () => (await pointIn(title)).x - start.x).toBeGreaterThanOrEqual(threshold)
  await finger('move', short)
  await expect(button).toHaveText('Marcar como revisada')
  await finger('up', short)
  await title.dispatchEvent('click', { detail: 1 })
  await expect(button).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(reviews).toBe(0)
  await page.keyboard.press('Escape')
  await expect(button).toHaveCount(0)

  await swipe(row, browserName, Math.ceil(threshold) + 1)
  await expect(row).toHaveCount(0)
  await expect(count).toHaveText(String(before - 1))
  expect(reviews).toBe(1)
  await navigate(page, 'Todas las notas')
  await expect(row).toBeVisible()
  await expect(row.getByRole('button', { name: 'Marcar como revisada' })).toHaveCount(0)
  await navigate(page, 'Casa')
  await expect(row).toContainText('Pendiente')
})

test('archivar con el botón y restaurar con 240 px en una tableta', async ({ page, browserName }) => {
  await page.setViewportSize({ width: 768, height: 1024 })
  await page.goto('/b/2')
  const row = page.locator('.note-row').filter({ hasText: 'Mapa ilustrado del barrio' })
  await swipe(row, browserName, 250)
  await expect(row.locator('.swipe-action')).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await swipe(row, browserName, -239)
  await row.getByRole('button', { name: 'Archivar' }).tap()
  await expect(row).toHaveCount(0)
  await navigate(page, 'Archivo')
  await expect(row).toBeVisible()
  await swipe(row, browserName, 240)
  await expect(row).toHaveCount(0)
  await navigate(page, 'Todas las notas')
  await expect(row).toBeVisible()
})

test('deslizar una propuesta no comparte sin permiso y descartarla conserva el original', async ({
  page,
  browserName,
}) => {
  await page.goto('/')
  const title = 'Probar tintas naturales'
  const row = page.locator('.note-row').filter({ hasText: title })
  await swipe(row, browserName, 240)
  await expect(page.getByRole('button', { name: 'Compartir nota' })).toBeDisabled()
  await page.getByRole('button', { name: 'Cancelar' }).tap()
  await swipe(row, browserName, -240)
  const dialog = page.getByRole('dialog', { name: 'Descartar propuesta' })
  await dialog.getByRole('button', { name: 'Cancelar' }).tap()
  await expect(row).toBeVisible()
  await swipe(row, browserName, -90)
  await row.getByRole('button', { name: 'Descartar' }).tap()
  await dialog.getByRole('button', { name: 'Descartar propuesta' }).tap()
  await expect(row).toHaveCount(0)
  await navigate(page, 'Originales')
  await expect(page.locator('.capture-row').filter({ hasText: title })).toBeVisible()
})

test('crear desde un original y confirmar su borrado en búsqueda conserva la nota y la consulta', async ({
  page,
  browserName,
}) => {
  await page.goto('/originals')
  await swipe(page.locator('.capture-row').first(), browserName, 240)
  await expect(page.getByRole('dialog', { name: 'Nueva nota' })).toBeVisible()
  await page.getByRole('button', { name: 'Cancelar' }).tap()
  await page.getByRole('banner').getByRole('button', { name: 'Buscar' }).tap()
  const search = page.getByRole('searchbox')
  await search.fill('rincón de lectura')
  const original = page.locator('.search-results .capture-row')
  await swipe(original, browserName, -240)
  const dialog = page.getByRole('dialog', { name: 'Eliminar original' })
  await dialog.getByRole('button', { name: 'Cancelar' }).tap()
  await expect(original.locator('.row-title')).toHaveAttribute('aria-expanded', 'false')
  await swipe(original, browserName, -240)
  await dialog.getByRole('button', { name: 'Eliminar original' }).tap()
  await expect(original).toHaveCount(0)
  await expect(search).toHaveValue('rincón de lectura')
  await expect(page.locator('.search-results .note-row')).toHaveCount(1)
})

test('una captura en proceso solo permite pedir confirmación para eliminarla', async ({
  page,
  browserName,
}) => {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles({
    name: 'voz.wav',
    mimeType: 'audio/wav',
    buffer: Buffer.from('audio'),
  })
  await page.getByRole('button', { name: 'Enviar captura' }).tap()
  const row = page.locator('.capture-row')
  await swipe(row, browserName, 230)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(row.locator('.row-title')).toHaveAttribute('aria-expanded', 'false')
  await swipe(row, browserName, -230)
  const dialog = page.getByRole('dialog', { name: 'Eliminar original' })
  await expect(dialog).toContainText('Se descartarán los resultados pendientes')
  await dialog.getByRole('button', { name: 'Cancelar' }).tap()
  await expect(row.getByRole('status')).toBeVisible()
})

test('cancelar, cambiar de fila o desplazar la lista no activa acciones', async ({ page, browserName }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 360, height: 490 })
  await page.goto('/notes')
  const rows = page.locator('.note-row')
  const title = rows.first().locator('.row-title')
  await expect(title).toBeVisible()
  const finger = await touchOn(title, browserName)
  const start = await pointIn(title)
  const end = { ...start, x: start.x + 230 }
  await finger('down', start)
  await finger('move', end)
  const button = page.locator('.swipe-action')
  await expect(button).toHaveText('Suelta para marcar como revisada')
  await expect(button.locator('svg')).toHaveCSS('transform', 'none')
  await finger('cancel', end)
  await expect(button).toHaveCount(0)
  await finger('down', start)
  await finger('move', end)
  await finger('move', start)
  await finger('up', start)
  await expect(button).toHaveCount(0)
  await swipe(rows.first(), browserName, 90)
  await expect(button).toHaveText('Marcar como revisada')
  await swipe(rows.nth(1), browserName, -90)
  await expect(button).toHaveText('Descartar')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const up = { ...start, y: start.y - 90 }
  await finger('down', start)
  await finger('move', up)
  await finger('up', up)
  if (browserName === 'chromium') await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0)
  await expect(button).toHaveCount(0)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(rows.first().getByRole('button', { name: 'Marcar como revisada' })).toBeVisible()
})

test('arrastrar una tarjeta reordena y mantener sin mover abre las acciones', async ({
  page,
  browserName,
}) => {
  await page.goto('/b/2')
  await page.getByRole('button', { name: 'Tablero', exact: true }).tap()
  const board = page.locator('.board')
  const lane = board.locator('.lane').first()
  const cards = lane.locator('.card')
  const titles = lane.locator('.card-title')
  const map = 'Mapa ilustrado del barrio'
  const paper = 'Pedir muestras de papel'
  const finger = await touchOn(cards.first(), browserName)
  const end = await pointIn(cards.last())
  await finger('down', await pointIn(cards.first()))
  await expect(lane.locator('.moving')).toContainText(map)
  await finger('move', end)
  await expect(cards.last()).toHaveAttribute('data-drop', 'after')
  await finger('up', end)
  await expect(titles).toHaveText([paper, map])
  await expect(board).toHaveAttribute('aria-busy', 'false')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  const start = await pointIn(cards.first())
  await finger('down', start)
  await expect(lane.locator('.moving')).toContainText(paper)
  await finger('up', start)
  const menu = page.getByRole('dialog', { name: 'Acciones de la nota' })
  await menu.getByRole('button', { name: 'Bajar' }).tap()
  await expect(titles).toHaveText([map, paper])
  await expect(board).toHaveAttribute('aria-busy', 'false')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('en el tablero se puede desplazar el dedo hasta otra columna vacía', async ({ page, browserName }) => {
  await page.goto('/b/1')
  await page.getByRole('button', { name: 'Tablero', exact: true }).tap()
  const board = page.locator('.board')
  const card = board.locator('.card').first()
  const start = await pointIn(card)
  const edge = { x: await board.evaluate((el) => el.getBoundingClientRect().right - 6), y: start.y }
  const finger = await touchOn(card, browserName)
  await finger('down', start)
  await expect(board.locator('.moving')).toBeVisible()
  await finger('move', edge)
  await expect
    .poll(() => board.evaluate((el) => el.scrollWidth - el.scrollLeft - el.clientWidth))
    .toBeLessThan(2)
  const lane = board.locator('.lane').last()
  const end = await pointIn(lane)
  await finger('move', end)
  await expect(lane.locator('[data-drop]')).toBeVisible()
  await finger('up', end)
  await expect(lane.locator('.card')).toContainText('Un rincón de lectura')
  await expect(board).toHaveAttribute('aria-busy', 'false')
})

test('filtrar, ordenar y guardar vista caben en una pantalla estrecha', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await page.goto('/b/2')
  const sort = page.getByRole('button', { name: 'Ordenar', exact: true })
  const filter = page.getByRole('button', { name: 'Filtrar', exact: true })
  await sort.tap()
  await expect(page.getByRole('dialog', { name: 'Ordenar' })).toBeInViewport({ ratio: 1 })
  await page.getByRole('combobox', { name: 'Ordenar por' }).selectOption('title')
  await page.getByRole('combobox', { name: 'Dirección' }).selectOption('asc')
  await expect(page.locator('.note-row strong').first()).toHaveText('Ajustar la paleta de la colección')
  await filter.tap()
  const panel = page.getByRole('dialog', { name: 'Filtrar' })
  await expect(panel).toBeInViewport({ ratio: 1 })
  await panel.getByText('Estado', { exact: true }).tap()
  await panel.getByRole('checkbox', { name: 'Pendiente' }).tap()
  await panel.getByRole('checkbox', { name: 'En curso' }).tap()
  await panel.getByText('Tipo', { exact: true }).tap()
  await panel.getByRole('button', { name: 'Excluir' }).tap()
  await panel.getByRole('checkbox', { name: 'Error' }).tap()
  await panel.getByRole('checkbox', { name: 'Recordatorio' }).tap()
  await panel.getByText('Etiquetas', { exact: true }).tap()
  await panel.getByRole('checkbox', { name: '#papel' }).tap()
  await panel.getByRole('checkbox', { name: '#diseño' }).tap()
  expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  // A keyboard or assistive click can arrive without a pointer press or a focus change.
  await sort.dispatchEvent('click')
  await expect(page.getByRole('dialog', { name: 'Filtrar' })).toBeHidden()
  await expect(page.getByRole('dialog', { name: 'Ordenar' })).toBeVisible()
  await page.getByRole('button', { name: 'Guardar vista' }).tap()
  await expect(page.getByRole('button', { name: 'Borrar vista guardada' })).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(filter.getByText('3')).toBeInViewport({ ratio: 1 })
  await expect(sort.getByText('1')).toBeInViewport({ ratio: 1 })
  await expect(page.locator('.note-row strong')).toHaveText([
    'Ajustar la paleta de la colección',
    'Pedir muestras de papel',
  ])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('dragging reorders backlogs and releasing a long press opens actions without a keyboard', async ({
  page,
  browserName,
}) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Abrir menú' }).tap()
  const nav = page.getByRole('navigation')
  const home = nav.getByRole('link', { name: 'Casa' })
  const start = await pointIn(home)
  const end = await pointIn(nav.getByRole('link', { name: /Escapadas/ }))
  const finger = await touchOn(home, browserName)
  await finger('down', start)
  await expect(nav.locator('.moving')).toHaveText('Casa')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await finger('move', end)
  const order = ['Estudio creativo', 'Escapadas', 'Casa', 'Lecturas']
  await expect(nav.locator('.backlog-row .nav-link')).toHaveText(order)
  await finger('up', end)
  await expect(nav.locator('.moving, [aria-busy=true]')).toHaveCount(0)
  await expect(nav.locator('.backlog-row .nav-link')).toHaveText(order)
  await expect(page).toHaveURL('/')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await finger('down', end)
  await expect(nav.locator('.moving')).toHaveText('Casa')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await finger('up', end)
  const menu = page.getByRole('dialog', { name: 'Acciones de Casa' })
  await expect(menu.getByRole('button')).toHaveText(['Editar', 'Compartir', 'Eliminar'])
  await expect(menu.getByRole('textbox')).toHaveCount(0)
  await expect(page.locator('input:focus, textarea:focus')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await home.tap()
  await expect(page).toHaveURL('/b/1')
})

test('el borde desplaza la lista al arrastrar y deslizar sin esperar no reordena', async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 390, height: 590 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Abrir menú' }).tap()
  const nav = page.getByRole('navigation')
  const links = nav.locator('.backlog-row .nav-link')
  const finger = await touchOn(links.first(), browserName)
  const edge = { x: 60, y: await nav.evaluate((el) => el.getBoundingClientRect().bottom - 8) }
  await expect(links.last()).not.toBeInViewport()
  await finger('down', await pointIn(links.first()))
  await expect(nav.locator('.moving')).toHaveText('Casa')
  await finger('move', edge)
  await expect
    .poll(() => nav.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight))
    .toBeLessThan(1)
  await finger('up', edge)
  const order = ['Estudio creativo', 'Escapadas', 'Lecturas', 'Casa']
  await expect(nav.locator('.moving, [aria-busy=true]')).toHaveCount(0)
  await expect(links).toHaveText(order)

  const before = await nav.evaluate((el) => el.scrollTop)
  const end = await pointIn(links.last())
  await finger('down', await pointIn(links.first()))
  await finger('move', end)
  await finger('up', end)
  if (browserName === 'chromium')
    await expect.poll(() => nav.evaluate((el) => el.scrollTop)).toBeLessThan(before)
  await expect(links).toHaveText(order)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page).toHaveURL('/')
})

test('the ellipsis opens a sheet, then details or members without focusing an input', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Abrir menú' }).click()
  await page.getByRole('button', { name: 'Acciones de Casa' }).tap()
  const menu = page.getByRole('dialog', { name: 'Acciones de Casa' })
  await expect(menu).toBeInViewport({ ratio: 1 })
  await expect(menu.getByRole('button')).toHaveText(['Editar', 'Compartir', 'Eliminar'])
  await expect(page.locator('input:focus, textarea:focus')).toHaveCount(0)
  await menu.getByRole('button', { name: 'Editar' }).tap()
  const details = page.getByRole('dialog', { name: 'Casa', exact: true })
  await expect(details.getByRole('button', { name: 'Detalles' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('input:focus, textarea:focus')).toHaveCount(0)
  await details.getByRole('textbox', { name: 'Nombre del backlog' }).fill('Jardín')
  await details.getByRole('textbox', { name: /Descripción/ }).fill('Semillas y herramientas')
  await details.getByRole('button', { name: 'Rosa' }).tap()
  await details.getByRole('button', { name: 'Guardar' }).tap()
  await expect(page.getByRole('link', { name: 'Jardín' }).locator('.space-dot')).toHaveClass(/rose/)
  await expect(page.getByRole('button', { name: 'Acciones de Escapadas' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Acciones de Jardín' }).tap()
  await page.getByRole('dialog').getByRole('button', { name: 'Compartir' }).tap()
  await expect(page.getByRole('button', { name: 'Miembros' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('checkbox')).toBeVisible()
  await expect(page.locator('input:focus, textarea:focus')).toHaveCount(0)
  await expect(page).toHaveURL('/')
})

test('deleting a different backlog keeps the open view and archived notes can be restored', async ({
  page,
}) => {
  await page.goto('/b/1')
  await page.getByRole('button', { name: 'Abrir menú' }).tap()
  await page.getByRole('button', { name: 'Acciones de Lecturas' }).tap()
  await page.getByRole('dialog').getByRole('button', { name: 'Eliminar' }).tap()
  const confirm = page.getByRole('dialog', { name: 'Eliminar backlog' })
  await expect(confirm).toContainText('Lecturas')
  await confirm.getByRole('button', { name: 'Eliminar backlog' }).tap()
  await expect(confirm).toHaveCount(0)
  await expect(page).toHaveURL('/b/1')
  await page.getByRole('link', { name: 'Archivo' }).tap()
  const atlas = page.locator('.note-row').filter({ hasText: 'Devolver el atlas' })
  await expect(atlas).toContainText('Sin asignar')
  await atlas.getByRole('button').tap()
  await page.getByRole('button', { name: 'Restaurar' }).tap()
  await expect(atlas).toHaveCount(0)
  await navigate(page, /^Bandeja\b/)
  await expect(atlas).toBeVisible()
})

test('capturar y usar el tablero sin arrastrar en móvil', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Bandeja de entrada' })).toBeVisible()
  await page.getByRole('textbox', { name: 'Escribir una idea' }).fill('Abrir un cuaderno')
  await page.getByRole('button', { name: 'Enviar captura' }).click()
  await page.getByRole('article').getByText('Abrir un cuaderno').click()
  await page.getByRole('combobox', { name: 'Backlog' }).selectOption({ label: 'Casa' })
  await page.getByRole('combobox', { name: 'Estado' }).selectOption({ label: 'En curso' })
  await page.getByRole('button', { name: 'Guardar', exact: true }).click()
  await page.getByRole('button', { name: 'Abrir menú' }).click()
  await expect(page.getByRole('button', { name: /Versión .*Al día.*Ver novedades/ })).toBeInViewport()
  await page.getByRole('link', { name: 'Casa' }).click()
  await page.getByRole('button', { name: 'Tablero', exact: true }).click()
  await expect(
    page.locator('.lane').filter({ hasText: 'En curso' }).getByText('Abrir un cuaderno').first(),
  ).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('el selector de archivos sigue disponible si no hay grabadora', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'MediaRecorder', { value: undefined }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Grabar', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('No se pudo grabar')
  const file = page.locator('input[type=file]')
  await file.setInputFiles({ name: 'empty.wav', mimeType: 'audio/wav', buffer: Buffer.alloc(0) })
  await expect(page.getByRole('alert')).toContainText('Selecciona un audio')
  await expect(page.getByRole('button', { name: 'Subir audio' })).toBeEnabled()
  await expect(page.getByRole('textbox', { name: 'Escribir una idea' })).toBeEditable()
})

async function recordingControls(page: Page, mode: 'grant' | 'pending' | 'denied' | 'missing' = 'grant') {
  await page.goto('/')
  return page.evaluateHandle((mode) => {
    const mic = {
      stopped: false,
      stop() {
        this.stopped = true
      },
    }
    const mediaDevices = { getUserMedia: async () => ({ getTracks: () => [mic] }) }
    Object.defineProperty(navigator, 'mediaDevices', { value: mediaDevices })
    class Recorder {
      static current: Recorder
      static isTypeSupported() {
        return true
      }
      state = 'inactive'
      ondataavailable!: (event: { data: Blob }) => void
      onerror!: () => void
      onstop!: () => void
      constructor(readonly stream: MediaStream) {}
      start() {
        Recorder.current = this
        this.state = 'recording'
      }
      chunk(content: BlobPart) {
        this.ondataavailable({ data: new Blob([content], { type: 'audio/webm' }) })
      }
      stop() {
        this.state = 'inactive'
        this.onstop()
      }
    }
    Object.defineProperty(window, 'MediaRecorder', { value: Recorder })

    const calls: string[] = []
    let lock: Lock
    let grant: () => void
    class Lock extends EventTarget {
      released = false
      async release() {
        calls.push('release')
        this.released = true
        this.dispatchEvent(new Event('release'))
      }
    }
    const wakeLock = {
      async request(type: string) {
        calls.push(type)
        if (mode === 'denied') throw new DOMException('Battery saver', 'NotAllowedError')
        if (mode === 'pending') {
          await new Promise<void>((resolve) => {
            grant = resolve
          })
        }
        lock = new Lock()
        return lock
      },
    }
    Object.defineProperty(navigator, 'wakeLock', { value: mode === 'missing' ? undefined : wakeLock })
    return {
      calls,
      mic,
      get recorder() {
        return Recorder.current
      },
      grant: () => grant(),
      revoke: () => lock.release(),
      visibility(value: DocumentVisibilityState) {
        Object.defineProperty(document, 'visibilityState', { value, configurable: true })
        document.dispatchEvent(new Event('visibilitychange'))
      },
    }
  }, mode)
}

test.describe('voice recording', () => {
  test.use({ viewport: { width: 320, height: 640 } })

  test('leaving quick capture requires confirmation and releases the microphone and screen', async ({ page }) => {
    const controls = await recordingControls(page)
    await navigate(page, 'Captura rápida')
    await page.getByRole('button', { name: 'Pulsa para grabar' }).tap()
    await expect(page.getByRole('status')).toHaveText('Pantalla activa al grabar')
    const inbox = page.getByRole('link', { name: 'Ver bandeja de entrada' })
    await inbox.tap()
    await page.getByRole('button', { name: 'Cancelar' }).tap()
    await expect(page.getByRole('button', { name: 'Detener' })).toBeEnabled()
    expect(await controls.evaluate((c) => c.mic.stopped)).toBe(false)
    await inbox.tap()
    await page.getByRole('button', { name: 'Descartar y salir' }).tap()
    await expect(page.getByRole('heading', { name: 'Bandeja de entrada' })).toBeVisible()
    await expect.poll(() => controls.evaluate((c) => c.calls)).toEqual(['screen', 'release'])
    expect(await controls.evaluate((c) => c.mic.stopped)).toBe(true)
  })

  test('keeps only a visible recording awake and reports system revocation', async ({ page }) => {
    const controls = await recordingControls(page)
    const status = page.locator('.capture-box').getByRole('status')
    await page.getByRole('button', { name: 'Grabar', exact: true }).tap()
    await expect(status).toHaveText('Pantalla activa al grabar')
    await controls.evaluate(({ recorder }) => recorder.chunk('audio'))
    await expect(page.locator('.capture-info')).toHaveText('5 B de 25 MB')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await controls.evaluate((c) => c.visibility('hidden'))
    await expect(status).toHaveCount(0)
    expect(await controls.evaluate((c) => c.calls)).toEqual(['screen', 'release'])
    await controls.evaluate((c) => c.visibility('visible'))
    await expect(status).toHaveText('Pantalla activa al grabar')
    await controls.evaluate((c) => c.revoke())
    await expect(status).toContainText('La pantalla podría apagarse')
    await controls.evaluate((c) => {
      c.visibility('hidden')
      c.visibility('visible')
    })
    await expect(status).toHaveText('Pantalla activa al grabar')
    await page.getByRole('button', { name: 'Detener' }).tap()
    await expect(page.locator('.record-preview audio')).toBeVisible()
    await expect(status).toHaveCount(0)
    await expect.poll(() => controls.evaluate((c) => c.calls)).toEqual([
      'screen', 'release', 'screen', 'release', 'screen', 'release',
    ])
  })

  test('releases a late grant after closing quick capture', async ({ page }) => {
    const controls = await recordingControls(page, 'pending')
    await page.getByRole('button', { name: 'Capturar', exact: true }).tap()
    const dialog = page.getByRole('dialog', { name: 'Nueva captura' })
    await dialog.getByRole('button', { name: 'Grabar' }).tap()
    await expect.poll(() => controls.evaluate((c) => c.calls)).toEqual(['screen'])
    await expect(dialog.getByRole('status')).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Cerrar' }).tap()
    await expect(dialog).toHaveCount(0)
    await controls.evaluate((c) => c.grant())
    await expect.poll(() => controls.evaluate((c) => c.calls)).toEqual(['screen', 'release'])
    expect(await controls.evaluate((c) => c.mic.stopped)).toBe(true)
  })

  for (const mode of ['denied', 'missing'] as const) {
    test(`a ${mode} screen lock does not prevent recording or discarding audio`, async ({ page }) => {
      const controls = await recordingControls(page, mode)
      await page.getByRole('button', { name: 'Grabar', exact: true }).tap()
      await expect(page.getByRole('status')).toContainText('La pantalla podría apagarse')
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await controls.evaluate(({ recorder }) => recorder.chunk('voice'))
      await page.getByRole('button', { name: 'Detener' }).tap()
      await expect(page.getByRole('status')).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Enviar captura' })).toBeEnabled()
      await page.getByRole('button', { name: 'Descartar audio' }).tap()
      await expect(page.getByRole('button', { name: 'Grabar', exact: true })).toBeEnabled()
    })
  }

  test('recovers chunks received before and after a recorder error for review', async ({ page }) => {
    const controls = await recordingControls(page)
    await page.getByRole('button', { name: 'Grabar', exact: true }).tap()
    await expect(page.getByRole('status')).toHaveText('Pantalla activa al grabar')
    await controls.evaluate(({ recorder }) => {
      recorder.chunk('first')
      recorder.state = 'inactive'
      recorder.onerror()
      recorder.chunk('last')
      recorder.onstop()
    })
    await expect(page.getByRole('status')).toContainText('Grabación interrumpida')
    await expect.poll(() => controls.evaluate((c) => c.calls)).toEqual(['screen', 'release'])
    const audio = page.locator('.record-preview audio[src]')
    expect(await audio.evaluate(async (el: HTMLAudioElement) => (await fetch(el.src)).text())).toBe('firstlast')
    await expect(page.locator('.capture-row')).toHaveCount(0)
    await page.getByRole('button', { name: 'Enviar captura' }).tap()
    await expect(page.getByText('Captura guardada en privado')).toBeVisible()
    await expect(page.getByText(/Grabación interrumpida/)).toHaveCount(0)
  })

  test('releases the lock on an empty failure and at the recording limit', async ({ page }) => {
    const controls = await recordingControls(page)
    const record = page.getByRole('button', { name: 'Grabar', exact: true })
    await record.tap()
    await expect(page.getByRole('status')).toHaveText('Pantalla activa al grabar')
    await controls.evaluate(({ recorder }) => {
      recorder.onerror()
      recorder.stop()
    })
    await expect(page.getByRole('alert')).toContainText('No se pudo grabar')
    await expect(page.locator('.record-preview audio')).toHaveCount(0)
    await record.tap()
    await expect(page.getByRole('status')).toHaveText('Pantalla activa al grabar')
    await controls.evaluate(({ recorder }) => recorder.chunk(new Uint8Array(25_000_000)))
    await expect(page.locator('.record-preview audio')).toBeVisible()
    await expect(page.getByRole('status')).toHaveCount(0)
    await expect.poll(() => controls.evaluate((c) => c.calls)).toEqual(['screen', 'release', 'screen', 'release'])
  })
})

test('el tamaño y la fase de audio caben en la fila de una pantalla estrecha', async ({ page }) => {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles({
    name: 'estudio.wav',
    mimeType: 'audio/wav',
    buffer: Buffer.alloc(1_250_000),
  })
  await expect(page.getByText('1,25 MB de 25 MB')).toBeVisible()
  await page.getByRole('button', { name: 'Enviar captura' }).click()
  const row = page.locator('.capture-row')
  await expect(row.getByText('En cola')).toBeVisible()
  await expect(row.getByText('Transcribiendo…')).toBeInViewport({ ratio: 1 })
  await expect(row.getByText(/1,25 MB/)).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await expect(row.getByText('Procesando…')).toBeVisible()
})
