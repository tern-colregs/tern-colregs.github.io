import * as T from 'three'
import {
  EffectComposer,
  RenderPass,
  EffectPass,
  SMAAEffect,
  ToneMappingEffect,
  ToneMappingMode,
} from 'postprocessing'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { ocean } from './ocean'
import { Overlay } from './overlay'
import { Fleet } from './fleet'
import { type SceneData, type Pose } from './data'
import { world as position } from './story'
import { byId } from './dom'
export class Stage {
  canvas = byId<HTMLCanvasElement>('sea')
  renderer = new T.WebGLRenderer({
    canvas: this.canvas,
    powerPreference: 'high-performance',
    alpha: false,
    logarithmicDepthBuffer: true, // distant hulls keep their depth resolution and do not flicker
  })
  scene = new T.Scene()
  camera = new T.PerspectiveCamera(40, innerWidth / innerHeight, 0.5, 90000)
  low = matchMedia('(pointer:coarse)').matches || innerWidth < 720
  warm = new URLSearchParams(location.search).get('light') === 'morning'
  water = ocean(this.scene, this.renderer, this.low, this.warm)
  overlay = new Overlay(byId('distance'))
  composer = new EffectComposer(this.renderer, {
    frameBufferType: T.HalfFloatType,
    multisampling: this.low ? 0 : Math.min(4, this.renderer.capabilities.maxSamples),
  })
  orbit = new OrbitControls(this.camera, this.canvas)
  fleet!: Fleet
  ray = new T.Raycaster()
  anchor = new T.Vector3()
  constructor() {
    this.scene.add(this.overlay.root)
    this.orbit.enabled = false
    this.orbit.screenSpacePanning = false
    this.orbit.maxDistance = 15000
    this.orbit.maxPolarAngle = Math.PI / 2 - 0.012
    this.orbit.enableDamping = true
    this.orbit.dampingFactor = 0.11
    this.renderer.toneMapping = T.NoToneMapping
    this.composer.addPass(new RenderPass(this.scene, this.camera))
    this.composer.addPass(
      new EffectPass(
        this.camera,
        new SMAAEffect(),
        new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }),
      ),
    )
    this.resize()
    window.addEventListener('resize', () => this.resize())
  }
  resize() {
    this.camera.aspect = innerWidth / innerHeight
    this.camera.updateProjectionMatrix()
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.low ? 1.25 : 1.6))
    this.composer.setSize(innerWidth, innerHeight)
  }
  async load(data: SceneData) {
    if (this.fleet?.data === data) return
    this.overlay.clear()
    if (this.fleet) {
      this.scene.remove(this.fleet.root)
      this.fleet.dispose()
    }
    const fleet = (this.fleet = new Fleet(data))
    this.scene.add(fleet.root)
    await Promise.all(data.ships.map((s) => fleet.add(s)))
  }
  startFree(p: Pose, length: number) {
    this.orbit.minDistance = length * 0.8
    this.anchor.copy(position(p))
    this.camera.getWorldDirection(this.orbit.target)
    this.orbit.target
      .multiplyScalar(Math.max(length * 0.8, this.camera.position.distanceTo(this.anchor)))
      .add(this.camera.position)
    this.orbit.enabled = true
  }
  follow(p: Pose) {
    const next = position(p),
      delta = next.clone().sub(this.anchor)
    this.anchor.copy(next)
    this.camera.position.add(delta)
    this.orbit.target.add(delta)
    this.orbit.update()
    if (this.camera.position.y < 1.6) {
      this.orbit.target.y += 1.6 - this.camera.position.y
      this.camera.position.y = 1.6
    }
    this.camera.near = Math.max(0.15, this.camera.position.y * 0.004)
    this.camera.updateProjectionMatrix()
    this.camera.updateMatrixWorld()
  }
  pick(x: number, y: number) {
    this.ray.setFromCamera(new T.Vector2((2 * x) / innerWidth - 1, 1 - (2 * y) / innerHeight), this.camera)
    const hit = this.ray.intersectObjects(
      [...this.fleet.entries.values()].filter((e) => e.mesh.visible).map((e) => e.mesh),
      false,
    )[0]
    return hit && this.fleet.entries.get(hit.object.name)
  }
  draw(t: number, label: string, travel: number) {
    const entry = this.fleet.entries.get(label)
    if (entry) this.water.update(this.camera, t, entry.mesh, entry.s.B, entry.s.L, travel)
    this.composer.render()
  }
  save(width: number, include: boolean, name: string) {
    // A separate floating point pass preserves the interactive canvas and camera.
    const height = (width * 9) / 16,
      canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')!
    const tile = 1920,
      th = 1080,
      view = this.camera.clone()
    view.clearViewOffset()
    const raw = new T.WebGLRenderTarget(tile, th, { type: T.HalfFloatType, samples: 2 })
    const out = new T.WebGLRenderTarget(tile, th, { depthBuffer: false })
    const quad = new T.Mesh(
      new T.PlaneGeometry(2, 2),
      new T.ShaderMaterial({
        uniforms: { image: { value: raw.texture } },
        vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}',
        fragmentShader: `uniform sampler2D image; varying vec2 vUv;
      #include <tonemapping_pars_fragment>
      void main(){gl_FragColor=sRGBTransferOETF(vec4(ACESFilmicToneMapping(texture2D(image,vUv).rgb),1.));}`,
      }),
    )
    quad.frustumCulled = false
    const dest = new T.Scene()
    dest.add(quad)
    const pixels = new Uint8Array(tile * th * 4),
      img = ctx.createImageData(tile, th)
    const prev = this.overlay.root.visible
    this.overlay.root.visible = prev && include
    const lines: LineMaterial[] = []
    this.overlay.root.traverse((obj) => {
      const mat = (obj as T.Mesh).material
      if (mat instanceof LineMaterial) {
        mat.linewidth *= width / innerWidth
        lines.push(mat)
      }
    })
    const r = this.renderer
    const auto = r.autoClear
    try {
      r.autoClear = true
      // Fill one shared reflection map before rendering the tiles.
      view.aspect = width / height
      view.updateProjectionMatrix()
      r.setRenderTarget(raw)
      r.render(this.scene, view)
      view.userData.tile = true
      for (let y = 0; y < height; y += th)
        for (let x = 0; x < width; x += tile) {
          view.setViewOffset(width, height, x, y, tile, th)
          r.setRenderTarget(raw)
          r.render(this.scene, view)
          r.setRenderTarget(out)
          r.render(dest, view)
          r.readRenderTargetPixels(out, 0, 0, tile, th, pixels)
          for (let j = 0; j < th; j++)
            img.data.set(pixels.subarray((th - 1 - j) * tile * 4, (th - j) * tile * 4), j * tile * 4)
          if (!pixels.some((v, i) => i % 4 !== 3 && v > 3)) throw Error('Empty render at ' + x + ',' + y)
          ctx.putImageData(img, x, y)
        }
    } finally {
      r.setRenderTarget(null)
      r.autoClear = auto
      this.overlay.root.visible = prev
      lines.forEach((mat) => (mat.linewidth /= width / innerWidth))
      raw.dispose()
      out.dispose()
      quad.geometry.dispose()
      quad.material.dispose()
    }
    canvas.toBlob((blob) => {
      if (!blob) return
      const a = document.createElement('a')
      a.download = name + '-' + width + '.png'
      a.href = URL.createObjectURL(blob)
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 30000)
    })
  }
}
