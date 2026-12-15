import test from 'node:test'
import assert from 'node:assert/strict'
import { makeRankingDemo } from '../src/demo.ts'
import { estimate } from '../src/fit.ts'
import { feasible, normalize, quote } from '../src/lmsr.ts'
import { LIMIT } from '../src/market.ts'
import { curve, leadEntry, peakQuote, portfolio, purchase, ranking, respond, settle, strongestOther } from '../src/ranking.ts'

const m = makeRankingDemo()
const { p } = estimate(m)
const order = purchase(p, 3, 14000, 'shares', m)

test('four-way example uses the first strictly leading legal share, including fees', () => {
  assert.deepEqual(p.map((_, i) => leadEntry(p, i, m)), [
    { size: 0, cost: 0 }, { size: 2877, cost: 974 },
    { size: 6932, cost: 1861 }, { size: 13863, cost: 2677 }
  ])
  assert.equal(settle(purchase(p, 3, 13862, 'shares', m)).first, 0)
  assert.equal(settle(purchase(p, 3, 13863, 'shares', m)).first, 3)
  assert.equal(settle(purchase(p, 3, 2676, 'budget', m)).first, 0)
  assert.equal(settle(purchase(p, 3, 2677, 'budget', m)).first, 3)
})

test('entry matches a share-by-share search across fees, near ties and low depth', () => {
  for (const weights of [[1, 1], [3, 2, 1], [8, 1, 1, 1], [0.001, 1], [7, 7, 7, 7]]) {
    const odds = normalize(weights)
    for (const depth of [2, 25, 170, 600]) for (const fee of [0, 200, 8250]) {
      const terms = { depth, fee }
      const leg = odds.indexOf(Math.min(...odds))
      const other = Math.max(...odds.filter((_, i) => i !== leg))
      let expected = null
      for (let size = 1; size <= Math.min(500 * depth - 1, 6000); size++) {
        const q = quote(odds, leg, size, terms)
        if (feasible(q) && odds[leg] * Math.exp(size / depth) > other) {
          expected = { size, cost: -q.cash }
          break
        }
      }
      assert.deepEqual(leadEntry(odds, leg, terms), expected, JSON.stringify({ weights, depth, fee }))
    }
  }
})

test('ties have no assumed winner or payout, even after an exactly tying buy', () => {
  const odds = normalize([Math.E, 1, 1])
  const q = purchase(odds, 1, m.depth, 'shares', m)
  const result = settle(q)
  assert.deepEqual(result.leaders, [0,1])
  assert.equal(result.first, null)
  assert.equal(result.pnl, null)
  assert.equal(result.roi, null)
  const knots = curve(odds, 1, m, q, leadEntry(odds, 1, m), peakQuote(odds, 1, m))
  assert.equal(knots.find(x => x.size === q.size).pnl, null)
  assert.equal(leadEntry(odds, 1, m).size, m.depth + 1)
  assert.equal(ranking([0.500001, 0.499999]).first, 0)
  assert.equal(leadEntry([.5, .5], 0, m).cost, 100)
})

test('a subsequent buy can flip the result but never debits our account', () => {
  const base = settle(order)
  assert.equal(order.cash, -2721)
  assert.equal(order.fee, 54)
  assert.equal(base.first, 3)
  assert.equal(base.pnl, 11279)
  assert.equal(base.roi, 11279 / 2721)
  assert.ok(Math.abs(base.p[3] - .31061952) < 1e-8)
  assert.equal(strongestOther(order.after, order.leg), 0)
  assert.deepEqual(leadEntry(order.after, 0, m), { size: 314, cost: 100 })
  assert.equal(respond(order, 0, 0, m).pnl, base.pnl)
  const counter = respond(order, 0, 100, m)
  assert.equal(counter.first, 0)
  assert.equal(counter.other.size, 316)
  assert.equal(counter.pnl, -2721)
  assert.equal(counter.roi, -1)
  assert.equal(respond(order, 1, 100, m).pnl, base.pnl)
  assert.throws(() => respond(order, 3, 500, m), /其他选项/)
  assert.equal(settle(order).pnl, 11279)
})

test('portfolio P&L charges old basis once and excludes it entirely if incomplete', () => {
  const original = { ...m, options: m.options.map((o, i) => ({
    ...o, shares: [5000,0,100,2000][i], cost: [1500,0,10,250][i]
  })) }
  assert.deepEqual(portfolio(original, order), {
    basis: 1760, outcomes: [519, -4481, -4381, 11519], floor: -4481, ceiling: 11519
  })
  original.options[0].cost = null
  const unknown = portfolio(original, order)
  assert.equal(unknown.basis, null)
  assert.deepEqual(unknown.outcomes, [2279, -2721, -2621, 13279])
})

test('chart includes both sides of the discontinuity and falls past the continuous profit peak', () => {
  const entry = leadEntry(p, 3, m)
  const peak = peakQuote(p, 3, m)
  assert.ok(Math.abs(peak.after[3] - 1 / 1.02) < 0.00001)
  assert.equal(settle(peak).pnl, 22061)
  assert.equal(settle(purchase(p, 3, 100000, 'shares', m)).pnl, 21481)
  const points = curve(p, 3, m, order, entry, peak)
  assert.ok(points.some(x => x.size === entry.size - 1 && x.roi === -1))
  assert.ok(points.some(x => x.size === entry.size && x.leading))
  assert.ok(points.some(x => x.size === order.size && x.cost === 2721 && x.pnl === 11279))
  assert.ok(points.some(x => x.size === peak.size))
  assert.ok(points.every((x, i) => !i || x.cost >= points[i-1].cost))
  assert.ok(points.at(-1).pnl < settle(peak).pnl)
  assert.equal(peakQuote(p, 3, { ...m, fee: 0 }), null)
})

test('missing probabilities, invalid budgets, skew and model limits do not invent trades', () => {
  const odds = [1, 0]
  assert.equal(leadEntry(odds, 1, m), null)
  assert.equal(peakQuote(odds, 1, m), null)
  assert.equal(leadEntry([.01, .99], 0, { ...m, depth: LIMIT }), null)
  const zero = purchase(odds, 1, 0, 'budget', m)
  assert.equal(settle(zero).pnl, 0)
  assert.equal(settle(zero).roi, null)
  assert.deepEqual(curve(odds, 1, m, zero, null, null), [])
  const nearOne = [1 - Number.EPSILON, Number.EPSILON]
  const idle = purchase(nearOne, 0, 0, 'budget', m)
  assert.deepEqual(curve(nearOne, 0, m, idle, null, null), [])
  assert.throws(() => purchase(odds, 1, 100, 'budget', m), /概率/)
  assert.throws(() => purchase(p, 3, 99, 'budget', m), /100/)
  assert.throws(() => purchase(p, 3, 50, 'shares', m), /不足/)
  assert.throws(() => purchase([.99, .01], 0, 1000, 'shares', m), /兑付额/)
  for (const invalid of [NaN, -1, .5, LIMIT + 1]) {
    assert.throws(() => purchase(p, 0, invalid, 'shares', m), /整数/)
  }
})
