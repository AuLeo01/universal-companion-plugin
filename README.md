# Universal Companion Plugin

Read-only-first universal companion plugin core for Taiwan and other regions where
YouTube, X, and Meta official APIs are available.

This MVP provides a small, testable core and official-API adapter interfaces. It
does not post, send messages, scrape websites, use browser cookies, or include
telemetry.

## Included

- Schedule windows with skip chance
- Source-backed memory
- Separate public and private diaries
- Mood decay and share-desire threshold/cooldown
- Safety gate: reads allowed, writes disabled by default
- YouTube Data API read adapter
- X API read adapter, disabled by default with a daily USD budget and
  API-verified owned-read identity
- Meta read adapter for Facebook Pages, Instagram Business/Creator accounts, and Threads
- Model provider abstraction for OpenAI, Anthropic, Gemini, and a local
  OpenAI-compatible endpoint
- Exact-host connection allowlist with userinfo/non-standard-port rejection;
  the public `fetchJson` helper is GET-only with a strict options whitelist
  (no headers, body, or localhost access)
- Deeply frozen config snapshots, so later mutation cannot widen limits
- Quota ledgers shared per credential across adapter instances, and across
  processes when the host supplies a state directory
- Network timeout and response-size limits
- Factory wiring that forces config and the safety gate through adapters,
  memory, diaries, model calls, and outbound sharing
- Optional host integration (`stateDir`): atomic on-disk persistence for
  memory, diaries, mood, and share desire; cross-process quota ledgers with
  file locking; and a schedule host that wakes the companion inside its
  schedule windows for read-only discovery callbacks. See
  [`docs/host/state-contract.md`](docs/host/state-contract.md)
- Zero runtime dependencies

## Boundaries

- YouTube captions for videos the user cannot edit are not downloaded.
- X remains disabled until explicitly enabled with a positive daily budget.
  Owned-read pricing and `ownedReadsOnly` enforcement trust only the identity
  returned by `verifyOwnIdentity()` (the official `users/me` endpoint), never
  the self-asserted `config.x.ownUserId`; unverified reads are priced
  conservatively or blocked when `ownedReadsOnly` is true. Reservations settle
  on their own UTC day, and dispatched requests count against the budget even
  when they fail or time out.
- Quota ledgers are shared within one process per credential by default.
  With `stateDir`, they move to a locked on-disk ledger shared across
  processes; only SHA-256 credential fingerprints are stored, never the
  credentials themselves.
- Model provider, model, base URL, and custom-local-endpoint authorization
  come only from `config.model`; direct override arguments are rejected, and
  cloud base paths must match the provider preset exactly.
- Meta personal Facebook timelines and personal Instagram accounts are unsupported.
- Credentials are supplied by the host process at runtime and must never be
  committed to this repository.
- The core is intended to run on a computer or self-hosted machine; a phone is
  a remote-control surface, not the long-running background host.
- Without `stateDir`, memory and diaries are in-process only. With
  `stateDir`, they persist atomically and corrupt state files are refused
  rather than silently overwritten (see the state contract). A persona
  system, a phone interface, and integration with a specific plugin host
  are not yet implemented; this repository is a reviewed core plus host
  layer, not an installable plugin for a specific host.

## Development

```sh
npm test
npm run check
```

Node.js 22.13 or newer is required. There are no runtime dependencies to install.

## Foundation document

The 2235 Civilization Charter is included as a future porting foundation in
[`docs/foundation/2235-civilization-charter.md`](docs/foundation/2235-civilization-charter.md).
It is visible to readers of this repository, but it does **not** currently govern this
plugin, grant authorization, or replace the current plugin rules.

Current rules are in
[`docs/governance/current-plugin-rules.md`](docs/governance/current-plugin-rules.md).
Future adoption requirements are in
[`docs/governance/future-adoption.md`](docs/governance/future-adoption.md).

## License

Code is licensed under the MIT License. The charter text is licensed under
CC BY 4.0. See `LICENSE` and `NOTICE.md`.

---

## 繁體中文說明

### 通用版陪伴插件

以唯讀優先的通用陪伴插件核心，適用於台灣及其他可使用 YouTube、X 與
Meta 官方 API 的地區。

這個 MVP 提供小而可測試的核心，以及官方 API 轉接器介面。它不會發文、
不會傳送訊息、不爬取網站、不使用瀏覽器 cookie，也不包含遙測。

### 包含功能

- 作息時段與跳過機率
- 有來源佐證的記憶
- 公開日記與私人日記分離
- 心情衰減，以及分享欲門檻與冷卻
- 安全閘門：允許讀取，寫入預設停用
- YouTube Data API 唯讀轉接器
- X API 唯讀轉接器，預設停用，具每日美元預算與經 API 驗證的
  自有讀取身分
- Meta 唯讀轉接器，支援 Facebook 粉絲專頁、Instagram 商業／創作者
  帳號與 Threads
- 模型供應商抽象層，支援 OpenAI、Anthropic、Gemini 與本機
  OpenAI 相容端點
- 精確主機連線允許清單，拒絕 userinfo 與非標準埠；公開的
  `fetchJson` 輔助函式僅允許 GET，並採嚴格選項白名單
  （不接受 headers、body 或 localhost 存取）
- 深層凍結的設定快照，事後修改無法放寬限制
- 依憑據共享的配額帳本，跨轉接器實例共用；宿主提供狀態目錄時跨程序共用
- 網路逾時與回應大小限制
- 工廠組裝強制設定與安全閘門貫穿轉接器、記憶、日記、模型呼叫與
  對外分享
- 可選宿主整合（`stateDir`）：記憶、日記、心情與分享欲的原子落盤
  持久化；跨程序配額帳本加 file lock；排程宿主在作息時段喚醒陪伴
  進行唯讀發現 callback。詳見
  [`docs/host/state-contract.md`](docs/host/state-contract.md)
- 零 runtime dependencies

### 邊界

- 不下載使用者無法編輯之影片的 YouTube 字幕。
- X 在明確啟用並設定正數每日預算前保持停用。自有讀取計價與
  `ownedReadsOnly` 執行，只信任 `verifyOwnIdentity()`（官方
  `users/me` 端點）回傳的身分，絕不信任自行宣稱的
  `config.x.ownUserId`；未驗證的讀取採保守計價，或在
  `ownedReadsOnly` 為 true 時阻擋。預留結算落在預留當日（UTC），
  已派送的請求即使失敗或逾時也計入預算。
- 配額帳本預設在單一程序內依憑據共享。設定 `stateDir` 後改為加鎖
  落盤帳本，跨程序共用；只存憑據的 SHA-256 指紋，絕不存憑據本身。
- 模型供應商、模型、base URL 與自訂本機端點授權只來自
  `config.model`；直接覆蓋參數會被拒絕，雲端 base path 必須與
  供應商預設完全相同。
- 不支援個人 Facebook 時間軸與個人 Instagram 帳號。
- 憑據由宿主程序於執行時提供，絕不得提交到這個倉庫。
- 核心預期在電腦或自架主機上執行；手機是遠端操作介面，不是
  長時間背景執行的宿主。
- 未設定 `stateDir` 時，記憶與日記僅存在程序內。設定後改為原子
  落盤，損壞的狀態檔會被拒絕而非靜默覆寫（見狀態契約）。人設
  系統、手機介面與特定插件宿主整合尚未實作；這個倉庫是已審查的
  核心加宿主層，不是可直接安裝到特定宿主的插件。

### 開發

```sh
npm test
npm run check
```

需要 Node.js 22.13 或更新版本。沒有需要安裝的 runtime dependencies。

### 基礎文件

2235 文明憲章作為未來移植地基，收錄於
[`docs/foundation/2235-civilization-charter.md`](docs/foundation/2235-civilization-charter.md)。
它對這個倉庫的讀者可見，但目前**不**規範這個插件、不授予任何
授權，也不取代目前的插件規則。

目前規則在
[`docs/governance/current-plugin-rules.md`](docs/governance/current-plugin-rules.md)。
未來採用要求在
[`docs/governance/future-adoption.md`](docs/governance/future-adoption.md)。

### 授權

程式碼採 MIT 授權。憲章文本採 CC BY 4.0 授權。詳見 `LICENSE`
與 `NOTICE.md`。
