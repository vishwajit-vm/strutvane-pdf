# CLAUDE.md: Strutvane PDF (`@strutvane/pdf`)

Project memory for Claude Code in this repository. Keep it short, accurate and current.

## Ecosystem memory (shared by every Strutvane repo)

@.claude/ECOSYSTEM.md

## What this repo is

PDFs (invoices, reports) from React templates for Strutvane apps, in the spirit of barryvdh/laravel-dompdf: `pdf().render(template, props)` → bytes + page count, `response()` (safe download headers), `store()` (private, tenant-scoped file on a framework disk), `queue()` (registered templates rendered on a queue worker), behind a `PdfDriver` interface whose default driver is `@react-pdf/renderer` (pure JS, pinned exactly). An **add-on**: depends only on `@strutvane/framework` (peer + dev, `^0.5.0`; dev pinned to 0.5.8) through its public subpaths, and on React as a peer; never on another add-on. Design: hub RFC-0032 (`docs/rfcs/0032-pdf.md`, Draft, hub#94).

## Status

- 0.1 in development on `feat/pdf-0.1` (version `0.0.0` + a minor changeset → `0.1.0`). Not on npm. See `NEXT.md` and `RELEASE-READINESS.md`.
- Not yet a target in strutvane-tooling's `manifest.json`: the synced files were copied verbatim from tooling `origin/main` `canonical/` (library profile).

## Gotchas

- Templates are **expanded by this package** (function components called, memo/forwardRef unwrapped) before react-pdf sees them: react-pdf's reconciler prints a throwing component with `console.error` (captured at load), so it must only ever receive primitives. Hooks are not available in templates.
- react-pdf fetches `http(s)` image/font sources and reads local paths. The checks in `src/template/` allow only bytes and `data:` PNG/JPEG images; `srcSet`, `Canvas` and `layout` props are refused. Keep `@react-pdf/renderer` pinned exactly and re-run `test/attack.test.ts` on every update.
- react-pdf's `Font` store is global to the process; fonts are registered from memory (`data:` sources) at boot.

## Commands

- `npm run ci`: Biome → tsc → Vitest with coverage (90/90/85/90) → tsdown. No Docker.

## Boundaries (non-negotiable)

- Connections used: container tokens (`StorageManagerToken`, `QueueManagerToken` when bound, `LoggerToken`; its own `PdfServiceToken`), one queue job, the installer. No routes, no migrations.
