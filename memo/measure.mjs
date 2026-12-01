// Heap and DOM-node cost a snapdom capture leaves behind, with the default memo and with
// burst: false. Run: node measure.mjs <path to dist/snapdom.js>
import { createRequire } from 'node:module'
const require = createRequire(process.env.SNAPDOM_DIR + '/package.json')
const { chromium } = require('playwright')
const dist = process.argv[2]

const PANEL = (n) => `<section class="panel"><h2>Panel ${n}</h2>${Array.from({ length: 2400 }, (_, i) =>
  `<div class="row" style="padding:2px;border-bottom:1px solid #ddd"><span>Row ${i}</span></div>`).join('')}</section>`

async function run(options) {
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } })
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('HeapProfiler.enable')
  await page.setContent(`<!DOCTYPE html><body><p id="other" style="width:200px">Unrelated</p><main id="host">${PANEL(0)}</main></body>`)
  await page.addScriptTag({ path: dist })
  const measure = async () => {
    for (let i = 0; i < 3; i++) await cdp.send('HeapProfiler.collectGarbage')
    const { usedSize } = await cdp.send('Runtime.getHeapUsage')
    const { nodes, jsEventListeners } = await cdp.send('Memory.getDOMCounters')
    return { heapMB: +(usedSize / 1048576).toFixed(1), nodes, listeners: jsEventListeners }
  }
  const capture = (selector = '.panel') => page.evaluate(async ([sel, opts]) => {
    const result = await window.snapdom(document.querySelector(sel), { embedFonts: false, ...opts })
    await result.toPng()
  }, [selector, options])
  const rows = []
  rows.push({ step: 'page loaded', ...(await measure()) })
  await capture()
  rows.push({ step: 'after 1 capture', ...(await measure()) })
  // The app replaces the panel, as a route change or a list re-render does, then pictures the new one.
  for (let n = 1; n <= Number(process.env.PANELS || 10); n++) {
    await page.evaluate((html) => { document.getElementById('host').innerHTML = html }, PANEL(n))
    await capture()
  }
  rows.push({ step: 'after N replaced panels, each captured', ...(await measure()) })
  await page.evaluate(() => { document.getElementById('host').innerHTML = '' })
  rows.push({ step: 'after removing the last panel', ...(await measure()) })
  // A memo is released when another capture touches the LRU (#584), so picture something else.
  await capture('#other')
  rows.push({ step: 'after one more capture of an unrelated element', ...(await measure()) })
  await browser.close()
  return rows
}

for (const [label, options] of [['default (memo)', {}], ['burst: false', { burst: false }]]) {
  console.log(label)
  console.table(await run(options))
}
