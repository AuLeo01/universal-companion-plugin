# Universal Companion Plugin

> **Before you start:** this repository is a plugin core plus a bundled **local host** (`scripts/local-host.mjs`) that serves a settings and chat page on `127.0.0.1` (this computer only). Node.js **22.13.0 or newer** is required to run its checks and the local host. If you are new to Node.js, follow the [beginner install guide](INSTALL-ME-FIRST_zh-TW.md) first. After installation, the local host lets you pick a model (a model running on your own computer, or a cloud provider's free tier) and chat privately; it reads `.env` and `persona.local.json`, saves state on this computer, and keeps posting disabled. It is not a complete social app, and this repository still does not include a complete social interface or an official list of compatible hosts; reading or posting on YouTube/X/Meta still needs a compatible Node.js host you configure yourself. A local read-only demo host (`scripts/minimal-host.mjs`) remains for checking that the core loads. “Smallest working example” below is a developer API example, not a host setup guide; depending on configuration, it may require platform credentials to run.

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

## New here? Start with the beginner install pack

Follow [`INSTALL-ME-FIRST_zh-TW.md`](INSTALL-ME-FIRST_zh-TW.md) and double-click the launcher for your operating system. It guides Node.js installation and re-checks the version, computes this installer package's Git tree and selects the official branch head whose tree matches it; if no official branch tree matches, the installer stops before creating the installation directory, without downloading `main` (it never falls back to `main`), and prints why in the console. It pins that one commit/tree for the installation, verifies Git blob hashes, runs the official syntax checks and tests, then offers optional local `.env` and persona questions. You do not need GitHub experience or terminal commands for that path. The packaged SHA256SUMS verifies local file integrity only; it does not prove source authenticity.

After installation, the launcher can open the **bundled local host** (`scripts/local-host.mjs`). It serves a self-contained settings and chat page bound to `127.0.0.1` (localhost): other devices on your network cannot connect, every API call needs the per-run session token, and posting is disabled. It loads the companion core, reads `.env` and `persona.local.json` (falling back to the shipped example), and stores its state under a local state folder so a restart continues where you left off. For a quick check without opening a browser:

```sh
node scripts/local-host.mjs --check
```

The local host works without a model subscription: you can use a model running on your own computer (for example an OpenAI-compatible server on `http://127.0.0.1:11434/v1`; no API key, no quota) or a cloud provider's free tier with your own API key. It never asks for a card and never charges you automatically; provider billing and free-tier limits are your responsibility. When the model quota runs out or the model cannot be reached, the companion says a hardcoded goodbye (default `我餓到無法動了，去睡覺囉`, customizable through `persona.host.sleepFarewell`), goes to sleep without pretending to reply, keeps its memory and diary, and greets you again after a successful probe when you press wake/reconnect or save a model-setting change. See [Local host](#local-host-bundled) below.

The launcher also keeps the **local read-only demo host** (`scripts/minimal-host.mjs`) as a smallest-runnable-host example: it creates the companion with posting disabled, every network platform turned off, and no state written to disk, shows only the credential field count from `.env` (never values), and prefers `persona.local.json`. This repository still has no complete social interface and no official compatible-host list. When an already-installed folder is launched again, the launcher verifies local integrity and opens the local host instead of reinstalling.

**CI status (as of 2026-12-27):** on `main` at `639313d`, CI run 51950895518 passes all three jobs (Ubuntu, Windows, and macOS). On `review/installer`, `2c10fd4` (run 51979383362) also passes all three jobs, and the pushed branch HEAD `7d64260` (run 51999821836) passes all three jobs: Ubuntu and Windows succeeded on the first run, while the macOS job was initially cancelled before starting because GitHub's hosted macOS runner had no capacity (not a test failure) and passed after re-running the failed job (2026-12-26T20:06:50Z–20:07:38Z), making the overall conclusion success. Earlier run 51979648605 on `0c05a59` failed overall because its macOS job was cancelled before starting for the same runner-capacity reason (Ubuntu and Windows passed). This documentation-only update commit has not been run through CI. The branch was also verified in a Linux ARM64 sandbox (133/133 tests). Native double-click flows on Windows and macOS (including Gatekeeper) are still not verified on real hardware.

### Local host (bundled)

Start it by double-clicking the platform launcher in an installed folder, or from a terminal:

```sh
node scripts/local-host.mjs          # starts the local page and opens your browser
node scripts/local-host.mjs --check  # prints a summary, starts nothing
node scripts/local-host.mjs --smoke  # starts and stops the server briefly (tests)
npm run local-host                   # same as the first command
```

The page (`http://127.0.0.1:<port>/`) lets you choose the model source (`local`, `openai`, `anthropic`, `gemini`), model name, optional local endpoint, API key, and the two ask-for-a-treat switches, then chat in a private local channel. A non-default local endpoint must be loopback and requires ticking the acknowledgement checkbox. API keys entered on the page are written only to the local `.env` (`0600` on POSIX) and kept in memory; they never appear in state files, page snapshots, or CLI output. The per-run session token lives in memory only.

**Layer split:** the core entry (`src/index.mjs`) exports core logic only, and its recursive import graph excludes `src/host.mjs`, `src/host-entry.mjs`, `src/local-host.mjs`, `src/local-host-ui.mjs`, `src/host/requests.mjs`, `src/host/persona.mjs`, and `node:http`/`node:https`/`node:http2`. `StateStore`, `FileQuotaStore`, and `SchedulerHost` are implemented in the core-dependable `src/state.mjs` because the core factory uses them for optional `stateDir` persistence (the core uses Node filesystem APIs through that module); `src/host.mjs` remains only as a compatibility re-export of `src/state.mjs`. Host APIs — the bundled local host, host persona validation, and the ask-for-a-treat scenes — load from the host entry (`src/host-entry.mjs`; package export `./host`). Core persona validation (`src/persona.mjs`) checks the persona body and ignores the optional `host` block; the local host validates `persona.host` in `src/host/persona.mjs`. Ask-for-a-treat pools, probability, cooldown records, and trigger decisions live in the pure host-layer module `src/host/requests.mjs` (no Node HTTP/fs/os imports); the core only provides state facts such as model-failure classification and share-desire interaction updates.

- **Proactive messages:** while the page/host is running, the companion may leave a short message during the persona's active windows — a reconnect check after a long silence (at most once per day, with a minimum gap) or a share-desire message — never spam.
- **Two ask-for-a-treat scenes:** the sleep scene can appear (probability 0.001) only when the companion goes to sleep because the model quota is exhausted, and the daily scene can appear (probability 0.001) after a normal chat reply. Each scene has its own hardcoded line pool, its own trigger/cooldown records, and its own on/off switch; a refused or ignored request cools down only that scene for seven days. Lines never include payment or subscription links and are never generated by a model. `persona.host.sleepRequestLines` / `dailyRequestLines` can replace each pool, and `persona.host.sleepFarewell` can customize the sleep goodbye; custom request lines or `sleepFarewell` containing payment/subscription word forms (including inflections such as `subscriptions`, `subscribers`, `patrons`, `donors`, `sponsoring`, `sponsorships`, `billings`, `paypals`, `venmos`, `kofis`, and `cashapps`), links/URLs, or common bare-domain patterns (a broad common IANA ccTLD/gTLD list, not a full IANA list; including combining marks, zero-width/format characters, Hangul fillers, ideographic full stops, punctuation, letter separators, spaces inside English terms, or bracket/underscore/hyphen/dash obfuscations such as `example[.]com`, `example_.com`, `example.-com`, or `example\u2014.com`) are rejected. Ordinary capitalized English sentence periods such as `Hello. World` remain allowed, while spaced domain spellings including `example . com`, `example. com`, `example. com/pay`, `example。 com`, and `example.\u3000com` are rejected. The dot-after-whitespace rule is case-sensitive for the TLD: a lowercase TLD after a period and whitespace (for example `hello. world`) is treated as domain-like and rejected, while capitalized sentence starts remain allowed. Mixed-script homoglyph lookalikes (for example Cyrillic U+0430 or Greek U+03B1) remain a documented limitation.
- **State:** `stateDir/host/state.json` for the host (settings, messages, diary, sleep state, request records, stats) and `stateDir/core/state.json` for the core, under `UCP_STATE_DIR` or the platform default (`%APPDATA%\UniversalCompanion`, `~/Library/Application Support/UniversalCompanion`, or `$XDG_DATA_HOME/universal-companion` / `~/.local/share/universal-companion`). See [`docs/host/state-contract.md`](docs/host/state-contract.md).
- **Security:** binds `127.0.0.1` only, validates the `Host` header and remote address, requires the per-run token header and a matching local `Origin` for `/api/*`, serves a self-contained page with a per-response CSP nonce (no `unsafe-inline`), escapes the token in script JSON, validates the local endpoint URL, and keeps posting and platform reads disabled. Proactive ticks are single-flight and recheck sleep, time window, and cooldown after awaits.
- **Read-only demo host:** `node scripts/minimal-host.mjs --check` still works as the smallest read-only example described above.

## Install (developer / command-line route)

The beginner double-click flow is described above. The commands in this section are for developers who already use Node.js and a terminal.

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

The beginner installer can collect these values through hidden prompts and save them in a local plain-text `.env`. The installer does not upload the values; the bundled local host reads `.env` and passes the values to the plugin, and any other host must do the same. The core library does not load `.env` by itself. The commands below are the advanced manual alternative.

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

On macOS/Linux (Bash or zsh; type the key only at the hidden prompt):

```sh
printf 'YOUTUBE_API_KEY (input hidden): '
read -r -s YOUTUBE_API_KEY
printf '\n'
export YOUTUBE_API_KEY
```

On Windows PowerShell:

```powershell
$secureKey = Read-Host "YOUTUBE_API_KEY (input hidden)" -AsSecureString
$env:YOUTUBE_API_KEY = [System.Net.NetworkCredential]::new('', $secureKey).Password
```

These commands keep the typed value out of the command text/history; the variable is available to programs launched from that same terminal session. Never paste a real key into a command, chat, or source file.

### Smallest working example

This is a developer API example, not a beginner host connection flow and not the local host. The bundled local host lives in `scripts/local-host.mjs` (see above); the read-only demo host lives in `scripts/minimal-host.mjs`.
Save it as `hello.mjs` in the project folder and run `node hello.mjs`
only after adapting the configuration and supplying any credentials the
enabled platforms require. `writes.preview()` creates a preview object;
this example does not submit a platform write. The code may not run as-is
with the default platform settings and missing credentials:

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
import { StateStore, FileQuotaStore } from './src/host-entry.mjs';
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
- This runs on a computer or self-hosted machine. The bundled local host
  provides a localhost-only settings/chat page and private channel, but a
  phone interface, a complete social UI, and integration with a specific
  plugin host are not implemented yet; this repository is a reviewed core
  plus a local host and a read-only demo host, not a one-click installable
  plugin for a specific host. Posting stays disabled in both hosts.
- **Layer and porting boundary:** `src/index.mjs` is the core entry and
  exports core logic only; host modules load from `src/host-entry.mjs`
  (`./host`). Core owns schedule, mood, share desire, memory, diary, and
  quota state. The host owns presentation/interaction state: sleep state,
  request records (the two ask-for-a-treat scenes), local chat messages,
  and proactive-message timestamps. The ask-for-a-treat module
  `src/host/requests.mjs` is pure logic with no Node HTTP/fs/os dependency
  so another host can reuse it. If a future life loop needs to remember
  interactions, sleep, or refusals, the host should report those events
  back to the core as facts (for example through share-desire interaction
  updates or an explicit fact API) rather than letting the request module
  decide core behavior.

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

### 開始前先確認

這是插件核心，加上一個內建的**本地宿主**（`scripts/local-host.mjs`）：它只在這台電腦的 `127.0.0.1`（localhost）上提供設定與聊天網頁，讓你選模型（自己電腦跑的本機模型，或雲端服務的免費額度）並私下聊天；它會讀 `.env` 與 `persona.local.json`、把狀態存在本機、重開接續，發文維持關閉。它不是完整社群 App，本倉庫目前仍沒有內建完整社群介面，也沒有官方相容宿主清單；真正的平台讀取或發文仍需你自行設定相容的 Node.js 宿主。另有一個唯讀示範宿主（`scripts/minimal-host.mjs`）用來確認核心能載入。新手請依[新手安裝指南](INSTALL-ME-FIRST_zh-TW.md)雙擊啟動檔；若缺少或 Node.js 版本太舊，啟動器會開官方下載頁並在安裝後自動重檢。安裝器每次執行都解析當時的官方來源，並為該次安裝固定單一 commit/tree、逐檔比對 Git blob SHA，再執行官方測試。SHA256SUMS 只代表本機檔案完整性，不證明來源真偽。README 的 Smallest working example 是開發者 API 範例，依設定可能需要平台憑證，並非宿主安裝或連接步驟。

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

### 新手安裝

請依[新手安裝指南](INSTALL-ME-FIRST_zh-TW.md)選擇 Windows、macOS 或 Linux 的雙擊啟動檔。新手流程不需 GitHub 經驗或輸入終端機命令；它會先算安裝包的 Git tree，挑選 Git tree 完全相同的官方分支版本（例如從 `review/installer` 安裝包會對到該分支；找不到相符分支時會停止，不會建立安裝資料夾或改裝官方 `main`，只在畫面／console 說明原因，不會寫入 `INSTALL-RESULT.txt`），為該次安裝固定版本、執行測試，再用問答引導可選的金鑰與 persona 設定。金鑰保存在本機 `.env` 純文字檔，persona 通過官方 validator 後存為 `persona.local.json`；內建本地宿主會讀取這兩個檔案並傳入插件，其他宿主也須自行載入。安裝完成後，安裝器可以開啟**本地宿主（本機網頁）**（`scripts/local-host.mjs`），或之後在已安裝資料夾再雙擊同一啟動檔開啟；它不會重新安裝，只會先做本機完整性檢查。本地宿主只綁 `127.0.0.1`、關閉發文與所有網路平台讀寫，提供設定、聊天、睡眠／喚醒與兩場景撒嬌台詞。唯讀示範宿主（`scripts/minimal-host.mjs`）仍保留，用來確認插件核心能載入；本專案仍沒有內建完整社群介面，也沒有官方相容宿主清單。Windows 與 macOS 尚未原生測試，詳細平台狀態及限制請看新手指南。

### 本地宿主（本機網頁）

**分層與移植邊界：**核心入口 `src/index.mjs` 只匯出核心邏輯，其遞迴 import graph（程式載入時會追到的檔案）不含 `src/host.mjs`、本地宿主模組、`src/host/requests.mjs`、`src/host/persona.mjs`，也不含 `node:http`／`node:https`／`node:http2`。`StateStore`、`FileQuotaStore` 與 `SchedulerHost` 的實作放在核心可依賴的 `src/state.mjs`，因為核心 factory 需要它支援可選的 `stateDir` 落盤（核心會透過這個模組使用 Node 檔案系統）；`src/host.mjs` 只保留為相容 re-export。宿主 API（本地宿主、宿主層人設驗證與兩場景撒嬌）由宿主入口 `src/host-entry.mjs` 載入（套件匯出 `./host`）。核心人設驗證 `src/persona.mjs` 只驗人設本體並忽略選填的 `host` 區塊；本地宿主在 `src/host/persona.mjs` 驗證 `persona.host`。撒嬌台詞池、0.001 機率、冷卻紀錄與觸發決定都在純邏輯的 `src/host/requests.mjs`（不依賴 `node:http`／`node:fs`／`node:os`）；核心只提供狀態事實，例如模型失敗分類與分享欲的互動更新。核心保留排程、心情、分享欲、記憶、日記與配額狀態；宿主保留呈現與互動狀態，例如睡眠狀態、撒嬌紀錄、本機聊天訊息與主動留言時間。未來生活迴圈若需要記住互動、睡眠或拒絕事件，應由宿主把這些事件當成事實回報核心，而不是讓撒嬌模組決定核心行為。

在已安裝資料夾雙擊平台啟動檔，或在終端機執行：

```sh
node scripts/local-host.mjs          # 啟動本機網頁並開啟瀏覽器
node scripts/local-host.mjs --check  # 只顯示摘要，不啟動伺服器
node scripts/local-host.mjs --smoke  # 短暫啟動後關閉（測試用）
npm run local-host                   # 同第一行
```

網頁（`http://127.0.0.1:<port>/`）可選模型來源（`local`、`openai`、`anthropic`、`gemini`）、模型名稱、本機端點、API 金鑰與兩個撒嬌開關，然後在私人通道聊天。非預設本機端點必須是 loopback，並需勾選「我了解這是我自己的本機端點」。在網頁輸入的 API 金鑰只寫入本機 `.env`（POSIX 權限 `0600`）並留在記憶體，不出現在狀態檔、網頁快照或 CLI 輸出；每次啟動的工作階段 token 只存在記憶體。

- **主動留言：** 宿主執行期間，角色會在人設活躍時段內有節制地留言：久未聯繫的關心（每日最多一次、有最小間隔）或依分享欲的分享，不會洗版。
- **兩場景撒嬌：** 睡眠場景只在角色因模型額度耗盡去睡覺時以 0.001 機率出現（模型連不上等其他睡眠原因不觸發）；日常場景在正常聊天回覆後以 0.001 機率出現。兩場景各有寫死的台詞池、各自記錄觸發與冷卻、可各自關閉；被拒絕或忽略只讓該場景冷卻 7 天。台詞不附付費或訂閱連結、不由模型生成；可用 `persona.host.sleepRequestLines`／`dailyRequestLines` 自訂，但含付費／訂閱詞形（含 `subscriptions`、`subscribers`、`patrons`、`donors`、`sponsoring`、`sponsorships`、`billings`、`paypals`、`venmos`、`kofis`、`cashapps` 等）、連結／網址或常見裸網域（廣泛的常見 IANA ccTLD／gTLD 清單，非完整 IANA 清單；包含組合重音、零寬／格式字元、Hangul filler、表意句點、標點、字母間分隔符、英文詞內空白，以及括號／底線／連字號／破折號拆字如 `example[.]com`、`example_.com`、`example.-com`、`example\u2014.com`）的自訂台詞會被拒絕；普通英文句點句（如 `Hello. World`）仍允許，但 `example . com`、`example. com`、`example. com/pay`、`example。 com`、`example.\u3000com` 等間隔寫法仍會被拒。句點後空白規則只把「小寫 TLD」視為網域，因此小寫句尾如 `hello. world` 會被當網域拒絕，大寫開頭的普通句點句仍允許。同形字（homoglyph）混用（例如 Cyrillic U+0430 或希臘 U+03B1）仍是已知限制。
- **睡眠與喚醒：** 模型額度耗盡或連不上時，角色說道別台詞（預設「我餓到無法動了，去睡覺囉」，可用 `persona.host.sleepFarewell` 自訂，且同樣要通過付費／訂閱／連結過濾）後進入睡眠；睡眠期間不呼叫模型、不因送訊息而自動叫醒、不假裝回覆、不發文，記憶與日記照常保存。按「叫醒／重新連線」或儲存模型設定變更（模型來源、名稱、本機端點或金鑰）時才會嘗試探測，成功即醒來先報平安。
- **狀態位置：** `stateDir/host/state.json`（宿主設定、訊息、日記、睡眠、撒嬌紀錄、統計）與 `stateDir/core/state.json`（核心狀態），預設在 `UCP_STATE_DIR` 或各平台資料夾（Windows `%APPDATA%\UniversalCompanion`、macOS `~/Library/Application Support/UniversalCompanion`、Linux `$XDG_DATA_HOME/universal-companion` 或 `~/.local/share/universal-companion`）。詳見 [`docs/host/state-contract.md`](docs/host/state-contract.md)。
- **安全：** 只綁 `127.0.0.1`，檢查 `Host` 標頭與連線來源，`/api/*` 需要每次啟動的 token 標頭與相符的本機 `Origin`；網頁自包含，每次回應使用隨機 CSP nonce（不使用 `unsafe-inline`），token 以安全 JSON 轉義嵌入，本機端點網址經驗證，主動留言排程為 single-flight 並在 await 後重檢睡眠、時段與冷卻；發文與平台讀取維持關閉。
- **模型費用：** 本機模型免費、無額度；雲端模型使用你自己的 API 金鑰與免費額度。本地宿主不收集卡片、不會自動扣款；各服務的計費與免費額度限制仍由你自行確認。

**CI 狀態（2026-12-27）**：`main` 的 `639313d`（CI run 51950895518）Ubuntu、Windows、macOS 三個 job 全部通過。`review/installer` 的 `2c10fd4`（CI run 51979383362）三個 job 也全部通過；已推送到 `review/installer` 的 `7d64260`（CI run 51999821836）三平台全部通過：Ubuntu、Windows 首次即通過，macOS job 首次因 GitHub 託管機器沒有容量、在開始前被取消（不是測試失敗），重跑 failed job 後通過（2026-12-26T20:06:50Z–20:07:38Z），整體 conclusion success。較早的 `0c05a59`（CI run 51979648605）整體失敗，原因是 macOS job 同樣因機器容量在開始前被取消（Ubuntu、Windows 通過）。此文件更新提交本身未另跑 CI。本分支在 Linux ARM64 沙盒的自動測試 133/133 通過。Windows 與 macOS 的原生雙擊流程（含 Gatekeeper）仍未真機驗證。

### 安裝（開發者命令列方式）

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

#### 鑰匙和 token（開發者手動設定）

要用你自己的平台鑰匙。把 [`.env.example`](.env.example) 裡的名字
抄到你的環境變數（內建本地宿主會讀取安裝資料夾的 `.env`；其他宿主
也須自行載入），真正的值絕對不要 commit 進 git，鑰匙就是這樣
外洩的：

| 名稱 | 用途 |
| --- | --- |
| `YOUTUBE_API_KEY` | 讀 YouTube |
| `YOUTUBE_ACCESS_TOKEN` | 在 YouTube 留言／按讚 |
| `X_BEARER_TOKEN` | X（有啟用 X 才需要） |
| `META_ACCESS_TOKEN` | Facebook 粉專／Instagram／Threads |
| `MODEL_API_KEY` | 你設定的模型供應商 |

macOS／Linux（Bash 或 zsh；請只在隱藏輸入提示處輸入金鑰）：

```sh
printf 'YOUTUBE_API_KEY（輸入不會顯示）：'
read -r -s YOUTUBE_API_KEY
printf '\n'
export YOUTUBE_API_KEY
```

Windows PowerShell：

```powershell
$secureKey = Read-Host "YOUTUBE_API_KEY（輸入不會顯示）" -AsSecureString
$env:YOUTUBE_API_KEY = [System.Net.NetworkCredential]::new('', $secureKey).Password
```

輸入的值不會出現在命令文字／歷史紀錄裡；環境變數只提供給同一個終端機工作階段啟動的程式。不要把真實金鑰貼進命令、聊天或原始碼。

#### 最小範例

以下是開發者 API 範例，不是新手連接宿主的步驟，也不是本地宿主。本地宿主在 `scripts/local-host.mjs`（見上方）；唯讀示範宿主在 `scripts/minimal-host.mjs`。將它存成
`hello.mjs` 後，需依設定準備必要的平台憑證再執行；預設平台設定
與缺少憑證時，程式可能無法直接執行。`writes.preview()` 會建立預覽
物件，這段範例不會提交平台寫入：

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
import { StateStore, FileQuotaStore } from './src/host-entry.mjs';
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
- 這東西跑在電腦或自架主機上。內建本地宿主提供只綁 localhost 的設定／
  聊天網頁與私人通道，但手機介面、完整社群介面和特定插件宿主整合
  還沒做；這個倉庫是審查過的核心加本地宿主與唯讀示範宿主，不是一鍵
  安裝的特定宿主插件。兩個宿主都維持發文關閉。
- **分層與移植邊界：**核心入口 `src/index.mjs` 只匯出核心邏輯；宿主層
  模組由 `src/host-entry.mjs`（`./host`）載入。核心保留排程、心情、分享欲、
  記憶、日記與配額狀態；宿主保留呈現與互動狀態，例如睡眠狀態、兩場景
  撒嬌紀錄、本機聊天訊息與主動留言時間。撒嬌模組 `src/host/requests.mjs`
  是純邏輯，不依賴 Node HTTP／檔案系統／作業系統模組，未來其他宿主可
  直接重用。若未來生活迴圈需要記住互動、睡眠或拒絕事件，宿主應把這些
  事件當成事實回報核心，而不是由撒嬌模組決定核心行為。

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
