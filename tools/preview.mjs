import { chromium } from 'playwright-core'
import { preview } from 'vite'
import { mkdirSync } from 'node:fs'
mkdirSync('.tmp', { recursive: true })
export async function open(width = 1440, height = 900, settings = {}) {
  const server = await preview({ base: '/TERN_Page/', preview: { host: '127.0.0.1', port: 4476 } })
  const browser = await chromium
    .launch({
      channel: process.env.BROWSER_CHANNEL || 'chrome',
      headless: true,
      args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    })
    .catch((e) => {
      server.httpServer.close()
      throw e
    })
  const page = await browser.newPage({ viewport: { width, height }, ...settings })
  const errors = []
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.log('PAGE', e.stack?.slice(0, 1200))
  })
  page.on('console', (m) => {
    if (['warning', 'error'].includes(m.type) && errors.length < 6) {
      console.log(m.type(), m.text().slice(0, 1800))
      if (m.type() === 'error') errors.push(m.text())
    }
  })
  page.on('response', (r) => {
    if (r.status() >= 400) console.log(r.url(), r.status())
  })
  const url = server.resolvedUrls.local[0]
  const close = async () => {
    await browser.close()
    server.httpServer.close()
  }
  const go = async (x) => {
    await page.evaluate((x) => scrollTo(0, Math.round(x * innerHeight)), x)
    await page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done))),
        ),
    )
  }
  const shot = async (name) => {
    await page.screenshot({ path: '.tmp/' + name + '.jpg', quality: 92, timeout: 30000 })
    console.log(name)
  }
  return { close, go, shot, page, errors, url }
}
