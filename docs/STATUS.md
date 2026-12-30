# 專案狀態紀錄 / Project status log

本文件整理目前版本現況、自動化測試狀態，以及待真機或真實憑據驗證的項目；版本變更見 `../CHANGELOG.md`。

This file summarizes the current release status, automated test status, and items that still need real-device or real-credential verification. See `../CHANGELOG.md` for version changes.

## 目前版本現況 / Current release status

- 第三級表達豐富化已合併進 main（合併提交 `d42f3da`），包含記憶衰減／釘選／匯出、隨筆與做夢摘要、稱呼約定、貼圖目錄、二級回覆審核、多實例人設與宿主角色形象圖。
- CI：Ubuntu、Windows 與 macOS 三平台通過。
- 目前版本包含 Token 預算煞車與用量儀表板、心理危機本地支援與 AI 身分提醒、可設定安靜時段與時區、平台連線自檢與費用透明、統一錯誤出口與靜態掃描、本地宿主生活閉環與窗台，以及表達豐富化（記憶衰減／釘選／匯出、隨筆與做夢摘要、稱呼約定、貼圖目錄、二級回覆審核、多實例人設）。
- 宿主角色第一個專屬形象圖為 `assets/host-character-8bit.webp`（248564 bytes，SHA-256 `4c3d888e42f6c378d16688a66f1f40e383fd428a240d594a6c87e839d56376f9`，保留 C2PA 來源標示）；圖片等二進位檔以原始位元組計算完整性雜湊，說明見 `docs/host/character.md`。
- Third-level expression enrichment is merged into `main` (merge commit `d42f3da`), including memory decay/pinning/export, notes and dream summaries, nickname agreement, sticker catalog, second-level reply review, multiple persona profiles, and the host character artwork.
- CI: Ubuntu, Windows, and macOS all pass.
- The current version includes the token budget brake and usage dashboard, local crisis support and AI identity reminder, configurable quiet hours and time zone, platform connection self-checks and cost transparency, the unified error exit and static scan, the local host life loop and windowsill, and expression enrichment (memory decay, pinning, and export; notes and dream summaries; nickname agreement; sticker catalog; second-level reply review; multiple persona profiles).
- The first dedicated host character image is `assets/host-character-8bit.webp` (248564 bytes, SHA-256 `4c3d888e42f6c378d16688a66f1f40e383fd428a240d594a6c87e839d56376f9`, retaining C2PA provenance markers); binary files such as images are hashed from raw bytes for integrity checks, documented in `docs/host/character.md`.

## 自動化測試狀態 / Automated test status

- Linux ARM64、Node.js 24.22.1 環境的完整自動化測試：`npm run check` **460/460 通過**；`scripts/error-exits.mjs --check --baseline-base a3a3711` 與 `--check --baseline-parent HEAD^` 均為 0 new violations、0 stale baseline；本機 secret 掃描 88 個文字檔 0 處疑似金鑰或密碼；`verify-integrity` 比對 88 個檔案通過（含二進位原始位元組分流）；`git diff --check`、`node scripts/local-host.mjs --check` 與 `--smoke` 通過。`CI=true GITHUB_EVENT_NAME=push GITHUB_EVENT_BEFORE=HEAD^ npm test` 模擬 CI push 事件，exit 0、**460/460 通過**。
- P1 測試覆蓋：日／月 Token 與金額四項上限的 80%／100% 邊界（恰好等於即觸發）、100% 睡眠不呼叫模型與不發文且台詞寫死、恢復探測與帳本持久化、宿主時間與 HTTP tick 日期防護、實際用量保守計與 Anthropic cache、本機估計與實際分模型且不計入煞車、儀表板一致性、關閉確認、記帳 fail-open、撒嬌兩場景 0.001 不變與無付費連結。
- 表達豐富化與完整性測試覆蓋：記憶衰減排序、釘選不衰減、JSON／Markdown 匯出匯入往返（含不同衰減政策與缺少政策時沿用現值）、匯入拒絕不合法政策與危機句且狀態不變、重載狀態含危機句時逐筆丟棄並保留其他記憶與生活設定、載入不合法衰減設定只回退衰減欄位而不重置其他設定、隨筆與本地做夢摘要（不呼叫模型、附來源日期）、稱呼句型與 30 天回顧提醒、貼圖情緒標籤與所有平台送出分支的 SafetyGate（含核准前刪除）、送出後清除 `pendingMeta` 且 journal 保留 `stickerId`、貼圖掃描 2 MB／100 張上限、二級審核預覽／修改／核准／駁回與逾時不自動送出、多實例目錄隔離（含日記、草稿、用量）與切換不串、`sha256sum -c` 全數通過與一 byte 變更即驗證失敗。
- Full automated test run on Linux ARM64 with Node.js 24.22.1: `npm run check` passes **460/460**; `scripts/error-exits.mjs --check --baseline-base a3a3711` and `--check --baseline-parent HEAD^` report 0 new violations and 0 stale baseline entries; the local secret scan finds no suspected keys or passwords in 88 text files; `verify-integrity` passes for 88 files (including raw-byte hashing for binaries); `git diff --check`, `node scripts/local-host.mjs --check`, and `--smoke` pass. The simulated CI push event (`CI=true GITHUB_EVENT_NAME=push GITHUB_EVENT_BEFORE=HEAD^ npm test`) exits 0 with **460/460** passing.
- P1 coverage includes the 80%/100% boundaries for daily/monthly token and USD limits (triggered at exactly the threshold), sleep at 100% with no model calls, no posts, and the fixed line, recovery probing and ledger persistence, host-time and HTTP tick date guards, conservative actual-usage accounting including Anthropic cache tokens, separate local-model estimates and actuals excluded from the brake, dashboard consistency, disable confirmation, fail-open usage-accounting error records, unchanged 0.001 probability for both affection scenes, and no paid or top-up links.
- Expression enrichment and integrity coverage includes memory decay ordering, pinned memories never decaying, JSON/Markdown export-import round trips with different decay policies and keeping the current policy when absent, import rejection of invalid policies and crisis wording without changing state, dropping crisis entries one by one on reload while keeping other memory and life settings, salvaging only invalid decay fields on load without resetting other settings, notes and local dream summaries (no model calls, source dates included), nickname sentences and the 30-day review reminder, sticker emotion tags and SafetyGate on every platform send path (including deletion before approval), clearing `pendingMeta` after sending while the journal keeps `stickerId`, sticker scan limits of 2 MB and 100 images, second-level review preview/edit/approve/reject with expiry never auto-sending, multi-profile directory isolation (including diary, drafts, and usage) without cross-talk, and `sha256sum -c` passing for every entry with a one-byte change failing verification.

## 待真機／真實憑據驗證項目 / Pending real-device and real-credential verification

- Windows／macOS 原生雙擊、PowerShell、Gatekeeper、SmartScreen 與檔案總管互動尚未真機驗證；啟動流程的路徑含空格、中文使用者名稱、OneDrive／iCloud 同步資料夾與權限不足目前只有模擬測試。
- 真實平台憑據未實測：平台連線自檢、API 讀取與發文、OAuth 授權與 refresh、X 方案端點、Meta 權限與 App Review 全部以 mock 驗證。
- 真實帳單與模型 usage 未實測：發文費用的「實際」目前是本機帳本估算；雲端模型服務商的實際 usage 與扣款、真實模型連線均以 mock 驗證；價格表為估算參考。
- 心理危機與身分提醒僅以本地規則與模擬對話測試，未經真人使用驗證；本地危機規則無法覆蓋所有同義等價寫法、隱喻、反諷、婉轉暗示或複雜語境。
- 圖片網址檢查只對初始網址做 canonical 化與 DNS 最佳努力檢查；平台稍後抓取時的 DNS rebinding 或 HTTP redirect 無法在本地完全防止。
- 靜態掃描非窮盡：`scripts/error-exits.mjs` 是零依賴 tokenizer 與資料流啟發式分析，不是完整 JavaScript 解譯器；等價寫法可能未覆蓋，安全運算式可能保守誤報。
- 真實瀏覽器系統通知的手動允許與本地宿主真機操作尚未原生實跑；Linux 自動解壓需要 `curl`、`sha256sum` 與 `tar`，不支援的處理器架構需透過發行版圖形化軟體管理器安裝 Node.js。
- Native Windows/macOS double-click, PowerShell, Gatekeeper, SmartScreen, and file-manager interaction have not been verified on real hardware; paths with spaces, non-ASCII user names, OneDrive/iCloud synced folders, and permission failures are covered only by simulated tests.
- Real platform credentials have not been tested: platform connection self-checks, API reads and posts, OAuth authorization and refresh, X plan endpoints, and Meta permissions and App Review are all verified with mocks.
- Real bills and provider usage have not been tested: the "actual" posting cost is currently a local-ledger estimate; real cloud-model usage, billing, and real model connections are verified with mocks; the price table is an estimate.
- Crisis support and identity reminders are verified only with local rules and simulated conversations, not with real users; local crisis rules cannot cover every synonymous equivalent wording, metaphor, irony, indirect hint, or complex context.
- Image URL checks canonicalize only the initial URL and perform a best-effort DNS check; DNS rebinding or HTTP redirects when a platform fetches the image later cannot be completely prevented locally.
- Static scanning is not exhaustive: `scripts/error-exits.mjs` is a zero-dependency tokenizer and data-flow heuristic analysis, not a full JavaScript interpreter; equivalent forms may be missed and safe expressions may be conservatively reported.
- Manually allowing real browser notifications and running the local host on a real machine have not been tested natively; Linux automatic extraction needs `curl`, `sha256sum`, and `tar`, and unsupported processor architectures need a suitable Node.js installed through the distribution's graphical software manager.
