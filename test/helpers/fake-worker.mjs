// A stand-in render worker for test/pool.test.ts: the document's type picks a behaviour, so every
// path of the pool (hang, out of memory, crash, exit, odd replies) runs fast and on purpose.
import { parentPort } from 'node:worker_threads'

const port = parentPort

function spin() {
  let n = 0
  for (;;) n = (n + 1) % 1_000_000
}

function grow() {
  const keep = []
  for (;;) keep.push(Array.from({ length: 100_000 }, (_, i) => ({ i, s: `x${i}` })))
}

port?.on('message', (job) => {
  const mode = job.tree.type
  const ok = (pages) => ({
    id: job.id,
    ok: true,
    bytes: new Uint8Array([37, 80, 68, 70, 45]),
    pages,
  })
  if (mode === 'HANG') spin()
  else if (mode === 'OOM') grow()
  else if (mode === 'EXIT') process.exit(3)
  else if (mode === 'THROW')
    setImmediate(() => {
      throw new Error('boom')
    })
  else if (mode === 'UNEXPECTED')
    port.postMessage({ id: job.id, ok: false, error: { unexpected: 'TypeError' } })
  else if (mode === 'BADCODE')
    port.postMessage({
      id: job.id,
      ok: false,
      error: { code: 'nope', detail: 'pdf.detail.pages', hint: 'pdf.hint.reinstall', params: {} },
    })
  else if (mode === 'KNOWN')
    port.postMessage({
      id: job.id,
      ok: false,
      error: {
        code: 'pdf_too_large',
        detail: 'pdf.detail.pages',
        hint: 'pdf.hint.reinstall',
        params: { max: 7, nested: { a: 1 }, Bad: 'x', long: 'y'.repeat(500), nan: Number.NaN },
      },
    })
  else if (mode === 'FORGED')
    port.postMessage({
      id: job.id,
      ok: false,
      error: {
        code: 'pdf_too_large',
        detail: 'pdf.issue.remote_image',
        hint: 'Any text at all',
        params: 'not an object',
      },
    })
  else if (mode === 'STRAY') {
    port.postMessage({ ...ok(99), id: job.id + 1000 })
    port.postMessage(ok(1))
  } else if (mode === 'FONTS')
    port.postMessage(ok(job.fonts === undefined ? 0 : job.fonts.length + 1))
  else port.postMessage(ok(1))
})
