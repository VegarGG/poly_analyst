import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { comparePlan, flowBounds } from './lmsr.ts'
import { exitTarget } from './hedging.ts'
import { times } from './paper.ts'
import { attempt, color, Dot, fmt, pct } from './ui.tsx'
import type { Data } from './ui.tsx'

const time = (stamp: number) => new Date(stamp).toISOString().slice(11, 16)
function Chart({ m, model }: Data) {
  const [focus, setFocus] = useState<number | null>(null)
  const series = model.series.slice(-m.trades.length)
  const clock = attempt(() => times(m)).value
  if (model.kind === 'rounded' || !clock || !series.length) return null
  const first = clock[0], last = clock.at(-1)!
  const span = last - first
  const x = (j: number) => 2 + 303 * (span ? (clock[j] - first) / span : (j + 1) / clock.length)
  const top = series.some(v => Math.max(...v) > .8) ? 1 : .8
  const y = (p: number) => 162 - 146 * p / top
  const active = focus ?? series.length - 1
  const labels = series[active].map((p, i) => ({ i, p, y: y(p) })).sort((a, b) => b.p - a.p)
  for (let j = 1; j < labels.length; j++) labels[j].y = Math.max(labels[j].y, labels[j - 1].y + 15)
  for (let j = labels.length - 1; j >= 0; j--) labels[j].y = Math.min(labels[j].y, j === labels.length - 1 ? 162 : labels[j + 1].y - 15)
  const steps = Math.round(top * 5)
  const ticks = span >= 6 * 3600000 && span <= 86400000 ? 6 : span ? 3 : 0
  return <>
    <div className="section-title"><h2>隐含概率</h2><span>{focus === null ? '最近 ' + series.length + ' 笔' : m.trades[active].time}</span></div>
    <svg className="chart" viewBox="0 0 376 193" tabIndex={0} role="slider" aria-label="成交后概率，使用方向键查看"
      aria-valuemin={1} aria-valuemax={series.length} aria-valuenow={active + 1}
      aria-valuetext={m.trades[active].time + ' ' + series[active].map((v,i) => m.options[i].label + pct(v)).join(' ')}
      onKeyDown={e => {
        if (e.key === 'ArrowLeft') setFocus(Math.max(0, active - 1))
        if (e.key === 'ArrowRight') setFocus(Math.min(active + 1, series.length - 1))
        if (e.key === 'Escape') setFocus(null)
      }} onPointerMove={e => {
        const r = e.currentTarget.getBoundingClientRect()
        const cursor = (e.clientX - r.left) / r.width * 376
        setFocus(series.reduce((best, _, j) => Math.abs(x(j) - cursor) <= Math.abs(x(best) - cursor) ? j : best, 0))
      }} onPointerLeave={() => setFocus(null)} onBlur={() => setFocus(null)}>
      {Array.from({ length: steps + 1 }, (_, j) => <g key={j}>
        <line x1={0} x2={342} y1={y(j / 5)} y2={y(j / 5)} stroke="#d9dcda" strokeDasharray="4 3" />
        <text x={375} y={y(j / 5) + 3} textAnchor="end">{j * 20}%</text>
      </g>)}
      {Array.from({ length: ticks + 1 }, (_, j) => {
        const frac = j / (ticks || 1)
        const when = first + span * frac
        return <text className="axis" key={j} x={12 + frac * 318} y={183} textAnchor="middle">
          {span > 86400000 ? new Date(when).toISOString().slice(5, 10).replace('-', '/') :
            (j !== 0 && j !== ticks && time(when) === '00:00' ? '次日 ' : '') + time(when)}
        </text>
      })}
      {focus !== null && <line x1={x(active)} x2={x(active)} y1="7" y2="162" stroke="#969d99" strokeDasharray="3 3" />}
      {labels.map(({ p, i, y: ty }) => <g key={i}>
        <path d={series.map((row, j) => (j ? 'H' + x(j) + 'V' : 'M' + x(0) + ' ') + y(row[i])).join(' ')}
          fill="none" stroke={color(i)} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={x(active)} cy={y(p)} r="4.3" stroke="var(--paper)" strokeWidth="1.6" fill={color(i)} />
        <text x="339" y={ty + 3} textAnchor="end" style={{ fill: color(i) }} className="chart-pct">{pct(p, 0)}</text>
      </g>)}
    </svg>
  </>
}

export function Overview({ m, model, hedge }: Data & { hedge: () => void }) {
  const [all, setAll] = useState(false)
  const held = m.options.map(o => o.shares)
  const target = exitTarget(model.p, m)
  const partial = target.some(Boolean)
  const close = attempt(() => comparePlan(model.p, m, held, target, 0, 0))
  const range = close.value && flowBounds(model.states, m, close.value)
  return <>
    <Chart key={m.at} m={m} model={model} />
    <table className="positions">
      <thead><tr><th>选项</th><th>概率</th><th>持仓（份）</th></tr></thead>
      <tbody>{m.options.map((o, i) => <tr key={o.label}>
        <td><span className="label"><Dot index={i} />{o.label}</span></td>
        <td className="num">{pct(o.shown)}</td><td className="num">{fmt(o.shares)}</td>
      </tr>)}</tbody>
    </table>
    <button className="summary" onClick={hedge}>
      <span><span className="summary-title">{partial ? '可平部分预计净收' : '预计全部平仓'}</span>
        <span className="sum-value"><b className="num">{close.value ? fmt(close.value.flow) : '—'}</b> tokens</span></span>
      <span className="link">对冲分析 <ChevronRight size={17} strokeWidth={3} /></span>
    </button>
    {range && range.failed > 0 ? <p className="notice">部分相容状态无法按相同步骤平仓。</p> :
      range && range.min !== range.max && <p className="hint">同一顺序下，估算净收 {fmt(range.min)} 至 {fmt(range.max)} tokens。</p>}
    {close.error && <p className="hint">{close.error}</p>}
    <div className="section-title"><h2>最近成交</h2>
      {m.trades.length > 2 && <button className="link small" aria-expanded={all} onClick={() => setAll(!all)}>{all ? '收起' : '展开全部'}</button>}
    </div>
    {!m.trades.length && <p className="hint">暂无成交</p>}
    <ul className="feed">{m.trades.slice(all ? 0 : -2).reverse().map((t, j) =>
      <li key={j}><div className="trade">
        <time className="num" title={t.time}>{t.time.slice(-5)}</time>
        <span className={'side ' + (t.size < 0 ? 'sell' : '')}>{t.size < 0 ? '卖出' : '买入'}</span>
        <span>{m.options[t.leg].label}</span>
        <span className="right"><span className="num">{fmt(t.amount)}</span> tokens</span>
      </div>
      {all && <div className="hint row"><span>{t.time.slice(0,5)} · {fmt(Math.abs(t.size))} 份 · {pct(t.shown)}</span>
        <span>{t.self === null ? '身份未知' : t.self ? '本人' : '其他人'}</span></div>}</li>
    )}</ul>
    {m.id !== 'demo' && <details><summary>盘规与估算依据</summary>
      <p>{m.rules}</p><p>页面截止时间 {m.closes}</p>
      {model.kind === 'rounded' && <p>使用页面显示的概率粗估，无逐笔校准。</p>}
      {model.kind === 'fitted' && <p>使用连续区间估算，未穷举整数状态。</p>}
      <p>图线按可见成交倒推，同分钟按列表顺序。全平逐笔计费、更新价格，未检验池中可售量和服务端限额。</p>
      {model.candidates > 0 && <p>成交与显示可匹配 {fmt(model.candidates)} 组整数份额差，使用最接近可行区域中心的一组。</p>}
    </details>}
  </>
}
