import { clamp, type SceneData, type Row } from './data'
const role: Record<string, string> = {
  OVERTAKING: 'Overtaking',
  OVERTAKEN: 'Overtaken',
  HEADON: 'Head-on',
  CROSS_GIVEWAY: 'Give way',
  CROSS_STANDON: 'Stand on',
}
export const turnName = (delta: number) => `${Math.abs(delta)}° ${delta < 0 ? 'left' : 'right'}`
const C = {
  ink: '#0d2333',
  mute: '#6b8394',
  risk: '#d9573a',
  clear: '#0b8a86',
}
// Table H ramp: from the panel's dark ground through deep teal to bright mint, so that the cells where the
// crew turns most stand out at a glance.
const RAMP = [
  [238, 244, 247],
  [178, 222, 226],
  [56, 160, 168],
  [12, 82, 108],
]
const ramp = (t: number) => {
  const x = clamp(t, 0, 1) * (RAMP.length - 1),
    k = Math.min(RAMP.length - 2, Math.floor(x)),
    u = x - k
  return `rgb(${RAMP[k].map((a, i) => Math.round(a + (RAMP[k + 1][i] - a) * u)).join(',')})`
}
const f = (v: number, n = 2) => v.toFixed(n)
const svg = (w: number, h: number, body: string, label = 'Decision chart') =>
  `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${label}">${body}</svg>`
const text = (x: number, y: number, s: string | number, attr = '') =>
  `<text x="${x}" y="${y}" ${attr}>${s}</text>`
const ln = (x1: number, y1: number, x2: number, y2: number, c: string, attr = '') =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${c}" ${attr}/>`

const percent = (p: number) => f(100 * p) + '%'
// The recorded indices use the unrounded simulation inputs. The axes and
// the outline share the same bin boundaries, including the open last row.
function heatmap(s: SceneData, r: Row, w: number, h: number) {
  const { H, band_nm } = s.tables
  const cells = H.rate[r[2]],
    rows = H.dcpa_edges
  if (!cells) return '<p>No encounter in range</p>'
  const i = r[20],
    j = r[21]
  const L = w < 220 ? 45 : w > 320 ? 60 : 50,
    R = 10,
    T = 8,
    bottom = 36
  const cw = (w - L - R) / cells[0].length,
    ch = (h - T - bottom) / rows.length
  const x = (k: number) => L + k * cw,
    y = (k: number) => T + k * ch
  const peak = Math.max(...cells.flat()),
    active = i >= 0 && j >= 0
  let body = ''
  cells.forEach((row, m) =>
    row.forEach((rate, n) => {
      const range = m + 1 === rows.length ? rows[m] + '+' : rows[m] + '–' + rows[m + 1]
      const context = H.tcpa_edges[n] + '–' + Math.round(H.tcpa_edges[n + 1]) + ' min'
      const tone = Math.pow(rate / peak, 0.7)
      body += `<rect data-bin="${m},${n}" x="${x(n) + 0.6}" y="${y(m) + 0.6}" width="${cw - 1.2}" height="${ch - 1.2}" rx="1.5" fill="${ramp(tone)}"><title>${range} nmi · ${context} · ${percent(rate)} per step</title></rect>`
    }),
  )
  // All ticks and the band use the exact same boundary functions as the cells.
  const mid = (T + y(rows.length)) / 2
  body += text(11, mid, 'Gap (nmi)', `text-anchor="middle" transform="rotate(-90 11 ${mid})"`)
  rows.forEach((edge, k) => {
    const last = k === rows.length - 1
    if (![0, 0.1, 0.2, 0.3, 0.5, 0.75, 1, 1.5].includes(edge)) return
    if (edge === 1 && ch < 17) return
    if (ch < 6.5 && (edge === 0.2 || edge === 0.5)) return
    const py = y(k)
    body += ln(L - 4, py, L, py, C.mute)
    body += text(
      L - 6,
      py,
      last ? edge + '+' : edge,
      `data-edge-y="${k}" text-anchor="end" dominant-baseline="central" ${edge === band_nm ? 'class="band"' : ''}`,
    )
  })
  H.tcpa_edges.forEach((e, k) => {
    body += ln(x(k), y(rows.length), x(k), y(rows.length) + 4, C.mute)
    body += text(x(k), h - 20, Math.round(e), `data-edge-x="${k}" text-anchor="middle"`)
  })
  body += text(x(cells[0].length / 2), h - 4, 'Time to closest gap (min)', 'text-anchor="middle"')

  const band = y(rows.indexOf(band_nm))
  body += ln(L, band, w - R, band, C.risk, 'stroke-dasharray="3 3" stroke-width="1.2"')
  if (active) {
    const accent = r[6] ? C.risk : C.clear
    const box = `x="${x(j) + 0.7}" y="${y(i) + 0.7}" width="${cw - 1.4}" height="${ch - 1.4}" rx="2" fill="none"`
    body += `<rect ${box} stroke="#ffffff" stroke-width="4"/><rect ${box} class="selected-cell" data-table="H" data-row="${i}" data-col="${j}" stroke="${accent}" stroke-width="2.2"/>`
    body += `<circle cx="${x(j + 0.5)}" cy="${y(i + 0.5)}" r="${Math.min(2.5, ch * 0.17)}" fill="${C.ink}"/>`
  }

  return svg(
    w,
    h,
    body,
    active ? `Table H, row ${i + 1}, column ${j + 1}, crew rate ${percent(cells[i][j])}` : 'Table H inactive',
  )
}

function targets(s: SceneData, r: Row) {
  const rows = Object.entries(s.tables.D.by_role)
    .map(
      ([type, distance]) =>
        `<tr data-role="${type}" ${r[1] && r[2] === type ? 'aria-current="true"' : ''}><th scope="row">${role[type]}</th><td title="${f(distance, 4)} nmi">${r[1] && r[2] === type ? f(distance, 2) : ''}</td></tr>`,
    )
    .join('')
  return `<table aria-label="Table D, target gap by encounter"><thead><tr><th>Encounter</th><th>nmi</th></tr></thead><tbody>${rows}</tbody></table>`
}

function returns(s: SceneData, r: Row) {
  const { B } = s.tables
  const rows = B.rate
    .map((row, i) => {
      const cells = row
        .map((p, j) => {
          const current = i === r[22] && j === r[12]
          const attrs = current
            ? `aria-current="true" class="selected-cell" data-table="B" data-row="${i}" data-col="${j}"`
            : ''
          return `<td ${attrs} style="background:${ramp(Math.pow(p / 0.1, 0.7))}" data-bin="${i},${j}" title="${percent(p)} chance of requesting a return">${current ? percent(p) : ''}</td>`
        })
        .join('')
      return `<tr><th scope="row">${B.mp_edges[i]}${B.mp_edges[i + 1] ? '–' + B.mp_edges[i + 1] : '+'}</th>${cells}</tr>`
    })
    .join('')
  return `<table aria-label="Table B, chance of requesting a return by predicted gap on plan and passing status"><thead><tr><th>nmi</th><th>Closing</th><th>Passed</th></tr></thead><tbody>${rows}</tbody></table>`
}

function result(s: SceneData, r: Row) {
  const band = f(s.tables.band_nm) + ' nmi'
  if (r[15] === 'command')
    return [
      'Turn ' + turnName(r[18] - r[16]),
      r[10] === 2 ? 'Urgent approach' : 'Gap below ' + band + ' · draw below threshold',
    ]
  if (r[15] === 'refused') return ['Return blocked', 'A return would cut the gap to ' + f(r[11], 3) + ' nmi']
  if (r[15] === 'return') return ['Resume plan', 'Return check passed · ' + f(r[11], 3) + ' nmi on plan']
  if (r[22] >= 0) return ['Hold new course', 'Return draw ' + percent(r[14]!) + ' exceeds ' + percent(r[13])]
  if (!r[1]) return ['Hold course', 'No approaching ship identified']
  return ['Hold course', r[6] ? 'Turn draw exceeds the threshold' : 'Gap stays above ' + band]
}

function fork() {
  // Hold goes straight through. D and B are alternative branches.
  return `<div class="fork" aria-hidden="true">
    <svg viewBox="0 0 400 24" preserveAspectRatio="none">
      <path class="d" d="M200 0V8H96V22m-5-5 5 5 5-5"/>
      <path class="b" d="M200 0V8H304V22m-5-5 5 5 5-5"/>
    </svg>
    <span class="d">Turn needed</span><span class="b">No turn · off plan</span>
  </div>`
}

export function panel(s: SceneData, run: string, ship: string, step: number, width: number, height: number) {
  const r = s.decision_steps[run]?.[ship]?.[step]
  if (!r) return '<p>Select a TERN run to inspect decisions.</p>'
  const w = Math.max(248, width),
    h = clamp(height, 397, 880)
  const path = r[10] <= 2 ? 'd' : r[22] >= 0 ? 'b' : 'hold'
  const [action, why] = result(s, r)
  const reading = (value: number, digits: number, upper: number) =>
    Number(f(value, digits)) >= upper ? '&lt;' + upper : f(value, digits)
  const H = s.tables.H
  const value = (label: string, v: string) => `<div><dt>${label}</dt><dd>${v}</dd></div>`
  const stats =
    r[20] >= 0
      ? value('Closest gap', reading(r[3], 3, H.dcpa_edges[r[20] + 1]) + ' nmi') +
        value('Time to gap', reading(r[4], 2, H.tcpa_edges[r[21] + 1]) + ' min') +
        value('Turn threshold', percent(r[8])) +
        value('Random draw', r[9] == null ? '—' : percent(r[9]))
      : ''
  const chartWidth = w - Math.round(clamp(w * 0.31, 100, 170))
  const chartHeight = Math.round(h * 0.321)
  return `<div class="flow" data-branch="${r[10]}" data-path="${path}" style="--height:${h}px;--plot:${chartWidth}px">
    <section id="table-h">
      <h3 title="Darker cells mean more crew turns. The turn threshold subtracts background turns."><b>H</b> When to turn <span>${r[1] ? role[r[2]] + ' · ' + r[1] : 'No contact'}</span></h3>
      <div class="reading">${heatmap(s, r, chartWidth, chartHeight)}<dl>${stats}</dl></div>
    </section>
    ${fork()}
    <div class="branches">
      <section id="table-d" class="d">
        <h3 title="Choose the smallest compliant turn that gives every ship the target gap."><b>D</b> Target gap</h3>
        ${targets(s, r)}
      </section>
      <div class="spine" aria-hidden="true"></div>
      <section id="table-b" class="b">
        <h3 title="Below the boxed rate, request a return and check the gap on the original plan."><b>B</b> Return chance</h3>
        ${returns(s, r)}
      </section>
    </div>
    <div class="merge" aria-hidden="true">
      <svg viewBox="0 0 400 24" preserveAspectRatio="none">
        <path class="d" d="M96 0V9H200V12"/><path class="b" d="M304 0V9H200V12"/>
        <path class="hold" d="M200 0V12"/><path class="end" d="M200 10V22m-5-5 5 5 5-5"/>
      </svg>
    </div>
    <div class="result" aria-current="step"><strong>${action}</strong><span>${why}</span></div>
  </div>`
}
