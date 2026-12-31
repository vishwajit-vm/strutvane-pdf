/**
 * The file the PDF package writes into an app: `config/pdf.ts`. The app owns it afterwards.
 *
 * @module
 */

/** Where the installer writes the config file, relative to the app root. */
export const CONFIG_PATH = 'config/pdf.ts'

/**
 * The config file's source: plain data, so it can be cached with `node strut config:cache`.
 *
 * @example
 * await fs.write(CONFIG_PATH, CONFIG_SOURCE)
 */
export const CONFIG_SOURCE: string = `// PDFs (@strutvane/pdf): invoices and reports from React templates.
// Every value has a safe default; delete what you don't change.
//
// Templates never fetch anything: images are bytes (pdf().image('key') reads one from a disk),
// fonts are files listed below and read once at boot.
import { defineConfig } from '@strutvane/framework'

export default defineConfig(() => ({
  /** The renderer: 'react-pdf' (pure JavaScript, no browser) or one added with pdf().extend(). */
  driver: 'react-pdf',
  /** The disk pdf().store() and pdf().image() use; null uses the app's default disk. */
  disk: null,
  /**
   * Fonts besides Helvetica, Times and Courier: files inside the app, for example
   * { family: 'Inter', src: 'resources/fonts/Inter-Regular.ttf' },
   * { family: 'Inter', src: 'resources/fonts/Inter-Bold.ttf', fontWeight: 700 }
   */
  fonts: [],
  /** Link schemes documents may use (<Link src>). */
  links: { schemes: ['https', 'http', 'mailto', 'tel'] },
  /** Limits per render (see the README for every key and its maximum). */
  limits: {
    maxPages: 500,
    maxBytes: 20 * 1024 * 1024,
    timeoutMs: 30_000,
    maxConcurrent: 2,
  },
  /**
   * Queued renders (pdf().queue()); null uses the queue's defaults. timeout (seconds) must stay
   * 5 s below the connection's retryAfter in config/queue.ts (90 by default), or the queue
   * refuses the job.
   */
  queue: { connection: null, queue: null, tries: 3, timeout: 80 },
}))
`
