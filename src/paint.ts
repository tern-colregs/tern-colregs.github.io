import * as T from 'three'
import { noise } from './ocean'

// Packed masks for welded steel, oxide and off-white paint, in hull-local
// coordinates. Build once, then let mipmaps reduce fine detail at distance.
function plating() {
  const canvas = document.createElement('canvas')
  canvas.width = 4096
  canvas.height = 384
  const g = canvas.getContext('2d')!
  let seed = 107
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  g.fillStyle = '#aa0000'
  g.fillRect(0, 0, canvas.width, canvas.height)
  for (let row = 0; row < 8; row++) {
    const y = 384 - 48 * (row + 1)
    for (let x = -360 * rand(); x < 4096; x += 344) {
      g.fillStyle = 'rgb(' + Math.round(140 + rand() * 43) + ',0,0)'
      g.fillRect(x, y, 344, 48)
      g.fillStyle = '#540000'
      g.fillRect(x, y, 344, 1.5)
      g.fillRect(x, y, 1.2, 48)
      g.fillStyle = '#d40000'
      g.fillRect(x, y + 1.5, 344, 1)
    }
  }
  // Draft scales and the load line on each side, above the antifouling paint.
  g.fillStyle = '#aa00fa'
  for (const x of [276, 2048, 3820]) {
    for (let i = 0; i < 14; i++) g.fillRect(x, 378 - i * 7, i % 2 === 0 ? 8 : 4, 2.8)
  }
  g.strokeStyle = '#aa00fa'
  g.lineWidth = 2.7
  g.beginPath()
  g.arc(2012, 319, 11, 0, 2 * Math.PI)
  g.stroke()
  g.fillRect(1992, 318, 40, 2.7)
  // Small, fictional vessel lettering. No original ship names or identifiers.
  g.font = '600 32px Arial'
  g.textAlign = 'center'
  for (const x of [432, 3664]) g.fillText('T E R N', x, 272)
  for (let i = 0; i < 1700; i++) {
    const x = rand() * 4096,
      start = rand() < 0.48 ? 219 + rand() * 6 : 356 * rand(),
      length = 8 + rand() ** 2 * 128
    const stain = g.createLinearGradient(x, start, x, start + length)
    stain.addColorStop(0, '#703600')
    stain.addColorStop(1, '#70230000')
    g.globalAlpha = 0.12 + rand() * 0.55
    g.fillStyle = stain
    g.fillRect(x, start, 0.5 + rand() ** 3 * 10, length)
  }
  const map = new T.CanvasTexture(canvas)
  map.anisotropy = 4
  return map
}

const varyings = `
varying vec3 shipPosition, shipNormal;
varying vec2 surface;
`
const finish = `
  vec3 pos=shipPosition;
  vec3 facing=abs(shipNormal);
  vec2 steelUV=vec2(.5-sign(shipNormal.x)*pos.z*.01,pos.y/9.6);
  vec3 plates=texture2D(paint,steelUV).rgb;
  vec2 coord=vec2(pos.z+pos.x*.65,pos.y+pos.x*.32);
  float mottling=texture2D(grain,coord/11.).b-.5;
  float runoff=texture2D(grain,coord/vec2(3.,44.)).b-.5;
  float ox=texture2D(grain,coord/vec2(.96,9.)).b;
  if(surface.x>.9){
    float side=smoothstep(.12,.7,facing.x);
    float wet=1.-smoothstep(.06,1.6,pos.y+runoff*.19);
    float boot=1.-smoothstep(.69,.735,pos.y+.035*mottling);
    vec3 base=mix(diffuseColor.rgb,vec3(.205,.051,.023),boot);
    base*=.59+plates.r*.7+.19*mottling+.19*runoff;
    float markings=abs(pos.z)>35.&&pos.y>2. ? surface.y : 1.;
    base=mix(base,vec3(.59,.61,.57),plates.b*side*.91*markings);
    float salt=clamp(plates.g*(1.6+.9*runoff)+.1*ox*wet,0.,.38);
    base=mix(base,vec3(.19,.079,.037),salt);
    diffuseColor.rgb=base*(1.-.43*wet);
    roughnessFactor=mix(.64,.31,wet);
    metalnessFactor=.09;
  } else if(surface.x>.2){
    // The pitch of a corrugation is filtered by its projected width.
    vec2 st=vec2((surface.x-.25)*2.,surface.y);
    vec2 edges=min(st,1.-st);
    float door=step(.7,facing.z);
    float ribs=mix(st.x*38.,st.y*38.,facing.y);
    float weight=1.-smoothstep(.2,.55,fwidth(ribs));
    float rib=cos(6.283185*ribs)*weight;
    float lip=min(edges.x*mix(4.,1.,door),edges.y);
    float frame=1.-smoothstep(.01,.037,lip);
    float corner=1.-smoothstep(.026,.075,max(edges.x,edges.y));
    float ao=smoothstep(.0,.22,lip);
    float bar=min(abs(st.x-.5),abs(fract(st.x*4.)-.5)*.25);
    float latch=(1.-smoothstep(.009,.019,bar))*door;
    float decal=step(.046,st.x)*step(st.x,.18)*step(.78,st.y)*step(st.y,.86)*door;
    float seam=smoothstep(.0,.015,lip);
    vec3 paintColor=diffuseColor.rgb*(.70+.30*ao+.21*mottling+.16*runoff);
    paintColor*=1.+(.16*rib-.05*weight)*(1.-door);
    paintColor*=.56+.44*seam;
    // Metal corner posts and end plates at the short edges of each side.
    float endPost=(1.-smoothstep(.008,.021,edges.x))*facing.x;
    paintColor=mix(paintColor,vec3(.15,.142,.12),endPost*.64);
    paintColor=mix(paintColor,vec3(.14,.135,.11),.27*frame);
    paintColor=mix(paintColor,vec3(.36,.35,.30),.46*latch+.35*corner);
    diffuseColor.rgb=mix(paintColor,vec3(.64,.56,.38),.6*decal);
    roughnessFactor=.78;
    metalnessFactor=.04;
  } else if(surface.x>.08){
    roughnessFactor=.21;
    metalnessFactor=.36;
    diffuseColor.rgb=vec3(.025,.068,.082);
  } else {
    diffuseColor.rgb*=.92+.11*runoff+.07*mottling;
    roughnessFactor=.68;
  }
`

export function marinePaint() {
  const material = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.07 })
  const paint = plating()
  material.onBeforeCompile = (shader) => {
    shader.uniforms.paint = { value: paint }
    shader.uniforms.grain = { value: noise }
    shader.vertexShader =
      varyings +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      shipPosition=position;
      shipNormal=normal;
      surface=uv;
    `,
      )
    shader.fragmentShader =
      varyings +
      'uniform sampler2D grain,paint;\n' +
      shader.fragmentShader.replace(
        '#include <metalnessmap_fragment>',
        '#include <metalnessmap_fragment>\n' + finish,
      )
  }
  return material
}
