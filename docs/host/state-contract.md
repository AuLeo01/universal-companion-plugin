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
adapters; the credential itself stays in host memory.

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
| `stateDir/host/state.json` | Local host | Settings, chat messages, local diary, sleep/wake state, request-scene records, proactive-message timestamps, stats |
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
  `allowCustomLocalEndpoint`, `requests.sleep.enabled`,
  `requests.daily.enabled`), `messages` (last 200: `id`, `role`
  `user`/`companion`/`system`, `text`, `kind`, `at`), `diary` (last 300:
  `at`, `kind`, `text`), `sleep` (`sleeping`, `since`, `reason`,
  `farewell`, `requestLine`, `lastProbeAt`), `requests` (one entry per
  scene, `sleep` and `daily`, each with `enabled`, `lastTriggeredAt`,
  `pendingAt`, `cooldownUntil`, `lastOutcome`, `lastLine`, `triggers`,
  and up to 20 `history` entries), `proactive` (`lastUserAt`,
  `lastProactiveAt`, `lastReason`), `stats` (`chats`, `modelFailures`,
  `sleeps`, `wakes`), and `nextMessageId`.
- **Two scenes stay separate:** the `sleep` and `daily` request records
  have their own trigger counts, pending markers, history, and
  `cooldownUntil` timestamps. Turning one scene off changes only that
  scene's `enabled` flag.
- **Corruption:** the host loads its file with `onCorrupt: 'quarantine'`
  (renamed aside, never deleted) and continues from defaults. The core
  file follows the core rules above; a corrupt core file is refused or
  quarantined by the same explicit store API.
- **Secrets:** API keys are never written to either state file. A key
  entered on the local page is written only to the local `.env`
  (`0600` on POSIX) and kept in memory; the state file stores only
  whether a key exists (`hasApiKey` is computed at runtime, not
  persisted). The per-run browser session token lives only in memory and
  is never written to disk or printed by the CLI.
- **Posting:** the local host builds the companion with all platform
  reads/writes disabled; no write journal or platform credential is used
  for posting from this host.

## Host boundary and future porting

- **What stays in the core:** schedule, mood, share desire, memory, diary,
  quota ledgers/state, persona body validation, safety checks, and platform
  write rules. The core may expose state facts (for example model-failure
  classification or a share-desire interaction update) but does not decide
  ask-for-a-treat behavior.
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
  presentation state, but if a future life loop needs to remember
  interactions, sleep, or refusals, the host should report those events to
  the core as facts (for example a share-desire interaction update or an
  explicit fact API) instead of letting the request module change core
  behavior. This split does not change the existing state file format.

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
  自動重發。熔斷狀態落盤，重啟不清除冷卻；半開探測不跨重啟續跑。
  `writes`／`circuitBreakers`／`discovery` 為 0.2.0 在 schema v1 內新增
  欄位，0.1.0 舊檔缺欄位時以空紀錄／熔斷關閉／無歷史載入。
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

- `stateDir/host/state.json`：宿主自己的設定、聊天訊息（最多保留 200 則）、
  本地日記（最多 300 則）、睡眠／喚醒狀態、兩場景撒嬌紀錄、主動留言時間、
  統計與下一個訊息編號；信封同樣是 `companion-state`、`schemaVersion: 1`，
  內層 `schema: 1`。
- `stateDir/core/state.json`（以及需要時的 `quota.json`／`quota.lock`）：
  陪伴核心狀態，規則同本文件前述核心狀態契約。

預設狀態目錄依序為 `UCP_STATE_DIR`、Windows 的 `%APPDATA%\UniversalCompanion`、
macOS 的 `~/Library/Application Support/UniversalCompanion`、Linux 的
`$XDG_DATA_HOME/universal-companion`（或 `~/.local/share/universal-companion`）；
啟動時會印出實際資料夾。兩者皆沿用 `0700`/`0600` 權限、原子寫入、checksum
信封與拒絕符號連結。宿主載入自己的檔案時遇損壞會明確隔離（改名不刪除）
並以預設值繼續；核心檔則依核心規則拒絕或由明確 API 隔離。

兩場景（`sleep` 與 `daily`）各自記錄啟用開關、觸發次數、待回覆狀態、
歷史與冷卻時間，互不共用。API 金鑰不寫入任何狀態檔：在網頁輸入的金鑰只寫入
本機 `.env`（POSIX 權限 `0600`）並留在記憶體，狀態檔只由執行時計算是否已設定金鑰；
每次啟動產生的瀏覽器工作階段 token 只存在記憶體，不落盤也不由 CLI 印出。
本地宿主建立陪伴物件時關閉所有平台讀寫，發文維持關閉。

### 宿主邊界與未來移植

- **核心保留：**排程、心情、分享欲、記憶、日記、配額狀態、人設本體
  驗證、安全檢查與平台寫入規則。核心可提供狀態事實（例如模型失敗分類、
  分享欲的互動更新），但不決定撒嬌行為。
- **宿主保留：**呈現與互動狀態，例如睡眠狀態（`sleep`）、撒嬌紀錄
  （`requests`）、本機聊天訊息、本地日記、主動留言時間與設定，以及宿主層
  `persona.host` 驗證（`src/host/persona.mjs`，含 `sleepFarewell` 與自訂
  台詞的付費／訂閱／連結過濾）。
- **純邏輯的撒嬌模組：**`src/host/requests.mjs` 只有台詞池、0.001 機率、
  冷卻與紀錄等純邏輯，不依賴 `node:http`／`node:fs`／`node:os`，未來
  其他宿主可直接重用；核心可依賴的狀態模組 `src/state.mjs` 會使用 Node
  檔案系統模組做可選落盤，本地網頁宿主（`src/local-host.mjs`、
  `src/local-host-ui.mjs`）則使用 Node HTTP 並讀寫自己的狀態檔。
- **把事件當事實回報核心：**睡眠與撒嬌的呈現狀態由宿主保存；若未來
  生活迴圈需要記住互動、睡眠或拒絕事件，宿主應把這些事件當成事實回報
  核心（例如分享欲互動更新或明確的事實 API），而不是讓撒嬌模組改變核心
  行為。本次分層拆分不改變既有狀態檔格式。

本機端點網址（`baseUrl`）儲存前會驗證並正規化：只接受 loopback 的 canonical
`http(s)` URL，拒絕反斜線、空白、控制字元、帳號密碼、查詢參數與 `#` 片段；
非預設端點仍需明確允許。設定儲存時先重建模型，成功後才把新金鑰寫入 `.env`；
只有模型設定（模型來源、名稱、`baseUrl`、自訂端點允許或新金鑰）變更時，
睡眠中的宿主才會嘗試探測喚醒。主動留言排程同一時間只允許一個 tick，
await 後會重檢睡眠、活躍時段與冷卻。
