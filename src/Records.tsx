import { useRef, useState } from 'react'
import { Download, FolderOpen, Save, Trash2 } from 'lucide-react'
import { download, importFile, key } from './bridge.ts'
import { estimate } from './fit.ts'
import { sameTerms } from './market.ts'
import type { Market } from './market.ts'
import { paper, segments } from './paper.ts'
import { Amount, attempt, errorText, fmt, signed, stamp, Stat, Switch } from './ui.tsx'
import type { Data } from './ui.tsx'

function StudyView({ m, model, records }: Data & { records: Market[] }) {
  const [delay, setDelay] = useState(5)
  const [hold, setHold] = useState(30)
  const [shares, setShares] = useState('10000')
  const [mode, setMode] = useState(0)
  const [fixed, setFixed] = useState(0)
  const [lastRun, setReport] = useState<(ReturnType<typeof run> & { at: number }) | null>(null)
  const report = lastRun?.at === m.at ? lastRun : null
  function run() {
    return attempt(() => {
      if (!Number(shares) || Number(shares) > 1e11) throw new Error('请填写有效份数')
      const samples = mode === 0 ? [] : records.filter(v => sameTerms(v, m) && v.at <= m.at).map(market => {
        const fit = estimate(market)
        return { market, model: { ...fit, states: [] as number[][] } }
      })
      const groups = mode === 0 ? [[{ market: m, model }]] : segments(samples, m)
      if (!groups.some(g => g.length >= (mode === 0 ? 1 : 4))) throw new Error('至少需要四次连续保存，覆盖基准、冲击、延迟入场和退出。每次须有至少两笔唯一重叠。')
      const params = { delay, hold, shares: Number(shares), fixedBudget: !!fixed }
      const rows = groups.map(group => paper(group, params, mode === 0))
      const results = rows.flatMap(x => x.results)
      const sum = (field: 'seen' | 'blocked' | 'incomplete' | 'infeasible') => rows.reduce((s, r) => s + r[field], 0)
      return { groups: groups.length, results, seen: sum('seen'), blocked: sum('blocked'), incomplete: sum('incomplete'), infeasible: sum('infeasible') }
    })
  }
  const v = report?.value
  return <section>
    <h2>大单冲击回放</h2>
    <div onChange={() => setReport(null)}>
      <Switch choices={['单次快照', '连续观测']} selected={mode} onChange={i => { setMode(i); setReport(null) }} />
      <p className="hint">{mode ? '仅使用保存或导入的同盘快照，截止到当前所选快照。首张作为基线，从首次观测到新成交开始计时。' :
        '按成交分钟事后重建，使用了末端信息。只作路径解释，不能充当样本外回测。'}</p>
      <div className="pair">
        <label className="field">延迟<select value={delay} onChange={e => setDelay(+e.target.value)}>{[1,5,15].map(x => <option key={x} value={x}>{x} 分钟</option>)}</select></label>
        <label className="field">持有期<select value={hold} onChange={e => setHold(+e.target.value)}>{[30,120].map(x => <option key={x} value={x}>{x} 分钟</option>)}</select></label>
      </div>
      <Amount label="各买入项份数" value={shares} change={x => { setShares(x); setReport(null) }} />
      <Switch choices={['外部份数固定', '外部买入预算固定']} selected={fixed} onChange={i => { setFixed(i); setReport(null) }} />
    </div>
    <button className="primary wide" onClick={() => setReport({ ...run(), at: m.at })}>运行本地回放</button>
    {lastRun && !report && <p className="hint">快照已更新，请重新运行回放。</p>}
    {report?.error && <p className="notice" role="alert">{report.error}</p>}
    {v && <div aria-live="polite">
      <Stat label="连续区段 / 候选 / 完成">{v.groups} / {v.seen} / {v.results.length}</Stat>
      <Stat label="重叠或冲突 / 未到期 / 不可行">{v.blocked} / {v.incomplete} / {v.infeasible}</Stat>
      {v.results.length ? <>
        <Stat label="反转累计净变化">{signed(v.results.reduce((s, r) => s + r.reversal, 0))}</Stat>
        <Stat label="延续累计净变化">{signed(v.results.reduce((s, r) => s + r.trend, 0))}</Stat>
        <Stat label="不动">0</Stat>
        <Stat label="两策略最大单次垫款">{fmt(Math.max(...v.results.map(r => r.peak)))}</Stat>
        {v.results.map((r, i) => <div className="detail" key={i}>
          <p>{r.time} · {r.direction > 0 ? '买入' : '卖出'} {r.label} · 持有 {r.elapsed} 分钟</p>
          <Stat label="反转 / 延续">{signed(r.reversal)} / {signed(r.trend)}</Stat>
        </div>)}</> : <p className="hint">没有完整可比较的样本，不计算收益。</p>}
    </div>}
    <details><summary>试验假设与局限</summary>
      <p>外部单笔绝对份数达到深度的 25% 即触发。反转与延续从空仓出发，分别取冲击相反和同向敞口。看空时等份买入其余所有选项，退出时反向逐笔平仓。</p>
      <p>从达到指定时间后的首个可见时点进出。剔除窗口内识别为本人的交易，不插值、不叠仓，逐笔计费并保留模拟冲击。不同路径占用资金不同。实际封盘、池量、验证耗时和其他人的反应未知，未完成样本单列。未检验可持续收益。</p>
    </details>
  </section>
}

interface Props extends Data {
  archive: Market[]
  open: (m: Market) => void
  save: (m: Market, remove?: boolean) => Promise<void>
  onImport: (list: Market[]) => void
  imported: Market[]
  demo: () => void
}
export function Records(props: Props) {
  const { m, archive, open, save, onImport, imported } = props
  const input = useRef<HTMLInputElement>(null)
  const [message, setMessage] = useState({ at: 0, text: '' })
  const setMsg = (text: string) => setMessage({ at: m.at, text })
  const msg = message.at === m.at ? message.text : ''
  const [deleting, setDeleting] = useState('')
  const merged = new Map([...imported, ...archive].map(x => [key(x), x]))
  const records = [...merged.values()].sort((a,b) => b.at - a.at)
  const stored = new Set(archive.map(key))
  const current = key(m)
  async function handleSave(x: Market, remove = false) {
    try { await save(x, remove); setMsg(remove ? '已删除本机记录' : '已保存到本机') }
    catch (e) { setMsg(errorText(e)) }
    setDeleting('')
  }
  return <>
    <h2>本地快照</h2>
    <div className="actions">
      <button onClick={() => handleSave(m)}><Save size={16}/>{stored.has(current) ? '更新记录' : '保存本次'}</button>
      <button onClick={() => download(m)}><Download size={16}/>导出当前</button>
      <button onClick={() => input.current?.click()}><FolderOpen size={16}/>导入</button>
    </div>
    <input hidden type="file" accept=".json,application/json" ref={input} aria-label="导入快照" onChange={async e => {
      const file = e.target.files?.[0]
      e.target.value = ''
      if (!file) return
      try { onImport(await importFile(file)) } catch (e) { setMsg(errorText(e)) }
    }} />
    {msg && <p className="notice" role="status">{msg}</p>}
    <p className="hint">仅手动保存，最多 100 条。JSON 含盘口标识、持仓、成本和匿名成交，请私下保管。导入数据只在本次打开期间保留，需另行保存。</p>
    <StudyView key={records.map(key).join()} m={m} model={props.model} records={records}/>
    <div className="section-title"><h2>历史记录 · {records.length}</h2>
      {archive.length > 0 && <button className="link small" onClick={() => download(archive)}>导出已保存</button>}
    </div>
    {records.map(x => <div className="archive" key={key(x)}><button className="open" onClick={() => open(x)}>
      {x.title}<small>{stamp(x.at)} · {x.id === 'demo' ? '演示' : stored.has(key(x)) ? '已保存' : '导入'}</small></button>
      {stored.has(key(x)) && (deleting === key(x) ? <div className="row">
        <button className="link small" onClick={() => setDeleting('')}>取消</button>
        <button className="link small loss" onClick={() => handleSave(x, true)}>确认删除</button>
      </div> : <button className="icon" aria-label={'删除 ' + x.title} onClick={() => setDeleting(key(x))}><Trash2 size={16}/></button>)}
    </div>)}
    {imported.length > 0 && <button className="link small" onClick={() => onImport([])}>移除本次导入列表</button>}
    <button className="secondary wide" onClick={props.demo}>查看演示数据</button>
  </>
}
