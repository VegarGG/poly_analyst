import { useState } from 'react'
import type { Quote } from './lmsr.ts'
import type { CurvePoint } from './ranking.ts'
import { fmt, pct, signed, Switch } from './ui.tsx'

type Props = { points: CurvePoint[]; current: number; peak: Quote | null; choose: (size: number) => void }

function compact(n: number) {
  const base = Math.abs(n) >= 1e8 ? 1e8 : Math.abs(n) >= 1e4 ? 1e4 : 1
  return Number((n / base).toPrecision(3)).toLocaleString('en-US') + (base === 1e8 ? '亿' : base === 1e4 ? '万' : '')
}

export function RankCurve({ points, current, peak, choose }: Props) {
  const [mode, setMode] = useState(0)
  const [focus, setFocus] = useState<number | null>(null)
  if (points.length < 2) return null
  const key = mode === 0 ? 'pnl' : 'roi'
  const settled = points.filter(pt => pt.size > 0 && pt[key] !== null)
  const values = settled.map(point => point[key]!)
  const bottom = Math.min(...values, 0), top = Math.max(...values, 0)
  const end = points.at(-1)!.cost
  const x = (v: number) => 58 + 298 * v / end
  const y = (v: number) => 136 - 119 * (v - bottom) / (top - bottom || 1)
  const chosen = points.findIndex(point => point.size === current)
  const index = Math.min(points.length - 1, focus ?? (chosen >= 0 ? chosen : 0))
  const point = points[index]
  const value = point.pnl === null ? '待裁决' : !mode ? signed(point.pnl) : point.roi === null ? '—' : pct(point.roi)
  const summary = fmt(point.size) + ' 份 · 实扣 ' + fmt(point.cost) + ' · 概率 ' + pct(point.prob, 2) + ' · ' + value
  const ticks = [bottom, 0, top].filter((v, i, arr) =>
    arr.indexOf(v) === i && (v !== 0 || ![bottom, top].some(z => z !== 0 && Math.abs(y(z) - y(0)) < 15)))
  return <section className="rank-curve">
    <div className="section-title"><h2>本笔回报</h2>
      <Switch choices={['净利润','收益率']} selected={mode} onChange={setMode} />
    </div>
    <div className="rank-readout" title={summary}><span>实扣 {fmt(point.cost)} · 概率 {pct(point.prob, 2)}</span>
      <b className={point.pnl !== null && point.pnl < 0 ? 'loss' : ''}>{value}</b></div>
    <svg className="chart" viewBox="0 0 376 172" tabIndex={0} role="slider"
      aria-label="按实际投入查看回报，左右键切换" aria-valuemin={1} aria-valuemax={points.length}
      aria-valuenow={index + 1} aria-valuetext={summary}
      onKeyDown={e => {
        if (e.key === 'ArrowLeft') setFocus(Math.max(0, index - 1))
        if (e.key === 'ArrowRight') setFocus(Math.min(points.length - 1, index + 1))
        if (e.key === 'Escape') setFocus(null)
      }}
      onPointerMove={e => {
        const rect = e.currentTarget.getBoundingClientRect()
        const px = (e.clientX - rect.left) / rect.width * 376
        setFocus(points.reduce((best, v, j) =>
          Math.abs(x(v.cost) - px) < Math.abs(x(points[best].cost) - px) ? j : best, 0))
      }} onBlur={() => setFocus(null)} onPointerLeave={() => setFocus(null)}>
      {ticks.map(v => <g key={v}>
        <text textAnchor="end" x={51} y={y(v) + 4}>{mode ? compact(100 * v) + '%' : compact(v)}</text>
        <line x1={58} x2={356} y1={y(v)} y2={y(v)} stroke="#bfcac4" strokeDasharray={v ? '4 3' : undefined} />
      </g>)}
      {[0, .5, 1].map(f => <text key={f} x={x(f * end)} y={159}
        textAnchor={f === 1 ? 'end' : f === 0 ? 'start' : 'middle'}>{compact(Math.round(f * end))}</text>)}
      {/* Do not interpolate a profit through a change of winner. */}
      {[false, true].map(win => {
        const line = settled.filter(pt => pt.leading === win)
        if (!line.length) return null
        const color = win ? 'var(--accent)' : 'var(--loss)'
        return <g key={String(win)}>
          <polyline points={line.map(v => [x(v.cost), y(v[key]!)].join(',')).join(' ')}
            fill="none" stroke={color} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={x(line[0].cost)} cy={y(line[0][key]!)} r="2.5" fill={color} />
        </g>
      })}
      <line x1={x(point.cost)} x2={x(point.cost)} y1="8" y2="139" stroke="#727e78" strokeDasharray="3 3" />
      {point[key] !== null && <circle cx={x(point.cost)} cy={y(point[key])} r="5"
        fill={!point.size ? 'var(--muted)' : point.leading ? 'var(--accent)' : 'var(--loss)'}
        stroke="var(--paper)" strokeWidth="1.5"/>}
    </svg>
    {peak && <div className="row rank-peak">
      <small>峰值附近 · 实扣 {fmt(-peak.cash)}，损益 {signed(peak.size + peak.cash)}</small>
      <button className="link small" onClick={() => choose(peak.size)}>带入峰值</button>
    </div>}
  </section>
}
