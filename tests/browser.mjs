import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright'
import { makeDemo } from '../src/demo.ts'
import { parsePage } from '../src/market.ts'
import { estimate } from '../src/fit.ts'
import { checkRefresh } from './browser-refresh.mjs'

const out = process.env.POLY_QA_DIR || 'test-results'
await mkdir(out, { recursive: true })
const dir = path.resolve('dist')
const localChrome = process.env.LOCAL_CHROME === '1'
// Test profiles are temporary and offline. No port or existing browser profile.
const ctx = await chromium.launchPersistentContext('', {
  channel: localChrome ? 'chrome' : 'chromium', headless: true, offline: true,
  viewport: { width: 408, height: 882 }, deviceScaleFactor: 853 / 408,
  ...(localChrome
    ? { ignoreDefaultArgs: ['--disable-extensions'], args: ['--enable-unsafe-extension-debugging'] }
    : { args: ['--disable-extensions-except=' + dir, '--load-extension=' + dir] })
})
const errors = [], requests = []
ctx.on('request', r => { if (/^https?:/.test(r.url())) requests.push(r.url()) })
ctx.setDefaultTimeout(6000)
try {
  if (localChrome) {
    const session = await ctx.browser().newBrowserCDPSession()
    await session.send('Extensions.loadUnpacked', { path: dir })
  }
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker')
  const url = new URL('index.html', sw.url()).href
  const manifest = await sw.evaluate(() => chrome.runtime.getManifest())
  assert.equal(manifest.side_panel.default_path, 'index.html')
  assert.deepEqual(manifest.permissions.sort(), ['activeTab','scripting','sidePanel','storage'])
  assert.equal(manifest.host_permissions, undefined)

  // Read the production extract script against a synthetic DOM with a fake location.
  // The tab never navigates to a website, including the actual market domain.
  const demo = makeDemo()
  const fixture = await ctx.newPage()
  const sz = n => n.toLocaleString('en-US')
  const percent = p => (100 * p).toFixed(1) + '%'
  await fixture.setContent(
    '<h2 class="mk-board-title">模拟读盘</h2><span class="mk-status-pill is-live">进行中</span>' +
    '<button class="rail-account" title="PrivateName · 账户"></button><p class="mk-rules-text">本地模拟</p>' +
    '<dl class="mk-params-list"><dt>交易手续费率</dt><dd>2%</dd><dt>流动性深度 b</dt><dd>2,000,000 tokens</dd><dt>交易截止时间</dt><dd>01/08 00:00</dd></dl>' +
    demo.options.map(o => '<li class="mk-option-row"><span class="mk-option-label">' + o.label + '</span><strong class="mk-option-pct">' +
      percent(o.shown) + '</strong><div class="mk-option-bar-fill" style="width:' + o.bp / 100 + '%"></div>' +
      (o.shares ? '<span class="mk-holding-pill">持有 ' + sz(o.shares) + ' 份 (+103)</span>' : '') + '</li>').join('') +
    '<aside class="mk-detail-side"><strong class="mk-trade-target-label">低于 20°C</strong>' +
    '<div class="mk-position-banner"><span>持有 12,000 份 · 成本 5,900 tokens</span><span>现值约 6,800 tokens</span></div>' +
    '<input value="NeverExtract"><button>禁止点击</button></aside>' +
    '<ul class="mk-trade-feed">' + [...demo.trades].reverse().map((t, i) =>
      '<li class="mk-trade-item"><span class="mk-trade-user">' + (i ? 'SomeoneElse' : 'PrivateName') + '</span>' +
      '<span class="mk-trade-side">' + (t.size > 0 ? '买入' : '平仓') + '</span>' +
      '<span class="mk-trade-opt">' + demo.options[t.leg].label + '</span><time class="mk-trade-time">' + t.time + '</time>' +
      '<div class="mk-trade-item-sub"><span>' + sz(Math.abs(t.size)) + ' 份 · ' + sz(t.amount) + ' tokens</span><span>成后胜率 ' + percent(t.shown) + '</span></div></li>').join('') + '</ul>')
  const script = await readFile('dist/capture.js', 'utf8')
  const text = await fixture.content()
  const result = await fixture.evaluate(source => {
    const location = { origin: 'https://casino.soliumbra.com', pathname: '/markets/00000000-0000-4000-8000-000000000001' }
    let clicks = 0
    document.addEventListener('click', () => clicks++)
    const extract = new Function('location', 'return ( \n' + source + '\n)')
    return { read: extract(location), offsite: extract({ ...location, origin: 'https://example.invalid' }), clicks }
  }, script)
  assert.equal(result.offsite, null)
  assert.equal(result.clicks, 0)
  assert.equal(await fixture.content(), text)
  assert.doesNotMatch(JSON.stringify(result.read), /PrivateName|SomeoneElse|NeverExtract/)
  const market = parsePage(result.read)
  assert.equal(market.trades.at(-1).self, true)
  assert.equal(market.trades[0].self, false)
  assert.deepEqual(market.options.map(o => o.cost), [5900, 0, null])
  assert.ok(estimate(market).candidates)
  const invalidation = await fixture.evaluate(async source => {
    const messages = []
    Object.defineProperty(window.chrome, 'runtime', { configurable: true, value: {
      id: 'local-test', sendMessage: async event => { messages.push(event) }
    } })
    const extract = new Function('location', 'return ( \n' + source + '\n)')
    const captured = extract({ origin: 'https://casino.soliumbra.com', pathname: '/markets/00000000-0000-4000-8000-000000000001' })
    const set = async selector => {
      document.querySelector(selector).textContent = 'sample updated'
      await new Promise(resolve => setTimeout(resolve, 0))
    }
    await set('aside button')
    const inactive = messages.length
    await set('.mk-option-pct')
    await set('.mk-trade-side')
    return { inactive, messages, at:captured.at }
  }, script)
  assert.equal(invalidation.inactive, 0)
  assert.deepEqual(invalidation.messages, [{ type:'outdated',at:invalidation.at }])
  await fixture.close()

  const page = await ctx.newPage()
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })
  const button = name => page.getByRole('button', { name, exact: true })
  const click = name => button(name).click()
  const has = text => page.getByText(text, { exact: true }).first().waitFor()
  const shot = async name => {
    await page.mouse.move(0, 0)
    await page.waitForTimeout(220)
    const state = await page.evaluate(() => ({
      width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
      text: document.body.innerText.length, modal: !!document.querySelector('dialog[open], [aria-modal="true"]'),
      header: document.querySelector('h1')?.innerText, height: document.body.scrollHeight
    }))
    console.log(name, state)
    assert.ok(!state.modal && state.text > 100 && state.header === 'Poly Analyst')
    assert.equal(state.width, state.scrollWidth)
    await page.screenshot({ path: path.join(out, name + '.png'), fullPage: true, animations: 'disabled' })
    if (name === 'overview') await page.screenshot({ path: path.join(out, 'preview.png'), scale:'css', fullPage:true })
  }
  await page.goto(url)
  assert.equal(await page.title(), 'Poly Analyst')
  await has('演示数据')
  await shot('overview')
  await click('展开全部')
  assert.equal(await page.locator('.trade').count(), 24)
  await click('收起')
  await click('试算')
  await has('往返损耗')
  await shot('calculator')
  await click('卖出试算')
  await click('50%')
  await has('预计净收')
  await page.locator('select').selectOption('1')
  await has('本项没有可平持仓')
  await click('按份数买')
  await has('预计实扣')
  await click('对冲')
  await page.locator('summary').filter({ hasText: '全部平仓' }).click()
  await has('只完成首笔的最差损益')
  await shot('hedge')
  await page.getByLabel('峰值垫款上限').fill('0')
  await page.locator('summary').filter({ hasText: '各项等份' }).click()
  await has('所需垫款超过上限')
  await click('排名')
  await has('四项示例')
  const outcome = page.locator('.rank-outcome')
  const reply = page.locator('.rank-reply')
  const field = name => page.getByLabel(name, { exact:true })
  assert.match(await page.locator('.rank-grid button').nth(3).innerText(), /13,863\s*2,677/)
  assert.match(await outcome.innerText(), /31\.06%[\s\S]*\+11,279/)
  assert.match(await reply.innerText(), /31\.31%[\s\S]*−2,721/)
  await shot('ranking')
  await page.screenshot({ path:path.join(out,'ranking-preview.png'), scale:'css', fullPage:true })
  await click('带入门槛')
  assert.equal(await field('排名模拟份数').inputValue(), '13863')
  await click('带入峰值')
  assert.match(await outcome.innerText(), /\+22,061/)
  await click('收益率')
  const chart = page.getByRole('slider')
  const point = await chart.getAttribute('aria-valuetext')
  await chart.press('ArrowLeft')
  assert.notEqual(await chart.getAttribute('aria-valuetext'), point)
  await chart.press('Escape')
  assert.equal(await chart.getAttribute('aria-valuetext'), point)
  await field('排名模拟份数').fill('14000')
  await field('追加预算').fill('0')
  assert.match(await reply.innerText(), /\+11,279/)
  await field('追加预算').fill('100')
  await page.locator('.rank-response select').selectOption('1')
  assert.match(await reply.innerText(), /\+11,279/)
  await page.locator('.rank-response select').selectOption('')
  await page.locator('.rank-response summary').click()
  assert.match(await page.locator('.rank-comparison').nth(2).innerText(), /−2,721/)
  await page.locator('.rank-risk summary').click()
  await has('最大亏损')
  await shot('ranking-details')
  await click('按预算')
  await field('排名模拟预算').fill('50')
  await has('买入预算至少为 100 tokens')
  assert.equal(await outcome.count(), 0)
  await click('按份数')
  await click('记录')
  await click('运行本地回放')
  await has('反转累计净变化')
  await shot('records')
  await click('保存本次')
  await has('已保存到本机')
  await page.reload()
  await click('记录')
  await has('历史记录 · 1')
  await page.getByRole('button', { name: /^删除 / }).click()
  await click('确认删除')
  await has('历史记录 · 0')
  const file = data => ({ name:'fixture.json', mimeType:'application/json', buffer: Buffer.from(JSON.stringify(data)) })
  await page.locator('input[type=file]').setInputFiles(file({ version: 0 }))
  await page.getByRole('status').waitFor()
  await page.locator('input[type=file]').setInputFiles(file(market))
  await has('模拟读盘')
  await click('排名')
  await field('排名模拟预算').fill('3599')
  await page.locator('.rank-risk summary').click()
  await has('待补成本')
  await click('去对冲页补成本')
  await has('最差净流入')
  await page.getByLabel('高于 25°C 剩余成本').fill('950')
  await has('最差损益')
  await click('排名')
  await page.locator('.rank-risk summary').click()
  assert.match(await page.locator('.rank-risk').innerText(), /原持仓剩余成本\s*6,850/)
  await click('四项示例')
  await has('示例中暂停')
  await field('排名模拟份数').fill('20000')
  await click('返回本盘')
  assert.equal(await field('排名模拟预算').inputValue(), '3599')
  await click('记录')
  const [download] = await Promise.all([page.waitForEvent('download'), click('导出当前')])
  const saved = JSON.parse(await readFile(await download.path(), 'utf8'))
  assert.equal(saved.options[2].cost, 950)
  await click('查看演示数据')
  await has('演示数据')
  await page.setViewportSize({ width: 320, height: 720 })
  for (const [n, label] of ['概览','试算','对冲','排名','记录'].entries()) {
    await click(label)
    await shot('narrow-' + n)
  }
  await click('读取盘口')
  await page.getByRole('alert').waitFor()
  await checkRefresh(ctx, url, result.read, errors, out)
  assert.deepEqual(errors, [])
  assert.deepEqual(requests, [])
  console.log('PASS', ctx.browser().version(), url, 'offline MV3, fixture, pricing, plans, ranking, records, refresh, privacy', { errors, requests })
} finally {
  await ctx.close()
}
