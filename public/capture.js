// This file runs once, in the isolated world of the top frame, on explicit request.
// Only the current market is read. Never return player names or page HTML.
(() => {
  const path = /^\/markets\/([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})\/?$/i.exec(location.pathname)
  if (!path || location.origin !== 'https://casino.soliumbra.com' || window.top !== window) return null
  const find = (selector, root = document) => root.querySelector(selector)
  const list = (selector, root = document) => Array.from(root.querySelectorAll(selector))
  const read = (selector, root) => find(selector, root)?.innerText?.trim() || ''
  const params = new Map(list('.mk-params-list dt').map(dt => [dt.innerText.trim(), dt.nextElementSibling?.innerText.trim()]))
  const owner = find('.rail-account')?.title?.match(/^(.+) · 账户$/)?.[1]
  const sell = list('.mk-position-banner:not(.is-empty)').find(el => el.getClientRects().length)
  const target = sell?.closest('.mk-tradebox, .mk-detail-side, .mk-mobile-sheet')
  const active = target ? read('.mk-trade-target-label', target) : ''
  const options = list('.mk-option-row').map(row => {
    const label = read('.mk-option-label', row)
    return {
      label, pct: read('.mk-option-pct', row), holding: read('.mk-holding-pill', row),
      bar: find('.mk-option-bar-fill', row)?.style.width || '',
      position: label && label === active ? sell.innerText : ''
    }
  })
  const trades = list('.mk-trade-item').map(row => {
    const name = read('.mk-trade-user', row)
    return {
      label: read('.mk-trade-opt', row), side: read('.mk-trade-side', row),
      time: read('.mk-trade-time', row), text: read('.mk-trade-item-sub', row),
      self: owner && name ? owner.trim() === name : null
    }
  }).reverse()
  const snapshot = {
    id: path[1], at: Date.now(), title: read('.mk-board-title'), live: !!find('.mk-status-pill.is-live'),
    status: read('.mk-status-pill'), rules: read('.mk-rules-text'), closes: params.get('交易截止时间'),
    depth: params.get('流动性深度 b'), fee: params.get('交易手续费率'), options, trades,
    feed: !!find('.mk-trade-feed, .mk-trades-empty')
  }
  // A one-shot invalidation signal. It contains no quote, HTML or account data.
  globalThis.polyAnalystCancel?.()
  if (snapshot.live && options.length && globalThis.chrome?.runtime?.id) {
    const selector = '.mk-trade-feed,.mk-trades-empty,.mk-option-pct,.mk-option-bar-fill,.mk-holding-pill,.mk-board-title,.mk-status-pill,.mk-params-list,.mk-rules-text'
    const changed = node => node.nodeType === 1 && (node.matches(selector) || node.querySelector(selector))
    const observer = new MutationObserver(events => {
      if (!events.some(e => (e.target.nodeType === 1 ? e.target : e.target.parentElement)?.closest(selector)
          || Array.from(e.addedNodes).some(changed) || Array.from(e.removedNodes).some(changed))) return
      cancel()
      chrome.runtime.sendMessage({ type: 'outdated', at: snapshot.at }).catch(() => {})
    })
    const cancel = () => {
      observer.disconnect()
      clearTimeout(timer)
      delete globalThis.polyAnalystCancel
    }
    const timer = setTimeout(cancel, 60000)
    globalThis.polyAnalystCancel = cancel
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['style', 'class'] })
  }
  return snapshot
})()
