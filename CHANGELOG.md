# Changelog

## Unreleased

生活事件與試養台詞（下一階段 A 期）：新增語言無關的 `life-event/1` 事件格式，聊天、日記、分享、預約、睡眠／醒來與看到的內容都會留下事件摘要，不存原文與危機原句；試養期間保留 750 筆、接入真模型後 1000 筆。新增朵兒試養台詞池與下一步引導狀態機（關閉後 3 天、5 天再出現，第三次後由朵兒每 7 天開口邀請，同意才出卡）。首頁介面與試養模式呈現為後續期別。

生活事件產生端（B 期前置）：聊天感受、心情變化與未完話題併入同一次模型回覆產生，不另開模型呼叫；模型未附或格式錯誤時用誠實的規則預設，沒接模型不編造情緒。看到的內容依既有分數產生感受，分享後留下想接著聊的話題。首頁最近生活與聊到一半的事已有真資料可展示。

費率帳本端到端串接：用量事件保存費率／匯率快照與預算貨幣成本，手動估價不再記零，缺價用量持久標記 incomplete，混合舊 USD 上限不被 UI 保存刪除或重解讀。Profile 切換在聊天、模型、核准派送與設定儲存等進行中工作期間拒絕，避免結果寫入另一實例。

CI tag push 修法：tag 事件沒有 `github.event.before`（新 ref 為全零），CI 改以被標記提交的父提交（`HEAD^`）作為 baseline parent，分支 push 照舊，baseline 比對維持 fail-closed。當次測試 478/478。
## 0.9.1 — 文件同步版

安裝指南繁英同步 Release 下載流程；危機敘述改準確範圍；狀態文件同步。需要 Git 的基線比對與 fresh-clone 測試在沒有 Git 的電腦上改為略過並說明原因，不再讓本機自我檢查誤判失敗。不改程式行為。

## 0.9.0 — first public release

第一個正式對外版本，把完整的陪伴生活閉環、安全邊界、表達豐富化與安裝體驗整理成可直接下載雙擊的套件。

### 新增
- **正式版安裝包與 Release notes。** 新增零依賴打包腳本 `scripts/package-release.mjs`（`npm run package:release`），以 `SHA256SUMS` 為清單產生可重現的 zip 與 tar.gz：內容就是完整可雙擊的專案加上 `SHA256SUMS`，不含 `.git`、憑據、日誌、快取或任何本機狀態，保留 macOS／Linux 啟動檔的執行權限，並產生雙語 Release notes（含下載檔名、大小、SHA-256、三平台雙擊步驟、風險提醒、已知限制與授權）。
- **朵兒真動態進宿主介面。** 新增 `assets/host-character-idle.mp4.b64`（宿主解碼播放） 待機動畫（微笑揮手、雙腳前後晃、眨眼、呼吸律動一體生成，非圖層位移），宿主本機頁以固定資產路徑循環播放，減少動態效果時停播並顯示靜態形象圖；二進位完整性涵蓋 mp4。
- **Token 預算煞車與用量儀表板。** 所有雲端模型共用每日／每月 Token 或金額上限，預設每日 200,000 Token、每月 4,000,000 Token；可自訂，關閉前需確認風險。用量達 80% 進入精簡模式（縮短上下文與回覆長度，暫停主動聯繫、平台抓取、瀏覽與發文，聊天照常），達 100% 進入睡眠（停止模型呼叫、使用固定台詞「我餓到無法動了，去睡覺囉」、不發文不假裝，恢復後探測醒來並報平安）。估算用量與服務商實際 usage 分開記錄；實際用量採保守計（`max(回報 total, input+output)`，超出部分以 output 單價計，Anthropic cache Token 併入 input）。本機模型免費且不計入煞車，仍分模型記錄估計與實際用量。儀表板以白話顯示今日／本月用量、預算比例、模型別統計、估計與實際，以及煞車停用／本機免費狀態；不新增付費或充值連結。詳見 `docs/budget.md`。
- **表達豐富化。** 新增 `src/expression.mjs` 純邏輯與宿主整合：記憶依年齡衰減（預設半衰期 30 天、最低權重 0.05），釘選固定權重 1 且永不衰減，可匯出 JSON 與白話 Markdown；匯入先驗證格式與 `decayPolicy`（只含 `halfLifeDays`、`minWeight`、`pinWeight` 三鍵的 plain object、數值範圍與 `minWeight` 不得高於 `pinWeight`），拒絕不合法政策、危機句與壞資料且不覆蓋現有記憶，合法政策會套用並同步設定。隨筆與睡眠時本地整理的做夢摘要不呼叫模型、附來源日期、明確標示不是真實經歷；聊天四種固定句型可改稱呼（最長 20 字），每 30 天回顧一次且可關閉；本機貼圖目錄依情緒標籤對應，掃描與新增都套用單檔 2 MB 與最多 100 張，新增／刪除限制在目錄內，所有送往平台的路徑（自動發文、關閉審核的直送、pending 核准與舊確認）都先過 SafetyGate，失敗不建紀錄也不送出，貼圖目前不隨平台貼文附帶圖片；HTTP base64 上傳與記憶匯入請求內文上限 8 MB（其他路由維持 64 KB），可上傳完整 2 MB 貼圖。平台回覆與留言預設二級審核（預覽、修改、核准、駁回），逾時保留 pending 不自動送出；多實例人設以設定檔目錄隔離記憶、日記、預算、草稿、貼圖與用量，人設檔目前所有實例共用。所有可調數值見 `docs/expression.md`。
- **宿主角色形象圖與二進位完整性。** 新增宿主角色第一個專屬形象圖 `assets/host-character-8bit.webp`（248564 bytes，原樣保留 C2PA 來源標示），`.gitattributes` 將常見圖片格式標為 binary；`scripts/verify-integrity.mjs` 對圖片等二進位檔改用原始位元組 SHA-256，文字檔只做換行正規化（`.bat`／`.ps1` 轉 CRLF、其餘轉 LF，不補尾換行），所有 manifest 項目都與 checkout 位元組一致並可用 `sha256sum -c` 驗證，並補上二進位內容改動一個位元組即驗證失敗的回歸測試。詳見 `docs/host/character.md`。
- **心理危機本地支援與 AI 身分提醒。** 新增 `src/wellbeing.mjs` 本地三層規則（正規化、子句切分、局部評分），零額外模型呼叫、不送第三方；`crisis` 短接模型、危機事件紀錄只保存分級與時間而不保存原句、清除待處理安靜時段與撒嬌狀態但不刪設定；使用者輸入的原句仍可能留在窗台日記、草稿副本或平台既有紀錄，這些位置不在事件紀錄保證範圍；`elevated` 照常回覆並在各種分支附一次本地低干擾求助資源與事件。求助資源預設台灣，可切換香港、日本、美國、英國與其他地區。AI 身分提醒在首次啟動、連續對話滿 3 小時或 50 則、身分提問或排他承諾時顯示固定非角色橫幅，預設開啟、可收起或關閉並明說後果。排他依戀與失去即死亡模板會被撒嬌台詞過濾阻擋。詳見 `docs/wellbeing.md`。
- **可設定的安靜時段與自動時區。** 安靜時段改為使用者設定（預設 22:30–07:30，可跨午夜），安裝問答、聊天與設定頁共用同一份設定，以最後修改為準；聊天只接受三種固定句型直接寫入，不符句型會回問並附範例，候選只在緊接下一句的「可以」「好」或「確定」同意後才寫入。時區自動抓取作業系統時區，抓不到時要求從 IANA 清單選擇；安靜時段、作息窗、主動聯繫、日記與窗台日期都使用設定時區。安靜時段只擋主動聯繫、自動平台發文與推送，不擋回覆使用者與已確認草稿；深夜優先、不順延不補發。
- **本地宿主生活閉環、窗台與平台操作。** 本地宿主提供只綁 `127.0.0.1` 的本機網頁設定／聊天頁、私密本機通道、`.env` 與 `persona.local.json` 讀取、獨立宿主狀態與重啟接續；支援本機 OpenAI 相容模型與雲端免費額度。生活閉環加入作息喚醒、整窗跳過決定、主動留言、平台讀取與發文、YouTube 留言讀取、分享與發文結果進記憶／日記、使用者回應更新口味／心情／偏好、聊天召回記憶、窗台足跡按天回看與來源、可調生活設定與平台指南官方連結。平台寫入預設開啟但採 `pending` 草稿確認模式，首次使用與設定頁明說並提供一鍵關閉；X 預設關閉且需設定每日預算，Meta 個人帳號不支援。
- **平台連線自檢、費用透明與錯誤出口。** 設定頁提供 YouTube／X／Meta 唯讀連線自檢（不發文；X 自檢上限 US$0.010 並占用每日預算）。發文 journal 分開保存送出前估算與送出後實際用量（來源標示 `not-dispatched`／`local-ledger`／`platform-not-reported`／`unknown`），草稿與窗台分開顯示。新增 `src/safe-errors.mjs` 共用錯誤模組與 `ERROR_CODES` 註冊表：錯誤畫面只顯示五類白話分類、下一步建議與固定密鑰提醒，不顯示平台或模型原始錯誤；本機紀錄只存 `errorCategory`／`errorAt`／`errorPlatform`／`errorSurface` 四欄，發生畫面固定六值。`docs/error-exits.md` 由 `scripts/error-exits.mjs` 自動產生並以 `--check` 做 1:1 比對，靜態掃描涵蓋原始錯誤外洩、未註冊錯誤出口與硬編碼錯誤文字，baseline 只減不增。
- **安裝器與平台來源比對。** 安裝器計算安裝包的 Git tree，只安裝官方分支中 tree 相符的最新提交；找不到相符分支時停止，不改裝 `main` 也不開始下載。安裝問答加入 OneDrive／iCloud 同步範圍與寫入權限白話提示，安裝路徑支援含空格與中文使用者名稱；Windows／macOS 啟動流程提供 SmartScreen／Gatekeeper 白話引導與文字示意。
- **平台欄位白名單與輸入過濾。** 平台寫入送出前只接受明列欄位，拒絕未知平台／動作、非 plain object、symbol 鍵、非枚舉欄位、accessor 與未列欄位，並以深層乾淨複本送出；圖片網址 canonical 化並阻擋非公開主機、特殊 IPv4/IPv6 網段、IP-like 簡寫與 DNS rebinding 派送前重檢。平台憑據不進狀態快照或網頁，CSP 使用每次回應 nonce，token 與換行字元安全轉義。

### 修正與強化
- **X 網址費用與預算邊界。** X 發文／回覆含連結時按 `postWithUrl`／`replyWithUrl` 計費；網址辨識涵蓋裸網域、Unicode IDN、全形句點、長網域、補充 TLD 與 Unicode 組合字元，並以內嵌 IANA TLD 清單降低漏判；日常數字與英文句點不誤判。X OAuth refresh 使用穩定 clientId 指紋計費、輪替 token 單飛並原子寫回 `.env`，派送前失敗不扣款；X 對照表有界，refresh 持久化失敗會記錄並重試。
- **睡眠、安靜時段與平台寫入守門。** 配額耗盡或模型不可用時進入睡眠，說固定道別台詞、不呼叫模型也不假裝回覆；聊天不自動喚醒，需明確喚醒或儲存模型設定後探測。睡眠期間平台抓取、發文、草稿確認與送出前 HTTP 皆重新檢查，跨 await 入睡會保留 pending 或如實標示 `sentDuringSleep`；安靜時段與深夜優先套用於喚醒窗、主動聯繫、自動發文與推送。醒來探測後重新檢查睡眠，避免探測期間再度超限仍醒來。
- **安靜時段對話解析。** 固定句型只認三種格式；候選不跨句、不跨重開、不跨主動訊息，不明確或否定回覆會清除候選；一般聊天、時間範圍描述與無關活動不誤認為設定變更；支援跨午夜、日光節約時間缺口、平行區間與不明確變更的澄清。
- **隱私與安全紀錄。** 危機與 elevated 事件紀錄只保存分級與時間，不保存原句；使用者原句仍可能留在窗台日記、草稿副本或平台既有紀錄，這些位置不在事件紀錄保證範圍；舊狀態載入時遷移為四欄錯誤紀錄並移除舊危機原句。密鑰遮罩涵蓋 Bearer／Basic、查詢與鍵名密鑰、跳脫 JSON、雙層跳脫、加引號值與常見金鑰形狀；設定頁背景輪詢不會覆寫正在編輯或剛儲存的欄位。
- **平台與生活流程修正。** 儲存競態、YouTube 僅 API key 自檢與配額扣減、Meta 權杖更新錯誤分類、窗台寫入足跡與日記錯誤顯示、跨午夜安靜時段顯示、候選清除、睡眠中切換本機模型、已關閉煞車時儲存其他設定、預算記帳 fail-open 安全錯誤紀錄等皆已修正並有回歸測試。
- **表達豐富化安全與文件一致性。** 記憶匯入拒絕危機句與未知類型、同步合法衰減設定；貼圖 SafetyGate 涵蓋所有送出分支並在紀錄保留 `stickerId`；貼圖掃描套用 2 MB 與 100 張上限；HTTP 請求內文一般上限 64 KB，記憶匯入與貼圖上傳例外 8 MB；生活閉環 tick 進行中拒絕切換實例；稱呼同值儲存不重置回顧計時；`/api/memory/pin` 的 `pinned` 只接受 boolean；隨筆 prune、`snapshot()` 最近 50 筆、共用 `persona.local.json`、衰減設定範圍與貼圖不隨平台帶圖等行為已寫入文件。
- **生活狀態重載與衰減設定容錯。** 重開載入 `state.json` 時，生活記憶中經本地危機規則判定為 `crisis` 的條目逐筆丟棄並記一筆不含原句的安全錯誤紀錄，其餘記憶、窗台與生活設定照常保留；匯入仍拒絕危機句且不覆蓋現有記憶。載入不合法或衝突的衰減設定時只 salvage 衰減欄位（不合法欄位保留預設、`decayMinWeight` 高於 `pinWeight` 時夾為 `pinWeight`）並記安全錯誤紀錄，不重置其他生活設定。帶貼圖草稿送出後清除 `pendingMeta`，送出的紀錄與底層 write journal 都保留 `stickerId`。
- **啟動器不再以固定時間上限中斷檢查。** 安裝啟動器的本機與官方全套檢查取消固定牆鐘逾時，慢電腦也能跑到完成；使用者可隨時按 Ctrl+C 停止。Windows 文件資料夾查詢與重開完整性檢查也不再設固定逾時；官方檔案下載的逾時只涵蓋連線與回應標頭，慢速下載內容不會被中斷。
- **啟動器檢查失敗訊息分流。** 啟動器會依原因給不同白話訊息：找不到或無法執行 Node.js、輸出被截斷（不是測試失敗）、被時間上限中止（不是 Node.js 的問題）、檢查被中斷（例如按到 Ctrl+C）、或檢查沒有通過（請看上方標示 ✖ 的失敗那幾行；若是測試失敗，記下第一個失敗的測試名稱）；不再把測試未通過誤導成要重裝 Node.js。
- **文件與工具。** README 維持繁中與英文雙語；新增 `docs/expression.md`、`docs/budget.md`、`docs/wellbeing.md`、`docs/error-exits.md`；同步 `SECURITY.md`、`docs/host/state-contract.md`、`docs/write/platform-writes.md`、安裝指南與人設文件；狀態文件只保留目前版本現況、自動化測試狀態與待驗證項目，不列內部協作細節與逐次驗證流水帳。`scripts/secret-scan.mjs` 只掃描本機檔案、不輸出值；`SHA256SUMS` 納入完整性檢查，文字檔只做換行正規化（`.bat`／`.ps1` 轉 CRLF、其餘轉 LF，不補尾換行），二進位圖片（`.webp`／`.png`／`.jpg`／`.jpeg`／`.gif`／`.ico`）使用原始位元組雜湊，所有項目都可由 `sha256sum -c` 驗證，`.gitattributes` 將圖片標記為 `binary`。

### 已知限制
- Windows／macOS 原生雙擊、SmartScreen、Gatekeeper、PowerShell 簽章提示與檔案總管互動尚未真機驗證；啟動流程目前只有模擬測試。
- 真實平台憑據、真實帳單、真實 OAuth／refresh、Meta 權限與 App Review、真實模型連線與服務商實際 usage 皆以 mock 驗證，尚未以真實憑據實測；發文「實際」費用目前是本機帳本估算。
- 心理危機規則是本地固定規則，不是臨床評估，無法覆蓋所有同義等價寫法、隱喻、反諷、婉轉暗示或複雜語境；有些間接表達可能落在 `none`，有些誇張說法可能落在 `elevated`。
- 圖片網址檢查只對初始網址做 canonical 化與 DNS 最佳努力檢查，平台稍後抓取時的 DNS rebinding 或 HTTP redirect 無法在本地完全防止。
- 靜態掃描是零依賴 tokenizer 與資料流啟發式分析，不是完整 JavaScript 解譯器；等價寫法可能未覆蓋，安全運算式可能保守誤報。
- Linux 自動解壓需要 `curl`、`sha256sum` 與 `tar`；不支援的處理器架構需透過發行版圖形化軟體管理器安裝 Node.js。

## 0.2.0 — public release

The companion grows from a read-only core into the full companion loop:
discover, decide, and — only under explicit host opt-in — post, reply,
comment, and like through official platform APIs.

### Added

- **Opt-in platform writes** (`config.write.enabled`, mode `pending` or
  `auto`). Default remains read-only. Once the host opts in there is no
  per-action approval wall: `pending` holds each draft for host
  confirmation, `auto` dispatches on submit.
  - X: post, reply, like. Writes reserve against the existing daily USD
    budget at estimated per-write costs (`config.x.writeCostsUsd`).
    X stays disabled by default and still requires a positive budget;
    likes require the API-verified identity.
  - Meta: Facebook Page post, Instagram Business/Creator post
    (container + publish, image required), Threads text post
    (container + publish). Personal accounts remain unsupported.
  - YouTube: comment, comment reply, like, via OAuth access token,
    charged to the existing quota ledger at official quota-table
    estimates (50 units each; estimates, not measured).
- **Write journal** with `pending` / `dispatching` / `sent` / `failed` /
  `unknown` / `discarded` records, persisted in companion state when
  `stateDir` is set. Uncertain outcomes (timeout, network error, 5xx,
  unreadable response, crash mid-dispatch) become `unknown` and are
  never auto-retried; only the host resolves them. Dry-run previews and
  read-back verification (`verify`) are built in.
- **Controlled write transport**: POST/PUT/DELETE only inside the
  adapters, under the same exact-host allowlist, userinfo/non-standard
  port rejection, header whitelist, request-body size limit, timeout,
  and response-size limit as reads. The public `fetchJson` helper stays
  GET-only. Every outbound text passes the SafetyGate.
- **Persona templates** (`docs/persona/`): personality, schedule,
  speaking style, interests, boundaries; validated and deep-frozen by
  `validatePersona()` / `loadPersonaJson()`, all text SafetyGate-checked.
- **Discovery pipeline**: injected read-only sources → persona taste
  scoring (interest match, recency, popularity, mood) → dedupe (id and
  normalized title, across runs) → avoid-topic filter → share-desire
  threshold. Seen history persists in companion state.
- **Risk circuit breakers** per platform (YouTube / X / Meta): repeated
  429/403/5xx opens the breaker for a cooldown (Retry-After honored),
  then a single half-open probe decides recovery; the host may reset
  explicitly. While open, reads are refused and auto writes degrade to
  pending drafts. Breaker state persists across restarts.

### Changed

- Config: `readOnly` / `allowWrite` / `write.enabled` are one opt-in and
  must agree; new `write`, `circuitBreaker`, `discovery`, and
  `x.writeCostsUsd` sections. 0.1.0-shaped configs and state files still
  load (new fields default).
- SafetyGate: host write opt-in is the authorization; a caller-supplied
  approval object can no longer substitute for it.
- Governance rules updated for the public release
  (`docs/governance/current-plugin-rules.md`). The 2235 Civilization
  Charter remains a future foundation document and does not govern this
  plugin.

### Boundaries unchanged

- Official APIs only: no scraping, no browser-cookie or session reuse.
- Exact-host allowlist, deep-frozen config, credentials never on disk
  (quota ledgers keyed by SHA-256 fingerprints only), monotonic quota
  date guards, zero runtime dependencies, no telemetry.
- Real-credential behavior is **not yet measured**: all write paths are
  verified against mocks. Cost/quota figures are documented estimates.

## 0.1.0 — read-only MVP + host layer

- Schedule, source-backed memory, dual diaries, mood, share desire,
  SafetyGate; YouTube/X/Meta official-API read adapters with quota
  ledgers; model provider abstraction; exact-host allowlist with
  GET-only public transport; deep-frozen config.
- Host integration: atomic state persistence, cross-process quota
  ledgers with file locking, schedule host.
