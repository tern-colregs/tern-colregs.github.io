import { open } from './preview.mjs'
const args = process.argv.slice(2)
const { page, close, url, shot, go } = await open(...(args.includes('phone') ? [390, 844] : [1366, 768]))
try {
  await page.goto(url + (args.includes('am') ? '?light=morning' : ''))
  await page.waitForSelector('.case', { state: 'attached', timeout: 10000 }).catch(() => {})
  await page.waitForTimeout(800)
  console.log(url, await page.locator('#sea').isVisible())
  for (const x of args.filter((x) => isFinite(+x))) {
    await go(+x)
    await shot((args.includes('am') ? 'am' : '') + (args.includes('phone') ? 'phone' : 'x') + x)
  }
} finally {
  await close()
}
