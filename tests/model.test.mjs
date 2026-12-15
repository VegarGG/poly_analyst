import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { makeDemo } from '../src/demo.ts'
import { validate, parsePage, overlap, sameTerms } from '../src/market.ts'
import { estimate, displayBp, displayed } from '../src/fit.ts'
import { quote, byBudget, move, breakEven, comparePlan, simulate, flowBounds } from '../src/lmsr.ts'
import { paper, segments, times } from '../src/paper.ts'
import { allowed } from '../src/bridge.ts'

const m = validate(makeDemo())
const model = estimate(m)
const p = model.p
const held = m.options.map(o => o.shares)
const flat = held.map(() => 0)
const settings = { delay: 5, hold: 30, shares: 10000, fixedBudget: false }

test('Visible tape reconstructs compatible integer states, including the actual one', () => {
  assert.equal(model.kind, 'integer')
  assert.equal(model.series.length, m.trades.length + 1)
  assert.ok(model.candidates > 1)
  for (const v of model.states) {
    assert.deepEqual(displayBp(v), m.options.map(o => o.bp))
    let pos = v
    for (const t of [...m.trades].reverse()) {
      assert.equal(displayed(displayBp(pos)[t.leg]), t.shown)
      pos = move(pos, t.leg, -t.size, m.depth)
      assert.equal(Math.abs(quote(pos, t.leg, t.size, m).cash), t.amount)
    }
  }
  const a = Math.round(Math.log(.58) * m.depth) - Math.round(Math.log(.1) * m.depth)
  assert.ok(model.states.some(v => Math.round(m.depth * Math.log(v[0] / v[2])) === a))
})

test('Binary tape and non-default fee, rounded bars absent', () => {
  const t = { depth: 75000, fee: 130 }
  let v = [.5, .5]
  const trades = [4110, 2300, -670, 1822, 2777].map((size, j) => {
    const leg = j % 2, q = quote(v, leg, size, t)
    v = q.after
    return { size, leg, amount: Math.abs(q.cash), self: false, time: '01/01 12:0' + j, shown: displayed(displayBp(v)[leg]) }
  })
  const options = m.options.slice(0,2).map((o, i) => ({ ...o, shown: displayed(displayBp(v)[i]), bp: null }))
  const fit = estimate(validate({ ...m, ...t, options, trades }))
  assert.ok(fit.states.some(r => Math.abs(r[0] - v[0]) < 1e-10))
})

test('Missing, reversed or repriced records invalidate estimates', () => {
  for (const update of [a => a.splice(5,1), a => a.reverse(), a => { a[10].amount += 800 }]) {
    const bad = structuredClone(m)
    update(bad.trades)
    assert.throws(() => estimate(bad))
  }
  assert.equal(estimate({ ...m, trades: [] }).kind, 'rounded')
})

test('Every budget fills up to its gross cap and round trips lose the fees plus rounding', () => {
  for (const fee of [0, 33, 200, 625]) for (const budget of [150, 501, 3333, 20000]) {
    for (let leg = 0; leg < 3; leg++) {
      const terms = { depth: m.depth, fee }, q = byBudget(p, leg, budget, terms)
      assert.ok(-q.cash <= budget && -quote(p, leg, q.size + 1, terms).cash > budget)
      const sell = quote(q.after, leg, -q.size, terms)
      assert.equal(sell.raw + q.raw, 1)
      assert.equal(q.cash + sell.cash, -q.fee - sell.fee - 1)
      assert.ok(sell.after.every((v, i) => Math.abs(v - p[i]) < 1e-12))
    }
  }
  assert.throws(() => byBudget(p, 0, 99, m))
  assert.throws(() => quote(p, 0, 1.2, m))
})

test('Early exit threshold brackets the first net break-even', () => {
  const q = byBudget(p, 0, 10000, m)
  const { exit, settlement } = breakEven(q, m)
  assert.ok(exit > settlement)
  const recover = v => quote([v, 1-v], 0, -q.size, m).cash
  assert.ok(recover(exit - 1e-8) < -q.cash)
  assert.ok(recover(exit + 1e-8) >= -q.cash)
})

test('Complete sets do not create free profit, and unrelated odds ratios are invariant', () => {
  const buy = simulate(p, m, flat, [10000,10000,10000], 0)
  assert.ok(buy.floor < 0 && buy.outcomes.every(x => x === buy.floor))
  const after = move(p, 2, 500000, m.depth)
  assert.ok(Math.abs(after[0]/after[1] - p[0]/p[1]) < 1e-12)
})

test('Sequential impact, peak capital, incomplete legs and bounded proceeds', () => {
  const close = comparePlan(p, m, held, flat, 6850, 0)
  const bounds = flowBounds(model.states, m, close)
  assert.equal(close.peak, 0)
  assert.ok(close.interrupted < close.floor)
  assert.ok(bounds.min <= close.flow && close.flow <= bounds.max && !bounds.failed)
  assert.ok(close.flow > quote(p, 0, -held[0], m).cash + quote(p, 2, -held[2], m).cash)
  assert.throws(() => comparePlan(p, m, held, [12000,12000,12000], 6850, 0))
  assert.throws(() => simulate(p, m, held, [-1,0,0], 0))
  assert.throws(() => simulate(p, m, flat, [1,0,0], 0))
})

test('Snapshot validation rejects bad currency, negative inventory, ambiguous labels and invalid times', () => {
  for (const edit of [v => v.options[1].shares = -1, v => v.options[1].label = v.options[0].label,
    v => v.trades[0].time = 'invalid', v => v.currency = 'other', v => v.status = '已封盘', v => v.fee = 10000]) {
    const bad = structuredClone(m)
    edit(bad)
    assert.throws(() => validate(bad))
  }
  assert.throws(() => parsePage({ live: true, status:'进行中', depth:'1,000 铜板',feed:true }))
  assert.equal(validate({ ...m, account:'not retained' }).account, undefined)
  assert.throws(() => parsePage({ live: false }))
})

test('No merge by minute, across changed terms or ambiguous suffixes', () => {
  const a = { ...m, trades: m.trades.slice(0, 6) }
  const b = { ...m, trades: m.trades.slice(3, 9) }
  assert.equal(overlap(a,b), 3)
  assert.equal(overlap(a, { ...b, rules:'changed' }), 0)
  assert.equal(sameTerms(a, { ...a, fee:56 }), false)
  const repeated = { ...m, trades: Array(3).fill(m.trades[0]) }
  assert.equal(overlap(repeated, repeated), 0)
  assert.equal(overlap(a, { ...b, trades: m.trades.slice(5) }), 0)
  const cross = { ...m, trades: ['12/31 23:58','01/01 00:01'].map(time => ({ ...m.trades[0], time })) }
  const ts = times(cross)
  assert.equal(ts[1] - ts[0], 180000)
})

test('External-only paper replay counts incomplete positions and allows budget stress', () => {
  const study = market => paper([{ market, model }], settings, true)
  assert.equal(study(m).results.length, 1)
  assert.equal(paper([{ market:m, model }], { ...settings, fixedBudget:true }, true).results.length, 1)
  const mine = structuredClone(m)
  mine.trades[5].self = true
  assert.equal(study(mine).seen, 0)
  mine.trades[5].self = null
  assert.throws(() => study(mine))
  assert.equal(study({ ...m, trades:m.trades.slice(0,7) }).incomplete, 1)
})

test('Forward replay uses the observation clock and does not seed baseline trades as signals', () => {
  function sample(n, minute) {
    const probs = model.series[n], bp = displayBp(probs)
    const market = { ...m, trades:m.trades.slice(0, n), at:m.at + minute * 60000,
      options: m.options.map((o,i) => ({ ...o, bp:bp[i], shown:displayed(bp[i]) })) }
    return { market, model:estimate(market) }
  }
  const samples = [sample(5,0),sample(6,1),sample(7,4),sample(8,6),sample(9,36)]
  assert.equal(segments(samples,m).length, 1)
  assert.equal(paper(samples,settings).results[0].elapsed, 30)
  assert.equal(paper(samples.slice(1),settings).seen, 0)
  assert.equal(paper(samples.slice(0,4),settings).incomplete, 1)
  assert.equal(paper(samples,{ ...settings,delay:15 }).incomplete, 1)
})

test('Scoped permission and URL checks, capture script is passive', () => {
  const url = 'https://casino.soliumbra.com/markets/00000000-0000-4000-8000-000000000001'
  assert.ok(allowed(url))
  for (const v of [undefined, url.replace('https','http'),url.replace('.com','.com.fake'),url + '/other','https://casino.soliumbra.com/wallet']) assert.equal(allowed(v),false)
  const script = readFileSync('public/capture.js','utf8')
  assert.doesNotMatch(script, /fetch\(|XMLHttpRequest|\.click\(|dispatchEvent|\.submit\(|\.cookie|localStorage|sessionStorage|setInterval|\.value\b|\.innerHTML/)
  const manifest = JSON.parse(readFileSync('public/manifest.json', 'utf8'))
  assert.deepEqual(manifest.permissions.sort(), ['activeTab','scripting','sidePanel','storage'])
  assert.ok(!manifest.content_scripts && !manifest.host_permissions)
  assert.match(manifest.content_security_policy.extension_pages, /connect-src 'none'/)
})
