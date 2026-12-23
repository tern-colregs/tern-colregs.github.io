import { motion, type SceneData, type Ship, type Pose } from './data'

// A live ECDIS inset in day colours: north up or head up, centred on the followed ship. Own ship and targets carry a
// heading line and a 6-minute course-over-ground vector; targets whose closest point of approach falls inside
// the conflict band within 30 minutes are drawn in the danger colour. The limiting target of the present
// decision step is ringed. Positions come from the same motion() the 3D replay uses.
export type Target = {
  s: Ship
  pose: Pose
  cog: number // degrees, from the displacement over the next (or last) 30 s
  sog: number // knots
  range: number // nmi from the followed ship
  bearing: number // degrees true from the followed ship
  cpa?: number // nmi
  tcpa?: number // minutes, positive ahead
}
const KN = 1852 / 3600
const deg = Math.PI / 180

// Course and speed over ground from the displacement over 30 s around t.
function ground(s: SceneData, run: string, label: string, t: number, p: Pose) {
  let q = motion(s, run, label, t + 30),
    sign = 1
  if (!q) {
    q = motion(s, run, label, t - 30)
    sign = -1
  }
  if (!q) return { cog: p.heading, sog: p.speed }
  const dx = sign * (q.x - p.x),
    dy = sign * (q.y - p.y)
  const d = Math.hypot(dx, dy)
  if (d < 1) return { cog: p.heading, sog: 0 }
  return { cog: ((Math.atan2(dx, dy) / deg) % 360 + 360) % 360, sog: d / 30 / KN }
}
// Every ship present at time t, with range, bearing and CPA relative to the followed ship.
export function picture(s: SceneData, run: string, own: Ship, t: number) {
  const o = motion(s, run, own.label, t)
  if (!o) return
  const og = ground(s, run, own.label, t, o)
  const ov = [Math.sin(og.cog * deg) * og.sog * KN, Math.cos(og.cog * deg) * og.sog * KN]
  const labels = new Set([...Object.keys(s.runs[run].tracks), ...Object.keys(s.record)])
  const targets: Target[] = []
  let self: Target | undefined
  for (const ship of s.ships) {
    if (!labels.has(ship.label)) continue
    const p = ship.label === own.label ? o : motion(s, run, ship.label, t)
    if (!p) continue
    const g = ship.label === own.label ? og : ground(s, run, ship.label, t, p)
    const dx = p.x - o.x,
      dy = p.y - o.y
    const item: Target = {
      s: ship,
      pose: p,
      ...g,
      range: Math.hypot(dx, dy) / 1852,
      bearing: ((Math.atan2(dx, dy) / deg) % 360 + 360) % 360,
    }
    if (ship.label === own.label) {
      self = item
      continue
    }
    const v = [Math.sin(g.cog * deg) * g.sog * KN - ov[0], Math.cos(g.cog * deg) * g.sog * KN - ov[1]]
    const vv = v[0] * v[0] + v[1] * v[1]
    const tc = vv > 1e-6 ? -(dx * v[0] + dy * v[1]) / vv : 0
    item.tcpa = tc / 60
    item.cpa = tc > 0 ? Math.hypot(dx + v[0] * tc, dy + v[1] * tc) / 1852 : item.range
    targets.push(item)
  }
  return self && { own: self, targets }
}

const C = {
  sea: '#f3f8fa',
  deep: '#e6f0f4',
  ring: 'rgba(28, 58, 78, 0.16)',
  text: '#3f5868',
  own: '#0b6e8a',
  target: '#24343f',
  danger: '#d9573a',
  route: 'rgba(28, 58, 78, 0.5)',
  track: 'rgba(11, 110, 138, 0.55)',
}
export type Chart = {
  canvas: HTMLCanvasElement
  range: number // radius in nmi
  up: 'north' | 'head' // head up turns the chart so the followed ship's heading points up
  hits: { label: string; x: number; y: number }[]
}
export function draw(
  chart: Chart,
  s: SceneData,
  run: string,
  own: Ship,
  t: number,
  limiting: string | undefined,
  band: number,
  hover: string | undefined,
  labels = true, // all ship labels; otherwise only the present target and the hovered ship
) {
  const view = picture(s, run, own, t)
  const cv = chart.canvas,
    ratio = Math.min(2, devicePixelRatio)
  const size = cv.clientWidth
  if (!size) return view
  if (cv.width !== Math.round(size * ratio)) {
    cv.width = cv.height = Math.round(size * ratio)
  }
  const g = cv.getContext('2d')!
  g.setTransform(ratio, 0, 0, ratio, 0, 0)
  const c = size / 2,
    R = c - 22 // chart radius in px, leaving room for the bearing scale
  const k = R / (chart.range * 1852) // px per metre
  g.clearRect(0, 0, size, size)
  // ground
  const grad = g.createRadialGradient(c, c, R * 0.1, c, c, R)
  grad.addColorStop(0, C.sea)
  grad.addColorStop(1, C.deep)
  g.fillStyle = grad
  g.beginPath()
  g.arc(c, c, R, 0, 2 * Math.PI)
  g.fill()
  chart.hits = []
  if (!view) return view
  const o = view.own.pose
  // Screen angles are true bearings less the chart rotation (the own heading when head up).
  const rot = chart.up === 'head' ? o.heading * deg : 0,
    cr = Math.cos(rot),
    sr = Math.sin(rot)
  const xy = (x: number, y: number) => {
    const dx = (x - o.x) * k,
      dy = (y - o.y) * k
    return [c + dx * cr - dy * sr, c - (dx * sr + dy * cr)] as const
  }
  g.save()
  g.beginPath()
  g.arc(c, c, R, 0, 2 * Math.PI)
  g.clip()
  // range rings, every quarter of the range
  g.strokeStyle = C.ring
  g.lineWidth = 1
  for (let i = 1; i <= 4; i++) {
    g.beginPath()
    g.arc(c, c, (R * i) / 4, 0, 2 * Math.PI)
    g.stroke()
  }
  g.setLineDash([2, 4])
  g.beginPath()
  g.moveTo(c - R, c)
  g.lineTo(c + R, c)
  g.moveTo(c, c - R)
  g.lineTo(c, c + R)
  g.stroke()
  g.setLineDash([])
  // planned route of the followed ship: from its start along the planned course
  const track = s.runs[run].tracks[own.label] ?? s.record[own.label]
  if (track) {
    const a = own.plan_course * deg,
      [x0, y0] = [track[0][1], track[0][2]]
    g.strokeStyle = C.route
    g.setLineDash([7, 5])
    g.lineWidth = 1.2
    g.beginPath()
    g.moveTo(...xy(x0, y0))
    g.lineTo(...xy(x0 + Math.sin(a) * 90000, y0 + Math.cos(a) * 90000))
    g.stroke()
    g.setLineDash([])
  }
  // past track of the followed ship, last 20 minutes
  g.strokeStyle = C.track
  g.lineWidth = 2
  g.beginPath()
  let first = true
  for (let u = Math.max(0, t - 1200); u <= t; u += 20) {
    const p = motion(s, run, own.label, u)
    if (!p) continue
    if (first) g.moveTo(...xy(p.x, p.y))
    else g.lineTo(...xy(p.x, p.y))
    first = false
  }
  g.stroke()
  // targets; the present target and the hovered ship are labelled first, other labels only where they fit
  const order = [...view.targets].sort(
    (a, b) => Number(b.s.label === limiting || b.s.label === hover) - Number(a.s.label === limiting || a.s.label === hover),
  )
  const placed: [number, number][] = [[c, c]]
  for (const v of order) {
    if (v.range > chart.range * 1.15) continue
    const [x, y] = xy(v.pose.x, v.pose.y)
    const danger = v.cpa !== undefined && v.tcpa !== undefined && v.cpa < band && v.tcpa > 0 && v.tcpa < 30
    const color = danger ? C.danger : C.target
    g.strokeStyle = g.fillStyle = color
    // 6-minute vector (dashed for course over ground)
    const len = v.sog * KN * 360 * k
    g.lineWidth = 1.2
    g.setLineDash([4, 3])
    g.beginPath()
    g.moveTo(x, y)
    g.lineTo(x + Math.sin(v.cog * deg - rot) * len, y - Math.cos(v.cog * deg - rot) * len)
    g.stroke()
    g.setLineDash([])
    // AIS triangle, pointing along the heading
    const h = v.pose.heading * deg - rot,
      sz = hover === v.s.label ? 8.5 : 7
    g.lineWidth = hover === v.s.label ? 2 : 1.5
    g.beginPath()
    g.moveTo(x + Math.sin(h) * sz * 1.25, y - Math.cos(h) * sz * 1.25)
    g.lineTo(x + Math.sin(h + 2.5) * sz * 0.85, y - Math.cos(h + 2.5) * sz * 0.85)
    g.lineTo(x + Math.sin(h - 2.5) * sz * 0.85, y - Math.cos(h - 2.5) * sz * 0.85)
    g.closePath()
    g.fillStyle = danger ? 'rgba(217, 87, 58, 0.18)' : 'rgba(255, 255, 255, 0.9)'
    g.fill()
    g.stroke()
    if (v.s.label === limiting) {
      g.strokeStyle = C.danger
      g.lineWidth = 1.2
      g.beginPath()
      g.arc(x, y, 12, 0, 2 * Math.PI)
      g.stroke()
    }
    g.fillStyle = color
    g.font = '500 10px Inter, system-ui, sans-serif'
    const free = placed.every(([px, py]) => Math.abs(px - (x + 10)) > 22 || Math.abs(py - (y - 8)) > 11)
    const key = v.s.label === limiting || v.s.label === hover
    if ((labels && free) || key) {
      g.fillText(v.s.label, x + 10, y - 8)
      placed.push([x + 10, y - 8])
    }
    chart.hits.push({ label: v.s.label, x, y })
  }
  // own ship: two circles, heading line to the rim, 6-minute vector with minute ticks
  const own6 = view.own.sog * KN * 360 * k,
    hd = o.heading * deg - rot,
    cg = view.own.cog * deg - rot
  g.strokeStyle = C.own
  g.lineWidth = 1.2
  g.beginPath()
  g.moveTo(c, c)
  g.lineTo(c + Math.sin(hd) * R, c - Math.cos(hd) * R)
  g.stroke()
  g.lineWidth = 2.2
  g.beginPath()
  g.moveTo(c, c)
  g.lineTo(c + Math.sin(cg) * own6, c - Math.cos(cg) * own6)
  g.stroke()
  for (let m = 1; m < 6; m++) {
    const r = (own6 * m) / 6,
      px = c + Math.sin(cg) * r,
      py = c - Math.cos(cg) * r
    g.beginPath()
    g.moveTo(px - Math.cos(cg) * 3, py - Math.sin(cg) * 3)
    g.lineTo(px + Math.cos(cg) * 3, py + Math.sin(cg) * 3)
    g.stroke()
  }
  g.fillStyle = '#fff'
  g.lineWidth = 1.8
  for (const r of [6.5, 3]) {
    g.beginPath()
    g.arc(c, c, r, 0, 2 * Math.PI)
    if (r > 4) g.fill()
    g.stroke()
  }
  g.restore()
  // bearing scale around the rim
  g.strokeStyle = 'rgba(28, 58, 78, 0.35)'
  g.fillStyle = C.text
  g.lineWidth = 1
  g.font = '500 9px Inter, system-ui, sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  for (let b = 0; b < 360; b += 10) {
    const a = b * deg - rot,
      l = b % 30 ? 3 : 6
    g.beginPath()
    g.moveTo(c + Math.sin(a) * R, c - Math.cos(a) * R)
    g.lineTo(c + Math.sin(a) * (R + l), c - Math.cos(a) * (R + l))
    g.stroke()
    if (b % 90 === 0) {
      g.fillStyle = b === 0 && rot ? C.danger : C.text
      g.fillText('NESW'[b / 90], c + Math.sin(a) * (R + 13), c - Math.cos(a) * (R + 13))
    }
  }
  g.beginPath()
  g.arc(c, c, R, 0, 2 * Math.PI)
  g.strokeStyle = 'rgba(28, 58, 78, 0.3)'
  g.stroke()
  return view
}
