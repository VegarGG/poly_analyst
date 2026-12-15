import { affordable, charge, grossFor, move, normalize, quote } from './lmsr.ts'
import { requireValue } from './market.ts'
import type { Market, Trade } from './market.ts'

type Vector = number[]
export interface Estimate {
  p: Vector
  series: Vector[]
  kind: 'integer' | 'fitted' | 'rounded'
  candidates: number
  states: Vector[]
}
function rawBounds(t: Trade, fee: number) {
  if (t.size < 0) return [1 - grossFor(t.amount + 1, fee), -grossFor(t.amount, fee)]
  const raw = affordable(t.amount, fee)
  requireValue(raw + charge(raw, fee) === t.amount, '成交金额与手续费不符')
  return [raw, raw]
}
// Intersect the current probability polygon (or binary line segment) with score >= 0.
function clip(poly: Vector[], score: (v: Vector) => number) {
  const out: Vector[] = []
  for (let j = 0; j < poly.length; j++) {
    const v = poly[j], w = poly[(j + 1) % poly.length]
    const a = score(v), b = score(w)
    if (a >= 0) out.push(v)
    if ((a < 0) !== (b < 0)) out.push(v.map((x, i) => x + (w[i] - x) * (a / (a - b))))
  }
  requireValue(out.length, '近期成交与盘口不相容，可能有缺笔或费率变化')
  if (out[0].length === 2 && out.length > 2) {
    out.sort((v, w) => v[0] - w[0])
    return [out[0], out[out.length - 1]]
  }
  return out
}

export function displayBp(p: Vector) {
  const bp = p.map(v => Math.floor(v * 10000))
  const order = bp.map((n, i) => ({ i, rem: p[i] * 10000 - n })).sort((a, b) => b.rem - a.rem)
  for (const { i } of order.slice(0, 10000 - bp.reduce((a, b) => a + b, 0))) bp[i]++
  return bp
}
export const displayed = (bp: number) => Number((bp / 100).toFixed(1)) / 100

function compatible(p: Vector, m: Market) {
  const bp = displayBp(p)
  if (!m.options.every((o, i) => (o.bp === null || o.bp === bp[i]) && Math.abs(displayed(bp[i]) - o.shown) < 1e-8)) return false
  for (let j = m.trades.length - 1; j >= 0; j--) {
    const t = m.trades[j]
    if (Math.abs(displayed(displayBp(p)[t.leg]) - t.shown) > 1e-8) return false
    p = move(p, t.leg, -t.size, m.depth)
    if (Math.abs(quote(p, t.leg, t.size, m).cash) !== t.amount) return false
  }
  return true
}

function timeline(p: Vector, m: Market) {
  const out = [p]
  for (let j = m.trades.length - 1; j >= 0; j--) {
    const t = m.trades[j]
    requireValue(Math.abs(p[t.leg] - t.shown) < 0.000601, '近期成后概率不匹配，请重新读取盘口')
    p = move(p, t.leg, -t.size, m.depth)
    out.push(p)
  }
  return out.reverse()
}

export function estimate(m: Market): Estimate {
  const { options, trades, depth } = m
  const shown = options.map(o => o.bp === null ? o.shown : o.bp / 10000)
  const n = shown.length
  if (n > 3 || !trades.length) {
    const p = normalize(shown)
    // A rounded zero is unpriceable for that leg, but does not erase inventory
    // or prevent the other legs from being estimated.
    // With rounded inputs and many legs we do not infer a historical path.
    return { p, series: [p], kind: 'rounded', candidates: 0, states: [] }
  }
  let poly = shown.map((_, i) => shown.map((_, j) => Number(i === j)))
  for (let i = 0; i < n; i++) {
    const error = options[i].bp === null ? 0.000601 : 0.000101
    poly = clip(poly, p => p[i] - shown[i] + error)
    poly = clip(poly, p => shown[i] + error - p[i])
  }
  const offset = shown.map(() => 0)
  for (let j = trades.length - 1; j >= 0; j--) {
    const t = trades[j], i = t.leg
    const [lo, hi] = rawBounds(t, m.fee)
    const weight = () => offset.map(v => Math.exp(v / depth))
    const after = weight()
    const dot = (p: Vector, w: Vector) => p.reduce((s, v, k) => s + v * w[k], 0)
    poly = clip(poly, p => p[i] * after[i] - (t.shown - 0.000601) * dot(p, after))
    poly = clip(poly, p => (t.shown + 0.000601) * dot(p, after) - p[i] * after[i])
    offset[i] -= t.size
    const before = weight()
    const u = before[i] * Math.expm1(t.size / depth)
    const residual = (p: Vector, r: number) => p[i] * u - dot(p, before) * Math.expm1(r / depth)
    poly = clip(poly, p => residual(p, lo - 1))
    poly = clip(poly, p => -residual(p, hi))
  }
  const center = normalize(shown.map((_, i) => poly.reduce((sum, p) => sum + p[i], 0)))
  requireValue(center.every(v => v > 0 && v < 1), '盘口过于极端，无法反推概率')
  // Relative share differences are integral. Bound work even on untrusted imports.
  const ranges = shown.slice(0, -1).map((_, i) => {
    const xs = poly.map(p => depth * Math.log(p[i] / p[n - 1]))
    return [Math.floor(Math.min(...xs)), Math.ceil(Math.max(...xs))]
  })
  const count = ranges.reduce((v, [a, b]) => v * (b - a + 1), 1)
  let p = center
  const states: Vector[] = []
  if (count > 0 && count <= 12000 && ranges.flat().every(Number.isSafeInteger)) {
    let distance = Infinity
    const [a, b] = ranges[0], [c, d] = ranges[1] ?? [0, 0]
    for (let x = a; x <= b; x++) for (let y = c; y <= d; y++) {
      const state = normalize((n === 3 ? [x, y, 0] : [x, 0]).map(q => Math.exp(q / depth)))
      if (!compatible(state, m)) continue
      states.push(state)
      const delta = state.reduce((s, v, i) => s + (v - center[i]) ** 2, 0)
      if (delta < distance) { p = state; distance = delta }
    }
    requireValue(states.length, '无法逐笔复核整数报价，快照可能已过期')
  } else {
    for (let i = 0; i < n; i++) {
      requireValue(Math.abs(p[i] - shown[i]) <= (options[i].bp === null ? 0.000601 : 0.000101), '无法校准显示概率')
    }
  }
  return { p, series: timeline(p, m), kind: states.length ? 'integer' : 'fitted', candidates: states.length, states }
}
