import { readFileSync, readdirSync, statSync } from 'node:fs'
import assert from 'node:assert/strict'
import { NodeIO, getBounds } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder } from 'meshoptimizer'
import { sample, events, modelOf, motion, trace } from '../src/data.ts'
const read = (path) => readFileSync(path, 'utf8').replaceAll('\r', '')
const metrics = JSON.parse(read('data/replay.json'))
const reference = read('data/tableS1.tex').split('Closed loop')[0]
assert(reference.includes(metrics.encounters.toLocaleString('en-US').replaceAll(',', '{,}')))
for (const [key, name] of Object.entries({ agent: 'TERN', net: 'Neural network', crew: 'Crews (record)' })) {
  const fields = reference
    .split('\n')
    .find((line) => line.includes('quad ' + name + ' &'))
    .split('&')
  for (const [i, k] of [
    [2, 'below_0.3'],
    [3, 'system_min_median'],
    [5, 'observed_signature_agreement'],
    [6, 'completed_same_side_rate'],
  ]) {
    const m = metrics.methods[key][k].v
    assert.equal(i === 3 ? m.toFixed(3) : (100 * m).toFixed(1), fields[i].trim(), key + ' ' + k)
  }
}
console.log('Table S1: all 12 values agree')
await MeshoptDecoder.ready
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
const models = {}
for (const file of readdirSync('public/models')) {
  const model = await io.read('public/models/' + file)
  const bounds = getBounds(model.getRoot().listScenes()[0])
  const tris = model
    .getRoot()
    .listMeshes()
    .flatMap((m) => m.listPrimitives())
    .reduce((n, p) => n + p.getIndices().getCount() / 3, 0)
  assert(tris <= 30000)
  const primitive = model.getRoot().listMeshes()[0].listPrimitives()[0]
  assert.equal(primitive.getAttribute('TEXCOORD_0').getCount(), primitive.getAttribute('POSITION').getCount())
  const size = bounds.max.map((v, i) => v - bounds.min[i])
  assert(Math.abs(size[0] - 14) < 0.14 && Math.abs(size[2] - 100) < 1)
  models[file.split('.')[0]] = { tris, size }
}
assert.equal(Object.keys(models).length, 9)
assert('container-large' in models)
assert.deepEqual(readdirSync('public/scene').sort(), ['M12.js', 'M12.json', 'O09.js', 'O09.json'])
for (const [key, seed, identity, act, back] of [
  ['M12', 'agent2', '2026-08-25#354', 5, 54],
  ['O09', 'agent1', '2026-09-01#406', 64, 141],
]) {
  const raw = read('public/scene/' + key + '.json')
  assert.equal(read('public/scene/' + key + '.js').trim(), 'window.SCENE = ' + raw + ';')
  assert(!/mmsi|callsign|ship_name|vessel_name|[A-Z]:[\\/]/i.test(raw))
  const s = JSON.parse(raw)
  const e = events(s)
  assert.equal(s.featured, seed)
  assert.equal(s.id, identity)
  assert.equal(e.order.step, act)
  assert.equal(e.back, back * s.step_s)
  assert.equal(s.tables.H.dcpa_edges.length, 13)
  assert.equal(s.tables.B.rate.length, 8)
  assert.equal(Object.keys(s.runs).length, 7)
  let error = 0,
    count = 0
  const labels = new Set(s.ships.map((s) => s.label))
  const { H, B, band_nm } = s.tables
  const bin = (value, edges, index, epsilon) => {
    assert(index >= 0 && index < edges.length)
    assert(value >= edges[index] - epsilon && value <= (edges[index + 1] ?? Infinity) + epsilon)
  }
  for (const ship of s.ships) {
    assert(/^[SR]\d+$/.test(ship.label))
    assert(modelOf(ship) in models && ship.L > 0 && ship.B > 0)
    if (!ship.steered) assert.equal(s.record[ship.label].length, s.heading_ais[ship.label].length)
  }
  for (const [run, ships] of Object.entries(s.decision_steps)) {
    for (const [label, rows] of Object.entries(ships)) {
      assert(labels.has(label))
      assert.equal(rows.length, s.steps)
      rows.forEach((row, i) => {
        assert.equal(row[0], i)
        assert.equal(row.length, s.step_fields.length)
        const [hd, ht, bd] = row.slice(20)
        if (row[1]) {
          bin(row[3], H.dcpa_edges, hd, 0.00005)
          bin(row[4], H.tcpa_edges, ht, 0.005)
          const rate = H.rate[row[2]][hd][ht]
          assert(
            Math.abs(Math.max(0, rate - H.background) - row[8]) < 0.000011,
            'H cell must reproduce the logged probability',
          )
        } else assert.deepEqual([hd, ht], [-1, -1])
        if (row[14] !== null) {
          bin(row[11], B.mp_edges, bd, 0.00005)
          assert.equal(B.rate[bd][row[12]], row[13])
        } else assert.equal(bd, -1)
        const branch =
          row[6] && row[9] !== null && row[9] < row[8]
            ? 1
            : row[7]
              ? 2
              : row[14] !== null && row[14] < row[13]
                ? 3
                : 4
        assert.equal(branch, row[10])
        if (branch === 3) assert.equal(row[15], row[11] < band_nm && row[11] < row[5] ? 'refused' : 'return')
      })
    }
    for (const c of s.decisions[run]) {
      assert(labels.has(c.limiting))
      assert.equal(ships[c.ship][c.step][15], 'command')
      assert.equal(ships[c.ship][c.step][18], c.offset_after)
      assert.equal(c.candidates.length, 37)
      c.candidates.forEach((v, i) => {
        assert.equal(v.offset_deg, i * 5 - 90)
        assert.equal(typeof v.compliant, 'boolean')
        assert(Number.isFinite(v.clearance_nm) && v.path.length > 0)
      })
      for (const mode of ['before', 'after']) {
        const p = c['cpa_' + mode]
        assert.deepEqual(c['own_path_' + mode].at(-1), p.own)
        assert.deepEqual(c['tgt_path_' + mode].at(-1), p.tgt)
        assert(Math.abs(Math.hypot(p.own[0] - p.tgt[0], p.own[1] - p.tgt[1]) - p.d_m) < 0.2)
      }
      for (const metric of ['dcpa_active_nm', 'clearance_after_nm']) {
        assert(Math.abs(c.check['logged_' + metric] - c.check['recomputed_' + metric]) <= 0.05)
      }
    }
  }
  // Check the endpoint of the travelled line at fractional playback times.
  // The dashed initial plan is a fixed reference, independent of this path.
  let maxTrackError = 0
  for (const [run, info] of Object.entries(s.runs)) {
    for (const [label, track] of Object.entries(info.tracks)) {
      const { points, interval } = trace(s, run, label)
      const start = track[0][0] * s.step_s
      assert.equal((points.length - 1) * interval, track.at(-1)[0] * s.step_s - start)
      for (let i = 0; i < points.length - 1; i++) {
        const [ax, ay] = points[i],
          [bx, by] = points[i + 1]
        for (const u of [0.25, 0.5, 0.75]) {
          const p = motion(s, run, label, start + (i + u) * interval)
          const d = Math.hypot(ax + u * (bx - ax) - p.x, ay + u * (by - ay) - p.y)
          assert(
            d < (run === 'crew0' ? 0.04 : 1e-6),
            'drawn track must reach the ship at the current playback time',
          )
          maxTrackError = Math.max(maxTrackError, d)
        }
      }
    }
  }
  console.log(key, 'max sampled track endpoint error in metres', maxTrackError)
  // Independent cubic Bezier evaluation at intermediate instants.
  for (const track of [
    ...Object.values(s.record),
    ...Object.values(s.runs).flatMap((r) => Object.values(r.tracks)),
  ]) {
    for (let i = 0; i < track.length - 1; i++) {
      const a = track[i],
        b = track[i + 1],
        t = (((i * 37) % 89) + 5) / 100,
        u = 1 - t
      if (b[0] !== a[0] + 1) continue
      const v = sample(track, (a[0] + t) * s.step_s, s.step_s)
      for (const [j, k, fn] of [
        [1, 'x', Math.sin],
        [2, 'y', Math.cos],
      ]) {
        const tangent = (r) => ((s.step_s * r[4] * 1852) / 10800) * fn((r[3] * Math.PI) / 180)
        const p =
          u ** 3 * a[j] +
          3 * u * u * t * (a[j] + tangent(a)) +
          3 * u * t * t * (b[j] - tangent(b)) +
          t ** 3 * b[j]
        error = Math.max(error, Math.abs(p - v[k]))
      }
      count++
    }
  }
  assert(error < 1e-6)
  console.log(
    key,
    count,
    'interpolation samples, max component error',
    error,
    'm, max prediction discrepancy',
    s.prediction_check_max_abs_nm,
    'nmi',
  )
}
const total = readdirSync('public', { recursive: true })
  .map((n) => statSync('public/' + n))
  .reduce((n, s) => n + (s.isFile() ? s.size : 0), 0)
assert(total < 23e6)
console.log('Static assets:', total, 'bytes')
