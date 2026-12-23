import * as T from 'three'
import {
  events,
  modelOf,
  sample,
  clamp,
  mix,
  radians,
  nmi,
  clock,
  type SceneData,
  type Pose,
  type Ship,
  type Point,
} from './data.ts'
export const smooth = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x))
export function world(p: Pose) {
  return new T.Vector3(p.x, 0, -p.y)
}
export function local(p: Pose, x: number, y: number, z: number) {
  return new T.Vector3(x, y, z).applyAxisAngle(new T.Vector3(0, 1, 0), -p.heading * radians).add(world(p))
}
export function look(camera: T.PerspectiveCamera, at: T.Vector3, target: T.Vector3, fov: number) {
  camera.position.copy(at)
  camera.lookAt(target)
  camera.fov = fov
  camera.near = clamp(at.y * 0.006, 0.15, 36)
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
}
// Chase camera on the centreline. Both points are fixed in the ship's frame.
export function stern(camera: T.PerspectiveCamera, p: Pose, s: Ship, _t = 0) {
  const l = Math.max(s.L, 48)
  const narrow = clamp(1 - camera.aspect)
  const pos = local(p, 0, 0.32 * l, (1.16 + 0.32 * narrow) * l)
  const target = local(p, 0, (0.026 - 0.05 * narrow) * l, 0)
  look(camera, pos, target, 47)
}
// Bridge eye position per hull model, in ship lengths: distance aft of midship and height above the waterline.
// Read from the deckhouse of each glTF model (tools/models.mjs); the container eye sits above the stacks so that
// the sea ahead of the bow is in view.
const EYE: Record<string, [number, number]> = {
  container: [0.259, 0.137],
  'container-large': [-0.108, 0.118],
  bulk: [0.345, 0.116],
  tanker: [0.333, 0.106],
  fishing: [-0.18, 0.226],
  patrol: [-0.11, 0.224],
  passenger: [-0.12, 0.113],
  sailing: [0.2, 0.104],
  generic: [-0.27, 0.138],
}
export function bridge(camera: T.PerspectiveCamera, p: Pose, s: Ship) {
  const [z, y] = EYE[modelOf(s)] ?? [0.27, 0.11]
  look(camera, local(p, 0, y * s.L, z * s.L), local(p, 0, y * s.L * 0.8, -14 * s.L), 55)
}
export function story(data: SceneData) {
  const E = events(data),
    d = E.order,
    L = data.ships.find((s) => s.label === data.own)!.L
  const track = data.runs[data.featured].tracks[data.own]
  const T0 = Math.max(0, E.first - 2 * data.step_s)
  const captions = [
    '',
    `TERN identifies ${d.limiting} as the ship that limits its next move.`,
    'The dashed lines show where both ships would go on their current courses.',
    `Their predicted closest approach is ${nmi(d.cpa_before.d_m)}.`,
    `TERN checks ${d.candidates.length} courses at the current speed.`,
    `A ${Math.abs(d.offset_after)}° turn to ${d.offset_after < 0 ? 'port' : 'starboard'} opens the predicted gap to ${nmi(d.cpa_after.d_m)}.`,
    `At ${clock(E.back)}, ${d.ship} resumes its planned course.`,
  ]
  function time(x: number) {
    if (x < 1) return T0 * x
    if (x < 2)
      return mix(
        T0,
        d.t,
        (clamp((x - 1) * 1.6) * Math.min(E.seen, d.t)) / d.t +
          clamp((x - 1.625) / 0.375) * (1 - Math.min(E.seen, d.t) / d.t),
      )
    if (x < 5) return d.t
    if (x < 5.82) return mix(d.t, E.stable, (x - 5) * 0.16 + clamp((x - 5.45) / 0.37) * 0.8688)
    if (x < 6) return mix(E.stable, E.back, (x - 5.82) / 0.18)
    if (x < 7) return mix(E.back, E.end, x - 6)
    // The panel replays the same encounter, lingering on the first command.
    if (x < 7.5) return mix(E.end, 0, smooth((x - 7) * 2))
    if (x < 8.75) return d.t * clamp((x - 7.5) / 1.08)
    if (x < 9.6) return mix(d.t, E.back, (x - 8.75) / 0.85)
    return mix(E.back, E.end, clamp((x - 9.6) / 0.4))
  }
  function frame(camera: T.PerspectiveCamera, x: number, t: number, idle: number) {
    const p = sample(track, t, data.step_s)!
    const aspect = camera.aspect,
      narrow = clamp(1 - aspect),
      fit = Math.max(1, 0.92 / aspect)
    const s = data.ships.find((v) => v.label === data.own)!
    stern(camera, p, s, idle)
    if (x < 0.76) return
    const h = camera.position.clone(),
      aim = local(p, (-0.182 + 0.048 * clamp(0.97 / aspect, 0, 1.8)) * L, 0.119 * L, -0.034 * L)
    const tgt = sample(data.record[d.limiting], t, data.step_s)
    const ahead = tgt ? world(tgt) : local(p, 0, 0, -L * 15)
    const pos = world(p)
    const mid = (a: Point, b: Point) => new T.Vector3((a[0] + b[0]) / 2, 0, -(a[1] + b[1]) / 2)
    const c = mid(d.cpa_before.own, d.cpa_before.tgt),
      after = mid(d.cpa_after.own, d.cpa_after.tgt)
    const dist = Math.max(3 * L, c.distanceTo(pos))
    const a = pos.clone().lerp(c, 0.48)
    const around = (pt: T.Vector3, dx: number, dy: number, dz: number) =>
      local(p, dx, dy, dz).sub(pos).add(pt)
    const toward = pos.clone().sub(ahead).normalize()
    const watch = (range: number, y: number) => ahead.clone().addScaledVector(toward, range).setY(y)
    const key: [number, T.Vector3, T.Vector3, number][] = [
      [0.76, h, aim, camera.fov],
      [1.31, watch(1780, 145), ahead, 2.5 + narrow * 2.8],
      [1.57, watch(1530, 166), ahead, 2.1 + narrow * 2.8],
      [1.86, local(p, -L * 0.8, L * 7, L * 4), pos.clone().lerp(ahead, 0.25), 36],
      [2.36, around(a, dist * 0.16, dist * 1.13, dist * 0.41), a, 54],
      [2.78, around(a, dist * 0.22, dist * 1.08, dist * 0.39), a, 54],
      [3.22, around(c, 315, 520 * fit, 470), c, 36],
      [3.77, around(c, -220, 470 * fit, 455), c, 34],
      [4.26, around(a, -dist * 0.16, dist * 1.24 * (1 + 1.12 * narrow), dist * 0.23), a, 55],
      [4.84, around(a, 0.01 * dist, dist * 1.18 * (1 + 1.12 * narrow), 0.25 * dist), a, 54],
      [5.06, around(after, 420, 1500 * fit, 1180), after, 48],
      [5.28, around(after, 299, 1550 * fit, 1220), after, 48],
      [
        5.57,
        local(p, L * 1.62 * (1 + 1.52 * narrow), L * 0.57, L * 0.36),
        local(p, 0, 0, -L * (0.14 - 0.24 * narrow)),
        37 + narrow * 22,
      ],
      [
        5.82,
        local(p, L * 1.48 * (1 + 1.52 * narrow), L * 0.49, L * 0.5),
        local(p, 0, 0, -L * (0.12 - 0.22 * narrow)),
        37 + narrow * 22,
      ],
      [6.05, h, aim, camera.fov],
      [6.32, local(p, L * 0.24, L * 1.2, L * 2.58), local(p, 0, 0, -L), 42],
      [6.96, local(p, L * 2, L * 28, L * 11), local(p, 0, 0, L * 5), 54],
      [
        7.53,
        local(p, L * 1.65, L * 1.56, L * 2.4),
        local(p, (innerWidth <= 760 ? -0.31 : -0.68) * L, 0, -0.32 * L),
        42,
      ],
      [
        10,
        local(p, L * 2, L * 1.35, L * 1.88),
        local(p, (innerWidth <= 760 ? -0.31 : -0.6) * L, 0, -0.19 * L),
        43,
      ],
    ]
    let i = 0
    while (i < key.length - 2 && key[i + 1][0] < x) i++
    const u = clamp((x - key[i][0]) / (key[i + 1][0] - key[i][0]))
    const path = (index: 1 | 2) => {
      const pts = [i - 1, i, i + 1, i + 2].map((k) => key[clamp(k, 0, key.length - 1)][index])
      return new T.CatmullRomCurve3(pts, false, 'centripetal').getPoint((1 + smooth(u) * 0.72 + u * 0.28) / 3)
    }
    const at = path(1)
    at.y = Math.max(at.y, L * 0.16)
    look(camera, at, path(2), mix(key[i][3], key[i + 1][3], smooth(u)))
    if (x > 7 && innerWidth <= 760) {
      camera.setViewOffset(
        innerWidth,
        innerHeight,
        0,
        innerHeight * 0.25 * smooth((x - 7) * 2),
        innerWidth,
        innerHeight,
      )
    } else if (x > 7) {
      const w = innerWidth,
        shift = Math.min(w * 0.36, 380) * smooth((x - 7) * 2)
      camera.setViewOffset(w, innerHeight, shift / 2, 0, w, innerHeight)
    }
  }
  return { time, frame, captions, E }
}
