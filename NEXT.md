# NEXT: `feat/pdf-0.1`

Branch: `feat/pdf-0.1` (from `origin/main`, which held only README and LICENSE). Design: hub RFC-0032 (accepted in hub#94, decision #171, merge 798098f).

## Done
- Scaffold: synced files copied verbatim from strutvane-tooling `origin/main` `canonical/` (library profile; `pdf` is not a manifest target yet), package.json (`@react-pdf/renderer` 4.9.2 exact; peers framework `^0.5.0` and React `^19`), lockfile (registry only; no new install scripts), changeset (minor), CLAUDE.md, RELEASE-READINESS.md.
- Source: settings and limits, error catalog (`PdfError` is a framework `StrutvaneError`; codes registered with the error registry), template expansion and checks (`src/template/`), render slots, react-pdf driver (page count from `onRender`, fail closed), service (render, download, store, image, queue, template, extend), queue job, fonts, provider, installer.
- Tests: 16 files (unit, attack-style with a local HTTP server and `fetch`/console spies, fuzzed parsers and headers, real `Application` boot, real installer kit, type-level).
- README.
- Self-review round (security-reviewer agent): hardening with regression tests for each class:
  - per-element prop allow-list with value checks (`src/template/props.ts`); callbacks, form fields, `Canvas`, `List`, `Marker` refused; `PageNumber` (format string) replaces `render` callbacks;
  - renders run in worker threads (`src/render/`): real timeout (terminate), heap cap `limits.maxMemoryMb`, renderer console output swallowed;
  - `limits.maxTotalImagePixels` (summed per use), page size bounds;
  - exact pins of `@react-pdf/{layout,render,image,font,primitives}` and `pdfkit`, checked at runtime;
  - queued renders retry only `pdf_busy` and non-package errors;
  - downloads always end in `.pdf`;
  - keys under the tenants' folder refused outside a tenant context.
- Second self-review round, each with regression tests:
  - PNGs walked chunk by chunk (one `IHDR`, no animation chunks, nothing after `IEND`) and their data inflated with a cap at the header's size in the worker before layout;
  - props copied as plain data before checks (`src/template/snapshot.ts`), so proxies/getters are read once and the tree is always clonable;
  - each distinct image decoded once per expansion;
  - pool: a failed render settles only after its worker stopped; a clone failure fails closed;
  - more renderer packages pinned and checked (`png-js`, `jay-peg`, `@react-pdf/svg`, `stylesheet`, `textkit`);
  - lone surrogates in download names; queue timeout must outlast the render timeout; font list keys computed once.
- Third round (re-review lows): the worker silences its own console instead of piped stdio (an idle worker no longer keeps the process alive); values snapshot can't copy are reported (`invalid_prop` / `image_format`); `limits.maxTotalImageDecodedBytes` budgets decoded image bytes, which the heap cap doesn't cover.
- Tests: 20 files, 279 passing locally *(agent-reported until the coordinator re-runs)*.

## RFC-0032 §16 follow-ups (all 10 done in code, with tests)
1. Job renamed `pdf.render`; `job.ts` uses `exponential` backoff.
2. `pdf.*` catalog (`src/messages.ts`, ICU placeholders) registered with `app.addMessages`; `PdfError` holds catalog keys + params, `message`/`hint` are English, `toProblem({ messages, locale })` and `pdf().problem(error)` render in the app's locale.
3. Primitives from `@react-pdf/primitives` + a local `StyleSheet`; the font store moved to `src/render/font-store.ts` (worker only); `renderTree`, `loadFonts`, `assertNoFetchingFonts` no longer exported from the main entry. `test/boundary.test.ts` checks the source import graph; the built `index`/`provider`/`installer` entries were probed with a `module.registerHooks` resolve hook on 2026-12-29: the only renderer module loaded is `@react-pdf/primitives/lib/index.js`. A dist render smoke test (1 page) passed.
4. `@react-pdf/reconciler` 2.0.0 and `@react-pdf/fns` 3.1.3 pinned and checked in `render/versions.ts` (a test ties package.json pins to `RENDERER_VERSIONS`).
5. `queue()` checks `tenants/` keys (key and images) at dispatch; refuses props with an `images` key when `target.images` is set, and non-object props.
6. Framework peer, `strutvane.framework` and `compat` raised to `^0.5.8`.
7. `pdf_render_failed`: the service logs the renderer error type (`error` field, never the message); hint says so.
8. Boot warning for a public disk (`src/public-disk.ts`, form-builder's rules).
9. `engines.node >=24.3` kept and justified in the README (docs/19 R5; within D3's Node 24 minimum).
10. README security notes: `image(key)` is not an authorization check; queued props are signed, not encrypted; later drivers ship inside the package.

Security review of the delta c25a22f..6525bff (security-reviewer agent, 2026-12-29): no critical, high or medium. Handled: server-error problem bodies now show only the code's title and hint unless `app.debug` (verbose); `pdf().text()` removed (it rendered any key). Left as notes: the public-disk warning checks only the configured/default disk, not per-call `disk` options (becomes a refusal with `isPrivate()`, framework#76); the pool doesn't tie a worker's detail key to its code (catalog text only, nothing injectable).

Gate 3x green at b730831 under the lane-c lock (2026-12-29 04:18–04:23 IST: npm ci, then `npm run ci` 309 passed each run, 22 files, coverage 98.28/94.7/98.23/99.24; Biome, tsc, tsdown clean) *(agent-reported until the coordinator re-runs)*.

Next:
- PR #1 (not merged): coordinator gate 3x, CI on the three OSes, then merge; tooling manifest target for `pdf`; npm trusted publisher + `RELEASE_ENABLED` (the lead).

## Earlier gate
- Gate 3x green at f55cbc3 under the lane-a lock (2026-12-29 00:17–00:19 IST: npm ci, then `npm run ci` 279 passed each run, coverage 98.23/94.4/98.57/99.18) *(agent-reported until the coordinator re-runs)*.

## Framework gaps (RFC-0032 §10)
1. No storage `isPrivate`/visibility read; 2. no ranged read (image reads stream and stop at the limit); 3. no exception-renderer registry for add-ons (`problemResponse` / `bootstrap/app.ts` instead; codes are registered with `ErrorRegistryToken`); 4. no `JobRegistryToken` (the job is registered on `QueueManagerToken.jobs`); 5. tenancy for reads relies on `currentTenant()` + `StorageManager.forTenant`; 6. no public "is tenancy on" accessor (the ORM setting isn't exported), so the tenants'-folder refusal applies in every app; no way to ask for the tenants' root (derived from `tenantPrefix`).

## How to verify
- `npm ci` then `npm run ci`.
