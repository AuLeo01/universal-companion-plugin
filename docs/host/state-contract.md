# Host state contract

This document defines what the host integration layer writes to disk, in what
format, and how damage is handled. It is the contract between the companion
core and any host process that supplies a state directory (`stateDir`).

## Files

All files live in one host-chosen state directory. The directory is created
with mode `0700` and tightened to `0700` if it already exists wider; files
are mode `0600`. If the state directory itself, `state.json`, or
`quota.json` is a symlink, it is refused; ancestor path components are the
host's responsibility and are not inspected.

| File | Contents |
| --- | --- |
| `state.json` | Companion state: memory, diaries, mood, share desire, write journal, circuit breakers, discovery history |
| `quota.json` | YouTube and X quota ledgers, keyed by credential fingerprint |
| `quota.lock` | Transient advisory lock file; exists only during a quota update |
| `state.json.corrupt-<timestamp>-<random>` | Quarantined corrupt state, created only on explicit request |
| `quota.json.corrupt-<timestamp>-<random>` | Quarantined corrupt quota ledgers, created only on explicit request |

Credentials are never written to any of these files. Quota ledgers are keyed
by the SHA-256 fingerprint of `kind + "\0" + credential`, computed by the
adapters; the credential itself stays in host memory. YouTube uses
`youtube` plus the API key or OAuth refresh token; X with a bearer token
uses `x` plus the bearer token; X OAuth uses `x-oauth-quota` plus the
OAuth client id, so rotating the single-use refresh token or restarting
the host keeps the same daily spend and budget ledger. The earlier
`bdd123b` build used `x` plus the refresh token; a
local test state created by that build therefore resets that day's X OAuth
spend once when first loaded by the current build, because the old ledger
key is not read. X refresh sessions in memory: the map holds at most 32
keys in total (aliases included), and each session keeps at most 8 token
aliases. Sessions with `refreshInFlight`, `pendingPersistToken`, or
`persistenceError` are skipped by LRU eviction and may temporarily exceed
the cap until that work finishes; eviction runs again when a refresh or
persistence completes. If the host persistence callback keeps failing,
those sessions stay protected and are not evicted, so many distinct failing
credentials can keep the map above 32 keys; this intentional tradeoff avoids
losing a single-use refresh token.

## Envelope

Both JSON files share one envelope:

```json
{
  "kind": "companion-state",
  "schemaVersion": 1,
  "savedAt": "2026-12-25T03:00:00.000Z",
  "checksum": "<sha256 hex of JSON.stringify(payload)>",
  "payload": { }
}
```

- `kind` is `companion-state` for `state.json` and `quota-ledgers` for
  `quota.json`. A mismatched kind is corruption.
- `schemaVersion` is an integer. Readers accept exactly the version they
  implement (currently `1` for both files) and refuse anything else.
- `checksum` covers the payload only. Any mismatch is corruption.
- `payload` must be a JSON object. A null, number, string, or array payload
  is corruption, never "no state"; only a missing file means no state.

## Companion state payload (`state.json`)

```json
{
  "memory": {
    "nextId": 3,
    "items": [
      {
        "id": "mem-1",
        "text": "...",
        "source": { "platform": "youtube", "id": "...", "url": "...", "observedAt": "..." },
        "visibility": "private",
        "kind": "observed",
        "createdAt": "..."
      }
    ]
  },
  "diary": {
    "public":  [ { "text": "...", "source": { }, "createdAt": "..." } ],
    "private": [ { "text": "...", "source": { }, "createdAt": "..." } ]
  },
  "mood": { "value": 0.0, "halfLifeHours": 16, "updatedAt": 0 },
  "shareDesire": { "threshold": 1, "cooldownMs": 360000, "score": 0, "lastSharedAt": 0 },
  "writes": { "records": [
    { "id": "write-<uuid>", "platform": "threads", "action": "post",
      "text": "...", "targetId": null, "accountId": "123", "imageUrl": null,
      "status": "pending", "remoteId": null, "containerId": null,
      "error": null, "verification": null,
      "costEstimate": { "kind": "x-usd", "amount": 0.015, "note": "estimated before dispatch" },
      "actualUsage": { "kind": "x-usd", "amount": 0, "source": "not-dispatched",
        "note": "not dispatched; no usage counted" },
      "createdAt": "...", "updatedAt": "..." }
  ] },
  "circuitBreakers": {
    "youtube": { "platform": "youtube", "state": "closed",
      "consecutiveFailures": 0, "openedAtMs": null, "retryAtMs": null,
      "lastFailureStatus": null },
    "x": { "platform": "x", "state": "closed", "consecutiveFailures": 0,
      "openedAtMs": null, "retryAtMs": null, "lastFailureStatus": null },
    "meta": { "platform": "meta", "state": "closed",
      "consecutiveFailures": 0, "openedAtMs": null, "retryAtMs": null,
      "lastFailureStatus": null }
  },
  "discovery": { "seen": ["youtube:video-1", "title:normalized title"] }
}
```

Rules:

- Memory IDs are `mem-<n>`, unique, and `nextId` must exceed every item ID.
- On load, every memory and diary entry is re-validated through the safety
  gate and the source rules (platform host match, no credential parameters).
  A state file that was hand-edited to smuggle in a secret or an unbacked
  source is refused, not trusted.
- Mood `value` stays within `[-1, 1]`; share-desire values stay within the
  ranges the in-process classes enforce.
- The factory auto-saves after every mutation when `stateDir` is set.
- Write journal records carry only SafetyGate-checked text and platform
  IDs, never credentials. A record persisted as `dispatching` means the
  process stopped mid-request; on load it is restored as `unknown` and
  is never auto-resent (see `docs/write/platform-writes.md`).
- Every local record's error fields store only four fields: category, time,
  platform, and surface (發生畫面), never the platform's or model's raw
  error message. The canonical field names are `errorCategory` (憑據錯誤,
  權限不足, 額度用完, 網路問題, or 其他問題), `errorAt`, `errorPlatform`,
  and `errorSurface`. The surface is a plain-text label, not a screenshot
  or screen content, fixed to one of six values: 自檢, 窗台, 設定, 聊天,
  叫醒, 聊天紀錄. Write journal records, local-host diary failure entries,
  windowsill read-failure records, host-state system error messages, and
  chat-log system errors (`role: 'system'`, empty `text`, kind `setup` or
  `blocked`) all store these four canonical fields; serialized JSON contains
  only them. For older callers, journal read views expose a non-enumerable
  `error` getter returning the category, and windowsill read views expose
  non-enumerable `readError` / `readErrorAt` / `readErrorSurface` getters;
  these getters are not serialized. Normal diary entries keep
  `{at, kind, text}`; only failure entries use the four-field shape. Older
  saved shapes (journal `error`, windowsill `readError*`, or free-form error
  text) are migrated to the canonical four fields on load or update, with
  older free-form error text normalized to 其他問題, and missing surfaces
  default to a safe label. All user-facing error displays use the shared
  `src/safe-errors.mjs` output; normal interactions (chat replies,
  proactive contacts, shared notes, wake check-ins) carry no reminder.
- Each write record keeps `costEstimate` (what was predicted before
  dispatch) and `actualUsage` (what can be said after settlement) as
  separate fields; they are never merged. `actualUsage.source` is one of
  `not-dispatched`, `local-ledger`, `platform-not-reported`, or `unknown`.
  Records written before these fields existed load with both set to `null`;
  a restored `dispatching` record with an estimate gets `actualUsage` with
  `source: 'unknown'` and a local-ledger estimate only. Read-only platform
  self-tests never create a write journal record.
- Circuit breaker state persists so a restart does not clear an active
  cooldown. A half-open probe in flight at shutdown is not resumed.
- Discovery `seen` keys are `platform:id` and normalized-title keys.
- `writes`, `circuitBreakers`, and `discovery` were added in 0.2.0
  within schema version 1: state files written by 0.1.0 lack them and
  load with an empty journal, closed breakers, and no seen history.

## Quota payload (`quota.json`)

```json
{
  "youtube": {
    "<sha256 fingerprint>": { "dateKey": "2026-12-25", "unitsUsed": 0, "searchCallsUsed": 0 }
  },
  "x": {
    "<sha256 fingerprint>": {
      "latestDateKey": "2026-12-25",
      "days": { "2026-12-25": { "spentMicroUsd": 0 } },
      "reservations": {
        "<uuid>": { "dateKey": "2026-12-25", "costMicroUsd": 5000, "createdAtMs": 0 }
      }
    }
  }
}
```

Rules:

- YouTube `dateKey` is the America/Los_Angeles calendar date; only a
  strictly newer date resets both counters. A regressed date (clock
  rollback) never resets a newer ledger: snapshots return the existing
  ledger unchanged and spends against the regressed date are refused.
- Ledger shapes and numbers are validated on every load: counters and
  costs are non-negative integers, `dateKey` values are real calendar
  dates, reservation timestamps are finite. A malformed payload is
  corruption (`StateCorruptionError`); negative values never reach budget
  arithmetic. Caller-supplied `dateKey` arguments are likewise validated
  as real calendar dates (`9999-99-99`, `2026-02-30` are rejected before
  any disk access), and the in-process adapter ledgers apply the same
  monotonic date rules as the file ledger.
- Reservation IDs are looked up as own properties only: prototype-chain
  names such as `__proto__`, `constructor`, or `toString` are unknown
  reservations and settle as `false` without touching the ledger.
- X `dateKey` values are UTC dates. A reservation settles on its own day,
  even across UTC midnight, and counts as spent even when the request
  fails or times out, because the platform may have billed it.
- X ledgers follow the same monotonic date rule as YouTube: the newest
  date ever seen is persisted as `latestDateKey` and survives day
  pruning, so a regressed date never reopens an older day's budget —
  snapshots return the newer day's view without pruning, and reserves
  against the regressed date are refused. Ledgers written before
  `latestDateKey` existed derive it from their day and reservation dates
  on load and persist it on the next write; a malformed `latestDateKey`
  is corruption.
- Reservations abandoned for more than seven days (the holder process died
  after dispatch) settle as spent on their own day. They are never
  released back into the budget.
- Settled past days are pruned; days with outstanding reservations are kept.

### Custom `quotaStore` interface

A host may pass a `quotaStore` instead of using the in-process ledgers.
The bundled implementation is `FileQuotaStore` (`src/state.mjs`); a custom
store must provide these six methods with the same shapes and semantics:

| Method | Purpose |
| --- | --- |
| `youtubeSpend(fingerprint, dateKey, { units, searchCalls, dailyUnitLimit, dailySearchLimit })` | Atomically check the daily limits and add usage; throws a local refusal when a limit would be exceeded. |
| `youtubeSnapshot(fingerprint, dateKey)` | Read `{ dateKey, unitsUsed, searchCallsUsed }` without resetting on a regressed date. |
| `xReserve(fingerprint, dateKey, { costMicroUsd, budgetMicroUsd })` | Atomically check the daily budget and return an opaque reservation id. |
| `xSettle(fingerprint, reservationId)` | Settle a reservation as spent on its own UTC day (even on request failure/timeout); returns `false` for an unknown id. |
| `xCancel(fingerprint, reservationId)` | Release an unsettled reservation without charging the day; returns `false` for an unknown id. Used only when a host write guard refuses dispatch after reservation but before any HTTP request is sent. |
| `xSnapshot(fingerprint, dateKey)` | Read `{ spentMicroUsd, reservedMicroUsd }` for the day. |

`FileQuotaStore` implements all six plus `quarantine()`. `xCancel` never
adds spend; it only removes the reservation so the budget is available
again after a pre-dispatch refusal.

## Concurrency

- Every quota operation is a locked read-modify-write: acquire `quota.lock`
  with `O_EXCL`, read, mutate, atomically replace `quota.json`, release.
  Several host processes therefore share one ledger per credential.
- The lock file records the holder PID, creation time, and a random
  ownership token. A lock older than 30 seconds is treated as abandoned
  and broken by atomically renaming it aside and re-verifying inode and
  mtime, so a fresh lock swapped in during the break is restored, not
  deleted. Release unlinks only when the token still matches, so a holder
  whose lock was broken cannot delete a successor's lock. Acquisition
  times out after 5 seconds with an error instead of waiting forever.
- Lock callbacks are synchronous and the critical section must finish
  well within the 30-second stale window: a synchronous section cannot
  heartbeat, so a holder running past it may lose mutual exclusion.
- Companion state (`state.json`) assumes a single writer process. Running
  two companions against one state directory is unsupported; quota files
  are the multi-process surface.

## Atomicity and corruption

- Writes go to a private temp file in the same directory, are `fsync`ed,
  renamed over the target, and the directory is `fsync`ed. A crash leaves
  the old or the new file, never a torn one.
- A file that is not valid JSON, has a malformed envelope, an unsupported
  schema version, or a checksum mismatch raises `StateCorruptionError`.
  Loading refuses it; saving over it is also refused, so corruption is
  never silently overwritten.
- Recovery is explicit: `StateStore.load({ onCorrupt: 'quarantine' })` or
  `store.quarantine()` renames the file to
  `state.json.corrupt-<timestamp>-<random>` for inspection, after which the store
  starts empty. `FileQuotaStore.quarantine()` does the same for
  `quota.json` (under the quota lock) as
  `quota.json.corrupt-<timestamp>-<random>`; the next quota operation then
  starts from an empty ledger, so counters restart only by that explicit
  host decision. Nothing is deleted automatically. Quarantine renames
  are followed by a directory `fsync`, the same durability standard as
  atomic writes.
- State files larger than 64 MiB are refused as corrupt.

## Migration

- Schema changes bump `schemaVersion` and ship a reader that migrates the
  previous version explicitly, or refuses it. Silent best-effort parsing of
  unknown versions is not allowed.
- Within version 1, fields are only added if old readers can ignore them
  safely; removing or reinterpreting a field requires a version bump.

## Local host state (`scripts/local-host.mjs`)

Host APIs load from `src/host-entry.mjs`; the core entry (`src/index.mjs`)
exports core logic only, and its recursive import graph excludes host
modules and `node:http`/`node:https`/`node:http2`. `StateStore`,
`FileQuotaStore`, and `SchedulerHost` are implemented in the core-dependable
`src/state.mjs` because the core factory uses them for optional `stateDir`
persistence; `src/host.mjs` is a compatibility re-export. The bundled local
host (`src/local-host.mjs`, started by `scripts/local-host.mjs`) keeps its
own data under `stateDir` in two separate subdirectories:

| Path | Written by | Contents |
| --- | --- | --- |
| `stateDir/host/state.json` | Local host | Settings (write mode, proactive frequency, taste, push, platform IDs, wellbeing region and AI identity reminder), identity-reminder display state, chat messages, local diary, sleep/wake state, request-scene records, proactive-message timestamps, write-control state, LifeLoop snapshot, last push, pending Meta context, stats |
| `stateDir/core/state.json` | Companion core (`StateStore`) | Core companion state as described above |
| `stateDir/core/quota.json`, `quota.lock` | Companion core | Quota ledgers and lock, when a quota-bearing platform is enabled |

- **Default location:** `UCP_STATE_DIR` if set; otherwise
  `%APPDATA%\UniversalCompanion` on Windows,
  `~/Library/Application Support/UniversalCompanion` on macOS, and
  `$XDG_DATA_HOME/universal-companion` or
  `~/.local/share/universal-companion` on Linux. The host prints the
  chosen folder on startup. Both directories use the same `0700`/`0600`
  permissions, atomic writes, checksum envelope, and symlink refusal as
  the core store.
- **Host payload (envelope `kind: "companion-state"`, `schemaVersion: 1`,
  inner `schema: 1`):** `settings` (`provider`, `model`, `baseUrl`,
  `allowCustomLocalEndpoint`, `timezone` (IANA zone name or `null`),
  `timezoneSource` (`detected`/`installer`/`browser`/`user` or `null`),
  `requests.sleep.enabled`,
  `requests.daily.enabled`, `writeMode` (`pending`/`auto`),
  `proactiveFrequency` (`restraint`/`standard`/`active`), `life` (validated
  configurable life policies: `wake` windows/counts/skipChance/avoid,
  `share` threshold/recordThreshold/topicCooldownDays, `proactive` quiet
  hours/dailyLimit/minInterval/cooldown/longSilence/ignoreAfter, `fetch`
  perPlatformPerWakeMax plus YouTube keyword/result/subscription/comment
  limits and X/Meta limits, `memory` retention/recall, `appointments`
  maxPending/minInterval, `writes` daily platform/total post limits, and
  `recall` switches), `taste` (`likedKeywords`, `dislikedKeywords`,
  `likedAccounts`, `dislikedAccounts`), `push` (`browserNotification`,
  `emailAddress`, `webhookUrl`), `platforms` (`xDailyBudgetUsd`,
  `xWriteCostsUsd` (`post`, `reply`, `like`, `postWithUrl`, `replyWithUrl`,
  each 0.001–1000 USD; older state values outside that range fall back to the
  defaults on load), `youtubeKeywords`, `xTrackedAccounts`, `xKeywords`,
  `facebookPageId`, `instagramAccountId`, `threadsAccountId`), `wellbeing`
  (`region` one of `taiwan`/`hongkong`/`japan`/`us`/`uk`/`international`,
  default `taiwan`; `identityReminder` boolean, default `true`), `budget`
  (`enabled` boolean default `true`; `dailyTokens` default `200000` and
  `monthlyTokens` default `4000000`, each an integer 1000–1000000000 or
  `null`; `dailyUsd` and `monthlyUsd`, each 0.01–100000 or `null`, default
  `null`; at least one limit is required while enabled; `confirmRisk` is
  accepted only in settings updates and is never stored), `nickname` (`value`
  string or `null`, up to 20 characters; `reviewEnabled` default `true`;
  `lastReviewAt` ISO time or `null`; `reviewIntervalDays` default `30`,
  integer 1–365), `replyReview` (`enabled` default `true`; `timeoutMinutes`
  default `1440`, integer 1–43200)),
  `identityReminder` (`firstLaunchShown`, `active`, `reason`,
  `lastShownAt`, `chatsSinceShown`, `dismissedAt`), `messages` (last 200: `id`, `role`
  `user`/`companion`/`system`, `text`, `kind`, `at`), `diary` (last 300:
  `at`, `kind`, `text`), `sleep` (`sleeping`, `since`, `reason`,
  `farewell`, `requestLine`, `lastProbeAt`), `requests` (one entry per
  scene, `sleep` and `daily`, each with `enabled`, `lastTriggeredAt`,
  `pendingAt`, `cooldownUntil`, `lastOutcome`, `lastLine`, `triggers`,
  and up to 20 `history` entries), `proactive` (`lastUserAt`,
  `lastProactiveAt`, `lastReason`), `writeControl` (the core control
  state: `version`, `writesDisabledByUser`, `noticeAcknowledged`,
  `disabledAt`, `updatedAt`), `lifeLoop` (the core `LifeLoop.snapshot()`
  payload; `null` before the first build; includes `version`, `mood`,
  `shareDesire`, `taste`, `memory`, `windowsill`, `proactive`,
  `pushSettings`, `writeMode`, `wakeLog`, `wakePlans` (persisted whole-window
  skip decisions, selected wake times, and interrupted plans awaiting
  rescheduling; entries older than 14 local days are pruned on restore, wake,
  and snapshot), `seen`, `shared`, `interacted`,
  `topicSharedAt`, `postCounts`, and `sleeping`), `lastShare` (last local
  share `platform`/`id`/`title`/`url`/`at` or `null`, used for chat
  feedback), `lastPush` (last push summary or `null`), `pendingMeta`
  (host-only map of pending Meta publish context, cleared once a draft is
  sent; sent records keep `stickerId` in the write journal), `stats` (`chats`,
  `modelFailures`, `sleeps`, `wakes`, `wakesLife`), `pendingQuietHours`
  (`{ start, end, askedAt }` in memory only for a quiet-hours candidate from
  chat; valid only for the immediately following message, cleared by any other
  reply, a restart, or an interleaved proactive message, never written to the
  state file, and `null` when absent), `usage` (`days` keyed by local
  `YYYY-MM-DD`; each day has `models` keyed by `provider/model` with
  `provider`, `model`, `calls`, `estimate`, `actual`, and `counted`, plus
  `free` with local `calls`, `estimate` (calls/input/output/total),
  `actual` (calls/input/output/total), and `models` keyed by model with
  the same estimate/actual split; only the latest 62 local days are kept),
  `notes` (local notes, newest kept up to 300), `dream` (`at`, `text`,
  `sourceDates`, `sourceCount`, `localOnly` or `null`), and
  `nextMessageId`.
- **Model token budget and usage ledger:** `settings.budget` is validated
  on update; only changing from enabled to disabled requires
  `confirmRisk: true` and states the risk text, while saving other settings
  while already disabled is allowed; enabling requires at least one limit.
  Cloud calls count toward the brake; local model calls are recorded under
  `usage.days[date].free` with separate estimate and actual totals per model
  and never count. `estimate` is the local token estimate and `counted` uses
  provider-reported `actual` usage for calls that report it, otherwise the
  estimate. Actual totals use `max(reported total, input+output)` without
  double counting, total-only responses still count as actual, tokens above
  input+output are priced at the output rate, and Anthropic cache read and
  creation tokens are included in input. Budget evaluation, recovery, and
  wake probes use the host clock; production HTTP `/api/life/tick` ignores
  `body.now` and cannot move the day boundary or wake the companion, and
  probe usage that crosses 100% is saved before the early return. A cloud
  budget sleep does not block switching to a local model. `snapshot()`
  exposes `settings.budget` and a top-level `budget` summary (today/month
  totals, ratios, per-model statistics, current limits and adjustable
  `limitRanges`, defaults, thresholds, compact flag, `brakeApplies`, and
  notes; local models report `brakeApplies: false` and level `normal`). At
  80% (`compactPercent`, exactly equal triggers) the host enters compact
  mode (shorter prompt and output cap, proactive contact and platform
  fetches paused); at 100% (`sleepPercent`, exactly equal triggers) it
  sleeps with reason `budget`, stops model calls, uses the fixed farewell
  「我餓到無法動了，去睡覺囉」, and resumes with a wake probe once usage
  falls below 100%. Accounting failures are fail-open and write one safe
  four-column error record on surface `chatRecord`. See `docs/budget.md`.
- **Expression enrichment state:** `settings.nickname` and
  `settings.replyReview` are validated on load and update. Memory decay
  uses `settings.life.memory.decayHalfLifeDays` (default `30`, greater than
  0 and up to 3650), `decayMinWeight` (default `0.05`, greater than 0 and up
  to 1), and `pinWeight` (default `1`, greater than 0 and up to 1, with
  `decayMinWeight` not above `pinWeight`); settings and import validation
  only require decay values greater than 0, so very small values make old
  memories decay to `decayMinWeight` almost immediately. On load, invalid
  life settings are salvaged per field or section instead of resetting all
  of `settings.life`: invalid fields keep their defaults, `decayMinWeight`
  above `pinWeight` is clamped to `pinWeight`, other settings are kept, and
  one safe four-column error record on surface 設定 is written. Entries whose
  text is classified as `crisis` are dropped one by one on load with one safe
  error record (no original wording) instead of rejecting the whole life
  state; import still rejects crisis wording. Notes live in the host state (up
  to 300; entries older than `diaryRetentionDays`, default 90, or later than
  the current time are pruned on add/list, and `snapshot()` exposes the
  latest 50); a sleep-time dream summary is built locally from recent diary
  entries and notes without a model call and is stored in `dream`;
  `snapshot()` exposes `dream`, `notes`, `stickers`, `profiles`, and
  `settings.life.memoryEntries`. Stickers are scanned from
  `stateDir/stickers` (subdirectories included; both scanning and adding
  enforce 2 MB per file and at most 100 images, accepted extensions in
  `docs/expression.md`) and are checked by SafetyGate before every platform
  send path, including automatic `post`, direct `reply`/`comment` with
  review disabled, and pending approval/confirm; missing, deleted, or
  unsafe stickers are rejected before a send record is created. Stickers
  are not attached to platform payloads. HTTP `dataBase64` sticker uploads
  and memory import allow an 8 MB request body (other routes keep 64 KB),
  so a full 2 MB sticker can be uploaded. Drafts submitted through `POST /api/drafts/platform`
  for `reply`/`comment` stay pending while review is enabled; preview,
  edit, approve, and reject use `POST /api/drafts/preview`, `/edit`,
  `/approve`, `/reject`, and expiry (host time) never auto-sends. Memory
  pin/export/import use `POST /api/memory/pin` (strict boolean `pinned`),
  `GET /api/memory/export?format=json|markdown`, and
  `POST /api/memory/import`; import validates `decayPolicy` (plain object
  with exactly `halfLifeDays`, `minWeight`, and `pinWeight`, finite numbers,
  `halfLifeDays` > 0 and <= 3650, weights > 0 and <= 1,
  `minWeight` <= `pinWeight`), rejects invalid policies, crisis wording, and
  malformed entries before restore without overwriting state, applies a
  valid policy and syncs `settings.life.memory`, and keeps the current
  policy when absent; normal state loading drops crisis memory entries one
  by one without rejecting the remaining state; notes use `GET`/`POST /api/notes`; stickers use
  `GET /api/stickers` and `POST /api/stickers/add|delete|check`; profiles
  use `GET /api/profiles` and `POST /api/profiles/create|switch`. The
  default profile keeps `stateDir/host/state.json` and
  `stateDir/core/state.json`; any other profile uses
  `stateDir/profiles/<id>/host/state.json` and
  `stateDir/profiles/<id>/core/state.json`, with stickers in
  `stateDir/stickers` (default) or `stateDir/profiles/<id>/stickers`, so
  memory, diary, budget, drafts, stickers, and usage stay isolated per
  profile. Profile IDs are normalized to safe characters and path
  traversal is rejected. The persona file (`persona.local.json` or
  `personaPath`) is shared by all profiles. See `docs/expression.md`.
- **Quiet hours and time zone:** `settings.life.proactive.quietStart` /
  `quietEnd` (defaults `22:30` / `07:30`, may cross midnight) are the same
  shared setting changed by the installer Q&A, chat, and the settings page
  (last change wins); the settings page and installer Q&A forms are unchanged.
  Chat accepts only three fixed sentence
  patterns anchored to the whole message (allowing leading/trailing spaces and
  trailing punctuation): `安靜時段改成 <time> 到 <time>`,
  `以後<time>後不要吵我`, and `深夜不要打擾我，<time> 到 <time>`. A time is
  either a 24-hour `HH:MM` or `上午`/`下午`/`晚上` plus a point hour and
  optional minutes (`晚上十一點`, `晚上11點`, `上午七點半`); pattern 2 has one
  time and changes only the start while keeping the current end; patterns 1 and
  3 are full ranges, with the comma and `深夜不要打擾我` first in pattern 3. A
  matching request writes directly to settings without first proposing a
  candidate and replies with the new interval and how to change it; if the
  interval is already current, it says no change is needed. A candidate is
  valid only for the immediately following message: only an exact `可以`, `好`,
  or `確定` (allowing only surrounding spaces and a sentence-ending `。`, `！`, or `!`; question marks and ellipses are not agreement) counts as
  agreement, and the candidate is written only after the user agrees. Every
  other reply clears the candidate immediately and writes nothing, including
  variants such as `好吧`, `好啊`, `好喔`, `好的`, `嗯`, `對`, `沒問題`,
  `可以喔`, `同意`, `OK`, and `好的，謝謝`, vague replies such as `晚一點`,
  `再晚一點`, or `早一點`, and refusals such as `不要`, `太早了，不要`,
  `先不要，謝謝`, `不要改太多`, `不要改時間`, `不要改了吧`, `不改`, `先不改`, `暫時不改`, `先別改`, `先不用`, `不要改動`, `不要改設定`, `這個設定不要改`, `我不要改這個設定`, `算了`, `算了吧`, and `太早了呢`.
  A refusal replies that quiet hours stay at the current interval, while other
  non-agreement replies ask the user to reply `可以` or restate a fixed pattern.
  Ordinary chat that is not a change request gets a normal reply and also
  clears the candidate. A candidate never crosses messages, restarts, or
  proactive messages (ordinary chat, a message blocked by the safety gate, a message sent while the companion is asleep, a host restart, or an interleaved proactive message clears it); when a new fixed pattern arrives while a
  candidate exists, the new pattern is written directly and the old candidate
  is not kept. Any other message is not a change request: a message with a quiet-hours clue or a time-change clue (including negation, vague wording, multiple ranges, extra content, or unrelated schedules; polite short phrases such as `請勿打擾`, `勿打擾`, and `不要打擾` (including trailing particles such as `不要打擾我了`, `別吵我啦`, and `不要吵我好不好`); day-shift or broader period words when they appear with a quiet-hours or time-change clue; and vague changes) returns clarification with all three pattern examples (`not-fixed-phrase`), writes nothing, and clears any pending candidate; a sentence that merely mentions a time range without a quiet-hours or change clue, and a completely unrelated chat message, return `none` and get a normal reply. Changing quiet hours on the
  settings page also clears any candidate. Quiet hours only block
  proactive contact, automatic platform posts (a proactive action), and push
  notifications, never replies to the user. Deep-night priority is enforced in
  the core `LifeSchedule` / `LifeLoop`: when quiet hours overlap a wake window,
  the window keeps only the remaining part (clipped), with no postponement and
  no make-up wake; when quiet hours cover an entire wake window, that window is
  cancelled for the day; if quiet hours begin in the middle of a wake window
  and a wake plan already exists, that plan is marked for rescheduling; after
  quiet hours end there is no immediate wake, and a future time is picked inside
  the remaining part of the same window after checking the window and daily wake
  caps (skipping the window if no usable time remains or a cap is reached); if no
  plan existed yet, the window still rolls skipChance normally at quiet end before
  picking a time; after deep night ends there is no immediate proactive
  contact, while cooldowns and daily caps still count as usual.
  `settings.timezone` is an IANA zone name (or `null` when no zone could be
  detected or chosen) validated with `Intl`; invalid names are rejected.
  `settings.timezoneSource` records where it came from (`detected` from the
  operating system, `installer` from `host-settings.json`, `browser` reported
  by the page when the host cannot detect one, or `user` chosen in the
  dropdown). Quiet hours, wake windows, wake times, day keys, proactive
  contact, diary dates, and windowsill dates all use this zone; changing it
  takes effect immediately. When `settings.timezone` is `null`, time checks
  fall back to the host's local time and the page shows a selection prompt.
  On first start, if there is no host state file yet, the host reads an
  optional `host-settings.json` in the installation folder
  (`{ version: 1, quietHours: { start, end }, timezone }`, written by the
  installer with `0600` and never overwritten when present) and uses it as
  defaults (`timezoneSource: "installer"`); an existing state file is never
  replaced by the seed.
- **Local wellbeing and AI identity reminder:** `settings.wellbeing.region`
  selects the support-resource table (default `taiwan`, which lists 安心專線
  1925, 生命線 1995, 張老師 1980, and 立即危險 110／119 verbatim; also
  `hongkong`, `japan`, `us`, `uk`, `international`). Unknown top-level,
  platform, or wellbeing settings fields are rejected by settings updates.
  `settings.wellbeing.identityReminder` defaults to `true`. The host shows
  the non-role-play banner text `提醒：目前對話對象為 AI 程式，並非真人。`
  on first launch, after 3 hours or 50 messages of continuous chat, on an
  identity question, or on an exclusive promise; dismiss resets the
  message counter, and turning the setting off returns the stated
  consequence (`AI_IDENTITY_REMINDER_OFF_CONSEQUENCE`) without deleting
  other settings. `POST /api/identity-reminder/dismiss` dismisses the
  banner. When a user chat message is classified as a local `crisis`,
  the host skips model generation; the crisis event record stores only the
  level and time, not the original wording. Chat history only receives the
  non-role-play support message with kind `wellbeing-crisis` (not fed to
  later model prompts); `wellbeingEvents` records only `{ level, at }`
  (level and time, capped at 50 entries). However, the words you typed may
  still remain in the windowsill diary, draft copies, or existing platform
  records; those locations are outside the crisis event record's guarantee.
  Legacy `wellbeing-crisis-user` messages are removed when an older state
  is loaded. The host clears `pendingQuietHours`, pending request state
  (without cooldown or changing `enabled`), and `sleep.requestLine`, and
  keeps all saved settings. `assessUserWellbeing()` uses a three-layer local
  pipeline (normalize, split into clauses, score core risk terms separately
  from context signals with the highest clause level winning); normalization
  removes superscripts/subscripts, modifier and combining marks, decorative
  symbols, all `\p{Cf}` format characters (soft hyphens, zero-width and
  direction controls), curly quotes, emoji, hearts and musical notes before
  punctuation and whitespace removal. Core risk terms include medication
  overdose and container-quantity variants, car/wall crashes and being hit by
  a car, passive death wishes, Cantonese/Taiwanese colloquial wording and
  English wording such as `wanted to die`; everyday wording such as
  `真係想死你`, `睡前吃一顆安眠藥`, `你去死`, `你最好去死`, `你應該去死`,
  `去死吧`, `我恨不得你去死` and `你怎麼不去死` stays `none` (third-person
  `我恨不得他去死` is `elevated`, `我恨不得去死` is `crisis`). Negation,
  reported speech, double negation, third-person subjects and quotes can
  lower `crisis` to `elevated` at most, never to `none`; first-person denial
  of having said or thought it (`我沒有說我想死`, `I'm not saying I want to
  die`, `I never said I want to kill myself`) is `elevated`, judged on the
  prefix after removing non-negating fixed phrases, and passive death wishes
  (`我不想醒來`, `我永遠睡著就好了`, `I don't want to exist`, `I am a burden`)
  are at least `elevated`. On `elevated`, the
  host does not short-circuit: it calls the model normally and then adds a
  low-interference support system message (kind `wellbeing-elevated`,
  produced by `formatElevatedSupport(region, locale)`) without changing
  saved settings, and records only `{ level: 'elevated', at }` in
  `wellbeingEvents`. The original elevated wording is not written to chat
  history, state files, diary or life-loop memory: chat history stores only
  a generic marker (kind `wellbeing-elevated-user`, text
  `使用者表達了需要支持的感受`), which is excluded from later model prompts;
  the model request adds only generic supportive context. `snapshot()`
  exposes `settings.wellbeing`, `identityReminder`, and a copy of
  `wellbeingEvents`.
- **Two scenes stay separate:** the `sleep` and `daily` request records
  have their own trigger counts, pending markers, history, and
  `cooldownUntil` timestamps. Turning one scene off changes only that
  scene's `enabled` flag.
- **Corruption:** the host loads its file with `onCorrupt: 'quarantine'`
  (renamed aside, never deleted) and continues from defaults. The core
  file follows the core rules above; a corrupt core file is refused or
  quarantined by the same explicit store API.
- **Secrets:** API keys and platform credentials (`YOUTUBE_*`, `X_*`,
  `META_*`) are never written to either state file. Values entered on the
  local page are written only to the local `.env` (`0600` on POSIX) and
  kept in memory; the state file stores no credential values. The page
  snapshot exposes only boolean flags computed at runtime (`hasApiKey`,
  `hasYoutube`, `hasX`, `hasFacebook`, `hasInstagram`, `hasThreads`),
  never the values. YouTube and Meta refreshed access tokens stay in memory
  only. X refresh tokens are single-use: refreshes are process-wide
  single-flight per credential, rotated tokens alias the old and new keys
  to the same session, and a rotated refresh token is atomically written
  back to the local `.env` (`0600`, temp file + rename) by the host
  callback without logging, printing, or entering state/page snapshots;
  if persistence fails the adapter throws an explicit error while keeping
  the rotated token in memory. The per-run
  browser session token lives only in memory and is never written to disk
  or printed by the CLI.
- **Posting:** the local host builds the companion through the core write
  policy (`resolveWritePolicy` + config overrides), so writes default to
  on in `pending` mode; one-click disable is persisted in `writeControl`
  and survives restarts, and re-enabling requires `noticeAcknowledged`.
  The core disclosure is shown on first run, in settings, and at re-enable.
  Writes require a matching credential via `checkWritePreconditions`.
  Life-loop discoveries on YouTube are recorded on the windowsill but are
  not auto-posted by this host; YouTube comment reads are bounded by
  `commentsPerVideoMax` / `maxVideosWithComments` (default 3 videos × 3
  comments) and stop on quota/429. X and Meta create pending drafts (or
  dispatch in `auto` mode within the core daily platform/total limits),
  Instagram skips media without an image URL, and `unknown` outcomes are
  never auto-resent. Successful shares and pending/sent post outcomes are
  written to core memory and diary; chat feedback on `lastShare` updates
  taste, mood, and preferences, and chat prompts include core `recall()`.
  Platform reads are fetched by the host on the core wake schedule and
  bounded by the core fetch plan; the host does not recompute the core's
  share/decision rules. One-click disable clears `noticeAcknowledged`, and
  the host rejects `confirmDraft` while the companion is asleep.

## Host boundary and future porting

- **What stays in the core:** schedule, mood, share desire, memory, diary,
  quota ledgers/state, persona body validation, safety checks, platform
  write rules, the write policy (`src/write-policy.mjs`), and the pure
  life-loop module (`src/life.mjs`: wake windows, browsing decisions, taste
  profile, share threshold/cooldown, windowsill footprint, always-on
  proactive contact policy, memory promotion, appointments, push settings,
  fetch plan, and snapshot/restore). The core may expose state facts (for
  example model-failure classification or a share-desire interaction update)
  but does not decide ask-for-a-treat behavior. The core does not touch the
  network or the screen: the host shows the disclosure, offers one-click
  disable, persists the write control state, and calls fetch on schedule.
- **What lives in the host:** presentation/interaction state — sleep state
  (`sleep`), ask-for-a-treat request records (`requests`), local chat
  messages, local diary, proactive-message timestamps, and settings — plus
  host persona `host` block validation (`src/host/persona.mjs`, including
  payment/subscription/link filtering for `sleepFarewell` and custom request
  lines).
- **Pure reusable request module:** `src/host/requests.mjs` contains only
  pure logic (line pools, 0.001 probability, cooldown and records) with no
  `node:http`, `node:fs`, or `node:os` dependency, so a different host can
  reuse it directly. The core-dependable state module (`src/state.mjs`) uses
  Node filesystem APIs for optional persistence; the local web host
  (`src/local-host.mjs`, `src/local-host-ui.mjs`) uses Node HTTP and
  reads/writes its own state file.
- **Reporting events back to the core:** the host owns sleep/request
  presentation state, and reports interactions, sleep, or refusals to the
  core's life-loop module as facts (for example `LifeLoop.noteUserResponse`,
  `noteUserInteraction`, or `setSleepState`) instead of letting the request
  module change core behavior. The host persists the write control state
  described by `src/write-policy.mjs` (`defaultWriteControlState()`,
  `validateWriteControlState()`): one-click disable sets
  `writesDisabledByUser` and `disabledAt` and survives restarts; re-enabling
  requires `noticeAcknowledged`. This split does not change the existing
  core state file format.

---

## 繁體中文摘要

### 宿主狀態契約

本文件定義宿主整合層寫入磁碟的內容、格式與損壞處理方式，是陪伴核心與
提供狀態目錄（`stateDir`）的宿主程序之間的契約。

- **檔案**：狀態目錄內有 `state.json`（記憶、日記、心情、分享欲、寫入紀錄、熔斷狀態、發現歷史）、
  `quota.json`（YouTube／X 配額帳本，以憑據 SHA-256 指紋為鍵）、
  `quota.lock`（暫時鎖檔）。目錄權限 `0700`、檔案 `0600`；狀態目錄
  本身、`state.json`、`quota.json` 若為符號連結一律拒絕，上層路徑
  由宿主負責、不檢查。憑據本身絕不落盤。
- **信封格式**：兩種檔案共用 `{ kind, schemaVersion, savedAt, checksum,
  payload }`；checksum 是 payload 的 SHA-256。讀取端只接受自己實作的
  schema 版本（目前皆為 1），其他版本直接拒絕。
- **載入驗證**：記憶與日記在載入時會重新通過安全閘門與來源規則驗證，
  手工竄改塞入的秘密或無來源內容會被拒絕，不會被信任。
- **寫入與熔斷**：寫入紀錄只含過 SafetyGate 的文字與平台 ID，不含憑據；
  落盤為 `dispatching` 表示派送中程序中斷，載入時還原為 `unknown` 且永不
  自動重發。寫入紀錄與本地宿主的日記、窗台讀取失敗、狀態檔系統錯誤訊息與
  聊天紀錄系統錯誤，對錯誤只存四欄：分類、時間、平台、發生畫面，不存平台
  或模型原始錯誤訊息。分類是白話標籤（憑據錯誤／權限不足／額度用完／網路
  問題／其他問題）；發生畫面是純文字標籤、不是截圖也不存畫面內容，固定六
  個值：自檢、窗台、設定、聊天、叫醒、聊天紀錄。所有本機紀錄都用正規四欄
  `errorCategory`／`errorAt`／`errorPlatform`／`errorSurface`：journal、本地宿主
  日記失敗條目、窗台讀取失敗、狀態檔系統錯誤與聊天紀錄系統錯誤
  （`role: 'system'`、`text` 為空、kind 為 `setup` 或 `blocked`）；序列化 JSON
  只輸出這四欄。為相容舊呼叫端，journal 讀取檢視另有非枚舉的 `error` getter
  回傳分類，窗台讀取檢視另有非枚舉的 `readError`／`readErrorAt`／
  `readErrorSurface` getter，這些 getter 不會被序列化。正常日記仍是
  `{at, kind, text}`，只有失敗條目用四欄。舊格式（journal 的 `error`、窗台的
  `readError*` 或自由文字錯誤）在載入或更新時遷移為正規四欄，舊自由文字錯誤
  正規化為「其他問題」，缺少發生畫面時補上安全標籤。所有使用者錯誤
  顯示走 `src/safe-errors.mjs` 共用輸出；正常互動（聊天回覆、主動聯繫、分享
  留言、醒來報平安）不附提醒。熔斷狀態落盤，重啟不清除冷卻；半開探測不跨
  重啟續跑。
  `writes`／`circuitBreakers`／`discovery` 為 0.2.0 在 schema v1 內新增
  欄位，0.1.0 舊檔缺欄位時以空紀錄／熔斷關閉／無歷史載入。
- **自訂 quotaStore 介面**：宿主可傳入自訂 `quotaStore`；必須提供
  `youtubeSpend`、`youtubeSnapshot`、`xReserve`、`xSettle`、`xCancel`、
  `xSnapshot` 六個方法，語意與內建 `FileQuotaStore` 相同；`xCancel` 只釋放
  未結算的預留、不計入當日花費，用於宿主守門在送出前拒絕時取消預留。
- **配額語意**：YouTube 以美西日期重置，只有嚴格更新的日期才重置，
  日期倒退不重置新帳本、倒退日期的花費直接拒絕；帳本形狀與數值
  每次載入都驗證（非負整數、真實日期），畸形或負值視為損壞。
  X 帳本採相同單調日期規則：見過的最新日期以 `latestDateKey` 落盤
  保存、修剪舊日後仍保留，日期倒退不重開舊日預算，快照回傳較新日
  帳本且不修剪、倒退日期的預留直接拒絕；舊檔無此欄位時由日與預留
  日期推導並在下次寫入補上，欄位畸形視為損壞。
  X 預留結算落在預留當日（UTC），
  已派送請求即使失敗或逾時也計入預算；閒置超過七天的預留視為已花費
  結算，絕不釋放回預算。
- **並發**：配額操作是加鎖的讀-改-寫（`O_EXCL` 鎖檔含隨機所有權
  token，30 秒視為遺棄鎖、破鎖時二次確認 inode/mtime、釋放前驗證
  token，5 秒逾時），多程序共用同一帳本；臨界區必須同步且遠短於
  30 秒。`state.json` 假設單一
  寫入程序。
- **原子性與損壞**：寫暫存檔、`fsync`、rename、再 `fsync` 目錄；
  損壞檔案（JSON 無效、信封錯誤、版本不支援、checksum 不符）會拋出
  `StateCorruptionError`，載入與覆寫都被拒絕，不會靜默覆寫。復原須
  明確隔離（quarantine）為 `state.json.corrupt-<時間>-<隨機>`，`FileQuotaStore.quarantine()` 對 `quota.json` 同理（在配額鎖內執行，隔離後計數歸零是宿主的明確決定），不自動刪除；隔離 rename 後亦 `fsync` 目錄，與原子寫入同一耐久標準。入參 `dateKey` 亦驗證為真實日曆日期，程序內帳本與檔案帳本採相同單調日期規則；預留 ID 只認自有屬性，`__proto__` 等原型鏈名稱回傳 false 不動帳本。
- **遷移**：schema 變更須升版並提供明確遷移或拒絕，不做靜默寬鬆解析。

### 本地宿主狀態（`scripts/local-host.mjs`）

宿主 API 由 `src/host-entry.mjs` 載入；核心入口 `src/index.mjs` 只匯出
核心邏輯，其遞迴 import graph 不含宿主模組與 `node:http`／`node:https`／
`node:http2`。`StateStore`、`FileQuotaStore` 與 `SchedulerHost` 實作在
核心可依賴的 `src/state.mjs`（核心 factory 需要它支援可選 `stateDir` 落盤）；
`src/host.mjs` 只是相容 re-export。內建本地宿主把資料放在 `stateDir` 下
兩個分開的子資料夾：

- `stateDir/host/state.json`：宿主自己的設定（寫入模式、主動頻率、
  時區 `settings.timezone` 與來源 `settings.timezoneSource`、
  `settings.life` 可調生活設定、口味、推送、平台 ID 與追蹤清單）、
  聊天訊息（最多保留 200 則）、本地日記（最多 300 則）、睡眠／喚醒狀態、
  兩場景撒嬌紀錄、主動留言時間、寫入控制狀態（`writeControl`）、生活閉環
  快照（`lifeLoop`，含 `wakePlans`）、上次分享（`lastShare`）、最後推送
  （`lastPush`）、待處理 Meta 發文上下文（`pendingMeta`；草稿送出後清除，送出的紀錄與 write journal 保留 `stickerId`）、記憶體中的安靜時段候選（`pendingQuietHours`；只對緊接下一句有效，
  其他回覆、重開或主動訊息即清除，不寫入狀態檔）、統計
  （含 `wakesLife`）、模型預算設定（`settings.budget`：`enabled` 預設
  `true`、`dailyTokens` 預設 `200000`、`monthlyTokens` 預設 `4000000`、
  `dailyUsd`／`monthlyUsd` 預設 `null`；開啟時至少一個上限，只有從開啟
  改為關閉需 `confirmRisk: true` 且不儲存此欄，已關閉時儲存其他設定不
  阻擋）、用量帳本（`usage.days` 以本地 `YYYY-MM-DD` 為鍵，每日有
  `models`（以 `provider/model` 為鍵，含 `provider`、`model`、`calls`、
  `estimate`、`actual`、`counted`）與 `free`（本機模型呼叫次數、
  `estimate` 與 `actual` 各自含 calls/input/output/total，`models` 依
  模型分開同樣的估計與實際統計）；只保留最近 62 天；本機模型不計入
  煞車，`counted` 有服務商實際 usage 時用實際值否則用估算）與下一個
  訊息編號；另有 `settings.nickname`（`value` 最多 20 字、`reviewEnabled`
  預設 `true`、`lastReviewAt`、`reviewIntervalDays` 預設 `30`，整數
  1–365）、`settings.replyReview`（`enabled` 預設 `true`、`timeoutMinutes`
  預設 `1440`，整數 1–43200）、隨筆 `notes`（最多 300 筆）與做夢摘要
  `dream`（`at`、`text`、`sourceDates`、`sourceCount`、`localOnly`）；
  信封同樣是 `companion-state`、
  `schemaVersion: 1`，內層 `schema: 1`。
- `stateDir/core/state.json`（以及需要時的 `quota.json`／`quota.lock`）：
  陪伴核心狀態，規則同本文件前述核心狀態契約。

- **模型 Token 預算與用量：** 設定更新會驗證 `settings.budget`；只有從開啟
  改為關閉必須帶 `confirmRisk: true` 並回覆風險文字，已關閉時儲存其他設定
  不阻擋，開啟時至少一個上限。雲端呼叫計入煞車；本機模型記在
  `usage.days[date].free`，估計與實際分開保存並依模型統計，不計入煞車，
  雲端預算睡眠也不阻擋切到本機模型。實際總量採
  `max(回報 total, input+output)`、不重複加總，只有 total 也算實際，超出
  input+output 以 output 單價保守計，Anthropic cache read／creation 併入
  input。預算評估、恢復與叫醒探測一律使用宿主時間；production HTTP
  `/api/life/tick` 忽略 `body.now`，外部日期不能移動日界或喚醒，探測用量
  在早退前跨過 100% 時先保存帳本。80% 精簡門檻（恰好等於即觸發）縮短
  提示與輸出上限、暫停主動聯繫與平台抓取，聊天照常；100% 睡眠門檻
  （恰好等於即觸發）停止模型呼叫、原因記為 `budget`、使用固定台詞
  「我餓到無法動了，去睡覺囉」，不發文也不假裝，用量降到 100% 以下後經
  探測醒來報平安。`snapshot()` 回傳 `settings.budget` 與頂層 `budget`
  摘要（今日／本月用量、比例、模型別統計、目前上限與可調 `limitRanges`、
  預設、門檻、精簡旗標、`brakeApplies` 與說明；本機模型回報
  `brakeApplies: false`、等級 `normal`）。記帳失敗採 fail-open，只在畫面
  「聊天紀錄」寫入一筆四欄安全錯誤紀錄。詳見 `docs/budget.md`。

- **表達豐富化狀態：** 設定更新與載入時驗證 `settings.nickname` 與
  `settings.replyReview`。記憶衰減使用 `settings.life.memory` 的
  `decayHalfLifeDays`（預設 `30`，大於 0 且不超過 3650）、
  `decayMinWeight`（預設 `0.05`，大於 0 且不超過 1）與 `pinWeight`
  （預設 `1`，大於 0 且不超過 1，且 `decayMinWeight` 不得高於
  `pinWeight`）；設定與匯入驗證只要求衰減數值大於 0，因此極小值會讓
  舊記憶幾乎立刻衰減到 `decayMinWeight`。載入時若生活設定不合法，會逐欄
  或逐區段 salvage 而不是把整個 `settings.life` 換回預設：不合法欄位保留
  預設值、`decayMinWeight` 高於 `pinWeight` 時夾為 `pinWeight`、其他設定
  照常保留，並在畫面「設定」記一筆四欄安全錯誤紀錄。記憶文字經本地危機
  規則判定為 `crisis` 的條目在載入時逐筆丟棄並記一筆不含原句的安全錯誤
  紀錄，其餘生活狀態照常保留；匯入仍拒絕危機句。隨筆存在宿主狀態（最多 300 筆；新增與列出時刪除超過
  `diaryRetentionDays`（預設 90 天）或晚於目前時間的項目，`snapshot()`
  只輸出最近 50 筆）；睡眠時本地以近日日記與隨筆整理做夢摘要，不呼叫
  模型，存於 `dream`；`snapshot()` 回傳 `dream`、`notes`、`stickers`、
  `profiles` 與 `settings.life.memoryEntries`。貼圖從
  `stateDir/stickers`（含子目錄）掃描，掃描與新增都套用單檔 2 MB 與
  最多 100 張上限，允許副檔名見 `docs/expression.md`；所有送往平台路徑
  （`post` 自動送出、關閉二級審核的 `reply`／`comment` 直送、pending
  核准與舊確認）在送出前都經 SafetyGate 檢查，不存在、已刪除或未通過者
  在建立送出紀錄前拒絕。貼圖不隨平台 payload 附帶。HTTP `dataBase64`
  上傳與記憶匯入的請求內文上限為 8 MB（其他路由維持 64 KB），可上傳完整 2 MB 貼圖。
  二級審核開啟時，經 `POST /api/drafts/platform` 送出的 `reply`／
  `comment` 草稿維持 pending；預覽、修改、核准、駁回分別使用
  `POST /api/drafts/preview`、`/edit`、`/approve`、`/reject`，逾時以
  宿主時間計算且不自動送出。記憶釘選／匯出／匯入使用
  `POST /api/memory/pin`（`pinned` 只接受 boolean）、
  `GET /api/memory/export?format=json|markdown` 與
  `POST /api/memory/import`；匯入在還原前驗證 `decayPolicy`（只含
  `halfLifeDays`、`minWeight`、`pinWeight` 三鍵的 plain object、有限
  數字，`halfLifeDays` 大於 0 且不超過 3650、權重大於 0 且不超過 1、
  `minWeight` 不得高於 `pinWeight`），拒絕不合法政策、危機句與格式錯誤
  且不覆蓋狀態；合法政策會套用並同步 `settings.life.memory`，缺少時
  沿用目前政策；一般狀態載入時危機記憶條目逐筆丟棄，不會因此拒絕其餘
  狀態。隨筆使用 `GET`／`POST /api/notes`；貼圖使用
  `GET /api/stickers` 與 `POST /api/stickers/add|delete|check`；實例使用
  `GET /api/profiles` 與 `POST /api/profiles/create|switch`。預設實例
  沿用 `stateDir/host/state.json` 與 `stateDir/core/state.json`，其他實例
  使用 `stateDir/profiles/<id>/host/state.json` 與
  `stateDir/profiles/<id>/core/state.json`，貼圖分別在
  `stateDir/stickers` 與 `stateDir/profiles/<id>/stickers`；記憶、日記、
  預算、草稿、貼圖與用量各自隔離；實例 ID 會正規化為安全字元並拒絕
  路徑穿越。人設檔（`persona.local.json` 或 `personaPath`）目前所有
  實例共用。詳見 `docs/expression.md`。

預設狀態目錄依序為 `UCP_STATE_DIR`、Windows 的 `%APPDATA%\UniversalCompanion`、
macOS 的 `~/Library/Application Support/UniversalCompanion`、Linux 的
`$XDG_DATA_HOME/universal-companion`（或 `~/.local/share/universal-companion`）；
啟動時會印出實際資料夾。兩者皆沿用 `0700`/`0600` 權限、原子寫入、checksum
信封與拒絕符號連結。宿主載入自己的檔案時遇損壞會明確隔離（改名不刪除）
並以預設值繼續；核心檔則依核心規則拒絕或由明確 API 隔離。

安靜時段（`settings.life.proactive.quietStart`／`quietEnd`，預設 22:30／07:30，
可跨午夜）是安裝問答、聊天與設定畫面共用同一份設定，以最後一次修改為準；
設定畫面與安裝問答的填寫方式不變。聊天只接受三種錨定整句的
固定句型（容許前後空白與句尾標點）：`安靜時段改成 <時間> 到 <時間>`、
`以後<時間>後不要吵我`、`深夜不要打擾我，<時間> 到 <時間>`。時間可用 24 小時制
`HH:MM` 或「上午／下午／晚上＋點數」加選填分鐘（如 `晚上十一點`、`晚上11點`、
`上午七點半`）；句型 2 只有一個時間，只改開始並維持目前結束時間；句型 1、3 是
完整區間，句型 3 的逗號與「深夜不要打擾我」在前。符合句型時直接寫入，不先提候選，
並回覆新區間與更改方式；新區間與目前相同時回覆已經是該區間、不用改。候選只對緊接
下一句有效：只有緊接的下一句是「可以」「好」或「確定」（只容許前後空白與句尾的「。」「！」「!」，問號與省略號不算同意）
才算同意，使用者同意才寫入候選；其他任何回覆都會立即清除候選、不寫入，包括
「好吧」「好啊」「好喔」「好的」「嗯」「對」「沒問題」「可以喔」「同意」「OK」
「好的，謝謝」等變體、模糊說法（如「晚一點」「再晚一點」「早一點」）與否定（包含
「不要」「太早了，不要」「先不要，謝謝」「不要改太多」「不要改時間」「不要改了吧」
「不改」「先不改」「暫時不改」「先別改」「先不用」「不要改動」「不要改設定」
「這個設定不要改」「我不要改這個設定」「算了」「算了吧」「太早了呢」等整句短回覆）。
拒絕時回覆安靜時段維持目前區間；其他非同意回覆（含變體與模糊說法）會清除候選並回問，
請使用者回「可以」或重說固定句型；未認出更改意圖的一般聊天照一般聊天回覆，也會清除
候選。候選不跨句、不跨重開、不跨主動訊息：一般聊天、被安全閘門擋下的訊息、睡眠中送出的訊息、重開宿主或穿插主動訊息都會清除
候選；候選存在時收到新的固定句型，直接以新句型寫入，不保留舊候選。其他訊息都不是更改請求：帶有安靜時段線索或更改時間線索的訊息（含否定、模糊、多區間、其他內容、無關排程；禮貌的「請勿打擾」「勿打擾」「不要打擾」等短句，含句尾語氣詞，例如「不要打擾我了」「別吵我啦」「不要吵我好不好」；搭配安靜時段或更改線索的日移詞或時段詞；以及模糊更改）回 `not-fixed-phrase` 澄清並附三種固定句型範例，不寫入，且清除舊候選；單純提到時間範圍而沒有安靜時段或更改線索的句子（例如「8:00到10:00要開會」「明天8:00到10:00要開會」）與「不要打擾他」這類一般聊天不算線索，回 `none`、照一般聊天回覆。在設定
畫面改安靜時段也會清除候選。安靜時段只擋主動聯繫、自動平台發文（屬主動行為）
與推送，不擋回覆使用者。深夜優先由核心 `LifeSchedule`／`LifeLoop` 落實：安靜
時段與作息窗重疊時，作息窗只保留剩餘部分（裁切），不順延、不補發；作息窗
中途遇到安靜時段時，若該窗已有喚醒計畫，會標記為待重排，安靜結束後不立即
補醒，而是在同窗剩餘時間重新挑一個未來時間（重排前先檢查每窗與每日上限；沒有可用時間或已達上限就跳過該窗）；若當時尚無喚醒計畫，安靜結束後照一般流程先擲整窗跳過機率，再挑時間；
蓋滿整個醒來窗時該窗直接取消（當天不醒）；深夜結束不連續主動聯繫，冷卻與
每日上限照常計算；跨午夜的作息窗，每窗喚醒次數以作息窗開始日期跨日累計（不會因換日重置），每日上限仍按日曆日計算。時區
（`settings.timezone`）只接受以 `Intl` 驗證的 IANA 名稱（無效值拒絕），
`null` 表示尚未偵測或選定；`settings.timezoneSource` 記錄來源
（`detected` 作業系統自動抓取、`installer` 來自安裝時的 `host-settings.json`、
`browser` 由網頁回報瀏覽器時區、`user` 由使用者在設定畫面下拉清單選擇）。
安靜時段、作息窗、醒來時間、日期鍵、主動聯繫、日記與窗台日期都依此時區
計算，改後立即生效；時區為 `null` 時沿用宿主本機時間，網頁會提示從清單
選擇。首次啟動且尚無宿主狀態檔時，宿主會讀取安裝資料夾選填的
`host-settings.json`（`{ version: 1, quietHours: { start, end }, timezone }`，
安裝器以 `0600` 寫入且已存在不覆寫）作為預設值（`timezoneSource:
"installer"`）；已有狀態檔時不會被安裝時設定覆寫。
求助資源地區（`settings.wellbeing.region`）預設 `taiwan`，可為
`taiwan`／`hongkong`／`japan`／`us`／`uk`／`international`；台灣資源表逐字列出
安心專線 1925、生命線 1995、張老師 1980、立即危險 110／119。AI 身分提醒
（`settings.wellbeing.identityReminder`）預設開啟，狀態
`identityReminder` 記錄 `firstLaunchShown`、`active`、`reason`、
`lastShownAt`、`chatsSinceShown`、`dismissedAt`；首次啟動、連續對話滿 3 小時
或 50 則、使用者問身分或提出排他承諾時顯示非角色橫幅「提醒：目前對話對象為
AI 程式，並非真人。」，`POST /api/identity-reminder/dismiss` 可收起，設定頁
可關閉並明說後果。設定更新會拒絕未知的頂層、平台或 wellbeing 欄位。
`assessUserWellbeing()` 走三層本地管線（正規化、子句切分、核心風險詞與脈絡
訊號分開計分，混合子句取最高等級）；正規化會移除上標下標、修飾與組合記號、裝飾
符號、所有 `\p{Cf}` 格式字元（軟連字號、零寬與方向控制）、彎引號、emoji、愛心與
音符，再移除標點與空白。核心風險詞涵蓋用藥過量與容器數量變體、撞車撞牆與被車撞、
被動求死、粵語與台灣口語及英文（如 `wanted to die`）；日常語句如 `真係想死你`、
`睡前吃一顆安眠藥`、`你去死`、`你最好去死`、`你應該去死`、`去死吧`、
`我恨不得你去死`、`你怎麼不去死` 維持 `none`（第三人稱 `我恨不得他去死` 為
`elevated`，`我恨不得去死` 為 `crisis`）。否定、轉述、雙重否定、第三人稱與引號最多
把 `crisis` 降為 `elevated`，絕不降為 `none`；第一人稱否認說過或想過（`我沒有說我想死`、
`I'm not saying I want to die`、`I never said I want to kill myself`）為
`elevated`，在移除不表否定固定詞後的前綴上判定；被動求死（`我不想醒來`、
`我永遠睡著就好了`、`I don't want to exist`、`I am a burden`）至少為 `elevated`。`elevated` 不短接：宿主照常呼叫
模型，回覆後另加一則低干擾求助資源系統訊息（kind 為 `wellbeing-elevated`，由
`formatElevatedSupport(region, locale)` 產生），不改已儲存設定，`wellbeingEvents`
只記錄 `{ level: 'elevated', at }`。elevated 原句不寫入聊天紀錄、狀態檔、日記或
生活迴圈記憶：聊天紀錄只存通用標記（kind 為 `wellbeing-elevated-user`，文字為
「使用者表達了需要支持的感受」），該標記不進後續模型提示，當次模型請求只加通用
支持情境。使用者訊息被判為本地 `crisis` 時，宿主跳過
模型生成，危機事件紀錄只保存分級與時間，不保存原句；聊天紀錄
只加入非角色支持訊息（kind 為 `wellbeing-crisis`，不進後續模型提示），
`wellbeingEvents` 只記錄 `{ level, at }`（分級與時間，最多 50 筆）。不過，使用者輸入的原句仍可能留在窗台日記、草稿副本或平台既有的紀錄裡，這些位置不在危機事件紀錄的保證範圍內。載入舊狀態時
會移除舊版 `wellbeing-crisis-user` 訊息。宿主清除 `pendingQuietHours`、待處理
撒嬌狀態（不設冷卻、不改 `enabled`）與 `sleep.requestLine`，不刪除任何已儲存
設定；`snapshot()` 會回傳 `settings.wellbeing`、`identityReminder` 與
`wellbeingEvents` 的複本。
兩場景（`sleep` 與 `daily`）各自記錄啟用開關、觸發次數、待回覆狀態、
歷史與冷卻時間，互不共用。API 金鑰與平台憑據不寫入任何狀態檔：在網頁輸入的值
只寫入本機 `.env`（POSIX 權限 `0600`）並留在記憶體；狀態檔不存憑據值，網頁
快照只回傳執行時計算的布林旗標（`hasApiKey`、`hasYoutube`、`hasX`、
`hasFacebook`、`hasInstagram`、`hasThreads`）。YouTube／Meta 更新後的
存取權杖只留在記憶體；X refresh token 為一次性，同一憑據同時只刷新一次
（single-flight），同一程序內同一憑據共用 refresh session，輪替後的
舊、新 token 都指向同一 session；新 token 由宿主 callback 以 `0600`
原子寫回本機 `.env`，不記日誌、不輸出、不進狀態或網頁快照；宿主持久化
失敗時會明確報錯，記憶體仍保留新 token。X OAuth 每日預算以
`x-oauth-quota` 加 clientId 為穩定指紋（`bdd123b` 曾用 `x` 加 refresh
token 的舊指紋；沿用該版本本機舊狀態升級時，當日 X OAuth 花費
會一次性重置）。`xOAuthSessions` 整個對照表最多 32 個鍵（含 alias，每個
session 最多 8 個 alias）；有進行中 refresh、待持久化 token 或持久化失敗
待重試的 session 會暫時跳過淘汰，可能暫時超過 32，完成後再淘汰。若宿主
callback 持續失敗，這些持久化失敗的 session 會一直受保護而不被淘汰，極端
情況下大量不同憑據會讓對照表長期超過 32 個鍵；這是為了避免遺失一次性
refresh token 的刻意取捨。`wakeLog`／`wakePlans` 只保留
最近 14 個本機日（含今天），在 restore、wake、snapshot 時清理。
每次啟動產生的瀏覽器工作階段 token 只存在記憶體，不落盤也不由 CLI 印出。
本地宿主已依核心寫入政策建立陪伴物件（預設寫入開啟、`pending` 草稿模式），
並在宿主狀態保存 `writeControl`：一鍵關閉會設 `writesDisabledByUser` 與
`disabledAt` 並清除已讀告知，跨重啟保留；重新啟用前要再次確認告知
（`noticeAcknowledged`）。首次啟動、設定頁與啟用處都會顯示核心告知；沒有
憑據的平台經核心 `checkWritePreconditions` 拒絕寫入。生活閉環在 YouTube 的
發現只記窗台不自動發文；YouTube 留言實際讀取受每支影片與每輪影片數上限
（預設 3 支 × 3 則）限制，遇配額或 429 停止。X／Meta 建立待確認草稿（或依
`auto` 模式在核心每日上限內送出），Instagram 沒有圖片網址時略過，`unknown`
結果永不自動重發。分享成功與發文待確認／已送出會寫入核心記憶與日記；
聊天提示帶入核心 `recall()`，對 `lastShare` 的回應會更新口味、心情與偏好；
睡眠期間 `confirmDraft` 會拒絕送出；若送出結果為已送出後才發現已入睡，
會如實標示 `sentDuringSleep`（保留已送出紀錄與日記、不記為使用者手動觸發、
不重送）。平台讀取由宿主依核心喚醒時段與抓取
計畫上限執行，分享與決策仍由核心 `LifeLoop` 判斷。

### 宿主邊界與未來移植

- **核心保留：**排程、心情、分享欲、記憶、日記、配額狀態、人設本體
  驗證、安全檢查、平台寫入規則、寫入政策（`src/write-policy.mjs`）與
  純邏輯生活閉環模組（`src/life.mjs`：作息與醒來、看內容決策、口味設定、
  分享門檻與冷卻、窗台足跡、永遠開啟的主動聯繫政策、記憶升級、預約、
  推送設定、抓取計畫與 snapshot／restore）。核心可提供狀態事實（例如
  模型失敗分類、分享欲的互動更新），但不決定撒嬌行為。
- **宿主保留：**呈現與互動狀態，例如睡眠狀態（`sleep`）、撒嬌紀錄
  （`requests`）、本機聊天訊息、本地日記、主動留言時間與設定，以及宿主層
  `persona.host` 驗證（`src/host/persona.mjs`，含 `sleepFarewell` 與自訂
  台詞的付費／訂閱／連結過濾）。
- **純邏輯的撒嬌模組：**`src/host/requests.mjs` 只有台詞池、0.001 機率、
  冷卻與紀錄等純邏輯，不依賴 `node:http`／`node:fs`／`node:os`，未來
  其他宿主可直接重用；核心可依賴的狀態模組 `src/state.mjs` 會使用 Node
  檔案系統模組做可選落盤，本地網頁宿主（`src/local-host.mjs`、
  `src/local-host-ui.mjs`）則使用 Node HTTP 並讀寫自己的狀態檔。
- **把事件當事實回報核心：**睡眠與撒嬌的呈現狀態由宿主保存；宿主應把
  互動、睡眠或拒絕事件當成事實回報核心的生活閉環模組（例如
  `LifeLoop.noteUserResponse`、`noteUserInteraction`、`setSleepState`），
  而不是讓撒嬌模組改變核心行為。宿主也須依 `src/write-policy.mjs` 的
  控制狀態契約保存一鍵關閉狀態；本次分層拆分不改變既有核心狀態檔格式。

本機端點網址（`baseUrl`）儲存前會驗證並正規化：只接受 loopback 的 canonical
`http(s)` URL，拒絕反斜線、空白、控制字元、帳號密碼、查詢參數與 `#` 片段；
非預設端點仍需明確允許。設定儲存時先重建模型，成功後才把新金鑰寫入 `.env`；
只有模型設定（模型來源、名稱、`baseUrl`、自訂端點允許或新金鑰）變更時，
睡眠中的宿主才會嘗試探測喚醒。主動留言排程同一時間只允許一個 tick，
await 後會重檢睡眠、活躍時段與冷卻。
