import type * as T from 'three'

// The renderer uses a logarithmic depth buffer: ships kilometres away keep centimetre depth resolution, so
// close-lying faces of a distant hull (deck fittings, paint bands, stacked containers) no longer fight for the
// same pixel and flicker. Built-in materials do this by themselves; this adds the same lines to our own shaders.
// Every camera here is perspective.
export function logDepth<M extends T.ShaderMaterial>(m: M) {
  const v = m.vertexShader.replace(
    /(gl_Position\s*=[^;]*;)(?![\s\S]*gl_Position\s*=)/,
    '$1\n#ifdef USE_LOGARITHMIC_DEPTH_BUFFER\nvFragDepth=1.+gl_Position.w;vIsPerspective=1.;\n#endif\n',
  )
  const f = m.fragmentShader.replace(/void\s+main\s*\(\s*\)\s*\{/, '$&\n#include <logdepthbuf_fragment>\n')
  if (v === m.vertexShader || f === m.fragmentShader) throw new Error('logDepth: shader not patched')
  m.vertexShader = '#include <logdepthbuf_pars_vertex>\n' + v
  m.fragmentShader = '#include <logdepthbuf_pars_fragment>\n' + f
  return m
}
