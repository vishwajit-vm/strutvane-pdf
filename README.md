# strutvane-pdf

[![npm](https://img.shields.io/npm/v/@strutvane/pdf)](https://www.npmjs.com/package/@strutvane/pdf)

**npm:** [`@strutvane/pdf`](https://www.npmjs.com/package/@strutvane/pdf) · **Changelog:** [CHANGELOG.md](CHANGELOG.md) · **Docs:** [strutvane-docs.vercel.app](https://strutvane-docs.vercel.app/)

> **Status:** 0.1.0 is released on npm; changes are listed in the [CHANGELOG](CHANGELOG.md). Design: hub [RFC-0032](https://github.com/vishwajit-vm/strutvane/blob/main/docs/rfcs/0032-pdf.md) (accepted, hub#94).

**PDFs** (invoices, reports) from React templates for [Strutvane](https://github.com/vishwajit-vm/strutvane) apps, in the spirit of barryvdh/laravel-dompdf, without a headless browser.

| | |
|---|---|
| Package | `@strutvane/pdf` |
| Needs | `@strutvane/framework` `^0.5.8` and `react` `^19` (peers); Node `>=24.3` |
| Renderer | `@react-pdf/renderer` 4.9.2 (pure JavaScript, no browser, no native binary, no install script) |
| License | MIT |

## What you get

- `pdf().render(Template, props)`: a PDF's bytes and page count, from a React template made of PDF primitives (`Document`, `Page`, `View`, `Text`, `Image`, `Link`, `Svg`…).
- `pdf().download(...)` / `pdfResponse(...)`: a download with safe headers (`Content-Disposition` with an ASCII and a UTF-8 file name, `nosniff`, `no-store`).
- `pdf().store(...)`: a private file on a framework disk, inside the current team's folder in a tenancy app. Outside a team's context, keys under the framework's `tenants/` folder are refused (run the work inside the team instead).
- `pdf().queue(...)`: a registered template rendered on a queue worker (job `pdf.render`) and stored.
- Limits on pages, bytes, elements, text, images, time, memory and concurrent renders. Renders run in worker threads, so a slow document never blocks the app's requests, and one that passes its time or memory limit is stopped for real.
- **Nothing is fetched or read while rendering**: images are bytes, fonts are files read once at boot.
- **Only known props reach the renderer**: each element accepts a fixed list of props with checked values, so data can't add actions, scripts or form fields to the file.

## Install

```text
node strut install:pdf          # config/pdf.ts and the provider; no .env keys, no migrations, no routes
```

## Templates

A template is a plain function of its props that returns a `Document`. Templates are `.ts` or `.tsx`; with plain `.ts`, use `createElement`:

```ts
import { createElement as h } from 'react'
import { Document, Image, Page, PageNumber, StyleSheet, Text, View } from '@strutvane/pdf'

const styles = StyleSheet.create({ page: { padding: 40, fontSize: 11 }, total: { fontWeight: 700 } })

export interface InvoiceProps {
  readonly number: string
  readonly lines: readonly { readonly label: string; readonly amount: string }[]
  readonly total: string
  readonly logo?: Buffer
}

export function InvoicePdf({ number, lines, total, logo }: InvoiceProps) {
  return h(
    Document,
    { title: `Invoice ${number}` },
    h(
      Page,
      { size: 'A4', style: styles.page },
      logo === undefined ? null : h(Image, { src: logo, style: { width: 80 } }),
      h(Text, null, `Invoice ${number}`),
      lines.map((line, i) => h(View, { key: i }, h(Text, null, `${line.label}  ${line.amount}`))),
      h(Text, { style: styles.total }, `Total ${total}`),
      h(PageNumber, { format: '{pageNumber} / {totalPages}' }),
    ),
  )
}
```

Rules, all checked before rendering (`pdf_content_refused` lists every problem at once):

- **Images** are PNG or JPEG **bytes** (a PNG must be well formed: one header, no animation, nothing after its end, and data that inflates to no more than its header says) (a `Buffer`) or `data:image/png|jpeg;base64,` URLs. URLs, file paths, `{ uri }` objects, functions and `srcSet` are refused: read images first, for example with `await pdf().image('branding/logo.png')` (a framework disk, inside the current team).
- **Links** use `https`, `http`, `mailto` or `tel` (`config/pdf.ts` `links.schemes`) or point to an `#anchor`.
- **No hooks, async, class or context components**: load the data, then render. A component that throws becomes `pdf_template_failed` (its message stays out of logs and responses; the original is the error's `cause`).
- **Props** come from a fixed list per element (style, layout, ids, bookmarks, document metadata, SVG attributes); others get `unsupported_prop`, odd values `invalid_prop`. Page sizes are names (`A4`, `LETTER`) or 36–14,400 points per side.
- **No callbacks** (`render`, `layout`, `hyphenationCallback`) and **no form fields, `Canvas`, `List` or `Marker`**: callbacks run during layout, outside the checks. Page numbers use `PageNumber` with a format (`{pageNumber}`, `{totalPages}`).

## App code

```ts
import { isPdfError, pdf } from '@strutvane/pdf'

// A download, from the app's own route (which decides who may see the invoice)
router.get('/invoices/{id}/pdf', async (ctx) => {
  const invoice = await Invoice.findOrFail(ctx.params.id)
  return pdf().download(InvoicePdf, toProps(invoice), { filename: `Invoice ${invoice.number}.pdf` })
})

// Bytes
const document = await pdf().render(InvoicePdf, props)          // { bytes, pages, size, stream() }
const preview = await pdf().render(InvoicePdf, props, { limits: { maxPages: 1 } }) // limits only go down

// A private file on a disk (inside the current team in a tenancy app)
await pdf().store(InvoicePdf, props, { key: 'invoices/inv-0042.pdf' })

// On a queue worker: register the template in a provider's boot(), then queue plain JSON props
pdf().template('invoice', InvoicePdf)
await pdf().queue('invoice', props, { key: 'invoices/inv-0042.pdf', images: { logo: 'branding/logo.png' } })
```

Errors are `PdfError`s with a stable code and an HTTP status (RFC 9457 problems): `pdf_content_refused` 422, `pdf_too_large` 413, `pdf_timeout` and `pdf_busy` 503 (with `Retry-After`), `pdf_template_invalid`, `pdf_template_failed`, `pdf_render_failed`, `pdf_invalid_target`, `pdf_unknown_template`, `pdf_queue_unavailable`, `pdf_invalid_config`, `pdf_not_installed` 500. `pdf().problem(error)` answers with one in the request's locale; for every PDF error at once, add `exceptions.render(PdfError, (error) => pdf().problem(error))` in `bootstrap/app.ts`.

**Messages.** Every title, detail, hint and issue message is a `pdf.*` key of the package's message catalog (ICU placeholders such as `{max}`), registered by the provider with `app.addMessages()`. The package ships English only. To translate or reword a key, add your own catalog with `app.addMessages()` from one of your app's providers. Do it in `boot()`: every provider's `register()` has run by then, and when two catalogs define the same key and locale, the one registered later wins.

```ts
import { defineMessages } from '@strutvane/framework/core'

// app/providers/app.provider.ts, in boot(app)
app.addMessages(
  defineMessages('en', { 'pdf.too_large.title': 'This document is too big' }),
  defineMessages('de', { 'pdf.issue.image_too_large': 'Ein Bild darf höchstens {max} Bytes groß sein.' }),
)
```

The framework doesn't load a `lang/<locale>/` folder by itself yet (see the framework's Localization docs). `error.message` and `error.hint` stay English, for logs. A server error (500) answers with its code's title and hint only; its specific detail (config paths, disks, renderer versions) is for the operator and shows in the response only when `app.debug` is on. When a render fails in the renderer (`pdf_render_failed`), the app log (module `pdf`) names the renderer's error type, never its message.

## Config (`config/pdf.ts`)

| Key | Default | |
|---|---|---|
| `driver` | `'react-pdf'` | or a driver added with `pdf().extend(driver)` |
| `disk` | `null` | the disk for `store()` and `image()`; `null` is the app's default |
| `fonts` | `[]` | `{ family, src, fontWeight?, fontStyle? }`, `src` a `.ttf`/`.otf`/`.woff`/`.woff2` path inside the app |
| `links.schemes` | `https, http, mailto, tel` | an empty list allows only `#anchors` |
| `limits.maxPages` | 500 (max 10,000) | |
| `limits.maxBytes` | 20 MiB (max 200 MiB) | |
| `limits.maxNodes` | 20,000 (max 1,000,000) | elements after expansion |
| `limits.maxTextLength` | 2,000,000 (max 50,000,000) | characters |
| `limits.maxImageBytes` | 5 MiB (max 100 MiB) | per image |
| `limits.maxTotalImageBytes` | 20 MiB (max 500 MiB) | |
| `limits.maxImagePixels` | 25,000,000 (max 268,435,456) | width × height from the header |
| `limits.maxTotalImagePixels` | 50,000,000 (max 2,000,000,000) | summed over every use of every image |
| `limits.maxTotalImageDecodedBytes` | 256 MiB (max 4 GiB) | decoded image bytes over every use: a PNG counts its full pixel size, whatever its file size |
| `limits.maxMemoryMb` | 512 (64–8,192) | JavaScript heap of the render worker; decoded images are outside it (the row above bounds them) |
| `limits.timeoutMs` | 30,000 (max 600,000) | the worker is stopped at the deadline |
| `limits.maxConcurrent` | 2 (max 64) | renders at once in this process |
| `limits.maxQueued` | 20 (max 10,000) | renders waiting; more get `pdf_busy` |
| `queue` | `{ connection: null, queue: null, tries: 3, timeout: 120 }` | queued renders; only `pdf_busy` and storage outages are retried. `timeout` (seconds) must outlast `limits.timeoutMs`; by default it is at least 30 s longer |

Helvetica, Times and Courier need no setup.

## Security notes

- **`pdf().image(key)` is not an authorization check.** It reads any key on the disk (inside the current team's folder in a tenancy app). Never pass a key a user chose without checking that they may see that file.
- **Queued props are stored signed, not encrypted.** The queue signs each job so it can't be changed, but its data (the props) sits readable in the queue's storage until the job runs. Pass ids, not personal data: load the record on the worker, or pass only what the document needs.
- **A public disk is warned about at boot.** `store()` writes private files, but a disk that is public (named `public`, or with `visibility: 'public'` or a `public` setting in `config/filesystems.ts`) is served by URL. Point `disk` in `config/pdf.ts` at a private disk.
- **The renderer stays in the worker.** The app's thread loads only `@react-pdf/primitives` (element names): pdfkit, the layout engine, the reconciler and react-pdf's global `Font` store load only in the render worker.

## Known limits of 0.1

- The first render in a process starts a worker, which loads the renderer (about a second on a quiet machine). Workers are reused and stop after 30 s idle.
- A JPEG whose header passes the checks but whose data is corrupt is dropped by react-pdf instead of failing the render (the worker's console is silenced, so its warning goes nowhere).
- `@react-pdf/*` (including `reconciler` and `fns`), `pdfkit`, `png-js` and `jay-peg` are pinned exactly; the worker refuses to render with any other version (`pdf_render_failed` names it), because the checks were written against these.
- Only one driver ships (`react-pdf`). Later drivers (for example an HTML one) will ship inside this package, so the checks and pins stay in one place; an app can still add its own with `pdf().extend(driver)`.
- `@strutvane/framework` `^0.5.8`: only 0.5.8 is tested, so the floor is 0.5.8.
- Node `>=24.3`: the ecosystem's packaging gate (hub `docs/19`, R5) sets this floor for every package; it is a Node 24 release, within the Node 24 minimum of decision D3.

## Development

`npm ci`, then `npm run ci` (Biome → tsc → Vitest with coverage → tsdown). No Docker.
