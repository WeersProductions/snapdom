// A flex item whose min-width is auto keeps it in the clone unless its row overflows. Its
// min-content floor decides where a wrapping row breaks and how a flex-basis:0 item shares a
// row; min-width:0 let such an item onto a line it does not fit and squeezed its content.
import { describe, it, expect, afterEach } from 'vitest'
import { snapdom } from '../src/index.js'

const mounts = []
afterEach(() => { for (const mount of mounts.splice(0)) mount.remove() })

/** Boxes of the row's items, live and in the clone, relative to the row. */
async function boxes(html) {
  const fixture = document.createElement('div')
  fixture.innerHTML = html
  document.body.append(fixture)
  mounts.push(fixture)
  const root = fixture.firstElementChild
  const read = (row) => [...row.children].map((el) => {
    const r = el.getBoundingClientRect()
    const o = row.getBoundingClientRect()
    return { x: Math.round(r.left - o.left), y: Math.round(r.top - o.top), w: Math.round(r.width) }
  })
  const live = read(root)
  const result = await snapdom(root, { embedFonts: false })
  const svg = new DOMParser().parseFromString(decodeURIComponent(result.url.slice(result.url.indexOf(',') + 1)), 'image/svg+xml').documentElement
  const mount = document.createElement('div')
  document.body.append(mount)
  mounts.push(mount)
  mount.attachShadow({ mode: 'open' }).append(document.importNode(svg, true))
  const row = mount.shadowRoot.querySelector('foreignObject').querySelector('[data-row]')
  return { live, clone: read(row) }
}

describe('flex item min-width:auto floor', () => {
  it('a flex-basis:0 item wraps to its own line in a wrapping row, as live', async () => {
    // 170 + 12 + the item's 200px min-content exceed 318px: live, the item goes to line 2.
    const { live, clone } = await boxes(
      '<div data-row style="display:flex;flex-wrap:wrap;gap:12px;width:318px">' +
      '<div style="width:170px;height:36px;background:red"></div>' +
      '<div style="flex:1 1 0%;background:blue"><i style="display:block;width:200px;height:36px"></i></div>' +
      '</div>')
    expect(live[1]).toEqual({ x: 0, y: 48, w: 318 })
    expect(clone).toEqual(live)
  })

  it('two flex:1 items share a nowrap row by their min-content, as live', async () => {
    // Live, A cannot shrink below its 250px content, so B gets the other 50px.
    const { live, clone } = await boxes(
      '<div data-row style="display:flex;width:300px">' +
      '<div style="flex:1 1 0%;background:red"><i style="display:block;width:250px;height:20px"></i></div>' +
      '<div style="flex:1 1 0%;background:blue"><i style="display:block;width:10px;height:20px"></i></div>' +
      '</div>')
    expect(live.map((b) => b.w)).toEqual([250, 50])
    expect(clone).toEqual(live)
  })
})
