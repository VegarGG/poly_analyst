import { useState } from 'react'
import { comparePlan, flowBounds } from './lmsr.ts'
import { LIMIT, requireValue } from './market.ts'
import { Amount, attempt, fmt, signed, Stat } from './ui.tsx'
import type { Data } from './ui.tsx'

export function Hedge({ m, model, costs, update }: Data & { costs: string[]; update: (s: string[]) => void }) {
  const held = m.options.map(o => o.shares)
  const [cap, setCap] = useState('100000')
  const [equal, setEqual] = useState(String(held.find(x => x > 0) ?? 10000))
  const [target, setTarget] = useState(held.map(String))
  const complete = costs.every(x => x !== '' && Number(x) <= LIMIT)
  const basis = complete ? costs.reduce((a, b) => a + Number(b), 0) : 0
  const scenarios = [
    { name: '维持持仓', target: held.map(String) },
    { name: '全部平仓', target: held.map(() => '0') },
    { name: '各项等份', target: held.map(() => equal) },
    { name: '自定义', target }
  ].map(s => ({ ...s, ...attempt(() => {
    requireValue(s.target.every(x => x !== '' && Number(x) <= LIMIT), '请补全目标份数')
    requireValue(cap !== '' && Number(cap) <= LIMIT, '请填写垫款上限')
    return comparePlan(model.p, m, held, s.target.map(Number), basis, Number(cap))
  }) }))
  const bounds = scenarios.map(s => s.value && flowBounds(model.states, m, s.value, Number(cap)))
  return <section>
    <div className="section-title"><h2>持仓与目标</h2><button className="link small" onClick={() => setTarget(held.map(String))}>重置目标</button></div>
    <div className="inputs-grid headings"><span>选项 / 现有份数</span><span>剩余成本</span><span>目标份数</span></div>
    {m.options.map((o, i) => <div className="inputs-grid" key={i}>
      <div>{o.label}<small className="num">{fmt(o.shares)}</small></div>
      {o.shares ? <Amount label={o.label + ' 剩余成本'} value={costs[i]} placeholder="未知"
        change={x => update(costs.map((v,j) => i === j ? x : v))} /> : <span className="num">0</span>}
      <Amount label={o.label + ' 目标份数'} value={target[i]} change={x => setTarget(target.map((v,j) => i === j ? x : v))} />
    </div>)}
    {!complete && <p className="notice">请补齐每项的剩余持仓成本。下方暂列现金变化加兑付，尚未扣除任何历史成本。</p>}
    <div className="pair">
      <Amount label="峰值垫款上限" value={cap} change={setCap} />
      <Amount label="等份方案每项份数" value={equal} change={setEqual} />
    </div>
    <div className="section-title"><h2>正常结算</h2><span>{complete ? '已扣成本 ' + fmt(basis) : '未扣成本'}</span></div>
    <p className="hint">所有金额均为 tokens。点开方案查看逐笔顺序、各结果及中断风险。</p>
    <div className="planline headings"><span>方案</span><span>现金变化</span><span>{complete ? '最差损益' : '最差净流入'}</span></div>
    {scenarios.map(({ name, value, error }, i) => <details className="plan" key={name}>
      <summary><span className="planline"><span>{name}</span>
        <span className="num">{value ? signed(value.flow) : '—'}</span>
        <span className="num">{value ? signed(value.floor) : '不可行'}</span></span></summary>
      {error && <p className="notice">{error}</p>}
      {value && <div className="detail">
        {bounds[i] && (bounds[i].failed > 0 ? <p className="notice">其中 {bounds[i].failed} 组状态无法完成此方案。</p> :
          <Stat label="同顺序现金变化范围">{signed(bounds[i].min)} 至 {signed(bounds[i].max)}</Stat>)}
        <Stat label="峰值垫款">{fmt(value.peak)}</Stat>
        <Stat label="交易手续费合计">{fmt(value.steps.reduce((s, q) => s + q.fee, 0))}</Stat>
        {value.steps.map((q, j) => <Stat key={j} label={(j + 1) + '. ' + (q.size > 0 ? '买入 ' : '卖出 ') + m.options[q.leg].label + ' ' + fmt(Math.abs(q.size)) + ' 份'}>{signed(q.cash)}</Stat>)}
        {value.interrupted !== null && <Stat label={complete ? '只完成首笔的最差损益' : '只完成首笔的最差净流入'} strong>{signed(value.interrupted)}</Stat>}
        {value.outcomes.map((v, i) => <Stat key={i} label={m.options[i].label + ' 胜出'}>{signed(v)}</Stat>)}
      </div>}
    </details>)}
    <p className="hint">假设唯一胜项每份兑付 1，逐笔重算。最多五项变动时枚举顺序，优先最差结果，再选较低垫款。超过五项按卖出优先固定排序。未计以往已实现损益。</p>
    <p className="hint">作废退款、提前封盘和他人插单可能改变结果。垫款上限是模拟约束，不读取账户余额。每完成一笔都需重新读取。</p>
  </section>
}
