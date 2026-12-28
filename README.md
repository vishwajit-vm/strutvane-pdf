# strutvane-pdf

> **Status: 0.1 in development** (branch `feat/pdf-0.1`, not on npm yet). Design: hub [RFC-0032](https://github.com/vishwajit-vm/strutvane/blob/rfc/pdf/docs/rfcs/0032-pdf.md) (draft).

**PDFs** (invoices, reports) from React templates for [Strutvane](https://github.com/vishwajit-vm/strutvane) apps, in the spirit of barryvdh/laravel-dompdf, without a headless browser.

| | |
|---|---|
| Package | `@strutvane/pdf` |
| Needs | `@strutvane/framework` `^0.5.0` and `react` `^19` (peers) |
| Renderer | `@react-pdf/renderer` 4.9.2 (pure JavaScript, no browser, no native binary, no install script) |
| License | MIT |

## What you get

- `pdf().render(Template, props)`: a PDF's bytes and page count, from a React template made of PDF primitives (`Document`, `Page`, `View`, `Text`, `Image`, `Link`, `Svg`…).
- `pdf().download(...)` / `pdfResponse(...)`: a download with safe headers (`Content-Disposition` with an ASCII and a UTF-8 file name, `nosniff`, `no-store`).
- `pdf().store(...)`: a private file on a framework disk, inside the current team's folder in a tenancy app.
- `pdf().queue(...)`: a registered template rendered on a queue worker and stored.
- Limits on pages, bytes, elements, text, images, time and concurrent renders.
- **Nothing is fetched or read while rendering**: images are bytes, fonts are files read once at boot.

## Install

```text
node strut install:pdf          # config/pdf.ts and the provider; no .env keys, no migrations, no routes
```

## Templates

A template is a plain function of its props that returns a `Document`. Templates are `.ts` or `.tsx`; with plain `.ts`, use `createElement`:

```ts
import { createElement as h } from 'react'
import { Document, Image, Page, StyleSheet, Text, View } from '@strutvane/pdf'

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
      h(Text, { fixed: true, render: ({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}` }),
    ),
  )
}
```

Rules, all checked before rendering (`pdf_content_refused` lists every problem at once):

- **Images** are PNG or JPEG **bytes** (a `Buffer`) or `data:image/png|jpeg;base64,` URLs. URLs, file paths, `{ uri }` objects, functions and `srcSet` are refused: read images first, for example with `await pdf().image('branding/logo.png')` (a framework disk, inside the current team).
- **Links** use `https`, `http`, `mailto` or `tel` (`config/pdf.ts` `links.schemes`) or point to an `#anchor`.
- **No hooks, async, class or context components**: load the data, then render. A component that throws becomes `pdf_template_failed` (its message stays out of logs and responses; the original is the error's `cause`).
- `Canvas` and `layout` callbacks are not supported; `render` callbacks (page numbers, running headers) are, and their output is checked too.

## App code

```ts
import { isPdfError, pdf, problemResponse } from '@strutvane/pdf'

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

Errors are `PdfError`s with a stable code and an HTTP status (RFC 9457 problems): `pdf_content_refused` 422, `pdf_too_large` 413, `pdf_timeout` and `pdf_busy` 503 (with `Retry-After`), `pdf_template_invalid`, `pdf_template_failed`, `pdf_render_failed`, `pdf_invalid_target` 500. `problemResponse(error)` answers with one.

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
| `limits.maxImagePixels` | 25,000,000 | width × height from the header |
| `limits.timeoutMs` | 30,000 (max 600,000) | |
| `limits.maxConcurrent` | 2 (max 64) | renders at once in this process |
| `limits.maxQueued` | 20 (max 10,000) | renders waiting; more get `pdf_busy` |
| `queue` | `{ connection: null, queue: null, tries: 3, timeout: 120 }` | queued renders |

Helvetica, Times and Courier need no setup.

## Known limits of 0.1

- Layout is synchronous CPU work and can't be interrupted: after a timeout the render slot stays taken until layout really ends, so a burst can't run more than `maxConcurrent` at once. The element and text budgets bound how long one layout can take.
- A JPEG whose header passes the checks but whose data is corrupt is dropped by react-pdf with a console warning instead of failing the render.
- react-pdf's font store is global to the process: fonts listed by two apps in one process share families.

## Development

`npm ci`, then `npm run ci` (Biome → tsc → Vitest with coverage → tsdown). No Docker.
