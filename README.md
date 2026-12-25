# Universal Companion Plugin

Universal companion plugin core for Taiwan and other regions where
YouTube, X, and Meta official APIs are available. The companion lives on
a schedule, discovers content matching its persona's taste, keeps
source-backed memory and diaries — and, when the host explicitly opts
in, posts, replies, comments, and likes through official APIs. Posting
is the main gameplay loop; it is never on by default.

## Included

- Schedule windows with skip chance; mood decay; share-desire
  threshold/cooldown
- Source-backed memory; separate public and private diaries
- Persona templates (personality, schedule, speaking style, interests,
  boundaries) with validated, deep-frozen loading — see
  [`docs/persona/`](docs/persona/README.md)
- Discovery pipeline: injected read-only sources → taste scoring →
  dedupe → avoid-topic filter → share-desire threshold
- Safety gate: every outbound text is screened for credentials and
  local paths before anything is recorded or sent
- Read adapters: YouTube Data API; X (disabled by default, daily USD
  budget, API-verified owned-read identity); Meta for Facebook Pages,
  Instagram Business/Creator accounts, and Threads
- **Opt-in write adapters** (`config.write.enabled`, `pending` or
  `auto` mode): X post/reply/like charged to the daily budget; Facebook
  Page, Instagram professional, and Threads posts; YouTube
  comment/reply/like charged to the quota ledger. Dry-run previews,
  pending drafts, read-back verification, and a persisted write journal
  whose `unknown` outcomes are never auto-retried. See
  [`docs/write/platform-writes.md`](docs/write/platform-writes.md)
- Risk circuit breakers per platform: repeated 429/403/5xx opens a
  cooldown (reads refused, auto writes held as pending), then a
  half-open probe decides recovery; host-resettable, persisted
- Model provider abstraction for OpenAI, Anthropic, Gemini, and a local
  OpenAI-compatible endpoint
- Exact-host connection allowlist with userinfo/non-standard-port
  rejection; the public `fetchJson` helper is GET-only with a strict
  options whitelist, write methods exist only inside the adapters
- Deeply frozen config snapshots, so later mutation cannot widen limits
- Quota ledgers shared per credential across adapter instances, and
  across processes when the host supplies a state directory; monotonic
  date guards so clock rollback never reopens a budget
- Optional host integration (`stateDir`): atomic on-disk persistence for
  memory, diaries, mood, share desire, write journal, circuit breakers,
  and discovery history; cross-process quota ledgers with file locking;
  a schedule host that wakes the companion inside its schedule windows.
  See [`docs/host/state-contract.md`](docs/host/state-contract.md)
- Zero runtime dependencies, no telemetry

## Enabling writes

```js
const companion = createUniversalCompanion({
  config: {
    write: { enabled: true, mode: 'pending' }, // or 'auto'
    x: { enabled: true, dailyBudgetUsd: 1 },
  },
  credentials: { /* host-supplied, runtime only */ },
  persona: { name: '小葵', interests: [{ topic: '工廠自動化', weight: 2 }] },
  stateDir: '/path/to/state',
});

companion.writes.preview({ platform: 'threads', action: 'post', accountId: '123', text: 'hi' });
const draft = await companion.writes.submit(
  { platform: 'threads', action: 'post', accountId: '123', text: 'hi' });
await companion.writes.confirm(draft.id); // pending mode only
```

In `auto` mode, submit dispatches immediately and the host is
responsible for what the companion posts. Uncertain outcomes are
journaled as `unknown` and never auto-resent; the host verifies and
resolves them explicitly.

## Boundaries

- Read-only by default. Writes require explicit host opt-in; a
  caller-supplied approval object cannot substitute for it.
- Official APIs only: no scraping, no browser-cookie or session reuse,
  no unofficial clients.
- X remains disabled until explicitly enabled with a positive daily
  budget. Owned-read pricing, `ownedReadsOnly`, and likes trust only
  the identity returned by `verifyOwnIdentity()` (the official
  `users/me` endpoint), never the self-asserted `config.x.ownUserId`.
  Reservations settle on their own UTC day, and dispatched requests
  count against the budget even when they fail or time out. Write costs
  are estimates (`config.x.writeCostsUsd`), not measured billing.
- YouTube writes require an OAuth access token and are charged to the
  quota ledger at official quota-table estimates (50 units per
  comment/reply/like, not measured). Captions for videos the user
  cannot edit are not downloaded.
- Meta personal Facebook timelines and personal Instagram accounts are
  unsupported. Instagram publishing requires an image (no official
  text-only surface).
- **Mock boundary:** write paths are verified against mocked
  transports; behavior against real credentials has not been measured
  yet. Start real-account use in `pending` mode with small budgets.
- Quota ledgers store only SHA-256 credential fingerprints, never the
  credentials themselves. Credentials are supplied by the host process
  at runtime and must never be committed to this repository.
- Model provider, model, base URL, and custom-local-endpoint
  authorization come only from `config.model`; direct override
  arguments are rejected, and cloud base paths must match the provider
  preset exactly.
- The core is intended to run on a computer or self-hosted machine; a
  phone is a remote-control surface, not the long-running background
  host. A phone interface and integration with a specific plugin host
  are not yet implemented; this repository is a reviewed core plus host
  layer, not an installable plugin for a specific host.

## Development

```sh
npm test
npm run check
```

Node.js 22.13 or newer is required. There are no runtime dependencies
to install. See [`CHANGELOG.md`](CHANGELOG.md) for release history.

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

通用版陪伴插件核心，適用於台灣及其他可使用 YouTube、X 與 Meta
官方 API 的地區。陪伴者依作息生活、依人設口味發現內容、保存有來源
佐證的記憶與日記——宿主明確 opt-in 後，還能透過官方 API 發文、回覆、
留言、按讚。發文互動是主要玩法，但預設永遠不開啟。

### 包含功能

- 作息時段與跳過機率；心情衰減；分享欲門檻與冷卻
- 有來源佐證的記憶；公開／私人日記分離
- 人設模板（個性、作息、說話風格、興趣、邊界），驗證後深層凍結，
  見 [`docs/persona/`](docs/persona/README.md)
- 發現流水線：唯讀來源注入 → 口味打分 → 去重 → 避開主題過濾 →
  分享欲門檻
- 安全閘門：所有外發文字在記錄或送出前先篩查憑據與本機路徑
- 唯讀轉接器：YouTube Data API；X（預設停用、每日美元預算、經 API
  驗證的自有讀取身分）；Meta（Facebook 粉專、Instagram 商業／創作者
  帳號、Threads）
- **Opt-in 寫入轉接器**（`config.write.enabled`，`pending` 或 `auto`
  模式）：X 發文／回覆／點讚計入每日預算；Facebook 粉專、Instagram
  商業帳號、Threads 發文；YouTube 留言／回覆／按讚計入配額帳本。
  含 dry-run 預覽、pending 草稿、事後回讀驗證與落盤寫入紀錄，
  `unknown` 結果永不自動重發。見
  [`docs/write/platform-writes.md`](docs/write/platform-writes.md)
- 平台風控熔斷：429／403／5xx 累積開啟冷卻（讀取拒絕、自動寫入
  降級 pending），半開探測決定恢復；宿主可重置，狀態落盤
- 模型供應商抽象層（OpenAI、Anthropic、Gemini、本機 OpenAI 相容端點）
- 精確主機允許清單，拒絕 userinfo 與非標準埠；公開 `fetchJson`
  僅允許 GET，寫入方法只存在於轉接器內部
- 深層凍結設定快照；依憑據共享的配額帳本（宿主提供狀態目錄時跨
  程序共用），單調日期守衛使時鐘倒退不重開預算
- 可選宿主整合（`stateDir`）：記憶、日記、心情、分享欲、寫入紀錄、
  熔斷與發現歷史原子落盤；跨程序配額帳本加 file lock；排程宿主。
  見 [`docs/host/state-contract.md`](docs/host/state-contract.md)
- 零 runtime dependencies，無遙測

### 啟用寫入

設定 `config.write.enabled: true` 並選 `mode: 'pending'`（草稿待宿主
確認）或 `'auto'`（送出即派送，發文責任在宿主）。啟用後不另設逐次
批准牆；dry-run 預覽隨時可用且不派送。結果不確定時紀錄為
`unknown`、永不自動重發，宿主查核後明確處置。

### 邊界

- 預設唯讀；寫入須宿主明確 opt-in，呼叫端自備的批准物件不能替代。
- 只走官方 API：不爬取、不重用瀏覽器 cookie／session、不用非官方
  客戶端。
- X 在明確啟用並設定正數每日預算前保持停用；自有讀取計價、
  `ownedReadsOnly` 與點讚只信任 `verifyOwnIdentity()` 回傳的身分。
  寫入成本為估計值（`config.x.writeCostsUsd`），非實測帳單。
- YouTube 寫入須 OAuth access token，依官方配額表估計計入帳本
  （留言／回覆／按讚各 50 units，未實測）；不下載無法編輯影片的字幕。
- 不支援個人 Facebook 時間軸與個人 Instagram 帳號；Instagram 發文
  須附圖片（無官方純文字表面）。
- **Mock 邊界**：寫入路徑目前以 mock 傳輸驗證，真實憑據行為尚未
  實測；真實帳號請先以 `pending` 模式、小額預算開始。
- 配額帳本只存憑據 SHA-256 指紋；憑據由宿主於執行時提供，絕不得
  提交到倉庫。
- 模型設定只來自 `config.model`，直接覆蓋參數會被拒絕。
- 核心預期在電腦或自架主機執行；手機介面與特定插件宿主整合尚未
  實作，本倉庫是已審查的核心加宿主層，不是可直接安裝的插件。

### 開發

```sh
npm test
npm run check
```

需要 Node.js 22.13 或更新版本。沒有需要安裝的 runtime dependencies。
版本紀錄見 [`CHANGELOG.md`](CHANGELOG.md)。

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
