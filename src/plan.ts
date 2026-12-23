import { motion, type SceneData, type Ship, type Point, type Command, radians } from './data'
import { byId } from './dom'

// Canvas replay for WebGL2-free devices. Distances use one shared scale on both axes.
export function plan(
  s: SceneData,
  run: string,
  ship: Ship,
  t: number,
  cmd: Command | undefined,
  box: { width: number; height: number; top: number },
  phase: number,
  framing?: Command,
) {
  const map = byId<HTMLCanvasElement>('plan')
  const w = innerWidth,
    h = innerHeight
  const scale = Math.min(1.5, devicePixelRatio)
  if (map.width !== Math.round(w * scale) || map.height !== Math.round(h * scale)) {
    map.width = Math.round(w * scale)
    map.height = Math.round(h * scale)
  }
  const g = map.getContext('2d')!
  g.setTransform(scale, 0, 0, scale, 0, 0)
  g.fillStyle = '#d9e8ee'
  g.fillRect(0, 0, w, h)
  const tracks = { ...s.record, ...s.runs[run].tracks }
  const p = motion(s, run, ship.label, t)!
  let cx = p.x,
    cy = p.y,
    span = 12000
  if (framing) {
    const end = framing.cpa_before.own
    cx = (end[0] + p.x) / 2
    cy = (end[1] + p.y) / 2
    span = Math.max(span, Math.hypot(end[0] - p.x, end[1] - p.y) * 1.24)
  }
  const k = Math.min(box.width * 0.87, box.height * 0.91) / span
  const project = ([x, y]: Point) =>
    [box.width / 2 + (x - cx) * k, box.top + box.height / 2 - (y - cy) * k] as Point
  const path = (points: Point[], c: string, width: number, dash: number[] = []) => {
    g.beginPath()
    g.strokeStyle = c
    g.lineWidth = width
    g.setLineDash(dash)
    points.forEach((q) => g.lineTo(...project(q)))
    g.stroke()
  }
  for (const [label, track] of Object.entries(tracks)) {
    const state = motion(s, run, label, t)
    if (!state) continue
    const focused = label === ship.label,
      color = focused ? '#1f3a93' : '#3e5565'
    path(
      [...track.filter((q) => q[0] * s.step_s < t).map((q) => [q[1], q[2]] as Point), [state.x, state.y]],
      color,
      focused ? 1.8 : 1,
    )
    const [x, y] = project([state.x, state.y])
    g.fillStyle = color
    g.font = '600 14px Inter, sans-serif'
    if (!document.body.classList.contains('clean') && y > box.top + 10 && y < box.top + box.height - 40) {
      g.strokeStyle = '#d9e8ee'
      g.lineWidth = 3
      g.strokeText(label, x + 8, y - 3)
      g.fillText(label, x + 8, y - 3)
    }
    g.save()
    g.translate(x, y)
    g.rotate(radians * state.heading)
    g.beginPath()
    g.moveTo(0, -6)
    g.lineTo(3, 5)
    g.lineTo(-3, 5)
    g.fill()
    g.restore()
  }
  if (cmd) {
    if (phase === 4.65) {
      for (const c of cmd.candidates)
        path(c.path, c.clearance_nm < s.tables.band_nm ? '#c85331' : '#008477', 1)
      return
    }
    const after = phase === 5.18
    const cpa = after ? cmd.cpa_after : cmd.cpa_before
    path(after ? cmd.own_path_after : cmd.own_path_before, '#1f3a93', 1.6, after ? [] : [6, 4])
    path(after ? cmd.tgt_path_after : cmd.tgt_path_before, '#536572', 1.4, [6, 4])
    path([cpa.own, cpa.tgt], cpa.d_m / 1852 < s.tables.band_nm ? '#d85a30' : '#263643', 2)
  }
}
