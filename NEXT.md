# NEXT: `feat/pdf-0.1`

Branch: `feat/pdf-0.1` (from `origin/main`, which held only README and LICENSE). Design: hub RFC-0032 (draft hub#94).

## Done
- Scaffold: synced files copied verbatim from strutvane-tooling `origin/main` `canonical/` (library profile; `pdf` is not a manifest target yet), package.json (`@react-pdf/renderer` 4.9.2 exact; peers framework `^0.5.0` and React `^19`), lockfile (every entry from registry.npmjs.org; no new install scripts), changeset (minor), CLAUDE.md, RELEASE-READINESS.md.

## Next
- Source: settings, errors, template expansion and checks, images, limits, driver, service, provider, installer.
- Tests, README, gate 3x, security review, PR.

## How to verify
- `npm ci` then `npm run ci`.
