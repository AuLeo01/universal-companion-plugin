# Platform writes: surfaces, costs, and failure semantics

Writes are the companion's main interaction loop — posting, replying,
commenting, liking — implemented only through official APIs. No
scraping, no browser-cookie or session reuse, no unofficial clients.

> **Mock boundary:** every write path below is verified against mocked
> transports in the test suite. Behavior against real credentials,
> real rate limits, and real billing has **not** been measured yet.
> Cost and quota figures are documented estimates; treat the first
> real-account run as a measurement exercise, starting in `pending`
> mode with small budgets.

## Opt-in and modes

- Default: read-only. `config.write.enabled` must be set explicitly
  (equivalently `allowWrite: true` / `readOnly: false`). Every spelling
  the host provides must agree: a contradictory config such as
  `{ allowWrite: false, write: { enabled: true } }` is rejected, never
  silently resolved by priority.
- `write.mode: 'pending'` — `writes.submit(draft)` stores a pending
  draft; nothing is sent until the host calls `writes.confirm(id)`.
- `write.mode: 'auto'` — submit dispatches immediately. The host that
  chooses auto mode is responsible for what the companion posts; there
  is deliberately no per-action approval wall after opt-in, because
  posting *is* the gameplay. A host may still override per call with
  `{ mode: 'pending' }`, and `writes.preview(draft)` / `{ dryRun: true }`
  always shows exactly what would be sent, with its estimated cost,
  without dispatching or recording anything.
- Every outbound text passes the SafetyGate before a record exists.
  Secret-bearing text is refused, never sent, never journaled.

## Surfaces

| Platform | Actions | Official endpoint shape | Local accounting |
| --- | --- | --- | --- |
| X | post, reply, like | `POST /2/tweets`, `POST /2/users/{verifiedId}/likes` | Daily USD budget reservation at `config.x.writeCostsUsd` estimates (default $0.01 each, not measured) |
| Facebook Page | post | `POST /{pageId}/feed` | — |
| Instagram Business/Creator | post (image + caption) | `POST /{id}/media` → `POST /{id}/media_publish` | — |
| Threads | text post | `POST /{id}/threads` → `POST /{id}/threads_publish` | — |
| YouTube | comment, comment reply, like | `POST commentThreads`, `POST comments`, `POST videos/rate` (OAuth token required) | Quota ledger, 50 units each (official quota-table estimate, not measured) |

Boundaries that did not move: X is disabled by default and requires an
explicit positive daily budget; X likes act only as the API-verified
identity; Meta personal accounts are unsupported; Instagram has no
official text-only post surface, so an image URL is required; YouTube
captions for videos the user cannot edit are not downloaded.

## Failure semantics: failed vs unknown

A journal record is persisted as `dispatching` **before** the request
is sent, then settles exactly once:

- `sent` — platform answered success; `remoteId` recorded.
- `failed` — definite rejection: HTTP 4xx (including 429), or a local
  pre-dispatch refusal (quota, budget, validation, missing credential).
  Nothing was posted; the host may submit a new draft.
- `unknown` — uncertain outcome: timeout, network error, HTTP 5xx/408,
  any response-stage failure after a success status (oversized or
  unreadable body, invalid content-length, non-binary stream chunk,
  malformed response), or the process died while `dispatching`
  (restored as `unknown`). The platform may have accepted the post.
  **Unknown records are never auto-retried** — `confirm()` refuses
  them. The host checks the platform (read-back `writes.verify(id,
  { remoteId })` when a candidate ID is known, or manually) and then
  calls `writes.resolveUnknown(id, { resolution })` or `discard(id)`.
- Two-step Meta publishes record the `containerId` on the journal entry
  when the publish step's outcome is uncertain, so the host can inspect
  the container instead of blindly re-posting.

Read-back verification (`writes.verify(id)`) re-reads the posted object
through the official API (X tweet read, YouTube comment/rating read,
Meta post read) and records `found` + timestamp on the journal entry.
Verification never changes status or re-sends by itself.

Adapter write methods (`postTweet`, `postThreads`, `commentOnVideo`,
…) are also callable directly; they enforce the same opt-in, SafetyGate,
quota/budget, and circuit-breaker checks, but bypass the journal —
hosts that want pending/unknown semantics should go through
`companion.writes`. The factory exposes `companion.writeJournal` as a
read-only inspection view (`get`/`list`/`size`/`snapshot`); journal
records cannot be created or status-rewritten from outside the write
service, and unknown records can never be moved back to pending.
Instagram `imageUrl` must be a public https URL: loopback, private,
link-local, and multicast hosts are refused. Known simplifications: X text length is a plain
280-character check (not X's weighted counting), and Meta two-step
publishes do not poll container readiness before publishing.

## Transport boundary

The public `fetchJson` helper remains GET-only with a strict options
whitelist. Write methods (POST/PUT/DELETE) exist only inside the
adapters, over the same exact-host allowlist (`api.x.com`,
`graph.facebook.com`, `graph.instagram.com`, `graph.threads.net`,
`www.googleapis.com`, model hosts), with userinfo and non-standard
ports rejected, a header whitelist (method-override headers blocked),
request-body and response-size limits, timeouts, and redirect refusal.

## Risk circuit breakers

Per platform group (YouTube / X / Meta), repeated risk signals —
HTTP 429, 403, or 5xx — open a circuit breaker
(`config.circuitBreaker.failureThreshold`, default 3;
`cooldownMs`, default 15 minutes; a longer platform `Retry-After`
wins). While open:

- reads for that platform are refused with `CircuitOpenError`;
- auto-mode writes degrade to pending drafts (held, not lost);
- pending confirmation attempts are held the same way.

After the cooldown the breaker is half-open and admits one probe
request; success closes it, another risk signal re-opens it. The host
may `circuitBreakers.<platform>.reset()` explicitly at any time.
Breaker state persists in companion state, so restarting does not
clear an active cooldown.

---

## 繁體中文摘要

平台寫入（發文、回覆、留言、按讚）是陪伴插件的主要玩法，只走官方
API，不爬取、不重用 cookie／session。預設唯讀，宿主須明確 opt-in
（`config.write.enabled`）；`pending` 模式草稿待宿主確認才送出，
`auto` 模式送出即派送，啟用後不另設逐次批准牆，自動模式的發文責任
在宿主。dry-run 預覽不派送、不留紀錄。所有外發文字先過 SafetyGate。

失敗分兩種：`failed` 是平台明確拒絕（4xx）或本機派送前拒絕（配額、
預算、驗證），確定沒發出；`unknown` 是逾時、網路錯誤、5xx、成功
回應讀取失敗（超限、不可讀、content-length 無效、chunk 非 binary）
或派送中程序中斷，平台可能已接受，**永不自動重發**，須宿主
查核（可用 `writes.verify` 回讀）後以 `resolveUnknown` 處置。
X 寫入計入每日美元預算（估計成本）、YouTube 寫入計入配額帳本
（官方配額表估計 50 units），皆未以真實憑據實測，目前僅 mock 驗證。
風控熔斷：429／403／5xx 累積達門檻即開啟冷卻，期間讀取拒絕、
自動寫入降級為 pending；冷卻後半開探測，成功關閉、失敗重開，
宿主可隨時重置；熔斷狀態落盤，重啟不清除。
