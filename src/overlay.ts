import { logDepth } from './depth'
import * as T from 'three'
import { byId } from './dom'
import { Line2 } from 'three/addons/lines/Line2.js'
import { LineGeometry } from 'three/addons/lines/LineGeometry.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { type Command, type Point, type CPA, type SceneData, type Ship, nmi, trace } from './data'
import { ghost, type Fleet } from './fleet'
import { smooth } from './story'

// Colours of the overlay: own ship (accent blue), target (white), risk (coral), clear (cyan).
export const INK = {
  own: 0x21f5e3,
  ownSoft: 0x62deff,
  target: 0xf2f5f7,
  risk: 0xff6a4d,
  clear: 0x52d6c9,
  plan: 0xeaf1f5,
}
const v = (p: Point, h = 0.78) => new T.Vector3(p[0], h, -p[1])
type Look = {
  width: number
  opacity?: number
  dash?: number
  fade?: number // fraction of the length over which the far end fades out
  flow?: boolean // moving dashes along the line
  h?: number
}
// A screen-space line whose alpha can fade toward its far end, which can be drawn on progressively (reveal) and
// which can carry moving dashes. Distances along the line drive all three.
function line(pts: Point[], color: number, look: Look) {
  const g = new LineGeometry()
  const h = look.h ?? 2.4
  g.setPositions(pts.flatMap((p) => [p[0], h, -p[1]]))
  let total = 0
  for (let i = 1; i < pts.length; i++)
    total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
  const m = new LineMaterial({
    linewidth: look.width,
    color,
    transparent: true,
    depthWrite: false,
    dashed: true,
    dashSize: 1e9,
    gapSize: 0,
    fog: false,
  })
  const u = {
    total: { value: Math.max(total, 1) },
    reveal: { value: 1 },
    fadeOut: { value: look.fade ?? 0 },
    dash: { value: look.dash ?? 0 },
    flow: { value: look.flow ? 1 : 0 },
    clock: { value: 0 },
  }
  m.userData.u = u
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u)
    shader.fragmentShader = shader.fragmentShader
      .replace(
        'uniform float linewidth;',
        'uniform float linewidth;\nuniform float total,reveal,fadeOut,dash,flow,clock;',
      )
      .replace(
        'gl_FragColor = vec4( diffuseColor.rgb, alpha );',
        `float along=vLineDistance/total;
        if(along>reveal) discard;
        float a=alpha;
        if(fadeOut>0.) a*=1.-smoothstep(1.-fadeOut,1.,along);
        a*=smoothstep(0.,.012,reveal-along+.012);
        if(dash>0.){ if(fract((vLineDistance-flow*clock*dash*.9)/dash)>.56) discard; }
        gl_FragColor = vec4( diffuseColor.rgb, a );`,
      )
  }
  m.customProgramCacheKey = () => 'tern-line'
  m.opacity = look.opacity ?? 1
  const l = new Line2(g, m)
  l.computeLineDistances()
  l.frustumCulled = false
  l.userData.weight = look.opacity ?? 1
  return l
}
// Round markers of a fixed size in pixels: filled dots or rings.
const dotVertex = `
attribute float size;
uniform float scale;
void main(){
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
  gl_PointSize=size*scale;
}`
const dotFragment = `
uniform vec3 color;
uniform float opacity,ring;
void main(){
  vec2 c=gl_PointCoord*2.-1.;
  float r=length(c);
  float w=fwidth(r);
  float a=1.-smoothstep(1.-w*1.5,1.,r);
  if(ring>.5) a*=smoothstep(.62-w,.62+w,r);
  if(a<.01) discard;
  gl_FragColor=vec4(color,a*opacity);
  #include <colorspace_fragment>
}`
function dots(pts: Point[], color: number, size: number | number[], ring = false, h = 2.6) {
  const g = new T.BufferGeometry()
  g.setAttribute(
    'position',
    new T.Float32BufferAttribute(
      pts.flatMap((p) => [p[0], h, -p[1]]),
      3,
    ),
  )
  g.setAttribute(
    'size',
    new T.Float32BufferAttribute(
      pts.map((_, i) => (Array.isArray(size) ? size[i] : size)),
      1,
    ),
  )
  const m = new T.ShaderMaterial({
    vertexShader: dotVertex,
    fragmentShader: dotFragment,
    uniforms: {
      color: { value: new T.Color(color) },
      opacity: { value: 1 },
      ring: { value: ring ? 1 : 0 },
      scale: { value: Math.min(devicePixelRatio, 2) },
    },
    transparent: true,
    depthWrite: false,
    depthTest: false,
  })
  const p = new T.Points(g, m)
  p.frustumCulled = false
  p.renderOrder = 5
  return p
}
// Positions along a predicted path at whole minutes of look-ahead (the path holds 30 s points, the last one at
// the closest approach).
const minutes = (path: Point[]) => path.filter((_, i) => i > 0 && i % 2 === 0 && i < path.length - 1)

type Item = { obj: T.Object3D; weight: number }
function setOpacity(items: Item[], a: number, now: number) {
  for (const it of items) {
    it.obj.visible = a > 0.005
    const mat = (it.obj as T.Mesh).material as T.Material & {
      userData: { u?: Record<string, { value: number }> }
    }
    mat.opacity = a * it.weight
    if ((mat as T.ShaderMaterial).uniforms?.opacity)
      (mat as T.ShaderMaterial).uniforms.opacity.value = a * it.weight
    const u = mat.userData?.u
    if (!u) continue
    u.reveal.value = a <= 0.005 ? 0 : 1.001
    u.clock.value = now
  }
}
export class Overlay {
  root = new T.Group()
  layers: Record<string, Item[]> = {
    before: [],
    after: [],
    fan: [],
    tracks: [],
    selected: [],
    route: [],
    edge: [],
  }
  markers = byId('markers')
  anchor?: T.Vector3
  past?: Line2
  id = ''
  constructor(public label: HTMLElement) {}
  add(key: string, obj: T.Object3D, weight = obj.userData.weight ?? 1) {
    this.layers[key].push({ obj, weight })
    this.root.add(obj)
  }
  clear() {
    for (const arr of Object.values(this.layers)) {
      for (const { obj } of arr) {
        const o = obj as T.Mesh
        if (o instanceof Line2 || o instanceof T.Points) o.geometry.dispose()
        ;(o.material as T.Material).dispose()
      }
      arr.length = 0
    }
    this.root.clear()
    this.anchor = undefined
    this.past = undefined
    this.label.hidden = true
    this.id = ''
  }
  setup(s: SceneData, run: string, ship: Ship, cmd: Command | undefined, fleet: Fleet) {
    const track = s.runs[run].tracks[ship.label]
    const id = [s.case, run, ship.label, cmd?.step, fleet.entries.size].join('/')
    if (this.id === id) return
    this.clear()
    this.id = id
    if (track) {
      this.start = track[0][0] * s.step_s
      // The route: the planned course ahead of the start (thin, faint), the whole track of this run as the
      // ship follows it (faint ahead of the ship, solid behind it, drawn from the same integration that moves it).
      const [x, y] = track[0].slice(1, 3),
        ang = (ship.plan_course * Math.PI) / 180
      const ends: Point[] = [0, 45000].map((l) => [x + l * Math.sin(ang), y + l * Math.cos(ang)])
      this.add('route', line(ends, INK.plan, { width: 1, opacity: 0.2, dash: 140, fade: 0.6, h: 2.2 }))
      const { points: path, interval } = trace(s, run, ship.label)
      this.trackInterval = interval
      this.add('route', line(path, INK.ownSoft, { width: 1.6, opacity: 0.55, h: 2.3 }))
      this.past = line(path, INK.own, { width: 3, opacity: 1, h: 2.5 })
      this.add('route', this.past)
    }
    if (!cmd) return
    const d = cmd
    const own = fleet.entries.get(ship.label),
      target = fleet.entries.get(d.limiting)
    if (!own || !target) return
    const outline = target.mesh.clone()
    outline.castShadow = false
    outline.material = logDepth(new T.ShaderMaterial({
      side: T.BackSide,
      transparent: true,
      depthWrite: false,
      uniforms: { pixel: { value: new T.Vector2() }, alpha: { value: 1 } },
      vertexShader: `uniform vec2 pixel;
      void main(){
        vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.);
        vec2 n=(normalMatrix*normal).xy;
        p.xy+=n/max(.01,length(n))*pixel*p.w;
        gl_Position=p;
      }`,
      fragmentShader: `uniform float alpha;
      void main(){
        gl_FragColor=vec4(1.,.45,.33,alpha);
        #include <colorspace_fragment>
      }`,
    }))
    this.add('edge', outline)
    // Forecast on the present course: both ships at equal look-ahead times (one marker a minute), as Figure 5.
    this.add('tracks', line(d.own_path_before, INK.ownSoft, { width: 2, fade: 0.08 }))
    this.add('tracks', dots(minutes(d.own_path_before), INK.ownSoft, 6))
    this.add('tracks', line(d.tgt_path_before, INK.target, { width: 1.6, fade: 0.08 }))
    this.add('tracks', dots(minutes(d.tgt_path_before), INK.target, 5))
    // Candidate courses, coloured by the clearance each would give: below the band, short of the target
    // distance D, or clear of it.
    const band = s.tables.band_nm
    for (const c of d.candidates) {
      if (c.path.length < 2) continue
      const color = c.clearance_nm < band ? INK.risk : c.clearance_nm < d.D_nm ? INK.target : INK.clear
      const chosen = c.offset_deg === d.offset_after
      this.add(
        'fan',
        line(c.path, color, {
          width: chosen ? 2.4 : 1.1,
          opacity: chosen ? 1 : c.compliant ? 0.55 : 0.22,
          fade: 0.35,
        }),
      )
    }
    // The selected course: solid with moving dashes, and the target on its forecast.
    this.add('selected', line(d.own_path_after, INK.own, { width: 2.6, dash: 60, flow: true }))
    this.add('selected', dots(minutes(d.own_path_after), INK.own, 6))
    this.add('selected', line(d.tgt_path_after, INK.target, { width: 1.5, fade: 0.08 }))
    this.add('selected', dots(minutes(d.tgt_path_after), INK.target, 5))
    const mark = (key: string, cpa: CPA, ownPath: Point[], tgtPath: Point[]) => {
      const a = ghost(own.mesh),
        b = ghost(target.mesh)
      for (const [m, at, path] of [
        [a, cpa.own, ownPath],
        [b, cpa.tgt, tgtPath],
      ] as const) {
        const q = path.at(-2) ?? at
        m.position.copy(v(at, 0))
        m.rotation.set(0, -Math.atan2(at[0] - q[0], at[1] - q[1]), 0)
        this.add(key, m, 0.3)
      }
      const color = cpa.d_m < band * 1852 ? INK.risk : INK.clear
      this.add(key, line([cpa.own, cpa.tgt], color, { width: 2, h: 2.8 }))
      this.add(key, dots([cpa.own, cpa.tgt], color, 15, true, 2.8))
      this.add(key, dots([cpa.own, cpa.tgt], color, 5, false, 2.8))
    }
    mark('before', d.cpa_before, d.own_path_before, d.tgt_path_before)
    mark('after', d.cpa_after, d.own_path_after, d.tgt_path_after)
  }
  start = 0
  trackInterval = 0
  update(
    x: number,
    cmd: Command | undefined,
    fleet: Fleet,
    t: number,
    camera: T.PerspectiveCamera,
    now: number,
    right: number,
    middle: number,
  ) {
    const layers = this.layers
    const fade = (start: number, end: number) => smooth((x - start) / 0.22) * (1 - smooth((x - end) / 0.22))
    setOpacity(layers.tracks, fade(1.97, 4.76), now)
    setOpacity(layers.before, fade(2.95, 3.86), now)
    setOpacity(layers.after, fade(4.93, 5.32), now)
    setOpacity(layers.selected, fade(4.8, 5.86), now)
    setOpacity(layers.fan, fade(3.94, 4.78), now)
    setOpacity(layers.route, x >= 5.8 && x < 7.3 ? fade(5.8, 7) : 0, now)
    // The travelled part of the track ends at the ship.
    if (this.past) {
      const u = (this.past.material as LineMaterial).userData.u
      const total = this.past.geometry.attributes.instanceDistanceEnd as
        T.InterleavedBufferAttribute | undefined
      const pts = (this.past.geometry as LineGeometry).attributes.instanceStart.count
      const k = Math.min(pts, Math.max(0, t - this.start) / this.trackInterval)
      // Only the two distances beside the current time are needed.
      const i = Math.floor(k),
        f = k - i
      const start = total && i > 0 ? total.getX(i - 1) : 0
      const end = total && i < pts ? total.getX(i) : start
      const along = start + f * (end - start)
      u.reveal.value = Math.max(0, along / u.total.value)
    }
    this.label.hidden = true
    this.anchor = undefined
    const edge = layers.edge[0]?.obj as T.Mesh | undefined
    this.markers.hidden = true
    if (!edge || !cmd) return
    if (x < 5.8 && camera.position.y > 700) {
      this.markers.hidden = false
      const points = [cmd.own_path_before[0], cmd.tgt_path_before[0]]
      points.forEach((point, i) => {
        const el = this.markers.children[i] as HTMLElement
        const p = v(point).project(camera)
        el.hidden = Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)) > 1
        el.textContent = i === 0 ? cmd.ship : cmd.limiting
        el.style.left = (p.x + 1) * 50 + '%'
        el.style.top = (1 - p.y) * 50 + '%'
        const left = ((p.x + 1) * innerWidth) / 2
        const endpoint = v(i === 0 ? cmd.cpa_before.own : cmd.cpa_before.tgt).project(camera)
        el.classList.toggle('left', left > right - 65 || (p.x <= endpoint.x && left > 65))
        // A fixed-size arrow shows which way each ship travels on this path.
        const arrow = this.markers.children[2 + i] as HTMLElement
        const path =
          i === 0
            ? x < 4.5
              ? cmd.own_path_before
              : cmd.own_path_after
            : x < 4.5
              ? cmd.tgt_path_before
              : cmd.tgt_path_after
        const last = v(path.at(-1)!).project(camera)
        arrow.hidden =
          el.hidden ||
          (x > 4 && x < 4.8) ||
          Math.hypot((p.x - last.x) * innerWidth, (p.y - last.y) * innerHeight) < 86
        if (!arrow.hidden) {
          const idx = Math.floor((path.length - 1) * 0.45)
          const a = v(path[idx]).project(camera),
            b = v(path[idx + 1]).project(camera)
          arrow.style.left = (1 + (a.x + b.x) / 2) * 50 + '%'
          arrow.style.top = (1 - (a.y + b.y) / 2) * 50 + '%'
          arrow.style.setProperty(
            '--angle',
            Math.atan2((a.y - b.y) * innerHeight, (b.x - a.x) * innerWidth) + 'rad',
          )
        }
      })
    }
    const source = fleet.entries.get(cmd.limiting)!.mesh
    edge.visible = source.visible && x >= 1 && x < 2.52
    edge.position.copy(source.position)
    edge.quaternion.copy(source.quaternion)
    const u = (edge.material as T.ShaderMaterial).uniforms
    u.pixel.value.set(3 / innerWidth, 3 / innerHeight)
    u.alpha.value = fade(1, 2.28)
    const alpha = Math.max(fade(2.95, 3.86), fade(4.93, 5.32))
    if (alpha > 0.01) {
      const c = x < 4.5 ? cmd.cpa_before : cmd.cpa_after
      this.anchor = v(c.own).lerp(v(c.tgt), 0.5)
      const p = this.anchor.clone().project(camera)
      this.label.hidden = Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)) > 1
      this.label.innerHTML = `<b>${nmi(c.d_m)}</b><span>Closest in ${(c.t_s / 60).toFixed(1)} min</span>`
      this.label.classList.toggle('risk', c.d_m < 1852 * fleet.data.tables.band_nm)
      this.label.style.opacity = String(alpha)
      const below = ((1 - p.y) * innerHeight) / 2 > middle && camera.position.y > 700
      this.label.classList.toggle('below', below)
      // Leave the whole CPA segment and the target's start marker visible.
      const heights = [c.own, c.tgt, cmd.tgt_path_before[0]].map(
        (q) => ((1 - v(q).project(camera).y) * innerHeight) / 2,
      )
      const y =
        camera.position.y > 700
          ? below
            ? Math.max(...heights)
            : Math.min(...heights)
          : ((1 - p.y) * innerHeight) / 2
      this.label.style.setProperty('--anchor', (p.x + 1) * 50 + '%')
      this.label.style.top = 'clamp(68px,' + y + 'px,100vh - 60px)'
    }
  }
}
