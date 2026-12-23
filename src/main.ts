import * as T from 'three'
import { asset } from './asset'
import './style.css'
import { byId } from './dom'
import { loadCase, motion, clock, clamp, nmi, type SceneData, type Ship, type Command } from './data'
import { stern, bridge } from './story'
import { panel, turnName } from './panel'
import type { Stage } from './render'
import { plan } from './plan'
import { draw as drawChart, picture, type Chart, type Target } from './ecdis'

// One view: the encounter replay with three cameras, the prediction layer and the decision framework panel.
const select = (k: string) => byId<HTMLSelectElement>(k)
const btn = (k: string) => byId<HTMLButtonElement>(k)
const slider = byId<HTMLInputElement>('scrub')
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const mind = byId('mind'),
  charts = byId('charts'),
  hover = byId('hover'),
  note = byId('prediction-note'),
  video = byId<HTMLVideoElement>('still')
let stage: Stage | undefined
let ready = false
let data: SceneData
let playing = false,
  prediction: false | 'overlay' | 'decision' = false,
  showMind = false,
  loading = false
let t = 0,
  run = '',
  follow: Ship,
  cam = '1',
  anim = 0,
  last = 0,
  version = ''
let held = false
let framing: Command | undefined
let lastLayout = '',
  lastDraw = ''
let pointer: number[] | undefined,
  selection = '',
  hideTimer = 0
const pressed = (k: string, state: boolean) => btn(k).setAttribute('aria-pressed', String(state))
function message(s: string) {
  byId('notice').textContent = s
  byId('notice').hidden = false
  clearTimeout(hideTimer)
  hideTimer = window.setTimeout(() => (byId('notice').hidden = true), 3500)
}
function links() {
  const { hostname, pathname } = location
  const repo =
    import.meta.env.VITE_CODE_URL ||
    (hostname.endsWith('.github.io')
      ? 'https://github.com/' + hostname.split('.')[0] + '/' + (pathname.split('/')[1] || hostname)
      : '')
  const code = byId<HTMLAnchorElement>('code-link')
  if (repo) code.href = repo
  code.hidden = !repo                                        // the links start hidden in index.html: shown only when they have a target
  const paper = byId<HTMLAnchorElement>('paper-link')
  if (import.meta.env.VITE_PAPER_URL) paper.href = import.meta.env.VITE_PAPER_URL
  paper.hidden = !import.meta.env.VITE_PAPER_URL
}
function play(on: boolean) {
  playing = on
  btn('play').innerHTML = on
    ? '<svg viewBox="0 0 20 20"><rect x="6" y="5" width="2.4" height="10"/><rect x="11.6" y="5" width="2.4" height="10"/></svg>'
    : '<svg viewBox="0 0 20 20"><path d="M7 4.8 15.4 10 7 15.2Z"/></svg>'
  btn('play').setAttribute('aria-label', on ? 'Pause' : 'Play')
}
const pose = () => motion(data, run, follow.label, t)!
function setCam(k: string) {
  framing = undefined
  cam = k
  document.body.classList.toggle('free', k === '3' && !!stage)
  document
    .querySelectorAll<HTMLButtonElement>('#cams button')
    .forEach((b) => pressed2(b, b.dataset.cam === k))
  if (!stage) return
  // The free camera starts from the present view as it is.
  if (k === '3') stage.startFree(pose(), follow.L)
  else stage.orbit.enabled = false
}
const pressed2 = (b: HTMLButtonElement, s: boolean) => b.setAttribute('aria-pressed', String(s))
function chooseShip() {
  follow = data.ships.find((v) => v.label === select('ship').value)!
  selection = ''
  prediction = false
  framing = undefined
  version = ''
  const available = !!data.decisions[run]?.some((d) => d.ship === follow.label)
  btn('jump').disabled = btn('prediction').disabled = !available
  if (btn('panel').disabled) showMind = false
  // Marks on the timeline: the commands of the followed ship in this run.
  const end = (data.steps - 1) * data.step_s
  // Turns are coral; the steps where the ship resumes its plan are mint.
  const returns = (data.decision_steps[run]?.[follow.label] ?? []).filter((r) => r[15] === 'return')
  byId('ticks').innerHTML =
    (data.decisions[run] ?? [])
      .filter((c) => c.ship === follow.label)
      .map((c) => `<i title="Turn at ${clock(c.t)}" style="left:${((100 * c.t) / end).toFixed(2)}%"></i>`)
      .join('') +
    returns
      .map(
        (r) =>
          `<i class="return" title="Resume plan at ${clock(r[0] * data.step_s)}" style="left:${((100 * r[0] * data.step_s) / end).toFixed(2)}%"></i>`,
      )
      .join('')
  if (cam === '3' && stage) setCam('1')
}
function chooseRun() {
  run = select('run').value
  const old = select('ship').value
  select('ship').replaceChildren(...Object.keys(data.runs[run].tracks).map((k) => new Option(k, k)))
  if (data.runs[run].tracks[old]) select('ship').value = old
  btn('panel').disabled = !data.decision_steps[run]
  chooseShip()
}
async function open(code: string) {
  if (loading) return
  loading = true
  byId('setup').inert = true
  byId('controls').inert = true
  try {
    play(false)
    prediction = false
    t = 0
    select('forecast').value = 'auto'
    data = await loadCase(code)
    select('case').value = code
    select('run').replaceChildren(
      ...Object.entries(data.runs).map(
        ([k, r]) => new Option(k === 'crew0' ? 'Recorded' : r.name.replace(' run ', ' '), k),
      ),
    )
    select('run').value = data.featured
    select('ship').replaceChildren()
    slider.max = String((data.steps - 1) * data.step_s)
    byId('duration').textContent = ' / ' + clock(+slider.max)
    if (stage) {
      stage.orbit.enabled = false
      await stage.load(data)
    }
    chooseRun()
    setCam('1')
    if (!stage) {
      byId('cams').hidden = true
      btn('save').hidden = true
      byId('plan').hidden = false
      video.hidden = true
      document.body.classList.add('two-d')
    }
  } catch (err) {
    console.error(err)
    message('Unable to open this encounter.')
  } finally {
    loading = false
    byId('setup').inert = false
    byId('controls').inert = false
  }
}
function nearest() {
  const options = data.decisions[run]?.filter((c) => c.ship === follow.label) ?? []
  return options.reduce((best, c) => (Math.abs(c.t - t) < Math.abs(best.t - t) ? c : best), options[0])
}
function jump() {
  const cmds = data.decisions[run]?.filter((c) => c.ship === follow.label)
  if (!cmds?.length) return
  play(false)
  const cmd = cmds.find((c) => c.t > t + 0.01) ?? cmds[0]
  t = cmd.t
  // The decision view keeps its comparison legend to the left of the tracks.
  prediction = 'decision'
  select('forecast').value = 'after'
  if (innerWidth <= 980) showMind = false
  if (stage) setCam('3')
  framing = cmd
  lastLayout = ''
}
function forecast(on: boolean) {
  prediction = on ? 'overlay' : false
  if (on) select('forecast').value = 'auto'
}
function fit(cmd: Command, space: ReturnType<typeof viewport>) {
  if (!stage) return
  // Fit both CPA endpoints and the two vessels at the command time.
  const points = [
    ...cmd.own_path_before,
    ...cmd.tgt_path_before,
    ...cmd.own_path_after,
    ...cmd.tgt_path_after,
  ]
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1])
  const left = Math.min(...xs),
    right = Math.max(...xs),
    top = Math.max(...ys),
    bottom = Math.min(...ys)
  const center = stage.camera.position.clone().set((left + right) / 2, 0, -(top + bottom) / 2)
  // Compose the decision once. Reserve the same space even with the panel closed.
  let x0 = 0,
    x1 = innerWidth
  if (innerWidth > 980) {
    const panelStyle = getComputedStyle(mind)
    x0 = byId('controls').offsetLeft + parseFloat(getComputedStyle(note).width)
    x1 -= parseFloat(panelStyle.right) + parseFloat(panelStyle.width)
  }
  const height = Math.max(
    ((right - left) * innerHeight) / Math.max(100, x1 - x0 - 110),
    ((top - bottom) * innerHeight) / Math.max(40, space.height - (space.height < 210 ? 32 : 112)),
  )
  const distance = Math.max(follow.L * 3, height * 1.02)
  const camera = stage.camera
  const altitude = Math.min(distance, 55000)
  const frameHeight = 2 * altitude * Math.tan((59 * Math.PI) / 360)
  center.x += (frameHeight * (innerWidth - x0 - x1)) / (2 * innerHeight)
  center.z += (0.5 - (space.top + space.height / 2) / innerHeight) * frameHeight
  camera.position.copy(center)
  camera.position.y = altitude
  stage.orbit.maxDistance = Math.max(15000, camera.position.y * 1.1)
  camera.position.z += camera.position.y * 0.11
  camera.lookAt(center)
  camera.fov = 59
  camera.updateProjectionMatrix()
  const p = pose()
  stage.anchor.set(p.x, 0, -p.y)
  stage.orbit.target.copy(center)
}
function capture(large = false) {
  if (!stage) return
  const width = large ? 7680 : Number(select('quality').value)
  try {
    stage.save(width, byId<HTMLInputElement>('ar').checked, `TERN-${data.case}-${run}-${Math.round(t)}s`)
  } catch (err) {
    console.error(err)
    message('Image export failed. Try the smaller resolution.')
  }
}
// Floating panels never participate in the scene layout. Only an explicit
// decision jump uses the space between the fixed header and playback controls.
function viewport() {
  const portrait = innerWidth <= 760 && innerHeight > innerWidth
  const top = byId('title').offsetHeight + (framing && portrait ? 195 : 0)
  const bottom = byId('controls').getBoundingClientRect().top
  return { width: innerWidth, height: Math.max(90, bottom - top), top }
}
function help(show: boolean) {
  byId('shortcuts').hidden = !show
  btn('keys').setAttribute('aria-expanded', String(show))
}
function bind() {
  byId('title').addEventListener('change', (e) => {
    if (e.target instanceof HTMLSelectElement) e.target.blur()
  })
  select('case').onchange = () => open(select('case').value)
  select('run').onchange = chooseRun
  select('ship').onchange = chooseShip
  document
    .querySelectorAll<HTMLButtonElement>('#cams button')
    .forEach((b) => (b.onclick = () => setCam(b.dataset.cam!)))
  btn('jump').onclick = jump
  setDetails(details)
  btn('details').onclick = () => setDetails(!details)
  byId('ecdis').onpointerenter = () => {
    chartOver = true
    chartKey = ''
  }
  byId('ecdis').onpointerleave = () => {
    chartOver = false
    chartKey = ''
  }
  btn('chart-toggle').onclick = () => {
    chartOn = !chartOn
    chartKey = ''
  }
  orient(chart.up)
  btn('orient').onclick = () => orient(chart.up === 'head' ? 'north' : 'head')
  select('range').onchange = () => {
    chartKey = ''
    select('range').blur()
  }
  chart.canvas.onpointermove = (e) => {
    const r = chart.canvas.getBoundingClientRect()
    const x = e.clientX - r.left,
      y = e.clientY - r.top
    let best: (typeof chart.hits)[number] | undefined,
      d = 14
    for (const h of chart.hits) {
      const k = Math.hypot(h.x - x, h.y - y)
      if (k < d) [best, d] = [h, k]
    }
    chartHover = best && { label: best.label, x: e.clientX, y: e.clientY }
  }
  chart.canvas.onpointerleave = () => (chartHover = undefined)
  btn('keys').onclick = () => help(!!byId('shortcuts').hidden)
  btn('close-keys').onclick = () => {
    help(false)
    btn('keys').focus()
  }
  btn('close-mind').onclick = () => {
    showMind = false
    btn('panel').focus()
  }
  btn('before').onclick = () => (select('forecast').value = 'before')
  btn('after').onclick = () => (select('forecast').value = 'after')
  btn('close-forecast').onclick = () => {
    forecast(false)
    btn('prediction').focus()
  }
  document.addEventListener('pointerdown', (e) => {
    if (e.target instanceof Element && !e.target.closest('#keys,#shortcuts')) help(false)
  })
  btn('fullscreen').hidden = !document.fullscreenEnabled
  btn('fullscreen').onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch {
      message('Full screen is unavailable in this window.')
    }
  }
  document.onfullscreenchange = () => {
    const full = !!document.fullscreenElement
    pressed('fullscreen', full)
    const title = full ? 'Exit full screen' : 'Full screen'
    btn('fullscreen').title = title
    btn('fullscreen').setAttribute('aria-label', title)
  }
  select('light').value = stage?.warm ? 'morning' : 'day'
  select('light').onchange = () => {
    if (!stage) return
    stage.warm = select('light').value === 'morning'
    stage.water.lighting(stage.warm)
  }
  slider.onpointermove = (e) => {
    const r = slider.getBoundingClientRect()
    const tip = byId('seek-time')
    tip.hidden = false
    const f = clamp((e.clientX - r.left - 7) / (r.width - 14))
    tip.textContent = clock(f * Number(slider.max))
    tip.style.left = 100 * f + '%'
  }
  slider.onpointerleave = () => (byId('seek-time').hidden = true)
  btn('play').onclick = () => {
    if (t >= +slider.max) t = 0
    play(!playing)
  }
  btn('prediction').onclick = () => forecast(!prediction)
  btn('panel').onclick = () => {
    showMind = !showMind
  }
  btn('save').onclick = () => capture()
  slider.oninput = () => {
    play(false)
    t = +slider.value
  }
  addEventListener('keydown', (ev) => {
    if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.repeat || loading || !data) return
    const key = ev.key.toLowerCase()
    if (key === 'escape') {
      if (!byId('shortcuts').hidden) help(false)
      else if (document.body.classList.contains('clean')) document.body.classList.remove('clean')
      else if (showMind) showMind = false
      else if (prediction) forecast(false)
      else selection = ''
      return
    }
    if (key === 'h') return void document.body.classList.toggle('clean')
    if (key === 'p') {
      ev.preventDefault()
      return capture(ev.shiftKey)
    }
    if (
      ev.target instanceof HTMLSelectElement ||
      (ev.target instanceof HTMLInputElement && ev.target !== slider)
    )
      return
    if (key === ' ') {
      if (ev.target instanceof HTMLButtonElement && ev.target.matches(':focus-visible')) return
      ev.preventDefault()
      btn('play').click()
    }
    if (key === 'a') btn('prediction').click()
    if (key === 'f') btn('panel').click()
    if (key === 'e') btn('chart-toggle').click()
    if (key === 'u' && chartOn) btn('orient').click()
    if (key === 'i') btn('details').click()
    if ('123'.includes(key)) setCam(key)
  })
  stage?.orbit.addEventListener('start', () => (framing = undefined))
  const canvas = byId('sea')
  canvas.onpointermove = (e) => (pointer = [e.clientX, e.clientY])
  canvas.onpointerleave = () => (pointer = undefined)
  let start = [0, 0]
  canvas.onpointerdown = (e) => (start = [e.clientX, e.clientY])
  canvas.onclick = (e) => {
    if (!stage || Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 5) return
    const hit = stage.pick(e.clientX, e.clientY)
    selection = hit && selection !== hit.s.label ? hit.s.label : ''
    pointer = undefined
  }
}
// The ship under the pointer: the mesh hit by the ray, else the nearest ship drawn within 26 px of the pointer
// (distant ships are only a few pixels tall).
function near(x: number, y: number) {
  if (!stage) return
  const hit = stage.pick(x, y)
  if (hit) return hit
  let best: ReturnType<typeof stage.pick>,
    d = 26
  for (const e of stage.fleet.entries.values()) {
    if (!e.mesh.visible) continue
    const p = e.mesh.position.clone().project(stage.camera)
    if (p.z > 1) continue
    const k = Math.hypot(((p.x + 1) * innerWidth) / 2 - x, ((1 - p.y) * innerHeight) / 2 - y)
    if (k < d) [best, d] = [e, k]
  }
  return best
}
function inspect() {
  if (document.body.classList.contains('clean') || !data) return void (hover.hidden = true)
  let label = '',
    at: [number, number] | undefined
  if (chartHover) {
    label = chartHover.label
    at = [chartHover.x, chartHover.y]
  } else if (stage && (selection || pointer)) {
    const obj = selection ? stage.fleet.entries.get(selection) : near(pointer![0], pointer![1])
    if (obj?.pose) {
      const p = obj.mesh.position.clone().project(stage.camera)
      if (Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)) <= 1) {
        label = obj.s.label
        at = [((p.x + 1) * innerWidth) / 2, ((1 - p.y) * innerHeight) / 2]
      }
    }
  }
  const view = label ? picture(data, run, follow, t) : undefined
  const v = label === follow.label ? view?.own : view?.targets.find((x) => x.s.label === label)
  if (!v || !at) return void (hover.hidden = true)
  const html = card(v, label === follow.label)
  if (hover.innerHTML !== html) hover.innerHTML = html
  hover.hidden = false
  const w = hover.offsetWidth,
    h = hover.offsetHeight
  // Right of the ship when there is room, else left of it; always clear of the header and the controls.
  const x = at[0] + 22 + w < innerWidth - 10 ? at[0] + 22 : at[0] - 22 - w
  hover.style.left = clamp(x, 8, innerWidth - w - 8) + 'px'
  hover.style.top = clamp(at[1] - h / 2, byId('title').offsetHeight, byId('controls').getBoundingClientRect().top - h - 8) + 'px'
}
function fallback() {
  byId('sea').hidden = true
  video.hidden = false
  document.body.classList.add('two-d')
  video.poster = asset('media/poster.webp')
  video.src = asset('media/replay.mp4')
  video.preload = 'auto'
}
// A distance scale for the overhead views: one round length in nautical miles, 70 to 170 px long.
function scale(camera: T.PerspectiveCamera) {
  const el = byId('scale')
  const dir = new T.Vector3()
  camera.getWorldDirection(dir)
  const show = document.body.classList.contains('above') && dir.y < -0.5 && !document.body.classList.contains('clean')
  el.hidden = !show
  if (!show) return
  const along = camera.position.y / -dir.y
  const perPixel = (2 * along * Math.tan((camera.fov * Math.PI) / 360)) / innerHeight
  const nice = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10].find((n) => (n * 1852) / perPixel >= 70) ?? 10
  ;(el.firstElementChild as HTMLElement).style.width = ((nice * 1852) / perPixel).toFixed(1) + 'px'
  const label = nice + ' nmi'
  if (el.lastElementChild!.textContent !== label) el.lastElementChild!.textContent = label
}
// Quiet by default: the page shows shapes and the key numbers; labels and figures appear where the pointer
// rests, or all at once with the details button (I). The choice is remembered.
let details = false
try {
  details = localStorage.getItem('tern-details') === '1'
} catch {}
function setDetails(on: boolean) {
  details = on
  document.body.classList.toggle('quiet', !on)
  btn('details').setAttribute('aria-pressed', String(on))
  chartKey = ''
  try {
    localStorage.setItem('tern-details', on ? '1' : '0')
  } catch {}
}
let chartOver = false
// ECDIS inset. Redrawn when the time, the followed ship, the range, the hover or the size change.
const chart: Chart = { canvas: byId<HTMLCanvasElement>('chart'), range: 3, up: 'north', hits: [] }
try {
  if (localStorage.getItem('tern-up') === 'head') chart.up = 'head'
} catch {}
// North up or head up, remembered between visits.
function orient(up: Chart['up']) {
  chart.up = up
  chartKey = ''
  const head = up === 'head'
  const b = btn('orient')
  b.textContent = head ? 'H' : 'N'
  b.setAttribute('aria-pressed', String(head))
  b.dataset.label = (head ? 'Head up' : 'North up') + ' · U'
  b.setAttribute('aria-label', head ? 'Chart head up; switch to north up' : 'Chart north up; switch to head up')
  byId('ecdis-mode').textContent = head ? 'Head up' : 'North up'
  try {
    localStorage.setItem('tern-up', up)
  } catch {}
}
let chartRoom = Infinity
let chartOn = innerWidth > 760,
  chartKey = '',
  chartHover: { label: string; x: number; y: number } | undefined
function ecdis(row: (string | number | null)[] | undefined) {
  const box = byId('ecdis')
  box.hidden = !chartOn || document.body.classList.contains('clean')
  pressed('chart-toggle', chartOn)
  if (box.hidden) return
  const controls = byId('controls').getBoundingClientRect()
  box.style.bottom = Math.round(innerHeight - controls.top + 14) + 'px'
  // When the decision note sits on the left too, shrink the chart so the two never overlap.
  // (Measured with the note at rest, so pointing at it does not resize the chart.)
  let room = note.matches(':hover') ? chartRoom : Infinity
  if (!note.hidden && !note.matches(':hover')) {
    const n = note.getBoundingClientRect()
    if (n.left < box.getBoundingClientRect().right && n.height) room = controls.top - 14 - (n.bottom + 10)
  }
  if (room !== chartRoom) {
    chartRoom = room
    box.style.width = ''
    box.classList.remove('tight')
    // Twice: the header may wrap once the chart narrows. If it still does not fit, drop the readout line
    // (heading and speed are in the dock and the ship card as well).
    for (let i = 0; i < 4; i++) {
      const r = box.getBoundingClientRect()
      if (r.height <= room) break
      if (i === 2 && !box.classList.contains('tight')) {
        box.classList.add('tight')
        box.style.width = ''
        i = 1
        continue
      }
      box.style.width = Math.max(140, r.width - (r.height - room)) + 'px'
    }
    chartKey = ''
  }
  const label = row?.[1] ? String(row[1]) : undefined
  // Auto range: the smallest scale that keeps the present target inside the inner three rings.
  if (select('range').value === 'auto') {
    const own = motion(data, run, follow.label, t),
      other = label ? motion(data, run, label, t) : undefined
    const d = own && other ? Math.hypot(other.x - own.x, other.y - own.y) / 1852 : 0
    chart.range = [1.5, 3, 6, 12].find((r) => d < r * 0.72) ?? 12
  } else chart.range = Number(select('range').value)
  const key = [
    data.case,
    run,
    follow.label,
    t.toFixed(1),
    chart.range,
    chart.up,
    chartHover?.label,
    chart.canvas.clientWidth,
    label,
    details || chartOver,
  ].join('/')
  if (key === chartKey) return
  chartKey = key
  const view = drawChart(
    chart,
    data,
    run,
    follow,
    t,
    label,
    data.tables.band_nm,
    chartHover?.label,
    details || chartOver,
  )
  if (!view) return
  const text = (id: string, s: string) => {
    if (byId(id).textContent !== s) byId(id).textContent = s
  }
  text('e-hdg', Math.round(view.own.pose.heading) % 360 + '°')
  text('e-cog', Math.round(view.own.cog) % 360 + '°')
  text('e-sog', view.own.sog.toFixed(1) + ' kn')
  const target = view.targets.find((v) => v.s.label === label)
  text(
    'e-cpa',
    target && target.cpa !== undefined && target.tcpa !== undefined && target.tcpa > 0
      ? `${label} · CPA ${target.cpa.toFixed(2)} nmi · ${target.tcpa.toFixed(1)} min`
      : label
        ? `${label} · opening`
        : 'none',
  )
}
// Replace the analysis content in place: elements that persist from one step to the next are kept and only
// their attributes and text change. Rewriting the whole panel would drop the pointer's hover state, so the
// labels revealed under the pointer would vanish and fade back in (a visible flicker) every 30 s of replay.
function update(host: Element, html: string) {
  const next = document.createElement('div')
  next.innerHTML = html
  morph(host, next, true)
}
function morph(a: Node, b: Node, host = false) {
  // The host keeps its own attributes (id, class); only its content follows the new markup.
  if (!host && a instanceof Element && b instanceof Element) {
    for (const { name } of [...a.attributes]) if (!b.hasAttribute(name)) a.removeAttribute(name)
    for (const { name, value } of [...b.attributes]) if (a.getAttribute(name) !== value) a.setAttribute(name, value)
  }
  const from = a.childNodes,
    to = [...b.childNodes]
  while (from.length > to.length) a.removeChild(a.lastChild!)
  to.forEach((n, i) => {
    const old = from[i]
    if (!old) a.appendChild(n)
    else if (old.nodeType !== n.nodeType || old.nodeName !== n.nodeName) a.replaceChild(n, old)
    else if (old.nodeType === Node.TEXT_NODE || old.nodeType === Node.COMMENT_NODE) {
      if (old.nodeValue !== n.nodeValue) old.nodeValue = n.nodeValue
    } else morph(old, n)
  })
}
// The ship information card: the same size for every ship, near or far, from the 3D view or the chart.
function card(v: Target, own: boolean) {
  const row = (k: string, val: string) => `<div><dt>${k}</dt><dd>${val}</dd></div>`
  const est = (e: boolean) => (e ? '*' : '')
  return (
    `<header><b>${v.s.label}</b><span>${own ? 'followed · ' : ''}${v.s.type}</span></header><dl>` +
    row('Size', `${Math.round(v.s.L)}${est(v.s.L_estimated)} × ${Math.round(v.s.B)}${est(v.s.B_estimated)} m`) +
    row('Heading', Math.round(v.pose.heading) % 360 + '°') +
    row('COG / SOG', `${Math.round(v.cog) % 360}° · ${v.sog.toFixed(1)} kn`) +
    row('Range', own ? '–' : `${v.range.toFixed(2)} nmi · ${Math.round(v.bearing)}°`) +
    row(
      'CPA / TCPA',
      own || v.cpa === undefined || v.tcpa === undefined
        ? '–'
        : v.tcpa > 0
          ? `${v.cpa.toFixed(2)} nmi · ${v.tcpa.toFixed(1)} min`
          : 'opening',
    ) +
    '</dl>'
  )
}
const names: Record<string, string> = {
  OVERTAKING: 'overtaking',
  OVERTAKEN: 'overtaken',
  HEADON: 'head-on',
  CROSS_GIVEWAY: 'crossing, give way',
  CROSS_STANDON: 'crossing, stand on',
}
function frame(ms: number) {
  requestAnimationFrame(frame)
  const dt = Math.min(0.12, (ms - last) / 1000)
  last = ms
  if (loading || !data || !follow) return
  if (playing && !reduced.matches) anim += dt
  if (playing) {
    t += dt * parseFloat(select('rate').value.replace('×', ''))
    if (t >= +slider.max) {
      t = +slider.max
      play(false)
    }
  }
  const p = pose()
  const cmd = nearest()
  // A decision is a snapshot. When playback leaves it, show the live track again.
  if (prediction === 'decision' && cmd?.t !== t) {
    prediction = false
    framing = undefined
  }
  const opening = showMind && mind.hidden
  mind.hidden = !showMind
  if (opening) charts.scrollTop = 0
  // With the analysis open, the forecast card moves to the left so that both stay in view.
  note.classList.toggle('comparison', prediction === 'decision' || showMind)
  note.hidden = !prediction || !cmd || (showMind && innerWidth <= 980)
  const camera = stage?.camera
  const box = viewport()
  document.body.classList.toggle('compact-forecast', box.height < 210)
  const layout = [innerWidth, innerHeight, box.height, box.top].join('/')
  if (framing) {
    if (cmd && (cmd !== framing || layout !== lastLayout)) fit(cmd, box)
    framing = cmd
  }
  lastLayout = layout
  if (stage && camera && !held) {
    if (stage.orbit.enabled) {
      // Keep the forecast fixed at its decision time until the user takes control.
      if (framing) stage.anchor.set(p.x, 0, -p.y)
      stage.follow(p)
    } else if (cam === '2') bridge(camera, p, follow)
    else stern(camera, p, follow)
  }
  slider.value = String(t)
  const elapsed = clock(t)
  if (slider.getAttribute('aria-valuetext') !== elapsed) {
    byId('elapsed').textContent = elapsed
    slider.setAttribute('aria-valuetext', elapsed)
  }
  slider.style.setProperty('--fraction', String(slider.valueAsNumber / +slider.max))
  pressed('prediction', !!prediction)
  pressed('panel', showMind)
  document.body.classList.toggle(
    'above',
    !!camera && (camera.position.y > 700 || (cam === '3' && camera.matrixWorld.elements[9] > 0.4)),
  )
  const step = Math.floor(t / data.step_s)
  const row = data.decision_steps[run]?.[follow.label]?.[step]
  if (camera) scale(camera)
  ecdis(row)
  const role = row && names[row[2]]
  let status = run === 'crew0' ? 'Recorded track' : 'Keeping plan'
  if (row) {
    status = row[16] ? 'Holding offset' : 'Holding course'
    if (row[15] === 'command') status = 'Turn ' + turnName(row[18] - row[16])
    if (row[15] === 'return') status = 'Resuming plan'
  }
  const contact = role ? role + ' · ' + row[1] : follow.label + ' · ' + follow.type
  const text = (id: string, s: string) => {
    if (byId(id).textContent !== s) byId(id).textContent = s
  }
  text('speed', p.speed.toFixed(1))
  text('heading', (Math.round(p.heading) % 360) + '°')
  text('contact', contact)
  text('action', status)
  byId('action').classList.toggle('active', row?.[15] === 'command')
  byId('needle').setAttribute('transform', 'rotate(' + p.heading + ' 40 40)')
  if (showMind) {
    const key = [data.case, run, follow.label, step, charts.clientWidth, charts.clientHeight].join('/')
    if (version !== key) {
      version = key
      text('flow-time', follow.label + ' · ' + clock(step * data.step_s))
      update(charts, panel(data, run, follow.label, step, charts.clientWidth, charts.clientHeight))
    }
  }
  let phase = 6.5
  if (prediction && cmd) {
    const view = select('forecast').value
    phase = view === 'fan' ? 4.65 : view === 'after' ? 5.18 : view === 'before' || t <= cmd.t ? 3.46 : 5.18
    const turn = turnName(cmd.offset_after - cmd.offset_before)
    const meeting =
      cmd.encounter === 'OVERTAKING'
        ? `${cmd.ship} is overtaking ${cmd.limiting}.`
        : `${cmd.ship} must give way to ${cmd.limiting} at the crossing.`
    text('when', 'Decision at ' + clock(cmd.t))
    text('forecast-title', `${cmd.ship} turns ${turn}`)
    text('why', `${meeting} Without a turn, the gap would fall below ${data.tables.band_nm.toFixed(2)} nmi.`)
    text('turn', turn)
    const gain = (cmd.cpa_after.d_m - cmd.cpa_before.d_m) / 1852
    const shownGap =
      Number((cmd.cpa_after.d_m / 1852).toFixed(2)) - Number((cmd.cpa_before.d_m / 1852).toFixed(2))
    const approx = shownGap.toFixed(2) === gain.toFixed(2) ? '' : '≈'
    text('gain', approx + (gain > 0 ? '+' : '') + gain.toFixed(2) + ' nmi')
    text('present', nmi(cmd.cpa_before.d_m))
    text('selected', nmi(cmd.cpa_after.d_m))
    pressed('before', phase === 3.46)
    pressed('after', phase === 5.18)
  }
  // A paused replay is a still frame. Only redraw on camera, lighting or data changes.
  const draw = [
    data.case,
    run,
    follow.label,
    t,
    playing,
    reduced.matches,
    phase,
    layout,
    cam,
    stage?.warm,
    document.body.classList.contains('clean'),
    camera?.matrixWorld.elements,
    camera?.projectionMatrix.elements,
  ].join('/')
  if (!playing && lastDraw === draw) {
    if (stage) inspect()
    return
  }
  lastDraw = draw
  if (!stage || !camera) {
    video.hidden = true
    byId('plan').hidden = false
    plan(data, run, follow, t, prediction ? cmd : undefined, box, phase, framing)
    return
  }
  const { fleet, overlay } = stage
  fleet.update(run, t, anim, camera, !reduced.matches)
  overlay.setup(data, run, follow, cmd, fleet)
  overlay.root.visible = true
  overlay.update(phase, cmd, fleet, t, camera, anim, box.width, box.top + box.height / 2)
  stage.draw(
    anim,
    follow.label,
    playing ? Math.min(6, (p.speed * 0.5144 * parseFloat(select('rate').value.slice(1))) / 90) : 0,
  )
  if (!ready) {
    byId('view').classList.add('ready')
    ready = true
  }
  inspect()
}
async function boot() {
  links()
  const canvas = byId<HTMLCanvasElement>('sea')
  if (canvas.getContext('webgl2', { alpha: false, powerPreference: 'high-performance' })) {
    try {
      const { Stage } = await import('./render')
      stage = new Stage()
    } catch (error) {
      console.error(error)
      fallback()
    }
  } else fallback()
  bind()
  const code = new URLSearchParams(location.search).get('case')?.toUpperCase()
  await open(code === 'O09' ? 'O09' : 'M12')
  // Handle for the browser checks in tools/ (time, camera, stage).
  Object.assign(window, {
    tern: {
      stage,
      get t() {
        return t
      },
      set t(v: number) {
        t = v
      },
      get data() {
        return data
      },
      cam: setCam,
      hold(v: boolean) {
        held = v
      },
      pose,
    },
  })
  requestAnimationFrame(frame)
}
boot().catch((err) => {
  console.error(err)
  fallback()
  message('Replay unavailable. Check that all site assets were served.')
})
