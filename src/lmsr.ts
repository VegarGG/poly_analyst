import { LIMIT, requireValue } from './market.ts'
import type { Terms } from './market.ts'

export function normalize(p: number[]) {
  const sum = p.reduce((a, b) => a + b, 0)
  requireValue(sum > 0 && Number.isFinite(sum) && p.every(v => v >= 0), '概率超出数值范围')
  return p.map(v => v / sum)
}

export function move(p: number[], leg: number, size: number, depth: number) {
  requireValue(Math.abs(size / depth) < 500 && p[leg] > 0 && p[leg] < 1, '概率或份数过于极端，无法可靠估算')
  return normalize(p.map((v, i) => i === leg ? v * Math.exp(size / depth) : v))
}

export const charge = (raw: number, bps: number) => Math.ceil(Math.abs(raw) * bps / 10000)
export const affordable = (budget: number, fee: number) => Math.floor(budget * 10000 / (10000 + fee))
export const grossFor = (net: number, fee: number) => Math.ceil(net * 10000 / (10000 - fee))

// Signed delta. Rounding toward +infinity floors the proceeds of a sale.
export function quote(p: number[], leg: number, size: number, terms: Terms) {
  requireValue(Number.isSafeInteger(size) && size !== 0 && Math.abs(size) <= LIMIT, '请输入有效的整数份数')
  const after = move(p, leg, size, terms.depth)
  const raw = Math.ceil(terms.depth * Math.log1p(p[leg] * Math.expm1(size / terms.depth)))
  requireValue(Number.isSafeInteger(raw) && Math.abs(raw) <= Math.abs(size), '估算超出数值范围')
  const fee = charge(raw, terms.fee)
  return { leg, size, raw, fee, cash: -raw - fee, after }
}
export type Quote = ReturnType<typeof quote>
export function feasible(q: Quote) {
  if (q.size < 0) return q.cash > 0
  return -q.cash >= 100 && -q.cash < q.size
}

export function byBudget(p: number[], leg: number, budget: number, terms: Terms) {
  requireValue(Number.isSafeInteger(budget) && budget >= 100 && budget <= LIMIT, '买入预算至少为 100 tokens')
  const raw = affordable(budget, terms.fee)
  const guess = Math.floor(terms.depth * Math.log1p(Math.expm1(raw / terms.depth) / p[leg]))
  requireValue(guess > 0 && guess <= LIMIT, '预算超出试算范围')
  let q = quote(p, leg, guess, terms)
  if (-q.cash > budget) q = quote(p, leg, guess - 1, terms)
  else if (guess < LIMIT && -quote(p, leg, guess + 1, terms).cash <= budget) q = quote(p, leg, guess + 1, terms)
  requireValue(feasible(q) && -q.cash <= budget, '该预算的报价低于最低实扣或实扣达到兑付额，请调整规模')
  return q
}

export function breakEven(q: Quote, terms: Terms) {
  const gross = grossFor(-q.cash, terms.fee)
  const threshold = Math.expm1(-gross / terms.depth) / Math.expm1(-q.size / terms.depth)
  return { settlement: -q.cash / q.size, exit: gross >= q.size ? null : threshold }
}

export interface Plan {
  steps: Quote[]
  flow: number
  peak: number
  outcomes: number[]
  floor: number
  interrupted: number | null
}
// Simulate in the displayed order. No simultaneous fills, no short inventory.
export function simulate(p: number[], terms: Terms, held: number[], target: number[], basis: number, order?: number[]): Plan {
  const inventory = [...held]
  const steps: Quote[] = []
  let flow = 0, peak = 0, interrupted = null
  requireValue(held.length === target.length && target.length === p.length, '选项数量不一致')
  for (const i of order ?? held.map((_, i) => i)) {
    requireValue(Number.isSafeInteger(target[i]) && target[i] >= 0, '无法卖出超过持仓的份数')
    const size = target[i] - inventory[i]
    if (!size) continue
    const q = quote(p, i, size, terms)
    requireValue(feasible(q), '部分步骤实收不足、实扣小于 100 或成本达到兑付额')
    inventory[i] = target[i]
    flow += q.cash
    peak = Math.max(peak, -flow)
    p = q.after
    if (steps.length === 0) interrupted = Math.min(...inventory) + flow - basis
    steps.push(q)
  }
  requireValue(inventory.every((x, i) => x === target[i]), '缺少交易步骤')
  const outcomes = inventory.map(x => x + flow - basis)
  return { steps, flow, peak, outcomes, floor: Math.min(...outcomes), interrupted: steps.length > 1 ? interrupted : null }
}

export function comparePlan(p: number[], terms: Terms, held: number[], target: number[], basis: number, cap: number) {
  const legs = held.map((_, i) => i).filter(i => target[i] !== held[i])
  let best: Plan | undefined
  let reason = '无法估算'
  function test(order: number[]) {
    try {
      const plan = simulate(p, terms, held, target, basis, order)
      if (plan.peak > cap) { reason = '所需垫款超过上限'; return }
      if (!best || plan.floor > best.floor || (plan.floor === best.floor && plan.peak < best.peak)) best = plan
    } catch (e) { if (e instanceof Error) reason = e.message }
  }
  function visit(order: number[], rest: number[]) {
    if (!rest.length) test(order)
    else for (const i of rest) visit([...order, i], rest.filter(j => j !== i))
  }
  if (legs.length <= 5) visit([], legs)
  else test(legs.sort((a, b) => (target[a] - held[a]) - (target[b] - held[b])))
  if (!best) throw new Error(reason)
  return best as Plan
}

// Keep one order across states. Optimizing a different path after seeing
// the hidden state would give an unattainable lower bound.
export function flowBounds(states: number[][], terms: Terms, plan: Plan, cap = Infinity) {
  if (states.length < 2 || !plan.steps.length) return null
  let min = Infinity, max = -Infinity, failed = 0
  for (let p of states) {
    let flow = 0
    try {
      for (const step of plan.steps) {
        const q = quote(p, step.leg, step.size, terms)
        flow += q.cash
        if (!feasible(q) || -flow > cap) throw new Error()
        p = q.after
      }
      min = Math.min(min, flow)
      max = Math.max(max, flow)
    } catch { failed++ }
  }
  return { min, max, failed }
}
