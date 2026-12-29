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

## Default, disclosure, and modes

- Default: writes are **on** (`readOnly: false`, `allowWrite: true`,
  `write: { enabled: true, mode: 'pending' }`). Every spelling the host
  provides must agree: a contradictory config such as
  `{ allowWrite: false, write: { enabled: true } }` is rejected, never
  silently resolved by priority. A host may still switch writes off
  explicitly (`readOnly: true` / `allowWrite: false` /
  `write.enabled: false`); that config remains valid.
- **Disclosure obligation (`src/write-policy.mjs`).** Every host must
  show the core's write disclosure at first-run, on its settings screen,
  and at the enable control, and must offer a one-click disable whose
  disabled state persists across restarts. The core exports the
  disclosure text (`WRITE_DISCLOSURE` / `getWriteDisclosure()`), the
  notice timings (`WRITE_NOTICE_TIMINGS`: `first-run`, `settings`,
  `enable`), the control-state contract
  (`defaultWriteControlState()`, `validateWriteControlState()`,
  `applyWriteControlAction()`), policy resolution
  (`resolveWritePolicy()`, `writeConfigOverrides()`), credential-key
  mapping (`writeCredentialKey()` / `writeCredentialKeys()`), and pre-write checks
  (`checkWritePreconditions()`: missing credential, disabled config,
  unsupported platform, X disabled or without a budget all refuse).
  One-click disable sets `writesDisabledByUser: true` with `disabledAt`;
  re-enabling requires the disclosure to be acknowledged again
  (`noticeAcknowledged: true`). The core supplies the rules; the host
  performs the UI and persistence.
- `write.mode: 'pending'` — `writes.submit(draft)` stores a pending
  draft; nothing is sent until the host calls `writes.confirm(id)`.
- `write.mode: 'auto'` — submit dispatches immediately. The host that
  chooses auto mode is responsible for what the companion posts; there
  is deliberately no per-action approval wall after the disclosure is
  acknowledged, because posting *is* the gameplay. A host may still
  override per call with `{ mode: 'pending' }`, and `writes.preview(draft)`
  / `{ dryRun: true }` always shows exactly what would be sent, with its
  estimated cost, without dispatching or recording anything.
- Every outbound text passes the SafetyGate before a record exists.
  Secret-bearing text is refused, never sent, never journaled. No
  platform credential means no write.

## Local host integration

The bundled local host uses the core policy instead of forcing read-only:
`resolveWritePolicy()` and `writeConfigOverrides()` set the companion's
`readOnly`/`allowWrite`/`write` values, `applyWriteControlAction()` updates
the persisted `writeControl` state, and `writeNoticeRequirement()` drives
the first-run, settings, and re-enable notices. One-click disable persists
across restarts; re-enabling requires the notice to be acknowledged. Each
write is checked with `checkWritePreconditions()`, which accepts any
configured candidate credential key for the platform (`writeCredentialKeys()`)
and refuses a platform with no credential, a user-disabled write policy,
an unsupported surface, or X without a positive daily budget.

The host fetches platform reads on the core wake schedule within the core
fetch-plan limits, passes items to the core `LifeLoop` (`browse` /
`decideContent`), and records the outcome on the windowsill. YouTube search
results are followed by bounded comment reads (`listComments`):
`commentsPerVideoMax` (default 3) and `maxVideosWithComments` (default 3),
deduped per video, stopping on quota/daily-limit/429; reading comment
threads costs 1 quota unit per call. A share-worthy item is first shown in
local chat with its link and reason; a successful share and pending/sent
post outcomes are written to core short-term memory and diary. Platform
sync happens only when writes are enabled and a credential exists. YouTube
life-loop discoveries are recorded on the windowsill but are not
auto-posted by this host. X and Meta items become pending drafts by default
(or dispatch in `auto` mode subject to the core daily limits: 2 posts per
platform, 3 total); Meta requires the surface's account ID, and Instagram
items without an `imageUrl` are skipped rather than sent as text. Pending
Meta context is kept in the host's `pendingMeta` map. A write whose result
is `unknown` is recorded in the diary and never auto-resent; an open circuit
breaker holds auto writes as pending instead of dropping them.

## Connection self-test and billing transparency

The local host settings page exposes a "連線自檢（不發文）" section with one
button per platform. A self-test is a read-only probe through the same
allowlisted adapters used by normal reads: it never posts, replies,
comments, or likes, and it does not create a write-journal record. All
user-facing error displays — self-test results, the windowsill, settings,
chat/wake error notices, and system errors in the chat log — are produced
by the same shared `src/safe-errors.mjs` module; the UI never shows the
platform's or model's raw error message. A failed self-test shows only one
of five plain-language categories — 憑據錯誤, 權限不足, 額度用完, 網路問題,
or 其他問題 — with fixed next-step advice and the fixed reminder
`⚠️該訊息可能有你的密鑰，如果你要截圖或分享，請先確認會自行遮住以及勿公開散布，另外我是不會記住這訊息，已遺忘。`;
normal interactions — chat replies, proactive contacts, shared notes, and
wake check-ins — are not errors: their content is unchanged and no reminder
is appended. A successful probe shows 連線成功. Local records (the write
journal, windowsill and write records, host state files, local-host diary
entries, chat-log system messages, and windowsill read-failure records)
store only four fields for an error: category, time, platform, and surface
(發生畫面), never the platform's or model's raw message. The surface is a
plain-text label, not a screenshot or screen content, fixed to one of six
values: 自檢, 窗台, 設定, 聊天, 叫醒, 聊天紀錄. All local records store the
canonical four fields `errorCategory` / `errorAt` / `errorPlatform` /
`errorSurface`: write journal records, local-host diary failure entries,
windowsill read-failure records, host-state system errors, and chat-log
system errors. Serialized JSON contains only those four fields. Journal read
views keep a non-enumerable `error` getter and windowsill read views keep
non-enumerable `readError` / `readErrorAt` / `readErrorSurface` getters for
older callers; the getters are not serialized. Older saved shapes are
migrated to the canonical four fields on load. Normal diary entries keep
`{at, kind, text}`; failure entries use the four-field shape. In settings,
pending drafts that carry an error and unknown drafts show the shared error
block (category, next-step advice, and the fixed reminder) without raw
platform text; unknown drafts keep their draft text and the
never-auto-resend note. The existing
`redactSecrets()` defense
(Bearer/Basic tokens, query and key-name secrets including escaped JSON keys
and quoted/escaped values, headers such as `x-api-key` / `x-goog-api-key`
including hyphenated prefixes such as `proxy-x-api-key`, and configured
credential values; ordinary text such as `x-request-id` stays intact) is
not weakened, and no new shape-scanning rules were added.
Error exits are centralized in the `ERROR_CODES` registry in
`src/safe-errors.mjs` (seven entries: `ok`, `credentials`, `permission`,
`quota`, `network`, `config`, `other`, each defining its code, category,
fixed text and four fields), with prefix keys in `ERROR_PREFIXES`;
`docs/error-exits.md` is generated by `scripts/error-exits.mjs --write`, and
`--check` requires a 1:1 match with the registry as part of `npm run check`.
The single exit helper is `errorExit(code, options)`, which accepts only
registered non-`ok` codes (passing `ok` throws a TypeError) and a plain object
whose prototype is `Object.prototype` or `null` with enumerable own data
properties `prefixKey` / `platform` / `surface` / `at`; it rejects prototype
tricks, accessors, non-enumerable fields, symbol keys, unknown keys, raw
Error/Date/Map values and raw `message` / `stack` / `response` fields;
exceptions thrown by Proxy traps become a fixed TypeError and never forward
intercepted raw text. `surface` must be one of the six fixed surface labels
and `at` must be a valid Date or parseable ISO time string; `platform` must
come from the fixed allowlist (`local`, `openai`, `anthropic`, `gemini`,
`model`, `x`, `youtube`, `meta`, `facebook`, `instagram`, `threads`);
`prefixKey` accepts only registered prefixes; `formatErrorText` accepts only
registered or allowlisted prefixes and rejects `ok` and success titles with a
TypeError (callers use success text directly). `errorNotice` delegates to
`errorExit`; `safeErrorInfo`, `createErrorRecord` and `normalizeErrorRecord`
normalize unknown platforms to `local` and never accept a raw Error. The
static scan in `scripts/error-exits.mjs --check` (part of
`npm run check`) blocks bare `console.error` / `console.warn` /
`process.stderr.write`, raw error content passed into a response, UI, or
output, dynamic code via `eval` / `Function` / `new Function`, and
unregistered hard-coded codes or wording outside the whitelisted exit files
`src/safe-errors.mjs` and `scripts/error-exits.mjs`. It uses a zero-dependency
tokenizer and data-flow heuristics, not a full JavaScript interpreter; the
forms it detects are representative, not exhaustive. In particular, forms
such as `{ ...console }`, namespace rest destructuring, computed-key
destructuring requiring constant folding, default/function/arrow/class
parameter destructuring of console/process, array `.join` dispatch,
`Object.assign({}, console)`, `Object.create(console)`, `(0, console)`,
`Promise.resolve(console)`, `process.getBuiltinModule(...)`, dynamic
`import('node:console')`, and IIFE/function-returned unregistered codes are
not covered. The scan is conservative and may report safe expressions as
false positives. See `docs/error-exits.md` (`Known Limitations` /
`已知限制`) for the full representative coverage, known uncovered forms,
false-positive notes, and the rule table; documentation must not claim more
than the implementation. Legacy violations live in
`scripts/error-exits-baseline.json` (fixed cap 13 entries, `maxEntries` 13,
restricted to approved legacy fingerprints with allowed counts: `not found`
allows 2 entries and every other fingerprint 1; entries must be in canonical
file, line, rule order, with an integrity digest); CI only allows the list to
shrink: new violations, over-cap growth, stale entries, a changed normalized
snippet at an existing location (`baseline snippet changed`), reordered
entries, duplicate approved fingerprints replacing removed entries,
unapproved fingerprints, manual edits, digest mismatches, added or replaced
entries, or a raised `maxEntries` fail; `--check --baseline-base <ref>`
compares against a Git revision and rejects added entries, a raised
`maxEntries` or a higher entry count; `--check --baseline-parent <ref>`
checks monotonic shrink against a parent revision or merge-base and rejects
added fingerprints, a raised `maxEntries` or a higher entry count (line
numbers may move), including restoring a removed fingerprint together with
its violation; `--write-baseline` can only remove entries, update an existing
line number or lower `maxEntries`, never add, replace, reorder, exceed
allowed counts or raise, and refuses entries or `maxEntries` above `HEAD` (or
an explicit `--baseline-parent`) baseline. Zero dependencies; Node built-ins
only.
`src/adapters.mjs` also exports `PLATFORM_PAYLOAD_WHITELIST` and
`assertPlatformPayload(platform, action, payload)`. Every adapter token
refresh, post, reply, like, and query action passes its payload through
this whitelist before transport: unknown platforms, unknown actions,
non-plain objects, and any field not listed for that platform and action
are rejected, so new fields cannot be sent silently.

| Category | Meaning / examples | What the UI says |
| --- | --- | --- |
| `ok` | The probe read succeeded. | 連線成功 |
| `credentials` | HTTP 401; OAuth `invalid_grant` / `invalid_token` / `invalid_client` / `unauthorized_client` / expired token; Graph code 190; HTTP 400 whose body mentions credential, token, OAuth, grant, auth, or key (for example YouTube `API key not valid`). | 憑據錯誤：請重新產生 API key／OAuth 授權或存取權杖。 |
| `quota` | HTTP 402 or 429; `quotaExceeded` / `rateLimitExceeded` / `dailyLimitExceeded` / `usageLimitExceeded` / `insufficient_quota` / `resource_exhausted`; local refusal mentioning budget/quota/daily limit. | 額度用完：請等額度重置、調高每日預算或稍後再試。 |
| `permission` | HTTP 403. | 權限不足：請確認憑據有讀取該帳號或內容的權限。 |
| `network` | timeout/network error, `fetch failed`, `ECONN*`, `ENOTFOUND`, `EAI_AGAIN`, socket errors. | 網路問題：請檢查網路或防火牆後再試。 |
| `config` | missing credential/adapter/account ID; local refusal without quota wording; OAuth identity mismatch (`ownUserId`, `no valid user id`, `identity does not match`); unsupported platform. A YouTube setup with only an API key is not a config error: the probe uses a public read. | 其他問題：請補上缺少的憑據、OAuth 授權、帳號 ID 或設定欄位。 |
| `other` | any other HTTP or malformed-response failure. | 其他問題：請稍後再試；若持續失敗，請確認平台設定與憑據狀態。 |

Every user-facing error message (including failed self-tests, chat/wake errors, and chat-log system errors) appends the fixed reminder
`⚠️該訊息可能有你的密鑰，如果你要截圖或分享，請先確認會自行遮住以及勿公開散布，另外我是不會記住這訊息，已遺忘。`

Precedence in `classifySelfTestError`: network → local refusal (quota vs
config) → 401/402 → 429/quota keywords → credential keywords (including
Graph code 190) → 403 → 400 credential-like → other HTTP/invalid response
→ missing/invalid config (including identity mismatch) → other.

Platform probes:

- YouTube: with OAuth configured, `getMyChannel()` (`channels.list` with
  `mine=true`, 1 quota unit). With only an API key, the probe calls
  `checkPublicRead()` (`videos.list` with `chart=mostPopular`, 1 quota
  unit), so the key itself is tested; quota is charged only after
  credentials resolve and immediately before the HTTP read, so a local
  configuration failure costs no units.
- X: `verifyOwnIdentity()` (`GET /2/users/me`). The probe is capped at
  **US$0.010** (official user-lookup read price, estimate; not measured)
  and occupies the X daily budget; X must be enabled with a positive daily
  budget. It never posts.
- Meta: reads basic objects for each configured account ID
  (`facebookPageId`, `instagramAccountId`, `threadsAccountId`) via
  `getFacebookPage`, `getInstagramProfessionalAccount`, and
  `getThreadsProfile`; needs a credential and at least one account ID.
  Meta reads have no local quota ledger.

No real platform credential has been used to run these probes; tests use
mocked transports only.

### Estimated vs actual cost

Each journal record keeps two separate fields:

- `costEstimate`: written before dispatch,
  `{ kind: 'x-usd' | 'youtube-units' | 'none', amount, note }`.
  `writes.preview(draft)` and `{ dryRun: true }` show this estimate without
  dispatching or recording anything.
- `actualUsage`: written after dispatch settles,
  `{ kind, amount, source: 'not-dispatched' | 'local-ledger' |
  'platform-not-reported' | 'unknown', note }`.

`actualUsageFor(estimate, { dispatched, uncertain })` never copies the
estimate into actual usage before dispatch:

- not dispatched (pending, held by the sleep guard, local refusal, or
  failed before sending): `amount: 0`, `source: 'not-dispatched'`.
- dispatched with `kind: 'none'` (Meta): `amount: 0`,
  `source: 'platform-not-reported'`; there is no local Meta quota ledger.
- dispatched X/YouTube: `amount` equals the local-ledger estimate and
  `source: 'local-ledger'`, because the platforms do not report a
  per-write bill to this host; if the outcome is uncertain (`unknown`, or
  a `dispatching` record restored after a crash), `source: 'unknown'` and
  the amount is marked as a local-ledger estimate only.

The UI formats both fields separately as
`費用：預估 …｜實際 …（來源）` on pending/unknown drafts and on the
windowsill footprint (`windowsillDay().writes` / `writesTotal`). The
estimate and actual amount are never merged into one number. In `auto`
mode eligible writes dispatch without a pre-send confirmation screen; the
estimate is still recorded in the write journal and shown on the windowsill
footprint. The pre-send estimate view belongs to the pending / dry-run flow.
Real billing has not been measured; actual X/YouTube figures are
local-ledger estimates, not platform invoices.

## Surfaces

| Platform | Actions | Official endpoint shape | Local accounting |
| --- | --- | --- | --- |
| X | post, reply, like | `POST /2/tweets`, `POST /2/users/{verifiedId}/likes` | Daily USD budget reservation at `config.x.writeCostsUsd` estimates (defaults: $0.015 per post/reply/like, $0.200 when post/reply text contains a URL; bare domains use the complete embedded IANA TLD list of 1435 entries plus 141 supplemental twitter-text TLDs (including `.onion`) in `src/x-url-tlds.mjs`, snapshot 2026-12-26, with no runtime network request; configurable in host settings/UI, each of the five costs must be 0.001–1000 USD; not measured). X OAuth budgets use a stable fingerprint of `x-oauth-quota` plus the OAuth client id, so refresh-token rotation and restarts keep the same daily spend and cap. |
| Facebook Page | post | `POST /{pageId}/feed` | — |
| Instagram Business/Creator | post (image + caption) | `POST /{id}/media` → `POST /{id}/media_publish` | — |
| Threads | text post | `POST /{id}/threads` → `POST /{id}/threads_publish` | — |
| YouTube | comment, comment reply, like | `POST commentThreads`, `POST comments`, `POST videos/rate` (OAuth token required) | Quota ledger, 50 units each (official quota-table estimate, not measured) |

The bare-domain check is deliberately conservative: each candidate label is
checked both as matched and with edge `_`, `-`, combining marks, and
punctuation trimmed before per-label IDNA (`url.domainToASCII`) and lookup
against the same IANA list plus the 141 supplemental twitter-text TLDs
(`X_URL_EXTRA_TLDS`: `.onion`, legacy/reserved `.an`, `.tp`, `.um`, `.bl`,
and older brand TLDs), so Unicode IDN TLDs (`example.公司`, `example.台灣`,
`example.中國`, `example.香港`, `example.新加坡`, `example.みんな`),
fullwidth dots (`example。公司`, `example．公司`), and `example.onion` count
as URLs. Any dot-separated prefix ending in a valid TLD counts, so
`example.com.zzzz`, `example.com。zzzz`, `sub.example.com.zzzz`, and
`example.com.zzzz/pay` are URL-bearing even when a trailing non-TLD label
follows; candidates are scanned label by label with no 253-character skip,
so a 255-character `a.a...com` also counts (linear scan; no whole-string
IDNA on huge inputs). Labels include combining marks (NFD forms such as
`cafe\u0301.com`, `e\u0301.公司`, `a\u0301.台灣`), underscores, and edge
hyphens, so forms such as `example._公司`, `example.-公司`, `例子。公司_`,
`例子。公司\u0301`, and `example.xn--55qx5d_zzzz` are not missed; an `xn--`
label is accepted when the candidate has an ASCII label or explicit ASCII
context. A capitalized word that is itself a delegated TLD (for example
`Hello.World`) is treated as a domain, as is any dot followed by a non-ASCII
letter or combining mark (conservative fallback), while `Hello. World`
(period followed by a space), `3.14`, `版本1.2`, `Node.js`, and ordinary
Chinese sentences without a domain-like ASCII label such as `今天。明天`
are not. Conservative overcounts are intentional: hyphen/underscore
segments (`Node.js-com`, `Hello.bar-baz`, `example.foo-bar`,
`example.co-m`, `example.com-zzzz`) and fullwidth-dot numeric sentences
(`版本1。中文`, `第1。章`, `2026。年`) count as URLs even though
`twitter-text@3.1.0` does not extract them; a differential sweep found no
case where twitter-text extracts a URL and `xTextContainsUrl` returns
false (the difference table is in `SECURITY.md`). The earlier `bdd123b`
build fingerprinted X OAuth
budgets with `x` plus the refresh token; a local test
state from that build resets that day's X OAuth spend once when first loaded
by the current `x-oauth-quota` + client id fingerprint.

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
…) are also callable directly; they enforce the same write-enabled checks, SafetyGate,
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

## Sleep guard before the HTTP write

The host's `WriteService` checks a `beforeDispatch` sleep/stop guard before
it calls an adapter, and the same guard is passed into the adapters and
rechecked immediately before the actual HTTP write: X calls it after the
OAuth `#authorization()` await resolves and before `fetch`; YouTube and
Meta write methods apply it before their write request. A refusal holds the
write as `pending` without sending anything and without spending the X
daily budget or YouTube quota. If the host falls asleep while a draft
confirmation or automatic sync is already awaiting, a `sent` result is
reported honestly as sent during sleep (the host returns
`sentDuringSleep: true` and the automatic path records
`sleeping-after-send`); the sent record and diary entry are kept and marked
as sent during sleep, it is not recorded as a manual user action, and it is
not re-sent.

Quiet hours are a separate user setting (default 22:30–07:30, may cross
midnight; set in the installer Q&A, chat, or the settings page, last change
wins). They only block proactive contact, automatic platform posts (a proactive
action), and push notifications; they never block a reply to the user or a
draft the user confirms, so a confirmed
`pending` write still goes out during quiet hours. A chat change accepts only
three fixed whole-message patterns (`安靜時段改成 <time> 到 <time>`,
`以後<time>後不要吵我`, `深夜不要打擾我，<time> 到 <time>`; 24-hour times or
上午/下午/晚上 plus point hours; pattern 2 changes only the start), writes a
matching request directly to settings without first proposing a candidate,
and replies with the new interval and how to change it; if the interval is
already current, it says no change is needed. A candidate is valid only for
the immediately following message: only an exact `可以`, `好`, or `確定`
(allowing only surrounding spaces and a sentence-ending `。`, `！`, or `!`; question marks and ellipses are not agreement) counts as agreement,
and the candidate is written only after the user agrees. Every other reply
clears the candidate immediately and writes nothing, including variants such
as `好吧`, `好啊`, `好喔`, `好的`, `嗯`, `對`, `沒問題`, `可以喔`, `同意`,
`OK`, and `好的，謝謝`, vague replies such as `晚一點`, `再晚一點`, or
`早一點`, and refusals such as `不要`, `太早了，不要`, `先不要，謝謝`,
`不要改太多`, `不要改時間`, `不要改了吧`, `不改`, `先不改`, `暫時不改`,
`先別改`, `先不用`, `不要改動`, `不要改設定`, `這個設定不要改`,
`我不要改這個設定`, `算了`, `算了吧`, and `太早了呢`; a refusal replies that
quiet hours stay at the current interval, while other non-agreement replies
ask the user to reply `可以` or restate a fixed pattern. Ordinary chat that is
not a change request gets a normal reply and also clears the candidate. A
candidate never crosses messages, restarts, or proactive messages (ordinary chat, a message blocked by the safety gate, a message sent while the companion is asleep, a host restart, or an interleaved proactive message clears it); when a
new fixed pattern arrives while a candidate exists, the new pattern is
written directly and the old candidate is not kept; changing quiet hours on
the settings page also clears the candidate. A message with a quiet-hours clue or a time-change clue (including polite short phrases such as `請勿打擾`, `勿打擾`, and `不要打擾` (including trailing particles such as `不要打擾我了`, `別吵我啦`, and `不要吵我好不好`); day-shift or broader period words when they appear with a quiet-hours or time-change clue; and vague changes) gets a clarifying question with the three examples, writes nothing, and clears any old candidate; a sentence that merely mentions a time range without a quiet-hours or change clue, ordinary chat such as `不要打擾他`, and completely unrelated chat get a normal reply. Deep-night priority clips a wake window that overlaps quiet hours to
the remaining part, cancels a window fully covered by quiet hours, marks a
scheduled wake plan for rescheduling when quiet hours begin in the middle of a
wake window and a plan already exists, picks a future time inside the
remaining part of the same window after quiet hours end instead of waking
immediately after checking the window and daily wake caps (skipping the window
if no usable time remains or a cap is reached), rolls skipChance normally at
quiet end when no plan existed yet before picking a time, and does not start a
proactive contact immediately
after deep night ends; cooldowns and daily caps still count as usual; for a wake window that crosses midnight, per-window wake counts are accumulated across days under the window's start date (not reset at midnight), while the daily cap still counts by calendar day.

## Transport boundary

The public `fetchJson` helper remains GET-only with a strict options
whitelist. Write methods (POST/PUT/DELETE) exist only inside the
adapters, over the same exact-host allowlist (`api.x.com`,
`graph.facebook.com`, `graph.instagram.com`, `graph.threads.net`,
`www.googleapis.com`, `oauth2.googleapis.com`, model hosts), with
userinfo and non-standard ports rejected, a header whitelist
(method-override headers blocked), request-body and response-size limits,
timeouts, and redirect refusal. Token refresh uses only official exact-host
endpoints: `POST https://oauth2.googleapis.com/token` (YouTube),
`POST https://api.x.com/2/oauth2/token` (X), and the GET refresh endpoints
`https://graph.instagram.com/refresh_access_token` and
`https://graph.threads.net/refresh_access_token` (Meta). Instagram and
Threads refresh failures are wrapped with `safeErrorInfo` into the shared
safe error (keeping `kind`/`status`/`retryAfterMs`, with no platform raw
text); reclassifying with `classifySafeError` prefers the stored valid
`error.safe.category`, so a 400 `invalid_grant` stays `credentials` and a
timeout stays `network`. Refresh tokens,
client secrets, and refreshed access tokens stay out of state files, logs,
and the page snapshot. YouTube and Meta refreshed access tokens stay in
memory only. X refresh tokens are single-use; refreshes are process-wide
single-flight per credential, rotated tokens alias the old and new keys
to the same session, the rotated `refresh_token` is kept in memory and
passed to the host callback, and the bundled host atomically writes it
back to `.env` (`0600`) without logging or printing it. If persistence
fails, the adapter records the failure and throws an explicit error; the
rotated token stays usable in memory. Later calls fail explicitly with
`X refresh token persistence is pending: ...` until a host callback retries
persistence successfully. The in-memory refresh session map holds at most 32 keys in total
(aliases included; each session keeps up to 8 token aliases). Sessions with
a refresh in flight, an unpersisted rotated token, or a persistence error
are skipped by LRU eviction and may temporarily exceed the cap until that
work finishes. If the persistence callback keeps failing, those sessions
remain protected and are not evicted, so many distinct failing credentials
can keep the map above 32 keys; this intentional tradeoff avoids losing a
single-use refresh token.
Each platform write payload (YouTube `comment`/`reply`, X
`post`/`reply`/`like`, Meta `facebook-post`/`instagram-media`/`publish`/
`threads-post`), every token-refresh body (YouTube/X/Meta `token-refresh`),
and YouTube `comment-query`/`rate-query` parameters are validated against
`PLATFORM_PAYLOAD_WHITELIST` through `assertPlatformPayload(platform,
action, payload)` before the transport call; other read query keys are
fixed inside each adapter and do not go through `assertPlatformPayload`.
The whitelist requires a plain object (prototype `Object.prototype` or
`null`), rejects unknown platform/action names, symbol keys, `toJSON`,
non-enumerable fields, accessors, non-scalar values, and unlisted fields,
and returns a deep clean copy; every call site serializes only that copy
for the request.
Hosts supplying a custom `quotaStore` must implement `youtubeSpend`,
`youtubeSnapshot`, `xReserve`, `xSettle`, `xCancel`, and `xSnapshot`;
`xCancel` releases an unsettled reservation without charging the day and is
used only when a host write guard refuses dispatch before any request is
sent (see `docs/host/state-contract.md`).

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
API，不爬取、不重用 cookie／session。寫入**預設開啟**
（`readOnly: false`、`allowWrite: true`、`write: { enabled: true,
mode: 'pending' }`）；三個拼寫必須一致，宿主仍可明確把寫入關掉。
每個宿主都必須在首次使用、設定頁與啟用控制顯示核心提供的寫入告知
（`src/write-policy.mjs` 的 `WRITE_DISCLOSURE`），並提供一鍵關閉
（`one-click-disable` 會設 `writesDisabledByUser` 與 `disabledAt`，
關閉狀態須跨重啟保存；重新啟用前要再次確認告知
`noticeAcknowledged`）。核心提供告知文字、告知時機、控制狀態契約、
政策解析與寫入前檢查（缺憑據、設定停用、不支援平台、X 未啟用或沒有
每日預算都會拒絕）；畫面與保存由宿主負責，核心不碰網路與畫面。
`pending` 模式草稿待宿主確認才送出，`auto` 模式送出即派送，告知確認
後不另設逐次批准牆，自動模式的發文責任在宿主。dry-run 預覽不派送、
不留紀錄。所有外發文字先過 SafetyGate；沒有平台憑據就不寫入（核心
`writeCredentialKeys()` 接受該平台任一已設定的候選憑據欄位）。
本地宿主已改用上述核心政策：首次啟動、設定頁與重新啟用都顯示告知，
一鍵關閉狀態保存在宿主狀態並跨重啟保留，一鍵關閉會清除已讀告知，
重新啟用需再次確認已讀告知。宿主在核心喚醒時段依抓取計畫讀取平台，
把內容交核心 `LifeLoop` 決定；YouTube 留言實際讀取受
`commentsPerVideoMax`（預設 3）與 `maxVideosWithComments`（預設 3）
限制，同一影片不重複讀，遇配額或 429 停止；值得分享的內容先在本機
聊天附連結與理由，分享成功與發文待確認／已送出會寫入核心短期記憶與
日記，寫入開啟且有憑據才同步平台。
生活閉環在 YouTube 的發現只記窗台、不自動發文；X／Meta 預設建立
`pending` 草稿（`auto` 模式受核心每日上限：每平台 2 則、合計 3 則），
Meta 需對應帳號 ID，Instagram 沒有 `imageUrl` 時略過；`unknown` 只記
日記、永不自動重發，熔斷期間自動寫入降為 pending。
權杖更新只走官方端點：YouTube `oauth2.googleapis.com/token`、X
`api.x.com/2/oauth2/token`、Instagram `graph.instagram.com/refresh_access_token`、
Threads `graph.threads.net/refresh_access_token`。Instagram／Threads 更新失敗改以
`safeErrorInfo` 包成共用安全錯誤（保留 `kind`／`status`／`retryAfterMs`，不帶平台
原文）；再以 `classifySafeError` 分類時優先讀取有效的 `error.safe.category`，400
`invalid_grant` 維持 `credentials`、逾時維持 `network`。更新後的權杖與密鑰不寫狀態檔、日誌或網頁快照；YouTube／Meta 的存取權杖只留記憶體。X 的
refresh token 為一次性，同一程序內同一憑據共用 refresh session
（single-flight），輪替後舊、新 token 都指向同一 session；新 token 會經
宿主 callback 以 `0600` 原子寫回 `.env`，不記日誌、不輸出、不進狀態檔；
宿主持久化失敗時會明確報錯，記憶體仍保留新 token。

失敗分兩種：`failed` 是平台明確拒絕（4xx）或本機派送前拒絕（配額、
預算、驗證），確定沒發出；`unknown` 是逾時、網路錯誤、5xx、成功
回應讀取失敗（超限、不可讀、content-length 無效、chunk 非 binary）
或派送中程序中斷，平台可能已接受，**永不自動重發**，須宿主
查核（可用 `writes.verify` 回讀）後以 `resolveUnknown` 處置。
X 寫入計入每日美元預算（`config.x.writeCostsUsd` 估計成本，預設
發文／回覆／按讚 $0.015，文字含連結的發文／回覆 $0.200，保守裸網域
也算含連結，裸網域以內嵌的完整 IANA TLD 清單（`src/x-url-tlds.mjs`，
1435 筆、2026-12-26 快照、不新增執行期網路請求）另加 141 筆 X 的
twitter-text@3.1.0 會辨識的補充 TLD（`X_URL_EXTRA_TLDS`：`.onion`、
舊／保留的 `.an`、`.tp`、`.um`、`.bl` 與舊品牌 TLD）判斷，例如
`example.zip`、`example.mov`、`example.technology`、`example.onion`
都算含連結；任何以點分隔且結尾是有效 TLD 的前綴都算，所以
`example.com.zzzz`、`example.com。zzzz`、`sub.example.com.zzzz`、
`example.com.zzzz/pay` 也算；長網域逐 label 檢查、不因超過 253 字元
跳過（例如 255 字元的 `a.a...com`；線性掃描，不對整串做高成本 IDNA）。
Unicode IDN 頂級網域（`example.公司`、`example.台灣`、`example.みんな`）
與全形句點網域也會先經 IDNA 正規化再查清單；標籤會同時以原始形式與
去除邊緣 `_`、`-`、組合字元與標點後的形式比對，並接受組合字元（如
`cafe\u0301.com`、`e\u0301.公司`、`a\u0301.台灣`）、底線與開頭結尾
連字號，所以 `example._公司`、`example.-公司`、`例子。公司_`、
`例子。公司\u0301`、`example.xn--55qx5d_zzzz` 也會計入；具 ASCII label
或明確 ASCII 上下文的 `xn--` 頂級網域也接受，任何點後接非 ASCII 字母或
組合字元也保守視為網域；`3.14`、`版本1.2`、`Node.js`、`Hello. World`、
`今天。明天` 不誤判；保守誤判是刻意的：連字號／底線分隔的片段
（`Node.js-com`、`Hello.bar-baz`、`example.foo-bar`、`example.co-m`、
`example.com-zzzz`）與全形句點數字句（`版本1。中文`、`第1。章`、
`2026。年`）也算含連結，但與 `twitter-text@3.1.0` 的差異掃描沒有發現
「twitter-text 會擷取但 `xTextContainsUrl` 回 false」的情況（差異表見
`SECURITY.md`）；本地宿主
設定頁可調五項成本，五項都必須是 0.001–1000 美元）；YouTube
寫入計入配額帳本（官方配額表估計 50 units），讀留言列表每次 1 unit
且每次醒來有上限。兩者皆未以真實憑據實測，目前僅 mock 驗證。
平台連線自檢在本地宿主設定頁「連線自檢（不發文）」，三顆按鈕各自只讀不寫、
不建立 journal 紀錄。自檢結果、窗台足跡、設定頁、聊天／叫醒錯誤通知與聊天
紀錄系統錯誤全部走 `src/safe-errors.mjs` 同一個共用錯誤模組輸出，不各畫面
自寫一份，也不顯示平台或模型原始錯誤訊息；失敗時只顯示五類白話之一：憑據錯誤（401、OAuth invalid_grant／
invalid_token、Graph 190、400 含憑據字樣）、權限不足（403）、額度用完（402／429、
quota／rate limit、本機預算拒絕）、網路問題（逾時、fetch failed、ECONN*、
EAI_AGAIN、socket）、其他問題（含設定不完整、缺憑據／帳號 ID、OAuth 身分不符
與未預期回應），並附固定的下一步建議。每則失敗訊息固定附上提醒：
`⚠️該訊息可能有你的密鑰，如果你要截圖或分享，請先確認會自行遮住以及勿公開散布，另外我是不會記住這訊息，已遺忘。`
正常互動（聊天回覆、主動聯繫、分享留言、醒來報平安）不算錯誤，內容不變且不附提醒。
成功時顯示連線成功。本機紀錄（journal、writes 紀錄、狀態檔、local-host 日記、
聊天紀錄系統訊息與窗台讀取失敗紀錄）對錯誤只存四欄：分類、時間、平台、發生畫面，
不存平台或模型原始訊息；發生畫面是純文字標籤、不是截圖也不存畫面內容，固定六個值：
自檢、窗台、設定、聊天、叫醒、聊天紀錄。本機紀錄一律以正規四欄
`errorCategory`／`errorAt`／`errorPlatform`／`errorSurface` 儲存：journal、local-host
日記失敗條目、窗台讀取失敗、狀態檔系統錯誤與聊天紀錄系統錯誤；序列化 JSON 只輸出
這四欄。為相容舊呼叫端，journal 讀取檢視另有非枚舉的 `error` getter 回傳分類，
窗台讀取檢視另有非枚舉的 `readError`／`readErrorAt`／`readErrorSurface` getter，
這些 getter 不會被序列化。舊格式紀錄（journal 的 `error`、窗台的 `readError*`
或自由文字錯誤）載入時遷移為正規四欄，舊自由文字錯誤正規化為其他問題。正常日記
仍是 `{at, kind, text}`，只有失敗條目用四欄。設定頁的待確認草稿若有錯誤，以及
結果不明的草稿，都用共用錯誤區塊顯示分類、下一步建議與固定提醒，不顯示平台原文；
結果不明的草稿保留草稿文字與「永不自動重發，請先到平台人工核對」。既有
`redactSecrets()` 遮罩規則保留（Bearer／Basic 權杖、查詢字串與
鍵名密鑰含反斜線跳脫 JSON 鍵名與引號／跳脫值、`x-api-key`／`x-goog-api-key`
（含 `proxy-x-api-key` 等連字號前綴）標頭、設定中填入的憑據值本身；一般文字如
`x-request-id` 不誤遮），遮罩不弱化，也不新增形狀掃描規則。
錯誤出口集中在 `src/safe-errors.mjs` 的 `ERROR_CODES` 註冊表（7 筆：`ok`、`credentials`、`permission`、`quota`、`network`、`config`、`other`，各自定義代碼、分類、固定文字與四欄位），並定義前綴 `ERROR_PREFIXES`；`docs/error-exits.md` 由 `scripts/error-exits.mjs --write` 自動產生，`--check` 納入 `npm run check` 並要求與註冊表 1:1 同步。唯一出口 helper 為 `errorExit(code, options)`，只收已註冊且非 `ok` 的代碼（傳入 `ok` 會拋 TypeError）與原型為 `Object.prototype` 或 `null` 的 plain object，只接受可枚舉 own data property 的 `prefixKey`／`platform`／`surface`／`at`，拒絕原型繞過、accessor、非枚舉欄位、symbol 鍵、未知鍵、原始 Error／Date／Map 與 `message`／`stack`／`response` 等原始欄位；Proxy trap 拋出的例外會轉成固定 TypeError、不轉送被攔截的原始文字；`surface` 必須是六個發生畫面標籤之一，`at` 必須是合法 Date 或可解析的 ISO 時間字串；`platform` 必須在固定白名單（`local`／`openai`／`anthropic`／`gemini`／`model`／`x`／`youtube`／`meta`／`facebook`／`instagram`／`threads`），`prefixKey` 只收已註冊前綴，`formatErrorText` 只收已註冊或 allowlist 前綴並拒收 `ok` 與成功標題（拋 TypeError，成功文字由呼叫端直接使用）；`errorNotice` 委派到 `errorExit`，`safeErrorInfo`、`createErrorRecord`、`normalizeErrorRecord` 會把未知 platform 正規化為 `local`，不接受原始 Error。靜態掃描（`scripts/error-exits.mjs --check`，納入 `npm run check`）禁止白名單外檔案裸寫 `console.error`／`console.warn`／`process.stderr.write`、把原始錯誤內容傳入回應、介面或輸出、以 `eval`／`Function`／`new Function` 執行動態程式碼，以及未註冊的硬編碼錯誤代碼與硬編碼錯誤文字；白名單只有 `src/safe-errors.mjs` 與 `scripts/error-exits.mjs`。掃描是零依賴 tokenizer 與資料流啟發式分析，不是完整 JavaScript 解譯器；能偵測的形式是代表性覆蓋，不是窮盡保證。例如物件展開 `{ ...console }`、namespace rest 解構、需要常數摺疊的計算鍵解構、把 console／process 當參數後在 default／function／arrow／class 參數解構、陣列 `.join` 動態組出的方法名稱、`Object.assign({}, console)`、`Object.create(console)`、`(0, console)`、`Promise.resolve(console)`、`process.getBuiltinModule(...)`、動態 `import('node:console')`、IIFE／函式回傳動態產生的未註冊代碼都不在覆蓋範圍；掃描採保守策略，可能對安全運算式誤報。完整代表形式、已知未覆蓋寫法、保守誤報說明與規則表見 `docs/error-exits.md` 的「已知限制 / Known Limitations」；文件宣稱不得高於實作。舊違規登錄在 `scripts/error-exits-baseline.json`（固定上限 13 筆、`maxEntries` 13，只允許核准的既有違規指紋與允許重數：`not found` 允許 2 筆、其餘各 1 筆；entries 必須依 file、line、rule 正規化排序；附完整性 digest），CI 只減不增：新違規、超過上限、已清除但未移除的 stale 項目、既有位置的正規化 snippet 改變（`baseline snippet changed`）、重排 entries、重複核准指紋替換舊項目、未核准指紋、手動改動 baseline、digest 不符、新增或替換項目、調高 `maxEntries` 都會失敗；`--check --baseline-base <ref>` 以 Git 基準版本比對，禁止新增項目、提高 `maxEntries` 或增加筆數；`--check --baseline-parent <ref>` 以父版本或 merge-base 檢查單調收斂，禁止新增指紋、提高 `maxEntries` 或增加筆數（行號可因程式碼移動而更新），時間序列中把已移除的指紋與違規程式碼一起還原也會失敗；`--write-baseline` 只能移除既有項目、更新既有違規行號或降低 `maxEntries`，不能新增、替換、重排、超過允許重數或調高，且會相對 `HEAD`（或指定 `--baseline-parent`）拒絕寫回超過父版本的項目或上限。零依賴，只用 Node 內建模組。
`src/adapters.mjs` 另匯出 `PLATFORM_PAYLOAD_WHITELIST` 與
`assertPlatformPayload(platform, action, payload)`：所有平台寫入 payload（YouTube
`comment`／`reply`、X `post`／`reply`／`like`、Meta `facebook-post`／`instagram-media`／
`publish`／`threads-post`）、所有權杖更新 body（YouTube／X／Meta `token-refresh`）
與 YouTube `comment-query`／`rate-query` 查詢參數在送出前都先過白名單；其餘一般
讀取查詢鍵由各 adapter 以固定參數組出，不經 `assertPlatformPayload`。白名單要求
plain object（原型只能是 `Object.prototype` 或 `null`），拒絕未知平台／動作、symbol
鍵、`toJSON`、非枚舉欄位、accessor、非純量值與任何未列欄位，並回傳深層乾淨複本；
所有呼叫點都只序列化該複本供實際送出，避免以原型鏈、自訂 `toJSON`、getter、非枚舉欄位或
symbol 繞過。
YouTube 有 OAuth 時自檢讀 `channels.list(mine=true)`（1 配額單位）；只有 API key 時
改讀 `videos.list(chart=mostPopular)` 公開資料（1 配額單位），不再回報設定不完整；
配額在憑據解析完成、實際送出讀取前才扣，設定失敗不扣配額。
X 自檢讀 `GET /2/users/me`，費用上限 **US$0.010**、占用 X 每日預算且需每日預算
大於 0；Meta 依已填的粉專／Instagram／Threads 帳號 ID 讀基本資料，無本機配額
帳本。自檢不發文、不建立留言或按讚，也不會寫入發文 journal。以上全部只以 mock
測試，尚未以真實憑據實測。
發文費用透明：journal 紀錄把送出前預估 `costEstimate`（`{ kind: 'x-usd' | 'youtube-units' | 'none', amount, note }`）與送出後實際 `actualUsage`
（`{ kind, amount, source, note }`）分開存放，不混寫。`writes.preview`／dry-run
只顯示預估、不派送也不留紀錄；`auto` 模式不經送出前確認畫面直接派送，預估仍記在
journal 並在窗台足跡可見，送出前預估畫面僅屬於 pending／dry-run 流程。未派送（pending、睡眠守門擋下、本機拒絕、送出前
失敗）的實際用量是 0、來源 `not-dispatched`；Meta 派送成功來源
`platform-not-reported`（沒有本機配額帳本）；X／YouTube 派送成功以本機帳本估算
為實際量、來源 `local-ledger`，平台不回報單次費用，結果不明時來源 `unknown`
並標示只是本機帳本估算。UI 在草稿與窗台足跡分開顯示「費用：預估 …｜實際 …
（來源）」，窗台資料含 `writes`／`writesTotal`。尚未以真實帳單實測，X／YouTube
的「實際」是本機帳本估算，不是平台帳單。
X OAuth 的每日預算帳本以 `x-oauth-quota` 加 OAuth clientId 為穩定指紋，
refresh token 輪替或宿主重啟後仍延續同一日花費與上限（`bdd123b` 曾用 `x`
加 refresh token 的舊指紋；若沿用該版本的本機舊狀態升級，第一次
啟動會一次性重置當日 X OAuth 花費）。
睡眠／停止守門延伸到 adapter 真正送出 HTTP 之前：X 在 OAuth refresh
`await` 完成後、`fetch` 前重檢，YouTube／Meta 寫入也套用；拒絕時維持
`pending`、不送出、不扣 X 預算或 YouTube 配額。宿主在 `confirmDraft` 或
自動同步的 `await` 之後若已入睡而結果為 `sent`，會如實標示送出期間入睡
（`sentDuringSleep`／`sleeping-after-send`），保留已送出紀錄與日記、
不記為使用者手動觸發、不重送。
安靜時段（預設 22:30–07:30，可跨午夜；安裝問答、聊天與設定頁共用同一設定，
最後修改為準）只擋主動聯繫、自動平台發文（屬主動行為）與推送，不擋回覆使用者，也不擋使用者確認的草稿，
所以確認中的 `pending` 寫入在安靜時段仍會送出；聊天修改只認三種固定句型
（`安靜時段改成 <時間> 到 <時間>`、`以後<時間>後不要吵我`、`深夜不要打擾我，<時間> 到 <時間>`；
時間可用 24 小時制或上午／下午／晚上加點數，句型 2 只改開始），符合句型時直接寫入，
不先提候選，並回覆新區間與更改方式；新區間與目前相同時回覆已經是該區間、不用改。
候選只對緊接下一句有效：只有緊接的下一句是「可以」「好」或「確定」（只容許前後空白與句尾的「。」「！」「!」，問號與省略號不算同意）
才算同意，使用者同意才寫入候選；其他任何回覆都會立即清除候選、不寫入，包括
「好吧」「好啊」「好喔」「好的」「嗯」「對」「沒問題」「可以喔」「同意」「OK」
「好的，謝謝」等變體、模糊說法與否定短回覆（如「太早了，不要」「先不要，謝謝」
「不要改太多」「不要改時間」「不要改了吧」「不改」「先不改」「暫時不改」「先別改」
「先不用」「不要改動」「不要改設定」「這個設定不要改」「我不要改這個設定」「算了」
「算了吧」「太早了呢」）；拒絕時回覆安靜時段維持目前區間，其他非同意回覆會清除候選並
回問，請使用者回「可以」或重說固定句型；未認出更改意圖的一般聊天照一般回覆，也會清除
候選。候選不跨句、不跨重開、不跨主動訊息，被安全閘門擋下的訊息與睡眠中送出的訊息也會清除候選；候選存在時收到新的固定句型，直接以新句型寫入，
不保留舊候選；在設定畫面改安靜時段也會清除候選。帶有安靜時段線索或更改時間線索的訊息（含禮貌的「請勿打擾」「勿打擾」「不要打擾」等短句，含句尾語氣詞，例如「不要打擾我了」「別吵我啦」「不要吵我好不好」；搭配安靜時段或更改線索的日移詞或時段詞；以及模糊更改）會先回問並附三種句型範例，不寫入並清舊候選；單純提到時間範圍而沒有安靜時段或更改線索的句子（例如「8:00到10:00要開會」「明天8:00到10:00要開會」）與「不要打擾他」這類一般聊天、完全無關的聊天照一般回覆。深夜優先會把與安靜時段重疊的作息窗裁切到剩餘部分、蓋滿整個醒來
窗時取消當天該窗、作息窗中途遇安靜時段時，若該窗已有喚醒計畫就標記為待重排，
安靜結束後不立即補醒，而是在同窗剩餘時間重新挑一個未來時間（重排前先檢查每窗
與每日上限；沒有可用時間或已達上限就跳過該窗）；若當時尚無喚醒計畫，安靜結束
後照一般流程先擲整窗跳過機率，再挑時間；深夜結束不連續主動聯繫，冷卻與每日
上限照常計算；跨午夜的作息窗，每窗喚醒次數以作息窗開始日期跨日累計（不會因換日重置），每日上限仍按日曆日計算。
`xOAuthSessions` 整個對照表最多 32 個鍵（含 alias，每個 session 最多 8 個
token alias）；有進行中 refresh、待持久化 token 或持久化失敗待重試的
session 會暫時跳過淘汰（可能暫時超過 32，完成後再淘汰）；若宿主 callback
持續失敗，這些持久化失敗的 session 會一直受保護而不被淘汰，大量不同憑據
可能讓對照表長期超過 32 個鍵（刻意取捨，避免遺失一次性 refresh token）。
refresh token 持久化失敗會記錄，後續呼叫明確報錯，有宿主 callback 時先
重試持久化。自訂 `quotaStore` 需實作
`youtubeSpend`、`youtubeSnapshot`、`xReserve`、`xSettle`、`xCancel`、
`xSnapshot`；`xCancel` 只釋放未結算的預留、不計入當日花費，用於宿主守門
在送出前拒絕時取消預留（詳見 `docs/host/state-contract.md`）。
風控熔斷：429／403／5xx 累積達門檻即開啟冷卻，期間讀取拒絕、
自動寫入降級為 pending；冷卻後半開探測，成功關閉、失敗重開，
宿主可隨時重置；熔斷狀態落盤，重啟不清除。
