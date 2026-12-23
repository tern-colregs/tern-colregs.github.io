// Original glTF ships in a common 100 × 14 coordinate system. Bow points along -Z, the waterline is y = 0.
// Each type has its own hull lines (fullness, bow, stern, freeboard, sheer) and its own superstructure, in
// proportions of a real ship of that type; the viewer scales x to the beam and y, z to the length.
// The hull side colour is written as the marker HULL (pure blue) and replaced in the viewer: the own ship
// gets the accent navy and the other ships the colour of their type.
import { Document, NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { weld, meshopt } from '@gltf-transform/functions'
import { MeshoptEncoder } from 'meshoptimizer'
import { Vector3, BoxGeometry, CylinderGeometry, SphereGeometry, Color } from 'three'
import { mkdirSync } from 'node:fs'
mkdirSync('public/models', { recursive: true })
await MeshoptEncoder.ready
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder })

const HULL = 0x0000ff
const C = {
  white: 0xeeede6,
  cream: 0xe3dfd2,
  steel: 0x9aa3a6,
  grey: 0x7f898e,
  dark: 0x2c3338,
  glass: 0x1a2a33,
  black: 0x1d2124,
  anti: 0x7a3329,
  deckGreen: 0x5f6f66,
  deckRed: 0x7b4a3d,
  deckGrey: 0x6e7476,
  wood: 0x9c8a6c,
  yellow: 0xcfa53c,
  orange: 0xc8692e,
  sail: 0xf3f1ea,
}
// h: 0 at the keel, 1 at the deck. Every type: draft and freeboard in model units (length 100), stations
// where the bow and the stern begin, bow and stern shape, section shape, sheer.
const LINES = {
  container: {
    draft: 4.4,
    free: 4.0,
    bow: 0.3,
    stern: 0.24,
    bowExp: 1.6,
    flare: 0.3,
    transom: 0.62,
    bilge: 0.2,
    vee: 0,
    sheer: 1.6,
    bulb: 1,
    boot: 0.45,
  },
  bulk: {
    draft: 5.2,
    free: 3.6,
    bow: 0.16,
    stern: 0.17,
    bowExp: 2.3,
    flare: 0.12,
    transom: 0.7,
    bilge: 0.13,
    vee: 0,
    sheer: 1.3,
    bulb: 1,
    boot: 0.6,
  },
  tanker: {
    draft: 5.6,
    free: 3.4,
    bow: 0.15,
    stern: 0.16,
    bowExp: 2.4,
    flare: 0.1,
    transom: 0.72,
    bilge: 0.12,
    vee: 0,
    sheer: 1.2,
    bulb: 1,
    boot: 0.6,
  },
  fishing: {
    draft: 11,
    free: 9.5,
    bow: 0.42,
    stern: 0.2,
    bowExp: 1.45,
    flare: 0.22,
    transom: 0.8,
    bilge: 0.5,
    vee: 0.55,
    sheer: 7,
    bulb: 0,
    boot: 2.4,
  },
  patrol: {
    draft: 7,
    free: 7.4,
    bow: 0.46,
    stern: 0.12,
    bowExp: 1.35,
    flare: 0.25,
    transom: 0.86,
    bilge: 0.45,
    vee: 0.6,
    sheer: 3,
    bulb: 0,
    boot: 1.4,
  },
  passenger: {
    draft: 4,
    free: 5.2,
    bow: 0.3,
    stern: 0.2,
    bowExp: 1.6,
    flare: 0.28,
    transom: 0.78,
    bilge: 0.22,
    vee: 0,
    sheer: 1.2,
    bulb: 1,
    boot: 0.5,
  },
  sailing: {
    draft: 7,
    free: 4.4,
    bow: 0.5,
    stern: 0.32,
    bowExp: 1.4,
    flare: 0.1,
    transom: 0.6,
    bilge: 0.6,
    vee: 0.75,
    sheer: 1.6,
    bulb: 0,
    boot: 1,
  },
  generic: {
    draft: 6,
    free: 5.6,
    bow: 0.3,
    stern: 0.14,
    bowExp: 1.5,
    flare: 0.25,
    transom: 0.85,
    bilge: 0.3,
    vee: 0.2,
    sheer: 3,
    bulb: 0,
    boot: 0.9,
  },
}

for (const variant of [...Object.keys(LINES), 'container-large']) {
  const large = variant === 'container-large'
  const type = large ? 'container' : variant
  const P = LINES[type]
  const pos = [],
    norm = [],
    col = [],
    uv = []
  const rgb = (c) => new Color(c).toArray()
  // Reserve separate ranges in the U coordinate for paint, glass and cargo.
  // The cargo faces keep their own full two-dimensional coordinates.
  function put(v, n, c, u = 0, t = 0) {
    uv.push(u, t)
    pos.push(v.x, v.y, v.z)
    norm.push(n.x, n.y, n.z)
    col.push(...c)
  }
  // A triangle with its face facing `out` (the face normal is flipped to agree with it when given).
  function tri(a, b, c, color, out) {
    let n = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a)).normalize()
    if (out && n.dot(out) < 0) {
      ;[b, c] = [c, b]
      n.negate()
    }
    const k = rgb(color)
    for (const v of [a, b, c]) put(v, n, k, color === C.glass ? 0.125 : color === HULL ? 1 : 0)
  }
  const quad = (a, b, c, d, color, out) => {
    tri(a, b, c, color, out)
    tri(c, d, a, color, out)
  }
  // Both faces, for thin sheets such as sails.
  const sheet = (a, b, c, color) => {
    const n = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a)).normalize()
    tri(a, b, c, color, n)
    tri(a, c, b, color, n.clone().negate())
  }
  function add(g, color) {
    const p = g.attributes.position
    const v = (i) => new Vector3().fromBufferAttribute(p, g.index.getX(i))
    for (let i = 0; i < g.index.count; i += 3) tri(v(i), v(i + 1), v(i + 2), color)
  }
  const box = (x, y, z, w, h, l, c) => add(new BoxGeometry(w, h, l).translate(x, y, z), c)
  function pipe(a, b, r, c = C.white, sides = 6) {
    const x = new Vector3(...a),
      y = new Vector3(...b),
      v = y.clone().sub(x)
    const g = new CylinderGeometry(r, r, v.length(), sides)
    g.rotateZ(-Math.acos(v.y / v.length()))
      .rotateY(-Math.atan2(v.z, v.x))
      .translate(...x.lerp(y, 0.5).toArray())
    add(g, c)
  }
  const cyl = (x, y, z, r, h, c, sides = 10) =>
    add(new CylinderGeometry(r, r, h, sides).translate(x, y, z), c)

  // ---- hull ------------------------------------------------------------------------------------------------
  const zb = -50 + 100 * P.bow,
    zs = 50 - 100 * P.stern
  const keelY = -P.draft
  const deckAt = (z) =>
    P.free +
    P.sheer * Math.max(0, (zb - z) / (zb + 50)) ** 2 +
    0.25 * P.sheer * Math.max(0, (z - zs) / (50 - zs)) ** 2
  const keelAt = (z) =>
    keelY +
    Math.max(0, (z - zs) / (50 - zs)) ** 1.5 * P.draft * 0.72 +
    Math.max(0, (-z - 46) / 4) ** 2 * P.draft * (P.bulb ? 0.35 : 0.9)
  function half(z, h) {
    const u = Math.max(0, (zb - z) / (zb + 50)),
      v = Math.max(0, (z - zs) / (50 - zs))
    // waterplane and deck taper toward the bow; a flared bow keeps more beam high up
    const lower = 1 - u ** P.bowExp,
      upper = 1 - u ** (P.bowExp * (1 + 2 * P.flare))
    let w = 7 * (lower + (upper - lower) * h ** 1.4)
    // the run: narrow low down, the transom high up
    w *= 1 - v ** 1.6 * ((1 - P.transom) * h + 0.92 * (1 - h))
    // section: flat bottom with a bilge radius, or a vee
    const bilge = Math.min(1, ((h + 0.015) / P.bilge) ** 0.45)
    const vee = 0.12 + 0.88 * h ** 0.55
    return Math.max(0.03, w * ((1 - P.vee) * bilge + P.vee * vee))
  }
  const NZ = 64,
    H = [0, 0.03, 0.08, 0.15, 0.24, 0.34, 0.45, 0.56, 0.67, 0.78, 0.88, 0.95, 1]
  const Z = []
  for (let i = 0; i <= NZ; i++) {
    const s = i / NZ
    // denser stations at both ends, where the hull curves
    Z.push(-50 + 100 * (s < 0.5 ? 0.5 * (2 * s) ** 1.35 : 1 - 0.5 * (2 - 2 * s) ** 1.35))
  }
  // Rows of every station: fixed fractions of the depth plus the two colour boundaries (top of the antifouling,
  // top of the boot-top), so that the colour bands follow grid lines instead of breaking across triangles.
  const grid = Z.map((z) => {
    const k = keelAt(z),
      d = deckAt(z)
    const bulb = P.bulb && z < -42 ? Math.max(0, 1 - ((z + 46) / 4.6) ** 2) : 0
    const cut = [-P.boot * 0.4, P.boot].map((y) => Math.min(0.985, Math.max(0.015, (y - k) / (d - k))))
    const rows = [...H, ...cut].sort((a, b) => a - b)
    for (let j = 1; j < rows.length; j++) rows[j] = Math.max(rows[j], rows[j - 1] + 0.004)
    return rows.map((h) => {
      const y = k + (d - k) * Math.min(1, h)
      let x = half(z, Math.min(1, h))
      if (bulb && y < -P.draft * 0.25)
        x = Math.max(
          x,
          1.5 * bulb * Math.sqrt(Math.max(0, 1 - ((y + P.draft * 0.6) / (P.draft * 0.38)) ** 2)),
        )
      // raked stem: the deck edge leads the forefoot
      const zz = z - (z < -44 ? h * (P.bulb ? 1.6 : 3) * ((-z - 44) / 6) : 0)
      return new Vector3(x, y, Math.max(-50, zz))
    })
  })
  const shade = (y) => (y < -P.boot * 0.4 - 1e-3 ? C.anti : y < P.boot - 1e-3 ? C.black : HULL)
  function surface(G, sign) {
    const S = G.map((row) => row.map((p) => new Vector3(sign * p.x, p.y, p.z)))
    const N = S.map((row, i) =>
      row.map((p, j) => {
        const a = S[Math.min(i + 1, S.length - 1)][j].clone().sub(S[Math.max(i - 1, 0)][j])
        const b = row[Math.min(j + 1, row.length - 1)].clone().sub(row[Math.max(j - 1, 0)])
        const n = b.cross(a).normalize()
        // outward: away from the centreline
        if (n.x * sign < 0) n.negate()
        return n
      }),
    )
    for (let i = 0; i < S.length - 1; i++)
      for (let j = 0; j < S[i].length - 1; j++) {
        const cells = [
          [i, j],
          [i + 1, j],
          [i + 1, j + 1],
          [i, j + 1],
        ]
        for (const [a, b, c] of [
          [0, 1, 2],
          [2, 3, 0],
        ]) {
          let idx = [cells[a], cells[b], cells[c]]
          const [p, q, r] = idx.map(([x, y]) => S[x][y])
          const face = new Vector3().subVectors(q, p).cross(new Vector3().subVectors(r, p))
          const avg = idx.reduce((s, [x, y]) => s.add(N[x][y]), new Vector3())
          if (face.dot(avg) < 0) idx = [idx[0], idx[2], idx[1]]
          const color = rgb(shade((p.y + q.y + r.y) / 3))
          for (const [x, y] of idx) put(S[x][y], N[x][y], color, 1)
        }
      }
  }
  surface(grid, 1)
  surface(grid, -1)
  const up = new Vector3(0, 1, 0),
    down = new Vector3(0, -1, 0)
  const mirror = (p) => new Vector3(-p.x, p.y, p.z)
  const deckColor =
    { tanker: C.deckRed, bulk: C.deckGrey, sailing: C.wood, patrol: C.grey, fishing: C.deckGrey }[type] ??
    C.deckGreen
  for (let i = 0; i < Z.length - 1; i++) {
    const a = grid[i].at(-1),
      b = grid[i + 1].at(-1)
    quad(mirror(a), a, b, mirror(b), deckColor, up)
    const c = grid[i][0],
      e = grid[i + 1][0]
    quad(c, mirror(c), mirror(e), e, C.anti, down)
  }
  const aft = grid.at(-1)
  for (let j = 0; j < aft.length - 1; j++) {
    const a = aft[j],
      b = aft[j + 1]
    quad(a, b, mirror(b), mirror(a), shade((a.y + b.y) / 2), new Vector3(0, 0, 1))
  }
  // bulwark at the bow and a thin rail along the sheer
  const edge = (z) => {
    let i = 0
    while (i < Z.length - 2 && Z[i + 1] < z) i++
    const t = (z - Z[i]) / (Z[i + 1] - Z[i])
    return grid[i]
      .at(-1)
      .clone()
      .lerp(grid[i + 1].at(-1), Math.min(1, Math.max(0, t)))
  }
  const rail = (z0, z1, hgt, color, r = 0.05) => {
    for (const sign of [-1, 1]) {
      let prev
      for (let z = z0; z <= z1 + 1e-6; z += (z1 - z0) / 10) {
        const p = edge(z)
        p.x = sign * (p.x - r - 0.06)
        const q = p.clone().setY(p.y + hgt)
        if (prev) pipe(prev.toArray(), q.toArray(), r, color, 4)
        pipe(p.toArray(), q.toArray(), r * 0.86, color, 4)
        prev = q
      }
    }
  }
  const top = (z) => deckAt(z)
  // ---- superstructure helpers --------------------------------------------------------------------------------
  function panel(a, b, c, d, col) {
    const A = new Vector3(...a),
      B = new Vector3(...b),
      C = new Vector3(...c),
      D = new Vector3(...d)
    sheet(A, B, C, col)
    sheet(A, C, D, col)
  }
  // A deckhouse with individual windows and a wider navigation deck.
  function house(z, len, width, y0, floors, fh, color = C.white, opts = {}) {
    for (let i = 0; i < floors; i++) {
      const last = i === floors - 1 && opts.bridge
      const w = last ? Math.max(width, opts.wing ?? width) : width - (opts.step ?? 0) * i
      const l = len - (opts.taper ?? 0) * i
      const y = y0 + i * fh
      box(0, y + fh / 2, z, w, fh, l, color)
      const sill = y + 0.39 * fh,
        lintel = y + (last ? 0.82 : 0.7) * fh
      const n = last ? 17 : 8
      for (const s of [-1, 1]) {
        for (let j = 0; j < n; j++) {
          if (!last && j === 3) continue
          const dx = (w / n) * (last ? 0.42 : 0.21),
            a = ((j - (n - 1) / 2) * w) / n,
            b = z + s * (l * 0.5 + 0.015)
          panel([a - dx, sill, b], [a + dx, sill, b], [a + dx, lintel, b], [a - dx, lintel, b], C.glass)
        }
        const m = last ? 9 : 6
        for (let j = 0; j < m; j++) {
          const a = s * (w / 2 + 0.015),
            b = z + ((j - (m - 1) / 2) * l) / m,
            d = (l / m) * (last ? 0.41 : 0.21)
          panel([a, sill, b - d], [a, sill, b + d], [a, lintel, b + d], [a, lintel, b - d], C.glass)
        }
        if (opts.bridge && !last) {
          const x = s * (w / 2 + 0.27)
          box(x, y + 0.07, z, 0.57, 0.14, l + 0.3, C.steel)
          box(x + s * 0.26, y + 0.48 * fh, z, 0.058, 0.058, l + 0.2, C.white)
          for (const d of [-0.48, 0, 0.48])
            box(x + s * 0.26, y + 0.24 * fh, z + d * l, 0.05, fh * 0.48, 0.05, C.steel)
        }
      }
      box(0, y + fh - 0.04, z, w + 0.12, 0.08, l + 0.12, C.steel)
    }
    const roof = y0 + floors * fh
    if (type === 'bulk' || type === 'tanker') {
      for (const s of [-1, 1]) {
        const x = 3.6 * s
        cyl(x, roof + 0.36, z, 0.17, 0.78, C.grey, 6)
        add(new SphereGeometry(0.46, 10, 6).translate(x, roof + 0.97, z), C.white)
        pipe([0.96 * s, roof, z], [0.1 * s, roof + 3, z], 0.08, C.steel, 5)
        for (const dx of [2, 5.5]) pipe([s * dx, roof, z + 1], [s * dx, roof + 2.18, z + 1], 0.035, C.dark, 4)
        const boat = y0 + 1.67 * fh
        for (const d of [-1.56, 1.56])
          pipe([s * 5.15, boat - 0.55, z + d], [s * 6.2, boat + 1.04, z + d], 0.1, C.white)
        add(new SphereGeometry(1, 10, 6).scale(0.66, 0.65, 2.15).translate(s * 6.22, boat, z), C.orange)
        box(s * 6.22, boat + 0.48, z, 0.83, 0.5, 1.35, 0xe17c37)
        box(s * 6.22, boat + 0.6, z, 0.87, 0.17, 0.86, C.glass)
      }
      box(0, roof + 1.45, z, 4.1, 0.12, 0.24, C.white)
    }
    return roof
  }
  function funnel(z, y0, h, r, band = C.black) {
    box(0, y0 + h / 2, z, r * 1.7, h, r * 2.2, C.cream)
    box(0, y0 + h * 0.86, z, r * 1.74, h * 0.18, r * 2.24, band)
    for (const dx of [-0.3, 0.3]) pipe([dx * r, y0 + h, z], [dx * r, y0 + h + 0.5, z], 0.14, C.black, 6)
  }
  function mast(x, z, y0, h, color = C.white) {
    pipe([x, y0, z], [x, y0 + h, z], 0.1, color)
    box(x, y0 + h * 0.8, z, 1.6, 0.08, 0.12, color)
    box(x, y0 + h + 0.12, z, 0.3, 0.24, 0.3, C.black)
  }
  // Marine hardware shared by the work ships. Dimensions here are relative
  // to a 100-unit hull. Thin rails use sheets so they remain inexpensive.
  function fittings() {
    const h = large ? 0.31 : type === 'bulk' ? 0.72 : 0.5
    for (const sign of [-1, 1]) {
      const pt = (z, dy) => new Vector3((edge(z).x - 0.1) * sign, top(z) + dy, z)
      let prev
      for (let i = 0; i <= 72; i++) {
        const z = -48 + (i * 97) / 72
        const at = pt(z, 0)
        if (prev) {
          const rise = (a, d) => a.clone().add(new Vector3(0, d, 0))
          for (const [lift, thickness, col] of [
            [-0.12, 0.14, C.steel],
            [h * 0.52, 0.028, C.steel],
            [h, 0.045, C.cream],
          ]) {
            sheet(rise(prev, lift), rise(at, lift), rise(at, lift + thickness), col)
            sheet(rise(prev, lift), rise(at, lift + thickness), rise(prev, lift + thickness), col)
          }
        }
        box(at.x, at.y + h * 0.5, at.z, 0.034, h, 0.034, C.white)
        prev = at
      }
      // Fairleads, deck winches, mooring bitts and a short forward bulwark.
      for (const z of [-43, -40, 41, 45, 47]) {
        const x = sign * (edge(z).x - 0.52)
        box(x, top(z) + 0.09, z, 0.62, 0.18, 0.95, C.dark)
        for (const d of [-0.23, 0.23]) cyl(x, top(z) + 0.25, z + d, 0.13, 0.36, C.black, 6)
      }
      for (const z of [-43.2, 45.8]) {
        const y = top(z) + 0.36
        box(sign * 1.45, y - 0.16, z, 1.48, 0.4, 1.32, C.steel)
        pipe([sign * 0.81, y + 0.16, z], [sign * 2.06, y + 0.16, z], 0.31, C.dark, 8)
        for (const dx of [1, 1.6, 2])
          pipe([sign * dx, y + 0.16, z], [sign * (dx + 0.065), y + 0.16, z], 0.42, C.grey, 8)
      }
      for (let i = 0; i < 7; i++) {
        const z = -49.8 + i * 1.4
        const a = pt(z, 0),
          b = pt(z + 1.4, 0),
          c = pt(z + 1.4, h * 1.5),
          d = pt(z, h * 1.5)
        sheet(a, b, c, HULL)
        sheet(a, c, d, HULL)
      }
    }
    const yf = top(-46)
    mast(0, -46, yf, h * 7)
    for (const s of [-1, 1]) pipe([0, yf + 4 * h, -46], [s * 1.2, yf, -44], 0.04, C.steel, 4)
    // Transom cap and aft mast.
    box(0, top(50) + 0.13, 49.85, edge(50).x * 2, 0.26, 0.17, C.steel)
    pipe([0, top(48), 48], [0, top(48) + h * 4.4, 49], 0.046, C.white, 5)
  }
  const T0 = top(0)
  let eye = [0, 0]
  // ---- per type ----------------------------------------------------------------------------------------------
  if (type === 'container') {
    const scale = large ? 0.64 : 1
    const zH = large ? -9 : 28.6,
      stack = large ? 33.1 : 34.1
    const floor = top(zH),
      fh = large ? 0.82 : 1.29,
      floors = large ? 10 : 8
    const roof = floor + floors * fh
    // Recessed accommodation block with separate bridge, service decks,
    // wing supports, exterior stairs and individual windows.
    for (let i = 0; i < floors; i++) {
      const y = floor + i * fh,
        bridge = i === floors - 1
      const w = bridge ? 13.68 : i < 2 ? 10.8 : i < floors - 3 ? 9.2 : 8.1
      const l = (bridge ? 3.5 : i < 2 ? 6.5 : 5.4) * scale
      const z = zH + (bridge ? -0.92 : 0) * scale
      box(0, y + fh * 0.48, z, w, 0.96 * fh, l, C.white)
      box(0, y + fh * 0.95, z, w + 0.28, 0.1 * fh, l + 0.42 * scale, bridge ? C.cream : C.steel)
      for (const s of [-1, 1]) {
        const wc = bridge ? 21 : 11
        for (let j = 0; j < wc; j++) {
          if (!bridge && j % 4 === 0) continue
          const x = ((j - (wc - 1) / 2) * w) / wc,
            dx = (w / wc) * (bridge ? 0.44 : 0.23)
          const y0 = y + fh * (bridge ? 0.26 : 0.42),
            y1 = y + fh * 0.78
          const a = z + s * (l * 0.5 + 0.014)
          panel([x - dx, y0, a], [x + dx, y0, a], [x + dx, y1, a], [x - dx, y1, a], C.glass)
        }
        for (let j = 0; j < 5; j++) {
          const x = s * (w / 2 + 0.014),
            b = z + (l * (j - 2)) / 5,
            d = l * (bridge ? 0.084 : 0.045)
          panel(
            [x, y + fh * 0.4, b - d],
            [x, y + fh * 0.4, b + d],
            [x, y + fh * 0.78, b + d],
            [x, y + fh * 0.78, b - d],
            C.glass,
          )
        }
        if (!bridge) {
          const x = s * (w / 2 + 0.24)
          box(x, y + 0.04, z, 0.58, 0.08, l + 0.2, C.steel)
          for (const a of [0.23, 0.44]) box(x + s * 0.26, y + fh * a, z, 0.038, 0.038, l + 0.16, C.white)
          for (const d of [-0.48, 0, 0.48])
            box(x + s * 0.26, y + fh * 0.23, z + d * l, 0.038, 0.46 * fh, 0.038, C.white)
        }
      }
    }
    for (const s of [-1, 1]) {
      pipe([4 * s, roof - 2.6 * fh, zH], [6.53 * s, roof - 1.03 * fh, zH], 0.11 * scale, C.cream, 5)
      box(4.8 * s, roof + 0.18 * scale, zH - 0.8 * scale, 1.35 * scale, 0.4 * scale, 1.6 * scale, C.steel)
      // Enclosed rescue boat and davit frame.
      const y = floor + 2.52 * fh
      for (const d of [-1, 1])
        pipe(
          [s * 4.55, y - 0.52 * fh, zH + 1.35 * d * scale],
          [s * 6.1, y + 0.74 * fh, zH + 1.35 * d * scale],
          0.084 * scale,
          C.cream,
        )
      add(
        new SphereGeometry(1, 10, 6)
          .scale(0.7 * scale, 0.53 * scale, 1.98 * scale)
          .translate(s * 6.04, y, zH),
        0xdb5816,
      )
      box(s * 6.04, y + 0.43 * scale, zH, 0.83 * scale, 0.4 * scale, 1.17 * scale, 0xe88029)
      box(s * 6.04, y + 0.51 * scale, zH, 0.86 * scale, 0.19 * scale, 0.75 * scale, C.glass)
      // Antenna whips, satellite domes and mast bracing.
      const x = s * 3.1
      cyl(x, roof + 0.44 * scale, zH, 0.17 * scale, 0.9 * scale, C.steel, 6)
      add(new SphereGeometry(0.46 * scale, 10, 6).translate(x, roof + 1.09 * scale, zH), C.white)
      for (const dx of [1.42, 5.6])
        pipe(
          [s * dx, roof, zH - scale],
          [s * dx, roof + scale * (dx > 2 ? 1.6 : 2.35), zH - scale],
          0.036 * scale,
          C.steel,
          4,
        )
      pipe([s * 0.84, roof, zH], [s * 0.16, roof + 2.88 * scale, zH], 0.069 * scale, C.steel, 5)
    }
    mast(0, zH, roof, 4.1 * scale)
    for (const h of [1.74, 2.72, 3.63])
      box(0, roof + h * scale, zH, scale * (5.4 - h), scale * 0.13, scale * 0.25, C.white)
    const stackH = large ? 7.5 : 8.3
    funnel(stack, top(stack), stackH, 1.42, 0x353d40)
    for (let i = 0; i < 7; i++)
      for (const s of [-1, 1])
        box(s * 1.214, top(stack) + stackH * 0.65 + i * 0.115, stack, 0.04, 0.064, 2.45, C.dark)
    for (const x of [-0.56, 0, 0.56])
      cyl(x, top(stack) + stackH + 0.18, stack + 0.36, 0.225, 0.74, C.black, 8)
    eye = [zH - 2.75 * scale, roof - fh * 0.46]
    // Separate stowage plans for the two length classes. Leave clearances for
    // bridge and funnel and keep box dimensions close to the same metric size.
    const pitch = large ? 0.692 : 1.28,
      tier = large ? 0.744 : 1.235
    const length = large ? 3.34 : 5.62
    const bays = large
      ? [
          -39, -35.4, -31.8, -28.2, -24.6, -21, -17.4, -13.8, -4.1, -0.5, 3.1, 6.7, 10.3, 13.9, 17.5, 21.1,
          24.7, 28.3, 37.3, 40.9,
        ]
      : [-36.8, -30.72, -24.64, -18.56, -12.48, -6.4, -0.32, 5.76, 11.84, 17.92, 24, 39.6]
    const palette = [
      0x7a4337, 0x995341, 0xac593e, 0x7b473b, 0x9b4935, 0x5f747d, 0x445967, 0x4c6578, 0x305369, 0x678079,
      0x365e59, 0xb9b8a9, 0xa3a69e, 0x8d908b, 0xaf824a,
    ]
    let seed = 157
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const pick = () => palette[Math.floor(random() * palette.length)]
    const container = new BoxGeometry(1, 1, 1)
    function cargo(x, y, z, w, h, l, c, exposed) {
      const { position, normal, uv: st } = container.attributes
      const tint = rgb(c).map((v) => v * (0.76 + random() * 0.16))
      for (let f = 0; f < 6; f++) {
        if (!exposed[f]) continue
        for (let j = 0; j < 6; j++) {
          const i = container.index.getX(f * 6 + j)
          const p = new Vector3(x + w * position.getX(i), y + h * position.getY(i), z + l * position.getZ(i))
          put(p, new Vector3().fromBufferAttribute(normal, i), tint, 0.25 + 0.5 * st.getX(i), st.getY(i))
        }
      }
    }
    for (const [j, z] of bays.entries()) {
      const deck = top(z)
      const bayLength = !large && z === 24 ? 2.8 : length
      const cz = bayLength === length ? z : z - 1.33
      const width = 2 * Math.min(edge(cz - bayLength * 0.5).x, edge(cz + bayLength * 0.5).x) - 0.85
      const rows = Math.floor(width / pitch)
      const max = (large ? 7 : 5) - (z < -32 || z > 35 ? 2 : z < -22 ? 1 : 0)
      const count = Array.from(
        { length: rows },
        (_, i) => max - (i === 0 || i === rows - 1 ? 1 : random() < 0.26 ? 1 : 0),
      )
      box(0, deck + 0.2, cz, rows * pitch + 0.19, 0.4, bayLength + 0.24, C.dark)
      let base = pick()
      for (let i = 0; i < rows; i++) {
        const x = (i - (rows - 1) / 2) * pitch
        if (random() < 0.4) base = pick()
        for (let k = 0; k < count[i]; k++) {
          const shade = random() < 0.57 ? base : pick()
          cargo(x, deck + 0.4 + (k + 0.5) * tier, cz, pitch * 0.972, tier * 0.982, bayLength, shade, [
            k >= (count[i + 1] ?? 0),
            k >= (count[i - 1] ?? 0),
            k === count[i] - 1,
            false,
            true,
            true,
          ])
        }
      }
      // Hatch ends and lashing platforms.
      const d = cz + bayLength * 0.5 + 0.1
      box(0, deck + 0.56, d, rows * pitch, 0.14, 0.18, C.grey)
      if (j % 2 === 0) {
        box(0, deck + 1.82, d, rows * pitch, 0.1, 0.22, C.steel)
        for (let i = 0; i <= rows; i += 2)
          box((i - rows / 2) * pitch, deck + 0.94, d, 0.075, 1.84, 0.12, C.grey)
      }
    }
  } else if (type === 'bulk') {
    const zH = 38
    const roof = house(zH, 7, 10.5, top(zH), 6, 1.45, C.white, { bridge: true, wing: 14, step: 0.41 })
    mast(0, zH, roof, 3.5)
    funnel(zH + 6, top(zH + 6), 6.5, 1.6, 0x8a2f2a)
    eye = [zH - 3.5, roof - 0.7]
    for (let j = 0; j < 7; j++) {
      const cz = -36 + 10.5 * j,
        d = top(cz)
      box(0, d + 0.55, cz, 9.6, 1.1, 8, 0x5d6d6a)
      box(0, d + 1.15, cz, 8.8, 0.2, 7.6, 0x667673)
      for (let k = -3; k <= 3; k++) box(0, d + 1.27, cz + k * 1.1, 8.9, 0.06, 0.12, C.steel)
      if (j > 0 && j < 6 && j % 1 === 0 && j !== 3) {
        // deck crane between hatches: pedestal, house, jib
        const kz = cz - 5.25,
          y = d
        cyl(0, y + 1.2, kz, 0.7, 2.4, C.yellow)
        box(0, y + 2.9, kz, 1.8, 1.2, 1.8, C.yellow)
        pipe([0, y + 3.1, kz], [0, y + 9, kz], 0.144, C.yellow)
        pipe([0, y + 9, kz], [2.6, y + 9.5, kz + (j % 2 ? 7 : -7)], 0.055, C.dark, 4)
        pipe([2.6, y + 9.5, kz + (j % 2 ? 7 : -7)], [2.6, y + 6.42, kz + (j % 2 ? 7 : -7)], 0.045, C.black, 4)
        box(2.6, y + 6.42, kz + (j % 2 ? 7 : -7), 0.36, 0.38, 0.39, C.dark)
        pipe([0.4, y + 3.2, kz], [2.6, y + 9.5, kz + (j % 2 ? 7 : -7)], 0.22, C.yellow)
        pipe([-0.4, y + 3.2, kz], [2.6, y + 9.5, kz + (j % 2 ? 7 : -7)], 0.22, C.yellow)
      }
    }
    rail(-50, -42, 0.8, C.white)
  } else if (type === 'tanker') {
    const zH = 37
    const roof = house(zH, 7.5, 11, top(zH), 6, 1.3, C.white, { bridge: true, wing: 14, step: 0.45 })
    mast(0, zH, roof, 3.5)
    funnel(zH + 6.4, top(zH + 6.4), 6, 1.6, 0x24466f)
    eye = [zH - 3.75, roof - 0.65]
    const y = T0
    for (const x of [-1.6, -0.9, -0.3, 0.3, 0.9, 1.6])
      pipe([x, y + 0.6, -42], [x, y + 0.6, 31], 0.16, x < 0 ? C.steel : 0x6e7b66)
    box(0, y + 1.6, -6, 1.2, 0.1, 74, C.steel)
    for (let z = -42; z <= 31; z += 4.5) {
      pipe([0, y, z], [0, y + 1.55, z], 0.08, C.steel, 4)
      box(0, y + 0.85, z, 4.6, 0.12, 0.25, C.steel)
    }
    for (let z = -35; z <= 24; z += 8) {
      for (const side of [-1, 1]) {
        cyl(side * 4.43, T0 + 0.36, z, 0.81, 0.72, C.steel)
        cyl(side * 4.43, T0 + 0.78, z, 0.64, 0.12, C.dark)
        pipe([side * 1.7, T0 + 0.69, z], [side * 4.4, T0 + 0.69, z], 0.115, C.steel)
        pipe([side * 0.66, T0 + 2.03, z], [side * 0.66, T0 + 2.03, z + 8], 0.046, C.cream, 4)
        pipe([side * 0.66, T0 + 1.57, z], [side * 0.66, T0 + 2.03, z], 0.046, C.cream, 4)
      }
    }
    // manifold and hose crane amidships
    for (const s of [-1, 1]) {
      box(s * 3.6, y + 0.8, -2, 2.4, 1.2, 5, C.steel)
      pipe([s * 5, y, -6], [s * 5, y + 5, -6], 0.3, C.white)
      pipe([s * 5, y + 5, -6], [s * 2, y + 6, 2], 0.14, C.white)
    }
    box(0, top(-43) + 0.9, -43, 6, 1.8, 3, C.white)
    rail(-50, 32, 0.8, C.white, 0.035)
  } else if (type === 'fishing') {
    // wheelhouse forward, open working deck aft under a gantry
    const zH = -14
    const roof = house(zH, 13, 8.4, top(zH), 2, 9.5, C.white, { taper: 3 })
    box(0, roof + 0.3, zH, 9, 0.6, 11, C.steel)
    mast(0, zH + 2, roof, 18, C.white)
    pipe([0, roof, zH - 2], [0, roof + 9, zH - 2], 0.3, C.white)
    eye = [zH - 4, top(zH) + 13]
    for (const s of [-1, 1]) {
      pipe([s * 5.6, top(42), 44], [s * 4.6, top(42) + 22, 42], 0.7, C.orange)
      box(s * 4, top(20) + 2.5, 20, 2.2, 5, 3, 0x5a6470)
    }
    box(0, top(42) + 22, 42, 10.4, 1.2, 1.6, C.orange)
    cyl(0, top(24) + 2.2, 24, 2.6, 4.4, C.orange, 12)
    rail(-30, 48, 4, C.white, 0.18)
  } else if (type === 'patrol') {
    const zH = -2
    const r1 = house(zH, 26, 9.6, top(zH), 1, 9, C.grey, { step: 0 })
    const roof = house(zH - 3, 12, 8.6, r1, 1, 8, C.grey)
    eye = [zH - 9, roof - 2]
    // lattice mast
    for (const s of [-1, 1]) pipe([s * 2.8, roof, zH + 1], [s * 0.6, roof + 22, zH + 2], 0.45, C.grey)
    box(0, roof + 18, zH + 2, 5, 1.2, 2.6, C.dark)
    box(0, roof + 22.5, zH + 2, 1.2, 1.2, 1.2, C.grey)
    // gun forward and a boat aft
    cyl(0, top(-28) + 1.6, -28, 2.8, 3.2, C.grey, 12)
    pipe([0, top(-28) + 2.4, -29], [0, top(-28) + 2.9, -40], 0.4, C.grey)
    box(0, top(30) + 2.6, 30, 3.2, 3, 12, 0xe8e6df)
    funnel(zH + 12, r1, 7, 2.6, C.dark)
  } else if (type === 'passenger') {
    // long stepped decks of cabins, a raked bridge front, a funnel aft
    const z0 = -2
    let y = top(z0)
    const decks = [
      [86, 13.6],
      [82, 13.4],
      [78, 13.2],
      [72, 12.8],
      [64, 12],
      [52, 11],
      [30, 9],
    ]
    for (const [len, w] of decks) {
      const z = z0 + (86 - len) * 0.2
      box(0, y + 0.55, z, w, 1.1, len, C.white)
      for (const s of [-1, 1]) box(s * (w / 2 + 0.01), y + 0.62, z, 0.04, 0.42, len * 0.94, C.glass)
      box(0, y + 0.62, z - len / 2 - 0.01, w * 0.9, 0.42, 0.04, C.glass)
      y += 1.1
    }
    eye = [z0 - 10, y - 1.6]
    funnel(26, y, 4.2, 2.4, 0x1f3a6e)
    mast(0, -10, y, 4)
    for (let k = -30; k <= 30; k += 8)
      for (const s of [-1, 1]) box(s * 6.35, top(k) + 1.6, k, 0.8, 0.9, 5, 0xd38b2e)
  } else if (type === 'sailing') {
    // a sloop: low deckhouse, tall mast, mainsail and jib
    box(0, top(4) + 0.9, 4, 5.5, 1.8, 18, C.white)
    box(0, top(4) + 1.3, 4 - 9.01, 4.6, 0.6, 0.04, C.glass)
    const foot = top(-6)
    const mastTop = foot + 92
    pipe([0, foot, -6], [0, mastTop, -6], 0.35, C.steel)
    pipe([0, foot + 6, -6], [0, foot + 6, 34], 0.3, C.steel)
    sheet(
      new Vector3(0.05, foot + 7, -5.5),
      new Vector3(0.05, mastTop - 3, -5.6),
      new Vector3(0.05, foot + 7, 33),
      C.sail,
    )
    sheet(
      new Vector3(-0.05, foot + 3, -46),
      new Vector3(-0.05, mastTop - 14, -7),
      new Vector3(-0.05, foot + 4, -9),
      C.sail,
    )
    pipe([0, top(-49), -49], [0, mastTop - 12, -6.5], 0.08, C.steel, 4)
    pipe([0, top(46), 46], [0, mastTop, -6.5], 0.08, C.steel, 4)
    eye = [20, top(20) + 6]
    rail(-46, 46, 2.2, C.steel, 0.1)
  } else {
    // generic coaster / supply ship: house forward, long open deck aft
    const zH = -22
    const roof = house(zH, 14, 12, top(zH), 3, 3.2, C.white, { bridge: true, wing: 13.6, step: 0.4 })
    mast(0, zH + 2, roof, 8)
    funnel(zH + 9, top(zH + 9), 7, 1.5, 0x3b5b7a)
    eye = [zH - 5, roof - 1.4]
    box(0, top(20) + 0.15, 20, 12.6, 0.3, 50, C.deckGrey)
    for (const s of [-1, 1]) box(s * 6.6, top(20) + 1.3, 20, 0.4, 2.6, 50, HULL)
    for (let k = 0; k < 4; k++)
      box(
        -2 + k * 1.6,
        top(12 + k * 8) + 1.2,
        12 + k * 8,
        2.6,
        2,
        5,
        [0x5a6470, 0x8a3b2e, 0x2f5d8a, C.steel][k],
      )
    box(0, top(47) + 0.8, 47, 12, 1.6, 0.6, C.white)
  }
  if (!['sailing', 'passenger'].includes(type)) {
    // anchor pockets and a bow mast
    for (const s of [-1, 1]) box(s * (edge(-44).x - 0.1), top(-44) - 1, -44, 0.3, 0.8, 1.3, C.black)
  }

  if (['container', 'bulk', 'tanker'].includes(type)) fittings()
  const doc = new Document(),
    buffer = doc.createBuffer(),
    prim = doc.createPrimitive()
  for (const [key, values] of [
    ['POSITION', pos],
    ['NORMAL', norm],
    ['COLOR_0', col],
    ['TEXCOORD_0', uv],
  ]) {
    prim.setAttribute(
      key,
      doc
        .createAccessor()
        .setBuffer(buffer)
        .setType(key === 'TEXCOORD_0' ? 'VEC2' : 'VEC3')
        .setArray(new Float32Array(values)),
    )
  }
  prim.setMaterial(doc.createMaterial().setMetallicFactor(0.08).setRoughnessFactor(0.58))
  doc.createScene().addChild(doc.createNode(variant).setMesh(doc.createMesh().addPrimitive(prim)))
  await doc.transform(weld(), meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizePosition: 16 }))
  let xs = [Infinity, -Infinity],
    zs2 = [Infinity, -Infinity],
    ys = [Infinity, -Infinity]
  for (let i = 0; i < pos.length; i += 3) {
    xs = [Math.min(xs[0], pos[i]), Math.max(xs[1], pos[i])]
    ys = [Math.min(ys[0], pos[i + 1]), Math.max(ys[1], pos[i + 1])]
    zs2 = [Math.min(zs2[0], pos[i + 2]), Math.max(zs2[1], pos[i + 2])]
  }
  console.log(
    variant,
    pos.length / 9,
    'triangles',
    'x',
    xs.map((v) => v.toFixed(2)).join('..'),
    'z',
    zs2.map((v) => v.toFixed(2)).join('..'),
    'y',
    ys.map((v) => v.toFixed(1)).join('..'),
    'eye (aft of midship, height) / L',
    (eye[0] / 100).toFixed(3),
    (eye[1] / 100).toFixed(3),
  )
  await io.write('public/models/' + variant + '.glb', doc)
}
