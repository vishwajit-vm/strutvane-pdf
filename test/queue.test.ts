/**
 * Queued renders: template registration, what is dispatched (plain data, checked targets), the
 * job on the worker (images loaded, stored, retries only for errors that may pass next time),
 * and the job data checked again on the worker.
 */
import { runWithTenant } from '@strutvane/framework/database'
import type { JobCall } from '@strutvane/framework/queue'
import { createElement as h, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { PdfError } from '../src/errors.ts'
import { renderJob } from '../src/job.ts'
import { Image, Text } from '../src/primitives.ts'
import {
  MAX_QUEUED_IMAGES,
  parseJobData,
  RENDER_JOB_NAME,
  type RenderJobData,
} from '../src/service.ts'
import { LinesPdf, makeService, onePage, png } from './helpers/fixtures.ts'

async function failure(work: Promise<unknown>): Promise<PdfError> {
  try {
    await work
  } catch (error) {
    if (error instanceof PdfError) return error
    throw error
  }
  throw new Error('expected a PdfError')
}

function LogoPdf({ title, images }: { title: string; images?: { logo?: Buffer } }): ReactNode {
  return onePage(
    h(Text, null, title),
    images?.logo === undefined ? null : h(Image, { src: images.logo }),
  )
}

function queued(config: unknown = {}) {
  const calls: JobCall[] = []
  let harness: ReturnType<typeof makeService> | undefined
  const job = renderJob(
    () => {
      if (harness === undefined) throw new Error('no service')
      return harness.service
    },
    { connection: null, queue: null, tries: 3, timeout: 120 },
  )
  harness = makeService(config, () => ({
    job,
    dispatch: async (call) => {
      calls.push(call)
      return 'job-1'
    },
  }))
  return { ...harness, calls, job }
}

function context(signal = new AbortController().signal) {
  const fail = vi.fn()
  const warn = vi.fn()
  return {
    ctx: { signal, fail, log: { warn } } as unknown as Parameters<
      ReturnType<typeof renderJob>['perform']
    >[1],
    fail,
    warn,
  }
}

describe('templates', () => {
  it('registers named templates', () => {
    const { service } = makeService()
    service.template('invoice', LinesPdf).template('invoice', LinesPdf).template('logo', LogoPdf)
    expect(service.templates()).toEqual(['invoice', 'logo'])
    expect(() => service.template('invoice', LogoPdf)).toThrow(PdfError)
    expect(() => service.template('Bad Name', LinesPdf)).toThrow(PdfError)
    expect(() => service.template('x', 'nope' as unknown as typeof LinesPdf)).toThrow(PdfError)
  })
})

describe('queue', () => {
  it('dispatches plain, checked data with the configured connection and queue', async () => {
    const { service, calls, job } = queued({ queue: { connection: 'redis', queue: 'pdfs' } })
    service.template('logo', LogoPdf)
    const id = await service.queue(
      'logo',
      { title: 'Hi' },
      { key: 'out/a.pdf', images: { logo: 'branding/logo.png' }, delay: 30 },
    )
    expect(id).toBe('job-1')
    expect(calls).toHaveLength(1)
    const call = calls[0]
    expect(call?.job).toBe(job)
    expect(job.name).toBe(RENDER_JOB_NAME)
    expect(RENDER_JOB_NAME).toBe('pdf.render')
    expect(call?.options).toEqual({ connection: 'redis', queue: 'pdfs', delay: 30 })
    expect(call?.data).toEqual({
      template: 'logo',
      props: { title: 'Hi' },
      key: 'out/a.pdf',
      disk: null,
      visibility: 'private',
      images: { logo: 'branding/logo.png' },
    })
    await service.queue(
      'logo',
      { title: 'x' },
      { key: 'b.pdf', disk: 'other', visibility: 'public' },
    )
    expect(calls[1]?.options).toEqual({ connection: 'redis', queue: 'pdfs' })
    expect(calls[1]?.data).toMatchObject({ disk: 'other', visibility: 'public', images: {} })
  })

  it('refuses before dispatching', async () => {
    const { service, calls } = queued()
    service.template('logo', LogoPdf)
    expect((await failure(service.queue('missing', {}, { key: 'a.pdf' }))).code).toBe(
      'pdf_unknown_template',
    )
    expect((await failure(service.queue('logo', {}, { key: '../a.pdf' }))).code).toBe(
      'pdf_invalid_target',
    )
    expect((await failure(service.queue('logo', {}, { key: 'a.pdf', disk: 'nope' }))).code).toBe(
      'pdf_invalid_target',
    )
    expect(
      (await failure(service.queue('logo', {}, { key: 'a.pdf', images: { 'bad-name': 'x.png' } })))
        .code,
    ).toBe('pdf_invalid_target')
    expect(
      (await failure(service.queue('logo', {}, { key: 'a.pdf', images: { logo: '../x.png' } })))
        .code,
    ).toBe('pdf_invalid_target')
    const many = Object.fromEntries(
      Array.from({ length: MAX_QUEUED_IMAGES + 1 }, (_, i) => [`i${i}`, 'x.png']),
    )
    expect((await failure(service.queue('logo', {}, { key: 'a.pdf', images: many }))).code).toBe(
      'pdf_invalid_target',
    )
    for (const props of [{ at: new Date() }, { fn: () => 1 }, { password: 'x' }]) // trufflehog:ignore
      expect((await failure(service.queue('logo', props, { key: 'a.pdf' }))).code).toBe(
        'pdf_template_invalid',
      )
    expect(calls).toEqual([])
  })

  it("refuses tenants' keys outside a tenant context at dispatch, for the file and its images", async () => {
    const { service, calls } = queued()
    service.template('logo', LogoPdf)
    const team = 'tenants/01937e2a-0000-7000-8000-00000000000b/'
    for (const target of [
      { key: `${team}a.pdf` },
      { key: 'a.pdf', images: { logo: `${team}logo.png` } },
    ]) {
      const error = await failure(service.queue('logo', { title: 'x' }, target))
      expect(error.code).toBe('pdf_invalid_target')
      expect(error.detailKey).toBe('pdf.detail.key_tenants')
    }
    expect(calls).toEqual([])
    // Inside a tenant context every key is confined to that team's folder: dispatched.
    await runWithTenant('01937e2a-0000-7000-8000-00000000000b', () =>
      service.queue('logo', { title: 'x' }, { key: `${team}a.pdf` }),
    )
    expect(calls).toHaveLength(1)
  })

  it('refuses props that already carry images when the target loads images', async () => {
    const { service, calls } = queued()
    service.template('logo', LogoPdf)
    const error = await failure(
      service.queue(
        'logo',
        { title: 'x', images: { logo: 'mine' } },
        { key: 'a.pdf', images: { logo: 'branding/logo.png' } },
      ),
    )
    expect(error.code).toBe('pdf_template_invalid')
    expect(error.detailKey).toBe('pdf.detail.queue_props_images')
    expect(error.hintKey).toBe('pdf.hint.queue_props_images')
    for (const props of [[1, 2], ['a']])
      expect(
        (await failure(service.queue('logo', props as unknown as object, { key: 'a.pdf' }))).code,
      ).toBe('pdf_template_invalid')
    expect(calls).toEqual([])
    // Without target images, an images prop is just data.
    await service.queue('logo', { title: 'x', images: { note: 'kept' } }, { key: 'a.pdf' })
    expect(calls[0]?.data).toMatchObject({ props: { images: { note: 'kept' } }, images: {} })
  })

  it('needs a queue', async () => {
    const { service } = makeService()
    service.template('logo', LogoPdf)
    expect((await failure(service.queue('logo', {}, { key: 'a.pdf' }))).code).toBe(
      'pdf_queue_unavailable',
    )
  })
})

describe('the job', () => {
  it('renders on the worker with images from the disk, and stores', async () => {
    const { service, storage, calls, job } = queued()
    service.template('logo', LogoPdf)
    await storage.disk().put('branding/logo.png', png(4, 4))
    await service.queue(
      'logo',
      { title: 'Hi' },
      { key: 'out/a.pdf', images: { logo: 'branding/logo.png' } },
    )
    const { ctx, fail } = context()
    await job.perform(calls[0]?.data, ctx)
    expect(fail).not.toHaveBeenCalled()
    expect(await storage.disk().exists('out/a.pdf')).toBe(true)
    await service.queue('logo', { title: 'Hi' }, { key: 'out/b.pdf', disk: 'other' })
    await job.perform(calls[1]?.data, context().ctx)
    expect(await storage.disk('other').exists('out/b.pdf')).toBe(true)
  })

  it('fails for good on errors the same data will always hit', async () => {
    const { service, storage, job } = queued()
    service.template('logo', LogoPdf)
    const data: RenderJobData = {
      template: 'logo',
      props: { title: 'x' },
      key: 'a.pdf',
      disk: null,
      visibility: 'private',
      images: { logo: 'missing.png' },
    }
    const { ctx, fail, warn } = context()
    await job.perform(data, ctx)
    expect(fail).toHaveBeenCalledWith('pdf_content_refused')
    expect(warn).toHaveBeenCalledWith('pdf: queued render failed for good', {
      code: 'pdf_content_refused',
    })
    const unknown = context()
    await job.perform({ ...data, template: 'gone', images: {} }, unknown.ctx)
    expect(unknown.fail).toHaveBeenCalledWith('pdf_unknown_template')
    const bad = context()
    await job.perform({ nope: true }, bad.ctx)
    expect(bad.fail).toHaveBeenCalledWith('pdf_template_invalid')
    expect(await storage.disk().exists('a.pdf')).toBe(false)
  })

  it('does not retry a timeout or a renderer failure: another attempt would spend the time again', async () => {
    for (const code of ['pdf_timeout', 'pdf_render_failed'] as const) {
      const slow = queued({ driver: 'slow' })
      slow.service.extend({
        name: 'slow',
        async render() {
          throw new PdfError(code)
        },
      })
      slow.service.template('lines', LinesPdf)
      const { ctx, fail } = context()
      await slow.job.perform(
        {
          template: 'lines',
          props: { lines: ['a'] },
          key: 'a.pdf',
          disk: null,
          visibility: 'private',
          images: {},
        },
        ctx,
      )
      expect(fail).toHaveBeenCalledWith(code)
    }
  })

  it('retries errors that may pass next time', async () => {
    const { service, job } = queued({ limits: { maxConcurrent: 1, maxQueued: 1 } })
    service.template('lines', LinesPdf)
    const flaky = queued({ driver: 'flaky' })
    flaky.service.extend({
      name: 'flaky',
      async render() {
        throw new PdfError('pdf_busy')
      },
    })
    flaky.service.template('lines', LinesPdf)
    const data = {
      template: 'lines',
      props: { lines: ['a'] },
      key: 'a.pdf',
      disk: null,
      visibility: 'private',
      images: {},
    }
    const { ctx, fail } = context()
    await expect(flaky.job.perform(data, ctx)).rejects.toMatchObject({ code: 'pdf_busy' })
    expect(fail).not.toHaveBeenCalled()
    await expect(
      job.perform(data, context(AbortSignal.abort(new Error('shutdown'))).ctx),
    ).rejects.toThrow('shutdown')
  })
})

describe('parseJobData', () => {
  const good = {
    template: 'logo',
    props: {},
    key: 'a.pdf',
    disk: null,
    visibility: 'private',
    images: {},
  }
  it('accepts the shape queue() writes', () => {
    expect(parseJobData(good)).toEqual(good)
    expect(parseJobData({ ...good, disk: 'other', images: { logo: 'x.png' } }).disk).toBe('other')
  })

  it.each([
    null,
    [],
    'x',
    { ...good, extra: 1 },
    { template: 'logo' },
    { ...good, template: 'Bad' },
    { ...good, props: [] },
    { ...good, props: null },
    { ...good, key: 1 },
    { ...good, disk: 'Bad!' },
    { ...good, disk: 1 },
    { ...good, visibility: 'world' },
    { ...good, images: [] },
    { ...good, images: { 'a-b': 'x' } },
    { ...good, images: { a: 1 } },
    {
      ...good,
      images: Object.fromEntries(
        Array.from({ length: MAX_QUEUED_IMAGES + 1 }, (_, i) => [`i${i}`, 'x']),
      ),
    },
  ])('refuses %j', (data) => {
    expect(() => parseJobData(data)).toThrow(PdfError)
  })
})
