import { asset } from './asset.ts'
export type Point = [number, number]
export type Track = [number, number, number, number, number][]
export type Ship = {
  label: string
  steered: boolean
  model: string
  type: string
  L: number
  B: number
  B_estimated: boolean
  L_estimated: boolean
  plan_course: number
  plan_speed_kn: number
}
export type CPA = { own: Point; tgt: Point; d_m: number; t_s: number }
export type Command = {
  ship: string
  step: number
  t: number
  limiting: string
  encounter: string
  D_nm: number
  level: number | null
  offset_after: number
  offset_before: number
  clearance_after_nm: number
  check: { logged_clearance_after_nm: number }
  speed_after: number
  cpa_before: CPA
  cpa_after: CPA
  own_path_before: Point[]
  own_path_after: Point[]
  tgt_path_before: Point[]
  tgt_path_after: Point[]
  candidates: { path: Point[]; offset_deg: number; clearance_nm: number; compliant: boolean }[]
}
// Positional fields follow the step_fields list in each standalone scene.
export type Row = [
  step: number,
  limiting: string,
  role: string,
  dcpa: number,
  tcpa: number,
  clearance: number | null,
  inBand: number,
  urgent: number,
  pAct: number,
  drawH: number | null,
  branch: number,
  planClearance: number,
  passed: number,
  pBack: number,
  drawB: number | null,
  event: string,
  offset: number,
  speed: number,
  nextOffset: number,
  nextSpeed: number,
  hRow: number,
  hColumn: number,
  bRow: number,
]
export type SceneData = {
  case: string
  featured: string
  id: string
  step_s: number
  steps: number
  own: string
  ships: Ship[]
  runs: Record<string, { tracks: Record<string, Track>; name: string }>
  record: Record<string, Track>
  heading_ais: Record<string, number[]>
  decisions: Record<string, Command[]>
  decision_steps: Record<string, Record<string, Row[]>>
  tables: {
    H: {
      dcpa_edges: number[]
      tcpa_edges: number[]
      rate: Record<string, number[][]>
      background: number
      roles: string[]
    }
    D: { by_role: Record<string, number> }
    B: { mp_edges: number[]; rate: number[][] }
    band_nm: number
    urgent: { dcpa_nm: number; tcpa_min: number }
  }
}
export const radians = Math.PI / 180
// The model of a ship: the scene names one per ship; passenger ships and sailing yachts have their own.
export const modelOf = (s: Ship) =>
  s.type === 'passenger'
    ? 'passenger'
    : s.type === 'sailing'
      ? 'sailing'
      : s.model === 'container' && s.L >= 280
        ? 'container-large'
        : s.model
export const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x))
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const degrees = (a: number, b: number) => ((b - a + 540) % 360) - 180
export const clock = (s: number) =>
  [Math.floor(s / 60), Math.floor(s % 60)].map((x) => String(x).padStart(2, '0')).join(':')
export const nmi = (m: number) => (m / 1852).toFixed(2) + ' nmi'
export function sample(track: Track, seconds: number, dt: number, ais?: number[]) {
  const step = seconds / dt
  if (!track?.length || step < track[0][0] || step > track.at(-1)![0]) return
  let lo = 0,
    hi = track.length - 1
  while (hi > lo + 1) {
    const mid = (lo + hi) >> 1
    if (track[mid][0] <= step) lo = mid
    else hi = mid
  }
  const a = track[lo],
    b = track[hi],
    gap = b[0] - a[0]
  if (gap > 1 && step !== a[0] && step !== b[0]) return
  const t = gap ? (step - a[0]) / gap : 0
  const u = 1 - t,
    k = (gap * dt * 1852) / 3600
  function hermite(i: 1 | 2, fn: (x: number) => number) {
    return (
      mix(a[i], b[i], t * t * (3 - 2 * t)) +
      k * t * u * (u * a[4] * fn(a[3] * radians) - t * b[4] * fn(b[3] * radians))
    )
  }
  const h = ais?.[lo] ?? a[3],
    j = ais?.[hi] ?? b[3]
  return {
    x: hermite(1, Math.sin),
    y: hermite(2, Math.cos),
    heading: (h + t * degrees(h, j) + 360) % 360,
    speed: mix(a[4], b[4], t),
  }
}
export type Pose = NonNullable<ReturnType<typeof sample>>
// Ship response of the simulation (apagent agent.advance, configs/method.json "response"): the command in force is
// followed through a first-order heading response with a rate limit and a first-order speed response, integrated in
// steps of 5 s. Between two 30 s records a steered ship of a TERN run or of the kept plan is moved by this same
// integration, so its hull turns and advances as in the simulation; the small rounding residual against the next
// record is spread over the step. Recorded tracks (crews, other ships) keep the AIS interpolation of sample().
const T_HEAD = 1.16,
  K_RATE = 2.5,
  T_SPEED = 1.6,
  DT = 5,
  KN = 1852 / 3600
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
function integrate(
  x: number,
  y: number,
  psi: number,
  U: number,
  psiC: number,
  UC: number,
  L: number,
  n: number,
) {
  const out: [number, number, number, number][] = [[x, y, psi, U]]
  for (let i = 0; i < n; i++) {
    const Uu = Math.max(U, 0.3)
    const e = wrap(psiC - psi)
    const st =
      Math.sign(e) *
      Math.min(Math.abs(e) * (1 - Math.exp(-DT / Math.max((T_HEAD * L) / Uu, 1))), (Uu / (K_RATE * L)) * DT)
    x += DT * U * Math.sin(psi)
    y += DT * U * Math.cos(psi)
    psi += st
    U += (UC - U) * (1 - Math.exp(-DT / (T_SPEED * L)))
    out.push([x, y, psi, U])
  }
  return out
}
const steps = new WeakMap<object, Map<number, [number, number, number, number][]>>()
export function motion(s: SceneData, run: string, label: string, t: number): Pose | undefined {
  const track = s.runs[run]?.tracks[label] ?? s.record[label]
  const ship = s.ships.find((v) => v.label === label)
  const rows = s.decision_steps[run]?.[label]
  const kept = run.startsWith('keep')
  if (!ship?.steered || !s.runs[run]?.tracks[label] || (!rows && !kept))
    return sample(track, t, s.step_s, s.heading_ais[label])
  const dt = s.step_s,
    i = Math.floor(t / dt) - track[0][0]
  if (i < 0 || i >= track.length - 1) return sample(track, t, dt)
  const a = track[i],
    b = track[i + 1]
  let cache = steps.get(track)
  if (!cache) steps.set(track, (cache = new Map()))
  let path = cache.get(i)
  if (!path) {
    const off = rows ? rows[a[0]][16] : 0,
      ratio = rows ? rows[a[0]][17] : 1
    path = integrate(
      a[1],
      a[2],
      a[3] * radians,
      a[4] * KN,
      (ship.plan_course + off) * radians,
      ship.plan_speed_kn * KN * ratio,
      ship.L,
      Math.round(dt / DT),
    )
    const end = path.at(-1)!,
      rx = b[1] - end[0],
      ry = b[2] - end[1],
      rp = wrap(b[3] * radians - end[2]),
      n = path.length - 1
    path = path.map(([x, y, p, U], j) => [x + (rx * j) / n, y + (ry * j) / n, p + (rp * j) / n, U])
    cache.set(i, path)
  }
  const f = (t - a[0] * dt) / DT,
    j = Math.min(path.length - 2, Math.floor(f)),
    u = f - j
  const p = path[j],
    q = path[j + 1]
  return {
    x: mix(p[0], q[0], u),
    y: mix(p[1], q[1], u),
    heading: ((((p[2] + wrap(q[2] - p[2]) * u) / radians) % 360) + 360) % 360,
    speed: mix(p[3], q[3], u) / KN,
  }
}
// The model interpolates straight segments between its 5 s integration points.
// Recorded motion follows a cubic curve, so use shorter chords for that overlay.
export function trace(s: SceneData, run: string, label: string) {
  const track = s.runs[run]?.tracks[label] ?? s.record[label]
  const interval = s.decision_steps[run]?.[label] || run.startsWith('keep') ? DT : 1
  const pts: Point[] = []
  if (!track?.length) return { points: pts, interval }
  for (let t = track[0][0] * s.step_s; t <= track.at(-1)![0] * s.step_s + 1e-6; t += interval) {
    const p = motion(s, run, label, t)
    if (p) pts.push([p.x, p.y])
  }
  return { points: pts, interval }
}
export function events(s: SceneData, run = s.featured, ship = s.own) {
  const rows = s.decision_steps[run][ship],
    order = s.decisions[run].find((d) => d.ship === ship)!
  const first = rows.find((r) => r[6])!,
    seen = rows.find((r) => r[1] === order.limiting)!
  const track = s.runs[run].tracks[ship]
  const target = s.ships.find((x) => x.label === ship)!.plan_course + order.offset_after
  const stable = track.find((r) => r[0] > order.step && Math.abs(degrees(r[3], target)) <= 0.25)
  const back = rows.find((r) => r[0] > order.step && r[15] === 'return')!
  return {
    order,
    first: first[0] * s.step_s,
    seen: seen[0] * s.step_s,
    stable: (stable?.[0] ?? back[0]) * s.step_s,
    back: back[0] * s.step_s,
    end: (s.steps - 1) * s.step_s,
  }
}
const cache = new Map<string, Promise<SceneData>>()
export function loadCase(code: string) {
  if (!cache.has(code)) {
    const url = 'scene/' + code
    cache.set(
      code,
      fetch(asset(url + '.json'))
        .then((r) => {
          if (!r.ok) throw Error(code)
          return r.json()
        })
        .catch(
          () =>
            new Promise<SceneData>((resolve, reject) => {
              const script = document.createElement('script')
              script.src = asset(url + '.js')
              script.onload = () => {
                const scene = (window as unknown as { SCENE: SceneData }).SCENE
                scene?.case === code ? resolve(scene) : reject(Error(code))
                script.remove()
              }
              script.onerror = () => reject(Error('Unable to load ' + code))
              document.head.append(script)
            }),
        ),
    )
  }
  return cache.get(code)!
}
