# Universal Companion Plugin

本文件有繁體中文與英文雙語。/ This document is available in Traditional Chinese and English.

## 繁體中文

### 這是什麼？

一個會自己過日子的 AI 陪伴角色：養一個虛擬女兒的感覺，而不是多一位祖宗在做規則監督——安全邊界在背景運作，平常就是陪伴、撒嬌、過日子。有作息、有心情，會去找有趣的內容，
然後跳出來跟你說「欸，你看這個！」台灣也能用，接 YouTube、X、Meta
的官方 API（平台開好的正門），不偷登入、不爬網站。

### 快速開始

1. 到 [GitHub Release 頁面](https://github.com/AuLeo01/universal-companion-plugin/releases/latest) 下載安裝包：Windows 選 `universal-companion-plugin-0.9.0.zip`，macOS／Linux 選 `universal-companion-plugin-0.9.0.tar.gz`。解壓縮後打開資料夾，雙擊對應的啟動檔（Windows：`START_HERE_WINDOWS.bat`；macOS：`START_HERE_MAC.command`；Linux：`START_HERE_LINUX.sh`）。詳細步驟與 SmartScreen／Gatekeeper 提示見[新手安裝指南](INSTALL-ME-FIRST_zh-TW.md)。
2. 想用 Git 的話，也可以 clone 這個專案再雙擊資料夾裡的啟動檔：`git clone https://github.com/AuLeo01/universal-companion-plugin.git`。
3. 雙擊啟動後照問答走（金鑰與人設都可以之後再填）；安裝完成會開啟本機網頁，選模型，就能開始聊天。

不用 GitHub 經驗、不用打指令。缺 Node.js（跑這個程式需要的工具）
時，啟動器會帶你去官方下載並自動重檢。模型可以選自己電腦跑的
本機模型（免費），或雲端服務的免費額度，不訂閱也能用。

### 它會做什麼

- **自己生活**：照作息醒來、找內容、寫日記；深夜安靜時段
  （預設 22:30–07:30，可自己改）不吵你，你找它聊天仍會回。
- **主動找你**：看到值得分享的會留言給你，有節制、不洗版；
  頻率可調，永遠開啟。窗台足跡可以按天回看它發現了什麼。
- **記得事情**：記憶附來源，公開日記與私人日記分開。
- **表達豐富化**：記憶可衰減、釘選與匯出（JSON 與白話 Markdown，匯入可還原）；
  隨筆與睡眠時本地整理的做夢摘要（不呼叫模型、附來源日期、不假裝經歷）；
  聊天固定句型可改稱呼，每 30 天回顧一次且可關閉；本機貼圖目錄依情緒標籤對應，
  送平台前先過 SafetyGate；平台回覆與留言預設二級審核（預覽／修改／核准／駁回，
  逾時不自動送出）；多實例人設以目錄隔離記憶、日記與預算。所有可調數值見
  [表達豐富化說明](docs/expression.md)；宿主角色形象圖與二進位完整性說明見
  [宿主角色形象圖](docs/host/character.md)。
- **發文互動**：X、Facebook 粉專、Instagram 商業帳號、Threads、
  YouTube 都能發文、回覆、按讚，走官方 API。
- **額度用完會睡覺**：先跟你說一聲再睡，不假裝回覆，醒來報平安。
- **Token 預算煞車與用量儀表板**：預設開啟，所有雲端模型共用每日／每月
  Token 或金額上限（預設每日 200,000 Token、每月 4,000,000 Token，可自訂，
  也可關閉但會先明說風險）。用到 80% 進入精簡模式（縮短上下文與回覆、
  暫停主動聯繫與平台抓取，聊天照常）；用到 100% 進入睡眠（停止模型呼叫、
  固定台詞「我餓到無法動了，去睡覺囉」、不發文不假裝，恢復後醒來報平安）。
  儀表板用白話顯示今日／本月用量、預算比例與模型別統計，估計與實際分開；
  本機模型免費不計入，不附任何付費或充值連結。詳見
  [模型 Token 預算與用量儀表板](docs/budget.md)。
- **連線自檢與費用透明**：設定頁一鍵測平台連線（只讀不發文，
  X 自檢上限 US$0.010）；自檢、窗台、設定、聊天／叫醒與聊天紀錄的錯誤
  都由同一個共用錯誤模組輸出，只顯示白話分類（憑據錯誤／權限不足／
  額度用完／網路問題／其他問題）與下一步建議，不顯示平台或模型原始錯誤，
  並固定附上提醒「⚠️該訊息可能有你的密鑰，如果你要截圖或分享，請先確認會自行遮住以及勿公開散布，另外我是不會記住這訊息，已遺忘。」；
  正常互動（聊天回覆、主動聯繫、分享留言、醒來報平安）不附提醒；
  本機紀錄只存分類、時間、平台與發生畫面（自檢／窗台／設定／聊天／叫醒／聊天紀錄）四欄；
  發文前顯示預估、發文後記實際用量，草稿與窗台分開標示。
- **人設自己捏**：個性、作息、興趣、地雷話題，看
  [人設模板](docs/persona/README.md)。
- **心理危機本地支援與 AI 身分提醒**：心理危機規則只在本機執行，零額外模型呼叫、
  不把敏感內容送第三方；命中危機時跳過角色生成，改回非角色支持訊息與地區求助資源
  （台灣預設安心專線 1925、生命線 1995、張老師 1980、立即危險 110／119，可切換地區）。
  首次啟動、連續對話滿 3 小時或 50 則、使用者問身分或排他承諾時，介面以非角色橫幅
  提示「提醒：目前對話對象為 AI 程式，並非真人。」，預設開啟、可關閉並明說後果；
  排他依戀與失去即死亡模板會被撒嬌過濾阻擋。詳見
  [心理危機與身分提醒](docs/wellbeing.md)。

細節與所有可調數值在[新手指南](INSTALL-ME-FIRST_zh-TW.md)與
[人設／生活閉環說明](docs/persona/README.md)，這裡不塞滿。

### 平台 API 怎麼取得？

新手指南裡有每個平台的申請步驟、官方連結、權限與費用說明，
設定畫面也有入口。憑據只存在你自己電腦，不經過任何人。

### ⚠️ 風險提醒（請先看這段）

- **平台寫入預設開啟**，模式是 `pending`：草稿先等你確認才發出。
  首次開啟與設定畫面都會明說，並有一鍵關閉，關閉後重開仍有效。
- 沒填平台憑據就不會讀寫；X 要收費，預設關閉，填了每日預算才啟用。
- 金鑰像密碼，不要外流；程式發文前會檢查有沒有夾帶金鑰。
- Windows／macOS 雙擊流程尚未真機驗證，指南有誠實標示。
- 專案狀態與測試紀錄在 [docs/STATUS.md](docs/STATUS.md)。

### 授權與基礎文件

程式碼 MIT；2235 文明憲章文本 CC BY 4.0，見 `LICENSE` 與
`NOTICE.md`。憲章是未來移植地基，收錄於
[docs/foundation/](docs/foundation/2235-civilization-charter.md)，
公開可見，但目前不規範這個插件、不授予授權。目前規則在
[docs/governance/](docs/governance/current-plugin-rules.md)。

開發者：Node.js 22.13+，`npm test`、`npm run check`，
零 runtime dependencies（不用另外裝一堆東西），無遙測。

---

## English

### What is this?

An AI companion that lives its own day: It should feel like raising a virtual daughter, not like gaining a supervisor who watches every rule — safety boundaries work in the background, and everyday life is companionship. It keeps a schedule, has moods,
goes looking for interesting things, then pops up with "hey, look at
this!" It works in Taiwan and talks to YouTube, X, and Meta through
their official APIs (the front door each platform provides) — no
cookie logins, no scraping.

### Quick start

1. Download an archive from the [GitHub Release page](https://github.com/AuLeo01/universal-companion-plugin/releases/latest): `universal-companion-plugin-0.9.0.zip` for Windows, or `universal-companion-plugin-0.9.0.tar.gz` for macOS / Linux. Extract it, open the folder, and double-click the launcher for your system (Windows: `START_HERE_WINDOWS.bat`; macOS: `START_HERE_MAC.command`; Linux: `START_HERE_LINUX.sh`). Step-by-step instructions and SmartScreen / Gatekeeper notes are in the [beginner guide](INSTALL-ME-FIRST_en.md) (English; [Traditional Chinese](INSTALL-ME-FIRST_zh-TW.md) also available).
2. If you use Git, you can also clone the project and double-click the launcher inside: `git clone https://github.com/AuLeo01/universal-companion-plugin.git`.
3. Follow the questions after launch (keys and persona can wait until later). When install finishes, a local web page opens. Pick a model and start chatting.

No GitHub experience, no terminal commands. If Node.js (the runtime
this needs) is missing or old, the launcher opens the official
download page and re-checks automatically. Use a local model on your
own computer (free) or a cloud model's free tier — no subscription
required.

### What it does

- **Lives its day**: wakes on its schedule, browses, writes a diary.
  Quiet hours (default 22:30–07:30, adjustable) keep it from
  bothering you at night; it still replies when you chat.
- **Reaches out**: shares things worth sharing, with restraint, no
  spam. Frequency is adjustable and always on. The windowsill log
  lets you review what it found, day by day.
- **Remembers**: memories carry their sources; public and private
  diaries stay separate.
- **Expression enrichment**: memories can decay, be pinned, and be exported
  (JSON and plain-language Markdown, restorable by import); notes and a
  local dream summary built during sleep (no model call, source dates
  included, never presented as an experienced dream); fixed chat sentences
  change the nickname, with a review reminder every 30 days that can be
  turned off; a local sticker catalog maps files to emotion tags and passes
  SafetyGate before any platform send; platform replies and comments default
  to second-level review (preview, edit, approve, reject; expiry never
  auto-sends); multiple persona profiles isolate memory, diary, and budget
  by directory. Every adjustable value is listed in
  [expression enrichment](docs/expression.md); see the
  [host character image](docs/host/character.md) for the image asset and
  binary integrity notes.
- **Posts and interacts**: X, Facebook Pages, Instagram business
  accounts, Threads, and YouTube — posting, replies, likes, all via
  official APIs.
- **Sleeps when out of quota**: says goodnight first, never fakes a
  reply, checks in when it wakes.
- **Token budget brake and usage dashboard**: on by default, with daily
  and monthly token or USD limits shared by all cloud models (defaults:
  200,000 tokens/day and 4,000,000 tokens/month; adjustable, and it can be
  turned off only after stating the risk). At 80% it enters compact mode
  (shorter context and replies, proactive contact and platform fetches
  paused, chat still works); at 100% it sleeps: no model calls, the fixed
  sleep line (UI: 「我餓到無法動了，去睡覺囉」), no posts and no faking, and it wakes
  with a check-in once usage recovers. The dashboard shows today/month
  usage, budget ratios, and per-model statistics in plain language, with
  estimates and actual usage separate; local models are free and excluded,
  and no paid or top-up links are added. See the
  [token budget and usage dashboard](docs/budget.md).
- **Connection self-test and cost transparency**: one-click platform
  checks in settings (read-only, no posts; X self-test capped at
  US$0.010). Self-test, windowsill, settings, chat/wake, and chat-log
  errors all use one shared error module: they show only a plain-language
  category (Credential error / Permission denied / Quota exhausted /
  Network problem / Other problem; UI: 憑據錯誤／權限不足／額度用完／網路問題／其他問題)
  and next-step advice, never the platform's or model's raw error, plus
  the fixed reminder (UI: 「⚠️該訊息可能有你的密鑰，如果你要截圖或分享，請先確認會自行遮住以及勿公開散布，另外我是不會記住這訊息，已遺忘。」);
  normal interactions (chat replies, proactive contacts, shared notes, wake
  check-ins) carry no reminder. Local records keep only four fields:
  category, time, platform, and surface (self-test / windowsill / settings /
  chat / wake / chat log; UI: 自檢／窗台／設定／聊天／叫醒／聊天紀錄).
  Estimated and actual post costs are shown separately on drafts and the windowsill.
- **Your persona**: personality, schedule, interests, and off-limit
  topics — see the [persona templates](docs/persona/README.md).
- **Local crisis support and AI identity reminder**: crisis rules run
  locally with zero extra model calls and no third-party transmission.
  On a crisis signal the host skips role-play generation and returns a
  non-role-play support message with regional resources (Taiwan defaults:
  24-hour care line 1925, lifeline 1995, counseling line 1980, and
  110/119 for immediate danger; UI: 安心專線 1925、生命線 1995、張老師 1980、立即危險 110／119;
  region is configurable). On first launch, every 3 hours or 50 messages of
  continuous chat, identity questions, or exclusive promises, a
  non-role-play banner shows the fixed text "This conversation is with an AI
  program, not a real person." (UI: 「提醒：目前對話對象為 AI 程式，並非真人。」);
  it is on by default, can be turned off with the consequence stated,
  and exclusive-attachment / "if you leave I die" templates are blocked
  by the affection filter. See [wellbeing and identity reminder](docs/wellbeing.md).

Details and every adjustable value live in the
[beginner guide](INSTALL-ME-FIRST_en.md) and the
[persona / life-loop docs](docs/persona/README.md), not crammed here.

### Getting platform API access

The beginner guide has per-platform steps, official links,
permissions, and costs; the settings page links there too.
Credentials stay on your own computer and pass through no one else.

### ⚠️ Risks (please read this part)

- **Platform writing is on by default** in `pending` mode: drafts
  wait for your confirmation before anything is posted. First run
  and the settings page say so plainly, with a one-click off switch
  that persists across restarts.
- No credentials, no reading or writing. X costs money, so it is off
  by default and only enables with a daily budget you set.
- Keys are like passwords — do not share them. Outgoing text is
  checked for leaked keys before posting.
- Windows/macOS double-click flows are not yet verified on real
  machines; the guide says so honestly.
- Project status and test records live in
  [docs/STATUS.md](docs/STATUS.md).

### License and foundation

Code is MIT; the 2235 Civilization Charter text is CC BY 4.0. See
`LICENSE` and `NOTICE.md`. The charter is a future-porting
foundation in [docs/foundation/](docs/foundation/2235-civilization-charter.md),
publicly visible (this repository is public), but it does not
currently govern this plugin or grant any authorization. Current
rules are in [docs/governance/](docs/governance/current-plugin-rules.md).

Developers: Node.js 22.13+, `npm test`, `npm run check`, zero
runtime dependencies, no telemetry.
