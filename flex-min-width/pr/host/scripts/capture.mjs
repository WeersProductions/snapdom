// Live screenshot vs snapdom capture for the demo pages in ./cases, per engine and per snapdom build.
//
// Usage (see run.sh):
//   node capture.mjs --out <dir> --build main=<snapdom tree> --build branch=<snapdom tree> [--pw <tree with playwright>]
// Env: ENGINES=chromium,firefox,webkit (default all three), CASES=406,429 (default all).
//
// Each <snapdom tree> is a checkout with a compiled dist/ (npm run compile); the page imports
// <tree>/dist/snapdom.mjs. For every case and engine it writes, into <out>/raw/:
//   <case>-<engine>-live.png               Playwright's screenshot of #target
//   <case>-<engine>-<build>[-<variant>].png  (await snapdom(#target, options)).toPng()
// and <out>/raw/manifest.json with the build hashes, options, sizes and live boxes.
// Every capture runs in a fresh page, so no cache is shared between builds or variants.
import { createServer } from 'node:http'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const here = dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const opt = (name) => args.flatMap((a, i) => (a === `--${name}` ? [args[i + 1]] : []))
const outDir = opt('out')[0]
const builds = Object.fromEntries(opt('build').map((s) => s.split('=')))
if (!outDir || !Object.keys(builds).length) throw new Error('usage: --out <dir> --build name=<tree> ...')
const pwTree = opt('pw')[0] || Object.values(builds)[0]
const pw = createRequire(join(pwTree, 'package.json'))('playwright')
// The label page loads cases/fonts/inter-400.woff2 (a copy of snapdom's test fixture), relatively,
// so the pages also open from any static host.
const fontsDir = join(here, 'cases/fonts')

// The capture options are the same for every case: { embedFonts: false }, as in the #581 demos.
// Only the label case uses a web font; it also runs with snapdom's defaults (embedFonts 'auto',
// which embeds the web fonts the element uses) as a control (drift-compare.png).
const OPTIONS = { embedFonts: false }
const CASES = [
  { name: '406', dpr: 1 },
  { name: '429', dpr: 2 }, // the report is about devicePixelRatio 2
  { name: '484', dpr: 1 },
  { name: '491', dpr: 1 },
  { name: '520', dpr: 1 },
  { name: 'label', dpr: 1, variants: { embedded: {} } },
  { name: 'wrap', dpr: 1 },
  { name: 'share', dpr: 1 },
]
const only = process.env.CASES ? process.env.CASES.split(',') : null
const engines = (process.env.ENGINES || 'chromium,firefox,webkit').split(',')

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x')
  try {
    let m
    if ((m = url.pathname.match(/^\/build\/([^/]+)\/snapdom\.mjs$/)) && builds[m[1]]) {
      res.writeHead(200, { 'content-type': 'text/javascript' })
      res.end(await readFile(join(builds[m[1]], 'dist/snapdom.mjs')))
    } else if ((m = url.pathname.match(/^\/cases\/fonts\/([\w.-]+\.woff2)$/))) {
      res.writeHead(200, { 'content-type': 'font/woff2', 'access-control-allow-origin': '*' })
      res.end(await readFile(join(fontsDir, m[1])))
    } else if ((m = url.pathname.match(/^\/cases\/([\w-]+\.html)$/))) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(await readFile(join(here, 'cases', m[1])))
    } else {
      res.writeHead(404); res.end()
    }
  } catch {
    res.writeHead(404); res.end()
  }
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const origin = `http://127.0.0.1:${server.address().port}`
const rawDir = join(outDir, 'raw')
await mkdir(rawDir, { recursive: true })

const manifest = { options: OPTIONS, builds: {}, engines: {}, captures: [] }
for (const [name, tree] of Object.entries(builds)) {
  const dist = await readFile(join(tree, 'dist/snapdom.mjs'))
  const git = (...a) => execFileSync('git', ['-C', tree, ...a], { encoding: 'utf8' }).trim()
  manifest.builds[name] = {
    commit: git('rev-parse', 'HEAD'),
    describe: git('log', '-1', '--format=%h %s'),
    dirty: git('status', '--porcelain', '--', 'src').length > 0,
    version: JSON.parse(await readFile(join(tree, 'package.json'), 'utf8')).version,
    distSha256: createHash('sha256').update(dist).digest('hex'),
  }
}

async function openCase(browser, c) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 800 }, deviceScaleFactor: c.dpr })
  const page = await context.newPage()
  await page.goto(`${origin}/cases/case-${c.name}.html`)
  await page.evaluate(async () => { await (window.ready || document.fonts.ready); await document.fonts.ready })
  return { context, page }
}

for (const engine of engines) {
  const browser = await pw[engine].launch()
  manifest.engines[engine] = browser.version()
  for (const c of CASES) {
    if (only && !only.includes(c.name)) continue
    const base = `${c.name}-${engine}`
    {
      const { context, page } = await openCase(browser, c)
      const target = page.locator('#target')
      await target.screenshot({ path: join(rawDir, `${base}-live.png`) })
      const box = await page.evaluate(() => {
        const r = document.querySelector('#target').getBoundingClientRect()
        return { x: r.x, y: r.y, width: r.width, height: r.height, dpr: devicePixelRatio }
      })
      manifest.captures.push({ case: c.name, engine, build: 'live', file: `${base}-live.png`, box })
      await context.close()
    }
    const variants = { '': OPTIONS, ...(c.variants || {}) }
    for (const build of Object.keys(builds)) {
      for (const [variant, options] of Object.entries(variants)) {
        const { context, page } = await openCase(browser, c)
        const errors = []
        page.on('pageerror', (e) => errors.push(String(e)))
        const src = await page.evaluate(async ([build, options]) => {
          const { snapdom } = await import(`/build/${build}/snapdom.mjs`)
          const result = await snapdom(document.querySelector('#target'), options)
          return (await result.toPng()).src
        }, [build, options])
        const file = `${base}-${build}${variant ? '-' + variant : ''}.png`
        await writeFile(join(rawDir, file), Buffer.from(src.slice(src.indexOf(',') + 1), 'base64'))
        manifest.captures.push({ case: c.name, engine, build, variant: variant || 'default', options, file, errors })
        await context.close()
        console.log(engine, c.name, build, variant || 'default', errors.length ? errors : '')
      }
    }
  }
  await browser.close()
}
server.close()
await writeFile(join(rawDir, 'manifest.json'), JSON.stringify(manifest, null, 2))
