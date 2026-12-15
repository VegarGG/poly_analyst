export interface Option {
  label: string
  shown: number    // displayed probability, as a fraction
  bp: number | null // width of the visible probability bar, in basis points
  shares: number
  cost: number | null
}
export interface Trade {
  time: string     // local MM/DD HH:mm, oldest to newest, includes duplicates
  leg: number
  size: number     // positive purchase, negative sale
  amount: number   // positive cash magnitude after fees
  shown: number
  self: boolean | null
}
export interface Market {
  version: 1
  id: string
  at: number
  title: string
  status: string
  closes: string
  rules: string
  depth: number
  fee: number       // basis points
  currency: 'tokens'
  options: Option[]
  trades: Trade[]
}
export type Terms = Pick<Market, 'depth' | 'fee'>
export const LIMIT = 100_000_000_000
export const idPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
export function requireValue(test: unknown, message: string): asserts test {
  if (!test) throw new Error(message)
}
function record(x: unknown): Record<string, unknown> {
  requireValue(x && typeof x === 'object' && !Array.isArray(x), '快照格式错误')
  return x as Record<string, unknown>
}
function str(x: unknown, max = 160, empty = false) {
  requireValue(typeof x === 'string' && (empty || x.trim()) && x.length <= max, '文字字段缺失或过长')
  return x.trim()
}
function int(x: unknown, min = 0, max = LIMIT) {
  requireValue(typeof x === 'number' && Number.isSafeInteger(x) && x >= min && x <= max, '无效的金额、费率或份数')
  return x
}
function prob(x: unknown) {
  requireValue(typeof x === 'number' && x >= 0 && x <= 1, '概率超出范围')
  return x
}
function items(x: unknown, min: number, max: number) {
  requireValue(Array.isArray(x) && x.length >= min && x.length <= max, '选项或成交列表不完整，支持 2 至 16 项、最多 60 笔成交')
  return x.map(record)
}
export function validate(input: unknown): Market {
  const m = record(input)
  const id = str(m.id)
  requireValue(m.version === 1 && m.currency === 'tokens' && (id === 'demo' || idPattern.test(id)), '仅支持本扩展导出的 tokens 快照')
  const options = items(m.options, 2, 16).map(o => {
    const shares = int(o.shares)
    const cost = o.cost === null ? null : int(o.cost)
    requireValue(shares > 0 || cost === 0, '空仓成本应为零')
    const shown = prob(o.shown)
    const bp = o.bp === null ? null : int(o.bp, 0, 10000)
    requireValue(bp === null || Math.abs(shown - bp / 10000) <= 0.000501, '概率和柱状图不一致，请重新读取')
    return { label: str(o.label), shown, bp, shares, cost }
  })
  requireValue(new Set(options.map(o => o.label)).size === options.length, '选项同名，无法关联成交')
  requireValue(Math.abs(options.reduce((sum, o) => sum + o.shown, 0) - 1) <= options.length * 0.000501, '概率合计不符，请重新读取')
  if (options.every(o => o.bp !== null)) {
    requireValue(options.reduce((s, o) => s + o.bp!, 0) === 10000, '概率条合计不符，页面可能刚发生变化')
  }
  const trades = items(m.trades, 0, 60).map(t => {
    const time = str(t.time, 20).replace(/\s+/g, ' ')
    requireValue(/^(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01]) ([01]\d|2[0-3]):[0-5]\d$/.test(time), '无法识别成交时间')
    const size = int(t.size, -LIMIT)
    requireValue(size && (typeof t.self === 'boolean' || t.self === null), '成交字段缺失')
    return { time, leg: int(t.leg, 0, options.length - 1), size, amount: int(t.amount, 1), shown: prob(t.shown), self: t.self }
  })
  const status = str(m.status)
  requireValue(status === '进行中', '只分析进行中的盘口')
  return {
    version: 1, currency: 'tokens', id, at: int(m.at, 1, 8.64e15), status,
    title: str(m.title, 500), rules: str(m.rules, 12000, true), closes: str(m.closes, 60),
    depth: int(m.depth, 1), fee: int(m.fee, 0, 9999), options, trades
  }
}

const clean = (v: unknown) => str(v, 512).replace(/[,，\s]/g, '')
function percent(v: unknown) {
  const match = /^(\d+(?:\.\d+)?)%$/.exec(clean(v))
  requireValue(match, '未能识别百分比')
  return Number(match[1]) / 100
}
export function parsePage(raw: unknown): Market {
  const r = record(raw)
  requireValue(r.live === true && r.status === '进行中' && r.feed, '请确认已登录，且进入进行中的盘口详情页并等待加载完成')
  const depth = /^(\d+)tokens$/i.exec(clean(r.depth))
  requireValue(depth, '仅支持 tokens 盘，无法读取深度或币种')
  const options = items(r.options, 2, 16).map(o => {
    const label = str(o.label)
    const holding = o.holding ? /^持有(\d+)份/.exec(clean(o.holding)) : null
    requireValue(!o.holding || holding, '无法识别持仓份数')
    const shares = Number(holding?.[1] ?? 0)
    const position = o.position ? /持有(\d+)份·成本(\d+)tokens/i.exec(clean(o.position)) : null
    requireValue(!position || Number(position[1]) === shares, '持仓发生了变化，请重新读取')
    return { label, shares, cost: shares ? (position ? Number(position[2]) : null) : 0,
      shown: percent(o.pct), bp: o.bar ? Math.round(percent(o.bar) * 10000) : null }
  })
  const trades = items(r.trades, 0, 60).map(t => {
    const leg = options.findIndex(o => o.label === t.label)
    const data = /^(\d+)份·(\d+)tokens成后胜率(\d+(?:\.\d+)?%)$/i.exec(clean(t.text))
    requireValue(leg >= 0 && (t.side === '买入' || t.side === '平仓') && data, '成交列表格式变化，请核对页面')
    return { leg, size: Number(data[1]) * (t.side === '买入' ? 1 : -1), amount: Number(data[2]),
      self: t.self, time: t.time, shown: percent(data[3]) }
  })
  return validate({ ...r, version: 1, currency: 'tokens', depth: Number(depth[1]), fee: Math.round(percent(r.fee) * 10000), options, trades })
}

export function sameTerms(a: Market, b: Market) {
  return a.id === b.id && a.title === b.title && a.closes === b.closes && a.rules === b.rules &&
    a.depth === b.depth && a.fee === b.fee && a.options.length === b.options.length &&
    a.options.every((o, i) => o.label === b.options[i].label)
}

// A run of identical-looking orders is ambiguous. Never deduplicate by minute.
export function overlap(a: Market, b: Market) {
  if (!sameTerms(a, b) || a.at > b.at) return 0
  const hits: number[] = []
  const end = Math.min(a.trades.length, b.trades.length)
  for (let k = 2; k <= end; k++) {
    if (a.trades.slice(-k).every((t, i) => {
      const v = b.trades[i]
      return t.leg === v.leg && t.time === v.time && t.size === v.size &&
        t.amount === v.amount && t.shown === v.shown && t.self === v.self
    })) hits.push(k)
  }
  return hits.length === 1 ? hits[0] : 0
}
