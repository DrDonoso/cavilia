import { readFile, writeFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'

const svg = await readFile('public/cavilia.svg')
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  for (const [name, size, padding] of [
    ['apple-touch-icon', 180, 0.13],
    ['icon-192', 192, 0.12],
    ['icon-512', 512, 0.12],
    ['icon-maskable', 512, 0.18],
  ]) {
    const png = await page.evaluate(
      async ({ src, size, padding }) => {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = size
        const context = canvas.getContext('2d')
        context.fillStyle = '#fff'
        context.fillRect(0, 0, size, size)
        const img = new Image()
        img.src = src
        await img.decode()
        const pad = size * padding
        context.drawImage(img, pad, pad, size - pad * 2, size - pad * 2)
        return canvas.toDataURL('image/png').split(',')[1]
      },
      { src: `data:image/svg+xml;base64,${svg.toString('base64')}`, size, padding },
    )
    await writeFile(`public/${name}.png`, Buffer.from(png, 'base64'))
  }
} finally {
  await browser.close()
}
