import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { preview } from 'vite'

const directory = join('..', 'docs', 'screenshots')
await mkdir(directory, { recursive: true })
const browser = await chromium.launch()
const server = await preview({
  build: { outDir: 'dist-demo' },
  preview: { port: 4188, host: '127.0.0.1', strictPort: true },
})
async function capture(page, name) {
  await page.evaluate(() => document.fonts.ready)
  await page.mouse.move(0, 0)
  await page.screenshot({ path: join(directory, `${name}.png`), animations: 'disabled', caret: 'hide' })
}

try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 880 }, locale: 'en-US' })
  await page.goto('http://127.0.0.1:4188/')
  await page.getByText('A reading nook by the window').waitFor()
  await capture(page, 'inbox')
  await page.getByText('Try natural inks for the covers').click()
  await page.getByRole('dialog').waitFor()
  await capture(page, 'review')
  await page.keyboard.press('Escape')
  await page.getByRole('link', { name: /Design studio/ }).click()
  await page.getByRole('button', { name: 'Board', exact: true }).click()
  await capture(page, 'board')
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  await page.getByText('Sam Mora').waitFor()
  await capture(page, 'sharing')
  const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    locale: 'es-ES',
  })
  await mobile.goto('http://127.0.0.1:4188/')
  await mobile.getByText('Un rincón de lectura junto a la ventana').waitFor()
  await capture(mobile, 'mobile-inbox')
  await mobile.getByText('Probar tintas naturales para las portadas').click()
  await mobile.getByRole('dialog').waitFor()
  await capture(mobile, 'mobile-review')
} finally {
  await browser.close()
  await server.close()
}
