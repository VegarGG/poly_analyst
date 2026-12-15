import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Database, ScanLine, ShieldCheck } from 'lucide-react'
import { capture, history, key, persist, watch } from './bridge.ts'
import type { PageRef } from './bridge.ts'
import { makeDemo } from './demo.ts'
import { estimate } from './fit.ts'
import type { Market } from './market.ts'
import { requireValue } from './market.ts'
import { Calculator } from './Calculator.tsx'
import { Hedge } from './Hedge.tsx'
import { Overview } from './Overview.tsx'
import { Records } from './Records.tsx'
import { errorText, fmt, stamp } from './ui.tsx'
import type { Data } from './ui.tsx'
import './style.css'

const tabs = ['概览', '试算', '对冲', '记录']
const demo = makeDemo()
type View = Data & { ref?: PageRef; stale?: boolean }
const initCosts = (m: Market) => m.options.map(o => o.cost === null ? '' : String(o.cost))

function App() {
  const [view, setView] = useState<View>(() => ({ m: demo, model: estimate(demo) }))
  const { m, model, ref, stale } = view
  const [archive, setArchive] = useState<Market[]>([])
  const [imported, setImported] = useState<Market[]>([])
  const [costs, setCosts] = useState(() => initCosts(demo))
  const [page, setPage] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const snapshot = { ...m, options: m.options.map((o, i) => ({ ...o, cost: costs[i] === '' ? null : Number(costs[i]) })) }
  useEffect(() => {
    history().then(setArchive).catch(e => setError(errorText(e)))
  }, [])
  useEffect(() => {
    if (ref && !stale) return watch(ref, () => setView(prev => prev.ref === ref ? { ...prev, stale: true } : prev))
  }, [ref, stale])
  function go(i: number) {
    setPage(i)
    window.scrollTo(0, 0)
  }
  function open(market: Market, ref?: PageRef) {
    const next = estimate(market)
    setCosts(initCosts(market))
    setView({ m: market, model: next, ref })
    setError('')
    go(0)
  }
  async function read() {
    setBusy(true)
    setError('')
    try {
      const result = await capture()
      open(result.market, result.ref)
    } catch (e) {
      setError(errorText(e))
      setView(prev => prev.ref ? { ...prev, stale: true } : prev)
      window.scrollTo(0, 0)
    } finally { setBusy(false) }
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
        <button className="primary" onClick={read} disabled={busy}><ScanLine size={20} />{busy ? '读取中' : '读取盘口'}</button>
      </div>
      <nav aria-label="分析视图">
        {tabs.map((name, i) => <button key={name} aria-current={page === i ? 'page' : undefined}
          onClick={() => go(i)}>{name}</button>)}
        <div className="underline" style={{ transform: 'translateX(' + page * 100 + '%)' }} />
      </nav>
    </header>
    <main key={key(m)}>
      {error && <div className="notice" role="alert">{error}</div>}
      <div className="meta">
        <span><Database size={21}/>{m.id === 'demo' ? '演示数据' : (ref && !stale ? '读取 ' : '历史 ') + stamp(m.at)}</span>
        <span>手续费 {m.fee / 100}%</span>
      </div>
      <h2 className="title">{m.title}</h2>
      <div className="subtitle">深度 {fmt(m.depth)} · tokens</div>
      {stale ? <section className="notice" role="status">
        <strong>快照已失效</strong><p>行情、标签页有变化或读取已满一分钟。请重新读取，或仅查看旧数据。</p>
        <button className="link" onClick={() => setView({ m, model })}>作为历史快照查看</button>
      </section> : <>
        {m.id !== 'demo' && <div className="quality">
          {model.kind === 'integer' ? '逐笔复核 · ' + model.candidates + ' 组相容状态' : model.kind === 'fitted' ? '连续区间估算 · 未穷举整数状态' : '显示值粗估 · 无逐笔校准'}
          {!ref && ' · 仅供复盘'}
        </div>}
        {page === 0 && <Overview m={m} model={model} hedge={() => go(2)} />}
        {page === 1 && <Calculator m={snapshot} model={model} />}
        {page === 2 && <Hedge m={m} model={model} costs={costs} update={setCosts} />}
        {page === 3 && <Records m={snapshot} model={model} archive={archive} imported={imported}
          open={x => { try { open(x) } catch(e) { setError(errorText(e)) } }} save={save} onImport={onImport} demo={() => open(demo)} />}
      </>}
    </main>
    <footer><ShieldCheck size={19}/> 仅本地计算</footer>
  </>
}
createRoot(document.getElementById('root')!).render(<App />)
