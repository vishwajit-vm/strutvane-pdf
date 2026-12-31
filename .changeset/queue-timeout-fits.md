---
"@strutvane/pdf": patch
---

Queued renders work on a real queue connection. The render job's default timeout was 120 s, which doesn't stay 5 s below the framework queue's default `retryAfter` (90 s), so every `pdf().queue()` on a `database` or `redis` connection was refused with `queue_timeout_not_below_retry_after` (the tests used the `sync` connection, which skips that check). The default is now 80 s (still 50 s beyond the default render timeout), and so is the `config/pdf.ts` stub the installer writes. An app whose `queue.timeout` doesn't fit its connection's `retryAfter` now gets a warning at boot naming both numbers and the fix. Apps that installed 0.1.x keep `timeout: 120` in their own `config/pdf.ts`: lower it to 80 (or raise `retryAfter` above 125).
