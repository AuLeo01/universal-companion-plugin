# Universal Companion Plugin

本文件有繁體中文與英文雙語。/ This document is available in Traditional Chinese and English.

## 繁體中文

### 開始前先確認

這是插件核心，加上一個內建的**本地宿主**（`scripts/local-host.mjs`）：它只在這台電腦的 `127.0.0.1`（localhost）上提供設定與聊天網頁，讓你選模型（自己電腦跑的本機模型，或雲端服務的免費額度）並私下聊天；它會讀 `.env` 與 `persona.local.json`、把狀態存在本機、重開接續，也能透過官方 API 讀取你設定好的 YouTube／X／Meta 帳號、把草稿先停在待確認；寫入預設開啟（`pending` 模式，草稿等你確認），並有核心告知與重啟後仍保留的一鍵關閉。它不是完整社群 App，本倉庫目前仍沒有內建完整社群介面，也沒有官方相容宿主清單。另有一個唯讀示範宿主（`scripts/minimal-host.mjs`）用來確認核心能載入。新手請依[新手安裝指南](INSTALL-ME-FIRST_zh-TW.md)雙擊啟動檔；若缺少或 Node.js 版本太舊，啟動器會開官方下載頁並在安裝後自動重檢。安裝器每次執行都解析當時的官方來源，並為該次安裝固定單一 commit/tree、逐檔比對 Git blob SHA，再執行官方測試。SHA256SUMS 只代表本機檔案完整性，不證明來源真偽。README 的 Smallest working example 是開發者 API 範例，依設定可能需要平台憑證，並非宿主安裝或連接步驟。 深夜不打擾（安靜時段）預設 22:30–07:30，可在安裝問答、聊天或設定畫面修改；聊天更改只接受三種固定句型並直接寫入，不符句型會回問並附範例；時間判斷依使用者時區，預設自動抓取作業系統／瀏覽器時區，抓不到時會明說並請你從設定畫面的下拉清單選，不自行猜。

### 通用版陪伴插件

大家應該看過那種 AI 陪伴插件吧，就是 AI 有自己的作息、心情，偶爾
還會跳出來說「欸你看這個超有趣」的那種。這個是通用版，台灣也能用，
接的是 YouTube、X、Meta 的官方 API，不用偷偷摸摸登入別人的 cookie，
也不爬人家網站，走的都是平台開好的正門。

它會照作息生活（安靜時段預設 22:30–07:30，可自己設定；這段時間不主動聯繫、不自動平台發文也不推送，但你來找它聊天時仍會回覆；深夜與作息窗重疊時作息窗只保留剩餘部分，蓋滿則取消當天該窗）、記東西會附
來源、有公開日記和私人日記、還會自己去找符合它口味的內容。發文、
回留言、按讚當然是主要玩法。寫入**預設開啟**（`pending` 模式），
但每個宿主都必須清楚告知會寫什麼、可能有什麼費用風險、怎麼關，並
提供一鍵關閉（關閉狀態重啟後仍保留）；沒有平台憑據就不會寫入。
宿主也可以明確把寫入關掉。

### 裡面有什麼

- 作息時段（偶爾還會耍廢跳過）、心情慢慢回穩、分享欲門檻：想分享
  的感覺夠強才分享，分享完冷卻一下，免得洗版洗到你想封鎖它。
- 安靜時段與時區：安靜時段（深夜不打擾）預設 22:30–07:30，可跨午夜；安裝問答、聊天、設定畫面共用同一份設定，以最後一次修改為準；設定畫面與安裝問答的填寫方式不變。聊天更改只接受三種固定句型：`安靜時段改成 23:00 到 07:00`、`以後晚上十一點後不要吵我`、`深夜不要打擾我，23:00 到 07:00`。時間可用 24 小時制或上午／下午／晚上加點數（例如 `晚上11點`、`上午七點半`）；句型 2 只有一個時間，表示開始改成該時間、結束維持目前設定；句型 1、3 是完整區間，句型 3 的逗號與「深夜不要打擾我」在前。符合句型時直接寫入，不先提候選，並回覆新區間與更改方式（例如「安靜時段改成晚上23:00到隔天07:00……要再改，請照固定句型說：安靜時段改成 23:00 到 07:00、以後晚上十一點後不要吵我、深夜不要打擾我，23:00 到 07:00」），讓使用者當下可見、可改；新區間與目前相同時回覆已經是該區間、不用改。候選只對緊接下一句有效：只有在已有候選時，緊接的下一句是「可以」「好」或「確定」（只容許前後空白與句尾的「。」「！」「!」，問號與省略號不算同意）才算同意，使用者同意才寫入候選；其他任何回覆都會立即清除候選、不寫入，包括「好吧」「好啊」「好喔」「好的」「嗯」「對」「沒問題」「可以喔」「同意」「OK」「好的，謝謝」等變體、模糊說法（如「晚一點」「再晚一點」「早一點」）與否定（如「不要」「太早了，不要」「先不要，謝謝」「不要改太多」「不要改時間」「不要改了吧」「不改」「先不改」「暫時不改」「先別改」「先不用」「不要改動」「不要改設定」「這個設定不要改」「我不要改這個設定」「算了」「算了吧」「太早了呢」）。拒絕時回覆安靜時段維持目前區間；其他非同意回覆（含變體與模糊說法）會清除候選並回問，請使用者回「可以」或重說固定句型；未認出更改意圖的一般聊天照一般聊天回覆，也會清除候選。候選不跨句、不跨重開、不跨主動訊息：一般聊天、被安全閘門擋下的訊息、睡眠中送出的訊息、重開宿主或穿插主動訊息都會清除候選；候選存在時收到新的固定句型，直接以新句型寫入，不保留舊候選；在設定畫面改安靜時段也會清除候選。不符合固定句型、含否定、模糊、多個區間、含其他內容或無關排程的句子都不是更改請求：帶有安靜時段線索或更改時間線索的句子會回問並附三種固定句型範例，不寫入，並清除舊候選；單純提到時間範圍而沒有安靜時段或更改線索的句子（例如「8:00到10:00要開會」「明天8:00到10:00要開會」）與完全無關的聊天照一般聊天回覆。禮貌的「請勿打擾」「勿打擾」「不要打擾」等短句（含句尾語氣詞，例如「不要打擾我了」「別吵我啦」「不要吵我好不好」）、搭配安靜時段或更改線索的日移詞（隔天／次日／明天等）或時段詞（早上／凌晨／中午／傍晚等），以及模糊更改（改晚一點、調整成早一點等）的句子也一樣只回問、不寫入；單純的時間範圍（如「8:00到10:00要開會」「明天8:00到10:00要開會」）與「不要打擾他」這類一般聊天照一般回覆。未認出更改意圖的句子進一般聊天；模型口頭回應不寫入設定；設定畫面與窗台足跡顯示目前安靜時段（窗台含設定時區），可核對實際區間；聊天直接寫入或設定修改後，設定畫面的安靜時段欄位與窗台顯示會同步更新（正在編輯或已修改但尚未儲存的欄位暫不覆寫）。安靜時段只擋主動聯繫、自動平台發文（屬主動行為）與推送，不擋回覆你。深夜優先：安靜時段與作息窗重疊時，作息窗只保留剩餘部分（裁切），不順延、不補發；作息窗中途遇到安靜時段時，若該窗已有喚醒計畫，會標記為待重排，安靜結束後不立即補醒，而是在同窗剩餘時間重新挑一個未來時間（重排前先檢查每窗與每日上限；沒有可用時間或已達上限就跳過該窗）；若當時尚無喚醒計畫，安靜結束後照一般流程先擲整窗跳過機率，再挑時間；安靜時段蓋滿整個醒來窗時，該窗直接取消（當天不醒）；深夜結束不連續主動聯繫，冷卻與每日上限照常計算；跨午夜的作息窗，每窗喚醒次數以作息窗開始日期跨日累計（不會因換日重置），每日上限仍按日曆日計算。時區預設自動抓取作業系統／瀏覽器時區，也可在設定畫面的下拉清單更改；深夜區間、作息窗、主動聯繫、日記與窗台日期都依此時區計算，改後立即生效。
- 生活閉環核心（`src/life.mjs`，純邏輯，由 `src/index.mjs` 匯出）：
  作息與醒來時段（含跳過隨機）、看內容決策、會從你的回應學習的口味
  設定、分享門檻與同主題冷卻、可按天查詢的窗台足跡、永遠開啟（沒有
  關閉選項）的主動聯繫政策、短期記憶升級長期記憶、預約、推送方式
  設定，以及含各平台上限的抓取計畫。說明見
  [`docs/persona/README.md`](docs/persona/README.md#生活閉環核心)。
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
- **發文（預設開啟並明確告知）**：X 發文／回覆／點讚（扣每日預算）、Facebook
  粉專／Instagram 商業帳號／Threads 發文、YouTube 留言／回覆／
  按讚（扣 YouTube 每日配額，就是 Google 每天給你的額度）。兩種
  模式：`pending`（預設）草稿等你點頭，`auto` 直接發（發了什麼你自己
  負責）。宿主必須在首次使用、設定頁與啟用控制顯示核心的寫入告知，
  並提供關閉狀態會保存的一鍵關閉（`src/write-policy.mjs`）。有預覽功能可以先看它到底要發什麼；如果發到一半不確定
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

請依[新手安裝指南](INSTALL-ME-FIRST_zh-TW.md)選擇 Windows、macOS 或 Linux 的雙擊啟動檔。新手流程不需 GitHub 經驗或輸入終端機命令；它會先算安裝包的 Git tree，挑選 Git tree 完全相同的官方分支版本（例如從 `review/installer` 安裝包會對到該分支；找不到相符分支時會停止，不會建立安裝資料夾或改裝官方 `main`，只在畫面／console 說明原因，不會寫入 `INSTALL-RESULT.txt`），為該次安裝固定版本、執行測試，再用問答引導可選的金鑰與 persona 設定。金鑰保存在本機 `.env` 純文字檔，persona 通過官方 validator 後存為 `persona.local.json`；內建本地宿主會讀取這兩個檔案並傳入插件，其他宿主也須自行載入。安裝完成後，安裝器可以開啟**本地宿主（本機網頁）**（`scripts/local-host.mjs`），或之後在已安裝資料夾再雙擊同一啟動檔開啟；它不會重新安裝，只會先做本機完整性檢查。本地宿主只綁 `127.0.0.1`，提供設定、聊天、睡眠／喚醒、兩場景撒嬌台詞、平台寫入告知與一鍵關閉、生活閉環、窗台足跡，以及有憑據時的平台讀取與待確認草稿；沒有憑據的平台不讀不寫，X 預設關閉，Meta 個人帳號不支援。唯讀示範宿主（`scripts/minimal-host.mjs`）仍保留，用來確認插件核心能載入；本專案仍沒有內建完整社群介面，也沒有官方相容宿主清單。問答除了金鑰與 persona，也會問安靜時段的開始與結束時間（可略過；略過時畫面會明說使用預設 22:30–07:30）與時區（預設自動抓取作業系統時區；抓不到時明說並請你輸入 IANA 名稱或稍後從設定畫面的下拉清單選，不自行猜）；答案寫入安裝資料夾的 `host-settings.json`，本地宿主第一次啟動且尚無宿主狀態時讀取套用。Windows 與 macOS 尚未原生測試，詳細平台狀態及限制請看新手指南。

### 本地宿主（本機網頁）

**分層與移植邊界：**核心入口 `src/index.mjs` 只匯出核心邏輯，其遞迴 import graph（程式載入時會追到的檔案）不含 `src/host.mjs`、本地宿主模組、`src/host/requests.mjs`、`src/host/persona.mjs`，也不含 `node:http`／`node:https`／`node:http2`。`StateStore`、`FileQuotaStore` 與 `SchedulerHost` 的實作放在核心可依賴的 `src/state.mjs`，因為核心 factory 需要它支援可選的 `stateDir` 落盤（核心會透過這個模組使用 Node 檔案系統）；`src/host.mjs` 只保留為相容 re-export。宿主 API（本地宿主、宿主層人設驗證與兩場景撒嬌）由宿主入口 `src/host-entry.mjs` 載入（套件匯出 `./host`）。核心人設驗證 `src/persona.mjs` 只驗人設本體並忽略選填的 `host` 區塊；本地宿主在 `src/host/persona.mjs` 驗證 `persona.host`。撒嬌台詞池、0.001 機率、冷卻紀錄與觸發決定都在純邏輯的 `src/host/requests.mjs`（不依賴 `node:http`／`node:fs`／`node:os`）；核心只提供狀態事實，例如模型失敗分類與分享欲的互動更新。核心保留排程、心情、分享欲、記憶、日記與配額狀態；宿主保留呈現與互動狀態，例如睡眠狀態、撒嬌紀錄、本機聊天訊息與主動留言時間。未來生活迴圈若需要記住互動、睡眠或拒絕事件，應由宿主把這些事件當成事實回報核心，而不是讓撒嬌模組決定核心行為。

在已安裝資料夾雙擊平台啟動檔，或在終端機執行：

```sh
node scripts/local-host.mjs          # 啟動本機網頁並開啟瀏覽器
node scripts/local-host.mjs --check  # 只顯示摘要，不啟動伺服器
node scripts/local-host.mjs --smoke  # 短暫啟動後關閉（測試用）
npm run local-host                   # 同第一行
```

網頁（`http://127.0.0.1:<port>/`）可選模型來源（`local`、`openai`、`anthropic`、`gemini`）、模型名稱、本機端點、API 金鑰與兩個撒嬌開關，然後在私人通道聊天。它也會顯示核心寫入告知（首次使用、設定頁與啟用控制）、重啟後仍保留的一鍵關閉、寫入模式（`pending`／`auto`）、主動聯繫頻率與政策欄位（安靜時段、冷卻、每日上限、久未互動門檻）、分享門檻與主題冷卻、醒來時段／次數、抓取上限（含 YouTube 留言上限）、記憶保留與召回、預約、每日寫入上限、召回開關、口味關鍵字與帳號、各平台憑據欄位（密碼欄、不回顯現值）、本機／瀏覽器推送設定、時區下拉清單（IANA 時區；預設自動抓取作業系統／瀏覽器時區，抓不到時明說並請你從清單選，不自行猜；改後立即生效），以及按天回看的窗台足跡。非預設本機端點必須是 loopback，並需勾選「我了解這是我自己的本機端點」。在網頁輸入的 API 金鑰與平台憑據只寫入本機 `.env`（POSIX 權限 `0600`）並留在記憶體，不出現在狀態檔、網頁快照或 CLI 輸出；每次啟動的工作階段 token 只存在記憶體。平台憑據欄位旁有可展開的中文說明與官方連結，完整新手步驟見新手指南。

- **生活閉環：** 宿主會把 `LifeLoop` 快照跨重啟保存（含各時間窗的醒來計畫），定時在核心醒來時段（09:00–11:30、19:00–22:00）動作；每個時間窗開始先決定並保存是否跳過整個時間窗（預設 20%），否則在窗內挑非整點時間醒來，執行 `browse` 與 `organize`，依核心 `buildFetchPlan` 上限抓取（YouTube 留言讀取受 `commentsPerVideoMax`／`maxVideosWithComments` 限制，預設 3 支影片 × 3 則留言，遇配額或 429 停止），內容交核心決定記下／分享／發文／沉默，記錄到窗台足跡、寫睡前日記、執行到期的本機預約，並把結果回報核心。分享與發文結果會寫入核心記憶與日記。睡眠期間不醒、不抓、不主動發文、不主動留言；抓取途中入睡會停止後續平台、關鍵字、留言與帳號請求，平台寫入前（含 X OAuth refresh 完成後、實際 HTTP 送出前）也會再檢查睡眠，入睡就維持待確認不送出。若送出結果為已送出後才發現角色已入睡，會如實標示送出期間入睡（`sentDuringSleep`），保留已送出紀錄與日記、不記為使用者手動觸發，也不重送。作息窗、醒來時間、日記與窗台日期都依設定的時區計算（`settings.timezone`），改時區後立即生效；睡前日記以設定的安靜時段作為夜間界線，每天只寫一次。深夜優先：安靜時段與作息窗重疊時，作息窗只保留剩餘部分（裁切），不順延、不補發；作息窗中途遇到安靜時段時，若該窗已有喚醒計畫，會標記為待重排，安靜結束後不立即補醒，而是在同窗剩餘時間重新挑一個未來時間（重排前先檢查每窗與每日上限；沒有可用時間或已達上限就跳過該窗）；若當時尚無喚醒計畫，安靜結束後照一般流程先擲整窗跳過機率，再挑時間；安靜時段蓋滿整個醒來窗時該窗直接取消（當天不醒）；深夜結束不連續主動聯繫，冷卻與每日上限照常計算；跨午夜的作息窗，每窗喚醒次數以作息窗開始日期跨日累計（不會因換日重置），每日上限仍按日曆日計算。
- **安靜時段與時區：** 安靜時段預設 22:30–07:30，儲存在 `settings.life.proactive.quietStart`／`quietEnd`；安裝問答（寫入安裝資料夾的 `host-settings.json`，首次啟動且尚無宿主狀態時套用）、聊天與設定畫面共用同一份設定，以最後一次修改為準；設定畫面與安裝問答的填寫方式不變。聊天更改只接受三種固定句型：`安靜時段改成 23:00 到 07:00`、`以後晚上十一點後不要吵我`、`深夜不要打擾我，23:00 到 07:00`。時間可用 24 小時制或上午／下午／晚上加點數（例如 `晚上11點`、`上午七點半`）；句型 2 只有一個時間，表示開始改成該時間、結束維持目前設定；句型 1、3 是完整區間，句型 3 的逗號與「深夜不要打擾我」在前。符合句型時直接寫入，不先提候選，並回覆新區間與更改方式（例如「安靜時段改成晚上23:00到隔天07:00……要再改，請照固定句型說：安靜時段改成 23:00 到 07:00、以後晚上十一點後不要吵我、深夜不要打擾我，23:00 到 07:00」），讓使用者當下可見、可改；新區間與目前相同時回覆已經是該區間、不用改。候選只對緊接下一句有效：只有在已有候選時，緊接的下一句是「可以」「好」或「確定」（只容許前後空白與句尾的「。」「！」「!」，問號與省略號不算同意）才算同意，使用者同意才寫入候選；其他任何回覆都會立即清除候選、不寫入，包括「好吧」「好啊」「好喔」「好的」「嗯」「對」「沒問題」「可以喔」「同意」「OK」「好的，謝謝」等變體、模糊說法（如「晚一點」「再晚一點」「早一點」）與否定（如「不要」「太早了，不要」「先不要，謝謝」「不要改太多」「不要改時間」「不要改了吧」「不改」「先不改」「暫時不改」「先別改」「先不用」「不要改動」「不要改設定」「這個設定不要改」「我不要改這個設定」「算了」「算了吧」「太早了呢」）。拒絕時回覆安靜時段維持目前區間；其他非同意回覆（含變體與模糊說法）會清除候選並回問，請使用者回「可以」或重說固定句型；未認出更改意圖的一般聊天照一般聊天回覆，也會清除候選。候選不跨句、不跨重開、不跨主動訊息：一般聊天、被安全閘門擋下的訊息、睡眠中送出的訊息、重開宿主或穿插主動訊息都會清除候選；候選存在時收到新的固定句型，直接以新句型寫入，不保留舊候選；在設定畫面改安靜時段也會清除候選。不符合固定句型、含否定、模糊、多個區間、含其他內容或無關排程的句子都不是更改請求：帶有安靜時段線索或更改時間線索的句子會回問並附三種固定句型範例，不寫入，並清除舊候選；單純提到時間範圍而沒有安靜時段或更改線索的句子（例如「8:00到10:00要開會」「明天8:00到10:00要開會」）與完全無關的聊天照一般聊天回覆。禮貌的「請勿打擾」「勿打擾」「不要打擾」等短句（含句尾語氣詞，例如「不要打擾我了」「別吵我啦」「不要吵我好不好」）、搭配安靜時段或更改線索的日移詞（隔天／次日／明天等）或時段詞（早上／凌晨／中午／傍晚等），以及模糊更改（改晚一點、調整成早一點等）的句子也一樣只回問、不寫入；單純的時間範圍（如「8:00到10:00要開會」「明天8:00到10:00要開會」）與「不要打擾他」這類一般聊天照一般回覆。未認出更改意圖的句子進一般聊天；模型口頭回應不寫入設定；設定畫面與窗台足跡顯示目前安靜時段（窗台含設定時區），可核對實際區間；聊天直接寫入或設定修改後，設定畫面的安靜時段欄位與窗台顯示會同步更新（正在編輯或已修改但尚未儲存的欄位暫不覆寫）。安靜時段只擋主動聯繫、自動平台發文（屬主動行為）與推送，不擋回覆使用者，也不擋你確認的草稿寫入；跨午夜區間（例如 22:30–07:30）正確處理。深夜優先：安靜時段與作息窗重疊時，作息窗只保留剩餘部分（裁切），不順延、不補發；作息窗中途遇到安靜時段時，若該窗已有喚醒計畫，會標記為待重排，安靜結束後不立即補醒，而是在同窗剩餘時間重新挑一個未來時間（重排前先檢查每窗與每日上限；沒有可用時間或已達上限就跳過該窗）；若當時尚無喚醒計畫，安靜結束後照一般流程先擲整窗跳過機率，再挑時間；安靜時段蓋滿整個醒來窗時，該窗直接取消（當天不醒）；深夜結束不連續主動聯繫，冷卻與每日上限照常計算；跨午夜的作息窗，每窗喚醒次數以作息窗開始日期跨日累計（不會因換日重置），每日上限仍按日曆日計算。時區預設自動抓取作業系統時區（安裝時）或瀏覽器時區（宿主抓不到時由網頁回報），來源標示為 `detected`／`installer`／`browser`／`user`；設定畫面提供 IANA 時區下拉清單，改後所有時間判斷立即依新時區；抓不到時顯示「抓不到系統時區，請從下拉清單選擇，不會自行猜。」；無效的時區名稱會被拒絕。核心的排程、作息窗與主動聯繫政策可接受選填的 `timezone`；未傳入時沿用主機本機時間，內建本地宿主一律傳入設定時區。
- **主動留言：** 宿主執行期間，角色會依核心主動聯繫政策（頻率檔位、安靜時段、冷卻、每日上限、被忽略降頻）在人設活躍時段內有節制地留言：久未聯繫的關心、依分享欲的分享或醒來報平安，不會洗版。久未聯繫門檻用可調的 `longSilenceMs`（預設 24 小時），且仍計入所選頻率檔位的每日上限（節制 1、標準 3、積極 6，除非另行覆寫）、最小間隔與冷卻，不是額外多給的每日一次。安靜時段預設 22:30–07:30，可跨午夜，依使用者時區計算；只擋主動聯繫、自動平台發文（屬主動行為）與推送，不擋你來聊天時的回覆。
- **兩場景撒嬌：** 睡眠場景只在角色因模型額度耗盡去睡覺時以 0.001 機率出現（模型連不上等其他睡眠原因不觸發）；日常場景在正常聊天回覆後以 0.001 機率出現。兩場景各有寫死的台詞池、各自記錄觸發與冷卻、可各自關閉；被拒絕或忽略只讓該場景冷卻 7 天。台詞不附付費或訂閱連結、不由模型生成；可用 `persona.host.sleepRequestLines`／`dailyRequestLines` 自訂，但含付費／訂閱詞形（含 `subscriptions`、`subscribers`、`patrons`、`donors`、`sponsoring`、`sponsorships`、`billings`、`paypals`、`venmos`、`kofis`、`cashapps` 等）、連結／網址或常見裸網域（廣泛的常見 IANA ccTLD／gTLD 清單，非完整 IANA 清單；包含組合重音、零寬／格式字元、Hangul filler、表意句點、標點、字母間分隔符、英文詞內空白，以及括號／底線／連字號／破折號拆字如 `example[.]com`、`example_.com`、`example.-com`、`example\u2014.com`）的自訂台詞會被拒絕；普通英文句點句（如 `Hello. World`）仍允許，但 `example . com`、`example. com`、`example. com/pay`、`example。 com`、`example.\u3000com` 等間隔寫法仍會被拒。句點後空白規則只把「小寫 TLD」視為網域，因此小寫句尾如 `hello. world` 會被當網域拒絕，大寫開頭的普通句點句仍允許。同形字（homoglyph）混用（例如 Cyrillic U+0430 或希臘 U+03B1）仍是已知限制。
- **睡眠與喚醒：** 模型額度耗盡或連不上時，角色說道別台詞（預設「我餓到無法動了，去睡覺囉」，可用 `persona.host.sleepFarewell` 自訂，且同樣要通過付費／訂閱／連結過濾）後進入睡眠；睡眠期間不呼叫模型、不因送訊息而自動叫醒、不假裝回覆、不主動發文；已在送出中的請求若平台接受會如實標示 `sentDuringSleep`（保留已送出紀錄、不重送），記憶與日記照常保存。按「叫醒／重新連線」或儲存模型設定變更（模型來源、名稱、本機端點或金鑰）時才會嘗試探測，成功即醒來先報平安。
- **狀態位置：** `stateDir/host/state.json`（宿主設定含寫入模式、主動頻率、時區 `settings.timezone` 與來源 `settings.timezoneSource`、口味、推送、平台 ID；訊息；日記；睡眠；撒嬌紀錄；寫入控制狀態；生活閉環快照；上次分享（`lastShare`）；上次推送；待確認草稿中介資料；記憶體中的安靜時段候選 `pendingQuietHours`（只對緊接下一句有效，重開、一般聊天、被安全閘門擋下的訊息、睡眠中送出的訊息或主動訊息即清除，不寫入狀態檔）；統計；`settings.life` 可調生活設定）與 `stateDir/core/state.json`（核心狀態），預設在 `UCP_STATE_DIR` 或各平台資料夾（Windows `%APPDATA%\UniversalCompanion`、macOS `~/Library/Application Support/UniversalCompanion`、Linux `$XDG_DATA_HOME/universal-companion` 或 `~/.local/share/universal-companion`）。安裝問答另把安靜時段與時區寫到安裝資料夾的 `host-settings.json`（POSIX `0600`，已存在則不覆寫），只在宿主尚無狀態檔時作為預設值讀取。詳見 [`docs/host/state-contract.md`](docs/host/state-contract.md)。
- **安全：** 只綁 `127.0.0.1`，檢查 `Host` 標頭與連線來源，`/api/*` 需要每次啟動的 token 標頭與相符的本機 `Origin`；網頁自包含，每次回應使用隨機 CSP nonce（不使用 `unsafe-inline`），token 以安全 JSON 轉義嵌入，本機端點網址經驗證，主動留言排程為 single-flight 並在 await 後重檢睡眠、時段與冷卻。寫入依核心政策：預設開啟但為 `pending` 草稿、顯示告知、一鍵關閉會持久保存、重新啟用要再次確認告知、沒有憑據的平台不寫入；平台憑據只留在 `.env`（POSIX `0600`）與記憶體，不進狀態檔、網頁快照、日誌或 CLI 輸出；權杖更新只走 allowlist 內的官方端點；X 輪替後的 refresh token 由宿主以 `0600` 原子寫回 `.env`，不記日誌、不輸出、不進狀態檔；Email／Webhook 只留欄位標「未實作」，X 預設關閉且要填正數每日上限，Meta 個人帳號不支援。時區只接受 IANA 名稱（以 `Intl` 驗證），無效值拒絕；聊天修改安靜時段只認三種固定句型，符合時直接寫入設定並回覆新區間與更改方式；候選只存在記憶體、只對緊接下一句有效，只有「可以」「好」或「確定」（只容許前後空白與句尾「。」「！」「!」，問號與省略號不算同意）才算同意，使用者同意才寫入，其他回覆、被安全閘門擋下的訊息、睡眠中送出的訊息、重開或主動訊息都會清除候選；設定只在本機狀態檔，不送往平台。
- **唯讀示範宿主：** `node scripts/minimal-host.mjs --check` 仍可作為上面描述的最小唯讀範例。
- **模型費用：** 本機模型免費、無額度；雲端模型使用你自己的 API 金鑰與免費額度。本地宿主不收集卡片、不會自動扣款；各服務的計費與免費額度限制仍由你自行確認。

**CI 狀態（2026-12-27）**：`main` 的 `bb417bf`（CI run 52044538316）Ubuntu、Windows、macOS 三個 job 全部通過；`639313d` 為備份分支 `backup/v0.5-main-639313d` 的歷史狀態（CI run 51950895518 三平台通過）。`review/installer` 的 `2c10fd4`（CI run 51979383362）三個 job 也全部通過；上一個階段已推送到 `review/installer` 的 `7d64260`（CI run 51999821836）三平台全部通過：Ubuntu、Windows 首次即通過，macOS job 首次因 GitHub 託管機器沒有容量、在開始前被取消（不是測試失敗），重跑 failed job 後通過（2026-12-26T20:06:50Z–20:07:38Z），整體 conclusion success。較早的 `0c05a59`（CI run 51979648605）整體失敗，原因是 macOS job 同樣因機器容量在開始前被取消（Ubuntu、Windows 通過）。先前階段推送到 `review/installer` 的 `ea7bd98`（CI run 52080697775）Ubuntu、Windows、macOS 三個 job 全部通過（整體 conclusion success）；前一個提交 `c3a34ea`（內容同 `cf26c17`）的 CI run 52079693668，Ubuntu、macOS 通過，Windows 因 `test/local-host.test.mjs` 兩個 POSIX 檔案模式斷言失敗，由 `ea7bd98` 修正後通過，未改產品行為。遠端 `review/installer` 的 `6b8c9ba`（含深夜變數、時區、README 雙語、固定句型、深夜優先與驗收邊界調整）已推送，CI run 52130777169 Ubuntu、Windows、macOS 三個 job 全部通過（整體 conclusion success）。本分支在 Linux ARM64 沙盒的自動測試目前 253/253 通過（含第二階段宿主、adapters、write-policy、獨立審查與複核回歸測試，以及固定句型、深夜優先與本輪阻擋修正的安靜時段測試；第二階段推送時的 `ea7bd98` 為 217/217）。Windows 與 macOS 的原生雙擊流程（含 Gatekeeper）仍未真機驗證。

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
| `YOUTUBE_API_KEY` | 讀公開 YouTube 資料 |
| `YOUTUBE_ACCESS_TOKEN` | 選填的短期 OAuth 權杖（YouTube 讀寫） |
| `YOUTUBE_CLIENT_ID`／`YOUTUBE_CLIENT_SECRET`／`YOUTUBE_REFRESH_TOKEN` | OAuth 更新憑據（三者填齊會透過 Google 官方 token 端點自動換新存取權杖） |
| `X_BEARER_TOKEN` | X App-only Bearer（公開搜尋） |
| `X_CLIENT_ID`／`X_CLIENT_SECRET`／`X_REFRESH_TOKEN` | X 使用者 OAuth 更新憑據（追蹤、時間線、發文） |
| `X_DAILY_BUDGET_USD` | 每日美元上限；大於 0 才啟用 X |
| `META_FACEBOOK_PAGE_TOKEN` | Facebook 粉專貼文（粉專權杖） |
| `META_INSTAGRAM_ACCESS_TOKEN` | Instagram 商業帳號媒體 |
| `META_THREADS_ACCESS_TOKEN` | Threads 貼文 |
| `META_ACCESS_TOKEN` | 各平台專用欄位未填時的 Meta 備援 |
| `MODEL_API_KEY` | 你設定的模型供應商 |

**平台 API 憑據簡要說明：**白話逐步指南見[新手指南](INSTALL-ME-FIRST_zh-TW.md#平台-api-憑據怎麼申請白話)，這裡只列官方連結。

- **YouTube Data API v3：**免費，但每個 Google Cloud 專案有每日配額：搜尋（`search.list`）每日 100 次，其他端點合計每日 10,000 單位，太平洋時間午夜重置；讀留言列表每次 1 單位；寫入留言／回覆／按讚估計各 50 單位。API key 只能讀公開資料；訂閱與寫入需要 OAuth。無法下載他人影片字幕，插件只讀標題、簡介與每次醒來有上限的留言（預設 3 支影片 × 3 則，可調）並標示。官方連結：[入門](https://developers.google.com/youtube/v3/getting-started)、[註冊應用程式](https://developers.google.com/youtube/v3/registering_an_application)、[配額成本](https://developers.google.com/youtube/v3/determine_quota_cost)、[伺服器端 OAuth](https://developers.google.com/youtube/v3/guides/auth/server-side-web-apps)、[Google Cloud Console](https://console.cloud.google.com/)、[OAuth 同意畫面](https://developers.google.com/workspace/guides/configure-oauth-consent)、[配額擴充表單](https://support.google.com/youtube/contact/yt_api_form)、[OAuth 2.0 Playground](https://developers.google.com/oauthplayground)。存取權杖約 1 小時到期；外部測試狀態的 refresh token 約 7 天，發布並驗證後較長期。
- **X API：**按用量購買 credits，沒有月訂閱。官方定價（2026-12-27 查）讀貼文約 $0.005／則、使用者或追蹤名單 $0.010、一般發文／回覆／按讚 $0.015、含連結貼文 $0.200、讀自己帳號每項 $0.001。X 預設關閉，`X_DAILY_BUDGET_USD` 大於 0 才啟用。Bearer 長期有效；OAuth 2.0 使用者權杖約 2 小時，要有 `offline.access` 才有 refresh token。OAuth 1.0a 新 App 已停用、2027-03-31 退役。舊 `developer.x.com` 方案頁與新版按用量定價頁不一致，以 `console.x.com` 為準。OAuth 更新用 `POST https://api.x.com/2/oauth2/token`；refresh token 為一次性，宿主會把輪替後的新 token 以 `0600` 原子寫回 `.env`，不記日誌也不輸出；每日預算帳本以 OAuth clientId 的穩定指紋計算，輪替或重啟後當日花費與上限不重置（`bdd123b` 曾用 `x` 加 refresh token 的舊指紋且從未推送；若沿用該版本的本機舊狀態升級，第一次啟動會一次性重置當日 X OAuth 花費）；含連結成本也保守計入 Unicode IDN 頂級網域（如 `example.公司`、`example.台灣`，含分解形式組合字元、全形句點與前後 `_`／`-` 邊緣字元，以及 `xn--` 頂級網域）與混合文字網域；整個 `xOAuthSessions` 對照表最多 32 個鍵（含 alias，每個 session 最多 8 個 token alias），有進行中 refresh 或待持久化 token 的 session 會暫時跳過淘汰（可能暫時超過 32，完成後再淘汰）；若宿主 callback 持續失敗，這些持久化失敗的 session 會一直受保護，大量不同憑據可能讓對照表長期超過 32 個鍵。官方連結：[開發者控制台](https://console.x.com)、[文件](https://docs.x.com)、[取得存取權](https://docs.x.com/x-api/getting-started/getting-access)、[應用程式設定](https://docs.x.com/resources/fundamentals/developer-apps)、[OAuth 2.0 授權碼流程](https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code)、[定價](https://docs.x.com/x-api/getting-started/pricing)、[速率限制](https://docs.x.com/x-api/fundamentals/rate-limits)、[免費額度](https://docs.x.com/x-api/getting-started/free-credits)。
- **Meta Graph API（Facebook 粉專、Instagram 商業帳號、Threads）：**Meta 沒有官方 Graph API 定價頁，官方文件只列速率限制。粉專 Page token 為 24 小時內 4,800 × 有互動使用者數；Instagram 與 Threads 為 4,800 × 曝光數（Threads 最低 10）；Instagram 每 24 小時最多 100 則 API 發文；Threads 每 24 小時 250 則貼文、1,000 則回覆。短期權杖數小時、長期使用者權杖約 60 天、粉專長期 Page token 無到期（改密碼或撤銷會失效）、Instagram 長期 60 天可更新、Threads 長期 60 天（至少 24 小時後才能更新）。個人 Facebook／Instagram 帳號不支援。插件使用 Graph API v25.0（可用到 2028-07-29；官方最新 v27.0）。官方連結：[應用程式後台](https://developers.facebook.com/apps)、[開發者註冊](https://developers.facebook.com/documentation/development/register)、[建立應用程式](https://developers.facebook.com/documentation/development/create-an-app)、[Graph API 總覽](https://developers.facebook.com/docs/graph-api/overview)、[速率限制](https://developers.facebook.com/docs/graph-api/overview/rate-limiting)、[長效權杖](https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived)、[應用程式模式](https://developers.facebook.com/docs/development/build-and-test/app-modes)、[權限等級](https://developers.facebook.com/docs/graph-api/overview/access-levels)、[App Review](https://developers.facebook.com/documentation/resp-plat-initiatives/individual-processes/app-review)、[商業驗證](https://developers.facebook.com/documentation/development/release/business-verification)、[Instagram 平台總覽](https://developers.facebook.com/documentation/instagram-platform/overview)、[Instagram 商業登入](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login)、[建立 Instagram 應用程式](https://developers.facebook.com/documentation/instagram-platform/create-an-instagram-app)、[Threads 入門](https://developers.facebook.com/docs/threads/get-started)、[Threads 總覽](https://developers.facebook.com/documentation/threads/overview)。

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

#### 發文預設開啟

新建立的陪伴物件預設是 `readOnly: false`、`allowWrite: true`、
`write: { enabled: true, mode: 'pending' }`。`pending` 是友善的預設：
草稿等你確認才發。每個宿主都必須在首次使用、設定頁與啟用控制顯示
核心的寫入告知，並提供關閉狀態重啟後仍保留的一鍵關閉
（`src/write-policy.mjs`）。

```js
const companion = createUniversalCompanion({
  credentials: { /* 同上——把最小範例的 credentials 整段複製過來 */ },
  stateDir: './companion-state', // 可選：把記憶存到硬碟
});

const draft = await companion.writes.submit({
  platform: 'threads', action: 'post', accountId: '123', text: 'hi',
});
await companion.writes.confirm(draft.id); // 只有 pending 模式需要
```

宿主想明確關掉寫入時，三個拼寫要一致：

```js
const quiet = createUniversalCompanion({
  config: {
    readOnly: true,
    allowWrite: false,
    write: { enabled: false, mode: 'pending' },
  },
  credentials: { /* 同上 */ },
});
```

要用 `auto` 模式（送出就直接發，發了什麼算你的）或使用 X：

```js
const companion = createUniversalCompanion({
  config: {
    write: { enabled: true, mode: 'auto' },
    x: { enabled: true, dailyBudgetUsd: 1 }, // 有用 X 才需要
  },
  credentials: { /* 同上 */ },
});
```

結果不確定的會記成 `unknown`、永遠不自動重發，你自己去平台確認後再處置。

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
Google 那邊不會跟著變大。本地宿主設定頁可調 YouTube 每日單位
（1–10000）與每日搜尋次數（1–100），只調整本地預算，不會改變
Google 的實際配額。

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

- 寫入預設開啟，但必須明確告知並提供一鍵關閉；宿主可明確把寫入關掉，
  三個設定拼寫必須一致，沒有平台憑據就不會寫入。別人的批准物件不能
  代替宿主的寫入設定。
- 只走官方 API：不爬取、不重用瀏覽器 cookie／session、不用非
  官方客戶端。
- X 在你啟用並給正數每日預算前保持停用。自有讀取計價和點讚只
  信任 X 自己回傳的身分（`verifyOwnIdentity()`，官方 `users/me`），
  不信任自己宣稱的使用者 id。X 請求送出後就算失敗或逾時也扣
  預算。寫入成本是估計值（`config.x.writeCostsUsd`，預設發文／回覆／按讚各 $0.015，文字含連結的發文／回覆 $0.200；裸網域以內嵌的完整 IANA TLD 清單判斷，1435 筆，`src/x-url-tlds.mjs`，另加 141 筆 X 的 twitter-text 會辨識的補充 TLD（含 `.onion`、舊／保留的 `.an`、`.tp`、`.um`、`.bl` 與舊品牌 TLD），不新增執行期網路請求，所以 `example.com/path`、`example.zip`、`example.mov`、`example.technology`、`example.onion` 都算含連結；任何以點分隔且結尾是有效 TLD 的前綴都算，所以 `example.com.zzzz`、`example.com。zzzz`、`sub.example.com.zzzz/pay` 也算；長網域逐 label 檢查、不因超過 253 字元跳過（例如 255 字元的 `a.a...com`）；`3.14`、`版本1.2`、`Node.js`、`Hello. World`、`今天。明天` 不算，但像 `Hello.World` 這種大寫開頭、剛好以真實 TLD 結尾的寫法會保守當成網域；保守誤判是刻意的，連字號／底線分隔的片段（`Node.js-com`、`Hello.bar-baz`、`example.foo-bar`、`example.co-m`、`example.com-zzzz`）與全形句點的數字句（`版本1。中文`、`第1。章`、`2026。年`）也會算含連結；本地宿主設定頁可調五項成本（`post`、`reply`、`like`、`postWithUrl`、`replyWithUrl`；預設 $0.015／$0.015／$0.015／$0.200／$0.200，每項必須在 0.001–1000 美元之間）），不是實測帳單，記得對照你方案的實際價格。睡眠／停止守門在 adapter 真正送出 HTTP 前重檢（X 在 OAuth refresh 完成後、`fetch` 前），拒絕時維持待確認、不送出、不扣預算或配額。
- 安靜時段（深夜不打擾）只擋主動聯繫、自動平台發文（屬主動行為）與推送，不擋回覆使用者或你確認的草稿；跨午夜正確處理。安裝問答、聊天、設定畫面共用同一份設定，以最後一次修改為準；聊天更改只接受三種固定句型，符合時直接寫入並回覆新區間與更改方式；不符句型時先問清楚並附範例，不自行猜，也不寫入；候選只對緊接下一句的「可以」「好」或「確定」有效，使用者同意才寫入，其他回覆一律清除候選，候選不跨句、不跨重開、不跨主動訊息，且只存在記憶體、不寫入本機狀態檔。
- 時區預設自動抓取作業系統時區（安裝時）或瀏覽器時區（宿主抓不到時由網頁回報）；抓不到時明說並請你從設定畫面的下拉清單選，不自行猜；無效的 IANA 時區名稱會被拒絕。深夜區間、作息窗、主動聯繫、日記與窗台日期依設定時區計算，改後立即生效。核心元件（`Schedule`、`LifeSchedule`、`ProactivePolicy`、`SchedulerHost`）的 `timezone` 是選填；未指定時沿用主機本機時間（`Date` 本機時間），內建本地宿主會傳入設定的時區（尚未選定時為 `null`，此時沿用主機本機時間並在畫面提示選擇）。
- YouTube 發文要 OAuth access token，依官方配額表估計扣帳本
  （寫入留言／回覆／按讚各 50 units，未實測）；讀留言列表每次 1
  unit，且每次醒來有上限（預設 3 支影片 × 3 則，可調）。不下載
  你無法編輯的影片字幕。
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
  聊天網頁、私人通道、生活閉環、窗台足跡與寫入告知／一鍵關閉，但手機
  介面、完整社群介面和特定插件宿主整合還沒做；這個倉庫是審查過的核心
  加本地宿主與唯讀示範宿主，不是一鍵安裝的特定宿主插件。本地宿主採用
  核心寫入政策（預設開啟但為 `pending` 草稿、有告知、一鍵關閉重啟後
  仍保留）；唯讀示範宿主維持唯讀。
- **分層與移植邊界：**核心入口 `src/index.mjs` 只匯出核心邏輯；宿主層
  模組由 `src/host-entry.mjs`（`./host`）載入。核心保留排程、心情、分享欲、
  記憶、日記、配額狀態、寫入政策（`src/write-policy.mjs`）與純邏輯生活
  閉環模組（`src/life.mjs`）；宿主保留呈現與互動狀態，例如睡眠狀態、兩場景
  撒嬌紀錄、本機聊天訊息與主動留言時間。撒嬌模組 `src/host/requests.mjs`
  是純邏輯，不依賴 Node HTTP／檔案系統／作業系統模組，未來其他宿主可
  直接重用。生活閉環模組也是純邏輯；宿主應把互動、睡眠或拒絕事件當成
  事實回報它（例如 `LifeLoop.noteUserResponse` 或明確的事實 API），
  而不是由撒嬌模組決定核心行為。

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

---

## English

> **Before you start:** this repository is a plugin core plus a bundled **local host** (`scripts/local-host.mjs`) that serves a settings and chat page on `127.0.0.1` (this computer only). Node.js **22.13.0 or newer** is required to run its checks and the local host. If you are new to Node.js, follow the [beginner install guide](INSTALL-ME-FIRST_zh-TW.md) first. After installation, the local host lets you pick a model (a model running on your own computer, or a cloud provider's free tier) and chat privately; it reads `.env` and `persona.local.json`, saves state on this computer, and can read configured YouTube/X/Meta accounts and hold drafts through the official APIs. Writes are on by default in `pending` mode (drafts wait for your confirmation) with the core's disclosure and a persisted one-click disable. It is not a complete social app, and this repository still does not include a complete social interface or an official list of compatible hosts. A local read-only demo host (`scripts/minimal-host.mjs`) remains for checking that the core loads. “Smallest working example” below is a developer API example, not a host setup guide; depending on configuration, it may require platform credentials to run. Quiet hours default to 22:30–07:30 and can be changed in the installer Q&A, in chat, or on the settings page; chat changes accept only three fixed sentence patterns and write them directly, and anything else gets a clarifying question with examples; all time checks use your time zone, auto-detected from the operating system or browser, and if detection fails the app says so and asks you to pick from the settings dropdown instead of guessing.

So, you've seen those AI companion plugins where the AI has its own
schedule, mood, and opinions, and occasionally pops up like "hey, look
at this cool thing I found"? This is a general-purpose version of that
idea, built for Taiwan and anywhere else YouTube, X, and Meta's
official APIs work. No sketchy cookie login, no scraping, just the
official doors each platform provides.

Your companion keeps a schedule (quiet hours default to 22:30–07:30 and
you can change them; during quiet hours it does not proactively contact,
post to platforms automatically, or push, but still replies when you message
it; when deep night overlaps a wake window, only the remaining part of the
window is kept, and a fully covered window is cancelled for that day), remembers things with
sources attached, keeps
a public diary and a private diary, and goes looking for stuff that
matches its taste. And yes — posting, replying, commenting, and liking
is the main gameplay here. Writes are **on by default** in `pending`
mode with a clear disclosure: every host must show what gets written,
what it can cost, and how to turn it off, and must offer a one-click
disable that persists across restarts. A host can also switch writes
off explicitly, and nothing is ever written without a platform
credential.

### What's inside

- A schedule with "maybe I'll skip this window" randomness, a mood
  that slowly fades back to neutral, and a share-desire meter: it only
  shares when it wants to share enough, and then it cools down so it
  doesn't spam you.
- Quiet hours and time zone: quiet hours (the overnight do-not-disturb
  window) default to 22:30–07:30 and may cross midnight. The installer
  Q&A, chat, and the settings page share one setting, and the last change
  wins; the settings page and installer Q&A forms are unchanged. Chat
  changes accept only three fixed sentence patterns:
  `安靜時段改成 23:00 到 07:00`, `以後晚上十一點後不要吵我`, and
  `深夜不要打擾我，23:00 到 07:00`. Times may use a 24-hour clock or
  上午/下午/晚上 plus a point hour (for example `晚上11點` or
  `上午七點半`); pattern 2 has a single time, which changes the start to
  that time and keeps the current end; patterns 1 and 3 are full ranges,
  and pattern 3 puts the comma and `深夜不要打擾我` first. When a message matches, the host writes it directly without proposing a candidate first, and replies with the new interval and how to change it (for example “quiet hours are now 23:00 to 07:00 the next day … to change them again, use one of the fixed patterns: 安靜時段改成 23:00 到 07:00, 以後晚上十一點後不要吵我, 深夜不要打擾我，23:00 到 07:00”), so the user can see and change the result right away; when the new interval equals the current one, it replies that the setting is already that interval and needs no change. A candidate is valid only for the immediately following message: when a candidate exists, only a next message that is exactly `可以`, `好`, or `確定` (allowing only surrounding spaces and a sentence-ending `。`, `！`, or `!`; question marks and ellipses are not agreement) counts as agreement, and the candidate is written only after the user agrees. Every other reply clears the candidate immediately and writes nothing, including variants such as `好吧`, `好啊`, `好喔`, `好的`, `嗯`, `對`, `沒問題`, `可以喔`, `同意`, `OK`, `好的，謝謝`, vague replies such as `晚一點`, `再晚一點`, or `早一點`, and refusals such as `不要`, `太早了，不要`, `先不要，謝謝`, `不要改太多`, `不要改時間`, `不要改了吧`, `不改`, `先不改`, `暫時不改`, `先別改`, `先不用`, `不要改動`, `不要改設定`, `這個設定不要改`, `我不要改這個設定`, `算了`, `算了吧`, and `太早了呢`. A refusal replies that quiet hours stay at the current interval; any other non-agreement reply (including variants and vague replies) clears the candidate and asks the user to reply `可以` or restate a fixed pattern; ordinary chat that is not recognized as a change request gets a normal reply and also clears the candidate. A candidate never crosses messages, restarts, or proactive messages: ordinary chat, a message blocked by the safety gate, a message sent while the companion is asleep, a host restart, or an interleaved proactive message clears it; when a new fixed pattern arrives while a candidate exists, the new pattern is written directly and the old candidate is not kept; changing quiet hours on the settings page also clears the candidate. Anything that does not match the fixed patterns, including negation, vague wording, multiple ranges, extra content, or unrelated schedules, is not a change request: if it carries a quiet-hours clue or a time-change clue, the companion asks for clarification with all three pattern examples, writes nothing, and clears any old candidate; a sentence that merely mentions a time range without a quiet-hours or change clue, and completely unrelated chat, get a normal reply. Polite short phrases such as `請勿打擾`, `勿打擾`, and `不要打擾` (including trailing particles such as `不要打擾我了`, `別吵我啦`, and `不要吵我好不好`), day-shift or broader period words (`隔天`, `次日`, `明天`, `早上`, `凌晨`, `中午`, `傍晚`) when they appear with a quiet-hours or time-change clue, and vague changes (`改晚一點`, `調整成早一點`) also only get the clarification; a bare time range such as `8:00到10:00要開會` or `明天8:00到10:00要開會`, and ordinary chat such as `不要打擾他`, get a normal reply. Sentences whose change intent is not recognized go to normal chat; a model's spoken reply never writes settings; the settings page and windowsill footprint show the current quiet hours (the windowsill also shows the configured time zone) so the user can check the actual interval, and after a chat write or a settings change both the settings-page quiet-hours fields and the windowsill display update (a field being edited or changed but not yet saved is not overwritten).
  Quiet hours only hold back proactive contact, automatic platform
  posts (a proactive action), and push notifications, never replies to you.
  Deep-night priority: when quiet hours overlap a wake window, the wake
  window keeps only the remaining part (clipped), with no postponement and
  no make-up wake; when quiet hours cover an entire wake window, that
  window is cancelled for the day; after deep night ends there is no
  immediate proactive contact, while cooldowns and daily caps still count
  as usual. The time zone is auto-detected
  from the operating system or browser and can be changed in a settings
  dropdown; quiet hours, wake windows, proactive contact, diary dates, and
  windowsill dates are all computed in that zone, and a change takes
  effect immediately.
- A life-loop core (`src/life.mjs`, pure logic, exported by
  `src/index.mjs`): wake windows with skip randomness, browsing
  decisions, a taste profile that learns from your replies, share
  threshold and per-topic cooldown, a windowsill footprint queryable by
  day, an always-on proactive contact policy (no off switch), memory
  promotion from short-term to long-term, appointments, push-channel
  settings, and a fetch plan with per-platform limits. See
  [`docs/persona/README.md`](docs/persona/README.md#life-loop-core).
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
- **Posting (on by default, disclosed):** X post/reply/like (charged to your daily
  budget), Facebook Page / Instagram professional / Threads posts, and
  YouTube comment/reply/like (charged to the YouTube quota, the daily
  allowance Google gives you). Two modes: `pending` (default; drafts wait for
  your OK) or `auto` (posts right away — your responsibility). The host
  must show the core's write disclosure at first-run, on settings, and
  at the enable control, and must offer a persisted one-click disable
  (`src/write-policy.mjs`). There's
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

### New here? Start with the beginner install pack

Follow [`INSTALL-ME-FIRST_zh-TW.md`](INSTALL-ME-FIRST_zh-TW.md) and double-click the launcher for your operating system. It guides Node.js installation and re-checks the version, computes this installer package's Git tree and selects the official branch head whose tree matches it; if no official branch tree matches, the installer stops before creating the installation directory, without downloading `main` (it never falls back to `main`), and prints why in the console. It pins that one commit/tree for the installation, verifies Git blob hashes, runs the official syntax checks and tests, then offers optional local `.env` and persona questions. You do not need GitHub experience or terminal commands for that path. Besides keys and persona questions, the Q&A also asks for the quiet-hours start and end times (skippable; when skipped the screen states that the default 22:30–07:30 is used) and the time zone (auto-detected from the operating system; when detection fails it says so and asks for an IANA name or to pick one later from the settings dropdown instead of guessing). Answers are saved to `host-settings.json` in the installation folder, which the local host reads on its first start when no host state exists yet. The packaged SHA256SUMS verifies local file integrity only; it does not prove source authenticity.

After installation, the launcher can open the **bundled local host** (`scripts/local-host.mjs`). It serves a self-contained settings and chat page bound to `127.0.0.1` (localhost): other devices on your network cannot connect, every API call needs the per-run session token, and writes follow the core write policy (on by default in `pending` mode, with the disclosure and a persisted one-click disable). It loads the companion core, reads `.env` and `persona.local.json` (falling back to the shipped example), and stores its state under a local state folder so a restart continues where you left off. For a quick check without opening a browser:

```sh
node scripts/local-host.mjs --check
```

The local host works without a model subscription: you can use a model running on your own computer (for example an OpenAI-compatible server on `http://127.0.0.1:11434/v1`; no API key, no quota) or a cloud provider's free tier with your own API key. It never asks for a card and never charges you automatically; provider billing and free-tier limits are your responsibility. When the model quota runs out or the model cannot be reached, the companion says a hardcoded goodbye (default `我餓到無法動了，去睡覺囉`, customizable through `persona.host.sleepFarewell`), goes to sleep without pretending to reply, keeps its memory and diary, and greets you again after a successful probe when you press wake/reconnect or save a model-setting change. See [Local host](#local-host-bundled) below.

The launcher also keeps the **local read-only demo host** (`scripts/minimal-host.mjs`) as a smallest-runnable-host example: it creates the companion with posting disabled, every network platform turned off, and no state written to disk, shows only the credential field count from `.env` (never values), and prefers `persona.local.json`. This repository still has no complete social interface and no official compatible-host list. When an already-installed folder is launched again, the launcher verifies local integrity and opens the local host instead of reinstalling.

**CI status (as of 2026-12-27):** on `main` at `bb417bf`, CI run 52044538316 passes all three jobs (Ubuntu, Windows, and macOS); `639313d` is the historical state preserved on backup branch `backup/v0.5-main-639313d` (CI run 51950895518, all three jobs passed). On `review/installer`, `2c10fd4` (run 51979383362) also passes all three jobs, and the previous-stage pushed branch HEAD `7d64260` (run 51999821836) passed all three jobs: Ubuntu and Windows succeeded on the first run, while the macOS job was initially cancelled before starting because GitHub's hosted macOS runner had no capacity (not a test failure) and passed after re-running the failed job (2026-12-26T20:06:50Z–20:07:38Z), making the overall conclusion success. Earlier run 51979648605 on `0c05a59` failed overall because its macOS job was cancelled before starting for the same runner-capacity reason (Ubuntu and Windows passed). The previously pushed `review/installer` HEAD `ea7bd98` passed CI run 52080697775 on all three jobs (Ubuntu, Windows, and macOS; overall conclusion success); its predecessor `c3a34ea` (content identical to `cf26c17`) in run 52079693668 passed Ubuntu and macOS but failed Windows because two POSIX file-mode assertions in `test/local-host.test.mjs` returned `0o666`, and `ea7bd98` guards those assertions on `win32` without changing product behavior. The remote `review/installer` commit `6b8c9ba` (quiet-hours variable, time zone, bilingual README, fixed patterns, deep-night priority, and the acceptance-boundary adjustment) has been pushed, and CI run 52130777169 passes all three jobs (Ubuntu, Windows, and macOS; overall conclusion success). The branch was also verified in a Linux ARM64 sandbox: the current test suite is 253/253 (including the stage-2 host, adapters, write-policy, independent-review and recheck regression tests, and the fixed-pattern, deep-night, and this round's blocker-fix quiet-hours tests; the pushed stage-2 `ea7bd98` was 217/217). Native double-click flows on Windows and macOS (including Gatekeeper) are still not verified on real hardware.

#### Local host (bundled)

Start it by double-clicking the platform launcher in an installed folder, or from a terminal:

```sh
node scripts/local-host.mjs          # starts the local page and opens your browser
node scripts/local-host.mjs --check  # prints a summary, starts nothing
node scripts/local-host.mjs --smoke  # starts and stops the server briefly (tests)
npm run local-host                   # same as the first command
```

The page (`http://127.0.0.1:<port>/`) lets you choose the model source (`local`, `openai`, `anthropic`, `gemini`), model name, optional local endpoint, API key, and the two ask-for-a-treat switches, then chat in a private local channel. It also shows the core write disclosure (at first run, in settings, and at the enable control), a persisted one-click disable, the write mode (`pending` / `auto`), proactive frequency and policy fields (quiet hours, cooldowns, daily cap, long-silence threshold), share thresholds and topic cooldown, wake windows/counts, fetch limits (including YouTube daily unit/search limits and comment limits), X write cost fields (post, reply, like, post-with-URL, reply-with-URL), memory retention/recall, appointments, daily write limits, recall switches, taste keywords and accounts, platform credential fields (password inputs, values never echoed), local/browser push settings, an IANA time zone dropdown (auto-detected from the OS/browser by default; when detection fails the page says so and asks you to pick from the list instead of guessing; changes take effect immediately), and a read-only windowsill footprint page by day. A non-default local endpoint must be loopback and requires ticking the acknowledgement checkbox. API keys and platform credentials entered on the page are written only to the local `.env` (`0600` on POSIX) and kept in memory; they never appear in state files, page snapshots, or CLI output. The per-run session token lives in memory only. Platform credential fields have expandable Chinese guidance with official links next to them; the full beginner guide is in the install guide.

**Layer split:** the core entry (`src/index.mjs`) exports core logic only, and its recursive import graph excludes `src/host.mjs`, `src/host-entry.mjs`, `src/local-host.mjs`, `src/local-host-ui.mjs`, `src/host/requests.mjs`, `src/host/persona.mjs`, and `node:http`/`node:https`/`node:http2`. `StateStore`, `FileQuotaStore`, and `SchedulerHost` are implemented in the core-dependable `src/state.mjs` because the core factory uses them for optional `stateDir` persistence (the core uses Node filesystem APIs through that module); `src/host.mjs` remains only as a compatibility re-export of `src/state.mjs`. Host APIs — the bundled local host, host persona validation, and the ask-for-a-treat scenes — load from the host entry (`src/host-entry.mjs`; package export `./host`). Core persona validation (`src/persona.mjs`) checks the persona body and ignores the optional `host` block; the local host validates `persona.host` in `src/host/persona.mjs`. Ask-for-a-treat pools, probability, cooldown records, and trigger decisions live in the pure host-layer module `src/host/requests.mjs` (no Node HTTP/fs/os imports); the core only provides state facts such as model-failure classification and share-desire interaction updates.

- **Life loop:** the host persists a `LifeLoop` snapshot across restarts (including per-window wake plans), wakes it on a timer during the core wake windows (09:00–11:30 and 19:00–22:00). At each window start it makes and persists a whole-window skip decision (default 20%); otherwise it picks a non-top-of-hour wake time inside the window, performs `browse` and `organize` actions, fetches according to the core `buildFetchPlan` limits (YouTube comment reads are capped by `commentsPerVideoMax` / `maxVideosWithComments`, default 3 videos × 3 comments, and stop on quota/429), passes items to the core for record/share/post/silence decisions, records what was seen on the windowsill, writes the bedtime diary, executes due local appointments, and reports results back to the core. Share and post outcomes are recorded in core memory and diary. It does not wake, fetch, post, or proactively message while asleep. Wake windows, wake times, diary dates, and windowsill dates are computed in the configured time zone (`settings.timezone`) and a time zone change takes effect immediately; the bedtime diary uses the configured quiet hours as the night boundary and is written once per day. Deep-night priority: when quiet hours overlap a wake window, the wake window keeps only the remaining part (clipped), with no postponement and no make-up wake; when quiet hours begin in the middle of a wake window and a wake plan already exists, that plan is marked for rescheduling, and after quiet hours end there is no immediate wake but a future time is picked inside the remaining part of the same window after checking the window and daily wake caps (the window is skipped if no usable time remains or a cap is reached); if no plan existed yet, the window still rolls skipChance normally at quiet end before picking a time; when quiet hours cover an entire wake window, that window is cancelled for the day; after deep night ends there is no immediate proactive contact, while cooldowns and daily caps still count as usual; for a wake window that crosses midnight, per-window wake counts are accumulated across days under the window's start date (not reset at midnight), while the daily cap still counts by calendar day.
- **Proactive messages:** while the page/host is running, the companion may leave a short message during the persona's active windows — a reconnect check after a long silence, a share-desire message, or a wake check-in — through the core proactive policy (frequency levels, quiet hours, cooldowns, daily caps, and ignore backoff), never spam. The long-silence check uses the configured `longSilenceMs` (default 24h) and still counts toward the selected frequency level's daily cap (restraint 1, standard 3, active 6 unless overridden), minimum interval, and cooldown; it is not an extra once-per-day allowance. Quiet hours default to 22:30–07:30, may cross midnight, and are computed in the user's time zone; they only hold back proactive contact, automatic platform posts (a proactive action), and push notifications, never replies to you.
- **Quiet hours and time zone:** quiet hours default to 22:30–07:30 and live in `settings.life.proactive.quietStart` / `quietEnd`. The installer Q&A (written to `host-settings.json` in the installation folder and applied on first start when no host state exists), chat, and the settings page share that one setting, and the last change wins; the settings page and installer Q&A forms are unchanged. Chat changes accept only three fixed sentence patterns: `安靜時段改成 23:00 到 07:00`, `以後晚上十一點後不要吵我`, and `深夜不要打擾我，23:00 到 07:00`. Times may use a 24-hour clock or 上午/下午/晚上 plus a point hour (for example `晚上11點` or `上午七點半`); pattern 2 has a single time, which changes the start to that time and keeps the current end; patterns 1 and 3 are full ranges, and pattern 3 puts the comma and `深夜不要打擾我` first. When a message matches, the host writes it directly without proposing a candidate first, and replies with the new interval and how to change it (for example “quiet hours are now 23:00 to 07:00 the next day … to change them again, use one of the fixed patterns: 安靜時段改成 23:00 到 07:00, 以後晚上十一點後不要吵我, 深夜不要打擾我，23:00 到 07:00”), so the user can see and change the result right away; when the new interval equals the current one, it replies that the setting is already that interval and needs no change. A candidate is valid only for the immediately following message: when a candidate exists, only a next message that is exactly `可以`, `好`, or `確定` (allowing only surrounding spaces and a sentence-ending `。`, `！`, or `!`; question marks and ellipses are not agreement) counts as agreement, and the candidate is written only after the user agrees. Every other reply clears the candidate immediately and writes nothing, including variants such as `好吧`, `好啊`, `好喔`, `好的`, `嗯`, `對`, `沒問題`, `可以喔`, `同意`, `OK`, `好的，謝謝`, vague replies such as `晚一點`, `再晚一點`, or `早一點`, and refusals such as `不要`, `太早了，不要`, `先不要，謝謝`, `不要改太多`, `不要改時間`, `不要改了吧`, `不改`, `先不改`, `暫時不改`, `先別改`, `先不用`, `不要改動`, `不要改設定`, `這個設定不要改`, `我不要改這個設定`, `算了`, `算了吧`, and `太早了呢`. A refusal replies that quiet hours stay at the current interval; any other non-agreement reply (including variants and vague replies) clears the candidate and asks the user to reply `可以` or restate a fixed pattern; ordinary chat that is not recognized as a change request gets a normal reply and also clears the candidate. A candidate never crosses messages, restarts, or proactive messages: ordinary chat, a message blocked by the safety gate, a message sent while the companion is asleep, a host restart, or an interleaved proactive message clears it; when a new fixed pattern arrives while a candidate exists, the new pattern is written directly and the old candidate is not kept; changing quiet hours on the settings page also clears the candidate. Anything that does not match the fixed patterns, including negation, vague wording, multiple ranges, extra content, or unrelated schedules, is not a change request: if it carries a quiet-hours clue or a time-change clue, the companion asks for clarification with all three pattern examples, writes nothing, and clears any old candidate; a sentence that merely mentions a time range without a quiet-hours or change clue, and completely unrelated chat, get a normal reply. Polite short phrases such as `請勿打擾`, `勿打擾`, and `不要打擾` (including trailing particles such as `不要打擾我了`, `別吵我啦`, and `不要吵我好不好`), day-shift or broader period words (`隔天`, `次日`, `明天`, `早上`, `凌晨`, `中午`, `傍晚`) when they appear with a quiet-hours or time-change clue, and vague changes (`改晚一點`, `調整成早一點`) also only get the clarification; a bare time range such as `8:00到10:00要開會` or `明天8:00到10:00要開會`, and ordinary chat such as `不要打擾他`, get a normal reply. Sentences whose change intent is not recognized go to normal chat; a model's spoken reply never writes settings; the settings page and windowsill footprint show the current quiet hours (the windowsill also shows the configured time zone) so the user can check the actual interval, and after a chat write or a settings change both the settings-page quiet-hours fields and the windowsill display update (a field being edited or changed but not yet saved is not overwritten). Quiet hours only hold back proactive contact, automatic platform posts (a proactive action), and push notifications, not replies to you or a draft you confirm; overnight ranges such as 22:30–07:30 work correctly. Deep-night priority: when quiet hours overlap a wake window, the wake window keeps only the remaining part (clipped), with no postponement and no make-up wake; when quiet hours begin in the middle of a wake window and a wake plan already exists, that plan is marked for rescheduling, and after quiet hours end there is no immediate wake but a future time is picked inside the remaining part of the same window after checking the window and daily wake caps (the window is skipped if no usable time remains or a cap is reached); if no plan existed yet, the window still rolls skipChance normally at quiet end before picking a time; when quiet hours cover an entire wake window, that window is cancelled for the day; after deep night ends there is no immediate proactive contact, while cooldowns and daily caps still count as usual; for a wake window that crosses midnight, per-window wake counts are accumulated across days under the window's start date (not reset at midnight), while the daily cap still counts by calendar day. The time zone is auto-detected from the operating system (at install) or the browser (reported by the page when the host cannot detect one), with the source shown as `detected` / `installer` / `browser` / `user`. The settings page offers an IANA time zone dropdown; after a change every time check uses the new zone immediately; when detection fails the page says “couldn't detect the system time zone, please pick one from the list; it will not guess” and invalid zone names are rejected. Core schedule, wake, and proactive-policy components accept an optional `timezone`; when omitted they use the host's local time, and the bundled local host always passes its configured time zone.
- **Two ask-for-a-treat scenes:** the sleep scene can appear (probability 0.001) only when the companion goes to sleep because the model quota is exhausted, and the daily scene can appear (probability 0.001) after a normal chat reply. Each scene has its own hardcoded line pool, its own trigger/cooldown records, and its own on/off switch; a refused or ignored request cools down only that scene for seven days. Lines never include payment or subscription links and are never generated by a model. `persona.host.sleepRequestLines` / `dailyRequestLines` can replace each pool, and `persona.host.sleepFarewell` can customize the sleep goodbye; custom request lines or `sleepFarewell` containing payment/subscription word forms (including inflections such as `subscriptions`, `subscribers`, `patrons`, `donors`, `sponsoring`, `sponsorships`, `billings`, `paypals`, `venmos`, `kofis`, and `cashapps`), links/URLs, or common bare-domain patterns (a broad common IANA ccTLD/gTLD list, not a full IANA list; including combining marks, zero-width/format characters, Hangul fillers, ideographic full stops, punctuation, letter separators, spaces inside English terms, or bracket/underscore/hyphen/dash obfuscations such as `example[.]com`, `example_.com`, `example.-com`, or `example\u2014.com`) are rejected. Ordinary capitalized English sentence periods such as `Hello. World` remain allowed, while spaced domain spellings including `example . com`, `example. com`, `example. com/pay`, `example。 com`, and `example.\u3000com` are rejected. The dot-after-whitespace rule is case-sensitive for the TLD: a lowercase TLD after a period and whitespace (for example `hello. world`) is treated as domain-like and rejected, while capitalized sentence starts remain allowed. Mixed-script homoglyph lookalikes (for example Cyrillic U+0430 or Greek U+03B1) remain a documented limitation.
- **State:** `stateDir/host/state.json` for the host (settings including write mode, proactive frequency, time zone `settings.timezone` and source `settings.timezoneSource`, taste, push, platform IDs; messages; diary; sleep state; request records; write control state; life-loop snapshot; last push; pending meta; in-memory quiet-hours candidate `pendingQuietHours` (valid only for the immediately following message and cleared on any other reply, a message blocked by the safety gate, a message sent while asleep, a restart, or a proactive message; never persisted to the state file); stats) and `stateDir/core/state.json` for the core, under `UCP_STATE_DIR` or the platform default (`%APPDATA%\UniversalCompanion`, `~/Library/Application Support/UniversalCompanion`, or `$XDG_DATA_HOME/universal-companion` / `~/.local/share/universal-companion`). The installer Q&A also writes quiet hours and time zone to `host-settings.json` in the installation folder (`0600` on POSIX, never overwritten when present), read only as defaults when the host has no state file yet. See [`docs/host/state-contract.md`](docs/host/state-contract.md).
- **Security:** binds `127.0.0.1` only, validates the `Host` header and remote address, requires the per-run token header and a matching local `Origin` for `/api/*`, serves a self-contained page with a per-response CSP nonce (no `unsafe-inline`), escapes the token in script JSON, validates the local endpoint URL, and enforces the core write policy: writes are on by default in `pending` mode, the disclosure is shown, one-click disable persists, re-enabling requires the notice to be acknowledged again, and platforms without credentials are never written. Platform credentials stay in `.env` (`0600` on POSIX) and memory only; they are never put in state files, page snapshots, logs, or CLI output. Token refresh uses only official token endpoints in the allowlist. Email and webhook push fields remain unimplemented (settings only), Meta personal accounts are unsupported, and X stays off until a positive daily budget is set. Time zones accept only IANA names (validated with `Intl`); invalid values are rejected. Chat quiet-hours changes accept only the three fixed patterns, write directly to settings, and reply with the new interval and how to change it; a candidate exists only in memory for the immediately following message, only an exact `可以`, `好`, or `確定` counts as agreement, the user's agreement is required before a candidate is written, and any other reply, a message blocked by the safety gate, a message sent while asleep, a restart, or a proactive message clears it. The setting stays in the local state file and neither it nor any candidate is ever sent to platforms. Proactive ticks are single-flight and recheck sleep, time window, and cooldown after awaits; X OAuth refresh is process-wide single-flight per credential with rotated-token aliasing, and `.env` writes are serialized atomic batches.
- **Read-only demo host:** `node scripts/minimal-host.mjs --check` still works as the smallest read-only example described above.

### Install (developer / command-line route)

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

#### Keys and tokens

The beginner installer can collect these values through hidden prompts and save them in a local plain-text `.env`. The installer does not upload the values; the bundled local host reads `.env` and passes the values to the plugin, and any other host must do the same. The core library does not load `.env` by itself. The commands below are the advanced manual alternative.

The companion needs your own platform keys. Copy the names from
[`.env.example`](.env.example) into your environment — never commit
real values to git, that's how keys leak:

| Name | What it's for |
| --- | --- |
| `YOUTUBE_API_KEY` | Reading public YouTube data |
| `YOUTUBE_ACCESS_TOKEN` | Optional short-lived OAuth token for YouTube reads/writes |
| `YOUTUBE_CLIENT_ID` / `YOUTUBE_CLIENT_SECRET` / `YOUTUBE_REFRESH_TOKEN` | OAuth refresh credentials (all three together refresh the access token through Google's official token endpoint) |
| `X_BEARER_TOKEN` | X app-only bearer token (public search) |
| `X_CLIENT_ID` / `X_CLIENT_SECRET` / `X_REFRESH_TOKEN` | X user OAuth refresh credentials (following, timeline, writes) |
| `X_DAILY_BUDGET_USD` | Positive daily USD limit; X stays off until this is greater than 0 |
| `META_FACEBOOK_PAGE_TOKEN` | Facebook Page posts (Page access token) |
| `META_INSTAGRAM_ACCESS_TOKEN` | Instagram professional account media |
| `META_THREADS_ACCESS_TOKEN` | Threads posts |
| `META_ACCESS_TOKEN` | Fallback Meta token when a surface-specific token is not set |
| `MODEL_API_KEY` | Your model provider, if you set one |

**Platform API credentials (short version):** the beginner-friendly step-by-step guide is in [`INSTALL-ME-FIRST_zh-TW.md`](INSTALL-ME-FIRST_zh-TW.md#平台-api-憑據怎麼申請白話). Only official platform sites are linked here.

- **YouTube Data API v3:** free, but each Google Cloud project has a daily quota — `search.list` 100 calls per day, other endpoints 10,000 units per day, reset at midnight US Pacific time; reading comment threads costs 1 unit per call; writing a comment/reply/like costs an estimated 50 units each. An API key reads public data; OAuth is required for your subscriptions and writes. Captions you cannot edit are not downloadable, so the host reads the title, description, and a capped set of comments (default 3 videos × 3 comments per wake, configurable) and marks the item as caption-limited. Official links: [getting started](https://developers.google.com/youtube/v3/getting-started), [registering an application](https://developers.google.com/youtube/v3/registering_an_application), [quota cost](https://developers.google.com/youtube/v3/determine_quota_cost), [server-side OAuth](https://developers.google.com/youtube/v3/guides/auth/server-side-web-apps), [Google Cloud Console](https://console.cloud.google.com/), [OAuth consent screen](https://developers.google.com/workspace/guides/configure-oauth-consent), [quota extension form](https://support.google.com/youtube/contact/yt_api_form), [OAuth 2.0 Playground](https://developers.google.com/oauthplayground). Access tokens last about 1 hour; refresh tokens in an external testing app last about 7 days until the app is published and verified.
- **X API:** pay-per-use credits rather than a monthly subscription. Official pricing (checked 2026-12-27) lists about $0.005 per post read, $0.010 per user/follow list, $0.015 per regular post/reply/like, and $0.200 for a post containing a link; reads of your own account are $0.001 each. X stays off until `X_DAILY_BUDGET_USD` is positive. A bearer token is long-lived; OAuth 2.0 user access tokens last about 2 hours and need the `offline.access` scope for a refresh token. OAuth 1.0a keys are being retired for new apps (2027-03-31). The old `developer.x.com` plan page and the newer usage-based pricing page disagree; `console.x.com` is the source of truth. OAuth refresh uses `POST https://api.x.com/2/oauth2/token`; because refresh tokens are single-use, the bundled host atomically saves a rotated refresh token back to `.env` (`0600`) without logging or printing it. Official links: [developer console](https://console.x.com), [docs](https://docs.x.com), [getting access](https://docs.x.com/x-api/getting-started/getting-access), [developer apps](https://docs.x.com/resources/fundamentals/developer-apps), [OAuth 2.0 authorization code](https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code), [pricing](https://docs.x.com/x-api/getting-started/pricing), [rate limits](https://docs.x.com/x-api/fundamentals/rate-limits), [free credits](https://docs.x.com/x-api/getting-started/free-credits).
- **Meta Graph API (Facebook Page, Instagram professional, Threads):** Meta publishes no official Graph API price page; official docs list rate limits only. A Page token allows 4,800 × engaged users per 24 hours; Instagram and Threads allow 4,800 × impressions (Threads minimum 10); Instagram allows 100 API posts per 24 hours; Threads allows 250 posts and 1,000 replies per 24 hours. Short-lived tokens last hours, long-lived user tokens about 60 days, a long-lived Page token has no expiry (it breaks on password change or revocation), Instagram long-lived tokens last 60 days and can be refreshed, and Threads long-lived tokens last 60 days (refresh after at least 24 hours). Personal Facebook and personal Instagram accounts are not supported. The plugin uses Graph API v25.0 (usable through 2028-07-29; official latest is v27.0). Official links: [apps](https://developers.facebook.com/apps), [developer registration](https://developers.facebook.com/documentation/development/register), [create an app](https://developers.facebook.com/documentation/development/create-an-app), [Graph API overview](https://developers.facebook.com/docs/graph-api/overview), [rate limiting](https://developers.facebook.com/docs/graph-api/overview/rate-limiting), [long-lived tokens](https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived), [app modes](https://developers.facebook.com/docs/development/build-and-test/app-modes), [access levels](https://developers.facebook.com/docs/graph-api/overview/access-levels), [App Review](https://developers.facebook.com/documentation/resp-plat-initiatives/individual-processes/app-review), [business verification](https://developers.facebook.com/documentation/development/release/business-verification), [Instagram platform](https://developers.facebook.com/documentation/instagram-platform/overview), [Instagram business login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login), [create an Instagram app](https://developers.facebook.com/documentation/instagram-platform/create-an-instagram-app), [Threads get started](https://developers.facebook.com/docs/threads/get-started), [Threads overview](https://developers.facebook.com/documentation/threads/overview).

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

#### Smallest working example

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

#### Posting is on by default

New companions start with `readOnly: false`, `allowWrite: true`, and
`write: { enabled: true, mode: 'pending' }`. `pending` is the friendly
default: drafts wait for your confirmation. Every host must show the
core's write disclosure at first-run, on its settings screen, and at
the enable control, and must offer a one-click disable whose disabled
state persists across restarts (`src/write-policy.mjs`).

```js
const companion = createUniversalCompanion({
  credentials: { /* copy the credentials block from the smallest example */ },
  stateDir: './companion-state', // optional: remember things on disk
});

const draft = await companion.writes.submit({
  platform: 'threads', action: 'post', accountId: '123', text: 'hi',
});
await companion.writes.confirm(draft.id); // pending mode only
```

A host that wants writes off sets all three spellings to agree:

```js
const quiet = createUniversalCompanion({
  config: {
    readOnly: true,
    allowWrite: false,
    write: { enabled: false, mode: 'pending' },
  },
  credentials: { /* same as above */ },
});
```

To pick `auto` mode (submit posts immediately; what it posts is on
you) or to use X:

```js
const companion = createUniversalCompanion({
  config: {
    write: { enabled: true, mode: 'auto' },
    x: { enabled: true, dailyBudgetUsd: 1 }, // only if you use X
  },
  credentials: { /* same as above */ },
});
```

Uncertain outcomes are journaled as `unknown` and never auto-resent;
you check the platform yourself and resolve them explicitly.

### Troubleshooting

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
raise Google's limit. The local host settings page exposes YouTube daily
units (1–10000) and daily searches (1–100); those adjust local budgeting
only, not Google's actual quota.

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

### Boundaries (the honest fine print)

- Writes are on by default with a clear disclosure and a one-click
  disable. A host can switch them off explicitly; the three config
  spellings must agree, and no platform credential means no write.
  Nobody else's approval object can substitute for the host's setting.
- Official APIs only: no scraping, no browser-cookie or session reuse,
  no unofficial clients.
- X stays disabled until you enable it with a positive daily budget.
  Owned-read pricing and likes trust only the identity X itself
  returns (`verifyOwnIdentity()`, the official `users/me` endpoint),
  never a self-asserted user id. Dispatched X requests count against
  the budget even if they fail or time out. Write costs are estimates
  (`config.x.writeCostsUsd`, defaults $0.015 per post/reply/like and
  $0.200 when a post/reply text contains a URL, including conservative
  bare domains such as `example.com/path`). Bare domains use the embedded
  1435-entry IANA TLD list plus 141 supplemental TLDs recognized by X's
  twitter-text extractor (`.onion`, legacy/reserved `.an`, `.tp`, `.um`,
  `.bl`, and older brand TLDs; `src/x-url-tlds.mjs`, no runtime network
  request). Any dot-separated prefix ending in a valid TLD counts, so
  `example.com.zzzz`, `example.com。zzzz`, and
  `example.com.zzzz/pay` are URL-bearing; long dotted hosts are scanned
  label by label without a 253-character cutoff (for example a
  255-character `a.a...com`). Conservative overcounts are intentional:
  hyphen/underscore segments (`Node.js-com`, `Hello.bar-baz`,
  `example.foo-bar`, `example.co-m`, `example.com-zzzz`) and
  fullwidth-dot numeric sentences (`版本1。中文`, `第1。章`, `2026。年`)
  count as URLs even though twitter-text does not extract them; `3.14`,
  `版本1.2`, `Node.js`, `Hello. World`, and `今天。明天` stay ordinary
  text. The local host settings page can adjust all five costs (`post`,
  `reply`, `like`, `postWithUrl`, `replyWithUrl`; defaults $0.015 /
  $0.015 / $0.015 / $0.200 / $0.200; 0.001–1000 USD each), not measured billing — check your plan's actual prices.
- Quiet hours (the overnight do-not-disturb window) only hold back
  proactive contact, automatic platform posts (a proactive action), and push
  notifications, never replies to you or a draft you confirm; overnight ranges work. The installer Q&A, chat, and
  the settings page share one setting, and the last change wins; the
  settings page and installer Q&A forms are unchanged. Chat changes accept
  only the three fixed sentence patterns (`安靜時段改成 23:00 到 07:00`,
  `以後晚上十一點後不要吵我`, `深夜不要打擾我，23:00 到 07:00`), with
  times as a 24-hour clock or 上午/下午/晚上 plus a point hour; pattern 2
  changes only the start and keeps the current end. A matching request is
  written directly to settings without first proposing a candidate, and the
  reply confirms the new interval and how to change it; if the interval is
  already current, it says no change is needed. A candidate is valid only for
  the immediately following message: only an exact `可以`, `好`, or `確定`
  (allowing only surrounding spaces and a sentence-ending `。`, `！`, or `!`; question marks and ellipses are not agreement) counts as agreement,
  and the candidate is written only after the user agrees. Every other reply
  clears the candidate immediately and writes nothing, including variants such
  as `好吧`, `好啊`, `好喔`, `好的`, `嗯`, `對`, `沒問題`, `可以喔`, `同意`,
  `OK`, and `好的，謝謝`, vague replies such as `晚一點`, `再晚一點`, or
  `早一點`, and refusals such as `不要`, `太早了，不要`, `先不要，謝謝`,
  `不要改太多`, `不要改時間`, `不要改了吧`, `不改`, `先不改`, `暫時不改`,
  `先別改`, `先不用`, `不要改動`, `不要改設定`, `這個設定不要改`,
  `我不要改這個設定`, `算了`, `算了吧`, and `太早了呢`; a refusal replies that
  quiet hours stay at the current interval, while other non-agreement replies
  ask the user to reply `可以` or restate a fixed pattern. Ordinary chat that is
  not a change request gets a normal reply and also clears the candidate. A
  candidate never crosses messages, restarts, or proactive messages (ordinary chat, a message blocked by the safety gate, a message sent while the companion is asleep, a host restart, or an interleaved proactive message clears it); when a
  new fixed pattern arrives while a candidate exists, the new pattern is
  written directly and the old candidate is not kept; changing quiet hours on
  the settings page also clears the candidate. Anything that does not match,
  including negation, vague wording, multiple ranges, extra content, or
  unrelated schedules, is not a change request: a quiet-hours clue or a
  time-change clue gets a clarifying question with the three pattern examples,
  writes nothing, and clears any old candidate; a sentence that merely
  mentions a time range without a quiet-hours or change clue, and completely
  unrelated chat (for example `我今天有一點累`, `圖書館很安靜`, or
  `手機靜音了`), get a normal reply. Polite short phrases such as `請勿打擾`,
  `勿打擾`, and `不要打擾` (including trailing particles such as
  `不要打擾我了`, `別吵我啦`, and `不要吵我好不好`), day-shift or broader
  period words (`隔天`, `次日`, `明天`, `早上`, `凌晨`, `中午`, `傍晚`) when
  they appear with a quiet-hours or time-change clue, and vague changes
  (`改晚一點`, `調整成早一點`) also only get the clarification; a bare time
  range such as `8:00到10:00要開會` or `明天8:00到10:00要開會`, and ordinary
  chat such as `不要打擾他`, get a normal reply. A candidate exists only in memory and is
  never persisted to the local host state file. The settings page and
  windowsill display the current quiet hours (with the configured time zone on
  the windowsill) and update after a chat write or settings change; a field
  being edited or changed but not yet saved is not overwritten. Deep-night priority: Deep-night priority:
  when quiet hours overlap a wake window, only the remaining part of the
  window is kept (clipped), with no postponement and no make-up wake; if
  quiet hours begin in the middle of a wake window and a wake plan already
  exists, that plan is marked for rescheduling; after quiet hours end there is
  no immediate wake, and a future time is picked inside the remaining part of
  the same window after checking the window and daily wake caps (skipping the
  window if no usable time remains or a cap is already reached); if no plan
  existed yet, the window still rolls skipChance normally at quiet end before
  picking a time; a
  window fully covered by quiet hours is cancelled for that day; after deep
  night ends there is no immediate proactive contact, while cooldowns and
  daily caps still count as usual.
- The time zone is auto-detected from the operating system (at install)
  or the browser (reported by the page when the host cannot detect one).
  If detection fails the app says so and asks you to choose from the
  settings dropdown; it does not guess. Invalid IANA zone names are
  rejected. Quiet hours, wake windows, proactive contact, diary dates,
  and windowsill dates use the configured zone and a change takes effect
  immediately. Core components (`Schedule`, `LifeSchedule`,
  `ProactivePolicy`, `SchedulerHost`) take an optional `timezone`; when
  omitted they use the host's local time (`Date` local time), and the
  bundled local host passes its configured zone (`null` until one is
  chosen, which falls back to host local time while the page prompts for
  a choice).
- YouTube posting needs an OAuth access token and is charged to the
  quota ledger at official quota-table estimates (50 units per
  comment/reply/like, not measured). Reading comment threads costs 1
  unit per call and is capped per wake (default 3 videos × 3 comments,
  configurable). Captions for videos you can't edit are not downloaded.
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
  provides a localhost-only settings/chat page, private channel, life loop,
  windowsill footprint, and write disclosure/one-click disable, but a
  phone interface, a complete social UI, and integration with a specific
  plugin host are not implemented yet; this repository is a reviewed core
  plus a local host and a read-only demo host, not a one-click installable
  plugin for a specific host. The local host uses the core write policy
  (writes on by default in `pending` mode with disclosure and persisted
  one-click disable); the minimal demo host remains read-only.
- **Layer and porting boundary:** `src/index.mjs` is the core entry and
  exports core logic only; host modules load from `src/host-entry.mjs`
  (`./host`). Core owns schedule, mood, share desire, memory, diary, and
  quota state, the write policy (`src/write-policy.mjs`), and the pure
  life-loop module (`src/life.mjs`). The host owns presentation/interaction state: sleep state,
  request records (the two ask-for-a-treat scenes), local chat messages,
  and proactive-message timestamps. The ask-for-a-treat module
  `src/host/requests.mjs` is pure logic with no Node HTTP/fs/os dependency
  so another host can reuse it. The life-loop module is also pure logic;
  the host reports interactions, sleep, or refusals back to it as facts
  (for example through `LifeLoop.noteUserResponse` or an explicit fact
  API) rather than letting the request module decide core behavior.

### Development

```sh
npm test
npm run check
```

Node.js 22.13 or newer. No runtime dependencies to install. Release
history is in [`CHANGELOG.md`](CHANGELOG.md).

### Foundation document

The 2235 Civilization Charter is included as a future porting foundation in
[`docs/foundation/2235-civilization-charter.md`](docs/foundation/2235-civilization-charter.md).
It is publicly visible (this repository is public), but it does **not** currently govern this
plugin, grant authorization, or replace the current plugin rules.

Current rules are in
[`docs/governance/current-plugin-rules.md`](docs/governance/current-plugin-rules.md).
Future adoption requirements are in
[`docs/governance/future-adoption.md`](docs/governance/future-adoption.md).

### License

Code is licensed under the MIT License. The charter text is licensed under
CC BY 4.0. See `LICENSE` and `NOTICE.md`.
