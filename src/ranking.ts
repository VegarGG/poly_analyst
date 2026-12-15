import { affordable, byBudget, feasible, quote } from './lmsr.ts'
import type { Quote } from './lmsr.ts'
import { LIMIT, requireValue } from './market.ts'
import type { Market, Terms } from './market.ts'

export type OrderMode = 'budget' | 'shares'
export type Ranking = { first: number | null; leaders: number[] }
export type Entry = { size: number; cost: number }

// Compare unrounded LMSR values. Allow for floating point noise when two
// mathematically identical scores were produced by different operations.
const tolerance = 16 * Number.EPSILON

export function ranking(p: number[]): Ranking {
  const top = Math.max(...p)
  const leaders = p.flatMap((v, i) => top - v <= tolerance ? [i] : [])
  return { first: leaders.length === 1 ? leaders[0] : null, leaders }
}

export function strongestOther(p: number[], leg: number) {
  return p.reduce((best, x, i) => i !== leg && x > p[best] ? i : best, leg === 0 ? 1 : 0)
}

// The smallest *legal* purchase giving a strict lead. A tied leader still
// needs a purchase. A sole leader needs no purchase at all.
export function leadEntry(p: number[], leg: number, terms: Terms): Entry | null {
  if (ranking(p).first === leg) return { size: 0, cost: 0 }
  if (!(p[leg] > 0 && p[leg] < 1)) return null
  const { depth, fee } = terms
  const rival = p[strongestOther(p, leg)]
  const tie = depth * Math.log(rival / p[leg])
  // The cost is rounded up. A raw cost strictly above affordable(99)
  // is the first one reaching the site's 100-token minimum after fees.
  const min = depth * Math.log1p(Math.expm1(affordable(99, fee) / depth) / p[leg])
  let size = Math.max(101, Math.floor(Math.max(tie, min)))
  const limit = Math.min(LIMIT, 500 * depth - 1)
  while (size <= limit) {
    const q = quote(p, leg, size, terms)
    if (ranking(q.after).first === leg && feasible(q)) return { size, cost: -q.cash }
    // Once the marginal cost exceeds payout and the continuous surplus is
    // nonpositive, increasing the size cannot produce a valid quote.
    if ((1 + fee / 10000) * q.after[leg] >= 1 &&
        (1 + fee / 10000) * depth * Math.log1p(p[leg] * Math.expm1(size / depth)) >= size) return null
    // Purchase cost never decreases. Skip all sizes whose payout is too small.
    size = Math.max(size + 1, -q.cash + 1)
  }
  return null
}

export function purchase(p: number[], leg: number, amount: number, mode: OrderMode, terms: Terms): Quote {
  requireValue(Number.isSafeInteger(amount) && amount >= 0 && amount <= LIMIT, '请输入有效的非负整数')
  if (amount === 0) return { leg, size: 0, raw: 0, fee: 0, cash: 0, after: p }
  if (mode === 'budget') return byBudget(p, leg, amount, terms)
  const q = quote(p, leg, amount, terms)
  requireValue(-q.cash >= 100, '本笔实扣不足 100 tokens，请增加模拟份数')
  requireValue(feasible(q), '本笔实扣已达到兑付额，请减小模拟份数')
  return q
}

// Conditional profit of the *new* position if the market closes in this
// state. A tie has no defined payout until the market supplies a tie rule.
export function settle(q: Quote, final = q.after) {
  const rank = ranking(final)
  const pnl = rank.first === null ? null : q.cash + (rank.first === q.leg ? q.size : 0)
  const roi = pnl === null || !q.cash ? null : pnl / -q.cash
  return { ...rank, pnl, roi, p: final }
}

export function respond(q: Quote, rival: number, budget: number, terms: Terms) {
  requireValue(rival !== q.leg && rival >= 0 && rival < q.after.length, '请指定其他选项')
  const other = purchase(q.after, rival, budget, 'budget', terms)
  // The other participant's cost changes probabilities, never our cash.
  return { ...settle(q, other.after), other }
}

export function portfolio(m: Market, q: Quote) {
  const complete = m.options.every(o => o.cost !== null && Number.isSafeInteger(o.cost) && o.cost >= 0 && o.cost <= LIMIT)
  const basis = complete ? m.options.reduce((sum, o) => sum + o.cost!, 0) : null
  const outcomes = m.options.map((o, i) => o.shares + (i === q.leg ? q.size : 0) + q.cash - (basis ?? 0))
  return { basis, outcomes, floor: Math.min(...outcomes), ceiling: Math.max(...outcomes) }
}

// Continuous stationary point for x - (1+f) C(x). Use the nearest legal
// integer quote for display. Rounding may create several equally good sizes.
export function peakQuote(p: number[], leg: number, terms: Terms) {
  const x = p[leg], f = terms.fee / 10000
  if (!f || !(x > 0 && x < 1 / (1 + f))) return null
  const center = terms.depth * Math.log((1 - x) / (f * x))
  if (center > LIMIT || center >= 500 * terms.depth) return null
  const candidates = [Math.floor(center), Math.ceil(center)]
    .filter(size => size > 0 && size <= LIMIT && size < 500 * terms.depth)
    .map(size => quote(p, leg, size, terms))
    .filter(q => feasible(q) && ranking(q.after).first === leg)
  return candidates.sort((a, b) => (b.size + b.cash) - (a.size + a.cash))[0] ?? null
}

export type CurvePoint = {
  cost: number; size: number; prob: number
  pnl: number | null; roi: number | null; leading: boolean
}

// Adaptive knots include the exact leadership change, the chosen trade and
// the continuous peak. The x-axis uses actual paid tokens, including fees.
export function curve(p: number[], leg: number, terms: Terms, q: Quote, entry: Entry | null, peak: Quote | null) {
  const end = Math.min(LIMIT, 500 * terms.depth - 1,
    Math.ceil(Math.max(q.size * 1.15, (entry?.size ?? 0) * 1.25, peak ? 1.7 * peak.size : 5 * terms.depth)))
  const sizes = new Set([q.size, end, peak?.size ?? 0])
  if (entry) {
    sizes.add(entry.size)
    sizes.add(entry.size - 1)
  }
  for (let j = 1; j <= 100; j++) sizes.add(Math.round(end * (j / 100) ** 2))
  const points: CurvePoint[] = []
  // Even with zero fees, x - C(x) is strictly below -b log(p). If that
  // bound is less than one token no rounded purchase can be feasible.
  if (p[leg] <= 0 || -terms.depth * Math.log(p[leg]) < 1) return points
  for (const size of [...sizes].sort((a,b) => a - b)) {
    if (size < 0 || (size === 0 && q.size !== 0)) continue
    const point = size === q.size ? q : quote(p, leg, size, terms)
    if (size > 0 && !feasible(point)) continue
    const result = settle(point)
    points.push({ cost: Math.abs(point.cash), size, prob: point.after[leg], pnl: result.pnl,
      roi: result.roi, leading: result.first === leg })
  }
  return points
}
