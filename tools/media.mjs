// Render the scroll sequence from the production build. Requires Chrome + FFmpeg.
import { open } from './preview.mjs'
import { mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
const run = (...args) =>
  execFileSync(process.env.FFMPEG || 'ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' })
mkdirSync('public/media', { recursive: true })
mkdirSync('.tmp/frames', { recursive: true })
const { close, page, url, go, errors } = await open(1280, 720)
try {
  await page.goto(url)
  await page.locator('.case').nth(1).waitFor({ state: 'attached' })
  await page.keyboard.press('h')
  await page.waitForTimeout(600)
  await page.screenshot({ path: '.tmp/hero.png' })
  run('-i', '.tmp/hero.png', '-quality', '87', 'public/media/poster.webp')
  for (let i = 0; i < 168; i++) {
    await go(i / 24)
    if (errors.length) throw Error(errors[0])
    await page.screenshot({ path: '.tmp/frames/' + String(i).padStart(3, '0') + '.jpg', quality: 92 })
    if (i % 24 === 0) console.log('Stage', i / 24)
  }
  run(
    '-framerate',
    '12',
    '-i',
    '.tmp/frames/%03d.jpg',
    '-c:v',
    'libx264',
    '-crf',
    '24',
    '-g',
    '6',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    'public/media/replay.mp4',
  )
} finally {
  await close()
}
