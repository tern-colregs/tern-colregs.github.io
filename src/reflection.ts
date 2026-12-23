import { logDepth } from './depth'
import * as T from 'three'

// A low-resolution pass for the followed vessel only. The alpha channel is
// coverage, so a filtered texel at the edge blends back into the sky reflection.
export function hullReflection(renderer: T.WebGLRenderer, low: boolean) {
  const target = new T.WebGLRenderTarget(low ? 384 : 896, low ? 256 : 512, {
    minFilter: T.LinearMipmapLinearFilter,
    generateMipmaps: true,
  })
  const mirror = new T.PerspectiveCamera()
  mirror.matrixAutoUpdate = false
  const flip = new T.Matrix4().makeScale(1, -1, 1)
  const scene = new T.Scene()
  const silhouette = new T.Mesh(
    undefined,
    logDepth(new T.ShaderMaterial({
      vertexColors: true,
      vertexShader: `
      varying vec3 tint;
      varying float altitude;
      void main(){
        vec4 p=modelMatrix*vec4(position,1.);
        altitude=p.y;
        tint=color*(.32+.24*max(normal.y,0.));
        gl_Position=projectionMatrix*viewMatrix*p;
      }`,
      fragmentShader: `
      varying float altitude;
      varying vec3 tint;
      void main(){
        if(altitude<0.)discard;
        gl_FragColor=vec4(tint,1.);
      }`,
    })),
  )
  silhouette.matrixAutoUpdate = false
  scene.add(silhouette)
  const uniforms = {
    mirrorTexture: { value: target.texture },
    mirrorMatrix: { value: new T.Matrix4() },
    reflectionWeight: { value: 0 },
  }
  function draw(camera: T.PerspectiveCamera, ship: T.Mesh, length: number) {
    const distance = camera.position.distanceTo(ship.position)
    uniforms.reflectionWeight.value = 1 - T.MathUtils.smoothstep(distance, 4 * length, 10 * length)
    if (!uniforms.reflectionWeight.value) return
    ship.updateWorldMatrix(true, false)
    silhouette.geometry = ship.geometry
    silhouette.matrix.copy(ship.matrixWorld)
    silhouette.matrixWorldNeedsUpdate = true
    // Reflect both the world and the camera's local Y axis to preserve winding.
    mirror.matrix.copy(flip).multiply(camera.matrixWorld).multiply(flip)
    mirror.updateMatrixWorld(true)
    mirror.projectionMatrix.copy(camera.projectionMatrix)
    mirror.projectionMatrix.elements[0] *= 0.78
    mirror.projectionMatrix.elements[5] *= 0.78
    uniforms.mirrorMatrix.value.multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse)
    const previous = renderer.getRenderTarget()
    const alpha = renderer.getClearAlpha()
    try {
      renderer.setRenderTarget(target)
      renderer.setClearAlpha(0)
      renderer.clear()
      renderer.render(scene, mirror)
    } finally {
      renderer.setClearAlpha(alpha)
      renderer.setRenderTarget(previous)
    }
  }
  return { uniforms, draw }
}
