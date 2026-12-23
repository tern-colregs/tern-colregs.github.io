import { pathToFileURL } from 'node:url'
import { open } from './preview.mjs'
import assert from 'node:assert/strict'
// Without WebGL2 the replay draws the same encounter as a true-scale plan view.
const { close, page, url, errors, shot } = await open(1000, 650)
try {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return type === 'webgl2' ? null : original.call(this, type, ...args)
    }
  })
  const offline = process.argv.includes('--offline')
  if (offline) await page.context().setOffline(true)
  // The checks read every label, so they run with details on (the page itself starts quiet).
  await page.addInitScript(() => {
    try {
      localStorage.setItem('tern-details', '1')
    } catch {}
  })
  await page.goto(offline ? pathToFileURL('TERN.html').href : url)
  await page.waitForFunction(() => document.getElementById('time').textContent.includes('/'), null, {
    timeout: 15000,
  })
  assert(await page.locator('#plan').isVisible())
  assert(!(await page.locator('video').isVisible()))
  await shot('fallback')
  const snapshot = () => page.locator('#plan').evaluate((canvas) => canvas.toDataURL())
  const original = await snapshot()
  await page.click('#panel')
  await page.waitForSelector('#mind')
  assert(original === (await snapshot()), 'the map remains in place under the overlay')
  assert.equal(await page.locator('#table-b td').count(), 16)
  assert.equal(await page.locator('#table-d tbody tr').count(), 5)
  await page.waitForSelector('.selected-cell[data-table="H"]')
  assert(original === (await snapshot()), 'Decision flow leaves the 2D track in place')
  await page.click('#close-mind')
  await page.selectOption('#case', 'O09')
  await page.waitForTimeout(400)
  await page.click('#jump')
  await page.waitForFunction(() => document.querySelector('#time').textContent.includes('32:00'))
  assert((await page.locator('#prediction-note').textContent()).includes('0.60 nmi'))
  assert(await page.locator('#forecast').isVisible())
  await page.click('#before')
  await page.waitForTimeout(120)
  const before = await snapshot()
  await page.click('#after')
  await page.waitForTimeout(120)
  assert.notEqual(before, await snapshot())
  assert.equal(await page.locator('#forecast').inputValue(), 'after')
  await shot('fallback-O09')
  assert.deepEqual(errors, [])
  console.log('Without WebGL2: plan view, switch to O09, decision passed')
} finally {
  await close()
}
