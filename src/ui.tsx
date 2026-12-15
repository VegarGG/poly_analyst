import { useId } from 'react'
import type { ReactNode } from 'react'
import type { Market } from './market.ts'
import type { Estimate } from './fit.ts'

export type Data = { m: Market; model: Estimate }
export const colors = ['#086b63', '#326ef5', '#a98017', '#a14e89', '#c65732', '#604fb8']
export const color = (i: number) => colors[i] ?? 'hsl(' + (i * 137.5 % 360) + ' 55% 39%)'
export const fmt = (n: number) => n.toLocaleString('en-US')
export const signed = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '') + fmt(Math.abs(n))
export const pct = (p: number, d = 1) => (p * 100).toFixed(d) + '%'
export const stamp = (at: number) => new Date(at).toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
export const errorText = (e: unknown) => e instanceof Error ? e.message : '未能完成计算'
export function attempt<T>(fn: () => T) {
  try { return { value: fn() } } catch (e) { return { error: errorText(e) } }
}
export function Dot({ index }: { index: number }) {
  return <span className="dot" style={{ backgroundColor: color(index) }} />
}
export function Amount({ value, label, change, placeholder }: {
  value: string; label: string; change: (s: string) => void; placeholder?: string
}) {
  const id = useId()
  return <label className="field" htmlFor={id}>
    <span>{label}</span>
    <input id={id} inputMode="numeric" autoComplete="off" placeholder={placeholder}
      value={value} onChange={e => {
        const text = e.target.value.replace(/[,，\s]/g, '')
        if (/^\d{0,12}$/.test(text)) change(text)
      }} />
  </label>
}
export function Stat({ label, children, strong = false }: { label: string; children: ReactNode; strong?: boolean }) {
  return <div className={'stat ' + (strong ? 'strong' : '')}><span>{label}</span><span className="num">{children}</span></div>
}
export function Switch({ choices, selected, onChange }: { choices: string[]; selected: number; onChange: (i: number) => void }) {
  return <div className="switch">{choices.map((v, i) =>
    <button type="button" key={v} aria-pressed={selected === i} onClick={() => onChange(i)}>{v}</button>)}</div>
}
export function LegSelect({ m, value, onChange }: { m: Market; value: number; onChange: (i: number) => void }) {
  return <label className="field">选项<select value={value} onChange={e => onChange(Number(e.target.value))}>
    {m.options.map((o, i) => <option key={i} value={i}>{o.label} · {pct(o.shown)}</option>)}
  </select></label>
}
