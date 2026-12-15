import assert from 'node:assert/strict'
import path from 'node:path'

// Exercise the built panel on an offline profile with a controlled clock.
// Only the active-tab and injection results are simulated. No market URL is opened.
export async function checkRefresh(ctx, url, raw, errors, out) {
  const page = await ctx.newPage()
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })
  const click = name => page.getByRole('button', { name, exact:true }).click()
  const has = text => page.getByText(text, { exact:true }).first().waitFor()
  const field = name => page.getByLabel(name, { exact:true })
  const count = () => page.evaluate(() => window.fixture.calls.length)
  const waitCount = n => page.waitForFunction(n => window.fixture.calls.length === n, n)
  const snap = name => page.screenshot({ path:path.join(out, name + '.png'), fullPage:true, scale:'css', animations:'disabled' })
  const auto = page.getByRole('switch', { name:'自动读取' })
  async function visible(show) {
    await page.evaluate(show => {
      Object.defineProperty(document, 'hidden', { configurable:true, value:!show })
      document.dispatchEvent(new Event('visibilitychange'))
    }, show)
  }
  await page.clock.install()
  await page.addInitScript(raw => {
    Object.defineProperty(document, 'hidden', { configurable:true, value:true })
    const f = window.fixture = {
      raw, calls: [],
      tab: { id: 41, windowId: 17, url: 'https://casino.soliumbra.com/markets/' + raw.id }
    }
    chrome.tabs.query = async () => [{ ...f.tab }]
    chrome.scripting.executeScript = async config => {
      const at = Date.now()
      f.calls.push({ at, config })
      return [{ result: { ...f.raw, at } }]
    }
    // Local equivalents of the one-shot invalidation and tab change events.
    for (const [name, api] of [['message', chrome.runtime.onMessage], ['activate', chrome.tabs.onActivated]]) {
      const events = new Set()
      api.addListener = fn => events.add(fn)
      api.removeListener = fn => events.delete(fn)
      f[name] = (...args) => { for (const fn of events) fn(...args) }
    }
  }, raw)
  await page.goto(url)
  await auto.waitFor()
  assert.equal(await count(), 0)
  await visible(true)
  await has('模拟读盘')
  await page.getByText(/下次/).waitFor()
  assert.equal(await count(), 1)
  const config = await page.evaluate(() => window.fixture.calls[0].config)
  assert.deepEqual(config, { target:{ tabId:41, frameIds:[0] }, world:'ISOLATED', files:['capture.js'] })
  await click('试算')
  await field('预算（tokens）').fill('4141')
  await click('对冲')
  await field('低于 20°C 剩余成本').fill('5000')
  await field('高于 25°C 剩余成本').fill('880')
  await field('峰值垫款上限').fill('2400')
  await field('等份方案每项份数').fill('4800')
  await field('低于 20°C 目标份数').fill('6400')
  await has('已扣成本 5,880')
  await page.clock.fastForward(61000)
  await page.evaluate(() => {
    const f = window.fixture
    f.message({ type:'outdated', at:f.calls[0].at }, { tab:f.tab })
  })
  await page.getByText(/页面行情有变化/).waitFor()
  await page.clock.fastForward(480000)
  assert.equal(await count(), 1)
  assert.equal(await field('低于 20°C 目标份数').inputValue(), '6400')
  await click('搜索对冲方案')
  await page.locator('.result summary').waitFor()
  await field('低于 20°C 目标份数').focus()
  await page.clock.fastForward(100000)
  await waitCount(2)
  await page.getByText(/请重新搜索/).waitFor()
  assert.equal(await page.locator('[role=status]').count(), 0)
  assert.equal(await field('低于 20°C 目标份数').evaluate(el => el === document.activeElement), true)
  await has('已扣成本 5,880')
  assert.equal(await field('峰值垫款上限').inputValue(), '2400')
  assert.equal(await field('等份方案每项份数').inputValue(), '4800')
  await click('试算')
  assert.equal(await field('预算（tokens）').inputValue(), '4141')
  await click('读取盘口')
  await waitCount(3)
  await click('对冲')
  assert.equal(await field('低于 20°C 目标份数').inputValue(), '6400')
  await click('搜索对冲方案')
  await page.locator('.result summary').waitFor()
  await snap('retained')
  await page.evaluate(() => window.fixture.activate({ windowId:17, tabId:42 }))
  await has('已暂停')
  await page.clock.fastForward(750000)
  assert.equal(await count(), 3)
  await click('读取盘口')
  await waitCount(4)
  await page.getByText(/下次/).waitFor()
  await page.evaluate(() => { window.fixture.raw.options[2].holding = '持有 1,000 份' })
  await page.clock.fastForward(640000)
  await waitCount(5)
  await has('重新读取并重置')
  assert.equal(await field('高于 25°C 剩余成本').inputValue(), '880')
  await click('重新读取并重置')
  await waitCount(6)
  await has('未扣成本')
  assert.equal(await field('高于 25°C 剩余成本').inputValue(), '')
  assert.equal(await field('低于 20°C 剩余成本').inputValue(), '5000')
  // Even if a tab-change notification is delayed, check the exact market before injection.
  await page.evaluate(() => { window.fixture.tab.url = window.fixture.tab.url.slice(0, -1) + '7' })
  await page.clock.fastForward(640000)
  await page.getByRole('alert').waitFor()
  assert.equal(await count(), 6)
  await page.clock.fastForward(700000)
  assert.equal(await count(), 6)
  await auto.click()
  await has('仅手动')
  await page.reload()
  await visible(true)
  await has('仅手动')
  assert.equal(await count(), 0)
  await click('读取盘口')
  await has('模拟读盘')
  await page.clock.fastForward(700000)
  await page.getByText(/快照已超过/).waitFor()
  assert.equal(await count(), 1)
  await click('对冲')
  await field('高于 25°C 剩余成本').fill('900')
  await has('已扣成本 6,800')
  await auto.click()
  await page.getByText(/下次/).waitFor()
  await click('记录')
  await click('查看演示数据')
  await page.clock.fastForward(700000)
  assert.equal(await count(), 1)

  // A seven-outcome synthetic market with one unpriceable leg and a tiny holding.
  await page.evaluate(() => {
    const f = window.fixture
    f.raw = { ...f.raw, title:'本月观测站的降雨量会落在哪个区间？', depth:'500,000 tokens', trades:[],
      options:[40,9,40,0,.01,.09,10.9].map((p,i) => {
        const shares = [70000,200000,8000,0,6000,0,40000][i]
        const label = ['甲区间','乙区间 · 含边界值的较长选项名称','丙区间','丁区间','戊区间','己区间','其他'][i]
        return { label, pct:p.toFixed(1)+'%', bar:p+'%', holding:shares ? '持有 '+shares+' 份' : '', position:'' }
      }) }
  })
  await click('读取盘口')
  await has('可平部分预计净收')
  await click('对冲')
  for (const input of await page.getByLabel(/剩余成本$/).all()) await input.fill('3000')
  await has('已扣成本 15,000')
  await has('目标份数与持仓相同，自定义方案无交易。')
  await click('搜索对冲方案')
  await page.locator('.result summary').waitFor()
  assert.match(await page.locator('.result').innerText(), /可平部分/)
  assert.doesNotMatch(await page.locator('main').innerText(), /显示值粗估|仍持有|残余|显示概率精度|净收不足/)
  await page.setViewportSize({ width:320, height:720 })
  await snap('seven')
  await page.locator('.plan summary').filter({ hasText:'全部平仓' }).click()
  await page.getByText(/戊区间.*净收不足/).waitFor()
  await page.locator('.result summary').click()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)
  await field('峰值垫款上限').fill('')
  await click('搜索对冲方案')
  await page.getByText(/请补全目标份数、垫款上限/).waitFor()
  const before = await count()
  await visible(false)
  await page.clock.fastForward(3600000)
  assert.equal(await count(), before)
  await visible(true)
  await waitCount(before + 1)
  await page.clock.fastForward(65000)
  assert.equal(await count(), before + 1)
  await page.close()
  console.log('PASS startup, change, timeout, timer, focus, manual, pause, persistence, conflict and seven outcomes')
}
