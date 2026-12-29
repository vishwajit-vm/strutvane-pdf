/**
 * The provider in a real booted v2 `Application`: config read and checked, `pdf()` bound, errors
 * registered, fonts read at boot, the render job registered on the app's queue, storage through
 * the app's own disks.
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  type AnyProvider,
  Application,
  defineConfig,
  ServiceProvider,
  StorageManagerToken,
} from '@strutvane/framework'
import {
  defineMessages,
  ErrorRegistryToken,
  LoggerToken,
  MessagesToken,
  runWithContext,
} from '@strutvane/framework/core'
import { QueueManagerToken } from '@strutvane/framework/queue'
import { afterEach, describe, expect, it } from 'vitest'
import { pagesError } from '../src/errors.ts'
import { PDF_MESSAGES } from '../src/messages.ts'
import { pdf } from '../src/pdf.ts'
import providerDefault, { PdfServiceProvider, PdfServiceToken } from '../src/provider.ts'
import { RENDER_JOB_NAME } from '../src/service.ts'
import { LinesPdf, MemoryLogger, tempDir } from './helpers/fixtures.ts'

const APP_KEY = `base64:${randomBytes(32).toString('base64')}`
const apps: Application[] = []

afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown()
})

async function boot(
  pdfConfig?: unknown,
  files: Record<string, string | Uint8Array> = {},
  more: Record<string, Record<string, unknown>> = {},
  appProviders: readonly AnyProvider[] = [],
) {
  const basePath = tempDir('pdf-app-')
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(basePath, path, '..'), { recursive: true })
    writeFileSync(join(basePath, path), content)
  }
  const app = Application.configure({
    basePath,
    env: { APP_ENV: 'testing', APP_KEY, APP_URL: 'http://localhost' },
  })
    .withConfig({
      app: defineConfig(() => ({
        name: 'pdf',
        env: 'testing',
        debug: false,
        url: 'http://localhost',
        key: APP_KEY,
      })),
      ...(pdfConfig === undefined
        ? {}
        : { pdf: defineConfig(() => pdfConfig as Record<string, unknown>) }),
      ...Object.fromEntries(
        Object.entries(more).map(([name, value]) => [name, defineConfig(() => value)]),
      ),
    })
    .withProviders([...appProviders, PdfServiceProvider])
    .create()
  const logger = new MemoryLogger()
  app.container.value(LoggerToken, logger)
  apps.push(app)
  await app.boot()
  return { app, logger, basePath }
}

describe('PdfServiceProvider', () => {
  it('binds the service, registers errors and the render job', async () => {
    const { app } = await boot({ limits: { maxPages: 3 } })
    expect(providerDefault).toBe(PdfServiceProvider)
    const service = app.make(PdfServiceToken)
    expect(service.settings.limits.maxPages).toBe(3)
    expect(app.make(PdfServiceToken)).toBe(service)
    const provider = new PdfServiceProvider()
    expect(provider.settings).toBeUndefined()
    expect(await app.run(async () => pdf())).toBe(service)
    expect(app.make(ErrorRegistryToken).get('pdf_too_large')?.status).toBe(413)
    expect(app.make(QueueManagerToken).jobs.get(RENDER_JOB_NAME)?.name).toBe(RENDER_JOB_NAME)
  })

  it('renders and stores through the app’s own disks', async () => {
    const { app } = await boot()
    const file = await app.run(() =>
      pdf().store(LinesPdf, { lines: ['a'] }, { key: 'invoices/1.pdf' }),
    )
    expect(file.contentType).toBe('application/pdf')
    expect(await app.make(StorageManagerToken).disk().exists('invoices/1.pdf')).toBe(true)
  })

  it('queues a render on the app’s queue', async () => {
    const { app } = await boot()
    const service = app.make(PdfServiceToken)
    service.template('lines', LinesPdf)
    const id = await app.run(() =>
      service.queue('lines', { lines: ['a'] }, { key: 'queued/1.pdf' }),
    )
    expect(typeof id).toBe('string')
    // The testing queue runs jobs at once: the file is there.
    expect(await app.make(StorageManagerToken).disk().exists('queued/1.pdf')).toBe(true)
  })

  it('fails the boot on bad config and missing fonts', async () => {
    await expect(boot({ nope: 1 })).rejects.toMatchObject({ cause: { code: 'pdf_invalid_config' } })
    await expect(
      boot({ fonts: [{ family: 'Inter', src: 'resources/fonts/missing.ttf' }] }),
    ).rejects.toMatchObject({
      cause: { code: 'pdf_invalid_config' },
    })
  })

  it('reads fonts at boot', async () => {
    const { app } = await boot(
      { fonts: [{ family: 'Brand', src: 'resources/fonts/brand.ttf' }] },
      { 'resources/fonts/brand.ttf': new Uint8Array([0, 1, 0, 0]) },
    )
    const service = app.make(PdfServiceToken)
    expect(service.settings.fonts[0]?.family).toBe('Brand')
    expect(service.fonts).toEqual([
      expect.objectContaining({ family: 'Brand', src: 'data:font/ttf;base64,AAEAAA==' }),
    ])
  })

  it("refuses tenants' keys outside a tenant context, whatever the tenancy config", async () => {
    const key = 'tenants/01937e2a-0000-7000-8000-00000000000b/x.pdf'
    for (const tenancy of [undefined, { enabled: true }, { enabled: false }]) {
      const { app } = await boot(undefined, {}, tenancy === undefined ? {} : { tenancy })
      await expect(
        app.run(() => pdf().store(LinesPdf, { lines: ['a'] }, { key })),
      ).rejects.toMatchObject({ code: 'pdf_invalid_target' })
    }
  })

  it("registers the pdf.* catalog; an app provider's boot() rewords it; problem() follows the locale", async () => {
    const plain = await boot()
    const messages = plain.app.make(MessagesToken)
    expect(messages.format('pdf.too_large.title')).toBe(PDF_MESSAGES['pdf.too_large.title'])
    expect(messages.format('pdf.detail.pages', { max: 2 })).toBe(
      'The document has more than 2 pages (limits.maxPages).',
    )

    // The way src/messages.ts documents (#9): the app's own provider adds its catalogs in
    // boot(). It is listed BEFORE the package's provider on purpose: every register() runs
    // before any boot(), so the app's English text still replaces the package's for the same
    // key, and keys the app leaves alone keep the package's text.
    class AppMessagesProvider extends ServiceProvider {
      override boot(app: Application): void {
        app.addMessages(
          defineMessages('en', { 'pdf.too_large.title': 'This PDF is too big' }),
          defineMessages('pt', {
            'pdf.too_large.title': 'O documento é grande demais',
            'pdf.detail.pages': 'O documento tem mais de {max} páginas.',
          }),
        )
      }
    }
    const { app } = await boot(undefined, {}, {}, [AppMessagesProvider])
    const body = async (locale: string) =>
      (await runWithContext({ locale }, () =>
        app.run(() => pdf().problem(pagesError(2))),
      ).json()) as {
        title: string
        detail: string
      }
    expect(await body('pt-BR')).toMatchObject({
      title: 'O documento é grande demais',
      detail: 'O documento tem mais de 2 páginas.',
    })
    expect(await body('en')).toMatchObject({
      title: 'This PDF is too big',
      detail: 'The document has more than 2 pages (limits.maxPages).',
    })
  })

  it('warns at boot when the disk PDFs are stored on is public', async () => {
    const filesystems = {
      default: 'public',
      disks: {
        local: { driver: 'memory' },
        public: { driver: 'memory' },
        shared: { driver: 'memory', visibility: 'public' },
      },
    }
    const warned = (logger: MemoryLogger) =>
      logger.entries.filter(
        (entry) => entry.message === 'pdf: the disk PDFs are stored on is public',
      )
    // The app's default disk is public.
    const byDefault = await boot(undefined, {}, { filesystems })
    expect(warned(byDefault.logger)).toEqual([
      expect.objectContaining({
        level: 'warn',
        fields: expect.objectContaining({ disk: 'public' }),
      }),
    ])
    // config/pdf.ts names a disk with public visibility.
    const named = await boot({ disk: 'shared' }, {}, { filesystems })
    expect(warned(named.logger)).toHaveLength(1)
    // A private disk: no warning, whatever the default.
    expect(warned((await boot({ disk: 'local' }, {}, { filesystems })).logger)).toEqual([])
    expect(warned((await boot()).logger)).toEqual([])
  })

  it('says pdf_not_installed without the provider', async () => {
    const bare = Application.configure({
      basePath: tempDir(),
      env: { APP_ENV: 'testing' },
    }).create()
    await expect(bare.run(async () => pdf())).rejects.toMatchObject({ code: 'pdf_not_installed' })
  })
})
