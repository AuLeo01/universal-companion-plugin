# Universal Companion Plugin

So, you've seen those AI companion plugins where the AI has its own
schedule, mood, and opinions, and occasionally pops up like "hey, look
at this cool thing I found"? This is a general-purpose version of that
idea, built for Taiwan and anywhere else YouTube, X, and Meta's
official APIs work. No sketchy cookie login, no scraping, just the
official doors each platform provides.

Your companion keeps a schedule (it won't bother you at 3 a.m. unless
you set it up that way), remembers things with sources attached, keeps
a public diary and a private diary, and goes looking for stuff that
matches its taste. And yes — posting, replying, commenting, and liking
is the main gameplay here. But it's off by default. Nothing gets
posted until you, the host, explicitly turn writes on.

## What's inside

- A schedule with "maybe I'll skip this window" randomness, a mood
  that slowly fades back to neutral, and a share-desire meter: it only
  shares when it wants to share enough, and then it cools down so it
  doesn't spam you.
- Memory with receipts: every memory and diary entry keeps where it
  came from. Public and private diaries are separate, obviously.
- Persona templates: personality, schedule, speaking style, interests,
  and "please never bring this up" topics. See
  [`docs/persona/`](docs/persona/README.md) — there's a blank template
  and a filled-in example.
- A discovery pipeline: it reads from sources you plug in, scores how
  much each thing matches its taste, drops duplicates and avoided
  topics, and only surfaces what's worth sharing.
- A safety gate that screens every outgoing text for leaked keys,
  tokens, and local file paths before anything is recorded or sent.
  Nobody wants their API key posted publicly. That would be very
  embarrassing.
- Reading: YouTube, X, and Meta (Facebook Pages, Instagram
  Business/Creator accounts, Threads). X is off by default and needs a
  daily dollar budget before it does anything, because X charges money.
- **Posting (opt-in):** X post/reply/like (charged to your daily
  budget), Facebook Page / Instagram professional / Threads posts, and
  YouTube comment/reply/like (charged to the YouTube quota, the daily
  allowance Google gives you). Two modes: `pending` (drafts wait for
  your OK) or `auto` (posts right away — your responsibility). There's
  a dry-run preview so you can see exactly what would be sent, and if
  a post's outcome is uncertain it's marked `unknown` and **never
  auto-resent**, so you don't end up posting the same thing twice.
  Details in [`docs/write/platform-writes.md`](docs/write/platform-writes.md).
- A "calm down" switch per platform (circuit breaker): if a platform
  keeps erroring or rate-limiting, the companion backs off for a
  cooldown instead of hammering it and getting your account flagged.
  Auto posts wait as pending during cooldown; nothing is lost.
- Model providers: OpenAI, Anthropic, Gemini, or a local
  OpenAI-compatible endpoint (a model running on your own machine).
- It only talks to an exact list of official hosts, the public
  `fetchJson` helper can only read (GET), and posting code lives only
  inside the platform adapters. Settings are frozen once loaded, so
  nothing can quietly loosen the limits later.
- Quota bookkeeping that survives restarts and multiple processes when
  you give it a state folder, with guards so turning your clock back
  never reopens a spent budget. Nice try, time travelers.
- Optional persistence (`stateDir`): memory, diaries, mood, post
  journal, cooldowns, and discovery history saved to disk safely;
  a scheduler that wakes the companion during its active windows.
  See [`docs/host/state-contract.md`](docs/host/state-contract.md).
- Zero runtime dependencies (nothing extra to install), no telemetry
  (it doesn't phone home about you).

## Install

You need Node.js 22.13 or newer. Check yours first:

```sh
node --version
```

Then grab the code, either way works:

```sh
git clone https://github.com/AuLeo01/universal-companion-plugin.git
cd universal-companion-plugin
```

Or download the ZIP from the green **Code** button on GitHub, unzip it,
and open a terminal in that folder. There's nothing to `npm install` —
zero dependencies, remember?

Run the built-in tests to make sure your copy is healthy:

```sh
npm test
npm run check
```

Both should pass. If they don't, jump to Troubleshooting below.

### Keys and tokens

The companion needs your own platform keys. Copy the names from
[`.env.example`](.env.example) into your environment — never commit
real values to git, that's how keys leak:

| Name | What it's for |
| --- | --- |
| `YOUTUBE_API_KEY` | Reading YouTube |
| `YOUTUBE_ACCESS_TOKEN` | Posting comments / likes on YouTube |
| `X_BEARER_TOKEN` | X (only if you enable X) |
| `META_ACCESS_TOKEN` | Facebook Page / Instagram / Threads |
| `MODEL_API_KEY` | Your model provider, if you set one |

On macOS/Linux:

```sh
export YOUTUBE_API_KEY="your-key-here"
```

On Windows PowerShell:

```powershell
$env:YOUTUBE_API_KEY = "your-key-here"
```

### Smallest working example

Save this as `hello.mjs` in the project folder and run
`node hello.mjs`. It only does a dry-run preview — nothing is posted,
nothing even leaves your machine:

```js
import { createUniversalCompanion } from './src/index.mjs';

const companion = createUniversalCompanion({
  credentials: {
    youtubeApiKey: process.env.YOUTUBE_API_KEY,
    youtubeAccessToken: process.env.YOUTUBE_ACCESS_TOKEN,
    xBearerToken: process.env.X_BEARER_TOKEN,
    metaAccessToken: process.env.META_ACCESS_TOKEN,
    modelApiKey: process.env.MODEL_API_KEY,
  },
  persona: { name: '小葵', interests: [{ topic: '工廠自動化', weight: 2 }] },
});

const preview = companion.writes.preview({
  platform: 'threads', action: 'post', accountId: '123', text: 'hi',
});
console.log(preview);
```

Persona examples live in [`docs/persona/`](docs/persona/README.md)
(`template.json` to fill in, `example.json` already filled).

### Turning posting on

When you're ready, opt in explicitly. `pending` is the friendly way to
start: drafts wait for your confirmation.

```js
const companion = createUniversalCompanion({
  config: {
    write: { enabled: true, mode: 'pending' }, // or 'auto'
    x: { enabled: true, dailyBudgetUsd: 1 },    // only if you use X
  },
  credentials: { /* same as above — copy the credentials block from the smallest example */ },
  stateDir: './companion-state', // optional: remember things on disk
});

const draft = await companion.writes.submit({
  platform: 'threads', action: 'post', accountId: '123', text: 'hi',
});
await companion.writes.confirm(draft.id); // pending mode only
```

In `auto` mode, submit posts immediately and what it posts is on you.
Uncertain outcomes are journaled as `unknown` and never auto-resent;
you check the platform yourself and resolve them explicitly.

## Troubleshooting

**`node --version` shows something older than 22.13, or `node` isn't found.**
Your Node.js is too old (or missing). Install a current LTS from
[nodejs.org](https://nodejs.org), reopen the terminal, and check again.

**`npm test` fails.**
First check your Node version — that's the usual culprit. Then read
the first failing test name in the output; it says which area broke.
If you downloaded a ZIP, make sure you unzipped the whole thing and
are running the command inside the project folder (where
`package.json` is).

**It crashes immediately saying a token/key is required.**
YouTube reading and the Meta surfaces are on by default, so their keys
must be set, even if you only plan to preview. Set the environment
variables above, in the same terminal you run `node` from. On Windows,
remember PowerShell uses `$env:NAME = "value"` — the bash `export`
syntax silently does nothing there, which is a classic trap.

**X posting is refused.**
X is off by default on purpose. You need both
`x: { enabled: true, dailyBudgetUsd: <positive number> }` and writes
opted in. Likes also need the companion to verify its own identity
through X first (`verifyOwnIdentity()`), so it never likes as the
wrong account.

**YouTube says quota exceeded.**
Google gives each project a daily allowance; comments/replies/likes
cost an estimated 50 units each. Wait for the daily reset (US Pacific
time) or raise `config.youtube.dailyUnitLimit` only if your Google
project actually has more quota — raising the number here doesn't
raise Google's limit.

**Everything for one platform is suddenly refused / posts sit in pending.**
That's the circuit breaker doing its job: repeated platform errors
opened a cooldown. Wait it out (default 15 minutes), or check whether
your token expired or the platform is down. Auto posts are held as
pending, not dropped, and go out after recovery — or you can confirm
them manually once things look healthy.

**A post is stuck as `unknown`.**
The platform may or may not have accepted it (timeout, crash, weird
response). It will never be auto-resent, because double-posting is
worse. Check the platform yourself: if it's there, resolve it as sent;
if it isn't, discard it and submit fresh:

```js
companion.writes.resolveUnknown(id, { resolution: 'sent' });
// or { resolution: 'discarded' } if it never showed up
```

**It refuses to load state, mentioning corruption.**
Good news: it refused instead of silently overwriting your data. The
state file is damaged or was edited by hand. Note that
`createUniversalCompanion` itself throws in this state, so you can't
reach a companion object to fix it from — run this standalone snippet
instead (change `directory` to your own `stateDir`):

```js
import { StateStore, FileQuotaStore } from './src/index.mjs';
new StateStore({ directory: './companion-state' }).quarantine();
new FileQuotaStore({ directory: './companion-state' }).quarantine();
```

That moves the bad files aside — renamed, not deleted — then you can
start fresh. Quota counters reset after quarantining the quota file,
so only do that when you mean it.

**Windows path weirdness.**
Use forward slashes or escaped backslashes in `stateDir`
(`'./companion-state'` works fine). If a path has spaces, quote it.
And again: PowerShell environment variables are `$env:NAME = "value"`.

## Boundaries (the honest fine print)

- Read-only by default. Posting needs your explicit opt-in; nobody
  else's approval object can substitute for it.
- Official APIs only: no scraping, no browser-cookie or session reuse,
  no unofficial clients.
- X stays disabled until you enable it with a positive daily budget.
  Owned-read pricing and likes trust only the identity X itself
  returns (`verifyOwnIdentity()`, the official `users/me` endpoint),
  never a self-asserted user id. Dispatched X requests count against
  the budget even if they fail or time out. Write costs are estimates
  (`config.x.writeCostsUsd`), not measured billing — check your plan's
  actual prices.
- YouTube posting needs an OAuth access token and is charged to the
  quota ledger at official quota-table estimates (50 units per
  comment/reply/like, not measured). Captions for videos you can't
  edit are not downloaded.
- Personal Facebook timelines and personal Instagram accounts are not
  supported — Meta only allows Pages, professional Instagram, and
  Threads here. Instagram posts require an image; there's no official
  text-only surface.
- **Mock boundary:** the write paths are verified against mocked
  transports (fake platform responses in tests); behavior against real
  credentials has not been measured yet. Start real-account use in
  `pending` mode with small budgets, like a sensible person.
- Quota ledgers store only SHA-256 fingerprints of credentials, never
  the credentials themselves. Keys are supplied by your host process at
  runtime and must never be committed to this repository.
- Model provider, model, and base URL come only from `config.model`;
  sneaky override arguments are rejected.
- This runs on a computer or self-hosted machine. A phone interface
  and integration with a specific plugin host are not implemented yet;
  this repository is a reviewed core plus host layer, not a
  one-click installable plugin for a specific host.

## Development

```sh
npm test
npm run check
```

Node.js 22.13 or newer. No runtime dependencies to install. Release
history is in [`CHANGELOG.md`](CHANGELOG.md).

## Foundation document

The 2235 Civilization Charter is included as a future porting foundation in
[`docs/foundation/2235-civilization-charter.md`](docs/foundation/2235-civilization-charter.md).
It is publicly visible (this repository is public), but it does **not** currently govern this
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

大家應該看過那種 AI 陪伴插件吧，就是 AI 有自己的作息、心情，偶爾
還會跳出來說「欸你看這個超有趣」的那種。這個是通用版，台灣也能用，
接的是 YouTube、X、Meta 的官方 API，不用偷偷摸摸登入別人的 cookie，
也不爬人家網站，走的都是平台開好的正門。

它會照作息生活（半夜不會吵你，除非你自己這樣設定）、記東西會附
來源、有公開日記和私人日記、還會自己去找符合它口味的內容。發文、
回留言、按讚當然是主要玩法，但預設是關的——你沒點頭，它什麼都不會
發。

### 裡面有什麼

- 作息時段（偶爾還會耍廢跳過）、心情慢慢回穩、分享欲門檻：想分享
  的感覺夠強才分享，分享完冷卻一下，免得洗版洗到你想封鎖它。
- 記憶有出處：記下的每件事和每篇日記都知道是從哪來的。公開日記
  和私人日記分開，這不用多說吧。
- 人設模板：個性、作息、說話風格、興趣，還有「拜託不要提這個」
  的地雷話題。看 [`docs/persona/`](docs/persona/README.md)，有空白
  模板和填好的範例。
- 自己找東西看：從你接的來源讀內容、照口味打分、去重複、避開
  地雷話題，只把值得分享的端上來。
- 安全檢查：每一句要發出去的話，先檢查有沒有不小心夾帶鑰匙、
  token 或你電腦的路徑，檢查完才記錄和送出。把自己的 API key
  貼到公開貼文上，那真的會尷尬到想鑽地洞。
- 讀取：YouTube、X、Meta（Facebook 粉專、Instagram 商業／創作者
  帳號、Threads）。X 預設是關的，要用先給它每日預算，因為 X
  是要收錢的。
- **發文（要你開啟）**：X 發文／回覆／點讚（扣每日預算）、Facebook
  粉專／Instagram 商業帳號／Threads 發文、YouTube 留言／回覆／
  按讚（扣 YouTube 每日配額，就是 Google 每天給你的額度）。兩種
  模式：`pending` 草稿等你點頭，`auto` 直接發（發了什麼你自己
  負責）。有預覽功能可以先看它到底要發什麼；如果發到一半不確定
  成功沒，會標成 `unknown` 而且**永遠不會自動重發**，免得同一篇
  貼兩次。細節在
  [`docs/write/platform-writes.md`](docs/write/platform-writes.md)。
- 平台鬧脾氣時自動冷靜（熔斷）：平台一直報錯或限流，它會先退開
  冷卻，不會硬衝到你的帳號被盯上。冷卻期間自動發文先排隊等，
  不會不見。
- 模型可以接 OpenAI、Anthropic、Gemini，或你自己電腦上跑的本機
  模型。
- 只連官方主機清單上的地方，公開的 `fetchJson` 只能讀不能寫，
  發文的程式只藏在各平台轉接器裡。設定載入後就凍結，之後沒人能
  偷偷把限制放寬。
- 配額帳本給了狀態資料夾就能跨重啟、跨程序記帳，還防你把時鐘
  往回撥重開預算。想穿越回去省錢？沒門。
- 可選的落盤（`stateDir`）：記憶、日記、心情、發文紀錄、冷卻
  狀態、找過的東西都安全存到硬碟；排程會在它醒著的時段叫它
  起床。看 [`docs/host/state-contract.md`](docs/host/state-contract.md)。
- 零 runtime dependencies（不用另外裝一堆東西），無遙測（不會
  偷偷回報你的事）。

### 安裝

需要 Node.js 22.13 或更新的版本。先檢查你的：

```sh
node --version
```

然後把程式抓下來，兩種都可以：

```sh
git clone https://github.com/AuLeo01/universal-companion-plugin.git
cd universal-companion-plugin
```

或是到 GitHub 按綠色的 **Code** 按鈕下載 ZIP，解壓縮後在那個資料夾
開終端機。不用 `npm install`，就說了零依賴嘛。

跑內建測試確認你這份是好的：

```sh
npm test
npm run check
```

兩個都要過。沒過的話往下看疑難排解。

#### 鑰匙和 token

要用你自己的平台鑰匙。把 [`.env.example`](.env.example) 裡的名字
抄到你的環境變數，真正的值絕對不要 commit 進 git，鑰匙就是這樣
外洩的：

| 名稱 | 用途 |
| --- | --- |
| `YOUTUBE_API_KEY` | 讀 YouTube |
| `YOUTUBE_ACCESS_TOKEN` | 在 YouTube 留言／按讚 |
| `X_BEARER_TOKEN` | X（有啟用 X 才需要） |
| `META_ACCESS_TOKEN` | Facebook 粉專／Instagram／Threads |
| `MODEL_API_KEY` | 你設定的模型供應商 |

macOS／Linux：

```sh
export YOUTUBE_API_KEY="你的鑰匙"
```

Windows PowerShell：

```powershell
$env:YOUTUBE_API_KEY = "你的鑰匙"
```

#### 最小範例

把下面存成專案資料夾裡的 `hello.mjs`，跑 `node hello.mjs`。它只做
預覽，什麼都不會發，連網路都不會連：

```js
import { createUniversalCompanion } from './src/index.mjs';

const companion = createUniversalCompanion({
  credentials: {
    youtubeApiKey: process.env.YOUTUBE_API_KEY,
    youtubeAccessToken: process.env.YOUTUBE_ACCESS_TOKEN,
    xBearerToken: process.env.X_BEARER_TOKEN,
    metaAccessToken: process.env.META_ACCESS_TOKEN,
    modelApiKey: process.env.MODEL_API_KEY,
  },
  persona: { name: '小葵', interests: [{ topic: '工廠自動化', weight: 2 }] },
});

const preview = companion.writes.preview({
  platform: 'threads', action: 'post', accountId: '123', text: 'hi',
});
console.log(preview);
```

人設範例在 [`docs/persona/`](docs/persona/README.md)（`template.json`
是空白的，`example.json` 是填好的）。

#### 開啟發文

準備好了再明確開啟。建議先用 `pending`，草稿等你確認才發：

```js
const companion = createUniversalCompanion({
  config: {
    write: { enabled: true, mode: 'pending' }, // 或 'auto'
    x: { enabled: true, dailyBudgetUsd: 1 },    // 有用 X 才需要
  },
  credentials: { /* 同上——把最小範例的 credentials 整段複製過來 */ },
  stateDir: './companion-state', // 可選：把記憶存到硬碟
});

const draft = await companion.writes.submit({
  platform: 'threads', action: 'post', accountId: '123', text: 'hi',
});
await companion.writes.confirm(draft.id); // 只有 pending 模式需要
```

`auto` 模式送出就直接發，發了什麼算你的。結果不確定的會記成
`unknown`、永遠不自動重發，你自己去平台確認後再處置。

### 疑難排解

**`node --version` 比 22.13 舊，或找不到 `node`。**
Node.js 太舊或沒裝。去 [nodejs.org](https://nodejs.org) 裝目前的
LTS 版，重開終端機再檢查一次。

**`npm test` 失敗。**
先檢查 Node 版本，通常就是它。再看輸出裡第一個失敗的測試名字，
它會說哪個部分壞了。如果是下載 ZIP，確認有完整解壓縮，而且你是在
專案資料夾（有 `package.json` 的那層）裡跑指令。

**一啟動就說缺 token／鑰匙。**
YouTube 讀取和 Meta 表面預設是開的，所以就算你只想預覽，鑰匙也
要先設好。環境變數要設在你跑 `node` 的同一個終端機裡。Windows
注意：PowerShell 是 `$env:名稱 = "值"`，bash 的 `export` 寫法在
那邊什麼都不會發生，這是經典地雷。

**X 發文被拒絕。**
X 預設關閉是故意的。要同時有
`x: { enabled: true, dailyBudgetUsd: <正數> }` 和開啟發文。點讚
還要它先向 X 確認自己的身分（`verifyOwnIdentity()`），免得用錯
帳號按讚。

**YouTube 說配額用完了。**
Google 每天給每個專案固定額度，留言／回覆／按讚估計各扣 50
units。等每日重置（美西時間），或你的 Google 專案真的有更多額度
時才調高 `config.youtube.dailyUnitLimit`——在這裡把數字調大，
Google 那邊不會跟著變大。

**某個平台突然全部被拒／貼文卡在 pending。**
那是熔斷在做事：平台一直出錯，它先冷卻（預設 15 分鐘）。等它
冷卻完，或檢查 token 是不是過期、平台是不是掛了。自動發文會先
排隊不會不見，恢復後會送出；你也可以在確認沒事後手動確認。

**貼文卡在 `unknown`。**
平台可能收到了也可能沒有（逾時、當機、回應怪怪的）。它永遠不會
自動重發，因為重複發文更糟。你自己去平台看：有發出去就標成已
送出，沒發就丟掉重寫一篇：

```js
companion.writes.resolveUnknown(id, { resolution: 'sent' });
// 沒發出去的話改用 { resolution: 'discarded' }
```

**它拒絕載入狀態，說檔案損壞。**
好消息是它拒絕了，而不是默默把你的資料覆蓋掉。狀態檔壞了或被
手改過。注意這時候 `createUniversalCompanion` 本身就會拋錯，你拿
不到物件來修，要另外跑這段小程式（`directory` 換成你自己的
`stateDir`）：

```js
import { StateStore, FileQuotaStore } from './src/index.mjs';
new StateStore({ directory: './companion-state' }).quarantine();
new FileQuotaStore({ directory: './companion-state' }).quarantine();
```

這樣會把壞檔移開——是改名不是刪除——再重新開始。隔離配額檔會讓
計數歸零，所以確定要才做。

**Windows 路徑怪怪的。**
`stateDir` 用正斜線或跳脫過的反斜線（`'./companion-state'` 就
很好）。路徑有空格要加引號。還有再說一次：PowerShell 環境變數是
`$env:名稱 = "值"`。

### 邊界（老實說的細則）

- 預設唯讀。發文要你明確開啟，別人的批准物件不能代替。
- 只走官方 API：不爬取、不重用瀏覽器 cookie／session、不用非
  官方客戶端。
- X 在你啟用並給正數每日預算前保持停用。自有讀取計價和點讚只
  信任 X 自己回傳的身分（`verifyOwnIdentity()`，官方 `users/me`），
  不信任自己宣稱的使用者 id。X 請求送出後就算失敗或逾時也扣
  預算。寫入成本是估計值（`config.x.writeCostsUsd`），不是實測
  帳單，記得對照你方案的實際價格。
- YouTube 發文要 OAuth access token，依官方配額表估計扣帳本
  （留言／回覆／按讚各 50 units，未實測）。不下載你無法編輯的
  影片字幕。
- 不支援個人 Facebook 時間軸和個人 Instagram 帳號——Meta 這邊
  只准粉專、商業 Instagram 和 Threads。Instagram 發文一定要附
  圖片，沒有官方純文字表面。
- **Mock 邊界**：發文路徑目前用 mock 傳輸驗證（測試裡的假平台
  回應），真實憑據的行為還沒實測過。真帳號請先用 `pending`
  模式、小額預算，像個正常人一樣慢慢來。
- 配額帳本只存憑據的 SHA-256 指紋，不存憑據本身。鑰匙由你的
  宿主程序在執行時提供，絕對不要 commit 到這個倉庫。
- 模型供應商、模型、base URL 只認 `config.model`，偷偷塞覆蓋
  參數會被拒絕。
- 這東西跑在電腦或自架主機上。手機介面和特定插件宿主整合還沒
  做；這個倉庫是審查過的核心加宿主層，不是一鍵安裝的插件。

### 開發

```sh
npm test
npm run check
```

需要 Node.js 22.13 或更新版本。沒有 runtime dependencies 要裝。
版本紀錄見 [`CHANGELOG.md`](CHANGELOG.md)。

### 基礎文件

2235 文明憲章作為未來移植地基，收錄於
[`docs/foundation/2235-civilization-charter.md`](docs/foundation/2235-civilization-charter.md)。
它現在公開可見（倉庫已公開），但目前**不**規範這個插件、不授予任何
授權，也不取代目前的插件規則。

目前規則在
[`docs/governance/current-plugin-rules.md`](docs/governance/current-plugin-rules.md)。
未來採用要求在
[`docs/governance/future-adoption.md`](docs/governance/future-adoption.md)。

### 授權

程式碼採 MIT 授權。憲章文本採 CC BY 4.0 授權。詳見 `LICENSE`
與 `NOTICE.md`。
