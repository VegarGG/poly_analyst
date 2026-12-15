import { byBudget, move, simulate } from './lmsr.ts'
import { overlap, requireValue, sameTerms } from './market.ts'
import type { Market, Trade } from './market.ts'
import type { Estimate } from './fit.ts'

export function times(m: Market) {
  let year = new Date(m.at).getFullYear()
  const times = Array<number>(m.trades.length)
  for (let j = m.trades.length - 1; j >= 0; j--) {
    const [month, day, hour, min] = m.trades[j].time.split(/\D+/).map(Number)
    const stamp = () => Date.UTC(year, month - 1, day, hour, min)
    if (stamp() > (times[j + 1] ?? m.at + 86400000)) year--
    times[j] = stamp()
    requireValue(new Date(times[j]).getUTCDate() === day && (j === times.length - 1 || times[j + 1] - times[j] < 180 * 86400000), '日期跳变，无法可靠对齐成交')
  }
  return times
}

export interface Study {
  delay: number
  hold: number
  shares: number
  fixedBudget: boolean
}
type Point = { at: number; fills: Trade[] }
type Result = { time: string; label: string; direction: number; elapsed: number; reversal: number; trend: number; peak: number }
export type Sample = { market: Market; model: Estimate }

// For saved observations, count only newly seen trades after the first snapshot.
// A gap resets the window. No missing path or truncated position is valued at zero.
export function segments(samples: Sample[], m: Market) {
  const groups: Sample[][] = []
  for (const s of samples.filter(s => sameTerms(s.market, m)).sort((a, b) => a.market.at - b.market.at)) {
    const group = groups.at(-1)
    const prev = group?.at(-1)
    if (prev && prev.market.at === s.market.at) continue
    if (!group || !prev || !overlap(prev.market, s.market)) groups.push([s])
    else group.push(s)
  }
  return groups
}

export function paper(sample: Sample[], params: Study, retrospective = false) {
  const { market: m, model } = sample[0]
  requireValue(model.series.length > 1, '需要二元或三元盘的连续成交')
  const clock = times(m)
  const points: Point[] = []
  let start: number[]
  if (retrospective) {
    start = model.series[0]
    for (const [j, t] of m.trades.entries()) {
      if (points.at(-1)?.at === clock[j]) points.at(-1)!.fills.push(t)
      else points.push({ at: clock[j], fills: [t] })
    }
  } else {
    start = model.p
    for (let j = 1; j < sample.length; j++) {
      const prev = sample[j - 1].market, next = sample[j].market
      const n = overlap(prev, next)
      requireValue(n, '快照之间缺少唯一连续重叠')
      const fills = next.trades.slice(n)
      let expected = sample[j - 1].model.p
      for (const t of fills) expected = move(expected, t.leg, t.size, m.depth)
      requireValue(expected.every((p, i) => Math.abs(p - sample[j].model.p[i]) < 0.00025), '前后快照无法核对，已暂停回放')
      points.push({ at: next.at, fills })
    }
  }
  requireValue(points.every(x => x.fills.every(t => t.self !== null)), '无法区分本人成交，暂停这段回放')
  function advance(p: number[], t: Trade) {
    if (t.self) return p
    const size = params.fixedBudget && t.size > 0 ? byBudget(p, t.leg, t.amount, m).size : t.size
    return move(p, t.leg, size, m.depth)
  }
  let state = start
  const path = points.map(point => {
    for (const t of point.fills) state = advance(state, t)
    return state
  })
  const flat = start.map(() => 0)
  // Directional exposure without naked shorting. The opposite side buys
  // every complementary outcome, with sequential repricing and fees.
  function cycle(entry: number, exit: number, t: Trade, trend: boolean) {
    const direct = (t.size > 0) === trend
    const held = flat.map((_, i) => ((i === t.leg) === direct) ? params.shares : 0)
    const open = simulate(path[entry], m, flat, held, 0)
    let p = open.steps.at(-1)!.after
    for (let k = entry + 1; k <= exit; k++) for (const fill of points[k].fills) p = advance(p, fill)
    const close = simulate(p, m, held, flat, 0, flat.map((_, i) => i).reverse())
    return { net: open.flow + close.flow, peak: open.peak }
  }
  let seen = 0, incomplete = 0, infeasible = 0, blocked = 0, busyUntil = -1
  const results: Result[] = []
  for (const [i, point] of points.entries()) {
    const large = point.fills.filter(t => !t.self && Math.abs(t.size) >= 0.25 * m.depth)
    if (!large.length) continue
    seen += large.length
    if (i <= busyUntil || large.length !== 1) { blocked += large.length; continue }
    const t = large[0]
    const entry = points.findIndex(x => x.at >= point.at + params.delay * 60000)
    const exit = entry < 0 ? -1 : points.findIndex(x => x.at >= points[entry].at + params.hold * 60000)
    if (exit < 0) { incomplete++; busyUntil = points.length; continue }
    busyUntil = exit
    try {
      const a = cycle(entry, exit, t, false), b = cycle(entry, exit, t, true)
      results.push({ time: t.time, label: m.options[t.leg].label, direction: t.size,
        elapsed: Math.round((points[exit].at - points[entry].at) / 60000),
        reversal: a.net, trend: b.net, peak: Math.max(a.peak, b.peak) })
    } catch { infeasible++ }
  }
  return { seen, incomplete, infeasible, blocked, results }
}
