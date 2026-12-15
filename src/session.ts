import type { Market } from './market.ts'
import { sameTerms } from './market.ts'
import type { PageRef } from './bridge.ts'
import type { Estimate } from './fit.ts'

export interface Session {
  m: Market
  model: Estimate
  ref?: PageRef
  revision: number
  costs: string[]
  edited: boolean[]
  stale?: 'changed' | 'away' | 'old' | 'failed' | 'conflict'
}

export function fresh(m: Market, model: Estimate, revision = 0, ref?: PageRef): Session {
  return { m, model, ref, revision, costs: m.options.map(o => o.cost === null ? '' : String(o.cost)),
    edited: m.options.map(() => false) }
}

export function updateQuote(prev: Session, m: Market, model: Estimate, ref: PageRef, reset = false): Session {
  const same = sameTerms(prev.m, m)
  const stable = same && m.options.every((o, i) => o.shares === prev.m.options[i].shares)
  if (!stable && !reset && prev.m.id === m.id) return { ...prev, stale: 'conflict' }
  const next = fresh(m, model, prev.revision + Number(!stable), ref)
  if (same) {
    m.options.forEach((o, i) => {
      // Keep a manually edited field even when blank. The site's position
      // banner only exposes one option's cost at a time.
      if (o.shares === prev.m.options[i].shares && (prev.edited[i] || o.cost === null)) {
        next.costs[i] = prev.costs[i]
        next.edited[i] = prev.edited[i]
      }
    })
  }
  return next
}
