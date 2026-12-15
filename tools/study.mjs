// Optional offline archive. Nothing here is bundled with the Chrome extension.
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import { parseArgs } from 'node:util'
import { validate, sameTerms } from '../src/market.ts'
import { estimate } from '../src/fit.ts'
import { paper, segments } from '../src/paper.ts'

const args = parseArgs({ allowPositionals: true, options: {
  db: { type: 'string', default: 'data/poly.sqlite' },
  shares: { type: 'string', default: '10000' },
  help: { type: 'boolean' }
}})
if (args.values.help) {
  console.log('npm run study -- [--db data/poly.sqlite] [--shares 10000] [快照.json ...]')
  process.exit(0)
}
const shares = Number(args.values.shares)
if (!Number.isSafeInteger(shares) || shares < 1 || shares > 1e11) throw new Error('无效的每项份数')
process.umask(0o077)
mkdirSync(dirname(args.values.db), { recursive: true })
const db = new DatabaseSync(args.values.db)
db.exec('CREATE TABLE IF NOT EXISTS observations (market TEXT NOT NULL, at INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(market,at))')
const insert = db.prepare('INSERT OR IGNORE INTO observations VALUES (?, ?, ?)')
let added = 0, duplicate = 0, demo = 0
try {
  db.exec('BEGIN')
  for (const file of args.positionals) {
    if (statSync(file).size > 6000000) throw new Error('文件超过 6 MB')
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    for (const item of Array.isArray(raw) ? raw : [raw]) {
      const m = validate(item)
      if (m.id === 'demo') { demo++; continue }
      // This study uses no personal inventory. Keep only the anonymous tape.
      m.options = m.options.map(o => ({ ...o, shares: 0, cost: 0 }))
      const data = JSON.stringify(m)
      if (insert.run(m.id, m.at, data).changes) added++
      else {
        const old = db.prepare('SELECT data FROM observations WHERE market=? AND at=?').get(m.id, m.at)
        if (old.data !== data) throw new Error('同盘口、同观测时间存在不同数据，已回滚本次导入')
        duplicate++
      }
    }
  }
  db.exec('COMMIT')
} catch (error) {
  db.exec('ROLLBACK')
  db.close()
  throw error
}
const records = db.prepare('SELECT data FROM observations ORDER BY market, at').all()
db.close()
const groups = []
let invalid = 0, contiguous = []
function flush() {
  if (!contiguous.length) return
  groups.push(...segments(contiguous, contiguous[0].market))
  contiguous = []
}
for (const { data } of records) {
  const market = validate(JSON.parse(data))
  if (contiguous.length && !sameTerms(contiguous.at(-1).market, market)) flush()
  try {
    const model = estimate(market)
    if (model.kind === 'rounded') throw new Error('no tape')
    // Discard enumerated states to keep long archives small in memory.
    contiguous.push({ market, model: { ...model, states: [] } })
  } catch { invalid++; flush() }
}
flush()
console.log('新增 ' + added + '，重复 ' + duplicate + '，跳过演示 ' + demo + '，总观测 ' + records.length +
  '，不可校准 ' + invalid + '，连续区段 ' + groups.length + '。')
const mean = list => list.reduce((a,b) => a+b, 0) / list.length
const rows = []
for (const delay of [1, 5, 15]) for (const hold of [30, 120]) for (const fixedBudget of [false,true]) {
  const markets = new Map()
  let signals = 0, blocked = 0, incomplete = 0, infeasible = 0, errors = 0, pairs = 0
  for (const group of groups) {
    let run
    try { run = paper(group, { delay, hold, shares, fixedBudget }) }
    catch { errors++; continue }
    signals += run.seen
    blocked += run.blocked
    incomplete += run.incomplete
    infeasible += run.infeasible
    if (!run.results.length) continue
    const id = group[0].market.id
    if (!markets.has(id)) markets.set(id, [])
    markets.get(id).push(...run.results)
    pairs += run.results.length
  }
  const equal = key => markets.size
    ? mean([...markets.values()].map(r => mean(r.map(x => x[key])))).toFixed(1)
    : '—'
  rows.push({ 延迟:delay, 持有:hold, 固定:fixedBudget ? '买入预算' : '份数', 盘口:markets.size,
    候选:signals, 完成:pairs, 冲突:blocked, 未到期:incomplete, 不可行:infeasible, 异常段:errors,
    反转:equal('reversal'), 延续:equal('trend') })
}
console.table(rows)
console.log('仅统计连续观测。反转和延续按盘口等权，单位为每次相对空仓不动的净变化。未完成或不可行的样本不计作零收益。')
