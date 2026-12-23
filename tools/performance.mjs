import { open } from './preview.mjs'
const { page, url, close } = await open(1920, 1080)
try {
  await page.addInitScript(() => {
    const proto = WebGL2RenderingContext.prototype
    window.counters = [0, 0]
    for (const fn of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
      const orig = proto[fn]
      proto[fn] = function (...args) {
        const n = fn.includes('Elements') ? args[1] : args[2]
        const repeat = fn.endsWith('Instanced') ? args.at(-1) : 1
        window.counters[0]++
        if (args[0] === this.TRIANGLES) window.counters[1] += (n * repeat) / 3
        return orig.apply(this, args)
      }
    }
  })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 70,
    downloadThroughput: 1.25e6,
    uploadThroughput: 400000,
  })
  await page.goto(url, { waitUntil: 'commit' })
  await page.waitForFunction(() => document.querySelector('#view').classList.contains('ready'))
  console.log(
    'First rendered frame, ms (10 Mbps, 70 ms, local preview):',
    await page.evaluate(() => Math.round(performance.now())),
  )
  await page.waitForTimeout(500)
  console.log(
    await page.evaluate(() => {
      const gl = document.querySelector('#sea').getContext('webgl2'),
        debug = gl.getExtension('WEBGL_debug_renderer_info')
      return [
        debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL),
        performance.getEntriesByType('resource').reduce((sum, r) => sum + r.transferSize, 0),
      ]
    }),
  )
  for (const [width, height] of [
    [1920, 1080],
    [2560, 1440],
  ]) {
    await page.setViewportSize({ width, height })
    for (const x of ['stern', 'before', 'fan']) {
      if (x === 'stern') {
        if (await page.locator('#prediction-note').isVisible()) await page.click('#close-forecast')
        await page.click('[data-cam="1"]')
        await page.evaluate(() => {
          window.tern.t = 0
        })
      } else {
        await page.click('#jump')
        // Keep the forecast visible during playback via the persistent Forecast layer.
        await page.click('#prediction')
        await page.click('#prediction')
        await page.selectOption('#forecast', x)
      }
      await page.click('#play')
      await page.waitForTimeout(400)
      console.log(
        width,
        height,
        'stage',
        x,
        await page.evaluate(async () => {
          const sleep = () => new Promise((resolve) => requestAnimationFrame(resolve))
          const start = await sleep()
          window.counters = [0, 0]
          let end = start,
            n = 0
          while (end - start < 1800) {
            end = await sleep()
            n++
          }
          return [
            Math.round((n * 1000) / (end - start)) + ' fps',
            ...window.counters.map((v) => Math.round(v / n)),
          ]
        }),
      )
      await page.click('#play')
    }
  }
} finally {
  await close()
}
