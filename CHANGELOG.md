# Changelog

## Unreleased
- **依兩份獨立審查對 a7eece8 之建議修正（窗台寫入足跡錯誤回歸阻擋與 6 項非阻擋）：** 本地 commit、未 push、未跑 CI，等待複查。
  - **阻擋：窗台寫入足跡失敗紀錄恢復分類、建議與提醒：** `renderWindowsill` 寫入足跡改讀 `entry.errorCategory || entry.error`（舊 payload 的 `error` 僅作 fallback），不再只讀非枚舉 `entry.error`；序列化後的 failed／unknown 寫入仍顯示共用錯誤分類白話、下一步建議與逐字固定提醒，sent／pending 不顯示錯誤區塊。以實際 `LocalCompanionHost` 產生 X 發文失敗／結果不明／已送出／待確認草稿，經 `JSON.parse(JSON.stringify(host.windowsillDay(...)))` 後渲染的回歸測試覆蓋，並保留舊窗台 `readError` 讀取相容。
  - **非阻擋 1（舊 setup 系統訊息建議）：** `renderMessages` 對舊版 setup 系統訊息（缺分類或分類為「其他問題」）改用設定建議 `errorDisplayText('config')`，已帶明確分類（如憑據錯誤）的 setup 訊息仍保留該分類；舊 setup 訊息重啟正規化後渲染有回歸測試。
  - **非阻擋 2（自檢安全前綴）：** `src/self-test.mjs` 結果新增安全的 `prefix` 欄位（失敗時經 `safeDetail` 遮罩），自檢失敗 UI 保留平台安全前綴；X 無預算自檢顯示「X 每日預算需大於 0 才能自檢（只讀取 users/me，費用上限 US$0.010）」、分類、建議、逐字提醒與接在提醒後的費用說明，有實際宿主自檢與 UI 回歸測試。
  - **非阻擋 3（模型錯誤時間）：** `#buildCompanion` 重建 companion 時，若模型錯誤的分類、顯示文字與平台相同，沿用先前的 `errorAt`；改無關設定（如 `writeMode: 'pending'`）不再重置錯誤時間，N3 測試已補。
  - **非阻擋 4（舊日記遷移測試）：** 補測試覆蓋舊自由文字「平台發文結果不明」「平台發文失敗」「平台同步失敗（x，其他問題）」「平台同步失敗：raw」載入後轉四欄、raw 不落地，正常 `{at, kind, text}` 日記保留。
  - **非阻擋 5（讀取失敗項目四欄）：** `#readFailureItem` 移除可枚舉的 `readError`／`readErrorAt`／`readErrorSurface`，只留 `errorCategory`／`errorAt`／`errorPlatform`／`errorSurface`；`src/life.mjs` `#normalizeItem` 相容讀取 `errorCategory`（仍接受舊 `readError`），並補 life 與宿主讀取失敗回歸測試。
  - **非阻擋 6（normalize 清理舊欄位）：** normalize windowsill 時一併刪除 `readErrorPlatform`，舊資料不殘留該欄位；既有舊窗台測試 fixture 加入 `readErrorPlatform` 並斷言輸出與狀態不含該欄位。
  - **回歸測試：** 新增 5 項 `test/local-host.test.mjs` 測試（序列化窗台寫入錯誤、舊 setup 聊天紀錄重啟渲染、舊日記遷移、X 無預算自檢 UI、宿主讀取失敗四欄）並擴充 N3、舊窗台測試、`test/life.test.mjs` 與 `test/adapters.test.mjs` 斷言。既有測試全過。
  - **驗證：** `npm run check` **306/306 通過**、secret 掃描 0、`verify-integrity` 72 個檔案通過、`git diff --check`、`local-host --check`／`--smoke` 通過；仍以 mock 測試，未使用真實憑據／帳單，未真機驗證 Windows／macOS 雙擊，CI 三平台與雙複核尚未執行。
- **依寶兒 2026-12-28 12:55 規格之修正（B1 宿主日記失敗條目四欄、B2 設定頁結果不明草稿改共用格式，並一併處理 N1–N5 與完工驗收 a–g）：** 本地 commit、未 push、未跑 CI，等待複查。
  - **B1 宿主日記失敗條目改四欄：** `state.diary` 的失敗／結果不明／同步失敗條目改只存正規四欄 `errorCategory`／`errorAt`／`errorPlatform`／`errorSurface`，不再寫自由文字摘要；`confirmDraft` 的結果不明、自動同步的 failed／unknown 與同步例外都改走 `#appendErrorDiary`。正常日記維持 `{at, kind, text}`；舊自由文字日記在載入時正規化為四欄（舊文字歸「其他問題」），缺發生畫面時補安全標籤。
  - **B2 設定頁草稿錯誤改共用格式：** `renderDrafts` 對帶錯誤欄位的待確認草稿顯示共用錯誤區塊（前綴「草稿尚未送出」），對結果不明草稿顯示共用錯誤區塊（前綴「結果不明」），都含分類白話、下一步建議與逐字固定提醒，不顯示平台原文；結果不明草稿仍保留草稿文字與「永不自動重發，請先到平台人工核對」。`#draftView` 回傳正規四欄並以非枚舉 `.error` getter 相容舊讀取。
  - **N5 本機紀錄只序列化四欄：** journal、窗台讀取失敗紀錄與日記錯誤條目序列化 JSON 只輸出 `errorCategory`／`errorAt`／`errorPlatform`／`errorSurface`；舊呼叫端透過非枚舉 `error`（journal）與 `readError`／`readErrorAt`／`readErrorSurface`（窗台）getter 仍可讀取分類，getter 不落地。舊格式紀錄載入時遷移為正規四欄；同步 `SECURITY.md`、`docs/host/state-contract.md`、`docs/write/platform-writes.md` 的欄位事實（不改文本風格）。
  - **N1–N4 與 a–g：** 自檢失敗訊息與 UI 結果改走共用 `errorDisplayText`／`formatErrorText`，`costNote` 固定接在提醒之後（N1、a）；自檢成功不再重複「連線成功」前綴（d）；人設載入警告不再輸出 parser 原文（N2）；模型錯誤的 `errorAt` 固定為首次發生時間，後續 snapshot 不變（N3）；舊版 setup／blocked 聊天系統訊息 fallback 對齊設定建議、涵蓋「尚未設定模型」並走共用格式（N4、f）；移除未用 `safeCategoryText()`（c）；補固定提醒字面字串測試，驗證開頭為 U+26A0 U+FE0F、結尾「已遺忘。」（e）；pending 草稿錯誤顯示已含在 B2（g）。
  - **回歸測試：** 新增 7 項 `test/local-host.test.mjs` 測試（B1 日記四欄；B2 設定頁待確認／結果不明共用格式；N1 自檢順序與成功前綴；N2 人設警告；N3 錯誤時間固定；N4 舊聊天系統訊息；N5 journal／窗台序列化四欄與舊讀取相容）及 1 項 `test/adapters.test.mjs` 固定提醒字面測試。既有測試全過。
  - **驗證：** `npm run check` **301/301 通過**、secret 掃描 0、`verify-integrity` 72 個檔案通過、`git diff --check`、`local-host --check`／`--smoke` 通過；仍以 mock 測試，未使用真實憑據／帳單，未真機驗證 Windows／macOS 雙擊，CI 三平台與雙複核尚未執行。
- **依寶兒 2026-12-28 11:51 規格之修正（聊天／叫醒錯誤通知、聊天紀錄系統錯誤、四欄紀錄與共用錯誤輸出）：** 本地 commit、未 push、未跑 CI，等待複查。
  - **共用錯誤模組：** 所有錯誤顯示都由 `src/safe-errors.mjs` 同一套輸出：五類白話標題（憑據錯誤／權限不足／額度用完／網路問題／其他問題）、下一步建議與逐字固定提醒 `⚠️該訊息可能有你的密鑰，如果你要截圖或分享，請先確認會自行遮住以及勿公開散布，另外我是不會記住這訊息，已遺忘。`。模組新增固定六個「發生畫面」純文字標籤 `ERROR_SURFACES`：自檢、窗台、設定、聊天、叫醒、聊天紀錄；並提供 `formatErrorText`、`createErrorRecord`、`normalizeErrorRecord`、`errorNotice` 共用格式化與四欄紀錄。自檢結果、窗台、設定、聊天／叫醒錯誤通知、聊天紀錄系統錯誤與 HTTP 錯誤 payload 都走同一套輸出，不各畫面自寫一份。
  - **聊天／叫醒錯誤通知：** `/api/chat`、`/api/wake` 的模型未準備、模型呼叫失敗、模型回覆被安全閘門阻擋、叫醒探測失敗與訊息含密鑰被擋下等失敗通知，改為分類白話＋下一步建議＋固定提醒，不顯示平台或模型原始錯誤內容；伺服器以 `noticeKind` 區分錯誤與資訊，UI 改用共用 `showNotice` 顯示。睡眠中提示、安靜時段更新、喚醒成功等正常資訊不附提醒；正常聊天回覆、主動聯繫、分享留言與醒來報平安不改內容、不附提醒。
  - **聊天紀錄系統錯誤：** setup／blocked 系統訊息不再顯示或保存原文，改存四欄且 `text` 為空；`renderMessages` 對含錯誤欄位的系統訊息與舊版 setup／blocked 訊息套用共用模組顯示分類、建議與提醒，正常聊天訊息維持原文。
  - **本機紀錄改四欄：** journal、writes 紀錄、host state 的系統錯誤訊息、聊天紀錄系統錯誤與窗台讀取失敗紀錄只存分類、時間、平台、發生畫面四欄（`errorCategory`／`errorAt`／`errorPlatform`／`errorSurface`；journal 沿用 `error` 欄位存分類，窗台讀取失敗另有 `readError`／`readErrorAt`／`readErrorSurface`），不存平台或模型原始訊息；舊紀錄載入時補齊四欄並把舊自由文字正規化為「其他問題」。使用者輸入以「模型還沒準備好：」等字樣開頭不再被改寫（只正規化系統訊息）。
  - **回歸測試：** 新增 6 項 `test/local-host.test.mjs` 測試，覆蓋聊天與叫醒模型失敗通知含分類、建議與逐字提醒且無原始錯誤；setup／blocked 聊天紀錄四欄系統訊息；正常聊天、醒來報平安與睡眠提示不含提醒；舊窗台讀取失敗正規化成四欄安全標籤；UI 聊天／叫醒共用格式與正常回覆無提醒；UI 聊天紀錄系統錯誤走共用格式且無原始錯誤。既有測試全過。
  - **驗證：** `npm run check` **293/293 通過**、secret 掃描 0、`verify-integrity` 72 個檔案通過、`git diff --check`、`local-host --check`／`--smoke` 通過；仍以 mock 測試，未使用真實憑據／帳單，未真機驗證 Windows／macOS 雙擊。
- **依寶兒 2026-12-28 10:44 決定之修正（取代第四輪掃描修正）：** 本地 commit、未 push、未跑 CI，等待複查。
  - **使用者錯誤畫面不再回顯平台原文：** 新增 `src/safe-errors.mjs` 共用固定提醒、五類白話標題（憑據錯誤／權限不足／額度用完／網路問題／其他問題）、下一步建議與分類器；自檢結果、窗台足跡與設定頁的錯誤只顯示分類白話、下一步建議與固定提醒 `⚠️該訊息可能有你的密鑰，如果你要截圖或分享，請先確認會自行遮住以及勿公開散布，另外我是不會記住這訊息，已遺忘。`，不顯示平台原始錯誤訊息。自檢成功仍顯示連線成功，X 自檢 US$0.010 上限、費用透明、憑據／權限／額度／網路／其他分類與既有七項功能全部保留。
  - **本機紀錄只存分類、時間與平台：** `src/self-test.mjs` 移除平台原始 `detail`；`src/writes.mjs`、`src/local-host.mjs` 的 journal、writes 紀錄、狀態檔、local-host 日記與窗台失敗紀錄只存分類標題，不存平台原始訊息；舊的自由文字錯誤在載入或更新時正規化為「其他問題」。`src/local-host-ui.mjs` 的 HTTP 錯誤與畫面只使用固定分類與固定建議。
  - **遮罩不弱化、不新增形狀掃描：** 保留 `3343df8` 既有遮罩規則，並以 `d15b54c` 既有規則作為尾端字面反斜線的 fallback；不新增形狀規則，既有遮罩不低於先前版本。
  - **回歸測試：** 更新既有測試並新增 5 項 `test/local-host.test.mjs` 回歸測試，覆蓋自檢結果、窗台足跡、設定頁錯誤畫面、HTTP 錯誤 payload 與 journal／窗台／狀態檔都不含平台原始訊息，且五類白話、下一步建議與固定提醒都在；保留路徑保真、`proxy-x-api-key`、`x-request-id` 與 `Invalid API key` 不誤遮等既有行為。
  - **驗證：** `npm run check` **287/287 通過**、secret 掃描 0、`verify-integrity` 72 個檔案通過、`git diff --check`、`local-host --check`／`--smoke` 通過；仍以 mock 測試，未使用真實憑據／帳單，未真機驗證 Windows／macOS 雙擊。
- **依寶兒同意之第三輪修正（完工驗收對 `d15b54c` 的遮罩阻擋 B1：雙層跳脫殘留後綴）：** 本地 commit、未 push、未跑 CI，等待複查。
  - **結尾引號反斜線數量一致：** `REDACT_ESCAPED_JSON_KEY_VALUE` 的結尾引號改用捕獲群組後向引用並在頭尾加上 `(?<!\\)`，要求結尾與開頭具有相同反斜線數量、不從反斜線串中間匹配；`{\"refresh_token\":\"abc\\\",def\"}`、`{\"refresh_token\":\"abc\\\"}def\"}`、`{\"refresh_token\":\"abc\\\"]def\"}` 均完整遮成 `[redacted]`，不再留下 `,def`／`def` 後綴。替換回呼以開頭引號重建結尾引號（後向引用保證兩者相同）。未恢復全域 unescape，其他已通過行為未改動。
  - **回歸測試：** `test/adapters.test.mjs` 新增上述三種雙層跳脫案例（直接呼叫 `redactSecrets()` 不傳設定憑據，並經 `selfTestPlatform()`），另以 `selfTestPlatform()` 傳入憑據 `abc",def` 驗證雙層跳脫錯誤不外洩 `def`；確認 `{\"refresh_token\":\"abc,def\",\"user\":\"bob\"}` 保留後方 user 欄位，並保留既有逗號／大括號／方括號／單引號、`{"refresh_token":"abc\"def"}`、`refresh_token='abc\'def'`、`password=abc,def`、`password=(abc,def)`、`proxy-x-api-key`、`x-request-id`、`Invalid API key` 不誤遮、路徑保真與既有 282 項全部測試。
  - **驗證：** `npm run check` **282/282 通過**、secret 掃描 0、`verify-integrity` 71 個檔案通過、`git diff --check`、`local-host --check`／`--smoke` 通過；仍以 mock 測試，未使用真實憑據／帳單，未真機驗證 Windows／macOS 雙擊。
- **複核阻擋 B1 修正（漏洞審查對 `69dce9f` 的遮罩問題第 2 輪／最後一輪自我修復）：** 本地 commit、未 push、未跑 CI，等待複查。
  - **跳脫 JSON 與引號值遮罩：** `REDACT_ESCAPED_JSON_KEY_VALUE` 的值部分改為可容納逗號、大括號、方括號、單引號與 `\\.` 跳脫對，保留結尾引號與 `,`／`}`／`]`／行尾邊界；`{"refresh_token":"abc\"def"}` 不再留下 `def"` 後綴。`REDACT_KEY_VALUE` 的雙／單引號值支援 `\\.` 跳脫（如 `refresh_token='abc\'def'`），未加引號值放寬至非空白與非 `&` 字元以涵蓋逗號、括號等；不恢復全域 unescape，路徑反斜線保真不變。`redactSecrets()` 另加入憑據的單引號跳脫形式（`\'`）。
  - **回歸測試：** `test/adapters.test.mjs` 直接呼叫 `redactSecrets()`（不傳設定憑據）並經 `selfTestPlatform()` 驗證：`{\"refresh_token\":\"abc,def\"}`、`abc}def`、`abc]def`、`abc'def`、`{"refresh_token":"abc\"def"}`、`refresh_token='abc\'def'`、`password=abc,def`、`password=(abc,def)` 均遮成 `[redacted]` 且不外洩後綴；保留 `proxy-x-api-key` 遮罩、`x-request-id` 與一般文字 `Invalid API key` 不誤遮、路徑反斜線保真，以及既有 281 項全部測試。
  - **驗證：** `npm run check` **282/282 通過**、secret 掃描 0、`verify-integrity` 71 個檔案通過、`git diff --check`、`local-host --check`／`--smoke` 通過；仍以 mock 測試，未使用真實憑據／帳單，未真機驗證 Windows／macOS 雙擊。
- **複核阻擋與非阻擋修正（兩份獨立複核對 `06a892d` 的 1 阻擋 N1 與非阻擋 A–C）：** 本地 commit、未 push、未跑 CI，等待複查。
  - **阻擋 N1 儲存期間的背景輪詢：** 儲存成功改以處理當下的全域 `stateRequestSequence` 設 `stateResponseFloor`（不再只用儲存回應自身序號），儲存請求 pending 期間才開始的 `/api/state` 輪詢會被擋下；儲存回應之後才開始的輪詢仍可更新。補 click-level 回歸測試：儲存 pending → 啟動輪詢 → 先 resolve 儲存（23:30）→ 再 resolve 舊輪詢（22:30）欄位維持 23:30、dirty 清除；以及儲存後新輪詢可更新欄位。
  - **非阻擋 A 跳脫 JSON 憑據：** `redactSecrets()` 在精確替換前加入憑據的 JSON-escaped 形式（含雙引號與反斜線、單層與雙層跳脫），並以專門的跳脫 JSON 鍵值規則遮罩，含引號的憑據不再留下後綴；補回歸測試。
  - **非阻擋 B 舊 quiet-hours-updated 訊息：** 只有本次聊天動作（`chat: true`）且回應序號晚於儲存 floor、為目前最新渲染序號時，才允許聊天安靜時段更新繞過已確認值保護；儲存後才到的舊聊天快照即使最後一筆是舊 `quiet-hours-updated` 也不會覆寫已儲存欄位。補回歸測試。
  - **非阻擋 C 遮罩保真度：** 不再全域正規化一般文字的 `\"`／`\'`，只針對跳脫 JSON 鍵值片段處理，路徑中的反斜線保留；金鑰前綴允許連字號組合（如 `proxy-x-api-key`）。補路徑保真與 `proxy-x-api-key` 回歸測試，同步更新 `SECURITY.md`、`docs/write/platform-writes.md` 中英說明。
  - **驗證：** `npm run check` **281/281 通過**、secret 掃描 0、`verify-integrity` 71 個檔案通過、`git diff --check`、`local-host --check`／`--smoke` 通過；仍以 mock 測試，未使用真實憑據／帳單，未真機驗證 Windows／macOS 雙擊。
- **複核非阻擋修正（兩份獨立複核對 `2413d11` 的 4 項非阻擋）：** 本地 commit、未 push、未跑 CI，等待複查。
  - **X OAuth refresh 派送前失敗不記費：** `XAdapter` 在 `!dispatched` 時一律取消 reservation 並標記 `notDispatched`（含 OAuth refresh 的 HTTP 401／400 與 timeout）；`WriteService` 將此類錯誤記為 `failed`、`actualUsage.amount` 為 0、來源 `not-dispatched`，`spentUsd`／`reservedUsd` 皆為 0；真正送出後的 HTTP 500／timeout 仍照常記費。補 adapter 與 journal 回歸測試（含無外洩斷言）。
  - **儲存 floor 只套用背景輪詢：** `stateResponseFloor` 只用於 `/api/state` 背景輪詢，儲存成功改用儲存回應自身序號；聊天、自檢等使用者動作回應一定渲染。另以已確認安靜時段值避免儲存期間的聊天舊狀態覆寫已儲存欄位；補 click-level「儲存中送出聊天、儲存先回應、聊天後回應」回歸測試。
  - **遮罩防禦深度：** `redactSecrets()` 支援反斜線跳脫的 JSON 鍵名（如 `{\"refresh_token\":\"…\"}`）與 `x-api-key`／`x-goog-api-key` 等標頭，一般文字如 `x-request-id` 不誤遮；同步更新 `SECURITY.md`、`docs/write/platform-writes.md` 中英說明與回歸測試。
  - **persona 文件欄位 id：** `docs/persona/README.md` 中英口味表後 6 列改為實際 `life-taste-response-*` HTML id（核心鍵欄維持 `responseMoodDelta.*`／`responseTopicDelta.*`），其餘列已核對一致。
  - **驗證：** `npm run check` **279/279 通過**、secret 掃描 0、`verify-integrity` 71 個檔案通過、`git diff --check`、`local-host --check`／`--smoke` 通過；仍以 mock 測試，未使用真實憑據／帳單，未真機驗證 Windows／macOS 雙擊。
- **第 1 輪自我修復（獨立審查 `85f0aa0` 的 2 阻擋與非阻擋）：** 本地 commit、未 push、未跑 CI，等待複查。
  - **阻擋 1 自檢遮罩：** `redactSecrets()` 新增於 `src/allowlist.mjs`，`selfTestPlatform()` 會把設定中的實際憑據值（含 URL-encoded 形式）、Bearer／Basic 權杖、查詢／鍵名密鑰（`refresh_token`、`id_token`、`password`、`client_secret`、JSON 引號、`%3D` 等）與常見金鑰形狀遮罩為 `[redacted]`，一般錯誤如 `Invalid API key` 不誤遮；`SECURITY.md`、`docs/write/platform-writes.md` 同步說明設定憑據值也會遮罩。
  - **阻擋 2 YouTube API key 自檢與配額：** `YouTubeAdapter.hasOAuth` 與 `checkPublicRead()`（`videos.list` 公開影片 1 unit）讓只有 API key 的自檢真正測試 key 且不再回報設定不完整；`#get()` 改在憑據解析完成、實際送出前才扣配額，設定／OAuth 失敗不扣 units；X OAuth refresh 在派送前的非傳輸錯誤會取消 reservation，不再扣款；補上 mock 回歸測試與文件（`docs/write/platform-writes.md`、`INSTALL-ME-FIRST_zh-TW.md`）。
  - **非阻擋：** 自檢分類補 Graph code 190 與 OAuth 身分不符（config）並補測試；設定儲存回應加請求序號與 floor，晚到的舊 4 秒背景狀態輪詢不再覆寫剛儲存的安靜時段欄位（含 click-level 競態測試）；`docs/persona/README.md` 中英口味表改為 4 欄並列實際 `life-taste-*` 欄位 id；窗台足跡截斷時顯示「顯示 X / 共 N 筆」；自檢按鈕請求中停用並防重入；OneDrive 商業版資料夾（如 `OneDrive - Company`）在未設定環境變數時仍警告；`docs/write/platform-writes.md` 說明 `auto` 模式無送出前預估畫面；`CHANGELOG.md` 修正 `TASTE_POLICY`／`TasteProfile` 筆誤、`docs/STATUS.md` 加歷史 253/253 階段標記。
  - **驗證：** `npm run check` **277/277 通過**、secret 掃描 0、`verify-integrity` 71 個檔案通過、`git diff --check`、`local-host --check`／`--smoke` 通過；仍以 mock 測試，未使用真實憑據／帳單，未真機驗證 Windows／macOS 雙擊。
- **地基缺口補強（真實憑據實測準備、安裝驗證、文件小債）：** 在 `review/installer` 以 `c0562a5` 為基準完成寶兒 2026-12-28 03:12 交辦的七項，本地 commit、未 push、未跑 CI，等待獨立審查。
  - **平台連線自檢：** 新增 `src/self-test.mjs` 與設定頁「連線自檢（不發文）」三顆按鈕（YouTube／X／Meta），只讀取基本資料，不發文、不建立留言或按讚、不寫入 journal；結果分連線成功、憑據錯誤、額度用完、權限不足、網路問題、設定不完整、其他。X 自檢讀 `GET /2/users/me`、費用上限 US$0.010 且占用 X 每日預算（預算需大於 0）；YouTube 有 OAuth 時讀授權頻道、只有 API key 時讀公開影片（兩者都不發文，各 1 配額單位）；Meta 依已填帳號 ID。平台錯誤摘要只取安全欄位、遮罩 Bearer／Basic 與查詢密鑰並截短。全部 mock，未使用真實憑據。
  - **發文帳單透明：** write journal 分開保存送出前 `costEstimate` 與送出後 `actualUsage`（來源 `not-dispatched`／`local-ledger`／`platform-not-reported`／`unknown`），舊狀態相容；草稿與窗台足跡分開顯示「費用：預估 …｜實際 …（來源）」，不混寫；X／YouTube 的實際是本機帳本估算，Meta 無本機帳本；未以真實帳單實測。
  - **安裝驗證強化：** `scripts/first-run.mjs` 新增 OneDrive／iCloud 同步範圍警告、寫入權限不足白話訊息，安裝路徑支援含空格與中文使用者名稱；新增 Windows／macOS 啟動流程模擬測試（空格、中文、同步資料夾、權限不足）。安裝指南新增 SmartScreen 與 Gatekeeper 白話引導與文字示意（非真機截圖）；未真機驗證標示不變。
  - **儲存往返覆蓋修復：** `src/local-host-ui.mjs` 所有設定欄位追蹤編輯／未儲存 dirty 與送出快照，快速連改以最後一次修改為準，舊回應不覆蓋正在編輯或已修改欄位，儲存成功才清除未保留欄位；含回歸測試。
  - **文件小債清理：** 安裝指南明文列舉分享六步；`docs/persona/README.md` 新增 17 個口味權重中英對照表、可調 API 與設定頁欄位，`src/life.mjs` 的 `TASTE_POLICY`／`TasteProfile` 與設定頁可調；persona 文件「打錯字會大聲失敗」改為白話（欄位名稱打錯會直接報錯，不會默默忽略）；安裝指南的歷次驗證長紀錄移至 `docs/STATUS.md`；README、SECURITY、state-contract、platform-writes 同步更新。
  - **安全不弱化：** 金鑰不輸出、完整性與簽章、SSRF 防護、憲章與三處拆分邊界維持不變；secret 掃描 0。
  - **測試與文件：** 新增／擴充 `test/adapters.test.mjs`、`test/writes.test.mjs`、`test/life.test.mjs`、`test/local-host.test.mjs`、`test/supply-chain.test.mjs` 與自檢／費用／口味／儲存競態回歸測試；完整 `npm run check` 277/277 通過、secret 掃描 0、`verify-integrity` 71 檔案通過；文件維持中英雙語、狀態類內容只放 `docs/STATUS.md`；`SHA256SUMS` 重新產生。
- **第二級推送與三平台 CI（6b8c9ba）：** `review/installer` 的 `6b8c9ba` 已推送，CI run 52130777169 Ubuntu、Windows、macOS 三個 job 全部通過（整體 conclusion success）；`main` 的 `bb417bf` CI run 52044538316 三平台全部通過。README（中英雙語）、`INSTALL-ME-FIRST_zh-TW.md` 狀態段落同步更新，`SHA256SUMS` 重新產生。先前各筆「本地 commit、未 push、未跑 CI」為當時狀態，現由本筆覆蓋。
- **獨立審查對 `7e8c09d` 的 R1 修正（設定欄位同步、註解與窗台跨午夜顯示）：**
  - R1：`syncQuietHoursFields()` 現在會跳過正在編輯或已修改但尚未儲存的安靜時段欄位；`#life-proactive-quiet-start`／`#life-proactive-quiet-end` 的 `input`／`change` 事件會標記 dirty，4 秒背景 refresh 與聊天回應不再覆寫非焦點但已編輯的欄位；伺服器值等於目前輸入值或設定儲存成功時才清除 dirty，儲存成功會接受伺服器新值，未編輯欄位在聊天直接寫入後仍會更新。
  - 非阻擋：`src/quiet-hours.mjs` 頂部註解同步為「有安靜時段或更改線索才回問；裸時間範圍走一般聊天」；窗台安靜時段提示跨午夜時顯示「隔天」（例如「目前安靜時段：22:30–隔天07:30」），同日區間維持原格式。
  - 回歸測試補在既有測試區塊（`test/quiet-hours.test.mjs` 11、`test/local-host.test.mjs` 53、`test/life.test.mjs` 31，共 253/253）：以 DOM stub 執行頁面 script，驗證 start 已改 23:00、焦點在 end、伺服器仍 22:30 時同步後 start 仍為 23:00；儲存成功後接受伺服器新值並清除 dirty；未編輯欄位在聊天直接寫入後會更新；窗台跨午夜顯示「隔天」。README（中英雙語）、`INSTALL-ME-FIRST_zh-TW.md`、`CHANGELOG.md` 與 `SHA256SUMS`（69 files）同步更新。`npm run check` 253/253、secret 掃描 0、`verify-integrity` 69 files、`local-host --check`／`--smoke` 與 `git diff --check` 通過；本地 commit 於 `review/installer`，未 push、未跑 CI。
- **獨立審查對 `683ac92` 的修正（B1–B3、N2、N3）：**
  - B1：`windowsillDay()` 回傳 `quietHours: { start, end, timezone }`，`GET /api/windowsill` 帶出目前安靜時段；窗台足跡新增 `#windowsill-quiet-hours` 顯示「目前安靜時段：…（時區：…）」，聊天寫入或設定修改後同步更新。
  - B2：`renderState()` 每次收到狀態都會同步設定畫面的 `life-proactive-quiet-start`／`life-proactive-quiet-end` 兩個安靜時段欄位（正在編輯或已修改但尚未儲存的欄位暫不覆寫），聊天直接寫入後不再顯示舊值。
  - B3：`chat()` 在安全閘門擋下訊息與睡眠分支早退前都會清除 `pendingQuietHours`，並以共用 helper 統一清除，候選不跨安全閘門或睡眠訊息保留。
  - N2：明確同意只容許前後空白與句尾 `。`／`！`／`!`，`可以？`、`好？`、`確定？`、`可以?` 與省略號都回 `clarify`、清候選、不寫入。
  - N3：移除 `TIME_RANGE_CLUE`；單純時間範圍與 `8:00到10:00要開會`、`明天8:00到10:00要開會`、`8:00到10:00要調整開會時間` 等句子回 `none`，照一般聊天回覆；有安靜時段或更改線索的句子才回問。
  - 回歸測試補在既有測試區塊（`test/quiet-hours.test.mjs` 11、`test/local-host.test.mjs` 53、`test/life.test.mjs` 31，共 253/253）；README（中英雙語）、`INSTALL-ME-FIRST_zh-TW.md`、`SECURITY.md`、`docs/host/state-contract.md`、`docs/persona/README.md`、`docs/write/platform-writes.md` 與 `SHA256SUMS`（69 files）同步更新。`npm run check` 253/253、secret 掃描 0、`local-host --check`／`--smoke` 與 `git diff --check` 通過；本地 commit 於 `review/installer`，未 push、未跑 CI。
- **安靜時段驗收邊界調整（依寶兒 22:06／22:24 回信）：**
  - 三種固定句型直接寫入，不先提候選；寫入後回覆新區間與更改方式，新區間與目前相同時回覆不用改，不符固定句型時回問並附三種句型範例且不寫入。
  - 候選存在時只認緊接的下一句「可以」「好」或「確定」（只容許前後空白與句尾的「。」「！」「!」，問號與省略號不算同意），使用者同意才寫入；其他任何回覆（包含「好吧」「嗯」「對」「沒問題」「可以喔」「好啊」等尾詞變體、模糊說法、否定與一般聊天）一律清候選、不寫入。
  - 候選不跨句、不跨重開、不跨主動訊息：一般聊天、重開宿主或穿插主動訊息都會清除候選；宿主狀態檔不保存候選。候選存在時收到新的固定句型，直接以新句型寫入，不保留舊候選。
  - 未認出更改意圖的句子進一般聊天，模型口頭回應不寫入設定；設定畫面與窗台足跡顯示目前安靜時段，使用者可核對實際區間。三種固定句型邊界與深夜優先維持不變。
  - 測試更新為非緊接明確同意不寫入（`test/quiet-hours.test.mjs` 11、`test/local-host.test.mjs` 53、`test/life.test.mjs` 31，共 253/253）；README（中英雙語）、`INSTALL-ME-FIRST_zh-TW.md`、`SECURITY.md`、`docs/host/state-contract.md`、`docs/persona/README.md`、`docs/write/platform-writes.md` 與 `SHA256SUMS`（69 files）同步更新。`npm run check` 253/253、secret 掃描 0、`local-host --check`／`--smoke` 與 `git diff --check` 通過；本地 commit 於 `review/installer`，未 push、未跑 CI。
- **Completion-acceptance and vulnerability-review follow-up on top of `bba54d8` (vague-change question tails, trailing-text boundary, and late-with-thanks replies):**
  - Blocker 1 (no-comma question tails): `VAGUE_CHANGE_END` now accepts question and softener tails including `對嗎`, `對不對`, `可以嗎`, `可不可以`, `行不行`, `行嗎`, `好嗎`, `好不好`, `好嘛`, `如何`, and `怎樣`, so `改晚一點可以嗎`, `改晚一點可以嗎？`, `改晚一點可不可以`, `改晚一點行嗎`, `改晚一點行不行`, `時間晚一點可以嗎`, `時間晚一點可以嗎？`, `時間晚一點行嗎`, `時間晚一點可不可以`, `改延後一點可以嗎`, `改成往後一點可以嗎`, `改晚一點好嗎`, `改晚一點好不好`, `改晚一點可以嗎謝謝`, `改晚一點好嘛`, `改晚一點對嗎`, `改晚一點對不對`, `時間晚一點如何`, and `時間晚一點怎樣` return `unclear`; the host asks for clarification, clears `pendingQuietHours`, and a later `可以` cannot write the old candidate.
  - Blocker 2 (trailing comma/space text): `VAGUE_CHANGE_END` no longer treats any following comma, space, or punctuation as a boundary. After the vague phrase, only particles, question tails, `謝謝`/`感謝` (with optional punctuation or spaces between them) may appear before the sentence end, so `時間晚一點，我晚點回你`, `時間晚一點，我再出門`, `時間晚一點，比較不塞車`, `時間早一點，比較好`, `時段晚一點，再說`, `時間晚一點 我晚點回你`, `時間晚一點！我晚點回你`, `時間晚一點。我晚點回你`, `時間晚一點了，謝謝`, `我時間晚一點再回你`, and `時間晚一點了` return `none`; ordinary chat reaches the model and leaves the pending candidate and settings untouched, while `時間晚一點，可以嗎`, `改晚一點，謝謝`, and `改成往後一點吧` still return `unclear`.
  - Blocker 3 (late-with-thanks replies): `parseQuietHoursReply` adds a narrow `早一點了`/`晚一點了` branch that only applies when trailing thanks is present or a trailing particle follows `了`, and never with a `時間`/`時段` prefix. `晚一點了，謝謝`, `晚一點了，感謝`, `晚一點了謝謝`, `晚一點了啦`, and `晚一點了吧` return `clarify`, clear `pendingQuietHours`, and a later `可以` does not write; `時間晚一點了`, `時間晚一點了，謝謝`, and bare `晚一點了` remain `unknown`.
  - Regression cases added to the existing lists in `test/quiet-hours.test.mjs` (11 tests total) and `test/local-host.test.mjs` (53), including proposal → comma/space ordinary chat → `kind: chat`, preserved candidate and unchanged settings → later `可以` writes the preserved candidate, and proposal → late-with-thanks reply → `quiet-hours-clarify`, cleared candidate, later `可以` does not write; test count remains 253/253. Verification: `SHA256SUMS` regenerated (69 files), `npm run check` with 253/253 tests, secret scan 0 findings, and `local-host --check` / `--smoke` pass locally; committed locally on `review/installer`, not pushed, no CI run.
- **Completion-acceptance follow-up on top of `05c7f93` (sentence boundaries for vague-change clues):**
  - `VAGUE_CHANGE_CLUE` now requires a sentence or punctuation boundary, optionally after particles such as `吧`, `啦`, `啊`, `喔`, `呢`, `嗎`, `好嗎`, or `好不好`, on all of its branches, including the original early/late branch. Positive vague requests such as `時間晚一點`, `時間再晚一點`, `時間晚一點點`, `改成往後一點`, `調整成延後一點`, `改延後`, `改提前`, `改得更早`, `改成更早`, `改成往後`, `改成延後`, `時間晚一點，可以嗎`, and `改成往後一點吧` still return `unclear`; ordinary chat such as `我時間晚一點再回你`, `時間晚一點再回你`, `時間晚一點了`, `時間早一點比較好`, `時段晚一點再說`, `時間晚一點下班`, `時間晚一點點下班`, `時間早一點出門`, `時段晚一點開始`, `改晚一點下班`, `改成早一點下班`, `調整晚一點開始`, `改成往後延`, `改成延後處理`, `改成提前準備`, `改得更早出門`, `改成更早出門`, `時間早一點叫我`, `時段晚一點再訂`, `改成往後延一天`, `改成晚一點見`, `時間晚一點見`, `晚一點點下班`, `改延遲交件`, `改提前下班`, `改往後坐`, `改延後付款`, `改提早出門`, and `改更早起床` returns `none` and leaves `pendingQuietHours` untouched. `parseQuietHoursReply` strips vague-reply particles without stripping `了`, so `時間晚一點了` and `晚一點了` remain `unknown` instead of clearing the candidate.
  - Regression cases added to the existing ordinary-chat lists in `test/quiet-hours.test.mjs` (11 tests total) and `test/local-host.test.mjs` (53), covering both no-pending chat, pending-proposal chat, and a later `可以` that still writes the preserved candidate; test count remains 253/253. Verification: `SHA256SUMS` regenerated (69 files), `npm run check` with 253/253 tests, secret scan 0 findings, and `local-host --check` / `--smoke` pass locally; committed locally on `review/installer`, not pushed, no CI run.
- **Vulnerability-review follow-up on top of `75c0e8a` (vague change/reply variants, polite refusals, and trailing clue words):**
  - B3: `VAGUE_CHANGE_CLUE` now accepts change verbs followed by direction words (`往後`, `延後`, `提前`, `提早`, `延遲`, with or without `一點`/`一些`), repeated degree words before bare `早`/`晚` (`改得更早`, `改成更早`), and `時間`/`時段` prefixes (`時間晚一點`, `時間再晚一點`), while ordinary phrases such as `改晚班` remain unrelated chat. `parseQuietHoursReply` checks every stripped variant, and `QUIET_REPLY_VAGUE` accepts `一點點`, repeated modifiers, optional `時間`/`時段`, and direction words at the end, so `晚一點啦`, `晚一點吧`, `晚一點啊`, `晚一點喔`, `晚一點呢`, `晚一點點`, `早一點點`, `稍微晚一點點`, `稍微再早一點`, and `晚一點啦，謝謝` clarify, clear `pendingQuietHours`, and a later `可以` does not write.
  - B2: `REPLY_REFUSAL` now covers `先不想`, `暫時不用`, `暫且不用`, `暫時不要`, `先不想要`, `暫時不想`, and `暫時不想要`; noun-first refusal branches accept `太多`, `太快`, `太大`, `太過`, `這麼多`, `那麼多`, and `太多太多`. `暫時不用了`, `暫時不用了，謝謝`, `暫且不用了`, `暫時不要了`, `先不想改`, `暫時不想改`, `先不想要`, `暫時不想要`, `這個設定不要改太多`, `這個時間不要改太多`, `安靜時段不要改太多`, `時間不要改太多`, `這個設定先不要改太多`, and `先不用了，謝謝` return `deny`, while `我不要吃這個`, `太早了，我還沒睡`, `電影有點長`, `這個不好`, `不要改天再約`, `不要改密碼`, and `不用設定鬧鐘` remain `unknown`.
  - Non-blocking B1 trailing words: `QUIET_CLUE_SELF_BOUNDARY` also accepts `謝謝你`, `感謝`, `感謝你`, and `一下下`, so `不要打擾我了謝謝你`, `不要打擾我謝謝你`, `不要打擾謝謝你`, `不要打擾我嘛謝謝你`, `不要打擾我一下謝謝你`, `不要打擾我了感謝`, `不要打擾我了感謝你`, `請勿打擾謝謝你`, `勿打擾謝謝你`, and `不要打擾我一下下` get clarification and clear the candidate.
  - Regression cases added to the existing tests in `test/quiet-hours.test.mjs` (11 tests total) and `test/local-host.test.mjs` (53), including proposal → vague reply → `quiet-hours-clarify` → cleared candidate → later `可以` does not write, proposal → polite refusal → `quiet-hours-kept` → later `可以`/`好` do not write, and the new trailing clue phrases; test count remains 253/253. Verification: `SHA256SUMS` regenerated (69 files), `npm run check` with 253/253 tests, secret scan 0 findings, and `local-host --check` / `--smoke` pass locally; committed locally on `review/installer`, not pushed, no CI run.
- **Completion-acceptance follow-up on top of `3d07e65` (quiet-hours clue trailing particles and softeners):**
  - `QUIET_CLUE_SELF_BOUNDARY` now also accepts `嘛`, `囉`, `唷`, `呦`, `耶`, `欸`, `嗎`, `一下`, and `謝謝` before the sentence or punctuation boundary, so `不要打擾我嘛`, `不要吵我嘛`, `不要打擾我囉`, `不要打擾我唷`, `不要打擾我呦`, `不要打擾我耶`, `不要打擾我欸`, `不要打擾我嗎`, `不要打擾我一下`, and `不要打擾我了謝謝` (with or without trailing punctuation) get clarification and clear `pendingQuietHours`; third-person or unrelated uses (`不要打擾他`, `不要打擾她`, `不要打擾別人`, `不要打擾我朋友`, `不要打擾他了`, `請勿打擾模式怎麼關`, `勿打擾貼圖`, `勿擾模式怎麼關`, `免打擾模式怎麼關`, and `靜音模式怎麼關`) remain `none`.
  - Regression cases added to `test/quiet-hours.test.mjs` (11 tests total) and `test/local-host.test.mjs` (53), including proposal → particle clue → `quiet-hours-clarify` → cleared candidate → later `可以` does not write; test count remains 253/253. Verification: `SHA256SUMS` regenerated (69 files), `npm run check` with 253/253 tests, secret scan 0 findings, and `local-host --check` / `--smoke` pass locally; committed locally on `review/installer`, not pushed, no CI run.
- **Completion-acceptance and vulnerability-review follow-up fixes on top of `5786064` (quiet-hours particle boundaries, short and polite refusals, and vague replies):**
  - B1: `QUIET_CLUE` now allows trailing particles and question tags after all `打擾` / `吵` forms, so `不要打擾我了`, `不要打擾我啦`, `別打擾了`, `請勿打擾了`, `勿打擾了`, `不要打擾我啊`, `別打擾我喔`, `不要吵我了`, `不要吵我啦`, `別吵我了`, and `不要吵我好不好` get clarification and clear `pendingQuietHours`; third-person or unrelated uses (`不要打擾他`, `不要打擾她`, `不要打擾別人`, `不要打擾我朋友`, `不要打擾他了`, `請勿打擾模式怎麼關`, `勿打擾貼圖`, `勿擾模式怎麼關`, `免打擾模式怎麼關`, and `靜音模式怎麼關`) remain `none`.
  - B2: `REPLY_REFUSAL` adds `先不`, `暫時不`, and `暫且不`; `REPLY_TIME_OBJECT` includes `設定`, `時段設定`, `時間設定`, and `區間設定`; trailing thanks are stripped for refusals, and trailing particles are stripped one at a time. `算了啦`, `算了吧`, `算了喔`, `算了呀`, `我不要改時間，謝謝`, `這個時間不要改，謝謝`, `不改時間，謝謝`, `不要更改時間，謝謝`, `這個時間別動，謝謝`, `我不要改這個`, `這個不要改`, `這個別動`, `先別改這個`, `先不改`, `先不改時間`, `先不改了吧`, `先不調整`, `暫時不改`, `暫且不改`, `不要改設定`, `不要改這個設定`, `我不要改這個設定`, `這個設定不要改`, `設定不要改`, `安靜時段設定不要改`, and `這個設定先不改` return `deny`; `我不要吃這個`, `太早了，我還沒睡`, `電影有點長`, `這個不好`, `不要改天再約`, `不要改密碼`, and `不用設定鬧鐘` remain `unknown`.
  - B3: `VAGUE_CHANGE_CLUE` accepts modifiers such as `再`, `得`, `往後`, `延後`, `提前`, and `提早`, so `改成再晚一點`, `改再晚一點`, `調整成再早一點`, and `改得晚一點` clarify; when a pending proposal is answered with `晚一點`, `再晚一點`, `早一點`, `往後一點`, `延後一點`, or `提前一點`, `parseQuietHoursReply` returns `clarify`, the host clears `pendingQuietHours`, and the companion asks for the three fixed patterns instead of keeping the old proposal.
  - Regression tests updated in `test/quiet-hours.test.mjs` (11 tests total), `test/local-host.test.mjs` (53), and `test/life.test.mjs` (31); docs updated in README (Chinese and English), `INSTALL-ME-FIRST_zh-TW.md`, `docs/host/state-contract.md`, `docs/persona/README.md`, `docs/write/platform-writes.md`, `SECURITY.md`, and `CHANGELOG.md`; test counts remain 253/253. Verification: `SHA256SUMS` regenerated (69 files), `npm run check` with 253/253 tests, secret scan 0 findings, and `local-host --check` / `--smoke` pass locally; committed locally on `review/installer`, not pushed, no CI run.
- **Vulnerability-review fixes on top of `d80795a` (B1–B4 quiet-hours clues, short refusals, day-shift/vague clues, and cross-midnight wake counts):**
  - B1: `QUIET_CLUE` now treats polite or standalone do-not-disturb phrases such as `請勿打擾`, `請勿打擾我`, `勿打擾`, `勿打擾我`, `不要打擾`, `別打擾`, `晚上不要打擾`, and `夜間不要打擾` as quiet-hours clues, while ordinary chat such as `不要打擾他`, `不要打擾她`, and `不要打擾別人` remains `none`. With a pending proposal these phrases get clarification and clear `pendingQuietHours`, so a later `可以` cannot write the old proposal.
  - B2: `QUIET_REPLY_DENY` now recognizes optional-subject + refusal + change verb + optional time object, bare refusals, and time-object-first refusals, covering `不改`, `先別改`, `先不用`, `不改時間`, `不要改動`, `不要更改`, `不要修改`, `不要變更`, `我不要改時間`, `我不想改時間`, `這個時間不要改`, `這個時段不要調整`, `這個時間別動`, `算了`, `先不用了`, and `太早了呢`. `parseQuietHoursReply` checks the original and stripped strings around trailing particles, so `算了` and `太早了呢` are recognized; `我不要吃這個` and `太早了，我還沒睡` remain `unknown`.
  - B3: the strict `FIXED_*` patterns still use only `PERIOD_SOURCE`; clue-only `CLUE_PERIOD_SOURCE` (早上／上午／凌晨／中午／下午／傍晚／晚上／半夜／夜間／夜晚), optional day-shift words (隔天／次日／明天／隔日／後天／翌日), and `VAGUE_CHANGE_CLUE` (改成／改到／調整成…＋早一點／晚一點／早點／晚點／晚些／早一些) only trigger `unclear`/clarification and never propose or write. `安靜時段改成 23:00 到 07:00` still parses as `clear`, while `安靜時段改成晚上11點到隔天早上7點` remains `unclear`.
  - B4: per-window wake counts are now summed across all `wakeLog` date buckets for the same `windowKey` via `#wakesInWindow`; `#recordWake` stores the window count under the window's start-date bucket (`windowKey.slice(0, 10)`) and removes duplicate copies from other buckets, while the daily total still counts by calendar day. `wake()` and the post-wake `nextWakeAt` check use the same accumulated count. Because `d80795a` already checks per-window and daily caps before rescheduling, the full cross-midnight flow skips at 00:30 (`skipped-window`) instead of scheduling 00:31; a restored/evaluated plan at 00:31 returns `window-limit`, and the window total remains 1.
  - Non-blocking review: confirmed the pre-reschedule cap check is already fixed in `d80795a` with regressions; the documented tradeoff that quiet end with no existing plan follows the normal flow (including `skipChance`) is kept; short comments such as `有點長`, `很晚`, `很長`, and `很短` still stay as safe refusals; `別打擾我，我在忙` still counts as a clue because of its comma boundary, while `不要打擾他`／`她`／`別人` are excluded.
  - Regression tests added in `test/quiet-hours.test.mjs` (11 tests total), `test/local-host.test.mjs` (53), and `test/life.test.mjs` (31), including pending → clue/refusal → cleared → a later `可以` does not write, clue-only sentences, and cross-midnight wake counting. Docs updated in README (Chinese and English), `INSTALL-ME-FIRST_zh-TW.md`, `docs/host/state-contract.md`, `docs/persona/README.md`, `docs/write/platform-writes.md`, `SECURITY.md`, and `CHANGELOG.md`; test counts now read 253/253. Verification: `SHA256SUMS` regenerated (69 files), `npm run check` with 253/253 tests, secret scan 0 findings, and `local-host --check` / `--smoke` pass locally; committed locally on `review/installer`, not pushed, no CI run.
- **Completion-acceptance recheck fixes on top of `db6278a` (quiet-start skipChance and short time-setting refusals):**
  - Blocker 1: when quiet hours start a wake window and no wake plan exists yet, `LifeLoop` leaves the window without a plan so the normal plan creation at quiet end still rolls `skipChance` before picking a time. A quiet-interrupted plan that already exists still reschedules, but `#scheduleWakeAfterQuiet` now checks `maxWakesPerWindow` and `maxWakesPerDay` before picking and marks the window skipped when a cap is already reached, instead of returning `scheduled` for a wake that cannot happen. Core and host regressions cover a 19:00–22:00 window with quiet hours 19:00–20:30 and `skipChance: 0.2`: `random() = 0.1` returns `skipped-window` at quiet end and never wakes, `random() = 0.9` schedules a future time and wakes once, and a window that already used its wake cap is skipped after quiet hours end.
  - Blocker 2: `parseQuietHoursReply` now strips repeated trailing particles and `QUIET_REPLY_DENY` recognizes short refusals such as `不要改了吧`, `先不要改了吧`, `不要改時間了吧`, `不要改這個`, `不要改它`, and `不要這個`, clearing `pendingQuietHours` so a later `可以` cannot write. `我不要吃這個` and `太早了，我還沒睡` remain normal chat (`unknown`).
  - Docs updated in README (Chinese and English), `INSTALL-ME-FIRST_zh-TW.md`, `docs/host/state-contract.md`, `docs/persona/README.md`, `docs/write/platform-writes.md`, `SECURITY.md`, and `CHANGELOG.md`; test counts now read 248/248 (`test/quiet-hours.test.mjs` 9, `test/local-host.test.mjs` 52, `test/life.test.mjs` 29). Verification: `SHA256SUMS` regenerated (69 files), `npm run check` with 248/248 tests, secret scan 0 findings, and `local-host --check` / `--smoke` pass locally; committed locally on `review/installer`, not pushed, no CI run.
- **Completion-acceptance recheck fixes on top of `bba2012` (reschedulable quiet-interrupted wake plans and time-setting refusals):**
  - Blocker 1: a wake plan interrupted by quiet hours is no longer marked permanently `skipped`. `LifeLoop` now marks it with `reschedule: true` (persisted and validated in `wakePlans` snapshots/restores); after quiet hours end, it picks a strictly future time in the remaining part of the same window, returns `scheduled` without waking immediately, and skips the window only when no usable time remains. Core and host regressions cover the 19:00–22:00 window with quiet hours 19:45–20:30 and a 19:30 plan: 19:50 returns `quiet-hours`, 20:31 reschedules to 20:45 without waking, and 20:45 wakes once; a window with no remaining usable time is skipped.
  - Blocker 2: `QUIET_REPLY_DENY` now treats time-setting refusals such as `不要改時間`, `不要調整時間`, `不要換時間`, `先不要改時間`, `時間不要改`, `時段不要調整`, `安靜時段不要改`, and `安靜時段先不要改` as `deny`, clearing `pendingQuietHours` so a later `可以` cannot write; `我不要吃這個` and `太早了，我還沒睡` remain normal chat (`unknown`).
  - Docs updated in README (Chinese and English), `INSTALL-ME-FIRST_zh-TW.md`, `docs/host/state-contract.md`, `docs/persona/README.md`, `docs/write/platform-writes.md`, `SECURITY.md`, and `CHANGELOG.md`; test counts remain 246/246 (`test/quiet-hours.test.mjs` 9, `test/local-host.test.mjs` 51, `test/life.test.mjs` 28). Verification: `SHA256SUMS` regenerated (69 files), `npm run check` with 246/246 tests, secret scan 0 findings, and `local-host --check` / `--smoke` pass locally; committed locally on `review/installer`, not pushed, no CI run.
- **Completion-acceptance fixes on top of `ed1a664` (ordinary chat clues, deep-night wake plan, natural refusals):**
  - Blocker 1: narrowed `QUIET_CLUE` and the time clues in `src/quiet-hours.mjs` so everyday `一點`, `三點`, `第3點`, a bare `1:20`, `安靜`, `深夜`, `靜音`, `別吵`, and `不打擾` no longer trigger a quiet-hours clarification. Only strong quiet-hours phrases, explicit time ranges (`X點到Y點`, `8:00到10:00`), or a change verb plus a time count as clues. Messages such as `我今天有一點累`, `我想吃一點東西`, `我晚一點再回你`, `我有三點建議`, `第3點很重要`, `比分1:20`, `圖書館很安靜`, `深夜食堂很好看`, `手機靜音了`, `別吵醒他`, and `不打擾你了` now return `{ status: 'none' }`, reach the model as normal chat, and neither create nor clear a pending candidate.
  - Blocker 2: added `LifeSchedule.isQuietTime()` and `LifeSchedule.windowKey(date, { ignoreQuietHours: true })`. `LifeLoop.wake()` now invalidates a wake plan interrupted by quiet hours (marking it skipped) and checks plans whose time falls inside or overlaps quiet hours before waking, so a window interrupted mid-way does not catch up at the instant quiet hours end. Core and host regressions cover the 19:00–22:00 window with quiet hours 19:45–20:30, a 19:30 plan, a 19:50 quiet check, and 20:31 not returning `woke: true`.
  - Blocker 3: `parseQuietHoursReply` now recognizes natural short whole-sentence refusals such as `太早了，不要`, `先不要，謝謝`, `不要改太多`, `不要改太快`, `太早了`, and `不用，謝謝` as `deny`, while unrelated chat such as `我不要吃這個` stays `unknown` and keeps the candidate. Host regressions cover proposal → refusal → `pendingQuietHours` null → a later `可以` does not write.
  - Docs updated in README (Chinese and English), `INSTALL-ME-FIRST_zh-TW.md`, `docs/host/state-contract.md`, `docs/persona/README.md`, `docs/write/platform-writes.md`, `SECURITY.md`, and `CHANGELOG.md`; test counts now read 246/246 (`test/quiet-hours.test.mjs` 9, `test/local-host.test.mjs` 51, `test/life.test.mjs` 28). CI notes now record that remote `review/installer` HEAD is `55f12c7`, while `ed1a664` and this round's fixes are local and not pushed with no CI run. Verification: `SHA256SUMS` regenerated (69 files), `npm run check` with 246/246 tests, secret scan 0 findings, and `local-host --check` / `--smoke` pass locally; committed locally on `review/installer`, not pushed, no CI run.
- **Quiet hours fixed three patterns and deep-night priority (on top of `bb631eb`):**
  - `src/quiet-hours.mjs` was rewritten as a strict whole-message parser that accepts only the three fixed patterns `安靜時段改成 <time> 到 <time>`, `以後<time>後不要吵我`, and `深夜不要打擾我，<time> 到 <time>` (leading/trailing whitespace and trailing punctuation allowed; 24-hour `HH:MM` or 上午/下午/晚上 plus point hours such as `晚上十一點`, `晚上11點`, and `上午七點半`). Pattern 2 has one time and changes only the start while keeping the current end; patterns 1 and 3 are full ranges, and pattern 3 puts the comma and `深夜不要打擾我` first. The accumulated negation, whitelist, 24-character window, A-not-A, preposition/date-word rules, request-level refusals, and `possible-negation` safety net were removed.
  - Anything that does not match is not a change request: quiet-hours or time talk (including negation, vague wording, multiple ranges, extra content, or unrelated schedules) returns `{ status: 'unclear', reason: 'not-fixed-phrase' }` and the host asks for clarification with all three pattern examples, proposes nothing, writes nothing, and clears any old proposal; completely unrelated chat returns `none`, gets a normal reply, and keeps `pendingQuietHours`. A matching request still creates a candidate first and writes only after the user agrees with a short whole-sentence reply; refusal keeps the old value and clears the candidate.
  - Deep-night priority is enforced in `src/life.mjs`: `LifeSchedule` accepts the user's quiet hours, clips overlapping wake windows to the remaining part, returns `quiet-hours` without a window key when the wake time falls inside quiet hours, and cancels a window fully covered by quiet hours (no postponement or make-up wake). `LifeLoop` passes the resolved quiet hours to the schedule and wake policy, and after deep night ends there is no immediate proactive contact while cooldowns and daily caps still count as usual. `src/local-host.mjs` passes the shared quiet-hours setting and keeps the existing sleep, diary, and appointment behavior.
  - Tests rewritten for the new contract: `test/quiet-hours.test.mjs` (9 tests: the three patterns, 24-hour and point-hour formats, single-sided pattern 2, empty-range rejection, clarification with examples, unrelated chat, and short-reply agreement/refusal), `test/local-host.test.mjs` (49 tests: proposal and agreement write, persistence and clearing, unrelated chat keeps the candidate, non-pattern clarification clears and does not write, same start/end rejection, host deep-night clipping/cancellation/no make-up), and `test/life.test.mjs` (27 tests, including core clipping, full cancellation, split windows, cross-midnight ranges, and no immediate proactive contact). Docs updated in README (Chinese and English), `INSTALL-ME-FIRST_zh-TW.md`, `docs/host/state-contract.md`, `docs/persona/README.md`, `docs/write/platform-writes.md`, and `SECURITY.md`; test counts now read 243/243. Verification: `SHA256SUMS` regenerated (69 files), `npm run check` with 243/243 tests, secret scan 0 findings, and `local-host --check` / `--smoke` pass locally; committed locally on `review/installer`, not pushed, no CI run.
- **Follow-up review fixes on top of `b6bd299` (time-range-only refusals, no-comma refusal scope, prepositions and date words, reminder compounds, and a negation safety net):**
  - Completion-acceptance blocker 1: refusals that only reject a time range or use a demonstrative time word now return `deny` and clear any pending proposal: `不要8:00到10:00，太早了`, `不要8:00到10:00`, `不要23:00到8:00，太晚了`, `不要這個時間`, `不要這時間`, `不要這個時段`, `不要這個區間`, `不要，8:00到10:00`, `不好，8:00到10:00`, and `不要8:00到10:00太早了`; `parseQuietHoursReply` also reports `deny`, and a later `可以` cannot write the rejected range.
  - Completion-acceptance blocker 2: a refusal only governs the first action after it in the same clause, so an unrelated leading negation without a comma no longer blocks a valid change: `不要改投影片安靜時段改成23:00到8:00`, `不要設定鬧鐘安靜時段改成23:00到8:00`, `不要調整開會時間安靜時段改成23:00到8:00`, and `安靜時段不要設定鬧鐘改成8:00到10:00` return `clear` with the expected interval.
  - Vulnerability-review blocker 1: prepositions and date words between the change verb and the time now count as targeting the quiet setting, so `安靜時段不要改在8:00到10:00`, `不要把安靜時段改在8:00到10:00`, `不要幫我把安靜時段改在8:00到10:00`, `不要把時間改在8:00到10:00`, `不要改成從8:00到10:00`, `不要改成今天8:00到10:00` (also `今晚`, `明晚`, `後天`), `不要調整在8:00到10:00`, `不要改至8:00到10:00`, and `不要改於8:00到10:00` return `deny`; the positive forms `改成從8:00到10:00`, `改成今天8:00到10:00`, `調整在8:00到10:00`, `改至8:00到10:00`, and `改於8:00到10:00` propose the interval.
  - Vulnerability-review non-blocking 2 and 3: additional refusal phrases (`不考慮`, `不願`, `不準備`, `沒計畫`, `沒計劃`, `沒有計畫` and simplified variants) return `deny`, while positive reminders and compounds (`別忘了`, `別忘記`, `不要忘記`, `不要忘了`, `別的事情`) and adverb-separated bare `不` (`不馬上改成`, `不直接改成`, `不先改成`, `不立刻改成`) are classified correctly.
  - Negation safety net: if a message would otherwise be a `clear` quiet-hours proposal but still contains unexplained negation after removing known positive phrases, A-not-A questions, and refusals that clearly govern an unrelated action, it returns `{ status: 'unclear', reason: 'possible-negation' }` and asks for clarification instead of proposing or writing anything. Unknown forms such as `安靜時段莫要改成23:00到8:00`, `安靜時段甭改成23:00到8:00`, `安靜時段未打算改成23:00到8:00`, and `不然安靜時段莫要改成23:00到8:00` are covered; existing positive phrases (`不然`, `不如`, `不過`, `不知道`, `不好意思`, `別忘了`, `要不要`, `能不能`) remain proposals.
  - Regression tests: `test/quiet-hours.test.mjs` now has 34 tests and `test/local-host.test.mjs` 70 tests; README (Chinese and English), `INSTALL-ME-FIRST_zh-TW.md`, and `docs/host/state-contract.md` describe the new refusal and safety-net behavior, and README/INSTALL test counts now read 287/287. Verification: `SHA256SUMS` regenerated (69 files), `npm run check` with 287/287 tests, secret scan 0 findings, and `local-host --check` / `--smoke` pass locally; committed locally on `review/installer`, not pushed, no CI run.
- **Follow-up review fixes on top of `c3a2ac1` (clause-scoped refusal action targeting, positive 不 phrases, explicit refusal verbs, and unbounded reasons):**
  - Quiet-hours refusal detection now uses one clause-level rule: a refusal expression must actually govern a change action that targets the quiet setting or the time range. The fixed `24`-character window and the generic single-character `不` negation were removed, so long reasons such as `安靜時段不要因為明天早上要開會而且下午還有很多其他事情要處理就把它改成8:00到10:00` still return `deny` at any filler length.
  - Positive suggestions containing `不` are no longer misread as refusals: `不然安靜時段改成23:00到8:00`, `不然改成23:00到8:00`, `不如把安靜時段改成23:00到8:00`, `不過安靜時段改成23:00到8:00好了`, `不知道安靜時段改成23:00到8:00好不好`, `不確定安靜時段改成23:00到8:00可不可以`, `不介意的話安靜時段改成23:00到8:00`, `不好意思安靜時段改成23:00到8:00`, `如果不會太麻煩安靜時段改成23:00到8:00`, and `安靜時段不是改成23:00到8:00嗎` propose the interval.
  - Explicit refusal verbs and `沒` phrases now return `deny` and clear a pending proposal: `我沒有打算把安靜時段改成23:00到8:00`, `我沒有想要把安靜時段改成23:00到8:00`, `我沒想要把安靜時段改成23:00到8:00`, `我沒想把安靜時段改成23:00到8:00`, `我沒同意把安靜時段改成23:00到8:00`, `我還沒同意把安靜時段改成23:00到8:00`, `我拒絕把安靜時段改成23:00到8:00`, `我反對把安靜時段改成23:00到8:00`, and `我無意把安靜時段改成23:00到8:00`.
  - A-not-A questions are excluded generically by checking for a matching character on both sides of `不`, so `該不該`, `應不應該`, `想不想`, `改不改`, and `願不願意` questions propose or ask instead of refusing.
  - Unrelated negated actions inside a quiet-hours clause no longer block a valid change (`安靜時段不要設定鬧鐘，改成8:00到10:00` returns `clear`), while trailing refusals with an object (`安靜時段8:00到10:00不要改時間`, `安靜時段改成8:00到10:00不要改太多`) return `deny` and unrelated trailing instructions still clear.
  - Table-driven regression tests cover all reported sentences plus host tests for explicit refusals, long-reason refusals with a later agreement, object trailing refusals, positive `不` phrases, and unrelated negated actions; README and INSTALL test counts now read 279/279. Verification: `SHA256SUMS` regenerated (69 files), `npm run check` with 279/279 tests, secret scan 0 findings, and `local-host --check` / `--smoke` pass locally; committed locally on `review/installer`, not pushed, no CI run.
- **Follow-up review fixes on top of `a720fbd` (bounded clause-scoped refusals, natural refusals, trailing refusals, and pure-change alternatives):**
  - Negated quiet-hours changes no longer rely on a closed list of words between the negation and the verb. Within a clause that references the quiet setting, any negation before the time range (or with no range) whose bounded window (`24` characters) contains a change action (`改`, `設`, `調`, `換`, `碰`, `動`, `動到`, and their compounds) or a time range returns `deny`. This covers `安靜時段不要直接改成8:00到10:00`, `安靜時段不要重新設定成8:00到10:00`, `不要把安靜時段重新設定成8:00到10:00`, `安靜時段不要重設成8:00到10:00`, `安靜時段不要重新調整成8:00到10:00`, `不要再次設定安靜時段成8:00到10:00`, `安靜時段不要馬上改成8:00到10:00`, `不要立刻改成8:00到10:00`, `不要只改成8:00到10:00`, `不要也改成8:00到10:00`, `不要一起改成8:00到10:00`, `不要順便改成8:00到10:00`, `不要切換成8:00到10:00`, `不要碰8:00到10:00`, `安靜時段別動8:00到10:00`, `安靜時段不要動到23:00到8:00`, `不要亂改安靜時段到23:00到8:00`, `不要真的把安靜時段改成23:00到8:00`, `不要現在把安靜時段改成23:00到8:00`, `不要隨便改安靜時段到23:00到8:00`, `不要一下子就把安靜時段改成23:00到8:00`, `我不要幫你把安靜時段改成23:00到8:00`, and the no-time `不要亂改安靜時段`.
  - Natural refusals without a quiet-hours reference now return `deny` and clear a pending proposal instead of being ignored: `不要把時間改到23:00到8:00`, `不要改成23:00到8:00`, `不要把時間改成23:00到8:00`, `不要幫我把它改成23:00到8:00`, `不想改成23:00到8:00`, `不要調整成23:00到8:00`, and `先不要改成23:00到8:00`. `parseQuietHoursReply` also reports `deny` for these sentences.
  - A-not-A questions are no longer misread as negations: negative lookbehinds exclude `要不要`, `能不能`, `可不可以`, `需不需要`, `好不好`, `行不行`, `是不是`, and `用不用`; `要不要` and `可不可以` are also accepted as pure-change prefixes, so `安靜時段要不要改成23:00到07:30？`, `要不要把安靜時段改成23:00到07:30？`, `能不能把安靜時段改成23:00到07:30？`, `可不可以把安靜時段改成23:00到07:30？`, `需不需要把安靜時段改成23:00到07:30？`, `要不要改成8:00到10:00`, and `可不可以改成8:00到10:00` propose the interval instead of refusing.
  - Trailing refusals after the time range now reject the change: `安靜時段改成8:00到10:00，不要`, `安靜時段8:00到10:00不要`, and `安靜時段改成8:00到10:00不行` return `deny`, while `不要吵` and `不要打擾` are still treated as quiet-hours intent.
  - Negations after the time range only count when they are bare trailing refusals; unrelated trailing instructions without a comma no longer cancel a change, so `安靜時段改成23:00到8:00不要設定鬧鐘` and `安靜時段改成23:00到8:00不改其他設定` return `clear`.
  - Pure-change alternative ranges now ask for clarification instead of returning `none`: `改成晚上11點到隔天8點或10點到隔天6點`, `我想改成8:00到10:00或11:00到12:00`, `可以改成8:00到10:00還是9:00到11:00嗎`, and `把時間改成8:00到10:00或11:00到12:00` return `{ status: 'unclear', reason: 'ambiguous-range' }`; unrelated alternatives such as `8:00到10:00要開會或11:00到12:00要出門` still return `none`.
  - Pure-change phrasing also accepts sentence-final checks and day prefixes: `改成8:00到10:00好不好`, `改成8:00到10:00行不行`, and `明天要改8:00到10:00`.
  - Table-driven regression tests cover every reported sentence, plus host tests for natural refusals after a proposal, A-not-A questions, trailing refusals, trailing unrelated negations, and pure-change alternative ranges; README and INSTALL test counts now read 279/279. Verification: `SHA256SUMS` regenerated (69 files), `npm run check` with 279/279 tests, secret scan 0 findings, and `local-host --check` / `--smoke` pass locally; committed locally on `review/installer`, not pushed, no CI run.
- **Follow-up review fixes on top of `5c2a5cb` (clause-scoped quiet-hours refusals, unrelated clauses, and natural phrasing):**
  - Refusal and negated-change detection is now clause-based: only a clause that contains a quiet-hours reference or is a pure change command can refuse a change, and the negation pattern accepts common particles, causatives, and passives (`讓`, `幫我`, `給我`, `被`, `把`, `將`, `再`) as well as additional verbs (`修改`, `更改`, `變更`, `更動`, `變動`, `改動`, `改掉`, and their `成`／`為` forms) and negations (`不可以`, `不能`, `請勿`, `不打算`, `沒要`, and similar). `不要讓安靜時段改到23:00到8:00`, `別讓安靜時段改成23:00到8:00`, `不要幫我把安靜時段改成23:00到8:00`, `不用幫我改安靜時段23:00到8:00`, `安靜時段不要被改成23:00到8:00`, `我不想讓安靜時段改成23:00到8:00`, `安靜時段不要修改成8:00到10:00`, `安靜時段不要更改成8:00到10:00`, `安靜時段不要變更成8:00到10:00`, `安靜時段不要更動成8:00到10:00`, `安靜時段不要改動成8:00到10:00`, `安靜時段不改成8:00到10:00`, `不要把安靜時段修改成8:00到10:00`, `安靜時段不可以改成8:00到10:00`, `請勿把安靜時段改成8:00到10:00`, and the no-time `安靜時段不要修改` all return `deny` and never propose the rejected range.
  - Negations in unrelated clauses no longer cancel a quiet-hours change: `不要設定鬧鐘，安靜時段改成23:00到8:00`, `不要改投影片，安靜時段改成23:00到8:00`, `不要調整開會時間，安靜時段改成23:00到8:00`, `安靜時段改成23:00到07:30，不要設定鬧鐘`, `安靜時段改成23:00到07:30，不要改其他東西`, and the trailing-clause single-time update `安靜時段改到23:00，不要調整其他設定` return `clear`.
  - Pure change commands accept natural prefixes and sentence-final particles (`改成8:00到10:00吧`, `我想改成晚上11點到隔天8點`, `我要改成晚上11點到隔天8點`, `可以改成晚上11點到隔天8點嗎`, `把時間改成8:00到10:00`, `修改成8:00到10:00`, `更改成8:00到10:00`), while activity descriptions such as `明天8:00到10:00要調整投影片`, `要設定投影機`, and `設定鬧鐘8:00到10:00` still return `none`.
  - Alternative-range clarification is triggered only when at least one adjacent pair has quiet or pure-change intent, or the whole sentence has quiet intent; unrelated alternatives such as `8:00到10:00要開會或11:00到12:00要出門` (also with `哪個比較好？`) return `none` and preserve any pending proposal.
  - Regression tests cover all reported cases; README and INSTALL test counts now read 279/279. Verification: `SHA256SUMS` regenerated (69 files), `npm run check` with 279/279 tests, secret scan 0 findings, and `local-host --check` / `--smoke` pass locally; committed locally on `review/installer`, not pushed, no CI run.
- **Follow-up review fixes on top of `4ddd0e8` (quiet-hours refusals, pending safety, clause pairing):**
  - `parseQuietHoursRequest` now recognizes explicit refusals and negated changes before token parsing (`安靜時段不要改`, `安靜時段先不要改`, `安靜時段不要調整`, `維持原本`, `維持原本就好`, `先不要改`, `不要調整`, `安靜時段不要改成8:00到10:00`, `不要把安靜時段改成8:00到10:00`, `不要設定安靜時段8:00到10:00`, `我不想把安靜時段改成8:00到10:00`, and `明天8:00到10:00要開會，安靜時段先不要改`) and returns `deny`; `parseQuietHoursReply` also recognizes `先不要改`, `不要調整`, and `維持現狀`.
  - An unclear or ambiguous quiet-hours request now clears `pendingQuietHours` after asking for clarification, so a later short reply such as `可以`, `好`, or `嗯` cannot agree to an old proposal; only a message unrelated to quiet hours keeps the pending proposal. Refusals also clear it.
  - Pure change commands are accepted only when the clause is structurally just a change command plus the range (for example `改成8:00到10:00` or `請幫我改成8:00到10:00`). Activity descriptions that merely contain a change verb (`明天8:00到10:00要調整投影片`, `要設定投影機`, `要設定電腦`, `要調整簡報`) return `none` and neither create nor replace a proposal.
  - Time ranges are paired only inside one clause and only when the text between the two tokens is a range connector (`到`, `至`, `~`, `-`, and similar). `明天8:00到10:00要開會，安靜時段改到23:00` (also with `；`, `調整到`, or `設到`) no longer forms a false 10:00–23:00 interval; the quiet clause's single time uses the single-time rule and asks for direction clarification when unclear, while `明天8:00到10:00要開會，安靜時段改到23:00到隔天8:00` still proposes 23:00–08:00 and `安靜時段23:00後不要吵` / `23:00前不要吵` update one side.
  - Docs and tests updated: README (Chinese and English), `INSTALL-ME-FIRST_zh-TW.md`, and `docs/host/state-contract.md` describe refusal and unclear-request behavior; regression tests cover all reported cases. Verification: `SHA256SUMS` regenerated (69 files), `npm run check` with 279/279 tests, secret scan 0 findings, and `local-host --check` / `--smoke` pass locally; committed locally on `review/installer`, not pushed, no CI run.

- **Follow-up review fixes on top of `50207bd` (quiet-hours scoping, parallel ranges, DST gaps):**
  - `parseQuietHoursRequest` now scopes quiet intent to the clause that contains
    the range. Unrelated schedules such as `明天8:00到10:00要調整開會時間` and
    `設定鬧鐘8:00到10:00` return `none`; a change word alone counts only for a
    pure change command such as `改成8:00到10:00` (no unrelated activity), and a
    sentence with quiet intent but no range clause carrying quiet intent asks
    for clarification (`missing-time`) instead of guessing. `hasChangeWord`
    no longer makes unrelated activity descriptions look like quiet hours.
  - Parallel or alternative quiet-hours ranges return `ambiguous-range`
    instead of picking the first: `改成晚上11點到隔天8點，或10點到隔天6點`,
    `安靜時段8:00到10:00，晚上11點到隔天8:00`,
    `安靜時段8:00到10:00；晚上11點到隔天8:00`,
    `安靜時段，8:00到10:00或晚上11點到隔天8:00`, and
    `晚上11點到隔天8點不要吵我，或8:00到10:00` all ask for clarification.
    The unrelated-meeting case `8:00到10:00要開會，晚上11點到隔天8點不要吵我`
    still selects 23:00–08:00.
  - `parseQuietHoursReply` accepts the anchored refusals `維持原本`,
    `維持原本就好`, and `維持原樣就好`.
  - `zonedTimeToDate` now searches forward from before the gap for the first
    instant whose wall time is at least the requested time whenever the
    converted wall time differs, so spring-forward gaps resolve to the
    transition instant in all zones: `Europe/Berlin` 2026-03-29 02:30 becomes
    `2026-03-29T01:00:00.000Z` (local 03:00) and `Australia/Lord_Howe`
    2026-10-04 02:15 becomes `2026-10-03T15:30:00.000Z` (local 02:30), while
    `America/New_York` remains `2026-03-08T07:00:00.000Z`.
  - Docs/UI alignment: the installer Q&A notice and its `INSTALL-ME-FIRST_zh-TW.md`
    sample now mention automatic platform posting as a proactive action; the
    English README proactive-message paragraph matches the Chinese text; and
    the README and INSTALL test counts now read 279/279.
  - Verification: `SHA256SUMS` regenerated (69 files), `npm run check` with
    279/279 tests, secret scan with 0 findings, and `local-host --check` /
    `--smoke` pass locally. Committed locally on `review/installer`, not
    pushed, so no CI run has been made for this fix set.

- **Vulnerability-review fixes on top of `31c7b97` (quiet hours and DST):**
  - Blocking 1: pending quiet-hours proposals can no longer be accepted,
    refused, or cleared by unrelated chat. `parseQuietHoursReply` is now
    whole-sentence anchored and only accepts short replies with optional
    punctuation and sentence-final particles; `今天可以做什麼？`,
    `嗯，今天天氣不錯`, `我不要吃這個`, and `我確定今天要出門` leave the
    candidate untouched and get a normal chat reply, while `好啊！` agrees
    and `不要。` refuses. Regression tests cover these cases.
  - Blocking 2: `allowBareRange` no longer treats any message containing two
    time tokens as a quiet-hours request. `parseQuietHoursRequest` splits
    clauses, picks the range tied to quiet-hours/change intent, and asks for
    clarification (`ambiguous-range`) when more than one range is relevant;
    a bare range is accepted only when the whole message is just that range.
    `明天8:00到10:00要開會` and `明天8點到10點要開會` no longer replace or
    clear a pending candidate, and `8:00到10:00要開會，晚上11點到隔天8點不要吵我`
    picks 23:00–08:00 (in either clause order). Regression tests added.
  - Low-risk 1: `validateLifeSettings` now rejects `quietStart === quietEnd`,
    matching the installer and quiet-hours validation; tests cover the
    settings update path.
  - Low-risk 2: `zonedTimeToDate` now verifies the converted wall time and,
    for a nonexistent spring-forward time, advances to the transition instant
    (for example 2026-03-08 02:30 `America/New_York` becomes
    `2026-03-08T07:00:00.000Z`, local 03:00). Regression test added.
  - Docs note 1: quiet hours also skip automatic platform posting (a
    proactive action), not only proactive contact and push notifications.
    README (Chinese and English), `INSTALL-ME-FIRST_zh-TW.md`, `SECURITY.md`,
    `docs/host/state-contract.md`, `docs/persona/README.md`,
    `docs/write/platform-writes.md`, and the quiet-hours chat notice now say
    so.
  - Docs note 2: the Chinese README now lists the five X write-cost fields
    (`post`, `reply`, `like`, `postWithUrl`, `replyWithUrl`, defaults
    $0.015 / $0.015 / $0.015 / $0.200 / $0.200, each 0.001–1000 USD) to match
    the English section.
  - Verification: `SHA256SUMS` regenerated (69 files), `npm run check` with
    279/279 tests, secret scan with 0 findings, and `local-host --check` /
    `--smoke` pass locally. Committed locally on `review/installer`, not
    pushed, so no CI run has been made for this fix set.

- **Pre-acceptance adjustment: user-configurable quiet hours and automatic time zone:**
  - Quiet hours are now a user setting instead of a hard-coded constant. The
    default stays 22:30–07:30 and may cross midnight. The installer Q&A
    (`scripts/first-run.mjs`), chat, and the settings page write the same
    settings (`settings.life.proactive.quietStart` / `quietEnd`), last change
    wins. The installer asks for start and end (Enter skips and shows the
    default); the settings page edits the same fields. In chat, the companion
    first proposes a candidate interval and asks for agreement, stores it
    only as `pendingQuietHours`, writes it only after the user agrees, and then
    replies with the new interval; refusal keeps the old interval and an
    unclear request gets a clarification question instead of a guess. Quiet
    hours only block proactive contact, automatic platform posts (a proactive
    action), and push notifications — replies to the user and user-confirmed
    drafts still go out.
  - Time zone is auto-detected: the installer reads the operating system zone
    (`src/time.mjs`), the local host detects the system zone at first start
    (or uses an optional installer seed in `host-settings.json`, `0600`,
    never overwritten), and the settings page falls back to the browser zone
    reported by the page. When detection fails the UI says so and asks the
    user to pick from an IANA dropdown instead of guessing; invalid zone names
    are rejected. Quiet hours, wake windows, proactive contact, diary, and
    windowsill dates all use the configured zone (`src/quiet-hours.mjs`,
    `src/life.mjs`, `src/local-host.mjs`), and a change takes effect
    immediately. Core components remain usable without a zone (host local
    time). New pure modules `src/time.mjs` and `src/quiet-hours.mjs`; new
    tests `test/time.test.mjs` and `test/quiet-hours.test.mjs`.
  - README is now one bilingual document, Traditional Chinese first and then
    English, starting with the required line 「本文件有繁體中文與英文雙語。/
    This document is available in Traditional Chinese and English.」; both
    languages carry the same content, links are official sites only, and the
    charter and license sections are kept. Other documents were not made
    bilingual. `INSTALL-ME-FIRST_zh-TW.md`, `docs/persona/README.md`,
    `docs/host/state-contract.md`, `docs/write/platform-writes.md`, and
    `SECURITY.md` were updated to match.
  - Verification: `SHA256SUMS` regenerated (69 files), `npm run check`,
    secret scan with 0 findings, `local-host --check` / `--smoke`, and
    279/279 tests pass locally. This adjustment is committed locally on
    `review/installer` and not pushed, so no CI run has been made for it; all
    other values remain as declared in `55f12c7`.

- **Stage-2 push and three-platform CI (ea7bd98):**
  - The pushed `review/installer` HEAD for this stage is `ea7bd98`; CI run
    52080697775 passed all three jobs (Ubuntu, Windows, and macOS; overall
    conclusion success). `cf26c17` was delivered as `c3a34ea` (content
    identical), and `ea7bd98` adds only the Windows test-mode guard.
  - CI run 52079693668 on `c3a34ea` (content identical to `cf26c17`) passed
    Ubuntu and macOS but failed Windows because two POSIX file-mode
    assertions in `test/local-host.test.mjs` (`statSync(envPath).mode &
    0o777 === 0o600`, around the settings and batch `.env` tests) returned
    `0o666` on Windows. `ea7bd98` guards both with `process.platform !==
    'win32'`, matching existing guards in the same test file; all other
    `test/` mode assertions were already guarded. No product behavior
    changed; tests remain 217/217.
  - Docs record the current pushed HEAD `ea7bd98` and run 52080697775, the
    Windows-only failure and its fix, and keep the earlier `7d64260` run
    51999821836 as previous-stage history. `SHA256SUMS` was regenerated;
    local `npm run check`, secret scan, and `local-host --check` / `--smoke`
    pass. Native Windows/macOS double-click and Gatekeeper verification
    remain outstanding. This documentation update is local and not pushed.

- **Seventh review fixes (Z1 prefix TLDs, long domains, supplemental TLDs, docs):**
  - Z1: X URL-cost detection now checks every dot-separated prefix, so a
    valid TLD is not hidden by a trailing non-TLD label:
    `example.com.zzzz`, `example.com。zzzz`, `sub.example.com.zzzz`, and
    `example.com.zzzz/pay` count as URL-bearing at $0.200 and a $0.10
    budget refuses them. The 253-character whole-candidate skip was
    removed: long dotted hosts such as the 255-character `a.a...com` are
    scanned label by label with per-label IDNA (linear scan; no
    whole-string IDNA on huge inputs). `src/x-url-tlds.mjs` now exports
    `X_URL_EXTRA_TLDS` (141 supplemental ASCII TLDs recognized by
    twitter-text@3.1.0 but absent from the current IANA root list,
    including special-use `.onion`, legacy/reserved `.an`, `.tp`, `.um`,
    `.bl`, and older brand TLDs); `X_URL_TLDS` stays the 1435-entry IANA
    snapshot. Punycode TLDs followed by an underscore segment
    (`example.xn--55qx5d_zzzz`) are detected by splitting on underscore
    before hyphens. Tests cover prefix TLDs, long domains, supplemental
    TLDs, budget bounds, and the documented conservative false positives
    (hyphen/underscore segments such as `Node.js-com`, `Hello.bar-baz`,
    `example.foo-bar`, `example.co-m`, `example.com-zzzz`, and
    fullwidth-dot numeric sentences such as `版本1。中文`, `第1。章`,
    `2026。年`).
  - Docs: README, SECURITY, persona README, and platform-writes X cost
    sections now document the supplemental TLD list, prefix and
    long-domain handling, the conservative false positives, and a
    difference table against `twitter-text@3.1.0` `extractUrls`; a
    13,954-shape differential sweep found no twitter-text-true /
    `xTextContainsUrl`-false misses, with the remaining differences being
    conservative overcounts.
  - Verification: integrity, secret scan with 0 findings, 217/217 tests,
    and `local-host --check` / `--smoke`; still mock-only for real
    credentials and OAuth, manual browser notifications, and native
    Windows/macOS hosts. Initially not pushed; the stage was later pushed as
    `c3a34ea` (content identical) and `ea7bd98` — see the stage-2 push/CI
    entry above.

- **Sixth review fixes (Z1 IDN edge punctuation, xn-- TLDs, docs):**
  - Z1: each candidate label is checked both raw and with edge `_`, `-`,
    combining marks, whitespace, and punctuation trimmed before IDNA;
    fullwidth dots and trailing punctuation are handled, and IDN TLDs with
    leading/trailing edge characters (`example._公司`, `example.-公司`,
    `example._台灣`, `example.-台灣`, `example._公司/pay`,
    `example.-公司/pay`, `example。_公司`, `例子。公司_`, `例子。公司-`,
    `例子。公司\u0301`) now count at $0.200 and a $0.10 budget refuses them.
    Final `xn--` labels are accepted when the candidate has an ASCII label or
    explicit ASCII context; pure non-ASCII fullwidth-dot sentences such as
    `今天。明天` still require an IANA-listed TLD and stay ordinary text.
    Equivalence-class tests cover ASCII, Unicode IDN, fullwidth, combining
    marks, edge `_-`, `/pay`, mixed prefixes/suffixes, punctuation, and the
    existing false-positive cases.
  - Docs: README and persona README Chinese capacity wording now also notes
    that a repeatedly failing persistence callback can leave the map above 32
    keys; URL-cost docs describe label edge trimming and `xn--` handling.
  - Verification: integrity, secret scan with 0 findings, 216/216 tests at that commit, and
    `local-host --check` / `--smoke`; still mock-only for real credentials and
    OAuth, manual browser notifications, and native Windows/macOS hosts.
    Not pushed.

- **Fifth review fixes (Z1 combining-mark residual, capacity docs):**
  - Z1: X URL-cost labels now include Unicode combining marks (`\p{M}`),
    underscores, and edge hyphens, and the conservative fallback also
    recognizes non-ASCII marks after a dot or fullwidth dot. NFD forms such as
    `cafe\u0301.com`, `e\u0301.公司`, `a\u0301.台灣`, and `e\u0301.公司/pay`
    count as URL-bearing at $0.200 and a $0.10 budget refuses them; existing
    non-matches (`3.14`, `版本1.2`, `Node.js`, `Hello. World`, `今天。明天`)
    stay ordinary text. Regression tests cover the new forms and budget
    bounds, plus preview cost.
  - Capacity docs: Chinese capacity paragraphs now state that protected
    sessions may temporarily exceed the 32-key cap while work is in flight or
    awaiting persistence. SECURITY, state-contract, and platform-writes
    document that a repeatedly failing persistence callback keeps those
    sessions protected and can leave the map above 32 keys indefinitely
    (intentional tradeoff to avoid losing a single-use refresh token).
  - Verification: integrity, secret scan with 0 findings, 215/215 tests at that commit, and
    `local-host --check` / `--smoke`; still mock-only for real credentials and
    OAuth, manual browser notifications, and native Windows/macOS hosts.
    Not pushed.

- **Fourth review fixes (Z1 IDN blocking, L4/L2 residuals, docs consistency):**
  - Z1: X URL-cost detection now normalizes candidate domains with IDNA
    (`url.domainToASCII`) before checking the embedded IANA TLD list and
    accepts Unicode labels and fullwidth dots, so `example.公司`,
    `example.台灣`, `example.中國`, `example.香港`, `example.新加坡`,
    `example.みんな`, and `example.公司/pay` count as URL-bearing at $0.200
    and a $0.10 budget refuses them before dispatch. A conservative fallback
    treats any dot followed by a non-ASCII letter (or an ASCII label plus a
    fullwidth dot and non-ASCII letter) as a domain; `今天。明天`,
    `版本1.2`, `3.14`, `Node.js`, and `Hello. World` stay ordinary text.
    Tests cover IDN TLDs, fullwidth dots, false positives, and budget bounds.
  - L4: core `validateConfig` now requires all five X write costs to be
    0.001–1000 USD (matching the host UI/settings), and host
    `normalizePlatforms` rejects out-of-range values from older state files
    and falls back to the defaults. Tests cover config bounds and reloading
    a state file whose costs were set to 0/negative/over 1000.
  - L2: LRU eviction of `xOAuthSessions` skips sessions with
    `refreshInFlight`, `pendingPersistToken`, or `persistenceError` (and the
    newly created session being used), so the map may temporarily exceed its
    32-key cap until refresh/persistence finishes and then evicts again.
    Tests cover a hanging refresh plus 32 other sessions (same rotated
    credentials do not call the token endpoint again), persistence failure
    protection, and all-protected temporary overflow.
  - Docs/behavior consistency: `sentDuringSleep` / `sleeping-after-send`
    keeps the sent record and diary entry, marks it as sent during sleep,
    does not record it as a manual user action, and does not re-send
    (README, SECURITY, persona README, platform-writes, CHANGELOG updated).
    README sleep wording now says the companion does not initiate posts
    while asleep, while an in-flight request accepted by the platform is
    reported as `sentDuringSleep`.
  - Session capacity wording is now exact everywhere: the map holds at most
    32 keys total (aliases included), each session at most 8 token aliases,
    and sessions with pending refresh/persistence are skipped temporarily.
  - `docs/host/state-contract.md` now lists the six-method custom
    `quotaStore` interface (`youtubeSpend`, `youtubeSnapshot`, `xReserve`,
    `xSettle`, `xCancel`, `xSnapshot`), with `xCancel` releasing an unsettled
    reservation without charging the day for host pre-dispatch refusals;
    `FileQuotaStore` documentation is aligned.
  - Upgrade note: `bdd123b` used the old X OAuth fingerprint (`x` plus the
    refresh token) and was never pushed; a local test state from that build
    resets that day's X OAuth spend once when first loaded by the current
    `x-oauth-quota` + client id fingerprint. Documented in README, SECURITY,
    state-contract, platform-writes, and persona README.
  - Regression tests added; local Linux sandbox verification passes
    integrity, secret scan with 0 findings, 214/214 tests at that commit, and
    `local-host --check` / `--smoke`. Not verified with real credentials or
    OAuth, manual browser notifications, or native Windows/macOS hosts.
    Not pushed.

- **Third independent vulnerability review fixes (Z1–Z3 blocking, L1–L6 non-blocking):**
  - Z1: X URL-cost detection now uses the complete embedded IANA TLD list
    (1435 entries in `src/x-url-tlds.mjs`, snapshot 2026-12-26, no runtime
    network request), so `example.zip`, `example.mov`, and
    `example.technology` count as URL-bearing posts/replies at the
    `postWithUrl`/`replyWithUrl` cost while `3.14`, `版本1.2`, `Node.js`,
    and `Hello. World` are not misclassified. The new data file is in
    `SHA256SUMS`; the supply-chain test checks it separately (header,
    export shape, and no non-IANA URLs) because its TLD names trip the
    banned-word scan. Regression tests cover missing TLDs and budget
    boundaries.
  - Z2: the sleep/stop guard now reaches the adapter immediately before the
    actual HTTP write: X calls the guard after `#authorization()` resolves
    and before `fetch`; YouTube and Meta write methods use the same guard.
    A held write stays `pending`, does not spend the X budget or YouTube
    quota, and is not sent. `confirmDraft` and `#syncPost` handle a
    `sent` result after the host has entered sleep honestly (reported as
    sent during sleep; the sent record and diary entry are kept and marked
    as sent during sleep, not recorded as a manual user action, and not
    re-sent).
    Tests cover a refresh that hangs while the host falls asleep
    (`tweetCalls = 0`, record stays pending).
  - Z3: X OAuth daily budget ledgers use a stable fingerprint based on
    `x-oauth-quota` plus the OAuth `clientId`, so refresh-token rotation
    and host restarts keep the same day's spend and cap. Test covers a
    $0.20 budget where a rotated-token adapter still refuses the second
    URL post.
  - L1: `.env` batch writes no longer replace an unreadable existing file
    with an empty line list; a read failure throws and leaves the file
    untouched. Test added.
  - L2: `xOAuthSessions` is bounded (the map holds at most 32 keys total,
    aliases included; each session keeps up to 8 token aliases) with
    test-only clear/count helpers, so rotated keys no longer accumulate
    client secrets or tokens without limit. Test added.
  - L3: failed `onRefreshToken` persistence is recorded and surfaced on
    later calls (`X refresh token persistence is pending: ...`); when a
    callback is present, later calls retry persistence first. Test
    updated/added.
  - L4: all five X write costs must be between 0.001 and 1000 USD; the
    host validation, UI `min="0.001"` inputs, and helper text agree.
    Tests cover 0 rejected, 0.001 accepted, and the message.
  - L5: CHANGELOG dangling “R2 below”/“R1 below” references replaced by
    the R1–R3 summary below; `docs/host/state-contract.md` lists
    `xWriteCostsUsd` and the stable OAuth fingerprint rule.
  - L6: `#tryWake` rechecks sleep after `model.generate` resolves (success
    and failure paths) before recording messages/diary or counting wakes.
    Test added.
  - Regression tests were added for Z1–Z3 and L1–L6; local Linux sandbox
    verification passes integrity, secret scan with 0 findings, 208/208
    tests at that commit, and `local-host --check` / `--smoke`. Not verified with real
    platform credentials or OAuth flows, manual browser notifications,
    or native Windows/macOS hosts. Not pushed.

- **Second-round review follow-up summary (R1–R3):**
  - R1 extended X URL-cost detection from `http(s)://`/`www.` to
    conservative bare domains; R2 added per-request/post-await sleep
    checks across platform fetch loops and `WriteService` dispatch
    (`beforeDispatch`); R3 covered host HTTP settings for YouTube daily
    unit/search caps and X refresh-session sharing/rotation handling.
  - These follow-ups are summarized here so the earlier review notes do
    not point to missing sections.

- **Stage-2 independent review fixes (vulnerability + completion review):**
  - B1: X OAuth refresh now posts to `https://api.x.com/2/oauth2/token`,
    uses a per-credential single-flight promise, keeps a rotated single-use
    `refresh_token` in memory, and hands it to the host callback; the
    bundled host atomically updates `.env` (`0600`, temp file + rename)
    without logging, printing, or storing it in state or page snapshots.
    Adapter tests, allowlist/mock, README, SECURITY, INSTALL, and
    `docs/write/platform-writes.md` were updated.
  - B2: sleep races reduced. `#enterSleep` syncs
    `LifeLoop.setSleepState`, `confirmDraft` refuses while sleeping with
    a clear message, and host actions recheck sleep after awaits
    (`browse`, `handleDecision`, `syncPost`, `proactiveContact`, append
    message, record push); regression tests cover sleep during a platform
    fetch and draft confirmation. Per-request and post-await time checks
    were completed in the R2 follow-up summary above.
  - B3: the legacy `#runTickProactive` path was removed; `tickProactive`
    and `start()` route only through `tickLife` and the core
    `ProactivePolicy` (quiet hours, daily caps, ignore backoff), so
    long-silence and wake check-ins are not duplicated.
  - B4: X write costs now default to $0.015 for post/reply/like and $0.200
    for post/reply text containing a URL (`config.x.writeCostsUsd` keys
    `post`, `reply`, `like`, `postWithUrl`, `replyWithUrl`); the adapter
    and `writes.mjs` share URL detection and estimates; the host accepts
    overrides; README, INSTALL, UI text, and docs were updated. That first
    pass only matched `http(s)://` and `www.`; the R1 follow-up summary
    above extends the shared check to conservative bare domains.
  - V1: the host now actually reads YouTube comments during wakes via
    `listComments`, bounded by `commentsPerVideoMax` (default 3) and
    `maxVideosWithComments` (default 3), deduped per video, stopping on
    quota/daily-limit/429; docs and UI describe the real caps.
  - V2: successful shares and pending/sent post outcomes write core
    short-term memory and diary entries (`recordPostOutcome`); unknown or
    failed outcomes are not recorded as sent; tests cover both paths.
  - V3: chat feedback on the last share (dislike/like/ignore) calls core
    `noteUserResponse` and `markInteracted`, updating taste, mood, and
    long-term preferences; a 24-hour window and tests cover this.
  - V4: the topic cooldown is checked before the post decision, so
    same-topic posts respect the 7-day cooldown; regression test added.
  - V5: the chat prompt includes core `recall()` across enabled memory
    types; explicit like/dislike statements are summarized into longTerm
    preferences with dedupe and a cap; UI and settings expose three recall
    switches; tests added.
  - V6: the wake schedule makes a persisted whole-window skip decision at
    window start (`skipChance`), otherwise picks a non-top-of-hour wake
    time via `pickWakeTime`; a waking tick executes `organize` (preference
    summary, memory prune, 21:00 diary appointment when appropriate) in
    addition to `browse`; docs updated and tests added.
  - V7: `LifeLoop` accepts configurable policies, and host settings/UI
    expose and validate quiet hours, cooldown, daily cap, share threshold,
    record threshold, topic cooldown, wake windows/counts/skip/avoid,
    fetch limits (including YouTube comments), memory retention/recall,
    appointments, daily write limits, recall switches, plus existing
    proactive frequency, taste, write mode, and push settings; tests
    added.
  - V8: the windowsill UI shows each entry's source (thought, diary,
    appointment, or fallback local/custom); tests added.
  - V9: README and persona docs were updated to match actual behavior
    (proactive daily caps, whole-window wake skip, YouTube comment caps).
  - N5: first-run `INSTALL-RESULT.txt` text now says platform writes
    default to pending and can be disabled in one click. N6:
    one-click-disable clears `noticeAcknowledged`; the UI resets the
    acknowledgement checkbox and keeps enable disabled until re-acknowledged;
    tests added. N7: `.env` `X_DAILY_BUDGET_USD` now applies even with no
    saved host state/UI value, and first-run lists the variable; test
    added. N8: UI X cost text now matches README/INSTALL ($0.001
    like/mute/block list, $0.005 List read, $0.200 URL post/reply,
    $0.015 post/reply). N9: README proactive schedule claims updated.
  - The settings-page platform guides now include official links (only
    official Google/X/Meta hosts, `target="_blank"` with
    `rel="noopener noreferrer"`); the supply-chain allowlist test was
    updated accordingly.
  - Regression tests were added for B1–B4, V1–V8, N5/N6/N7, and the
    official links; local Linux sandbox verification passes integrity,
    secret scan with 0 findings, 198/198 tests, and `local-host --check` /
    `--smoke`. Not verified with real platform credentials or OAuth flows,
    manual browser notifications, or native Windows/macOS hosts. Not
    pushed.

- **Local-host write disclosure + platform reads + life loop (level 2,
  stage 2: host and API guides):**
  - `src/local-host.mjs` no longer forces read-only. It resolves writes
    through the core `resolveWritePolicy` / `writeConfigOverrides` /
    `writeNoticeRequirement` / `applyWriteControlAction`, shows
    `WRITE_DISCLOSURE` on first run, settings, and re-enable, provides a
    prominent one-click disable persisted in host state, requires
    `noticeAcknowledged` before re-enabling, and refuses platforms without
    credentials via `checkWritePreconditions`. New host HTTP endpoints cover
    windowsill, write control, draft confirm/discard/resolve-unknown,
    appointments, memory recall, bedtime, and life tick; existing CSP
    nonce, token/origin/host checks, and loopback-only binding are kept.
  - `src/adapters.mjs`: YouTube gains OAuth (client id/secret/refresh token
    via `https://oauth2.googleapis.com/token`), own-channel and subscription
    reads, subscription activity videos, and video context that falls back
    to title/description/comments with a `captions-unavailable` flag when
    captions cannot be downloaded. X gains OAuth refresh via
    `https://api.x.com/2/oauth2/token` with single-use refresh-token
    rotation, following list, user timeline, and
    recent search; X stays disabled until a positive daily budget is set.
    Meta gains per-surface tokens, Facebook page posts, Instagram business
    media, Threads posts, and token refresh via
    `graph.instagram.com` / `graph.threads.net`; personal accounts are
    refused with an explicit message.
  - `src/allowlist.mjs` adds `oauth2.googleapis.com`; `src/write-policy.mjs`
    adds candidate credential keys per platform; `src/factory.mjs` forwards
    the new credential fields.
  - New `.env` / local-host credential fields: `YOUTUBE_CLIENT_ID`,
    `YOUTUBE_CLIENT_SECRET`, `YOUTUBE_REFRESH_TOKEN`, `X_CLIENT_ID`,
    `X_CLIENT_SECRET`, `X_REFRESH_TOKEN`, `META_FACEBOOK_PAGE_TOKEN`,
    `META_INSTAGRAM_ACCESS_TOKEN`, `META_THREADS_ACCESS_TOKEN`,
    `X_DAILY_BUDGET_USD`. Secrets remain only in local `.env` (`0600`) and
    memory, never in state snapshots, logs, CLI output, or echoed web
    fields.
  - The local host persists LifeLoop state across restarts in the existing
    host state directory, wakes on the core schedule (a persisted
    whole-window skip decision, then a non-top-of-hour time inside the
    window, with `browse` and `organize` actions), fetches through
    `buildFetchPlan` limits, feeds content to
    core `browse` / `decideContent`, records what was seen, shares at the
    core threshold in local chat with link and reason, writes bedtime
    diaries, schedules/resolves local-only appointments, and keeps
    quota-exhausted sleep from waking, fetching, posting, or initiating
    contact. Pushes go to the local page by default; browser notifications
    require explicit opt-in; Email/Webhook remain fields marked not
    implemented and cannot be enabled.
  - `src/local-host-ui.mjs` adds the disclosure card, one-click disable,
    write mode, proactive frequency, taste settings, push toggles, platform
    IDs/credentials (password fields, no echo), per-platform expandable
    guides, and a per-day windowsill page backed only by core
    `WindowsillBook` / `todayFootprint` results.
  - `scripts/first-run.mjs` prints the core disclosure and updated host
    summary; `scripts/local-host.mjs --check` reports the actual policy.
  - `INSTALL-ME-FIRST_zh-TW.md` adds a beginner-oriented API credential
    guide for YouTube, X, and Meta with official links, scopes, costs,
    quotas, token lifetimes, common failures, and stated uncertainties;
    README, SECURITY, CHANGELOG, `docs/host/state-contract.md`,
    `docs/write/platform-writes.md`, and `docs/persona/README.md` are
    synchronized. `docs/foundation/`, `docs/governance/future-adoption.md`,
    and `NOTICE.md` are unchanged.
  - Tests cover the above with mocks only; local Linux sandbox verification
    passes integrity, secret scan with 0 findings, 198/198 tests, and
    `local-host --check` / `--smoke`. Not verified with real platform
    credentials, real OAuth flows, manual browser notifications, or native
    Windows/macOS hosts. Not pushed.

- **Platform writes on by default with disclosure + life-loop core (level 2,
  stage 1: core and governance docs):**
  - `src/config.mjs` defaults to `readOnly: false`, `allowWrite: true`,
    `write: { enabled: true, mode: 'pending' }`; the three spellings must
    still agree, contradictory configs are rejected, and explicitly
    switching writes off remains valid.
  - New `src/write-policy.mjs` (exported by `src/index.mjs`): Traditional
    Chinese write disclosure (`WRITE_DISCLOSURE` / `getWriteDisclosure()`),
    notice timings (`first-run`, `settings`, `enable`), the persisted
    one-click-disable control-state contract (`one-click-disable` sets
    `writesDisabledByUser` and `disabledAt`; re-enabling requires
    `noticeAcknowledged`), policy resolution and config overrides,
    credential-key mapping, and pre-write checks (missing credential,
    disabled config, unsupported platform, X disabled or without a daily
    budget all refuse). The core supplies rules only; hosts own the UI,
    persistence, and scheduled fetches.
  - New `src/life.mjs` pure-logic life loop (imports only `src/core.mjs`,
    no `node:http` / `node:fs` / `node:os`, no network, no screen; exported
    by `src/index.mjs`): wake schedule (09:00–11:30 and 19:00–22:00, 1 per
    window, 2 per day, avoid top of hour ±10 min, 20% whole-window skip,
    `browse` /
    `organize` wake actions, `diary` bedtime); content decisions with
    share threshold 60, record threshold 30 (own constant), permanent
    dedupe, 7-day topic cooldown, and quota-exhausted sleep that records
    at most; taste profile; proactive contact policy (restraint /
    standard / active, quiet hours 22:30–07:30, always on with no off
    switch, 24h ignore backoff doubling only the minimum interval up to
    4x); typed memory (short-term 14 days / recall 5, long-term max 200 /
    recall 8, diary 90 days / recall 3, per-type recall switches);
    windowsill footprint by day; appointments (max 3, 30-minute spacing,
    never platform posting); push settings (local page default, browser
    notifications after user confirmation, email/webhook fields only and
    not implemented); write limits (2 per platform per day, 3 total,
    default `pending`); fetch plan (YouTube 2 keywords × 10, 10
    subscription videos, 10,000 units / 100 searches per day; X off by
    default and requiring a positive budget; Meta 10 per platform,
    personal accounts unsupported; 30 per platform per wake); and
    snapshot/restore.
  - Stage-1 hosts explicitly keep writes off: `src/local-host.mjs` and
    `scripts/minimal-host.mjs` build the companion with `readOnly: true`,
    `allowWrite: false`, `write: { enabled: false, mode: 'pending' }`; the
    existing local-host read-only copy and CLI text remain until stage 2
    adds the disclosure screen, one-click disable, and host integration.
  - Governance rule 1 now says writes are on by default, clearly
    disclosed, and one-click disableable; rule 2 ties authorization to
    that disclosure and host-owned mode choice. README, SECURITY,
    `docs/write/platform-writes.md`, `docs/host/state-contract.md`,
    `docs/persona/README.md`, and the beginner guide are synchronized.
    `docs/foundation/`, `docs/governance/future-adoption.md`, and
    `NOTICE.md` are unchanged.
  - New tests `test/write-policy.test.mjs` and `test/life.test.mjs`, plus
    updated write/default/layering assertions (pure-logic check for
    `life.mjs` and `write-policy.mjs`). Local Linux sandbox verification
    passes integrity, secret scan with 0 findings, and 152/152 tests;
    this commit has not been pushed or run through CI. No real platform
    credentials were used.
- **Review bare-domain spacing and separator follow-up (behavior unchanged):**
  - `src/host/requests.mjs` adds a whitespace-preserving `bareView` that
    removes `[ ] ( ) { } < > _ -` and U+2010–U+2015, restoring rejection of
    `example[.]com`, `example(.)com`, `example{.}com`, `example<.>com`,
    `example[.]com/pay`, `example_.com`, `example_.com/pay`, `example.-com`,
    `example.c-om`, `example.com-`, and `example\u2014.com`.
  - Adds `DOT_SPACED_BARE_DOMAIN_PATTERN` for a period followed by whitespace
    and a lowercase TLD (`example. com`, `example. com/pay`, `example。 com`,
    `example.\u3000com`, `example.\tcom`, `example.\ncom`,
    `example.\u00a0com`). Ordinary capitalized sentence periods (`Hello. World`,
    `Hello. World!`, `Good. News`, `Nice. Fun`, `Hello. Today`,
    `我學了 Hello. World`) remain allowed; a lowercase TLD after period+space
    (for example `hello. world`) is treated as domain-like and rejected.
  - Tests and docs updated; local Linux ARM64 sandbox verification passes
    133/133 tests. Commit `7d64260` was pushed to `review/installer`; CI run
    51999821836 passed all three jobs: Ubuntu and Windows succeeded on the
    first run, while macOS was initially cancelled before starting for runner
    capacity (not a test failure) and succeeded after re-running the failed
    job (2026-12-26T20:06:50Z–20:07:38Z), giving overall conclusion success.
- **Review sentence-period and word-form follow-up (behavior unchanged):**
  - `src/host/requests.mjs` separates explicit-link detection (a compact view)
    from bare-domain detection (a dot-normalized view that preserves ordinary
    whitespace) and adds a limited spaced-domain rule requiring whitespace
    before the dot. Normal English sentence periods (`Hello. World`,
    `Hello. World!`, `Good. News`, `Nice. Fun`, `Hello. Today`,
    `我學了 Hello. World`) are allowed again, while `example . com`,
    `example.com`, and `去 example.edu 看看` remain rejected.
  - Removed five non-IANA entries (`movies`, `sales`, `hotel`, `accounting`,
    `corp`) from the bare-domain TLD list; docs now call it a broad common
    IANA ccTLD/gTLD list, not a full IANA list.
  - Added English inflections `subscriber`/`subscribers`, `patron`/`patrons`,
    `donor`/`donors`, `sponsoring`, `sponsorships`, `billings`, `paypals`,
    `venmos`, `kofis`, and `cashapps`; tests cover them and confirm ordinary
    English `pay` in a normal sentence is still allowed.
  - Local Linux ARM64 sandbox verification passes 133/133 tests; this work
    was later included in the pushed `7d64260` commit (see above).
- **Review residual follow-up (Hangul fillers, common TLDs, word forms;
  behavior unchanged):**
  - `src/host/requests.mjs` removes Hangul fillers (U+115F, U+1160, U+3164,
    U+FFA0) before term matching; U+00AD soft hyphen and U+180E Mongolian
    vowel separator were already removed as format characters (`\p{Cf}`),
    and tests now cover them along with U+034F, U+2060, U+FEFF, and U+2800.
  - Bare-domain detection uses a broad common IANA ccTLD/gTLD list (including
    `edu`, `tv`, `be`, and `to`; the follow-up below removes five non-IANA
    entries), and English payment terms include inflected forms such as
    `subscriptions`, `subscribed`, `donations`, and `payments`. Docs state the
    list is broad but not a full IANA TLD list.
  - Mixed-script Unicode homoglyphs (for example Cyrillic U+0430, Cyrillic
    U+0455, or Greek U+03B1) remain a documented known limitation; no
    skeleton normalization is added.
- **Round-three residual fixes (N3, N5, N6; behavior unchanged):**
  - `src/allowlist.mjs` now blocks the entire IANA non-globally-reachable
    `2001::/23` block (instead of enumerating sub-ranges), while public
    `2001:4860:4860::8888` remains allowed; comments and tests updated.
  - `scripts/secret-scan.mjs` limits placeholder labels to a closed list of
    fixed low-entropy words plus exact fixture values; high-entropy values
    hidden in `test-...-token`, `api-...-key`, `client-...-secret`, or
    `your-...-token` labels are reported, while the repository scan stays
    clean.
  - `src/host/requests.mjs` normalizes with NFKD, removes combining marks
    (`\p{M}`), maps U+3002/U+FF61 ideographic full stops to `.` for link
    checks, catches common bare domains followed by Chinese text or punctuation,
    and collapses separators or spaces inside English payment terms
    (`s\u0301ubscribe`, `付\u0301費`, `pay pal`, `sub scribe`,
    `example。com/pay`). `sleepFarewell` uses the same filter, and default
    and ordinary affectionate lines remain allowed.
  - Docs corrected: fail-closed fresh install stops before creating the
    install folder and explains only on screen/console (no
    `INSTALL-RESULT.txt`); successful installs record the result file.
    `SECURITY.md`, persona docs, README, and the beginner guide match the
    new behavior.
- **Round-three review fixes (N1–N6, behavior unchanged):**
  - The core entry's recursive import graph no longer includes
    `src/host.mjs`: `StateStore`, `FileQuotaStore`, and `SchedulerHost` now
    live in the core-dependable `src/state.mjs` (used by the factory for
    optional `stateDir` persistence), while `src/host.mjs` remains only a
    compatibility re-export. `test/layering.test.mjs` recursively resolves
    imports and asserts the core graph excludes host modules and
    `node:http`/`node:https`/`node:http2`.
  - Fresh install is fail-closed when no official branch tree matches the
    installer package: `scripts/first-run.mjs` stops without downloading
    `main`, before creating the install folder, and explains why only in
    the console/screen (no `INSTALL-RESULT.txt` is written on this path).
  - `src/allowlist.mjs` blocks additional IANA special-purpose IPv6 ranges
    (the entire `2001::/23` block, plus SRv6, Dummy IPv6 prefix, and related
    ranges) and rejects every non-canonical IP-like host literal (short
    dotted forms, bare integer, hex) before DNS lookup.
  - `scripts/secret-scan.mjs` limits placeholder skipping to exact fixture
    values, fixed low-entropy placeholder labels from a closed word list,
    and low-entropy values, so high-entropy keys containing `example`,
    `dummy`, `fake`, `sample`, or `xxxx`, or hidden in `test-...-token`
    style labels, are reported.
  - `src/host/requests.mjs` normalizes NFKD, removes combining marks and
    zero-width characters, normalizes ideographic full stops for link
    checks, handles punctuation/separator or word-space obfuscation
    including separated English letters, and applies the same filter to
    `persona.host.sleepFarewell`.
- **Core/host layer split (behavior unchanged):** the core entry
  (`src/index.mjs`) no longer exports host modules (`host.mjs`,
  `requests.mjs`, `local-host.mjs`); host code loads from the new host entry
  (`src/host-entry.mjs`, package export `./host`). Core persona validation
  (`src/persona.mjs`) validates the persona body only and accepts/ignores the
  optional `host` block; host-layer validation lives in
  `src/host/persona.mjs` (`validatePersonaHost`, `validateHostPersona`) and
  keeps the secret check and payment/subscription/link filter. The
  ask-for-a-treat module moved from `src/requests.mjs` to
  `src/host/requests.mjs` and is pure logic with no `node:http`, `node:fs`, or
  `node:os` dependency. The state implementation used by the core lives in
  `src/state.mjs` (it uses Node filesystem APIs for optional persistence),
  while the local web host also uses Node HTTP. The
  core exposes state facts such as `classifyModelFailure()` and
  share-desire interaction updates instead of deciding request behavior.
  `scripts/first-run.mjs` lists the new host-layer files; layering regression
  tests cover the split. State file formats and all request behavior
  (0.001 probability, pools, 7-day cooldown, per-scene toggles, quota-only
  sleep scene, custom-line filtering) are unchanged.
- **Installer guide plain-language pass and fresh-install source matching:**
  the beginner guide explains terms and labels mockups; `scripts/first-run.mjs`
  computes the installer package's Git tree and installs the official branch
  head whose tree matches it; if no branch matches, it stops without
  downloading `main` and explains the reason in the console only (no
  `INSTALL-RESULT.txt` on that path), so a fresh double-click install from
  `review/installer` gets that branch's local-host files. Successful installs
  write `INSTALL-RESULT.txt`, which records the source branch, package tree,
  and whether it matched. A fresh-install end-to-end test uses a local mock
  GitHub API; real Windows/macOS double-click flows remain unverified.
- **Bundled local host (`scripts/local-host.mjs`, `src/local-host.mjs`):**
  loopback-only web settings/chat page, private local channel, reads `.env`
  and `persona.local.json`, persists host state separately from core state
  and resumes after restart. Supports local OpenAI-compatible models
  (no subscription or key needed) and cloud providers with free tiers
  (no card collection, no auto-charge). Restrained proactive messages based
  on the persona's active windows and share desire; proactive ticks are
  single-flight and recheck sleep, time window, and cooldown after awaits.
- **Graceful sleep and wake:** on quota exhaustion or an unreachable model,
  the companion says a hardcoded (persona-overridable) goodbye, default
  `我餓到無法動了，去睡覺囉`, stops calling the model, does not pretend to
  reply, and keeps memory/diary. Sleeping chat does not call the model or
  auto-wake (`autoWakeOnChat` defaults to false); an explicit wake/reconnect
  action or a saved model-setting change probes once and greets after
  success. Posting stays disabled in the local host.
- **Two ask-for-a-treat scenes (`src/host/requests.mjs`):** the sleep scene
  triggers with probability 0.001 only when the companion goes to sleep
  because the model quota is exhausted (not on connection failures); the
  daily scene triggers with probability 0.001 after a normal chat reply.
  Each uses a separate hardcoded line pool and separate trigger/cooldown
  records, can be disabled independently, never includes payment or
  subscription links, and cools down for seven days only for the scene that
  was refused or ignored. Persona `host.sleepFarewell`,
  `host.sleepRequestLines`, and `host.dailyRequestLines` allow customization;
  custom request lines with payment/subscription wording or links/URLs are
  rejected.
- **Security fixes (authorized `src/` changes):** image URLs are canonicalized
  (`canonicalPublicImageUrl`) to reject backslashes, control characters,
  percent-encoded authority, userinfo, non-standard ports, fragments, and
  non-public hosts; the canonical URL is sent and stored in the journal.
  DNS must map only to public addresses (`assertPublicImageUrl`); embedded
  IPv6 forms such as `::7f00:1`, IPv4-mapped/translated, NAT64, 6to4,
  Teredo, ULA, link-local, and reserved ranges are blocked, along with
  `192.31.196.0/24`, `192.52.193.0/24`, `192.88.99.0/24`, and
  `192.175.48.0/24`; trailing-dot hostnames are normalized and leading-zero
  or non-canonical IPv4 literals are rejected. The check repeats before
  dispatch in `MetaAdapter` and `WriteService`, and a failed re-check marks
  the write `failed` (new `pending -> failed` journal transition) without
  entering `dispatching`. `WriteService.preview()` is synchronous and
  reports `dnsChecked: false`; DNS runs at submit/confirm. The check is
  best-effort for the initial URL: DNS rebinding and HTTP redirects at
  platform fetch time cannot be pinned locally (documented in SECURITY.md).
- **Local-host hardening:** per-response CSP nonce (no `unsafe-inline`),
  escaped script JSON for the token and line separators, validated loopback
  base URL (rejects backslashes/whitespace/control characters/userinfo/query/
  hash), `.env` key written only after the model builds successfully, and
  single-flight proactive ticks.
- **Local-only secret scan (`scripts/secret-scan.mjs`):** runs in
  `scripts/check.mjs`, reads only local files, never uploads contents,
  reports file/line/type without values, and exits non-zero on findings.
  Added detection for `github_pat_` tokens, JWTs, and AWS secret access key
  assignments; placeholder matching is limited to exact fixture values,
  fixed low-entropy placeholder labels from a closed word list, or
  low-entropy values instead of matching a short substring or arbitrary
  alphanumeric label segments.
- **CI and docs:** CI run 51950895518 on `main` `639313d` passed Ubuntu,
  Windows, and macOS. On `review/installer`, run 51979383362 on `2c10fd4`
  also passed all three jobs. At the previous stage, the branch HEAD
  `7d64260` was pushed to `review/installer`; run 51999821836 passed all
  three jobs: Ubuntu and
  Windows succeeded on the first run, while macOS was initially cancelled
  before starting due to runner capacity (not a test failure) and succeeded
  after re-running the failed job (2026-12-26T20:06:50Z–20:07:38Z), giving
  overall conclusion success. Earlier run 51979648605 on `0c05a59` failed
  overall because the macOS job was cancelled before starting for runner
  capacity (Ubuntu and Windows passed). Docs state exact per-commit status.
  At that stage, this documentation-only update commit itself had not been
  run through CI; current-stage push and CI status are recorded in the entry
  at the top of this Unreleased section. Local Linux ARM64 sandbox
  verification then passed integrity, secret scan, and 133/133 tests.
- Still unverified: Windows/macOS native double-click and Gatekeeper,
  three-platform CI for that earlier documentation-only commit, real platform
  credentials/writes, real model connections, DNS rebinding/redirect residual
  risk, and real browser screenshots.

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
