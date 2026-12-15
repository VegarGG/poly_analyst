import assert from 'node:assert/strict'
import test from 'node:test'
import { comparePlan, quote, simulate, flowBounds } from '../src/lmsr.ts'
import { inventory, exitTarget, searchHedges } from '../src/hedging.ts'
import { displayed, estimate } from '../src/fit.ts'
import { makeDemo } from '../src/demo.ts'
import { validate } from '../src/market.ts'

const shares = [70000,200000,8000,0,6000,0,40000]
const m = validate({ ...makeDemo(), trades: [], depth: 500000,
  options: [4000,900,4000,0,1,9,1090].map((bp,i) => ({
    label: '区间' + (i+1), bp, shown: displayed(bp), shares: shares[i], cost: shares[i] ? 3000 : 0
  })) })
const model = estimate(m)
const flat = shares.map(() => 0)

test('A rounded zero and a fee-only sale do not erase quotes for other legs', () => {
  assert.equal(model.kind, 'rounded')
  assert.equal(model.p[3], 0)
  assert.throws(() => comparePlan(model.p, m, shares, flat, 15000, 0), /区间5.*净收不足/)
  assert.throws(() => simulate(model.p, m, flat, [0,0,0,5000,0,0,0], 0), /区间4.*精度不足/)
  assert.throws(() => simulate(model.p, m, flat, [0,0,0,0,10000,0,0], 0), /区间5.*最低 100/)
  const target = exitTarget(model.p, m)
  assert.deepEqual(target, [0,0,0,0,6000,0,0])
  const plan = comparePlan(model.p, m, shares, target, 15000, 0)
  assert.equal(plan.steps.length, 4)
  assert.equal(plan.floor, plan.flow - 15000)
  assert.equal(plan.outcomes[4], plan.floor + 6000)
  assert.equal(plan.outcomes.length, 7)
  assert.equal(comparePlan(model.p, m, shares, shares, 15000, 0).floor, -15000)
})

test('After selling a different leg a previously blocked sale can become feasible', () => {
  const p = [.001, .999]
  const market = { fee:200, depth:10000, options:[{shares:1500},{shares:10000}] }
  assert.equal(quote(p,0,-1500,market).cash,0)
  assert.deepEqual(exitTarget(p,market), [0,0])
  const plan = comparePlan(p,market,inventory(market),[0,0],0,0)
  assert.deepEqual(plan.steps.map(q => q.leg), [1,0])
})

test('The large-market fallback retries a blocked first sale without discarding the holding', () => {
  const p = [.0002,...Array(8).fill(.9998/8)]
  const held = [10001,...Array(8).fill(10000)]
  const market = { depth:10000, fee:200, options:held.map(shares => ({ shares })) }
  assert.equal(quote(p, 0, -held[0], market).cash, 0)
  const target = exitTarget(p, market)
  assert.deepEqual(target, held.map(() => 0))
  const plan = comparePlan(p, market, held, target, 0, 0)
  assert.equal(plan.steps.at(-1).leg, 0)
  assert.equal(plan.steps.length, 9)
})

test('Search is bounded, respects peak cash, improves on unchanged custom targets and reports no improvement from empty inventory', () => {
  const result = searchHedges(m,model,shares,70000,15000,0)
  assert.ok(result.count < result.total && result.total < 70)
  assert.equal(result.best.name, '可平部分')
  assert.equal(result.best.plan.peak, 0)
  assert.ok(result.improvement > 0)
  const empty = { ...m, options: m.options.map(o => ({ ...o, shares:0, cost:0 })) }
  const unchanged = searchHedges(empty,model,flat,70000,0,100000)
  assert.equal(unchanged.improvement, 0)
  assert.equal(unchanged.best.name, '维持持仓')
})

test('Search scores the same sequence across compatible states and uses the lower bound', () => {
  const demo = makeDemo()
  const est = estimate(demo)
  const robust = { ...est, states:[est.p,[.56,.36,.08]] }
  const { best } = searchHedges(demo, robust, inventory(demo),12000,6850,100000)
  const bounds = flowBounds(robust.states, demo, best.plan, 100000)
  assert.equal(bounds.failed, 0)
  assert.equal(best.floor, Math.min(...best.target) + bounds.min - 6850)
  assert.ok(best.floor < best.plan.floor)
})

test('Subset ranking matches exhaustive order search under a cash cap', () => {
  const p = [.33,.11,.16,.23,.12,.05]
  const held = [0, 7000, 20000, 0, 32000, 5000]
  const target = [8000, 0, 8000, 8500, 3000, 27000]
  const candidates = []
  const visit = (order, rest) => {
    if (!rest.length) candidates.push(simulate(p, m, held, target, 100, order))
    else for (const i of rest) visit([...order, i], rest.filter(j => i !== j))
  }
  visit([], p.map((_,i) => i))
  for (const cap of [0, 1500, 50000]) {
    const best = candidates.filter(plan => plan.peak <= cap).sort((a,b) => b.floor - a.floor || a.peak - b.peak)[0]
    if (!best) { assert.throws(() => comparePlan(p, m, held, target, 100, cap)); continue }
    const plan = comparePlan(p, m, held, target, 100, cap)
    assert.equal(plan.floor, best.floor)
    assert.equal(plan.peak, best.peak)
  }
})
