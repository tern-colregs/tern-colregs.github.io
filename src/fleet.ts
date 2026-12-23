import { asset } from './asset'
import { marinePaint } from './paint'
import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { noise, swell } from './ocean'
import { logDepth } from './depth'
import { motion, modelOf, radians, clamp, type Ship, type Pose, type SceneData } from './data'

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
const cache = new Map<string, Promise<T.BufferGeometry>>()
// Hull side colours by model; the own ship takes the accent navy. The models carry the marker colour (0, 0, 1).
const HULL: Record<string, string> = {
  container: '#3b4751',
  'container-large': '#3b4751',
  bulk: '#4b2f29',
  tanker: '#622a24',
  fishing: '#2c5a7a',
  patrol: '#7e888d',
  passenger: '#efede7',
  sailing: '#ecebe6',
  generic: '#a9502f',
}
// Some hulls (bulk carrier, tanker) build each deckhouse tier from a white block and a slightly wider grey deck
// plate whose top faces lie in the same plane. Two coplanar faces flicker as the camera moves, so lower the top
// of the smaller part of each such pair by 3 cm (model units ~ metres), leaving the deck plate on top.
function separate(geo: T.BufferGeometry) {
  const pos = geo.attributes.position as T.BufferAttribute,
    color = geo.attributes.color,
    index = geo.index
  if (!index || !color) return
  type Part = { area: number; box: number[]; verts: Set<number>; moved?: boolean }
  const levels = new Map<string, Map<string, Part>>()
  const a = new T.Vector3(),
    b = new T.Vector3(),
    c = new T.Vector3(),
    n = new T.Vector3()
  for (let f = 0; f < index.count; f += 3) {
    const i = index.getX(f),
      j = index.getX(f + 1),
      k = index.getX(f + 2)
    a.fromBufferAttribute(pos, i)
    b.fromBufferAttribute(pos, j)
    c.fromBufferAttribute(pos, k)
    n.subVectors(c, b).cross(a.clone().sub(b))
    const area = n.length() / 2
    if (area < 1e-6 || n.y / (2 * area) < 0.995) continue // upward faces only
    const level = (Math.round(a.y * 500) / 500).toFixed(3)
    const tint = [color.getX(i), color.getY(i), color.getZ(i)].map((x) => x.toFixed(3)).join()
    const parts = levels.get(level) ?? levels.set(level, new Map()).get(level)!
    const p = parts.get(tint) ?? parts.set(tint, { area: 0, box: [Infinity, Infinity, -Infinity, -Infinity], verts: new Set() }).get(tint)!
    p.area += area
    for (const v of [a, b, c]) {
      p.box[0] = Math.min(p.box[0], v.x)
      p.box[1] = Math.min(p.box[1], v.z)
      p.box[2] = Math.max(p.box[2], v.x)
      p.box[3] = Math.max(p.box[3], v.z)
    }
    p.verts.add(i).add(j).add(k)
  }
  const size = (r: number[]) => Math.max(0, r[2] - r[0]) * Math.max(0, r[3] - r[1])
  for (const parts of levels.values()) {
    const list = [...parts.values()].filter((p) => p.area > 1)
    for (const p of list)
      for (const q of list) {
        if (p === q || p.moved || q.moved || p.area > q.area || (p.area === q.area && p.verts.size > q.verts.size)) continue
        const shared = [Math.max(p.box[0], q.box[0]), Math.max(p.box[1], q.box[1]), Math.min(p.box[2], q.box[2]), Math.min(p.box[3], q.box[3])]
        if (size(shared) < 0.5 * size(p.box)) continue
        for (const v of p.verts) pos.setY(v, pos.getY(v) - 0.03)
        p.moved = true // move each part once, and leave the part it sits under in place
      }
  }
  pos.needsUpdate = true
}
function source(model: string) {
  if (!cache.has(model))
    cache.set(
      model,
      loader.loadAsync(asset('models/' + model + '.glb')).then((g) => {
        g.scene.updateMatrixWorld()
        const mesh = g.scene.getObjectByProperty('isMesh', true) as T.Mesh
        // Dequantise once, retaining the glTF origin at the waterline.
        const geo = mesh.geometry
        const pos = geo.attributes.position
        const out = new Float32Array(pos.count * 3)
        const p = new T.Vector3()
        for (let i = 0; i < pos.count; i++)
          p.fromBufferAttribute(pos, i)
            .applyMatrix4(mesh.matrixWorld)
            .toArray(out, i * 3)
        geo.setAttribute('position', new T.BufferAttribute(out, 3))
        separate(geo)
        geo.computeBoundingBox()
        geo.computeBoundingSphere()
        return geo
      }),
    )
  return cache.get(model)!
}
function geometry(model: string, own: boolean) {
  const key = model + (own ? '-own' : '-type')
  if (!cache.has(key))
    cache.set(
      key,
      source(model).then((src) => {
        const geo = src.clone(),
          color = geo.attributes.color
        if (own) {
          const uv = geo.attributes.uv
          // Use the project lettering on the anonymous principal ship only.
          for (let i = 0; i < uv.count; i++) if (uv.getX(i) > 0.9) uv.setY(i, 1)
        }
        const hull = new T.Color(own ? '#253d4d' : (HULL[model] ?? '#4a555c'))
        for (let i = 0; i < color.count; i++)
          if (color.getZ(i) > 0.9 && color.getX(i) < 0.05 && color.getY(i) < 0.05)
            color.setXYZ(i, hull.r, hull.g, hull.b)
        return geo
      }),
    )
  return cache.get(key)!
}
const bodyMat = marinePaint()
const ghostMat = new T.MeshStandardMaterial({
  vertexColors: true,
  transparent: true,
  opacity: 0.25,
  depthWrite: false,
})
export async function vessel(s: Ship, own: boolean) {
  const geo = await geometry(modelOf(s), own)
  const size = geo.boundingBox!.getSize(new T.Vector3())
  const mesh = new T.Mesh(geo, bodyMat)
  mesh.scale.set(s.B / size.x, s.L / size.z, s.L / size.z)
  mesh.castShadow = mesh.receiveShadow = true
  mesh.name = s.label
  return mesh
}
export function ghost(mesh: T.Mesh) {
  const ship = mesh.clone()
  ship.castShadow = ship.receiveShadow = false
  ship.material = ghostMat.clone()
  return ship
}
const foamVertex =
  swell +
  `
uniform float time;
varying vec2 st;
void main(){
  st=uv;
  vec3 world=(modelMatrix*vec4(position,1.)).xyz;
  world.y=heightAt(world.xz,time)+.29;
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}`
const foamFragment = `
uniform sampler2D detail;
uniform float time, strength, beam;
varying vec2 st;
float ridge(float x, float w){
  return exp(-x*x/(w*w));
}
void main(){
  // Distances in beam widths. Resolve the bow wave and the two diverging
  // shoulders separately from the churn immediately behind the propeller.
  float r=abs(st.x), aft=st.y, trail=max(0.,aft);
  vec2 p=st*beam;
  vec2 curl=texture2D(detail,vec2(p.x,p.y*.55-time*1.9)/32.).xy-.5;
  // Two octaves at unrelated scales and angles, so that the foam does not repeat as a pattern.
  float n=.62*texture2D(detail,p/16.+curl*.14-vec2(0.,time*.22)).b
    +.38*texture2D(detail,mat2(.8,-.6,.6,.8)*p/9.3+curl*.1-vec2(.07,time*.31)).b;
  float spray=.55*texture2D(detail,p/4.7+curl*.07-time*.13).b
    +.45*texture2D(detail,mat2(.28,.96,-.96,.28)*p/2.9-time*.17).b;
  float age=smoothstep(0.,15.,trail);
  float behind=smoothstep(-.28,.15,aft);
  float s=r+.07*curl.x+.04*(n-.5);
  float foamNoise=.22+.78*smoothstep(.16,.87,.68*n+.32*spray);
  float width=.25+min(.58,trail*.066);
  float churn=behind*ridge(s,width)*exp(-trail*.14);

  float shoulder=.506+.148*trail;
  float side=ridge(s-shoulder,.105+.026*trail)*exp(-trail*.18);
  float swell=ridge(s-shoulder-.22-.055*trail,.057+.027*trail);
  float wall=side*(.85+.14*behind)+.21*swell*behind;
  float e=clamp(foamNoise*(churn*1.05+wall),0.,.92);
  float wash=behind*ridge(s,width*1.8)*.44*(1.-age);
  vec3 color=mix(vec3(.034,.29,.34),vec3(.87,1.1,1.18),smoothstep(.06,.67,e));
  gl_FragColor=vec4(color,strength*max(wash,e)*(1.-age));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`
// The strip follows sampled stern positions. Before the first sample only the
// local bow and propeller wash are rendered, with no synthetic track points.
const N = 116,
  across = 16
function wash() {
  const geo = new T.PlaneGeometry(1, 1, across, N)
  const mat = logDepth(new T.ShaderMaterial({
    vertexShader: foamVertex,
    fragmentShader: foamFragment,
    uniforms: { detail: { value: noise }, time: { value: 0 }, strength: { value: 1 }, beam: { value: 1 } },
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
  }))
  mat.forceSinglePass = true
  const mesh = new T.Mesh(geo, mat)
  mesh.frustumCulled = false
  return mesh
}
function trail(
  mesh: ReturnType<typeof wash>,
  s: Ship,
  pose: Pose,
  at: (sec: number) => Pose | undefined,
  start: number,
  sec: number,
  clock: number,
) {
  const { L, B } = s
  const attr = mesh.geometry.attributes.position
  mesh.material.uniforms.time.value = clock
  mesh.material.uniforms.beam.value = B
  mesh.material.uniforms.strength.value = clamp(pose.speed / 10)
  const uv = mesh.geometry.attributes.uv
  for (let i = 0; i <= N; i++) {
    const t = i / N,
      d = (t - 0.5) * L + t * B * 15
    const lag = Math.max(0, d - L * 0.5) / ((Math.max(0.2, pose.speed) * 1852) / 3600)
    const history = lag ? at(sec - lag) : pose
    const p = history ?? at(start) ?? pose
    const a = p.heading * radians,
      sn = Math.sin(a),
      cs = Math.cos(a)
    const z =
      lag > 0 ? L * 0.5 + Math.min(L * 1.35, (Math.max(0, lag - sec + start) * pose.speed * 1852) / 3600) : d
    const aft = (d - 0.5 * L) / B
    const w = B * (1.1 + Math.max(aft, 0) * 0.26)
    const bow = clamp((d / L + 0.5) * 4)
    for (let j = 0; j <= across; j++) {
      const index = i * (across + 1) + j
      const lateral = ((2 * j) / across - 1) * w
      attr.setXYZ(index, p.x - z * sn + lateral * cs, 0, -p.y + z * cs + lateral * sn)
      uv.setXY(index, lateral / B, aft)
      // The foam envelope tapers at the stem, with no hard cutoff at the bow.
      if (bow < 1) uv.setX(index, lateral / B / Math.max(0.01, Math.sqrt(bow)))
    }
  }
  uv.needsUpdate = true
  attr.needsUpdate = true
}
export class Fleet {
  root = new T.Group()
  entries = new Map<string, { s: Ship; mesh: T.Mesh; wake: ReturnType<typeof wash>; pose?: Pose }>()
  constructor(public data: SceneData) {}
  async add(s: Ship) {
    const mesh = await vessel(s, s.label === this.data.own),
      wake = wash()
    this.root.add(mesh, wake)
    mesh.visible = wake.visible = false
    this.entries.set(s.label, { mesh, wake, s })
  }
  update(run: string, t: number, clock: number, camera: T.Camera, animate: boolean) {
    const d = this.data
    for (const e of this.entries.values()) {
      const { s, mesh, wake } = e
      const track = d.runs[run].tracks[s.label] ?? d.record[s.label]
      const at = (sec: number) => motion(d, run, s.label, sec)
      const p = (e.pose = at(t))
      mesh.visible = !!p
      wake.visible = false
      if (!p) continue
      const phase = clock * 0.77 + s.L,
        amp = animate ? Math.min(1, 85 / s.L) : 0
      mesh.position.set(p.x, 0.12 * amp * Math.sin(phase), -p.y)
      mesh.rotation.set(
        0.007 * amp * Math.cos(phase),
        -p.heading * radians,
        0.017 * amp * Math.sin(phase * 0.73),
        'YXZ',
      )
      const distance = mesh.position.distanceTo(camera.position)
      if (p.speed > 0.5 && distance < s.L * 90) {
        wake.visible = true
        trail(wake, s, p, at, track[0][0] * d.step_s, t, clock)
      }
    }
  }
  dispose() {
    for (const { wake } of this.entries.values()) {
      wake.geometry.dispose()
      wake.material.dispose()
    }
  }
}
