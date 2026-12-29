---
"@strutvane/pdf": patch
---

Correct the `src/messages.ts` documentation on rewording messages (#9). It said an app rewords `pdf.*` texts in its own `lang/<locale>/` files, but framework 0.5.x doesn't load that folder. The working way is now documented with an example: add your catalog with `app.addMessages(defineMessages('<locale>', { 'pdf.…': '…' }))` from one of your providers' `boot()`, which runs after every `register()`, so for the same key and locale your text wins. A test now proves the override from an app provider listed before the package's. No behaviour change.
