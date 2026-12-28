/**
 * The react-pdf driver's failure paths, with react-pdf replaced by a stand-in: no page count
 * (fail closed), pages and bytes over the limits while streaming, a failing layout, a failing
 * stream, an abort while streaming.
 */
import { Readable } from 'node:stream'
import { createElement as h, type ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_LIMITS } from '../src/limits.ts'

interface Behaviour {
  pages: number | undefined
  chunks: (string | Uint8Array)[]
  layoutError?: Error
  streamError?: Error
}

const behaviour: Behaviour = { pages: 1, chunks: [] }
const destroyed: boolean[] = []

vi.mock('@react-pdf/renderer', async (original) => {
  const actual = await original<typeof import('@react-pdf/renderer')>()
  return {
    ...actual,
    pdf: (element: ReactElement<{ onRender?: (report: unknown) => void }>) => ({
      async toBuffer() {
        if (behaviour.layoutError !== undefined) throw behaviour.layoutError
        if (behaviour.pages !== undefined)
          element.props.onRender?.({
            _INTERNAL__LAYOUT__DATA_: { children: Array.from({ length: behaviour.pages }) },
          })
        else element.props.onRender?.({})
        const stream = Readable.from(
          (async function* () {
            for (const chunk of behaviour.chunks) yield chunk
            if (behaviour.streamError !== undefined) throw behaviour.streamError
          })(),
        )
        const destroy = stream.destroy.bind(stream)
        stream.destroy = (error?: Error) => {
          destroyed.push(true)
          return destroy(error)
        }
        return stream
      },
    }),
  }
})

const { reactPdfDriver } = await import('../src/driver.ts')
const document = h('DOCUMENT', null, h('PAGE', null))

function run(limits = DEFAULT_LIMITS, signal = new AbortController().signal) {
  return reactPdfDriver().render(document, { limits, signal })
}

afterEach(() => {
  behaviour.pages = 1
  behaviour.chunks = []
  delete behaviour.layoutError
  delete behaviour.streamError
  destroyed.length = 0
})

describe('reactPdfDriver', () => {
  it('collects string and byte chunks', async () => {
    behaviour.chunks = ['%PDF-', new TextEncoder().encode('1.7')]
    const result = await run()
    expect(new TextDecoder().decode(result.bytes)).toBe('%PDF-1.7')
    expect(result.pages).toBe(1)
  })

  it('fails closed without a page count', async () => {
    behaviour.pages = undefined
    await expect(run()).rejects.toMatchObject({ code: 'pdf_render_failed' })
    expect(destroyed).toEqual([true])
  })

  it('stops at maxPages before reading the output', async () => {
    behaviour.pages = 3
    await expect(run({ ...DEFAULT_LIMITS, maxPages: 2 })).rejects.toMatchObject({
      code: 'pdf_too_large',
    })
    expect(destroyed).toEqual([true])
  })

  it('stops reading at maxBytes', async () => {
    behaviour.chunks = [new Uint8Array(60), new Uint8Array(60)]
    await expect(run({ ...DEFAULT_LIMITS, maxBytes: 100 })).rejects.toMatchObject({
      code: 'pdf_too_large',
    })
  })

  it('wraps layout and stream failures, keeping the cause', async () => {
    behaviour.layoutError = new Error('yoga')
    await expect(run()).rejects.toMatchObject({
      code: 'pdf_render_failed',
      cause: behaviour.layoutError,
    })
    delete behaviour.layoutError
    behaviour.chunks = ['%PDF-']
    behaviour.streamError = new Error('pdfkit')
    await expect(run()).rejects.toMatchObject({ code: 'pdf_render_failed' })
  })

  it('stops on abort', async () => {
    await expect(run(DEFAULT_LIMITS, AbortSignal.abort(new Error('before')))).rejects.toThrow(
      'before',
    )
    const controller = new AbortController()
    behaviour.chunks = ['%PDF-', '1.7']
    const reason = new Error('during')
    const work = run(DEFAULT_LIMITS, controller.signal)
    controller.abort(reason)
    await expect(work).rejects.toThrow('during')
  })
})
