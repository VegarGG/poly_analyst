import assert from 'node:assert/strict'
import test from 'node:test'
import { readDelay } from '../src/bridge.ts'
import { fresh, updateQuote } from '../src/session.ts'
import { makeDemo } from '../src/demo.ts'
import { estimate } from '../src/fit.ts'

const m = makeDemo()
const model = estimate(m)
const ref = { at: m.at, tab: 1, window: 1, marketId: m.id }
const initial = { ...fresh(m, model, 3, ref), costs: ['4500','0','950'], edited: [true, false, false] }
const next = { ...ref, at: m.at + 600000 }

test('The local scheduler samples a new delay within 10 minutes plus or minus 30 seconds', () => {
  assert.deepEqual([0, .5, 1].map(readDelay), [570000, 600000, 630000])
})

test('A refresh keeps typed text and unseen costs, fills new costs and never remounts the same position', () => {
  const updated = structuredClone(m)
  updated.options[2].cost = null
  updated.at = next.at
  const blank = { ...initial, costs: ['', '0', '950'] }
  const view = updateQuote({ ...blank, stale: 'changed' }, updated, model, next)
  assert.equal(view.ref, next)
  assert.equal(view.stale, undefined)
  assert.equal(view.revision, 3)
  assert.deepEqual(view.costs, blank.costs)
  const visible = updateQuote(view, m, model, ref)
  assert.deepEqual(visible.costs, blank.costs)
  assert.deepEqual(updateQuote(fresh(updated, model), m, model, ref).costs, ['5900','0','950'])
})

test('Inventory and rule changes need confirmation, different markets and changed positions never inherit old costs', () => {
  const changed = structuredClone(m)
  changed.options[2].shares++
  changed.options[2].cost = null
  for (const other of [changed, { ...m, rules: 'new' }, { ...m, options: [...m.options].reverse() }]) {
    const hold = updateQuote(initial, other, model, next)
    assert.deepEqual(hold, { ...initial, stale: 'conflict' })
  }
  const applied = updateQuote(initial, changed, model, next, true)
  assert.equal(applied.revision, 4)
  assert.deepEqual(applied.costs, ['4500','0',''])
  const other = updateQuote(initial, { ...m, id: 'another' }, model, next)
  assert.equal(other.revision, 4)
  assert.deepEqual(other.costs, ['5900','0','950'])
})
