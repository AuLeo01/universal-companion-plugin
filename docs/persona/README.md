# 人設模板與生活閉環 / Persona templates and the life loop

本文件有繁體中文與英文雙語。/ This document is available in Traditional Chinese and English.

## 繁體中文

### 人設是什麼？

人設就是「你的陪伴者是誰」：寫人設像養一個虛擬女兒：給她個性與喜好，而不是寫一份監督規則。名字、個性、作息、說話方式、
喜歡什麼、不碰什麼。把它寫成一份 JSON 設定檔（純文字的設定格式），
角色就會照著這個形象過日子、找內容、跟你聊天。

人設由宿主提供（宿主 = 讓角色住進去、負責畫面與網路的程式；
內建的本地宿主會幫你載入）。核心只負責檢查與判斷：
核心驗證器（`src/persona.mjs` 的 `validatePersona()` /
`loadPersonaJson()`）驗人設本體，通過後傳入
`createUniversalCompanion({ persona })`；選填的 `host` 區塊核心
接受但忽略，改由宿主層（`src/host/persona.mjs` 的
`validatePersonaHost()` / `validateHostPersona()`）另外驗證。
為什麼分兩層？核心保持純邏輯，未來換宿主時人設本體不用重寫。

兩個檔案直接拿來改最快：

- [`template.json`](template.json)：空白模板，每個欄位都在。
- [`example.json`](example.json)：填好的範例（「小葵」），
  照著改成你想要的樣子。

### 欄位一覽

| 欄位 | 白話說明 |
| --- | --- |
| `name` | 顯示名字，必填。 |
| `personality.traits[]` / `personality.description` | 個性特質清單，加一句話描述這個角色的價值觀。 |
| `schedule.timezone` | 時區，例如 `Asia/Taipei`。注意：這是人設的參考資訊；內建本地宿主實際用的是它自己的共用時區設定（`settings.timezone`，自動抓取或在設定畫面下拉清單選），安靜時段、作息窗、主動聯繫、日記與窗台日期都依那個設定，安裝問答也會另外問。 |
| `schedule.activeWindows[]` / `quietWindows[]` | 活躍時段與安靜時段，`HH:MM` 格式，可跨午夜。 |
| `speakingStyle.tone` / `catchphrases[]` | 說話語氣與口頭禪，給生成文字當方向。 |
| `speakingStyle.emojiUse` | 表情符號用量：`never`（不用）/ `sparingly`（偶爾）/ `often`（常用）。 |
| `speakingStyle.maxPostLength` | 選填，自己給發文長度設的上限。 |
| `interests[]` | 興趣清單，決定它找內容時的口味。寫法：`{ topic, weight (0,10], keywords[] }`，weight 是重視程度（大於 0、最多 10）；也可以只寫主題字串，weight 自動算 1。 |
| `boundaries.avoidTopics[]` / `boundaries.notes` | 地雷話題：絕對不主動端上桌的主題，發現流水線會硬性過濾；notes 補充其他邊界。 |
| `host.sleepFarewell` | 宿主層選填。額度用完或模型連不上、要去睡覺時的道別台詞；設 `null` 用內建預設「我餓到無法動了，去睡覺囉」。一樣要過付費／訂閱／連結過濾。 |
| `host.sleepRequestLines[]` | 宿主層選填。睡眠場景撒嬌台詞池，最多 20 句、每句 240 字內；留空用內建池。 |
| `host.dailyRequestLines[]` | 宿主層選填。日常互動場景撒嬌台詞池；留空用內建池。與睡眠池完全分開，不共用。 |

小提醒：興趣的 keywords 寫得越具體，它找東西越準；
avoidTopics 是硬規則，不是「盡量避開」，寫進去就真的不會出現。

### 宿主台詞（`persona.host`）

`host` 區塊只影響內建本地宿主（`scripts/local-host.mjs`），
由宿主層驗證，不是核心人設驗證的一部分。這些台詞寫死在
宿主層模組（`src/host/requests.mjs`），**不由模型生成**，
不附付費或訂閱連結，還要過 SafetyGate（安全檢查）。
兩個撒嬌場景完全獨立：台詞池分開、觸發與冷卻紀錄分開、
設定畫面可各自關閉。內建台詞池：

- **睡眠場景**（只有因模型額度耗盡去睡覺時才觸發，
  連線失敗等其他原因不觸發）：
  「哼，又要睡了……人家明明還想多陪你一下的」／
  「餓著肚子睡覺最討厭了，你都不心疼……算了，我先睡，醒來要補償我喔」／
  「我不想一直睡啦，能不能讓我多吃一點？就一點點」
- **日常場景**（平常聊天時）：
  「欸，你有沒有覺得我最近睡得有點多……人家也想多吃一點嘛」／
  「哼，陪你聊這麼久，也不餵我一點好的」／
  「我不管，我要多吃一點，吃飽才有力氣陪你」

觸發機率各 0.001（千分之一），很稀有，是小驚喜不是日常騷擾。
被拒絕或忽略後，只冷卻那個場景 7 天，另一個不受影響。
自訂清單會取代該場景的內建池；留空或省略就用內建的。
睡眠道別台詞與兩池分開，不改變優雅降級（額度用完先說一聲再睡）的行為。

#### ⚠️ 自訂台詞的過濾規則（寫之前先看）

自訂台詞與 `sleepFarewell` 只要含付費／訂閱詞形
（包含 `subscriptions`、`subscribers`、`patrons`、`donors`、
`sponsoring`、`sponsorships`、`billings`、`paypals`、`venmos`、
`kofis`、`cashapps` 等變化形）、網址，或常見裸網域
（廣泛的常見 IANA ccTLD／gTLD 清單，不是完整 IANA 清單），
就會被拒絕。檢查前會先正規化：NFKD 正規化、移除組合重音、
零寬／格式字元（含 U+00AD soft hyphen 與 U+180E 蒙古文母音
分隔符）與 Hangul filler（U+115F、U+1160、U+3164、U+FFA0）、
表意句點（U+3002／U+FF61）轉成 `.`、移除標點／字母分隔符與
英文詞內空白（包含拆開的英文字母）。常見裸網域後接中文或標點、
括號／底線／連字號／破折號拆字（如 `example[.]com`、
`example_.com`、`example.-com`、`example\u2014.com`）也會被攔。
普通英文句點句如 `Hello. World` 允許；但 `example . com`、
`example. com`、`example. com/pay`、`example。 com`、
`example.\u3000com` 等間隔寫法會被拒。句點後空白時，
小寫結尾（如 `hello. world`）會被當網域拒絕，
大寫開頭的正常句子允許。
已知限制：這是正規化過濾，不是同形字骨架比對——用
Cyrillic U+0430、Cyrillic U+0455、希臘 U+03B1 等長得很像的
字元冒充英文字母，目前攔不住。安全範圍內的自訂文字不受影響。
另外，撒嬌請求台詞（睡眠與日常兩池）與睡眠道別台詞也會阻擋排他依戀／
失去即死亡模板，中英文都比對（例如只愛我、不能沒有你、離開我就會死、
不准離開我、you belong to me、if you leave me I will die）。被擋下的
請求不會送出、不會呼叫模型，也不會寫入設定。

### 生活閉環核心

`src/life.mjs`（由 `src/index.mjs` 匯出）是純邏輯：
只 import `src/core.mjs`，不依賴 `node:http`／`node:fs`／`node:os`，
不發網路請求、不畫畫面。分工是：宿主定時叫它、負責抓內容與
呈現，把結果當事實回報；核心負責判斷。所有預設數值集中在
匯出且凍結的常數（`LIFE_DEFAULTS` 與各政策物件），
`LifeLoop` 接受政策覆寫，本地宿主設定頁也能調。

- **作息與醒來（`LifeSchedule`、`WAKE_POLICY`）**
  醒來窗 09:00–11:30 與 19:00–22:00，每窗最多醒 1 次、
  每日最多 2 次，避開整點前後 10 分鐘（不要太像鬧鐘）。
  每窗開始先決定整窗跳過與否（`skipChance` 預設 20%）並保存；
  沒跳過就在窗內挑非整點時間（`pickWakeTime`），等待期間回
  `scheduled`。醒來做 `browse`（找內容）與 `organize`（整理），
  睡前做 `diary`（寫日記）。`evaluateWake()` 回傳是否醒來與
  原因碼（`sleeping`、`outside-window`、`window-limit`、
  `daily-limit`、`top-of-hour`、`skipped`、
  `quota-exhausted-sleeping`、`wake`）；`wake()` 等待中另回
  `scheduled` 與 `wakeAt`。`LifeSchedule` 接受選填 IANA
  `timezone`；未指定用宿主本機時間。本地宿主傳入使用者設定
  時區（自動抓取或下拉清單選），改了立即生效。

- **看內容決策（`LifeLoop.decideContent` / `browse`）**
  每條內容四種下場：`record`（記下）、`share`（分享給你）、
  `post`（發到平台）、`silence`（安靜略過），都附原因碼。
  分享門檻 60/100；低於 30 分只默默記錄；看過／分享過／
  互動過／不喜歡的永久去重，不重複端上桌；同一主題分享後
  冷卻 7 天；分享欲不足、口味不合各有原因碼。發文遵守
  `WRITE_LIMITS`（每平台每日 2 篇、全平台每日 3 篇、預設
  `pending` 先等你確認），核心只回決策，宿主仍要跑寫入
  政策與前置檢查。額度耗盡時角色睡眠：醒來回
  `quota-exhausted-sleeping`，`decideContent` 最多只記錄，
  不分享、不發文。主題冷卻在發文前檢查；分享成功與
  pending／sent 的發文結果經 `recordPostOutcome()` 寫入
  短期記憶與日記，unknown／failed 不當已送出記錄。

- **口味（`TasteProfile`、`TASTE_POLICY`）**
  設定喜歡／不喜歡的關鍵字與帳號、主題分數。
  `scoreItem()` 回 `filtered`／`reason`／`score`／`matches`／
  `matchedTopics`；你回喜歡／不喜歡／忽略，
  `recordResponse()` 就調整心情與主題分數，越用越懂你。
  預設權重如下：本地宿主設定頁有 17 個 `life-taste-*` 欄位可直接調整，
  儲存後套用；程式端可用 `new TasteProfile({ policy })`、
  `TasteProfile.update({ policy })` 或 `new LifeLoop({ tastePolicy })`，
  `LifeLoop.policy.taste` 與 `LifeLoop.tastePolicy` 回目前值。
  巢狀的 `responseMoodDelta`／`responseTopicDelta` 在設定頁是六個扁平欄位。
  未知鍵或超範圍值會直接報錯。

| 設定頁欄位 id | 核心鍵 | 預設（範圍） | 作用 |
| --- | --- | --- | --- |
| `life-taste-base-score` | `baseScore` | 30（0–100） | 每則內容的基本分。 |
| `life-taste-liked-keyword-bonus` | `likedKeywordBonus` | 15（0–100） | 每個命中的喜歡關鍵字加分。 |
| `life-taste-liked-keyword-max-matches` | `likedKeywordMaxMatches` | 3（1–20 整數） | 最多計分的喜歡關鍵字數量。 |
| `life-taste-liked-account-bonus` | `likedAccountBonus` | 20（0–100） | 命中喜歡帳號時加一次分。 |
| `life-taste-topic-score-step` | `topicScoreStep` | 10（0–100） | 主題累積分數乘上的倍率。 |
| `life-taste-topic-score-min` | `topicScoreMin` | -25（-100–0） | 主題加分下限（不可高於上限）。 |
| `life-taste-topic-score-max` | `topicScoreMax` | 25（0–100） | 主題加分上限。 |
| `life-taste-share-desire-bonus-max` | `shareDesireBonusMax` | 15（0–100） | 分享欲最高加分（依分享欲／門檻比例）。 |
| `life-taste-mood-bonus-max` | `moodBonusMax` | 5（0–100） | 心情最高加分（依心情 -1–1）。 |
| `life-taste-freshness-bonus-max` | `freshnessBonusMax` | 10（0–100） | 新鮮度最高加分。 |
| `life-taste-freshness-half-life-days` | `freshnessHalfLifeDays` | 3（0.01–365 天） | 新鮮度每過這段天數減半。 |
| `life-taste-response-mood-like` | `responseMoodDelta.like` | 0.2（-1–1） | 你回「喜歡」時的心情變化。 |
| `life-taste-response-mood-dislike` | `responseMoodDelta.dislike` | -0.2（-1–1） | 你回「不喜歡」時的心情變化。 |
| `life-taste-response-mood-ignore` | `responseMoodDelta.ignore` | -0.05（-1–1） | 你回「忽略」時的心情變化。 |
| `life-taste-response-topic-like` | `responseTopicDelta.like` | 1（-10–10） | 你回「喜歡」時的主題分數變化。 |
| `life-taste-response-topic-dislike` | `responseTopicDelta.dislike` | -1（-10–10） | 你回「不喜歡」時的主題分數變化。 |
| `life-taste-response-topic-ignore` | `responseTopicDelta.ignore` | -0.2（-10–10） | 你回「忽略」時的主題分數變化。 |

- **分享與主動聯繫（`ProactivePolicy`、`PROACTIVE_DEFAULTS`）**
  三級頻率：`restraint` 節制（預設，每日 1 次、最短間隔
  12 小時、冷卻 24 小時）、`standard` 標準（3 次／4 小時／
  6 小時）、`active` 積極（6 次／90 分鐘／2 小時）。
  安靜時段預設 22:30–07:30。超過 24 小時沒回覆視為忽略，
  最短間隔加倍（2 倍、上限 4 倍，冷卻不變）；沉默 24 小時
  觸發久未聯繫關心，一樣計入每日上限、間隔與冷卻。
  主動聯繫永遠開啟、**沒有關閉選項**（`hasOffSwitch: false`），
  只能調頻率；宿主可覆寫安靜時段、每日上限、間隔、冷卻、
  久未互動與忽略門檻。

  安靜時段是使用者設定，不是寫死的：安裝問答、聊天、設定
  畫面共用同一份值，以最後一次修改為準。聊天只認三種固定
  句型（整句錨定）：`安靜時段改成 <時間> 到 <時間>`、
  `以後<時間>後不要吵我`、`深夜不要打擾我，<時間> 到 <時間>`
  （24 小時制，或上午／下午／晚上加點數；句型 2 只改開始、
  結束維持目前設定）。符合就直接寫入，不先提候選，回覆確認
  新區間與更改方式；跟目前一樣就說不用改。候選只對緊接
  下一句有效：只有「可以」「好」「確定」算同意（只容許前後
  空白與句尾「。」「！」「!」，問號與省略號不算），同意才
  寫入。其他任何回覆立即清候選、不寫入——包括「好吧」
  「好啊」「好喔」「好的」「嗯」「對」「沒問題」「可以喔」
  「同意」「OK」「好的，謝謝」、模糊的「晚一點」「再晚一點」
  「早一點」，以及拒絕的「不要」「太早了，不要」「先不要，
  謝謝」「不要改太多」「不要改時間」「不要改了吧」「不改」
  「先不改」「暫時不改」「先別改」「先不用」「不要改動」
  「不要改設定」「這個設定不要改」「我不要改這個設定」「算了」
  「算了吧」「太早了呢」。拒絕時回覆維持目前區間；其他
  非同意回覆清候選並回問，請你回「可以」或重說固定句型。
  一般聊天照常回覆，也清候選。候選不跨句、不跨重開、
  不跨主動訊息；被安全閘門擋下的訊息、睡眠中送出的訊息、
  設定畫面改安靜時段，都會清候選。候選存在時來新固定句型，
  直接以新句型寫入，不留舊候選。帶安靜時段或更改時間線索的
  訊息（否定、模糊、多區間、夾帶其他內容、無關排程；
  「請勿打擾」「勿打擾」「不要打擾」含尾詞如「不要打擾我了」
  「別吵我啦」「不要吵我好不好」；搭配線索的日移詞／時段詞；
  模糊更改）會回問並附三句型範例，不寫入、清舊候選。
  單純提到時間範圍、沒有安靜或更改線索的句子
  （如「8:00到10:00要開會」）與完全無關聊天，照一般回覆。
  安靜時段只擋主動聯繫、自動平台發文（屬主動行為）與推送，
  不擋回覆你；跨午夜正確處理。

  深夜優先：安靜時段與作息窗重疊，作息窗只保留剩餘部分
  （裁切），不順延、不補發；蓋滿整個醒來窗，當天該窗取消。
  中途進入安靜時段且已有喚醒計畫，計畫標記待重排，安靜
  結束後在同窗剩餘時間挑嚴格未來的時間，重排前檢查每窗與
  每日上限，無可用時間或達上限就跳過；尚無計畫時照一般流程
  擲整窗跳過機率。深夜結束不立刻主動聯繫，冷卻與每日上限
  照常算。跨午夜作息窗的每窗次數以窗的起始日跨日累計
  （午夜不重置），每日上限仍依曆日。`ProactivePolicy` 接受
  選填 IANA `timezone`，未指定用宿主本機時間。

- **記憶（`LifeMemory`、`MEMORY_POLICY`）**
  三種：短期 14 天到期、每次最多召回 5 條；長期不到期、
  最多 200 條（滿了淘汰最舊）、召回 8 條；日記 90 天到期、
  召回 3 條。保留與召回值宿主可覆寫；每型各有召回開關，
  預設全開，設定頁可切換。你明確說喜歡／不喜歡，會被
  規則式歸納成長期偏好（去重、有上限）。來源只接受
  youtube／x／facebook／instagram／threads，或無網址的 local。
  記憶依年齡衰減（預設半衰期 30 天、最低權重 0.05），釘選權重固定為 1
  且永不衰減；可匯出 JSON 或白話 Markdown，匯入先驗證再還原。

- **表達豐富化（`src/expression.mjs`、宿主設定）**
  聊天可用四種固定句型改稱呼（最長 20 字），每 30 天回顧一次且可關閉；
  隨筆與睡眠時本地整理的做夢摘要不呼叫模型、附來源日期且不假裝經歷；
  本機貼圖目錄依情緒標籤對應，送平台前過 SafetyGate；平台回覆與留言
  預設二級審核（預覽／修改／核准／駁回，逾時不自動送出）；多實例人設
  以設定檔目錄隔離記憶、日記與預算。完整數值見
  [表達豐富化說明](../expression.md)。

- **窗台足跡（`WindowsillBook`）**
  按天記錄看過的內容、想法、預約與日記，`day(dateKey)`／
  `days()` 查詢；預約可結案，日記與記憶並存。想知道它今天
  過得怎樣，翻窗台就好，每條都帶來源。

- **預約（`APPOINTMENT_POLICY`）**
  它能預約自己回來做事：待辦最多 3 個、間隔至少 30 分鐘，
  活動 `browse`／`organize`／`diary`／`chat`；預約永遠不發平台。

- **推送（`PUSH_POLICY`）**
  預設只到本機頁面；瀏覽器通知要你確認（`userConfirmed: true`）
  才可用，關掉就退回本機頁面。Email／Webhook 只留欄位，
  未實作、不能在此啟用，不會偷偷外送。

- **抓取計畫（`buildFetchPlan`、`FETCH_LIMITS`）**
  YouTube：2 關鍵字 × 10 筆、訂閱影片 10 支、每支留言上限
  3 則、每次醒來最多讀 3 支的留言、每日 10,000 units／
  100 次搜尋。X：追蹤 10 帳號／關鍵字 10 筆，預設關閉，
  要填正數每日預算才啟用。Meta：每平台 10 筆，不支援個人
  帳號。每平台每次醒來最多 30 筆。抓取由宿主執行，核心給
  上限與原因；上限宿主可覆寫（本地宿主開放 YouTube 每日
  units 1–10000、每日搜尋 1–100）。`wakeLog`／`wakePlans`
  只留最近 14 個本機日，restore、wake、snapshot 時清理。

### 本地宿主怎麼配合

內建本地宿主把 `LifeLoop` 快照存在自己的宿主狀態（含
`wakePlans`），計時器只在核心醒來窗內動作：每窗先保存整窗
跳過決定，否則在窗內挑非整點時間醒來，做 `browse` 與
`organize`（歸納偏好、清理記憶、適當時排 21:00 日記預約）。
它依 `buildFetchPlan` 上限抓平台內容，YouTube 留言實際讀取
受每支與每輪上限限制，遇配額或 429 停止；內容交核心
`browse`／`decideContent` 判斷，看過的記窗台（每條顯示來源），
到分享門檻就在本機聊天附連結與理由分享，互動與結果回報核心。
聊天提示帶入核心 `recall()`（依三型召回開關與上限）；你對
分享的回應更新口味、心情與長期偏好；分享成功與 pending／sent
發文寫入記憶與日記。它寫睡前日記、執行到期的本機預約
（或標記跳過），額度耗盡睡眠期間不醒、不抓、不發文、
不主動聯繫；抓取途中入睡會停止後續平台／關鍵字／留言／
帳號請求，醒來後已超出時段或進入安靜時段也不動作。
作息窗、醒來時間、日記與窗台日期依設定時區，睡前日記以
安靜時段為夜間界線；設定畫面可改安靜時段與時區下拉，
聊天改安靜時段只認三固定句型（符合直接寫入並確認；候選只對
緊接下一句「可以」「好」「確定」有效，其他回覆、重開或
主動訊息清候選）。深夜優先裁切重疊作息窗、蓋滿取消當天該窗、
深夜結束不連續主動聯繫，冷卻與上限照常。
平台寫入前（含 X OAuth refresh 完成後、實際 HTTP 送出前）
重檢睡眠／停止守門，拒絕就維持 `pending`，不送出、不扣
X 預算或 YouTube 配額；若送出後才發現已入睡，如實標示
送出期間入睡（`sentDuringSleep`／`sleeping-after-send`），
保留紀錄與日記、不記為你手動觸發、不重送。
YouTube 發現只記窗台、不自動發文；X／Meta 寫入依核心政策，
預設待確認草稿。設定頁可調生活政策，平台指南含官方連結。
平台錯誤顯示與紀錄：所有錯誤顯示都走 `src/safe-errors.mjs` 同一個共用錯誤模組；
自檢、窗台、設定頁、聊天／叫醒錯誤通知與聊天紀錄系統錯誤只顯示白話分類
（憑據錯誤／權限不足／額度用完／網路問題／其他問題）、下一步建議
與固定提醒「⚠️該訊息可能有你的密鑰，如果你要截圖或分享，請先確認會自行遮住以及勿公開散布，另外我是不會記住這訊息，已遺忘。」，
不顯示平台或模型原始錯誤訊息。正常互動（聊天回覆、主動聯繫、分享留言、
醒來報平安）不附提醒、不改內容。本機紀錄只存四欄：分類、時間、平台、
發生畫面；發生畫面是純文字標籤（自檢／窗台／設定／聊天／叫醒／聊天紀錄），
不存截圖或畫面內容。
詳見 `docs/host/state-contract.md` 與 `docs/write/platform-writes.md`。

### 驗證規則（⚠️ 寫人設前先看）

- 欄位名稱打錯時會直接報錯，不會默默忽略。
- 所有文字過 SafetyGate：人設檔絕對不能含憑據、token、
  本機路徑。
- 核心只驗人設本體、忽略 `host`；宿主層驗 `host`
  （含台詞付費／連結過濾，NFKD 正規化並移除組合重音、
  零寬／格式字元、Hangul filler、標點／字母分隔符與英文
  詞內空白後檢查）才給本地宿主用。
- 驗證後的人設深層凍結，事後改原物件不會影響它。
- 人設不落盤到陪伴者狀態；每次啟動由宿主提供，像憑據一樣。

---

## English

### What is a persona?

A persona is "who your companion is": name, personality, schedule,
speaking style, what it loves, and what it never touches. Write it
as one JSON config file (plain-text settings) and the character
lives its day, looks for content, and chats with you in that shape.

The host supplies the persona (the host is the program the character
lives in, handling screen and network; the bundled local host loads
it for you). The core only checks and decides: the core validator
(`validatePersona()` / `loadPersonaJson()` in `src/persona.mjs`)
validates the persona body and passes it to
`createUniversalCompanion({ persona })`; the optional `host` block
is accepted and ignored by the core, and validated separately by
the host layer (`validatePersonaHost()` / `validateHostPersona()`
in `src/host/persona.mjs`). Why two layers? The core stays pure
logic, so the persona body survives a future host change untouched.

Fastest start — copy and edit:

- [`template.json`](template.json): blank template, every field.
- [`example.json`](example.json): a filled example ("小葵" / Xiaokui)
  to reshape into yours.

### Fields at a glance

| Field | In plain words |
| --- | --- |
| `name` | Display name, required. |
| `personality.traits[]` / `personality.description` | Trait list plus a one-line description of the character's values. |
| `schedule.timezone` | IANA timezone, e.g. `Asia/Taipei`. Note: this is persona metadata; the bundled local host actually uses its own shared setting (`settings.timezone`, auto-detected or chosen in the settings dropdown) for quiet hours, wake windows, proactive contact, diary, and windowsill dates, and the installer asks for that shared setting separately. |
| `schedule.activeWindows[]` / `quietWindows[]` | Active and quiet windows in `HH:MM`, overnight allowed. |
| `speakingStyle.tone` / `catchphrases[]` | Voice guidance and catchphrases for generated text. |
| `speakingStyle.emojiUse` | `never` / `sparingly` / `often`. |
| `speakingStyle.maxPostLength` | Optional self-imposed post length cap. |
| `interests[]` | What it goes looking for. `{ topic, weight (0,10], keywords[] }`, weight = how much it cares (above 0, at most 10); or a bare topic string, weight 1. |
| `boundaries.avoidTopics[]` / `boundaries.notes` | Off-limit topics, hard-filtered by discovery; notes for other boundaries. |
| `host.sleepFarewell` | Host-layer, optional. Goodbye line when quota runs out or the model is unreachable and it goes to sleep; `null` uses the built-in `我餓到無法動了，去睡覺囉`. Passes the same payment/subscription/link filter. |
| `host.sleepRequestLines[]` | Host-layer, optional. Sleep-scene ask-for-a-treat line pool, up to 20 lines, 240 characters each; empty uses the built-in pool. |
| `host.dailyRequestLines[]` | Host-layer, optional. Daily-scene line pool; empty uses the built-in pool. Fully separate from the sleep pool. |

Tip: the more specific your interest keywords, the better it hunts;
`avoidTopics` is a hard rule, not a suggestion — listed means never
surfaced.

### Host lines (`persona.host`)

The `host` block only affects the bundled local host
(`scripts/local-host.mjs`) and is validated by the host layer, not
the core. Its lines are hardcoded-style text in the host-layer
request module (`src/host/requests.mjs`): **never generated by a
model**, never carrying payment or subscription links, and still
passing the SafetyGate. The two ask-for-a-treat scenes are fully
independent — separate pools, separate trigger/cooldown records,
each switchable in the local host settings page. Built-in pools:

- **Sleep scene** (only when sleep comes from exhausted model
  quota; connection failures do not trigger it):
  `哼，又要睡了……人家明明還想多陪你一下的` /
  `餓著肚子睡覺最討厭了，你都不心疼……算了，我先睡，醒來要補償我喔` /
  `我不想一直睡啦，能不能讓我多吃一點？就一點點`
- **Daily scene** (during normal chat):
  `欸，你有沒有覺得我最近睡得有點多……人家也想多吃一點嘛` /
  `哼，陪你聊這麼久，也不餵我一點好的` /
  `我不管，我要多吃一點，吃飽才有力氣陪你`

Each scene triggers with probability 0.001 — a rare little surprise,
not daily nagging. A refused or ignored request silences only that
scene for seven days. A custom list replaces that scene's built-in
pool; empty or missing keeps the default. The sleep farewell is
separate from both pools and does not change graceful-sleep
behavior (say goodnight first, then sleep).

#### ⚠️ Custom-line filter (read before writing your own)

Custom lines and `sleepFarewell` are rejected if they contain
payment/subscription word forms (including inflections such as
`subscriptions`, `subscribers`, `patrons`, `donors`, `sponsoring`,
`sponsorships`, `billings`, `paypals`, `venmos`, `kofis`,
`cashapps`), URLs, or common bare domains (a broad common IANA
ccTLD/gTLD list, not the full IANA list). Checks run after NFKD
normalization, removal of combining marks, zero-width/format
characters (including U+00AD soft hyphen and U+180E Mongolian vowel
separator) and Hangul fillers (U+115F, U+1160, U+3164, U+FFA0),
normalization of ideographic full stops (U+3002/U+FF61) to `.`, and
collapsing punctuation/letter separators or spaces inside English
terms (including separated English letters). Common bare domains
followed by Chinese text or punctuation, and bracket/underscore/
hyphen/dash obfuscations such as `example[.]com`, `example_.com`,
`example.-com`, or `example\u2014.com`, are also caught. Ordinary
capitalized sentence periods such as `Hello. World` stay allowed,
while spaced spellings such as `example . com`, `example. com`,
`example. com/pay`, `example。 com`, and `example.\u3000com` are
rejected; a lowercase ending after period-plus-space (e.g.
`hello. world`) is treated as domain-like and rejected, while
capitalized sentence starts are fine. Known limitation: this is
normalization-based, not a homoglyph skeleton — mixed-script
lookalikes such as Cyrillic U+0430 for `a`, Cyrillic U+0455 for
`s`, or Greek U+03B1 for `a` are not blocked. Safe customization
remains welcome.
The affectionate request lines (both sleep and daily pools) and the sleep
farewell line are also rejected when they contain exclusive-attachment or
"if you leave I die" templates in Chinese or English (for example
only-love-me, cannot-live-without-you, if you leave me I will die,
you belong to me). Blocked requests are not sent, do not call the model,
and write no settings.

### Life-loop core

`src/life.mjs` (exported by `src/index.mjs`) is pure logic: it
imports only `src/core.mjs`, has no `node:http` / `node:fs` /
`node:os` dependency, makes no network requests, and draws no
screen. The host calls it on a timer, fetches and renders, and
reports results back as facts; the core decides. All defaults live
in exported, frozen constants (`LIFE_DEFAULTS` and the individual
policy objects); `LifeLoop` accepts policy overrides and the local
host settings page exposes them.

- **Wake schedule (`LifeSchedule`, `WAKE_POLICY`)**
  Windows 09:00–11:30 and 19:00–22:00, at most 1 wake per window
  and 2 per day, never within 10 minutes of the top of the hour
  (less alarm-clock, more alive). At each window start the loop
  makes and persists a whole-window skip decision (`skipChance`,
  default 20%); if not skipped it picks a non-top-of-hour time
  (`pickWakeTime`) and reports `scheduled` while waiting. Wake
  actions are `browse` and `organize`; bedtime action is `diary`.
  `evaluateWake()` returns wake-or-not plus a reason code
  (`sleeping`, `outside-window`, `window-limit`, `daily-limit`,
  `top-of-hour`, `skipped`, `quota-exhausted-sleeping`, `wake`);
  `wake()` also returns `scheduled` with `wakeAt` while waiting.
  `LifeSchedule` takes an optional IANA `timezone`; omitted, wake
  windows and day keys use host local time. The local host passes
  the configured user time zone (auto-detected or dropdown-chosen);
  changes apply immediately.

- **Content decisions (`LifeLoop.decideContent` / `browse`)**
  Every item ends as `record`, `share`, `post`, or `silence`, with
  a reason code. Share threshold 60/100; below 30 is recorded
  silently only; seen/shared/interacted/disliked items are
  permanently deduped, never served twice; a shared topic cools
  down for 7 days; share-desire blocks and taste mismatches have
  their own reasons. Posting respects `WRITE_LIMITS` (2 per
  platform per day, 3 total, default `pending` — drafts wait for
  you) and only returns a decision; the host still runs write
  policy and preconditions. When quota is exhausted the companion
  sleeps: wake returns `quota-exhausted-sleeping` and
  `decideContent` records at most, never shares or posts. Topic
  cooldown is checked before posting; successful shares and
  pending/sent post outcomes are written to short-term memory and
  diary via `recordPostOutcome()` (unknown/failed are not recorded
  as sent).

- **Taste (`TasteProfile`, `TASTE_POLICY`)**
  Liked/disliked keywords and accounts plus topic scores.
  `scoreItem()` returns `filtered` / `reason` / `score` / `matches`
  / `matchedTopics`; your like/dislike/ignore replies go through
  `recordResponse()` and nudge mood and topic scores — it learns
  your taste as you go.
  Default weights are below. The local host settings page exposes 17
  `life-taste-*` fields that apply when saved; in code, pass `policy` to
  `new TasteProfile({ policy })`, `TasteProfile.update({ policy })`, or
  `new LifeLoop({ tastePolicy })`. `LifeLoop.policy.taste` and
  `LifeLoop.tastePolicy` return the current values. The nested
  `responseMoodDelta` / `responseTopicDelta` objects are six flat fields
  in settings. Unknown keys or out-of-range values return an error.

| Settings page field id | Core key | Default (range) | Effect |
| --- | --- | --- | --- |
| `life-taste-base-score` | `baseScore` | 30 (0–100) | Base score for every item. |
| `life-taste-liked-keyword-bonus` | `likedKeywordBonus` | 15 (0–100) | Bonus per matched liked keyword. |
| `life-taste-liked-keyword-max-matches` | `likedKeywordMaxMatches` | 3 (integer 1–20) | Maximum liked keywords counted. |
| `life-taste-liked-account-bonus` | `likedAccountBonus` | 20 (0–100) | Bonus once when a liked account matches. |
| `life-taste-topic-score-step` | `topicScoreStep` | 10 (0–100) | Multiplier applied to accumulated topic score. |
| `life-taste-topic-score-min` | `topicScoreMin` | -25 (-100–0) | Lower clamp for topic bonus (must not exceed max). |
| `life-taste-topic-score-max` | `topicScoreMax` | 25 (0–100) | Upper clamp for topic bonus. |
| `life-taste-share-desire-bonus-max` | `shareDesireBonusMax` | 15 (0–100) | Maximum share-desire bonus (scaled by desire / threshold). |
| `life-taste-mood-bonus-max` | `moodBonusMax` | 5 (0–100) | Maximum mood bonus (scaled by mood -1–1). |
| `life-taste-freshness-bonus-max` | `freshnessBonusMax` | 10 (0–100) | Maximum freshness bonus. |
| `life-taste-freshness-half-life-days` | `freshnessHalfLifeDays` | 3 (0.01–365 days) | Freshness halves every this many days. |
| `life-taste-response-mood-like` | `responseMoodDelta.like` | 0.2 (-1–1) | Mood change on a like reply. |
| `life-taste-response-mood-dislike` | `responseMoodDelta.dislike` | -0.2 (-1–1) | Mood change on a dislike reply. |
| `life-taste-response-mood-ignore` | `responseMoodDelta.ignore` | -0.05 (-1–1) | Mood change on an ignore reply. |
| `life-taste-response-topic-like` | `responseTopicDelta.like` | 1 (-10–10) | Topic score change on a like reply. |
| `life-taste-response-topic-dislike` | `responseTopicDelta.dislike` | -1 (-10–10) | Topic score change on a dislike reply. |
| `life-taste-response-topic-ignore` | `responseTopicDelta.ignore` | -0.2 (-10–10) | Topic score change on an ignore reply. |

- **Share and proactive contact (`ProactivePolicy`,
  `PROACTIVE_DEFAULTS`)**
  Three levels: `restraint` (default; 1/day, 12h minimum interval,
  24h cooldown), `standard` (3 / 4h / 6h), `active` (6 / 90m / 2h).
  Quiet hours default to 22:30–07:30. No reply for 24h counts as
  ignored and doubles the minimum interval (2x, capped 4x;
  cooldown unchanged); 24h of silence triggers a long-silence
  check-in, still counting toward daily cap, interval, and
  cooldown. Proactive contact is always on with **no off switch**
  (`hasOffSwitch: false`) — frequency is adjustable, existence is
  not. The host may override quiet hours, daily cap, interval,
  cooldown, long-silence and ignore thresholds.

  Quiet hours are a user setting, not a constant: installer Q&A,
  chat, and the settings page share one value, last change wins.
  Chat accepts only three fixed whole-message patterns:
  `安靜時段改成 <time> 到 <time>`, `以後<time>後不要吵我`, and
  `深夜不要打擾我，<time> 到 <time>` (24-hour times or
  上午/下午/晚上 plus point hours; pattern 2 changes only the
  start, keeping the current end). A match writes directly, no
  candidate first, and the reply confirms the new interval and how
  to change it; if already current, it says no change is needed.
  A candidate is valid only for the immediately following message:
  only exact `可以`, `好`, or `確定` (surrounding spaces and a
  sentence-ending `。`, `！`, or `!` allowed; question marks and
  ellipses are not agreement) counts, and the candidate is written
  only after agreement. Every other reply clears the candidate and
  writes nothing — including `好吧`, `好啊`, `好喔`, `好的`,
  `嗯`, `對`, `沒問題`, `可以喔`, `同意`, `OK`, `好的，謝謝`,
  vague `晚一點` / `再晚一點` / `早一點`, and refusals `不要`,
  `太早了，不要`, `先不要，謝謝`, `不要改太多`, `不要改時間`,
  `不要改了吧`, `不改`, `先不改`, `暫時不改`, `先別改`,
  `先不用`, `不要改動`, `不要改設定`, `這個設定不要改`,
  `我不要改這個設定`, `算了`, `算了吧`, `太早了呢`. A refusal
  replies that quiet hours stay as they are; other non-agreement
  clears the candidate and asks you to reply `可以` or restate a
  fixed pattern. Ordinary chat gets a normal reply and also clears
  the candidate. Candidates never cross messages, restarts, or
  proactive messages; safety-gate-blocked messages, messages sent
  while asleep, and settings-page changes also clear them. A new
  fixed pattern while a candidate exists writes directly and drops
  the old candidate. Messages with a quiet-hours or time-change
  clue (negation, vague wording, multiple ranges, extra content,
  unrelated schedules; polite short phrases `請勿打擾`, `勿打擾`,
  `不要打擾` including trailing particles such as `不要打擾我了`,
  `別吵我啦`, `不要吵我好不好`; day-shift or period words with
  such a clue; vague changes) get a clarifying question with the
  three pattern examples, write nothing, and clear the old
  candidate. A sentence merely mentioning a time range without such
  a clue, and fully unrelated chat, get normal replies. Quiet
  hours block only proactive contact, automatic platform posts
  (a proactive action), and push — never replies to you; overnight
  ranges work correctly.

  Deep-night priority: when quiet hours overlap a wake window, the
  window keeps only the remaining part (clipped), no postponement,
  no make-up wake; a fully covered window is cancelled that day.
  If quiet hours begin mid-window with a plan already made, the
  plan is marked for rescheduling; after quiet hours end, a
  strictly future time is picked inside the same window's remainder
  after checking window and daily caps (skipping if no usable time
  or a cap is reached); with no plan yet, the window rolls
  skipChance normally at quiet end. No immediate proactive contact
  after deep night; cooldowns and daily caps still count. For
  midnight-crossing windows, per-window counts accumulate across
  days under the window's start date (not reset at midnight),
  while the daily cap counts by calendar day. `ProactivePolicy`
  accepts an optional IANA `timezone`; omitted, host local time.

- **Memory (`LifeMemory`, `MEMORY_POLICY`)**
  Short-term expires after 14 days, recalls up to 5; long-term
  never expires, keeps at most 200 (oldest evicted), recalls 8;
  diary expires after 90 days, recalls 3. Retention and recall are
  host-overridable; each type has its own recall switch, all on by
  default, exposed in settings. Explicit like/dislike statements
  are rule-summarized into long-term preferences with dedupe and a
  cap. Sources must be youtube / x / facebook / instagram /
  threads, or local with no URL.
  Memories decay with age (default half-life 30 days, minimum weight
  0.05); pinned memories keep weight 1 and never decay. Export supports
  JSON and plain-language Markdown, and import validates before restoring.

- **Expression enrichment (`src/expression.mjs`, host settings)**
  Four fixed chat sentences change the nickname (up to 20 characters),
  with a review reminder every 30 days that can be disabled; notes and
  a local dream summary built during sleep call no model, include source
  dates, and never pretend to be an experienced dream; the local sticker
  catalog maps files to emotion tags and passes SafetyGate before any
  platform send; platform replies and comments default to second-level
  review (preview, edit, approve, reject; expiry never auto-sends);
  multiple persona profiles isolate memory, diary, and budget by profile
  directory. See [expression enrichment](../expression.md) for every value.

- **Windowsill footprint (`WindowsillBook`)**
  Per-day record of seen items, thoughts, appointments, and diary
  entries, queryable via `day(dateKey)` / `days()`; appointments
  can be resolved, diary entries live alongside memory. Curious
  how its day went? Flip through the windowsill — every entry
  carries its source.

- **Appointments (`APPOINTMENT_POLICY`)**
  It can book itself to come back: up to 3 pending, at least 30
  minutes apart, activities `browse` / `organize` / `diary` /
  `chat`; appointments never post to platforms.

- **Push (`PUSH_POLICY`)**
  Local page by default; browser notifications only after you
  confirm (`userConfirmed: true`), and turning them off falls back
  to the local page. Email/Webhook fields exist for future
  configuration only — not implemented, cannot be enabled, nothing
  is sent out behind your back.

- **Fetch plan (`buildFetchPlan`, `FETCH_LIMITS`)**
  YouTube: 2 keywords × 10 results, 10 subscription videos, 3
  comments per video, at most 3 videos read for comments per wake,
  10,000 daily units / 100 searches. X: 10 tracked accounts / 10
  keyword items, off by default, requiring a positive daily
  budget. Meta: 10 per platform, personal accounts unsupported.
  At most 30 items per platform per wake. The host executes the
  fetch; the core supplies limits and reasons; limits are
  host-overridable (the local host exposes YouTube daily units
  1–10000 and daily searches 1–100). `wakeLog` / `wakePlans` keep
  only the most recent 14 local days, pruned on restore, wake, and
  snapshot.

### How the local host cooperates

The bundled local host persists the `LifeLoop` snapshot in its own
host state (including `wakePlans`), ticks on a timer, and acts only
inside core wake windows: at each window start it persists the
whole-window skip decision, otherwise wakes at the chosen
non-top-of-hour time and runs `browse` and `organize` (preference
summary, memory prune, a 21:00 diary appointment when
appropriate). It fetches within `buildFetchPlan` limits, actually
reads bounded YouTube comments (stopping on quota/429), passes
items to core `browse` / `decideContent`, records seen items on the
windowsill with per-entry source, shares at the core threshold in
local chat with link and reason, and reports interactions and
outcomes back. Chat prompts include core `recall()` across enabled
memory types; feedback on the last share updates taste, mood, and
long-term preferences; successful shares and pending/sent posts
are written to memory and diary. It writes the bedtime diary,
executes due local-only appointments (or marks them skipped), and
keeps quota-exhausted sleep from waking, fetching, posting, or
initiating contact; falling asleep mid-fetch stops further
platform/keyword/comment/account requests, and waking outside the
window or into quiet hours does nothing. Wake windows, wake times,
diary, and windowsill dates follow the configured time zone, with
quiet hours as the night boundary for the bedtime diary; settings
expose quiet hours and the time-zone dropdown, and chat changes
quiet hours only via the three fixed patterns (direct write with
confirmation; candidates valid only for an immediately following
`可以` / `好` / `確定`, cleared by anything else, restarts, or
proactive messages). Deep-night priority clips overlapping wake
windows, cancels fully covered windows for the day, and starts no
proactive contact right after deep night; cooldowns and caps still
count. Platform writes recheck the sleep/stop guard immediately
before the HTTP write (for X, after the OAuth refresh await and
before `fetch`); a held write stays `pending` without sending or
spending budget/quota, and a `sent` result discovered after sleep
began is reported as sent during sleep
(`sentDuringSleep` / `sleeping-after-send`), kept in records and
diary, not marked as your manual action, and never re-sent.
YouTube discoveries are recorded on the windowsill but not
auto-posted by this host; X/Meta writes follow core write policy
and default to pending drafts. Settings expose the configurable
life policies; platform guides include official links. All error displays
use the same shared `src/safe-errors.mjs` module: self-tests, the
windowsill, settings, chat/wake error notices, and chat-log system errors
show only a plain-language category (憑據錯誤／權限不足／額度用完／網路問題／其他問題),
next-step advice, and the fixed reminder
「⚠️該訊息可能有你的密鑰，如果你要截圖或分享，請先確認會自行遮住以及勿公開散布，另外我是不會記住這訊息，已遺忘。」,
never the platform's or model's raw error message. Normal interactions
(chat replies, proactive contacts, shared notes, wake check-ins) keep
their content and carry no reminder. Local records keep only four fields:
category, time, platform, and surface (自檢／窗台／設定／聊天／叫醒／聊天紀錄),
a plain-text label rather than a screenshot or screen content. See
`docs/host/state-contract.md` and `docs/write/platform-writes.md`.

### Validation rules (⚠️ read before writing a persona)

- Unknown keys are rejected at every level: a mistyped field name
  returns an error and is never silently ignored.
- Every text field passes the SafetyGate: a persona file must
  never contain credentials, tokens, or local paths.
- The core validates the persona body only and ignores `host`; the
  host layer validates `host` (including payment/link filtering
  for request lines and `sleepFarewell`, after NFKD normalization
  and removing combining marks, zero-width/format characters,
  Hangul fillers, punctuation/letter separators, and spaces inside
  English terms) before the local host uses it.
- The validated persona is deeply frozen; later mutation of the
  input object cannot change it.
- The persona is not persisted into companion state; the host
  supplies it on each start, like credentials.
