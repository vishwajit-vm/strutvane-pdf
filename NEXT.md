# NEXT: `feat/pdf-0.1`

Branch: `feat/pdf-0.1` (from `origin/main`, which held only README and LICENSE). Design: hub RFC-0032 (draft hub#94).

## Done
- Scaffold: synced files copied verbatim from strutvane-tooling `origin/main` `canonical/` (library profile; `pdf` is not a manifest target yet), package.json (`@react-pdf/renderer` 4.9.2 exact; peers framework `^0.5.0` and React `^19`), lockfile (registry only; no new install scripts), changeset (minor), CLAUDE.md, RELEASE-READINESS.md.
- Source: settings and limits, error catalog (`PdfError` is a framework `StrutvaneError`; codes registered with the error registry), template expansion and checks (`src/template/`), render slots, react-pdf driver (page count from `onRender`, fail closed), service (render, download, store, image, queue, template, extend), queue job, fonts, provider, installer.
- Tests: 16 files (unit, attack-style with a local HTTP server and `fetch`/console spies, fuzzed parsers and headers, real `Application` boot, real installer kit, type-level).
- README.

## Next
- Gate 3x under the lane lock, security review, fixes with regression tests, gate 3x again, package PR (held until RFC-0032 is accepted).

## Framework gaps (RFC-0032 §10)
1. No storage `isPrivate`/visibility read; 2. no ranged read (image reads stream and stop at the limit); 3. no exception-renderer registry for add-ons (`problemResponse` / `bootstrap/app.ts` instead; codes are registered with `ErrorRegistryToken`); 4. no `JobRegistryToken` (the job is registered on `QueueManagerToken.jobs`); 5. tenancy for reads relies on `currentTenant()` + `StorageManager.forTenant`.

## How to verify
- `npm ci` then `npm run ci`.
