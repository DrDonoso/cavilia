import { expect, test, type Locator } from '@playwright/test'

test.use({ locale: 'es-ES' })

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

async function pointIn(link: Locator) {
  return link.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return { x: rect.left + 40, y: rect.top + rect.height / 2 }
  })
}

async function touchOn(link: Locator, browserName: string) {
  const page = link.page()
  const session = browserName === 'chromium' ? await page.context().newCDPSession(page) : null
  return async (step: 'down' | 'move' | 'up', point: { x: number; y: number }) => {
    if (session) {
      const types = { down: 'touchStart', move: 'touchMove', up: 'touchEnd' } as const
      await session.send('Input.dispatchTouchEvent', {
        type: types[step],
        touchPoints: step === 'up' ? [] : [point],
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

test('arrastrar un backlog lo mueve y soltar sin mover abre la edición', async ({ page, browserName }) => {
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
  const edit = page.getByRole('dialog', { name: 'Editar Casa' })
  await expect(edit).toBeVisible()
  await edit.getByRole('button', { name: 'Cancelar' }).tap()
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

test('el menú de la barra lateral permite editar un backlog sin navegar', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Abrir menú' }).click()
  await page.getByRole('button', { name: 'Editar Casa' }).tap()
  const menu = page.getByRole('dialog', { name: 'Editar Casa' })
  await expect(menu).toBeInViewport({ ratio: 1 })
  await menu.getByRole('textbox', { name: 'Nombre del backlog' }).fill('Jardín')
  await menu.getByRole('button', { name: 'Rosa' }).tap()
  await menu.getByRole('button', { name: 'Guardar' }).tap()
  await expect(page.getByRole('link', { name: 'Jardín' }).locator('.space-dot')).toHaveClass(/rose/)
  await expect(page.getByRole('button', { name: 'Editar Escapadas' })).toHaveCount(0)
  await expect(page).toHaveURL('/')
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
