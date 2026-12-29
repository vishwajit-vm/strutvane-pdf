# @strutvane/pdf

## 0.1.1

### Patch Changes

- 91f3014: Correct the `src/messages.ts` documentation on rewording messages (#9). It said an app rewords `pdf.*` texts in its own `lang/<locale>/` files, but framework 0.5.x doesn't load that folder. The working way is now documented with an example: add your catalog with `app.addMessages(defineMessages('<locale>', { 'pdf.…': '…' }))` from one of your providers' `boot()`, which runs after every `register()`, so for the same key and locale your text wins. A test now proves the override from an app provider listed before the package's. No behaviour change.

## 0.1.0

### Minor Changes

- 89a04bb: First release of `@strutvane/pdf`: PDFs such as invoices and reports from React templates for `@strutvane/framework` 0.5, in the spirit of barryvdh/laravel-dompdf. Templates are plain functions written against the re-exported react-pdf primitives (`Document`, `Page`, `View`, `Text`, `Image`, `Link`, `Svg`…), rendered in pure JavaScript with no headless browser, native binary or install script. `pdf().render()` returns the bytes and the page count, `pdf().response()` and `pdfResponse()` build a download with a safe `Content-Disposition`, `pdf().store()` writes a private file on a framework disk under the current tenant's prefix, and `pdf().queue()` renders registered templates on a queue worker. Nothing is fetched while rendering: images are bytes the app passes in (or loads with `pdf().image()` from a disk), fonts are app files read once at boot, and links are limited to `https`, `http`, `mailto` and `tel`. Every render has page, size, element, text, image, time and concurrency limits. A driver interface lets other renderers plug in. Every error text is a `pdf.*` catalog key with ICU placeholders, so apps reword them per locale (`pdf().problem(error)` answers in the request's locale). The renderer loads only in the render worker. `node strut install:pdf` writes the config and lists the provider.
