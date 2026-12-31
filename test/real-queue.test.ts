/**
 * Queued renders on a real queued connection (the framework's `database` driver on SQLite), as an
 * app runs them: the default job timeout fits the connection's default `retryAfter`, so
 * `pdf().queue()` stores one job and a real worker renders and stores the PDF. The other tests use
 * the `sync` connection, which skips the framework's timeout check: a 120 s default passed there
 * and was refused on every real queue (`queue_timeout_not_below_retry_after`).
 */
import { randomBytes } from 'node:crypto'
import {
  Application,
  DatabaseConnectionToken,
  defineConfig,
  StorageManagerToken,
} from '@strutvane/framework'
import { LoggerToken } from '@strutvane/framework/core'
import { Connection, sql, sqliteDriver } from '@strutvane/framework/database'
import { createQueueTables, QueueManagerToken, Worker } from '@strutvane/framework/queue'
import { afterEach, describe, expect, it } from 'vitest'
import { PdfServiceProvider, PdfServiceToken } from '../src/provider.ts'
import { DEFAULT_QUEUE_TIMEOUT_SECONDS } from '../src/settings.ts'
import { LinesPdf, MemoryLogger, tempDir } from './helpers/fixtures.ts'

const APP_KEY = `base64:${randomBytes(32).toString('base64')}`
const cleanups: (() => Promise<unknown>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const WARNING = 'pdf: the render job timeout does not fit the queue connection'

/** A booted app whose default queue is the `database` connection (a fresh app's shape). */
async function boot(database: Record<string, unknown>, pdfConfig?: Record<string, unknown>) {
  const connection = new Connection(sqliteDriver(':memory:'))
  cleanups.push(() => connection.close())
  await createQueueTables(connection)
  const app = Application.configure({
    basePath: tempDir('pdf-queue-'),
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
      queue: defineConfig(() => ({ default: 'database', connections: { database } })),
      ...(pdfConfig === undefined ? {} : { pdf: defineConfig(() => pdfConfig) }),
    })
    .withProviders([PdfServiceProvider])
    .create()
  const logger = new MemoryLogger()
  app.container.value(LoggerToken, logger)
  app.container.value(DatabaseConnectionToken, connection)
  cleanups.push(() => app.shutdown())
  await app.boot()
  return { app, logger, connection }
}

async function jobs(connection: Connection): Promise<number> {
  return (await connection.run(sql`SELECT id FROM jobs`)).rows.length
}

describe('queued renders on a database queue', () => {
  it('pdf().queue() stores one job and a real worker renders and stores the PDF', async () => {
    const { app, logger, connection } = await boot({ driver: 'database' })
    const service = app.make(PdfServiceToken)
    expect(service.settings.queue.timeout).toBe(DEFAULT_QUEUE_TIMEOUT_SECONDS)
    expect(logger.entries.map((e) => e.message)).not.toContain(WARNING)
    service.template('lines', LinesPdf)

    const id = await app.run(() =>
      service.queue('lines', { lines: ['a'] }, { key: 'queued/real.pdf' }),
    )
    expect(typeof id).toBe('string')
    expect(await jobs(connection)).toBe(1)
    const disk = app.make(StorageManagerToken).disk()
    expect(await disk.exists('queued/real.pdf')).toBe(false)

    const manager = app.make(QueueManagerToken)
    const result = await app.run(() => new Worker(manager, { stopWhenEmpty: true }).run())
    expect(result.processed).toBe(1)
    expect(await jobs(connection)).toBe(0)
    expect(await disk.exists('queued/real.pdf')).toBe(true)
  })

  it('warns at boot when the timeout does not fit, and the refusal reaches the caller', async () => {
    const { app, logger, connection } = await boot(
      { driver: 'database' },
      { queue: { timeout: 120 } },
    )
    const warning = logger.entries.find((e) => e.message === WARNING)
    expect(warning?.level).toBe('warn')
    expect(warning?.fields).toMatchObject({
      connection: 'database',
      timeout: 120,
      retryAfter: 90,
      hint: expect.stringContaining('at most 84'),
    })
    const service = app.make(PdfServiceToken)
    service.template('lines', LinesPdf)
    await expect(
      app.run(() => service.queue('lines', { lines: ['a'] }, { key: 'queued/refused.pdf' })),
    ).rejects.toMatchObject({ code: 'queue_timeout_not_below_retry_after' })
    expect(await jobs(connection)).toBe(0)
  })

  it('leaves an unknown connection to the dispatch, which names it', async () => {
    const { logger } = await boot({ driver: 'database' }, { queue: { connection: 'nope' } })
    expect(logger.entries.map((e) => e.message)).not.toContain(WARNING)
  })

  it('a raised retryAfter takes a longer timeout without a warning', async () => {
    const { logger } = await boot(
      { driver: 'database', retryAfter: 130 },
      { queue: { timeout: 120 } },
    )
    expect(logger.entries.map((e) => e.message)).not.toContain(WARNING)
  })
})
