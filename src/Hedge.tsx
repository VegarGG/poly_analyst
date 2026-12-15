import { useState } from 'react'
import { Search } from 'lucide-react'
import { comparePlan, flowBounds } from './lmsr.ts'
import type { Plan } from './lmsr.ts'
import { exitTarget, inventory, searchHedges } from './hedging.ts'
import { LIMIT, requireValue } from './market.ts'
import { Amount, attempt, fmt, signed, Stat } from './ui.tsx'
import type { Data } from './ui.tsx'

function PlanDetail({ m, model, plan, cap, complete }: Data & { plan: Plan; cap: number; complete: boolean }) {
  const bounds = flowBounds(model.states, m, plan, cap)
  return <div className="detail">
    {bounds && (bounds.failed > 0 ? <p className="notice">其中 {bounds.failed} 组状态无法完成此方案。</p> :
      <Stat label="同顺序现金变化范围">{signed(bounds.min)} 至 {signed(bounds.max)}</Stat>)}
    <Stat label="峰值垫款">{fmt(plan.peak)}</Stat>
    <Stat label="交易手续费合计">{fmt(plan.steps.reduce((s, q) => s + q.fee, 0))}</Stat>
    {plan.steps.map((q, j) => <Stat key={j} label={(j + 1) + '. ' + (q.size > 0 ? '买入 ' : '卖出 ') + m.options[q.leg].label + ' ' + fmt(Math.abs(q.size)) + ' 份'}>{signed(q.cash)}</Stat>)}
    {plan.interrupted !== null && <Stat label={complete ? '只完成首笔的最差损益' : '只完成首笔的最差净流入'} strong>{signed(plan.interrupted)}</Stat>}
    {plan.outcomes.map((v, i) => <Stat key={i} label={m.options[i].label + ' 胜出'}>{signed(v)}</Stat>)}
  </div>
}

interface SearchResult {
  inputs: string
  value?: ReturnType<typeof searchHedges>
  error?: string
}

export function Hedge({ m, model, costs, update }: Data & { costs: string[]; update: (s: string[]) => void }) {
  const held = inventory(m)
  const [cap, setCap] = useState('100000')
  const [equal, setEqual] = useState(String(held.find(x => x > 0) ?? 10000))
  const [target, setTarget] = useState(held.map(String))
  const [search, setSearch] = useState<SearchResult | null>(null)
  const complete = costs.every(valid)
  const basis = complete ? costs.reduce((a, b) => a + Number(b), 0) : 0
  const unchanged = target.every((x, i) => valid(x) && Number(x) === held[i])
  const partial = exitTarget(model.p, m)
  const scenarios = [
    { name: '维持持仓', target: held.map(String) },
    { name: '全部平仓', target: held.map(() => '0') },
    ...(partial.some(Boolean) && partial.some((n,i) => n !== held[i]) ? [{ name: '可平部分', target: partial.map(String) }] : []),
    { name: '各项等份', target: held.map(() => equal) },
    { name: '自定义', target }
  ].map(s => ({ ...s, ...attempt(() => {
    requireValue(s.target.every(valid), '请补全有效的目标份数')
    requireValue(valid(cap), '请填写有效的垫款上限')
    return comparePlan(model.p, m, held, s.target.map(Number), basis, Number(cap))
  }) }))
  const inputs = JSON.stringify([m.at, costs, target, cap, equal])
  const current = search?.inputs === inputs ? search : null
  const found = current?.value
  const measure = complete ? '最差损益' : '最差净流入'

  function valid(x: string) { return x !== '' && Number(x) <= LIMIT }
  function run() {
    setSearch({ inputs, ...attempt(() => {
      requireValue(valid(cap) && valid(equal) && target.every(valid), '请补全目标份数、垫款上限和等份数量')
      return searchHedges(m, model, target.map(Number), Number(equal), basis, Number(cap))
    }) })
  }

  return <section>
    <div className="section-title"><h2>持仓与目标</h2><button className="link small" onClick={() => setTarget(held.map(String))}>重置目标</button></div>
    <div className="inputs-grid headings"><span>选项 / 现有份数</span><span>剩余成本</span><span>目标份数</span></div>
    {m.options.map((o, i) => <div className="inputs-grid" key={i}>
      <div>{o.label}<small className="num">{fmt(o.shares)}</small></div>
      {o.shares ? <Amount label={o.label + ' 剩余成本'} value={costs[i]} placeholder="未知"
        change={x => update(costs.map((v,j) => i === j ? x : v))} /> : <span className="num">0</span>}
      <Amount label={o.label + ' 目标份数'} value={target[i]} change={x => setTarget(target.map((v,j) => i === j ? x : v))} />
    </div>)}
    {!complete && <p className="notice">请补齐有效的剩余成本。当前只比较现金变化和兑付，未扣历史成本。</p>}
    <div className="pair">
      <Amount label="峰值垫款上限" value={cap} change={setCap} />
      <Amount label="等份方案每项份数" value={equal} change={setEqual} />
    </div>

    <button className="primary wide search" onClick={run}><Search size={17} />搜索对冲方案</button>
    <div aria-live="polite">
      {search && !current && <p className="hint">输入或快照已变，请重新搜索。</p>}
      {current?.error && <p className="notice">{current.error}</p>}
      {found && <details className="result" key={inputs}>
        <summary>
          <span>{found.improvement > 0 ? found.best.name : '未找到能改善' + measure + '的方案'}</span>
          <small>比较 {found.total} 组 · {found.count} 组可行{found.improvement > 0 && ' · ' + measure + ' ' + signed(found.best.floor)}</small>
        </summary>
        {found.improvement > 0 && <Stat label="比维持持仓改善" strong>{signed(found.improvement)}</Stat>}
        <PlanDetail m={m} model={model} plan={found.best.plan} cap={Number(cap)} complete={complete} />
      </details>}
    </div>
    <div className="section-title"><h2>自动试算</h2><span aria-live="polite">{complete ? '已扣成本 ' + fmt(basis) : '未扣成本'}</span></div>
    {unchanged && <p className="hint unchanged">目标份数与持仓相同，自定义方案无交易。</p>}
    <div className="planline headings"><span>方案</span><span>现金变化</span><span>{measure}</span></div>
    {scenarios.map(({ name, value, error }) => <details className="plan" key={name}>
      <summary><span className="planline"><span>{name}</span>
        <span className="num">{value ? signed(value.flow) : '—'}</span>
        <span className="num">{value ? signed(value.floor) : '查看原因'}</span></span></summary>
      {error && <p className="notice">{error}</p>}
      {value && <PlanDetail m={m} model={model} plan={value} cap={Number(cap)} complete={complete} />}
    </details>)}
    <details><summary>计算说明</summary>
      <p>金额单位为 tokens。输入后表格自动更新。搜索会另行比较当前目标、等份、单项平仓、可平部分，以及按持仓数量和最大持仓的四分位点增减仓的方案。</p>
      <p>假设唯一胜项每份兑付 1，逐笔计费并重算价格。按正常结算的最差结果排序，优先较低垫款和较少步骤。至多八项变动时按子集比较顺序，更多时按卖出优先的固定顺序。只在候选中比较，不保证全局最优或盈利。</p>
      <p>有多组相容状态时，搜索按同一顺序核对，剔除无法完成的方案，按最低值排名。表格及展开详情按代表状态计算。</p>
      <p>未计以往已实现损益、作废退款、提前封盘、他人插单或服务端限额。垫款上限只用于模拟，不读取账户余额。</p>
    </details>
  </section>
}
