import { build } from 'vite'
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs'
import assert from 'node:assert/strict'

const result = await build({
  build: {
    write: false,
    lib: { entry: 'src/main.ts', name: 'TernPreview', formats: ['iife'] },
    rolldownOptions: { output: { codeSplitting: false } },
    minify: true,
    cssCodeSplit: false,
  },
})
const out = (Array.isArray(result) ? result : [result]).flatMap((x) => x.output)
const js = out.filter((x) => x.type === 'chunk')
assert.equal(js.length, 1)
const css = out.find((x) => x.fileName.endsWith('.css')).source
const files = {}
for (const dir of ['scene', 'models', 'media']) {
  for (const name of readdirSync('public/' + dir)) {
    const mime = { glb: 'model/gltf-binary', json: 'application/json', mp4: 'video/mp4', webp: 'image/webp' }[
      name.split('.').at(-1)
    ]
    if (mime) files[dir + '/' + name] = [mime, readFileSync('public/' + dir + '/' + name).toString('base64')]
  }
}
const preload = `
window.ternAssets={}
for(const [key,[type,data]] of Object.entries(${JSON.stringify(files)})){
  const buffer=Uint8Array.from(atob(data),c=>c.charCodeAt(0))
  window.ternAssets[key]=URL.createObjectURL(new Blob([buffer],{type}))
}
`
const style = css.replace(
  /url\([^)]*media\/poster.webp[^)]*\)/g,
  'url(data:image/webp;base64,' + files['media/poster.webp'][1] + ')',
)
const html = readFileSync('index.html', 'utf8')
  .replace('</head>', () => '<style>' + style + '</style></head>')
  .replace(
    /<script type="module" src="\/src\/main.ts"><\/script>/,
    () => '<script>' + preload + '\n' + js[0].code.replace(/<\/script/gi, '<\\/script') + '</script>',
  )
assert(!html.includes('src="/src/main.ts"'))
writeFileSync('TERN.html', html)
console.log('TERN.html', statSync('TERN.html').size, 'bytes')
