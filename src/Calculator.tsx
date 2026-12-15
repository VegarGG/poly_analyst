import { useState } from 'react'
import { breakEven, byBudget, feasible, quote } from './lmsr.ts'
import { requireValue } from './market.ts'
import { Amount, attempt, fmt, LegSelect, pct, Stat, Switch } from './ui.tsx'
import type { Data } from './ui.tsx'

export function Calculator({ m, model }: Data) {
  const [leg, select] = useState(0)
  const [mode, setMode] = useState(0)
  const [inputs, update] = useState(['10000', '10000', ''])
  const o = m.options[leg]
  const set = (s: string) => update(inputs.map((old, i) => mode === i ? s : old))
  const { value, error } = attempt(() => {
    const x = Number(inputs[mode])
    requireValue(x > 0, '请输入正整数')
    requireValue(mode !== 2 || x <= o.shares, o.shares ? '份数超过当前持仓' : '本项没有可平持仓')
    const q = mode === 0 ? byBudget(model.p, leg, x, m) : quote(model.p, leg, mode === 2 ? -x : x, m)
    requireValue(feasible(q), mode === 2 ? '净收不足 1 token' : '买入实扣需至少 100 且低于兑付额')
    const even = q.size > 0 ? breakEven(q, m) : null
    const back = q.size > 0 ? quote(q.after, leg, -q.size, m).cash : 0
    return { q, even, back }
  })
  const q = value?.q
  return <section>
    <Switch choices={['按预算买', '按份数买', '卖出试算']} selected={mode} onChange={setMode} />
    <LegSelect m={m} value={leg} onChange={select} />
    <Amount label={['预算（tokens）', '买入份数', '卖出份数'][mode]} value={inputs[mode]} change={set} />
    {mode === 2 && <div className="row"><small>持有 {fmt(o.shares)} 份</small><div className="row">
      {[0.25, 0.5, 1].map(f => <button className="link small" key={f} onClick={() => set(String(Math.floor(o.shares * f)))}>{pct(f, 0)}</button>)}
    </div></div>}
    {error && <p className="notice" role="status">{error}</p>}
    {q && value && <div aria-live="polite">
      <div className="summary"><span><span className="summary-title"><span>{mode === 2 ? '预计净收' : '预计实扣'}</span> · 自动试算</span>
        <span className="sum-value"><b className="num">{fmt(Math.abs(q.cash))}</b> tokens</span></span>
        <strong>{fmt(Math.abs(q.size))} 份</strong>
      </div>
      <Stat label="手续费">{fmt(q.fee)}</Stat>
      <Stat label="含费均价">{(Math.abs(q.cash / q.size)).toFixed(5)}</Stat>
      <Stat label="边际概率">{pct(model.p[leg], 2)} → {pct(q.after[leg], 2)}</Stat>
      <Stat label={mode === 0 ? '最低份数（保护 2%）' : mode === 1 ? '最高实扣（保护 2%）' : '最低净收（保护 2%）'}>
        {fmt(mode === 0 ? Math.max(1, Math.floor(q.size * .98)) : mode === 1 ? Math.ceil(-q.cash * 1.02) : Math.floor(q.cash * .98))}
      </Stat>
      {value.even && <>
        <h2>回本条件</h2>
        <Stat label="正常结算所需胜率">{pct(value.even.settlement, 2)}</Stat>
        <Stat label="平仓前所需边际概率">{value.even.exit === null ? '无法回本' : pct(value.even.exit, 2)}</Stat>
        <Stat label="立即原量平仓净收">{fmt(value.back)}</Stat>
        <Stat label="往返损耗" strong>{fmt(-q.cash - value.back)} tokens</Stat>
      </>}
      {q.size < 0 && <Stat label="相对分摊成本的损益">{o.cost === null ? '成本未知' : '约 ' + fmt(q.cash - Math.round(-q.size * o.cost / o.shares))}</Stat>}
    </div>}
    <p className="hint">含逐笔取整和自身价格冲击。滑点保护是成交边界，未另扣费用。最高实扣尚未按余额截断。可售量、限额和插队交易需在网页核对。</p>
  </section>
}
