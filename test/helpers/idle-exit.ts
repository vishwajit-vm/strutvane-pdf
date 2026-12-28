// Run by test/pool.test.ts in a child process: one real render, then nothing. The process must
// exit on its own although the pool keeps the worker idle for a minute (an idle worker is
// unreferenced), and the worker must print nothing.
import { createElement as h } from 'react'
import { reactPdfDriver } from '../../src/driver.ts'
import { DEFAULT_LIMITS } from '../../src/limits.ts'
import { Document, Image, Page, Text } from '../../src/primitives.ts'
import { RenderPool } from '../../src/render/pool.ts'
import { expandDocument } from '../../src/template/expand.ts'

// SOI, a SOF0 frame of 4×4, SOS, EOI: a header without picture data (fixtures.ts imports vitest,
// so it can't be used here).
const jpeg = Buffer.from([
  0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 8, 0, 4, 0, 4, 1, 1, 0x11, 0, 0xff, 0xda, 0x00, 0x02, 0xff,
  0xd9,
])
const pool = new RenderPool({ idleMs: 60_000 })
// A JPEG header without picture data: react-pdf drops it with a console warning.
const { tree } = expandDocument(
  h(Document, null, h(Page, null, h(Text, null, 'x'), h(Image, { src: jpeg }))),
  { limits: DEFAULT_LIMITS, schemes: [] },
)
const { pages } = await reactPdfDriver({ pool }).render(tree, {
  limits: DEFAULT_LIMITS,
  fonts: [],
  signal: new AbortController().signal,
})
process.exitCode = pages === 1 ? 0 : 1
