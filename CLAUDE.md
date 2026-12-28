# CLAUDE.md: Strutvane PDF (`@strutvane/pdf`)

Project memory for Claude Code in this repository. Keep it short, accurate and current.

## Ecosystem memory (shared by every Strutvane repo)

@.claude/ECOSYSTEM.md

## What this repo is

PDFs (invoices, reports) from React templates for Strutvane apps, in the spirit of barryvdh/laravel-dompdf: `pdf().render(template, props)` → bytes + page count, `response()` (safe download headers), `store()` (private, tenant-scoped file on a framework disk), `queue()` (registered templates rendered on a queue worker), behind a `PdfDriver` interface whose default driver is `@react-pdf/renderer` (pure JS, pinned exactly). An **add-on**: depends only on `@strutvane/framework` (peer + dev, `^0.5.8`; dev pinned to 0.5.8) through its public subpaths, and on React as a peer; never on another add-on. Design: hub RFC-0032 (`docs/rfcs/0032-pdf.md`, accepted in hub#94, decision #171).

## Status

- 0.1 in development on `feat/pdf-0.1` (version `0.0.0` + a minor changeset → `0.1.0`). Not on npm. See `NEXT.md` and `RELEASE-READINESS.md`.
- Not yet a target in strutvane-tooling's `manifest.json`: the synced files were copied verbatim from tooling `origin/main` `canonical/` (library profile).

## Gotchas

- Templates are **expanded by this package** (function components called, memo/forwardRef unwrapped) before react-pdf sees them: react-pdf's reconciler prints a throwing component with `console.error` (captured at load), so it must only ever receive primitives. Hooks are not available in templates.
- react-pdf fetches `http(s)` image/font sources, reads local paths, merges `xlinkHref` targets and writes some prop strings into the file raw. So `src/template/props.ts` is an **allow-list** per element (unknown props refused, values checked), callbacks and form fields are refused, images are only checked bytes. `@react-pdf/*` and `pdfkit` are pinned exactly and checked at runtime (`src/render/versions.ts`); on an update, re-read what each new prop does and re-run `test/attack.test.ts`.
- Renders run in worker threads (`src/render/pool.ts`, entry `src/render/worker.ts` built as `dist/render-worker.mjs`), so a timeout terminates the layout and `maxMemoryMb` caps its heap. The expanded tree crossing to the worker must stay plain data (structured clone).
- react-pdf's `Font` store is global to its thread; the worker holds exactly the app's fonts (`src/render/font-store.ts`), read once at boot as `data:` sources.
- The app's thread never loads the renderer: primitives come from `@react-pdf/primitives` (types from the renderer, type-only). `test/boundary.test.ts` fails on a runtime import of another renderer part from `index.ts`, `provider.ts` or `installer.ts`.
- No sentences in code: every error text is a `pdf.*` key in `src/messages.ts` (ICU `{param}`), and `PdfMessageKey` spells out every key (the declaration build can't infer it).

## Commands

- `npm run ci`: Biome → tsc → Vitest with coverage (90/90/85/90) → tsdown. No Docker.

## Boundaries (non-negotiable)

- Connections used: container tokens (`StorageManagerToken`, `QueueManagerToken` when bound, `LoggerToken`, `ErrorRegistryToken`, `MessagesToken`; its own `PdfServiceToken`), its `pdf.*` catalog via `app.addMessages`, one queue job (`pdf.render`), the installer. No routes, no migrations.
