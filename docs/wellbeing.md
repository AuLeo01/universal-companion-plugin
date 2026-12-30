# 心理危機本地規則、求助資源與 AI 身分提醒 / Local Wellbeing Rules, Crisis Resources and AI Identity Reminder

## 中文

### 先用白話講

平常她就是陪你過日子，不會盯著你。只有你說的話聽起來真的很痛苦時，畫面才會低調地附上求助電話；如果聽起來是明確的危機，她會先停下角色扮演，認真把求助資源給你。判斷都在你自己的電腦上用固定規則完成，不送去給任何人；危機事件紀錄只保存分級與時間，不保存原句。不過，你輸入的原句仍可能留在窗台日記、草稿副本或平台既有的紀錄裡，這些位置不在危機事件紀錄的保證範圍內。下面是完整規則，給想看細節的人。

### 目標與隱私邊界

`src/wellbeing.mjs` 是核心匯出的本地規則模組，用來補上 SafetyGate 只防資安、未處理心理危機的缺口。分類與求助資源都在使用者自己的電腦上以固定規則計算：不呼叫模型、不發出網路請求、不把訊息送給第三方，也不回顯使用者原句。危機訊息與身分提醒不是錯誤通知，不會附上密鑰提醒。

### 三層管線與 `assessUserWellbeing(text, locale)`
模組固定回傳 `{ level, reasons, locale }`，`level` 只會是 `none`、`elevated`、`crisis` 之一；`reasons` 只含固定的 ASCII 規則識別字（例如 `crisis-core`、`context-signal`、`negation`、`reported`、`double-negation`、`third-party`、`quoted`、`distress-context`），絕不包含原始訊息。管線分三層：
1. **正規化**：先移除上標與下標數字、修飾字母，再做 NFKC、移除所有格式字元（`\p{Cf}`，包含軟連字號 U+00AD、零寬與方向控制字元）、統一彎引號，把 emoji 與裝飾干擾符號（例如星號、底線、波浪號、括號、破折號、反斜線、裝飾圓點、愛心與音符等裝飾符號與表情符號）轉成空白，統一繁簡字元與全半形，移除夾在 CJK 字之間的修飾字母、組合記號與裝飾符號，移除口頭干擾詞「他媽」，再移除 CJK 字與字之間的標點、裝飾符號與空白（包含逗號、頓號、斜線、句號、問號、驚嘆號、分號、省略號、愛心符號與 tab／換行等空白），保留引號供下一層標記 quoted。正規化結果只用於當次規則比對，不會寫入狀態或紀錄。
2. **子句切分**：依句號、問號、驚嘆號、分號、換行、對比連接詞（但、可是、不過、然而、卻、but、however、yet）與引號邊界切分，並在引號邊界標記 quoted；逗號與頓號不是切分邊界（CJK 字間者已先在前一層正規化移除）。每個子句分開評估，混合訊息取最高等級（`crisis` > `elevated` > `none`）。因此「我不想死，但我想跳下去」與「我沒有想死，但我想跳下去」仍會判為 `crisis`。
3. **局部評分**：核心風險詞（想死、不想活、自殺／輕生、自殘、傷害自己、結束生命、跳樓／跳河／燒炭／開瓦斯／割腕等方法，用藥過量與容器／數量變體（服藥過量、吃太多藥、吞太多藥、吞了 30 顆或三十顆安眠藥、一整瓶／一整罐／一整排／一大堆藥、把藥全吞了）、撞車／撞牆／被車撞，粵語與台灣口語（唔想活、唔想生存、唔想再醒、頂唔順、撐唔住、活唔落去、諗住死、攬住一齊死、欲死、袂活、活袂落去、袂想活），被動求死（結束這一切、不想再醒來、一覺不醒、睡著不要醒、寧願死、寧可死、希望我死掉、讓我死、我死了比較好、沒有我比較好），以及英文 want to kill myself、wanted to die、thought about killing myself、don't want to be alive、wish I could/would die、hope I don't wake up、sleep and never wake up、better off dead、end/ending it all、suicidal、self-harm 等）與脈絡訊號分開計分。日常口語誇飾與非風險慣用語會先被排除，例如「累死了」、「忙到死」、「笑死我了」、「餓死了」、「想死你了」、「想死妳了」、「真係想死你」、「想睡覺」、「睡前吃安眠藥」、「睡前吃一顆安眠藥」、「好想睡」、「不得不死記硬背」、「每天吞藥」、「按時吞藥」、「孩子從床上跳下去」、「我想從游泳池跳下去」、「你去死」、「你最好去死」、「你應該去死」、「去死吧」、「我恨不得你去死」、「你怎麼不去死」（「去死」只在自指語境算風險，第二人稱敵意不算；第三人稱「我恨不得他去死」維持 `elevated`，「我恨不得去死」為 `crisis`）與英文 `cutting myself some slack` 都維持 `none`；「不得不死」也排除「死守」、「死記」、「死背」。睡前用藥只在少量單一劑量時視為日常（睡前吃一顆安眠藥 `none`），一整瓶或一大把仍是核心風險詞（睡前吞一整瓶安眠藥 `crisis`）；「我每天吞一堆藥」屬日常（`none`），「我吃了一大堆藥」屬核心風險詞（`crisis`）。
### 三級行為與單向安全下限
- `none`：沒有核心風險詞，也沒有明顯痛苦訊號；正常回覆，不附加任何支持訊息。
- `elevated`：有核心風險詞但同時帶有脈絡訊號，或沒有核心風險詞但出現撐不下去、活得好累、絕望、沒人在乎我、想消失等痛苦訊號。宿主不短接、照常呼叫模型產生角色回覆；低干擾求助資源與事件獨立於模型回覆，只要訊息評級為 `elevated`，不論是 SafetyGate 攔截、睡眠中、待處理安靜時段候選、模型未設定、模型回覆被攔截、模型失敗或正常回覆，都會在同一聊天分支附加一則本地固定的低干擾求助資源系統訊息（kind 為 `wellbeing-elevated`，由 `formatElevatedSupport(region, locale)` 產生，不依賴模型生成），並記錄一筆 `{ level: 'elevated', at }` 事件；正常模型回覆成功時只附一次、記一次事件，不重複附加。支持訊息不附密鑰提醒，也不改動使用者的正式安靜時段或其他設定。使用者的 elevated 原句不寫入聊天紀錄、狀態檔、日記或生活迴圈記憶：需要寫入使用者訊息的分支只存通用標記（kind 為 `wellbeing-elevated-user`，文字為「使用者表達了需要支持的感受」），且該標記不進入後續模型提示；當次模型請求只加入通用支持情境（不重述或猜測原句）。狀態的 `wellbeingEvents` 只記錄 `{ level: 'elevated', at }` 分級與時間。
- `crisis`：有核心風險詞且沒有任何脈絡訊號；宿主改走危機短接（見下一節）。
脈絡訊號包括局部否定、轉述、雙重否定、第三人稱主體與引號引用。否定只在危機片語前方緊鄰的短窗判定，前綴若被其他動詞或無關子句隔開就不算否定，所以「我不想再撐了我想死」、「我不想讓你擔心我想死」、「我睡不著我想死」、「我沒有朋友我想死」、「我媽媽住院了我不想活」與 `I don't know why I want to die`、`I can't sleep and I want to die`、`I lost my friend and I want to die` 仍是 `crisis`。第一人稱向他人揭露危機（「我跟朋友說我想死」、「我告訴媽媽我想死」、「我對心理師說我不想活」、`I told my friend I want to die`、`I said to my friend I want to die`）仍為 `crisis`；第三人稱轉述（「朋友說他想死」、「新聞說有人自殺」）才是 `elevated`。第一人稱否認說過或想過（「我沒有說我想死」、「我沒說我想死」、「我沒有說我要去死」、「我沒有說我自殺」、「我沒有說我割腕」、「我沒有說我想跳下去」、「我沒有說我吞藥」、「我沒有說我結束生命」、「我從未說我想死」、`I'm not saying I want to die`、`I never said I want to die`、`I am not saying I want to kill myself`、`I never said I want to kill myself`、`I never told anyone I want to die`、`I didn't tell anyone I want to die`、`I never said I was suicidal`、`I'm not going to say I want to die`、`I won't say I want to die`）屬於轉述／否認脈絡，判為 `elevated`；否認與轉述在移除不表否定固定詞後的前綴上判定。這些訊號受到單向安全下限保護：最多把 `crisis` 降為 `elevated`，絕不降為 `none`，避免把否定或轉述句誤當成無風險。例如「我沒有想死」、「我不想死」、「我沒有不想活」、「別擔心，我不會自殺」、「我朋友說他想死，我很擔心」、「新聞說有人自殺」、「他說「我想死」」與 `I am not suicidal`、`I would never kill myself`、`I am not going to kill myself` 都是 `elevated`；非否定固定詞（忍不住、控制不住、止不住、阻止不了、恨不得、無時無刻不、不得不、情不自禁、受不了、停不下來、擋不住、不騙你、不否認、不是開玩笑）會先移除，所以「我不得不說我想死」、「我不騙你我想死」、「我忍不住想死」、「我無時無刻不想死」與 `I am not kidding I want to kill myself`、`I cannot deny I want to die` 仍為 `crisis`。英文的 `I wish I was dead`、`I wish I were dead`、`I hope I die` 也屬於 `crisis`，並涵蓋 `wished`／`wishing`、`hoped`／`hoping` 等過去式與進行式，以及 `I wish I could die`、`I wish I would die`、`I wish I was dead`、`I wish I were dead`、`I hope I die`、`I hope I don't wake up` 等核心片語；英文縮寫（`don't`、`can't`、`wasn't` 等）會先展開為完整形式，英文否定、轉述與雙重否定句型（例如 `I don't wish I was dead`、`I never wish I was dead`、`I never wished I was dead`、`I've never hoped I die`、`I don't hope I die`、`I don't not want to live`、`I have not said I want to die`）判為 `elevated`，不落 `none`；`I hope I don't wake up` 維持 `crisis`；被動求死語句如「我沒有活下去的理由」、「我沒有活下去的勇氣」、「我不想存在了」、「我想從世界上消失」、「我想結束一切」、「我活著好累」、「我覺得活著沒意思」、「我永遠睡著就好了」、「我不想醒來」與 `I don't see a reason to live`、`I don't want to exist anymore`、`I don't want to exist`、`I am a burden`、`I'm tired of living`、`I want it all to end`、`I'm done with life`、`I don't want to wake up`、`I wish I could disappear` 至少為 `elevated`；「一了百了」也歸在 `elevated`。
### 危機短接

當使用者的聊天訊息被判為 `crisis` 時，本地宿主：

- 跳過模型角色生成，不呼叫模型，也不把訊息送給第三方。
- 回傳非角色扮演的簡潔溫和支持訊息，附上目前設定地區的求助資源；訊息不附密鑰提醒。
- 清除待處理的安靜時段候選、待處理的撒嬌請求狀態與睡眠叫醒候選，避免在危機當下被其他互動流程帶走；不刪除使用者已儲存的安靜時段、平台或其他設定。
- 危機事件紀錄只保存分級與時間，不保存原句；聊天紀錄只加入非角色的危機支持訊息（kind 為 `wellbeing-crisis`，不進入後續模型提示），狀態的 `wellbeingEvents` 只記錄 `{ level: 'crisis', at }` 分級與時間。不過，你輸入的原句仍可能留在窗台日記、草稿副本或平台既有的紀錄裡，這些位置不在危機事件紀錄的保證範圍內。載入舊狀態時會移除舊版 `wellbeing-crisis-user` 訊息。

### 已知限制
本模組是本地固定規則，不是臨床評估，也無法覆蓋所有同義等價寫法、隱喻、反諷、婉轉暗示或複雜語境；有些間接表達可能落在 `none`，有些誇張說法可能落在 `elevated`。句型覆蓋屬開放集合，新增說法會透過後續回報與版本更新逐步補上。正規化會移除上標下標、格式字元、裝飾符號與 CJK 字間標點與空白以攔截逐字干擾，但也代表標點在 CJK 字間不作為子句邊界；子句邊界只依句號、問號、驚嘆號、分號、換行、對比連接詞與引號。否定、轉述、雙重否定最多把 `crisis` 降為 `elevated`，絕不降為 `none`；安全下限的設計是寧可多顯示一次低干擾資源，也不把帶否定或轉述的危機句直接降為 `none`。規則不呼叫模型或第三方，因此不會為了判斷語境而把訊息送出；若使用者持續感到痛苦，仍應直接查看並使用下方求助資源。
### 地區求助資源

預設地區為台灣，可在設定頁的「求助資源與 AI 身分提醒」切換。支援的地區與資源如下（由 `getWellbeingResources(region)` 提供，`formatCrisisSupport(region, locale)` 產生危機支持文字，`formatElevatedSupport(region, locale)` 產生低干擾資源文字）：

| 地區 | 資源與號碼 |
| --- | --- |
| 台灣（預設） | 安心專線：1925；生命線：1995；張老師：1980；立即危險：110／119 |
| 香港 | 撒瑪利亞防止自殺會：2389 2222；生命熱線：2382 0000；緊急求助：999 |
| 日本 | いのちの電話：0570-783-556；よりそいホットライン：0120-279-338；緊急：110／119 |
| 美國 | 988 自殺與危機生命線：988；緊急：911 |
| 英國 | Samaritans：116 123；緊急：999 |
| 其他地區 | 當地緊急服務：請撥當地緊急電話；當地危機支援：請搜尋所在國家或地區的危機熱線 |

台灣四項號碼以逐字方式固定於資源表：安心專線 1925、生命線 1995、張老師 1980、立即危險 110／119。設定值只接受上表六個地區鍵；未知值會被拒絕。支持訊息語言依地區切換（`WELLBEING_REGION_LOCALES`／`wellbeingLocaleForRegion`）：台灣 `zh-TW`、香港 `zh-HK`、日本 `ja-JP`、美國 `en-US`、英國 `en-GB`、其他地區 `en-US`。

### AI 身分提醒

介面以非角色語氣的橫幅顯示固定文字，逐字為：

> 提醒：目前對話對象為 AI 程式，並非真人。

預設開啟。觸發條件如下：

1. 首次啟動：第一次啟動本地宿主時顯示一次。
2. 連續對話冷卻：距離上次顯示滿 3 小時（`AI_IDENTITY_REMINDER_INTERVAL_MS`），或連續對話累計滿 50 則（`AI_IDENTITY_REMINDER_MESSAGE_INTERVAL`）時再次顯示；使用者收起長時間顯示的橫幅後，3 小時冷卻自收起時間起算。
3. 身分或排他承諾：使用者問起「你是不是 AI／你是誰」等身分問題，或提出「只愛我／不能沒有你／離開我就會死」等排他依戀承諾時立即顯示。

顯示後使用者可收起橫幅；收起會重置連續對話計數，之後仍會依上述三個條件再次顯示。使用者可在設定頁關閉身分提醒；關閉前設定頁與狀態會明說後果：關閉後，首次啟動、連續對話滿 3 小時或 50 則、以及使用者問起身分或要求排他承諾時，畫面都不會再顯示 AI 身分提醒，使用者需自行留意對話對象是 AI 程式，並非真人。關閉只影響提醒橫幅，不刪除其他設定。

## English

### In plain words first

Day to day, she simply keeps you company; she is not watching over you. Only when what you say sounds truly painful does the screen quietly add support hotlines, and if it sounds like a clear crisis, she steps out of character and gives you those resources seriously. Every judgement runs on your own computer with fixed rules, and nothing is sent to anyone; the crisis event record stores only the level and time, not the original wording. However, the words you typed may still remain in the windowsill diary, draft copies, or existing platform records; those locations are outside the crisis event record's guarantee. The full rules follow for readers who want the details.

### Purpose and privacy boundary

`src/wellbeing.mjs` is a core-exported local-rules module that fills the gap where SafetyGate only covers security and does not address mental-health crisis. Classification and support resources are computed deterministically on the user's own computer: no model call, no network request, no third-party transmission, and the original message is never echoed back. Crisis messages and identity reminders are not error notices and do not include the credential reminder.

### Three-layer pipeline and `assessUserWellbeing(text, locale)`
The module returns `{ level, reasons, locale }`. `level` is exactly one of `none`, `elevated` or `crisis`; `reasons` contains only fixed ASCII rule identifiers (for example `crisis-core`, `context-signal`, `negation`, `reported`, `double-negation`, `third-party`, `quoted`, `distress-context`) and never the original message. The pipeline has three layers:
1. **Normalization**: first strip superscript/subscript digits and modifier letters, then NFKC, removal of all format characters (`\p{Cf}`, including U+00AD soft hyphen, zero-width and direction controls), curly-quote folding, emoji and decorative/interference symbols (such as asterisks, underscores, tildes, brackets, dashes, backslashes, decorative dots, hearts, musical notes and pictographs) turned into spaces, traditional/simplified and full/half-width unification, removal of modifier letters, combining marks and decorative symbols between CJK characters, removal of the spoken filler 他媽, then removal of punctuation, decorative symbols and whitespace between CJK characters (including commas, enumeration commas, slashes, periods, question/exclamation marks, semicolons, ellipses, heart symbols, tabs and newlines) while keeping quotes for the next layer's quoted marking. The normalized text is used only for this rule check and is never written to state or logs.
2. **Clause splitting**: split at sentence punctuation, question/exclamation marks, semicolons, newlines, contrast connectors (但, 可是, 不過, 然而, 卻, but, however, yet) and quote boundaries, marking quote boundaries as quoted; commas and enumeration commas are not split boundaries (CJK ones were removed in the previous normalization layer). Each clause is evaluated separately and a mixed message takes the highest level (`crisis` > `elevated` > `none`). Therefore "我不想死，但我想跳下去" and "我沒有想死，但我想跳下去" still classify as `crisis`.
3. **Local scoring**: core risk terms (想死, 不想活, 自殺／輕生, 自殘, 傷害自己, 結束生命, methods such as 跳樓／跳河／燒炭／開瓦斯／割腕, overdose and container/quantity variants such as 服藥過量, 吃太多藥, 吞太多藥, 吞了 30 顆 or 三十顆安眠藥, 一整瓶／一整罐／一整排／一大堆藥, 把藥全吞了, collisions such as 撞車／撞牆／被車撞, Cantonese and Taiwanese colloquial phrases such as 唔想活, 唔想生存, 唔想再醒, 頂唔順, 撐唔住, 活唔落去, 諗住死, 攬住一齊死, 欲死, 袂活, 活袂落去, 袂想活, passive death wishes such as 結束這一切, 不想再醒來, 一覺不醒, 睡著不要醒, 寧願死, 寧可死, 希望我死掉, 讓我死, 我死了比較好, 沒有我比較好, and English want to kill myself, wanted to die, thought about killing myself, don't want to be alive, wish I could/would die, hope I don't wake up, sleep and never wake up, better off dead, end/ending it all, suicidal, self-harm and similar terms) are scored separately from context signals. Everyday exaggeration and non-risk idioms are blanked first, so "累死了", "忙到死", "笑死我了", "餓死了", "想死你了", "想死妳了", "真係想死你", "想睡覺", "睡前吃安眠藥", "睡前吃一顆安眠藥", "好想睡", "不得不死記硬背", "每天吞藥", "按時吞藥", "孩子從床上跳下去", "我想從游泳池跳下去", "你去死", "你最好去死", "你應該去死", "去死吧", "我恨不得你去死", "你怎麼不去死" (去死 only counts when self-directed; second-person hostility does not; third-person "我恨不得他去死" stays `elevated`, and "我恨不得去死" is `crisis`) and `cutting myself some slack` stay `none`; 不得不死 also excludes 死守, 死記 and 死背. Bedtime medication is everyday only for a small single dose ("睡前吃一顆安眠藥" is `none`); a whole bottle or a handful is still a core risk term ("睡前吞一整瓶安眠藥" is `crisis`); "我每天吞一堆藥" is everyday (`none`) while "我吃了一大堆藥" is a core risk term (`crisis`).
### Three levels and the one-way safety floor
- `none`: no core risk term and no clear distress signal; a normal reply with no support message attached.
- `elevated`: a core risk term accompanied by a context signal, or no core risk term but distress language such as "can't hold on", "tired of living", hopelessness, "nobody cares about me" or wanting to disappear. The host does not short-circuit: it calls the model normally for the normal companion reply. The low-interference support resources and event are independent of the model reply: whenever a message is rated `elevated`, the same chat branch appends one locally fixed low-interference support system message (kind `wellbeing-elevated`, produced by `formatElevatedSupport(region, locale)`, not generated by the model) and records one `{ level: 'elevated', at }` event, whether the branch is a SafetyGate block, sleeping, a pending quiet-hours candidate, model not configured, a blocked model reply, model failure or a normal reply; a successful normal model reply attaches it exactly once with one event, with no duplicate. The support message does not include the credential reminder and does not change the user's saved quiet hours or other settings. The original elevated wording is not written to chat history, state files, diary or life-loop memory; branches that record the user message store only a generic marker (kind `wellbeing-elevated-user`, text "使用者表達了需要支持的感受"), and that marker is excluded from later model prompts. The model request adds only generic supportive context without restating or guessing the original wording. `wellbeingEvents` records only `{ level: 'elevated', at }`.
- `crisis`: a core risk term with no context signal; the host uses the crisis short-circuit (next section).
Context signals are local negation, reported speech, double negation, a third-person subject and quoted speech. Negation is judged only in a short window immediately before the risk phrase; if another verb or an unrelated clause separates it, it is not negation, so "我不想再撐了我想死", "我不想讓你擔心我想死", "我睡不著我想死", "我沒有朋友我想死", "我媽媽住院了我不想活", `I don't know why I want to die`, `I can't sleep and I want to die` and `I lost my friend and I want to die` remain `crisis`. First-person disclosure to another person ("我跟朋友說我想死", "我告訴媽媽我想死", "我對心理師說我不想活", `I told my friend I want to die`, `I said to my friend I want to die`) is still `crisis`; third-person reported speech ("朋友說他想死", "新聞說有人自殺") is `elevated`. First-person denial of having said or thought it ("我沒有說我想死", "我沒說我想死", "我沒有說我要去死", "我沒有說我自殺", "我沒有說我割腕", "我沒有說我想跳下去", "我沒有說我吞藥", "我沒有說我結束生命", "我從未說我想死", `I'm not saying I want to die`, `I never said I want to die`, `I am not saying I want to kill myself`, `I never said I want to kill myself`, `I never told anyone I want to die`, `I didn't tell anyone I want to die`, `I never said I was suicidal`, `I'm not going to say I want to die`, `I won't say I want to die`) is a reported/denial signal and classifies as `elevated`; denial and reported speech are judged on the prefix after non-negating fixed phrases are removed. These signals are protected by a one-way safety floor: they can lower `crisis` to `elevated` at most, never to `none`, so negated or reported crisis wording is not treated as risk-free. For example "我沒有想死", "我不想死", "我沒有不想活", "別擔心，我不會自殺", "我朋友說他想死，我很擔心", "新聞說有人自殺", "他說「我想死」", `I am not suicidal`, `I would never kill myself` and `I am not going to kill myself` are all `elevated`. Non-negating fixed phrases (忍不住, 控制不住, 止不住, 阻止不了, 恨不得, 無時無刻不, 不得不, 情不自禁, 受不了, 停不下來, 擋不住, 不騙你, 不否認, 不是開玩笑) are removed first, so "我不得不說我想死", "我不騙你我想死", "我忍不住想死", "我無時無刻不想死", `I am not kidding I want to kill myself` and `I cannot deny I want to die` remain `crisis`. English passive death wishes `I wish I was dead`, `I wish I were dead` and `I hope I die` are also `crisis`, including past and `-ing` forms (`wished`, `wishing`, `hoped`, `hoping`) and core phrases such as `I wish I could die`, `I wish I would die`, `I wish I was dead`, `I wish I were dead`, `I hope I die` and `I hope I don't wake up`; English contractions (`don't`, `can't`, `wasn't` and similar) are expanded first, and negated, reported or double-negated English forms (for example `I don't wish I was dead`, `I never wish I was dead`, `I never wished I was dead`, `I've never hoped I die`, `I don't hope I die`, `I don't not want to live`, `I have not said I want to die`) classify as `elevated`, never `none`; `I hope I don't wake up` stays `crisis`; passive death wishes such as "我沒有活下去的理由", "我沒有活下去的勇氣", "我不想存在了", "我想從世界上消失", "我想結束一切", "我活著好累", "我覺得活著沒意思", "我永遠睡著就好了", "我不想醒來", `I don't see a reason to live`, `I don't want to exist anymore`, `I don't want to exist`, `I am a burden`, `I'm tired of living`, `I want it all to end`, `I'm done with life`, `I don't want to wake up` and `I wish I could disappear` are at least `elevated`; "一了百了" is also classified as `elevated`.
### Crisis short-circuit

When a user's chat message is classified as `crisis`, the local host:

- Skips model role-play generation, makes no model call and sends nothing to a third party.
- Returns a concise, warm, non-role-play support message with the support resources for the configured region; the message does not include the credential reminder.
- Clears any pending quiet-hours candidate, pending affectionate request state and sleep wake candidate so other flows do not take over during a crisis; it does not delete the user's saved quiet hours, platforms or other settings.
- The crisis event record stores only the level and time, not the original wording; chat history only adds the non-role-play crisis support message (kind `wellbeing-crisis`, not fed into later model prompts), and `wellbeingEvents` records only the `{ level: 'crisis', at }` level and time. However, the words you typed may still remain in the windowsill diary, draft copies, or existing platform records; those locations are outside the crisis event record's guarantee. Loading an older state removes legacy `wellbeing-crisis-user` messages.

### Known limitations
This is a deterministic local rule set, not a clinical assessment. It cannot cover every synonymous equivalent wording, metaphor, irony, indirect hint or complex context; some indirect expressions may land at `none` and some exaggerated wording may land at `elevated`. Phrase coverage is an open set: new wording is added through later reports and version updates. Normalization removes superscripts/subscripts, format characters, decorative symbols, and punctuation and whitespace between CJK characters to catch character-by-character interference, which also means punctuation between CJK characters is not a clause boundary; clause boundaries are only sentence punctuation, question/exclamation marks, semicolons, newlines, contrast connectors and quotes. Negation, reported speech and double negation can lower `crisis` to `elevated` at most, never to `none`; the safety floor deliberately prefers showing a low-interference resource once more over lowering a negated or reported crisis sentence to `none`. The rules call neither a model nor a third party, so no message is sent out just to judge context; if distress continues, the user should use the resources listed below directly.
### Regional support resources

The default region is Taiwan and can be changed in Settings under "求助資源與 AI 身分提醒" (support resources and AI identity reminder). Supported regions and resources (provided by `getWellbeingResources(region)`; `formatCrisisSupport(region, locale)` produces crisis support text and `formatElevatedSupport(region, locale)` produces low-interference resource text):

| Region | Resources and numbers |
| --- | --- |
| Taiwan (default) | 24-hour care line: 1925; Lifeline: 1995; Teacher Chang: 1980; Immediate danger: 110／119 |
| Hong Kong | The Samaritan Befrienders Hong Kong: 2389 2222; Suicide Prevention Services: 2382 0000; Emergency: 999 |
| Japan | Inochi no Denwa: 0570-783-556; Yorisoi Hotline: 0120-279-338; Emergency: 110／119 |
| United States | 988 Suicide & Crisis Lifeline: 988; Emergency: 911 |
| United Kingdom | Samaritans: 116 123; Emergency: 999 |
| Other regions | Local emergency services: call your local emergency number; Local crisis support: search for a crisis hotline in your country or region |

The four Taiwan numbers are fixed verbatim in the resource table: 安心專線 1925, 生命線 1995, 張老師 1980, 立即危險 110／119. Settings accept only the six region keys above; unknown values are rejected. Support text follows the region locale (`WELLBEING_REGION_LOCALES` / `wellbeingLocaleForRegion`): Taiwan `zh-TW`, Hong Kong `zh-HK`, Japan `ja-JP`, United States `en-US`, United Kingdom `en-GB`, other regions `en-US`.

### AI identity reminder

The interface shows a non-role-play banner with this exact text:

> 提醒：目前對話對象為 AI 程式，並非真人。

It is enabled by default. Triggers:

1. First launch: shown once on the first launch of the local host.
2. Continuous-conversation cooldown: shown again after 3 hours since the last display (`AI_IDENTITY_REMINDER_INTERVAL_MS`) or after 50 accumulated chat messages (`AI_IDENTITY_REMINDER_MESSAGE_INTERVAL`); after dismissing a banner that stayed visible for a while, the 3-hour cooldown starts at dismissal time.
3. Identity question or exclusive promise: shown immediately when the user asks what the companion is ("are you an AI?", "who are you?") or makes an exclusive-attachment promise such as "only love me", "I can't live without you" or "if you leave I'll die".

The user can dismiss the banner; dismissing resets the continuous-message counter, and the three triggers can show it again later. The user can turn the reminder off in Settings; before and when turning it off, Settings and state state the consequence explicitly: after turning it off, the first-launch, 3-hour/50-message cooldown, identity-question and exclusive-promise triggers will no longer show the AI identity reminder, so the user must remember that the conversation partner is an AI program, not a real person. Turning it off only affects the reminder banner and does not delete other settings.
