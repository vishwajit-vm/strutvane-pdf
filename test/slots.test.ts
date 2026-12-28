/**
 * Render slots: concurrency cap, bounded line, busy refusal, cancellation, release once.
 */
import { describe, expect, it } from 'vitest'
import { PdfError } from '../src/errors.ts'
import { RenderSlots } from '../src/slots.ts'

describe('RenderSlots', () => {
  it('runs up to the cap, queues up to the line, refuses the rest', async () => {
    const slots = new RenderSlots({ maxConcurrent: 1, maxQueued: 1 })
    const first = await slots.acquire()
    expect(slots.running).toBe(1)
    const second = slots.acquire()
    expect(slots.waiting).toBe(1)
    await expect(slots.acquire()).rejects.toMatchObject({ code: 'pdf_busy' })
    first()
    first()
    const release = await second
    expect(slots.running).toBe(1)
    expect(slots.waiting).toBe(0)
    release()
    expect(slots.running).toBe(0)
  })

  it('stops waiting when the signal aborts, and refuses an aborted signal', async () => {
    const slots = new RenderSlots({ maxConcurrent: 1, maxQueued: 5 })
    const held = await slots.acquire()
    const controller = new AbortController()
    const waiting = slots.acquire(controller.signal)
    controller.abort(new Error('gone'))
    await expect(waiting).rejects.toThrow('gone')
    expect(slots.waiting).toBe(0)
    await expect(slots.acquire(AbortSignal.abort(new Error('early')))).rejects.toThrow('early')
    held()
    const next = new AbortController()
    const release = await slots.acquire(next.signal)
    next.abort()
    release()
    expect(slots.running).toBe(0)
  })

  it('busy is a PdfError', async () => {
    const slots = new RenderSlots({ maxConcurrent: 1, maxQueued: 0 })
    await slots.acquire()
    await expect(slots.acquire()).rejects.toBeInstanceOf(PdfError)
  })
})
