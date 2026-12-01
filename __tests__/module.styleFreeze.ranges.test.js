import { describe, it, expect, afterEach, vi } from 'vitest'
import { snapdom } from '../src/index.js'
import { isFirefox } from '../src/utils/browser.js'

// WebKit and Chromium update every live Range on each DOM edit in the document, detached trees
// included. freezeOneLine measured each one-line box with a Range of its own, which left one per
// row until the garbage collector came, and every node a frosted copy culled then cost 10 to 20
// times more in WebKit (backdropFilter.js).

describe('one-line pins', () => {
  let root
  afterEach(() => { root?.remove(); vi.restoreAllMocks() })

  // Firefox also measures each row's font inflation with Ranges (freezeInflatedFontSizes), two
  // per row, which this change leaves alone.
  it.skipIf(isFirefox())('measure every row with one Range', async () => {
    root = document.createElement('div')
    root.style.cssText = 'width:300px;font:14px/20px sans-serif'
    root.innerHTML = Array.from({ length: 100 }, (_, i) =>
      `<div style="display:flex;gap:8px"><span>${i}</span><span>Row ${i} with some text</span></div>`).join('')
    document.body.appendChild(root)
    const spy = vi.spyOn(Document.prototype, 'createRange')
    await snapdom(root, { embedFonts: false })
    expect(spy.mock.calls.length).toBe(1)
  })
})
