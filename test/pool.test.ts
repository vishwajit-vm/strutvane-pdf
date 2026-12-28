/**
 * The render pool, with real worker threads: a stand-in worker drives every failure path (a
 * render that never ends is terminated, one that eats memory hits the heap cap, crashes and
 * exits fail closed, odd replies are not trusted), and the real worker renders, is reused, and
 * keeps the main thread free while it lays out.
 */
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { createElement as h } from 'react'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { reactPdfDriver } from '../src/driver.ts'
import type { PdfError } from '../src/errors.ts'
import type { PdfFont } from '../src/fonts.ts'
import { DEFAULT_LIMITS, type PdfLimits } from '../src/limits.ts'
import { Document, Page, Text } from '../src/primitives.ts'
import { errorName, RenderPool } from '../src/render/pool.ts'
import { expandDocument, type PdfNode } from '../src/template/expand.ts'
import { makeService } from './helpers/fixtures.ts'

const fake = new RenderPool({ workerUrl: new URL('./helpers/fake-worker.mjs', import.meta.url) })
const real = new RenderPool({ maxIdle: 1 })

afterAll(async () => {
  await fake.close()
  await real.close()
})

const node = (type: string): PdfNode => ({ type, props: {}, children: [] })
const font: PdfFont = {
  family: 'F',
  src: 'data:font/ttf;base64,AQ==',
  fontWeight: 400,
  fontStyle: 'normal',
}

function run(
  type: string,
  options: {
    limits?: Partial<PdfLimits>
    signal?: AbortSignal
    fonts?: PdfFont[]
    pool?: RenderPool
  } = {},
) {
  return (options.pool ?? fake).run({
    tree: node(type),
    limits: { ...DEFAULT_LIMITS, ...options.limits },
    fonts: options.fonts ?? [],
    signal: options.signal ?? new AbortController().signal,
  })
}

describe('the pool, with a stand-in worker', () => {
  it('returns a reply and keeps the worker for the next render', async () => {
    await expect(run('OK')).resolves.toEqual({ bytes: expect.any(Uint8Array), pages: 1 })
    expect(fake.size).toEqual({ idle: 1, busy: 0 })
    await run('OK')
    expect(fake.size).toEqual({ idle: 1, busy: 0 })
  })

  it('sends fonts only when the worker does not have that list yet', async () => {
    const pool = new RenderPool({
      workerUrl: new URL('./helpers/fake-worker.mjs', import.meta.url),
    })
    try {
      expect((await run('FONTS', { pool, fonts: [font] })).pages).toBe(2)
      expect((await run('FONTS', { pool, fonts: [font] })).pages).toBe(0)
      expect((await run('FONTS', { pool, fonts: [] })).pages).toBe(1)
    } finally {
      await pool.close()
    }
  })

  it('terminates a render that never ends when the signal aborts', async () => {
    const reason = new Error('deadline')
    const started = performance.now()
    await expect(run('HANG', { signal: AbortSignal.timeout(300) })).rejects.toMatchObject({
      name: 'TimeoutError',
    })
    const controller = new AbortController()
    const work = run('HANG', { signal: controller.signal })
    setTimeout(() => controller.abort(reason), 100)
    await expect(work).rejects.toBe(reason)
    expect(performance.now() - started).toBeLessThan(30_000)
    expect(fake.size.busy).toBe(0)
    await expect(run('OK', { signal: AbortSignal.abort(reason) })).rejects.toBe(reason)
  })

  it('stops a render that passes its heap cap', async () => {
    await expect(run('OOM', { limits: { maxMemoryMb: 64 } })).rejects.toMatchObject({
      code: 'pdf_too_large',
      message: expect.stringContaining('64 MiB'),
    })
  })

  it('fails closed when the worker crashes or exits', async () => {
    await expect(run('THROW')).rejects.toMatchObject({ code: 'pdf_render_failed' })
    await expect(run('EXIT')).rejects.toMatchObject({ code: 'pdf_render_failed' })
    expect(fake.size.busy).toBe(0)
  })

  it('keeps known error codes and catalog keys, and refuses to trust anything else', async () => {
    const known = await run('KNOWN').catch((error: unknown) => error)
    expect(known).toMatchObject({
      code: 'pdf_too_large',
      detailKey: 'pdf.detail.pages',
      hintKey: 'pdf.hint.reinstall',
      message: 'The document has more than 7 pages (limits.maxPages).',
    })
    // Only short primitive params with lowercase names cross from the worker.
    expect((known as PdfError).params).toEqual({ max: 7, long: 'y'.repeat(128) })
    // A key of the wrong family, free text or odd params: the code's own texts.
    await expect(run('FORGED')).rejects.toMatchObject({
      code: 'pdf_too_large',
      detailKey: 'pdf.too_large.title',
      hintKey: 'pdf.too_large.hint',
      params: {},
    })
    await expect(run('BADCODE')).rejects.toMatchObject({
      code: 'pdf_render_failed',
      message: 'The renderer failed (unknown).',
    })
    await expect(run('UNEXPECTED')).rejects.toMatchObject({
      code: 'pdf_render_failed',
      message: 'The renderer failed (TypeError).',
    })
  })

  it('settles a failed render only after its worker has stopped', async () => {
    const order: string[] = []
    const terminate = Worker.prototype.terminate
    const spy = vi.spyOn(Worker.prototype, 'terminate').mockImplementation(function (this: Worker) {
      return terminate.call(this).then((code) => {
        order.push('stopped')
        return code
      })
    })
    try {
      const controller = new AbortController()
      const work = run('HANG', { signal: controller.signal }).catch(() => order.push('settled'))
      setTimeout(() => controller.abort(new Error('deadline')), 100)
      await work
      expect(order).toEqual(['stopped', 'settled'])
    } finally {
      spy.mockRestore()
    }
  })

  it('fails closed, without leaking a busy worker, when the tree cannot be cloned', async () => {
    const tree: PdfNode = { type: 'OK', props: { style: { color: () => 'red' } }, children: [] }
    await expect(
      fake.run({ tree, limits: DEFAULT_LIMITS, fonts: [], signal: new AbortController().signal }),
    ).rejects.toMatchObject({
      code: 'pdf_render_failed',
      message: 'The document could not be handed to the render worker.',
    })
    expect(fake.size.busy).toBe(0)
  })

  it('ignores replies to other jobs', async () => {
    await expect(run('STRAY')).resolves.toMatchObject({ pages: 1 })
  })

  it('keeps at most maxIdle workers, for at most idleMs', async () => {
    const pool = new RenderPool({
      workerUrl: new URL('./helpers/fake-worker.mjs', import.meta.url),
      maxIdle: 1,
      idleMs: 200,
    })
    try {
      await Promise.all([run('OK', { pool }), run('OK', { pool }), run('OK', { pool })])
      expect(pool.size).toEqual({ idle: 1, busy: 0 })
      await new Promise((resolve) => setTimeout(resolve, 600))
      expect(pool.size).toEqual({ idle: 0, busy: 0 })
      await run('OK', { pool, limits: { maxMemoryMb: 128 } })
      await run('OK', { pool, limits: { maxMemoryMb: 256 } })
      expect(pool.size.idle).toBe(1)
    } finally {
      await pool.close()
    }
    expect(pool.size).toEqual({ idle: 0, busy: 0 })
  })

  it('fails busy renders when it closes', async () => {
    const pool = new RenderPool({
      workerUrl: new URL('./helpers/fake-worker.mjs', import.meta.url),
    })
    const work = run('HANG', { pool })
    await new Promise((resolve) => setTimeout(resolve, 100))
    await pool.close()
    await expect(work).rejects.toMatchObject({ code: 'pdf_render_failed' })
  })
})

describe('the real worker', () => {
  const tree = (lines: number, limits: Partial<PdfLimits> = {}) =>
    expandDocument(
      h(
        Document,
        null,
        h(Page, null, ...Array.from({ length: lines }, (_, i) => h(Text, { key: i }, `line ${i}`))),
      ),
      { limits: { ...DEFAULT_LIMITS, ...limits }, schemes: [] },
    ).tree

  it('renders, and is reused', async () => {
    const driver = reactPdfDriver({ pool: real })
    const signal = new AbortController().signal
    const first = await driver.render(tree(3), { limits: DEFAULT_LIMITS, fonts: [], signal })
    expect(new TextDecoder().decode(first.bytes.subarray(0, 5))).toBe('%PDF-')
    expect(first.pages).toBe(1)
    expect(real.size).toEqual({ idle: 1, busy: 0 })
    const second = await driver.render(tree(200), { limits: DEFAULT_LIMITS, fonts: [], signal })
    expect(second.pages).toBeGreaterThan(1)
  })

  it('reports render errors with their code', async () => {
    const driver = reactPdfDriver({ pool: real })
    await expect(
      driver.render(tree(200), {
        limits: { ...DEFAULT_LIMITS, maxPages: 1 },
        fonts: [],
        signal: new AbortController().signal,
      }),
    ).rejects.toMatchObject({ code: 'pdf_too_large', message: expect.stringContaining('maxPages') })
  })

  it('lets the process exit while a worker idles, and the worker prints nothing', () => {
    const script = fileURLToPath(new URL('./helpers/idle-exit.ts', import.meta.url))
    const started = performance.now()
    const result = spawnSync(process.execPath, [script], { encoding: 'utf8', timeout: 45_000 })
    expect(result.status).toBe(0)
    // The pool keeps idle workers for 60 s there; exiting well before proves they are unreferenced.
    expect(performance.now() - started).toBeLessThan(45_000)
    expect(result.stdout).toBe('')
    expect(result.stderr.replace(/^\(node:\d+\) ExperimentalWarning.*\n?/gm, '')).not.toMatch(
      /warn|error|jpeg|image/i,
    )
  })

  it('times out a slow layout for real, and the main thread stays free meanwhile', async () => {
    const limits = {
      maxNodes: 200_000,
      maxTextLength: 20_000_000,
      maxPages: 10_000,
      timeoutMs: 1_000,
    }
    const { service } = makeService({ limits })
    let ticks = 0
    const timer = setInterval(() => {
      ticks += 1
    }, 50)
    const started = performance.now()
    try {
      await expect(
        service.render(
          () => h(Document, null, h(Page, null, h(Text, null, 'word '.repeat(1_500_000)))),
          {},
        ),
      ).rejects.toMatchObject({ code: 'pdf_timeout' })
    } finally {
      clearInterval(timer)
    }
    const elapsed = performance.now() - started
    expect(elapsed).toBeLessThan(15_000)
    // The interval kept firing while the worker laid out (a blocked loop would give ~0 ticks).
    expect(ticks).toBeGreaterThan(Math.floor(Math.min(elapsed, 1_000) / 50 / 4))
  })
})

describe('errorName', () => {
  it('keeps an identifier of at most 64 characters, else unknown', () => {
    expect(errorName('TypeError')).toBe('TypeError')
    expect(errorName('Bad name: with the message')).toBe('Badnamewiththemessage')
    expect(errorName('x'.repeat(100))).toHaveLength(64)
    expect(errorName('')).toBe('unknown')
    expect(errorName('!!!')).toBe('unknown')
    expect(errorName(undefined)).toBe('unknown')
  })
})
