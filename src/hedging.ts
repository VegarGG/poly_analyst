import { comparePlan, flowBounds, saleOrder } from './lmsr.ts'
import type { Plan } from './lmsr.ts'
import type { Market } from './market.ts'
import type { Estimate } from './fit.ts'

export type Candidate = { name: string; target: number[] }
export type Ranked = Candidate & { plan: Plan; floor: number }
export const inventory = (m: Market) => m.options.map(o => o.shares)

export function exitTarget(p: number[], m: Market) {
  const held = inventory(m)
  const { pending } = saleOrder(p, m, held, held.map(() => 0))
  return held.map((x, i) => pending.includes(i) ? x : 0)
}

function candidates(m: Market, model: Estimate, custom: number[], equal: number) {
  const unique = new Map<string, Candidate>()
  const add = (name: string, target: number[]) => {
    const key = target.join(',')
    if (!unique.has(key)) unique.set(key, { name, target })
  }
  const held = inventory(m)
  add('维持持仓', held)
  add('全部平仓', held.map(() => 0))
  add('可平部分', exitTarget(model.p, m))
  add('自定义', custom)
  const max = Math.max(...held)
  const levels = new Set([equal, ...held, ...[.25, .5, .75].map(f => Math.floor(f * max))])
  for (const k of levels) {
    const amount = k.toLocaleString('en-US') + ' 份'
    add('各项等份 · ' + amount, held.map(() => k))
    add('超出 ' + amount + ' 的部分减仓', held.map(x => Math.min(x, k)))
    add('不足 ' + amount + ' 的部分补齐', held.map(x => Math.max(x, k)))
  }
  for (const [i, o] of m.options.entries()) {
    if (o.shares) add('仅平 ' + o.label, held.map((x, j) => i === j ? 0 : x))
  }
  return [...unique.values()]
}

// Bounded search at inventory breakpoints and quartiles. Use a single order
// per target and discard paths that fail in any enumerated integer state.
export function searchHedges(m: Market, model: Estimate, custom: number[], equal: number, basis: number, cap: number) {
  const held = inventory(m)
  const list = candidates(m, model, custom, equal)
  const feasiblePlans: Ranked[] = []
  for (const c of list) {
    try {
      const plan = comparePlan(model.p, m, held, c.target, basis, cap)
      const bounds = flowBounds(model.states, m, plan, cap)
      if (bounds?.failed) continue
      const floor = Math.min(...c.target) + (bounds?.min ?? plan.flow) - basis
      feasiblePlans.push({ ...c, plan, floor })
    } catch { /* The base comparisons separately display the failing step. */ }
  }
  feasiblePlans.sort((a, b) => b.floor - a.floor || a.plan.peak - b.plan.peak || a.plan.steps.length - b.plan.steps.length)
  const best = feasiblePlans[0]
  if (!best) throw new Error('没有可估算的方案，请核对持仓与垫款上限')
  return { best, improvement: best.floor - (Math.min(...held) - basis), total: list.length, count: feasiblePlans.length }
}
