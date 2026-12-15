import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import type { Quote } from './lmsr.ts'
import { curve, leadEntry, peakQuote, portfolio, purchase, ranking, respond, settle, strongestOther } from './ranking.ts'
import { RankCurve } from './RankCurve.tsx'
import type { Market } from './market.ts'
import type { Data } from './ui.tsx'
import { Amount, attempt, Dot, fmt, pct, signed, Stat, Switch } from './ui.tsx'

interface Props extends Data {
  active: boolean
  example?: boolean
  onCosts: () => void
}

function leaders(m: Market, state: ReturnType<typeof settle>, showLead = false) {
  if (state.first === null) return '并列待裁决'
  return m.options[state.first].label + (showLead ? ' 领先' : '') + ' · ' + pct(state.p[state.first], 2)
}

function Risks({ m, q, onCosts }: { m: Market; q: Quote; onCosts: () => void }) {
  const { basis, outcomes, floor, ceiling } = portfolio(m, q)
  return <details className="rank-risk">
    <summary>组合结算<span className="num">{basis === null ? '待补成本' : '最差 ' + signed(floor)}</span></summary>
    {basis === null ? <>
      <p>缺少持仓成本。以下仅列兑付减去本笔实扣。</p>
      <button className="link small" onClick={onCosts}>去对冲页补成本 <ArrowRight size={14} /></button>
    </> : <Stat label="原持仓剩余成本">{fmt(basis)}</Stat>}
    {m.options.map((o,i) => <Stat key={i} label={o.label + ' 胜出'}>{signed(outcomes[i])}</Stat>)}
    {basis !== null && <>
      <Stat label="最大亏损">{fmt(Math.max(0, -floor))}</Stat>
      <Stat label="最好损益">{signed(ceiling)}</Stat>
    </>}
  </details>
}

function Response({ m, q, other, select, budget, update }: {
  m: Market; q: Quote; other: number | null; select: (i: number | null) => void
  budget: string; update: (value: string) => void
}) {
  const rival = other ?? strongestOther(q.after, q.leg)
  const min = leadEntry(q.after, rival, m)
  const amounts = new Set([0, 100, 500, 2000, 10000])
  if (budget) amounts.add(Number(budget))
  if (min) amounts.add(min.cost)
  const rows = [...amounts].sort((a,b) => a - b).map(n => ({
    n, ...attempt(() => respond(q, rival, n, m))
  }))
  const current = budget === '' ? null : rows.find(x => x.n === Number(budget))
  const next = current?.value
  return <section className="rank-response">
    <div className="section-title"><h2>其他人追加</h2>
      <span>{min ? min.size ? '反超约需 ' + fmt(min.cost) : '已领先' : '门槛未知'}</span>
    </div>
    <div className="pair">
      <label className="field">追加选项<select value={other ?? ''} onChange={e => select(e.target.value === '' ? null : Number(e.target.value))}>
        <option value="">自动 · {m.options[strongestOther(q.after, q.leg)].label}</option>
        {m.options.map((o,i) => i !== q.leg && <option key={i} value={i}>{o.label}</option>)}
      </select></label>
      <Amount label="追加预算" value={budget} change={update}/>
    </div>
    {!next ? <p className="notice" role="status">{current?.error ?? '请输入追加预算，填 0 表示无人追加'}</p> :
      <div className="rank-reply" aria-live="polite">
        <Stat label={next.first === null ? '最终排名' : '最终领先'}>{leaders(m, next)}</Stat>
        <Stat label="我的本笔损益"><b className={next.pnl !== null && next.pnl < 0 ? 'loss' : ''}>{next.pnl === null ? '待裁决' : signed(next.pnl)}</b></Stat>
      </div>}
    <details><summary>不同追加金额</summary>
      <div className="rank-comparison headings"><span>追加预算</span><span>所选概率</span><span>领先项</span><span>本笔损益</span></div>
      {rows.map(({ n, value, error }) => <div className="rank-comparison" key={n}>
        <span className="num">{fmt(n)}</span>
        {value ? <>
          <span className="num">{pct(value.p[q.leg], 2)}</span>
          <span>{value.first === null ? '并列' : m.options[value.first].label}</span>
          <span className="num">{value.pnl === null ? '—' : signed(value.pnl)}</span>
        </> : <span className="unavailable">{error}</span>}
      </div>)}
    </details>
  </section>
}

export function Ranking({ m, model, active, example, onCosts }: Props) {
  const { p } = model
  const [leg, setLeg] = useState(() => example ? 3 : strongestOther(p, ranking(p).first ?? 0))
  const [mode, setMode] = useState(example ? 1 : 0)
  const [inputs, setInputs] = useState(['10000','14000'])
  const [other, setOther] = useState<number | null>(null)
  const [budget, setBudget] = useState('100')
  if (!active) return null

  const entries = p.map((_, i) => leadEntry(p, i, m))
  const entry = entries[leg]
  const chosen = m.options[leg].label
  const { value:q, error } = attempt(() => {
    if (inputs[mode] === '') throw new Error('请输入模拟金额或份数')
    return purchase(p, leg, Number(inputs[mode]), mode === 0 ? 'budget' : 'shares', m)
  })
  const result = q && settle(q)
  const peak = peakQuote(p, leg, m)
  const points = q ? curve(p, leg, m, q, entry, peak) : []

  function choose(size: number) {
    setMode(1)
    setInputs([inputs[0], String(size)])
  }

  return <section className="rank">
    {!example && <p className="rank-assumption">本页假设截止时隐含概率最高的选项获胜</p>}
    <div className="section-title"><h2>领先门槛</h2><span>点选一项试算</span></div>
    <div className="rank-line headings"><span>选项</span><span>当前</span><span>所需份数</span><span>含费成本</span></div>
    <div className="rank-grid" role="group" aria-label="选择排名试算选项">
      {m.options.map((o, i) => {
        const item = entries[i]
        return <button key={i} aria-pressed={i === leg} className="rank-line"
          onClick={() => { if (i !== leg) { setLeg(i); setOther(null) } }}>
          <span className="label"><Dot index={i}/><span title={o.label}>{o.label}</span></span>
          <span className="num">{p[i] > 0 && p[i] < .0005 ? '<0.1%' : pct(p[i])}</span>
          {item && item.size > 0 ? <>
            <span className="num">{fmt(item.size)}</span><span className="num">{fmt(item.cost)}</span>
          </> : <span className="rank-note">{item ? '已领先' : '无法估算'}</span>}
        </button>
      })}
    </div>

    <div className="section-title"><h2>模拟买入 · {chosen}</h2>
      {entry && entry.size > 0 && <button className="link small" onClick={() => choose(entry.size)}>带入门槛</button>}
    </div>
    <div className="rank-order">
      <Switch choices={['按预算','按份数']} selected={mode} onChange={setMode}/>
      <Amount label={mode ? '排名模拟份数' : '排名模拟预算'} value={inputs[mode]}
        change={v => setInputs(inputs.map((s,i) => mode === i ? v : s))}/>
    </div>
    {error && <p className="notice" role="status">{error}</p>}
    {q && result && <>
      <div className={'rank-outcome' + (result.pnl === null || result.pnl < 0 ? ' caution' : '')} aria-live="polite">
        <div className="row"><span>无人追加时</span><strong>{leaders(m, result, true)}</strong></div>
        {result.first !== leg && <div className="row"><span>所选项概率</span><strong>{pct(q.after[leg], 2)}</strong></div>}
        <div className="row"><span>本笔损益</span><b className="num">{result.pnl === null ? '—' : signed(result.pnl)}</b></div>
        <small>{fmt(q.size)} 份 · 实扣 {fmt(Math.abs(q.cash))} · 含手续费 {fmt(q.fee)}</small>
      </div>
      <Response m={m} q={q} other={other} select={setOther} budget={budget} update={setBudget}/>
      <RankCurve points={points} current={q.size} peak={peak} choose={choose}/>
      <Risks m={m} q={q} onCosts={onCosts}/>
    </>}
    <details><summary>盘规与计算说明</summary>
      <p>{m.rules || '页面没有提供文字盘规。'}</p>
      <p>仅用于按截止时 LMSR 隐含概率排名的假设。普通事件盘仍按各自的裁决依据结算。使用未再舍入的模型概率，接近并列时页面读数可能不足以判断先后。并列时不指定赢家。</p>
      <p>领先门槛按一笔买入、严格超过其他各项计算，含手续费与最低实扣。已领先的选项无需加仓。追加预算只模拟另一人随后买入一项，自动选取其余选项中概率最高的一项。各行独立计算。</p>
      <p>曲线横轴为本笔含费实扣，假设之后无人交易。独占第一每份兑付 1 token，其余为零。收益率为本笔损益除以实扣。峰值按连续模型估算，附近的整数报价可能并列。未计历史已实现损益、分成、限额、插单或作废退款。</p>
    </details>
  </section>
}
