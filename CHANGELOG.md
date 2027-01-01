# @strutvane/pdf

## 0.1.5

### Patch Changes

- 53f9fef: Accepts @strutvane/framework 0.8: the peer range and `strutvane.compat` add `^0.8.0` (now `^0.5.8 || ^0.6.0 || ^0.7.0 || ^0.8.0`), so the package installs next to framework 0.8.0 and the 0.8 CLI loads it. The lower bound is unchanged.

## 0.1.4

### Patch Changes

- 9fab3f9: Accepts @strutvane/framework 0.7: the peer range and `strutvane.compat` become `^0.5.8 || ^0.6.0 || ^0.7.0`, so the package installs next to framework 0.7.0 and the 0.7 CLI loads it. The lower bound is unchanged.

## 0.1.3

### Patch Changes

- 180e2bd: Accepts `@strutvane/framework` 0.6. The peer range and `strutvane.compat` are now `^0.5.8 || ^0.6.0`, so the package installs next to framework 0.6 and the 0.6 CLI loads it (the CLI refuses a package whose compat range does not accept its version). No code change: framework 0.5 keeps working as before.

## 0.1.2

### Patch Changes

- f7e9d3e: Queued renders work on a real queue connection. The render job's default timeout was 120 s, which doesn't stay 5 s below the framework queue's default `retryAfter` (90 s), so every `pdf().queue()` on a `database` or `redis` connection was refused with `queue_timeout_not_below_retry_after` (the tests used the `sync` connection, which skips that check). The default is now 80 s (still 50 s beyond the default render timeout), and so is the `config/pdf.ts` stub the installer writes. An app whose `queue.timeout` doesn't fit its connection's `retryAfter` now gets a warning at boot naming both numbers and the fix. Apps that installed 0.1.x keep `timeout: 120` in their own `config/pdf.ts`: lower it to 80 (or raise `retryAfter` above 125).

## 0.1.1

### Patch Changes

- 91f3014: Correct the `src/messages.ts` documentation on rewording messages (#9). It said an app rewords `pdf.*` texts in its own `lang/<locale>/` files, but framework 0.5.x doesn't load that folder. The working way is now documented with an example: add your catalog with `app.addMessages(defineMessages('<locale>', { 'pdf.…': '…' }))` from one of your providers' `boot()`, which runs after every `register()`, so for the same key and locale your text wins. A test now proves the override from an app provider listed before the package's. No behaviour change.

## 0.1.0

### Minor Changes

- 89a04bb: First release of `@strutvane/pdf`: PDFs such as invoices and reports from React templates for `@strutvane/framework` 0.5, in the spirit of barryvdh/laravel-dompdf. Templates are plain functions written against the re-exported react-pdf primitives (`Document`, `Page`, `View`, `Text`, `Image`, `Link`, `Svg`…), rendered in pure JavaScript with no headless browser, native binary or install script. `pdf().render()` returns the bytes and the page count, `pdf().response()` and `pdfResponse()` build a download with a safe `Content-Disposition`, `pdf().store()` writes a private file on a framework disk under the current tenant's prefix, and `pdf().queue()` renders registered templates on a queue worker. Nothing is fetched while rendering: images are bytes the app passes in (or loads with `pdf().image()` from a disk), fonts are app files read once at boot, and links are limited to `https`, `http`, `mailto` and `tel`. Every render has page, size, element, text, image, time and concurrency limits. A driver interface lets other renderers plug in. Every error text is a `pdf.*` catalog key with ICU placeholders, so apps reword them per locale (`pdf().problem(error)` answers in the request's locale). The renderer loads only in the render worker. `node strut install:pdf` writes the config and lists the provider.
