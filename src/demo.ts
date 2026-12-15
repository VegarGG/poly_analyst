import { displayBp, displayed } from './fit.ts'
import { move, normalize, quote } from './lmsr.ts'
import type { Market, Trade } from './market.ts'

export function makeRankingDemo(): Market {
  return {
    id: 'demo', version: 1, currency: 'tokens', at: Date.UTC(2026, 0, 2, 8),
    title: '截止时哪个选项的隐含概率最高？', status: '进行中', closes: '01/08 00:00',
    rules: '四项合成示例。截止时 LMSR 隐含概率唯一最高的选项获胜。', depth: 10000, fee: 200,
    options: [4000, 3000, 2000, 1000].map((bp, i) => ({
      label: String.fromCharCode(65 + i), shares: 0, cost: 0, shown: bp / 10000, bp
    })), trades: []
  }
}

export function makeDemo(): Market {
  const terms = { fee: 200, depth: 2_000_000 }
  const labels = ['低于 20°C', '20–25°C', '高于 25°C']
  const final = normalize([0.58, 0.32, 0.10].map(v => Math.exp(Math.round(Math.log(v) * terms.depth) / terms.depth)))
  const bp = displayBp(final)
  const trades: Trade[] = []
  // Generate a consistent synthetic tape backwards from a known terminal state.
  const fills = [
    [1, 36000], [0, -110000], [2, 115000], [0, -90000], [1, 120000], [2, 510000],
    [1, -60000], [0, 146000], [0, 5000], [2, -140000], [0, 100000], [1, 42000],
    [2, -120000], [0, 45000], [2, -160000], [1, 35000], [0, 72000], [0, 60000],
    [2, -55000], [0, 9000], [0, 48000], [2, 30000], [2, -20300], [0, 6760]
  ]
  let p = final
  for (let j = fills.length - 1; j >= 0; j--) {
    const [leg, size] = fills[j]
    const shown = displayed(displayBp(p)[leg])
    p = move(p, leg, -size, terms.depth)
    const amount = Math.abs(quote(p, leg, size, terms).cash)
    const iso = new Date(Date.UTC(2026, 0, 1, 8, Math.round(j * 1440 / 23))).toISOString()
    trades.unshift({ leg, size, shown, amount, self: false, time: iso.slice(5, 16).replace('-', '/').replace('T', ' ') })
  }
  return {
    ...terms, id: 'demo', version: 1, currency: 'tokens', at: Date.UTC(2026, 0, 2, 8),
    title: '本周观测站的最高气温会落在哪个区间？', status: '进行中', closes: '01/08 00:00',
    rules: '合成样本。最高气温恰为 20°C 或 25°C 时归入中间档。',
    options: labels.map((label, i) => ({ label, shares: [12000, 0, 8000][i], cost: [5900, 0, 950][i],
      bp: bp[i], shown: displayed(bp[i]) })), trades
  }
}
