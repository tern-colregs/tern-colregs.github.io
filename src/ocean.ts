import { logDepth } from './depth'
import * as T from 'three'
import { hullReflection } from './reflection'

// Periodic wave slopes. Integer wave numbers keep adjacent tiles continuous. Directions spread around the wind
// (not a narrow band, which drew streaks), amplitude falling with wave number, so the tile reads as a sea surface.
function spectrum() {
  const size = 256,
    buf = new Uint8Array(size * size * 4),
    cosT = new Float32Array(size),
    sinT = new Float32Array(size)
  let seed = 31
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < size; i++) {
    cosT[i] = Math.cos((i * Math.PI * 2) / size)
    sinT[i] = Math.sin((i * Math.PI * 2) / size)
  }
  const modes: number[][] = []
  while (modes.length < 180) {
    const angle = 0.45 + (rand() - 0.5) * Math.PI * 1.7,
      f = 2 + rand() ** 1.6 * 58
    const kx = Math.round(Math.cos(angle) * f),
      ky = Math.round(Math.sin(angle) * f)
    if (!kx && !ky) continue
    const k = Math.hypot(kx, ky),
      amp = k ** -1.45
    modes.push([kx, ky, Math.floor(rand() * size), amp * kx, amp * ky, amp])
  }
  const sx = new Float32Array(size * size),
    sy = new Float32Array(size * size),
    h = new Float32Array(size * size)
  let s2 = 0,
    h2 = 0
  for (let y = 0, i = 0; y < size; y++)
    for (let x = 0; x < size; x++, i++) {
      let dx = 0,
        dy = 0,
        d = 0
      for (const m of modes) {
        const p = (m[0] * x + m[1] * y + m[2]) & 255
        dx += m[3] * cosT[p]
        dy += m[4] * cosT[p]
        d += m[5] * sinT[p]
      }
      sx[i] = dx
      sy[i] = dy
      h[i] = d
      s2 += dx * dx + dy * dy
      h2 += d * d
    }
  const ks = 46 / Math.sqrt(s2 / (2 * size * size)),
    kh = 52 / Math.sqrt(h2 / (size * size))
  for (let i = 0, k = 0; i < size * size; i++) {
    buf[k++] = T.MathUtils.clamp(128 + sx[i] * ks, 0, 255)
    buf[k++] = T.MathUtils.clamp(128 + sy[i] * ks, 0, 255)
    buf[k++] = T.MathUtils.clamp(128 + h[i] * kh, 0, 255)
    buf[k++] = rand() * 255
  }
  const tex = new T.DataTexture(buf, size, size)
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.magFilter = T.LinearFilter
  tex.anisotropy = 2
  tex.generateMipmaps = true
  tex.needsUpdate = true
  return tex
}
export const noise = spectrum()

// Direction-only sky. Keep the sharp solar disc and the cloud noise out of the water BRDF.
const atmosphere = `
uniform vec3 sun, sunlight, horizon, zenith;
uniform float time;
uniform sampler2D detail;
vec3 skyLight(vec3 ray){
  float altitude=max(0.,ray.y);
  float sunward=max(0.,dot(ray,sun));
  float depth=1.-exp(-6.7*altitude);
  return mix(horizon,zenith,depth) + sunlight*(.12*pow(sunward,5.)+.34*pow(sunward,36.));
}
`
const skyVertex = `
varying vec3 direction;
void main(){
  direction=position;
  gl_Position=(projectionMatrix*vec4(mat3(viewMatrix)*position,1.)).xyww;
}`
const skyFragment =
  atmosphere +
  `
varying vec3 direction;
// Continuous, mip-filtered value noise. Use a gently curved cloud deck to avoid
// an infinite spatial frequency where the sky meets the water.
float valueNoise(vec2 p){
  vec2 f=fract(p);
  return texture2D(detail,(floor(p)+f*f*(3.-2.*f)+.5)/256.).a;
}
float cloud(vec2 p){
  float a=.51, v=0.;
  for(int i=0;i<7;i++){
    v+=a*valueNoise(p);
    p=mat2(1.65,1.21,-1.21,1.65)*p+7.6;
    a*=.51;
  }
  return v;
}
void main(){
  vec3 d=normalize(direction);
  float altitude=max(d.y,0.);
  vec3 col=skyLight(d);
  float cosSun=max(0.,dot(d,sun));
  float glow=pow(cosSun,320.);
  col+=sunlight*(glow*.52+1.8*smoothstep(.999968,.999981,cosSun));
  vec2 p=d.xz/(.072+altitude)*2.25+time*vec2(.006,.002);
  float weather=valueNoise(p*.34+17.);
  float f=cloud(p)+.16*(weather-.5);
  float cover=smoothstep(.47,.63,f)*smoothstep(.012,.135,altitude);
  float shade=clamp(.6+2.6*(f-cloud(p+sun.xz*.14))-.8*(f-.5),0.,1.);
  vec3 vapor=mix(horizon*.67,sunlight*1.35,shade)+glow*.24;
  col=mix(col,vapor,cover*.85);
  float veil=cloud(p*vec2(.85,2.8)+34.);
  col=mix(col,horizon,.34*smoothstep(.49,.75,veil)*smoothstep(.01,.19,altitude));
  gl_FragColor=vec4(col,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

// The mesh carries only long swells. Remove a train before grid spacing
// becomes too coarse for it. Sharp detail is sampled in world space below.
export const swell = `
float wave(vec2 p,vec2 dir,float lengthW,float a,float t){
  float k=6.283185/lengthW;
  return a*sin(dot(p,dir)*k-sqrt(9.81*k)*t);
}
float heightAt(vec2 p,float t){
  float r=length(p-cameraPosition.xz);
  return (wave(p,vec2(.94,.34),94.,.32,t)
        + wave(p,vec2(.64,-.77),63.,.18,t)
        + wave(p,vec2(.23,.97),43.,.11,t))*(1.-smoothstep(240.,950.,r))
        + wave(p,vec2(.83,-.55),27.,.075,t)*(1.-smoothstep(140.,450.,r));
}`
const vertexShader =
  swell +
  `
uniform float time;
varying vec3 wp;
void main(){
  wp=(modelMatrix*vec4(position,1.)).xyz;
  wp.y=heightAt(wp.xz,time);
  gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);
}`
const fragmentShader =
  atmosphere +
  `
varying vec3 wp;
uniform float travel,reflectionWeight;
uniform mat4 mirrorMatrix;
uniform sampler2D mirrorTexture;
uniform vec4 vessel;
uniform vec2 axis;
vec2 train(vec2 p,vec2 dir,float L,float a,float filterSize){
  float k=6.283185/L;
  float phase=k*dot(dir,p)-sqrt(9.81*k)*time;
  return a*k*dir*cos(phase)*(1.-smoothstep(.1,.46,filterSize/L));
}
// Explicit footprint includes the distance the chase camera travels during
// exposure, so fast-forward cannot turn subpixel ripples into strobing light.
vec3 ripples(vec2 p,float scale,float footprint){
  float lod=max(0.,log2(footprint*256./scale));
  return textureLod(detail,p/scale,lod).rgb-.5;
}
void main(){
  vec3 eye=cameraPosition-wp;
  float dist=length(eye);
  vec3 V=eye/dist;
  vec2 p=wp.xz;
  float px=max(length(dFdx(p)),length(dFdy(p)));
  float footprint=max(.025,length(vec2(px*.28,travel)));
  mat2 rotate=mat2(.8,-.6,.6,.8);
  vec2 q=rotate*p;
  vec2 n=train(p,vec2(.94,.34),94.,.32,footprint)
        +train(p,vec2(.64,-.77),63.,.18,footprint)
        +train(p,vec2(.23,.97),43.,.11,footprint)
        +train(p,vec2(.83,-.55),27.,.075,footprint);
  vec3 broad=ripples(q-vec2(.85,.35)*time,215.,footprint);
  vec3 wind=ripples(p+vec2(-.32,.51)*time,64.,footprint);
  vec3 fine=ripples(q.yx-vec2(.32,.21)*time,18.,footprint);
  n+=transpose(rotate)*(.086*broad.xy+.091*fine.yx)+.106*wind.xy;
  float visibility=1.-smoothstep(1100.,5500.,dist);
  vec2 small=texture2D(detail,(p*vec2(1.,1.6)-time*.22)/24.).rg-.5;
  n+=.08*small/(1.+travel);
  n*=visibility;
  vec3 N=normalize(vec3(-n.x,1.,-n.y));
  vec3 R=reflect(-V,N);
  R.y=sqrt(R.y*R.y+.012);
  // Mean Fresnel follows the viewing angle. Bound the local slope contribution
  // at grazing incidence, where individual facets disappear behind each other.
  float nv=clamp(mix(V.y,dot(V,N),.79),0.,1.);
  float F=.024+.42*pow(1.-nv,5.);
  vec3 reflected=skyLight(normalize(R));
  if(reflectionWeight>0.){
    // Project at mean sea level, then break the reflected silhouette up
    // with the same filtered slopes as the rest of the water.
    vec4 m=mirrorMatrix*vec4(wp.x,0.,wp.z,1.);
    vec2 uv=.5+.5*m.xy/max(m.w,.01);
    vec2 distortion=vec2(dot(n,vec2(V.z,-V.x)),dot(n,V.xz));
    uv+=distortion*vec2(.15,.37);
    float border=smoothstep(0.,.08,min(min(uv.x,uv.y),min(1.-uv.x,1.-uv.y)));
    vec4 hull=textureLod(mirrorTexture,uv,1.85+1.35*min(1.,travel));
    reflected+=reflectionWeight*border*.87*(hull.rgb-reflected*hull.a);
  }
  float crest=clamp(.50+visibility*(.58*broad.z+.23*wind.z+wp.y*.26),0.,1.);
  vec3 deep=mix(vec3(.007,.042,.078),vec3(.014,.094,.148),crest);
  deep+=vec3(.002,.016,.016)*max(0.,dot(N,sun));
  vec3 col=mix(deep,reflected*.8,F);
  // A broad, bounded glint without a division by the grazing angle.
  vec3 H=normalize(sun+V);
  float nh=clamp(dot(N,H),0.,1.);
  float rough=.024+.036*smoothstep(.5,12.,footprint);
  float glint=rough/(rough+1.-nh*nh);
  col+=sunlight*.17*glint*glint;
  // The followed hull occludes skylight along its waterline.
  vec2 delta=p-vessel.xy;
  vec2 local=abs(vec2(dot(delta,axis.yx*vec2(-1.,1.)),dot(delta,axis)))/vessel.zw;
  float contact=1.-smoothstep(.38,.9,length(vec2(local.x,local.y*local.y*2.)));
  col*=1.-contact*.66;
  float haze=1.-exp(-length(eye.xz)*.000052*exp(-cameraPosition.y*.001));
  col=mix(col,skyLight(-V),haze);
  gl_FragColor=vec4(col,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

export function ocean(world: T.Scene, renderer: T.WebGLRenderer, low: boolean, warm: boolean) {
  const sun = new T.Vector3(),
    sunlight = new T.Color(),
    horizon = new T.Color(),
    zenith = new T.Color()
  const reflection = hullReflection(renderer, low)
  const uniforms = {
    ...reflection.uniforms,
    time: { value: 0 },
    detail: { value: noise },
    sun: { value: sun },
    sunlight: { value: sunlight },
    horizon: { value: horizon },
    zenith: { value: zenith },
    travel: { value: 0 },
    vessel: { value: new T.Vector4(0, 0, 1, 1) },
    axis: { value: new T.Vector2(0, 1) },
  }
  const sky = new T.Mesh(
    new T.BoxGeometry(2, 2, 2),
    new T.ShaderMaterial({
      vertexShader: skyVertex,
      fragmentShader: skyFragment,
      uniforms,
      side: T.BackSide,
      depthWrite: false,
    }),
  )
  sky.frustumCulled = false
  const light = new T.DirectionalLight()
  const ambient = new T.HemisphereLight(0xe4f2ff, 0x7191a0, 1.12)
  renderer.shadowMap.enabled = !low
  renderer.shadowMap.type = T.PCFShadowMap
  light.shadow.mapSize.set(2048, 2048)
  Object.assign(light.shadow.camera, { left: -240, right: 240, bottom: -240, top: 240, near: 20, far: 1400 })
  light.shadow.camera.updateProjectionMatrix()
  light.shadow.normalBias = 0.09
  light.shadow.bias = -0.00008
  light.shadow.radius = 3
  world.add(sky, light.target, light, ambient)
  const fog = new T.FogExp2(0xbaceda)
  world.fog = fog
  function lighting(morning: boolean) {
    const el = T.MathUtils.degToRad(morning ? 9 : 32),
      az = T.MathUtils.degToRad(morning ? 177 : 106)
    sun.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el))
    if (morning) {
      sunlight.setRGB(1.24, 0.68, 0.36)
      horizon.setRGB(1.24, 0.68, 0.42)
      zenith.setRGB(0.082, 0.177, 0.34)
    } else {
      sunlight.setRGB(1, 0.975, 0.905)
      horizon.setRGB(0.5, 0.79, 1.04)
      zenith.setRGB(0.024, 0.139, 0.36)
    }
    light.color.copy(sunlight)
    light.intensity = morning ? 2.4 : 2.85
    ambient.intensity = morning ? 1.6 : 1.68
    fog.color.copy(horizon)
  }
  lighting(warm)
  const grid = low ? 116 : 208
  const plane = new T.PlaneGeometry(2, 2, grid, grid)
  const p = plane.attributes.position
  const spread = (v: number) => v * (190 + 2100 * v ** 2 + 57000 * v ** 10)
  for (let i = 0; i < p.count; i++) p.setXY(i, spread(p.getX(i)), spread(p.getY(i)))
  const sea = new T.Mesh(plane, logDepth(new T.ShaderMaterial({ vertexShader, fragmentShader, uniforms })))
  sea.rotation.x = -Math.PI / 2
  sea.frustumCulled = false
  world.add(sea)
  function update(
    camera: T.PerspectiveCamera,
    t: number,
    ship: T.Mesh,
    beam: number,
    length: number,
    travel: number,
  ) {
    reflection.draw(camera, ship, length)
    const at = camera.position
    light.castShadow = !low && at.y < 600
    light.target.position.copy(ship.position)
    light.position.copy(light.target.position).addScaledVector(sun, 600)
    uniforms.vessel.value.set(ship.position.x, ship.position.z, beam, length)
    uniforms.axis.value.set(Math.sin(ship.rotation.y), Math.cos(ship.rotation.y))
    uniforms.time.value = t
    uniforms.travel.value = travel
    sea.position.set(at.x, 0, at.z)
    fog.density = 0.00004 * Math.exp(-at.y * 0.0008)
  }
  return { update, lighting }
}
