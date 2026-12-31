import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { open } from './preview.mjs'
// Browser checks of the single replay view: cameras, prediction, decision framework, cases, export.
const { page, close, shot, url, errors } = await open(1366, 768)
const see = async (k) => page.locator('#' + k).isVisible()
const value = async (k) => page.locator('#' + k).inputValue()
const camOn = async (k) =>
  (await page.locator(`#cams button[data-cam="${k}"]`).getAttribute('aria-pressed')) === 'true'
const wait = () => page.waitForTimeout(450)
const framing = () =>
  page.evaluate(() => {
    const { camera, orbit } = window.tern.stage
    const bounds = (id) => {
      const { left, top, width, height } = document.querySelector(id).getBoundingClientRect()
      return [left, top, width, height]
    }
    return {
      world: camera.matrixWorld.toArray().map((x) => +x.toFixed(6)),
      projection: camera.projectionMatrix.toArray().map((x) => +x.toFixed(8)),
      target: orbit.target.toArray(),
      sea: bounds('#sea'),
      deck: bounds('#deck'),
      title: bounds('#title'),
      transport: bounds('#transport'),
      time: window.tern.t,
      active: document.querySelector('#cams [aria-pressed="true"]').dataset.cam,
    }
  })
async function checkOverlay(button) {
  const before = await framing()
  await page.click(button)
  await wait()
  assert.deepEqual(await framing(), before, button + ' must leave camera, zoom and controls unchanged')
  if (button === '#panel' && (await see('mind'))) await flowEntry()
}
async function flowEntry() {
  assert.equal(await page.locator('#mind [data-page]').count(), 0)
  assert.equal(await page.locator('#table-h [data-bin]').count(), 91)
  assert.equal(await page.locator('#table-d tbody tr').count(), 5)
  assert.equal(await page.locator('#table-b [data-bin]').count(), 16)
  assert(
    await page.evaluate(() => {
      const charts = document.querySelector('#charts')
      const rect = (s) => document.querySelector(s).getBoundingClientRect()
      const shown = (s) => rect(s).height > 0
      const fits =
        charts.scrollTop === 0 &&
        charts.scrollHeight <= charts.clientHeight + 1 &&
        charts.scrollWidth <= charts.clientWidth + 1
      // Phones show table H, the branch in force and the result; wider screens show all three tables.
      if (innerWidth <= 760) {
        const path = document.querySelector('.flow').dataset.path
        return (
          fits &&
          shown('#table-h svg') &&
          shown('.result') &&
          shown('#table-d table') === (path === 'd') &&
          shown('#table-b table') === (path === 'b')
        )
      }
      return fits && ['#table-b table', '#table-d table'].every((s) => rect(s).bottom <= rect('.merge').top + 1)
    }),
    'the decision tables fit without scrolling',
  )
}

async function progress() {
  await page.selectOption('#rate', '×60')
  const playback = await page.evaluate(async () => {
    const play = document.querySelector('#play'),
      scrub = document.querySelector('#scrub')
    const samples = new Set()
    let last = -1,
      backwards = 0
    window.tern.t = 48
    play.click()
    for (let i = 0; i < 45; i++) {
      await new Promise(requestAnimationFrame)
      const { left, top, width } = scrub.getBoundingClientRect()
      samples.add([left, top, width].join('/'))
      const x = left + 7 + ((width - 14) * scrub.valueAsNumber) / Number(scrub.max)
      if (x < last) backwards++
      last = x
    }
    play.click()
    return [samples.size, backwards, window.tern.t]
  })
  assert.equal(playback[0], 1, 'timeline must remain fixed while the timer changes')
  assert.equal(playback[1], 0, 'thumb must never travel backwards')
  assert(playback[2] > 49)
  await page.selectOption('#rate', '×15')
}

async function stern() {
  const [side, ahead, direction, height] = await page.evaluate(() => {
    const { stage, pose } = window.tern,
      p = pose(),
      a = (p.heading * Math.PI) / 180
    const c = stage.camera,
      dx = c.position.x - p.x,
      dz = c.position.z + p.y
    const dir = c.getWorldDirection(c.position.clone())
    return [
      dx * Math.cos(a) + dz * Math.sin(a),
      dx * Math.sin(a) - dz * Math.cos(a),
      dir.x * Math.cos(a) + dir.z * Math.sin(a),
      c.position.y,
    ]
  })
  assert(
    Math.abs(side) < 1e-6 && ahead < 0 && Math.abs(direction) < 1e-6 && height > 0,
    'stern follows the centreline from behind',
  )
  return [Math.round(ahead * 100), Math.round(height * 100)]
}
async function trackEndpoint(tolerance) {
  const result = await page.evaluate(() => {
    const { stage, pose } = window.tern
    const p = pose(),
      line = stage.overlay.past,
      g = line.geometry.attributes
    const { reveal, total } = line.material.userData.u
    const target = reveal.value * total.value
    let i = 0
    while (i + 1 < g.instanceEnd.count && g.instanceDistanceEnd.getX(i) < target) i++
    const start = g.instanceDistanceStart.getX(i)
    const u = (target - start) / (g.instanceDistanceEnd.getX(i) - start)
    const value = (axis) => g.instanceStart[axis](i) * (1 - u) + g.instanceEnd[axis](i) * u
    return Math.hypot(value('getX') - p.x, value('getZ') + p.y)
  })
  assert(result < tolerance, 'rendered endpoint error in metres: ' + result)
}
async function cell(table, row, col) {
  const selected = page.locator('#table-' + table.toLowerCase() + ' .selected-cell')
  assert.equal(await selected.count(), 1)
  assert.equal(await selected.getAttribute('data-table'), table)
  assert.equal(await selected.getAttribute('data-row'), String(row))
  assert.equal(await selected.getAttribute('data-col'), String(col))
  // Compare the SVG geometry without including the width of the outline stroke.
  const bounds = (e) => e.getBoundingClientRect().toJSON()
  const outline = await selected.evaluate(bounds),
    bin = await page
      .locator('#table-' + table.toLowerCase() + ' [data-bin="' + row + ',' + col + '"]')
      .evaluate(bounds)
  assert(
    Object.keys(outline).every((k) => Math.abs(outline[k] - bin[k]) < 0.4),
    'outline fits the selected cell',
  )
}
try {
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
    timeout: 30000,
  })
  await wait()
  assert(await see('sea'))
  assert(!(await page.evaluate(() => document.body.classList.contains('quiet'))), 'details on as stored')
  await page.keyboard.press('i')
  assert(await page.evaluate(() => document.body.classList.contains('quiet')), 'I switches to quiet mode')
  await page.keyboard.press('i')
  assert(!(await page.evaluate(() => document.body.classList.contains('quiet'))), 'I switches details back on')
  if (page.viewportSize().width > 760) {
    // The dock keeps its layout whichever panels are open.
    const dock = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('#deck, #hud > *, #cams, #layers > *, #transport')]
          .map((e) => Object.values(e.getBoundingClientRect().toJSON()).map(Math.round).join(','))
          .join(' '),
      )
    for (const quiet of [false, true]) {
      if (quiet) await page.keyboard.press('i')
      await page.mouse.move(5, 300)
      const before = await dock()
      for (const k of ['e', 'a', 'f']) {
        await page.keyboard.press(k)
        await page.waitForTimeout(250)
        await page.mouse.move(5, 300)
        assert.equal(await dock(), before, `the dock stays put when ${k.toUpperCase()} toggles a panel`)
        await page.keyboard.press(k)
        await page.waitForTimeout(250)
      }
      if (quiet) await page.keyboard.press('i')
    }
    // The analysis keeps its elements from step to step, so labels revealed under the pointer do not flicker.
    await page.keyboard.press('f')
    await page.waitForTimeout(300)
    const kept = await page.evaluate(async () => {
      const before = document.querySelector('#table-h svg')
      window.tern.t += 30
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      const same = document.querySelector('#table-h svg') === before
      window.tern.t -= 30
      return same
    })
    assert(kept, 'the analysis updates in place when the replay step changes')
    await page.keyboard.press('f')
    // North up / head up on the ECDIS, remembered.
    const up = await page.textContent('#orient')
    await page.keyboard.press('u')
    assert.notEqual(await page.textContent('#orient'), up, 'U turns the ECDIS between north up and head up')
    await page.keyboard.press('u')
    assert.equal(await page.textContent('#orient'), up, 'U turns it back')    // let the camera settle after the panels closed
    await page.mouse.move(640, 300)
    await page.waitForTimeout(2500)
  }
  assert(!(await see('mind')), 'the presentation starts with an unobstructed view')
  assert.equal(await value('case'), 'M12')
  assert.equal(await value('run'), 'agent2')
  assert(await camOn('1'))
  const offset = await stern()
  assert.equal(await page.locator('#title h1 svg').count(), 0)
  assert.deepEqual(await page.locator('#case option').allTextContents(), [
    'Multi-ship Control',
    'Own-ship Control',
  ])
  await shot('home')
  assert.equal(await page.textContent('#contact'), 'overtaking · S2')
  const paused = await page.screenshot()
  await wait()
  assert(paused.equals(await page.screenshot()), 'sea, sky and wake stay still when paused')
  await page.selectOption('#light', 'morning')
  await wait()
  assert(!paused.equals(await page.screenshot()), 'switching light redraws the paused view')
  await shot('morning')
  await page.selectOption('#light', 'day')
  await page.locator('#light').blur()
  await wait()
  if (!process.argv.includes('--quick')) {
    for (const size of [3840, 7680]) {
      const ready = page.waitForEvent('download', { timeout: 65000 })
      await page.keyboard.press(size === 3840 ? 'p' : 'Shift+p')
      const download = await ready
      const file = '.tmp/' + size + '.png'
      await download.saveAs(file)
      const buf = readFileSync(file)
      console.log(size, 'PNG', buf.length)
      assert.equal(buf.readUInt32BE(16), size)
      assert.equal(buf.readUInt32BE(20), (size * 9) / 16)
      assert(buf.length > 500000)
      assert.equal(
        await page.locator('#sea').evaluate((e) => e.clientWidth),
        1366,
        'export leaves the view as it is',
      )
    }
  }
  const clip = { x: 0, y: 95, width: 806, height: 500 }
  const before = await page.screenshot({ clip })
  await checkOverlay('#panel')
  assert(await see('mind'))
  assert((await page.locator('#mind').boundingBox()).x > 870, 'analysis floats on the right')
  assert(before.equals(await page.screenshot({ clip })), 'analysis leaves the uncovered scene identical')
  await shot('flow-entry')
  assert.equal(await page.textContent('.result strong'), 'Hold course')
  assert.equal(await page.getAttribute('.flow', 'data-path'), 'hold')
  assert.equal(await page.locator('#table-b .selected-cell').count(), 0, 'no return draw while on plan')
  assert.equal(await page.getAttribute('#table-d [aria-current]', 'data-role'), 'OVERTAKING')
  await cell('H', 6, 6)
  assert(
    await page.evaluate(() => {
      const el = (s) => document.querySelector(s),
        n = (node, key) => Number(node.getAttribute(key))
      const first = el('[data-bin="0,0"]'),
        last = el('[data-bin="12,6"]')
      const check = (axis, count) => {
        const a = n(first, axis) - 0.6,
          b = n(last, axis) + n(last, axis === 'x' ? 'width' : 'height') + 0.6
        return [...document.querySelectorAll('[data-edge-' + axis + ']')].every(
          (t) => Math.abs(n(t, axis) - (a + ((b - a) * n(t, 'data-edge-' + axis)) / count)) < 0.001,
        )
      }
      return (
        check('x', 7) &&
        check('y', 13) &&
        last.getBoundingClientRect().bottom < el('[data-edge-x="0"]').getBoundingClientRect().top
      )
    }),
    'Table H axes follow the bin edges and clear the last row',
  )
  await checkOverlay('#panel')
  await checkOverlay('#panel')
  // first command of S1 in TERN run 2: step 5, 0.06 nmi forecast, 0.62 nmi after the turn
  await page.click('#jump')
  await wait()
  assert.equal(await value('scrub'), '150')
  assert(await camOn('3'))
  assert(await see('distance'))
  await flowEntry()
  assert.equal(await value('forecast'), 'after')
  assert.equal(await page.textContent('#forecast-title'), 'S1 turns 7° left')
  assert((await page.textContent('#why')).includes('overtaking R1'))
  assert.equal(await page.textContent('#present'), '0.06 nmi')
  assert.equal(await page.textContent('#selected'), '0.62 nmi')
  assert.equal(await page.textContent('#gain'), '+0.56 nmi')
  assert.equal(await page.textContent('.result strong'), 'Turn 7° left')
  assert.equal(await page.textContent('#flow-time'), 'S1 · 02:30')
  assert.equal(await page.getAttribute('.flow', 'data-path'), 'd')
  await cell('H', 1, 5)
  assert((await page.textContent('#table-h dl')).includes('5.65%'))
  assert((await page.textContent('#table-h dl')).includes('5.33%'))
  await shot('decision')
  await checkOverlay('#before')
  assert((await page.locator('#distance').textContent()).startsWith('0.06 nmi'))
  const cpa = await page.locator('#distance').boundingBox()
  await checkOverlay('#panel')
  assert.deepEqual(await page.locator('#distance').boundingBox(), cpa, 'the CPA stays in place')
  await shot('cpa')
  await page.click('#panel')
  assert.equal(await page.textContent('#contact'), 'overtaking · R1')
  await page.click('#after')
  await wait()
  assert((await page.locator('#distance').textContent()).startsWith('0.62 nmi'))
  await page.selectOption('#forecast', 'fan')
  await wait()
  assert(!(await see('distance')))
  await shot('fan')
  await page.selectOption('#forecast', 'auto')
  await page.locator('#forecast').blur()
  await page.keyboard.press('h')
  assert(!(await see('mind')))
  assert(!(await see('prediction-note')))
  await page.keyboard.press('h')
  assert(await see('prediction-note'))
  await page.keyboard.press('2')
  await wait()
  assert(await camOn('2'))
  await shot('bridge')
  await checkOverlay('#panel')
  await checkOverlay('#keys')
  await checkOverlay('#close-keys')
  await checkOverlay('#panel')
  await page.keyboard.press('1')
  await wait()
  await checkOverlay('#prediction')
  await checkOverlay('#prediction')
  if (await see('mind')) await checkOverlay('#close-mind')
  assert((await page.locator('#prediction-note').boundingBox()).x > 870, 'Forecast opens on the right')
  await shot('forecast')
  await checkOverlay('#panel')
  assert(await see('mind'))
  assert(await see('prediction-note'), 'forecast and analysis stay open together')
  assert(
    (await page.locator('#prediction-note').boundingBox()).x +
      (await page.locator('#prediction-note').boundingBox()).width <
      (await page.locator('#mind').boundingBox()).x,
    'the forecast card moves left of the analysis',
  )
  await checkOverlay('#close-mind')
  assert(await see('prediction-note'))
  await checkOverlay('#panel')
  await page.click('#play')
  await wait()
  await page.click('#play')
  assert(+(await value('scrub')) > 150)
  await page.evaluate(() => {
    window.tern.t = 1620
  })
  await wait()
  assert.deepEqual(await stern(), offset, 'same camera offset after manoeuvring')
  await trackEndpoint(0.01)
  assert.equal(await page.getAttribute('.flow', 'data-path'), 'b')
  await cell('B', 4, 0)
  assert.equal(await page.locator('#table-h .selected-cell').count(), 1)
  await flowEntry()
  assert.equal(await page.textContent('.result strong'), 'Resume plan')
  await shot('return')
  await page.keyboard.press('f')
  await wait()
  assert(!(await see('mind')))
  await page.keyboard.press('f')
  await wait()
  await flowEntry()
  assert.equal(await page.locator('.flow').getAttribute('data-branch'), '3')
  await page.selectOption('#run', 'crew0')
  assert(await page.locator('#panel').isDisabled())
  await page.evaluate(() => {
    window.tern.t = 722.5
  })
  await wait()
  await trackEndpoint(0.04)
  await page.selectOption('#run', 'agent2')
  await page.selectOption('#ship', 'S3')
  await page.click('#jump')
  await wait()
  assert.equal(await value('scrub'), '240')
  await page.selectOption('#case', 'O09')
  await wait()
  assert.equal(await value('case'), 'O09')
  assert.equal(await value('run'), 'agent1')
  await page.click('#jump')
  await wait()
  assert.equal(await value('scrub'), '1920')
  await page.selectOption('#forecast', 'after')
  await wait()
  assert((await page.locator('#distance').textContent()).startsWith('0.60 nmi'))
  await page.click('#panel')
  await wait()
  assert.equal(await page.textContent('.result strong'), 'Turn 9° right')
  assert.equal(await page.textContent('#flow-time'), 'S1 · 32:00')
  await cell('H', 4, 2)
  await shot('o09decision')
  await page.click('#panel')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await wait()
  await shot('mobile')
  await checkOverlay('#panel')
  await cell('H', 4, 2)
  await checkOverlay('#close-mind')
  assert(
    await page.evaluate(() => {
      const rect = (s) => document.querySelector(s).getBoundingClientRect()
      const c = rect('#distance')
      return (
        c.top > rect('#prediction-note').bottom && c.bottom < rect('#controls').top && c.right <= innerWidth
      )
    }),
    'mobile CPA readout is clear of menus and transport',
  )
  assert(await see('case'))
  await page.click('#before')
  await wait()
  assert((await page.textContent('#distance')).startsWith('0.22 nmi'))
  await shot('mobile-cpa')
  await page.click('#keys')
  assert(await see('shortcuts'))
  await page.keyboard.press('Escape')
  assert(!(await see('shortcuts')))
  await page.evaluate(() => {
    window.tern.t = 2160
  })
  await page.click('#panel')
  await wait()
  await cell('B', 0, 0)
  assert.equal(await page.textContent('.result strong'), 'Return blocked')
  await page.selectOption('#run', 'agent4')
  await page.evaluate(() => {
    window.tern.t = 143 * 30
  })
  await page.waitForFunction(
    () =>
      document.querySelector('#flow-time').textContent === 'S1 · 71:30' &&
      document.getElementById('scrub').value === '4290',
  )
  await cell('H', 12, 2)
  await progress()
  await page.setViewportSize({ width: 1280, height: 720 })
  await wait()
  await flowEntry()
  await progress()
  assert.deepEqual(errors, [])
  console.log('Browser checks passed')
} finally {
  await close()
}
