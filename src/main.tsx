import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Database, ScanLine, ShieldCheck } from 'lucide-react'
import { autoEnabled, capture, grantHint, history, installed, key, persist, readDelay, rememberAuto, watch } from './bridge.ts'
import type { PageRef } from './bridge.ts'
import { makeDemo, makeRankingDemo } from './demo.ts'
import { estimate } from './fit.ts'
import type { Market } from './market.ts'
import { requireValue } from './market.ts'
import { Calculator } from './Calculator.tsx'
import { Hedge } from './Hedge.tsx'
import { Overview } from './Overview.tsx'
import { Records } from './Records.tsx'
import { Ranking } from './Ranking.tsx'
import { errorText, fmt, stamp } from './ui.tsx'
import { fresh, updateQuote } from './session.ts'
import type { Session } from './session.ts'
import './style.css'

const tabs = ['概览', '试算', '对冲', '排名', '记录']
const demo = makeDemo()
const example = makeRankingDemo()
const exampleModel = estimate(example)
const warnings = {
  changed: '页面行情有变化，仍按上次快照试算。可手动读取最新数据。',
  old: '快照已超过 11 分钟，仍可继续试算。请核对最新盘口。',
  away: '页面已切换，自动读取暂停。当前输入已保留，回到盘口后请手动读取。',
  failed: '更新失败，仍按上次快照试算。请手动读取以恢复更新。',
  conflict: '持仓或盘规有变，已保留原快照和输入。使用新数据将重置目标并重新核对成本。'
}

function App() {
  const [view, setView] = useState<Session>(() => fresh(demo, estimate(demo)))
  const { m, model, ref, stale, costs } = view
  const [archive, setArchive] = useState<Market[]>([])
  const [imported, setImported] = useState<Market[]>([])
  const [page, setPage] = useState(0)
  const [sampleRevision, setSampleRevision] = useState<number | null>(null)
  const sample = page === 3 && (m === demo || sampleRevision === view.revision)
  const heading = sample ? example : m
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [auto, setAuto] = useState<boolean | null>(null)
  const [next, setNext] = useState<number | null>(null)
  const request = useRef(0)
  const paused = stale === 'away' || stale === 'conflict' || stale === 'failed'
  const snapshot = { ...m, options: m.options.map((o, i) => ({ ...o, cost: costs[i] === '' ? null : Number(costs[i]) })) }

  useEffect(() => {
    history().then(setArchive).catch(e => setError(errorText(e)))
    autoEnabled().then(setAuto).catch(e => { setAuto(false); setError(errorText(e)) })
  }, [])
  useEffect(() => {
    if (!auto || request.current !== 0) return
    const start = () => {
      if (document.hidden) return
      document.removeEventListener('visibilitychange', start)
      if (request.current === 0) void read('start')
    }
    if (document.hidden) document.addEventListener('visibilitychange', start)
    else start()
    return () => document.removeEventListener('visibilitychange', start)
  }, [auto])
  useEffect(() => {
    if (ref && !paused) return watch(ref, reason => {
      setView(prev => prev.ref !== ref || (prev.stale && reason === 'old') ? prev : { ...prev, stale: reason })
    })
  }, [ref, paused])
  useEffect(() => {
    if (!auto || !ref || paused || sample) { setNext(null); return }
    const scheduledFor = request.current
    const due = Date.now() + readDelay()
    setNext(due)
    // The panel owns the timer. At most one read on return from suspension.
    const tick = () => {
      if (document.hidden) return
      document.removeEventListener('visibilitychange', tick)
      if (scheduledFor === request.current) void read('timer', ref)
    }
    const timer = window.setTimeout(() => {
      if (document.hidden) document.addEventListener('visibilitychange', tick)
      else tick()
    }, due - Date.now())
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [auto, ref, paused, sample])

  function toggleAuto() {
    const enabled = !auto
    setAuto(enabled)
    rememberAuto(enabled).catch(e => setError(errorText(e)))
    if (enabled && !ref && m === demo && request.current !== 0) void read('start')
  }
  function go(i: number) {
    setPage(i)
    window.scrollTo(0, 0)
  }
  function open(market: Market) {
    const next = estimate(market)
    ++request.current
    setBusy(false)
    setView(prev => fresh(market, next, prev.revision + 1))
    setError('')
    go(0)
  }
  function setCosts(values: string[]) {
    setView(prev => ({ ...prev, costs: values, edited: values.map((x, i) => prev.edited[i] || x !== prev.costs[i]) }))
  }
  async function read(mode: 'start' | 'manual' | 'timer', expected?: PageRef, reset = false) {
    const id = ++request.current
    setBusy(true)
    setError('')
    try {
      const result = await capture(expected)
      if (id !== request.current) return
      const next = estimate(result.market)
      if (mode === 'manual') setSampleRevision(null)
      setView(prev => updateQuote(prev, result.market, next, result.ref, reset))
      if (m.id !== result.market.id) go(0)
    } catch (e) {
      if (id !== request.current) return
      if (mode !== 'start' || errorText(e) !== grantHint) setError(errorText(e))
      setView(prev => prev.ref ? { ...prev, stale: 'failed' } : prev)
    } finally { if (id === request.current) setBusy(false) }
  }
  function onImport(list: Market[]) {
    for (const item of list) estimate(item)
    if (list.length) open(list[0])
    setImported(list)
  }
  async function save(market: Market, remove = false) {
    requireValue(remove || archive.length < 100 || archive.some(a => key(a) === key(market)), '本机记录已满，请先导出并删除旧记录')
    setArchive(await persist(market, remove))
  }
  return <>
    <header>
      <div className="bar">
        <h1><svg width="29" height="25" viewBox="0 0 30 25" fill="none" stroke="currentColor" strokeWidth="2.6" aria-hidden="true">
          <path d="M4 20L12 11L17 14L25 5" />
          {[[4,20],[12,11],[17,14],[25,5]].map(([x,y],i) => <circle key={i} cx={x} cy={y} r={i===0 || i===3 ? 2.3 : 1.3} fill={i===0 || i===3 ? 'var(--paper)' : 'currentColor'} />)}
        </svg>Poly Analyst</h1>
        <button className="primary" onClick={() => read('manual')} disabled={busy}><ScanLine size={20} />{busy ? '读取中' : '读取盘口'}</button>
      </div>
      <nav aria-label="分析视图">
        {tabs.map((name, i) => <button key={name} aria-current={page === i ? 'page' : undefined}
          onClick={() => go(i)}>{name}</button>)}
        <div className="underline" style={{ transform: 'translateX(' + page * 100 + '%)' }} />
      </nav>
      {error && <div className="notice" role="alert">{error}</div>}
      {stale && !sample && <div className="notice" role="status">{warnings[stale]}
        {stale === 'conflict' && <button className="link small" disabled={busy} onClick={() => read('manual', ref, true)}>重新读取并重置</button>}
      </div>}
    </header>
    <main key={view.revision}>
      {installed && auto !== null && <div className="row schedule">
        <button type="button" role="switch" aria-checked={auto} onClick={toggleAuto} aria-label="自动读取">
          <i aria-hidden="true" />自动读取
        </button>
        <span>{!auto ? '仅手动' : sample ? '示例中暂停' : !ref ? (m === demo ? '在盘口页点扩展图标读取' : '复盘时暂停') :
          paused ? '已暂停' : next ? '约 10 分钟一次 · 下次 ' + stamp(next).slice(-8) : '约 10 分钟一次'}</span>
      </div>}
      <div className="meta">
        <span><Database size={21}/>{sample ? '四项示例' : m.id === 'demo' ? '演示数据' : (ref ? '读取 ' : '历史 ') + stamp(m.at)}</span>
        <span>手续费 {heading.fee / 100}%</span>
      </div>
      <h2 className="title">{heading.title}</h2>
      <div className="subtitle row">深度 {fmt(heading.depth)} · tokens
        {page === 3 && m !== demo && <button className="link small"
          onClick={() => setSampleRevision(sample ? null : view.revision)}>{sample ? '返回本盘' : '四项示例'}</button>}
      </div>
      {page === 0 && <Overview m={m} model={model} hedge={() => go(2)} />}
      <div hidden={page !== 1}><Calculator m={snapshot} model={model} /></div>
      <div hidden={page !== 2}><Hedge m={m} model={model} costs={costs} update={setCosts} /></div>
      <Ranking active={page === 3 && !sample} m={snapshot} model={model} onCosts={() => go(2)} />
      <Ranking active={sample} m={example} model={exampleModel} example onCosts={() => go(2)} />
      {page === 4 && <Records m={snapshot} model={model} archive={archive} imported={imported}
        open={x => { try { open(x) } catch(e) { setError(errorText(e)) } }} save={save} onImport={onImport} demo={() => open(demo)} />}
    </main>
    <footer><ShieldCheck size={19}/> 仅本地计算</footer>
  </>
}
createRoot(document.getElementById('root')!).render(<App />)
