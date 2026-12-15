import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { makeDemo } from '../src/demo.ts'
import { estimate, displayed, displayBp } from '../src/fit.ts'

test('SQLite study handles duplicate snapshots, hides inventory and counts observed signals', () => {
  const root = mkdtempSync(join(tmpdir(), 'poly-study-'))
  try {
    const file = join(root, 'sample.json'), db = join(root, 'study.sqlite')
    const demo = makeDemo(), m = { ...demo, id:'00000000-0000-4000-8000-000000000001' }
    const model = estimate(m)
    const samples = [5,6,8,9].map((n, i) => {
      const bp = displayBp(model.series[n])
      return { ...m, at:m.at + [0,1,6,36][i]*60000, trades:m.trades.slice(0,n),
        options:m.options.map((o,j) => ({ ...o, bp:bp[j], shown:displayed(bp[j]) })) }
    })
    writeFileSync(file, JSON.stringify([demo, ...samples]))
    const study = () => execFileSync(process.execPath, ['--experimental-strip-types','tools/study.mjs','--db',db,file], { encoding:'utf8' })
    assert.match(study(), /新增 4，重复 0，跳过演示 1，总观测 4，不可校准 0，连续区段 1/)
    assert.match(study(), /新增 0，重复 4/)
    const reader = new DatabaseSync(db, { readOnly:true })
    const data = reader.prepare('SELECT data FROM observations').get().data
    reader.close()
    assert.ok(JSON.parse(data).options.every(o => o.shares === 0 && o.cost === 0))
  } finally { rmSync(root, { recursive:true, force:true }) }
})
