import { idPattern, parsePage, requireValue, validate } from './market.ts'
import type { Market } from './market.ts'

export const installed = !!globalThis.chrome?.runtime?.id
export const grantHint = '请在已登录的天机阁盘口详情页点击工具栏里的扩展图标，再读取盘口。'
export type PageRef = { tab: number; window: number; at: number; marketId: string }
export const readDelay = (sample = Math.random()) => 600_000 + Math.round((sample * 2 - 1) * 30_000)
export const autoEnabled = async () => installed && (await chrome.storage.local.get('autoRead')).autoRead !== false
export const rememberAuto = (autoRead: boolean) => chrome.storage.local.set({ autoRead })
export function allowed(url?: string) {
  if (!url) return false
  let u: URL
  try { u = new URL(url) } catch { return false }
  const parts = u.pathname.replace(/\/$/, '').split('/')
  return u.origin === 'https://casino.soliumbra.com' && parts.length === 3 && parts[1] === 'markets' && idPattern.test(parts[2])
}

export async function capture(expected?: PageRef) {
  requireValue(installed, '当前为本地预览。请在 Chrome 加载 dist 文件夹，或到「记录」导入快照。')
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  requireValue(tab?.id && allowed(tab.url), grantHint)
  const marketId = new URL(tab.url!).pathname.split('/')[2]
  requireValue(!expected || (expected.tab === tab.id && expected.window === tab.windowId && expected.marketId === marketId),
    '页面已切换，请重新读取')
  const ref: PageRef = { tab: tab.id, window: tab.windowId, at: 0, marketId }
  const results = await chrome.scripting.executeScript({
    target: { tabId: ref.tab, frameIds: [0] }, world: 'ISOLATED', files: ['capture.js']
  }).catch(() => { throw new Error(grantHint) })
  const market = parsePage(results[0]?.result)
  ref.at = market.at
  const [now] = await chrome.tabs.query({ active: true, currentWindow: true })
  requireValue(now?.id === ref.tab && now.windowId === ref.window && now.url === tab.url && marketId === market.id, '页面已切换，请重新读取')
  return { market, ref }
}

// A quote change only marks the snapshot. Navigation also stops the local timer.
export function watch(ref: PageRef, invalidate: (reason: 'changed' | 'away' | 'old') => void) {
  const timer = window.setTimeout(() => invalidate('old'), Math.max(0, ref.at + 660_000 - Date.now()))
  function message(m: { type?: string; at?: number }, from: chrome.runtime.MessageSender) {
    if (from.tab?.id === ref.tab && m?.type === 'outdated' && m.at === ref.at) invalidate('changed')
  }
  function active(info: chrome.tabs.OnActivatedInfo) {
    if (info.windowId === ref.window && info.tabId !== ref.tab) invalidate('away')
  }
  function updated(id: number, change: chrome.tabs.OnUpdatedInfo) {
    if (id === ref.tab && (change.status === 'loading' || change.url)) invalidate('away')
  }
  function removed(id: number) { if (id === ref.tab) invalidate('away') }
  chrome.runtime.onMessage.addListener(message)
  chrome.tabs.onActivated.addListener(active)
  chrome.tabs.onUpdated.addListener(updated)
  chrome.tabs.onRemoved.addListener(removed)
  return () => {
    clearTimeout(timer)
    chrome.runtime.onMessage.removeListener(message)
    chrome.tabs.onActivated.removeListener(active)
    chrome.tabs.onUpdated.removeListener(updated)
    chrome.tabs.onRemoved.removeListener(removed)
  }
}

export const key = (m: Market) => 'snapshot.' + m.id + '.' + m.at
export async function history(): Promise<Market[]> {
  const all = installed ? await chrome.storage.local.get(null) : { ...localStorage }
  const markets: Market[] = []
  for (const [k, v] of Object.entries(all)) {
    if (!k.startsWith('snapshot.')) continue
    const m = validate(installed ? v : JSON.parse(v as string))
    if (key(m) === k) markets.push(m)
  }
  return markets.sort((a, b) => b.at - a.at)
}
export async function persist(m: Market, remove = false) {
  const k = key(m)
  if (installed) {
    if (remove) await chrome.storage.local.remove(k)
    else await chrome.storage.local.set({ [k]: validate(m) })
  } else if (remove) localStorage.removeItem(k)
  else localStorage.setItem(k, JSON.stringify(validate(m)))
  return history()
}

export function download(data: Market | Market[]) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'poly-snapshot-' + (Array.isArray(data) ? 'archive' : data.at) + '.json'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export async function importFile(file: File) {
  requireValue(file.size <= 6000000, '文件过大，请选择小于 6 MB 的快照')
  let decoded: unknown
  try { decoded = JSON.parse(await file.text()) } catch { throw new Error('无法识别 JSON 文件') }
  const list = Array.isArray(decoded) ? decoded : [decoded]
  requireValue(list.length && list.length <= 100, '请选择含 1 到 100 条快照的文件')
  return list.map(validate).sort((a, b) => b.at - a.at)
}
