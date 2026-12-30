# 模型 Token 預算煞車與用量儀表板 / Model token budget brake and usage dashboard

本文件說明全模型 Token 預算硬煞車、80% 精簡模式、100% 睡眠降級、用量儀表板、本機模型免費規則與所有可調數值。
This document describes the all-model token budget brake, 80% compact mode, 100% sleep downgrade, the usage dashboard, the local-model free rule, and every adjustable value.

## 繁體中文

### 目標與行為總覽

預算煞車針對所有雲端模型呼叫（OpenAI、Anthropic、Gemini）計算每日與每月用量，避免額度失控與自動扣款；本機模型免費，不計入煞車。預設開啟，使用者可在設定畫面自訂每日／每月 Token 或金額上限，也可以關閉，但關閉前必須勾選了解風險。

- **80% 精簡模式**：減少上下文、降低回覆長度、暫停主動聯繫與平台抓取；聊天照常回覆。
- **100% 睡眠**：停止所有模型呼叫，角色去睡覺，固定台詞「我餓到無法動了，去睡覺囉」，不發文、不假裝回覆；恢復後醒來報平安。
- **用量儀表板**：顯示今日／本月用量、預算比例與模型別統計，白話標示，估計與實際分開。
- **無充值誘導**：不附任何付費或充值連結，也不新增誘導文字；撒嬌的睡眠請求與每日請求維持既有兩場景、各 0.001 機率、7 天冷卻與台詞分池。
- **安全不弱化**：P0 危機干預（crisis 不呼叫模型；危機事件紀錄只保存分級與時間、不保存原句，你輸入的原句仍可能留在窗台日記、草稿副本或平台既有的紀錄裡）、錯誤訊息分類、AI 身分提醒、2235 文明憲章逐字內容與三處拆分邊界全部維持不變。

### 預算設定

設定儲存在宿主狀態的 `settings.budget`，由設定畫面或 `updateSettings({ budget: ... })` 更新。

| 欄位 | 意義 | 預設 | 允許範圍 |
| --- | --- | --- | --- |
| `enabled` | 是否開啟預算煞車 | `true` | 布林值 |
| `dailyTokens` | 每日 Token 上限 | `200000` | 整數 1000–1000000000，或 `null`（不設） |
| `monthlyTokens` | 每月 Token 上限 | `4000000` | 整數 1000–1000000000，或 `null`（不設） |
| `dailyUsd` | 每日金額上限（美元） | `null` | 0.01–100000，或 `null`（不設） |
| `monthlyUsd` | 每月金額上限（美元） | `null` | 0.01–100000，或 `null`（不設） |
| `confirmRisk` | 關閉煞車時的風險確認（只出現在更新請求，不儲存） | 無 | `true` 才允許從開啟改為關閉 |

- 開啟時至少要設定一個上限（Token 或金額）；未知欄位、錯誤型別、非整數 Token、超出範圍的數值都會被拒絕，原設定不變。
- 只有從開啟改為關閉時必須帶 `confirmRisk: true`，否則拒絕並回覆「關閉預算煞車前，請先勾選了解風險」。成功關閉時訊息會附上完整風險文字：`關閉預算煞車後，模型用量不再受限，額度可能失控並產生服務商費用；請自行留意用量。`
- 煞車已經關閉時，再儲存其他設定（或調整已關閉狀態的數值）不需要再次勾選風險確認，關閉風險提示仍保留在畫面。
- 舊狀態缺少 `budget` 欄位時以預設值載入；`enabled` 為 true 但四個上限全為 `null` 的舊或異常資料會還原為預設 Token 上限。`enabled` 為 false 時允許四個上限皆為 `null`，仍會記錄用量供儀表板顯示。
- 儲存設定時，若目前因預算而睡眠且新上限已低於 100%，會探測一次模型並在成功後醒來；探測結果若又達到 100%，角色維持睡眠。若改成免費本機模型，雲端預算睡眠不會再阻擋本機模型，會按既有叫醒流程探測並醒來。

### 80%／100% 門檻與邊界

門檻定義在 `src/host/budget.mjs` 的 `BUDGET_THRESHOLDS`：`compactPercent` 為 80，`sleepPercent` 為 100。

- 觸發條件是「已用 × 100 ≥ 上限 × 門檻百分比」，所以**恰好等於** 80% 就進入精簡模式，**恰好等於** 100% 就進入睡眠。以每日上限 1000 Token 為例：799 正常、800 精簡、999 精簡、1000 睡眠、1001 睡眠。
- Token 與金額上限都適用同一組門檻；任一項達到 100% 就是睡眠，否則任一項達到 80% 就是精簡。每日、每月 Token、每日金額、每月金額四項都有表驅動邊界測試與具名回歸案例。
- 每日以宿主時區的日曆日計算（`localDateKey`），每月以同一時區的年月加總；金額以微美元整數比較（`microUsd`，1 美元 = 1,000,000 微美元），避免浮點誤差。
- 比例顯示向下取整到小數點後一位（例如 799999／1000000 顯示 79.9%），是否觸發仍以精確的 `hit` 為準，所以顯示值不會在未達門檻時看起來像已達門檻。
- 煞車關閉時仍記錄用量與計算比例，但等級固定為正常（`normal`），不觸發精簡或睡眠。
- 預算評估、恢復判斷與叫醒探測一律使用宿主時間，不受任何外部傳入日期或 `/api/life/tick` 的 `body.now` 影響。

### 80% 精簡模式

達到 80% 後，聊天照常進行，但宿主會：

- 只帶最近 4 則訊息進入提示（一般為 12 則），每則最多 120 字元（一般不截斷）。
- 回憶片段最多 3 行（一般最多 10 行），每行最多 120 字元（一般 200 字元）。
- 在提示加上「目前用量進入精簡模式，請用更短的方式回覆（約 60 字內）。」
- 對模型請求設定輸出上限 200 Token（`maxOutputTokens`；OpenAI 使用 `max_output_tokens`，Anthropic 使用 `max_tokens`，Gemini 使用 `generationConfig.maxOutputTokens`，本機模型使用 `max_tokens`）。
- 生活迴圈醒來時不執行主動聯繫、平台抓取、瀏覽、發文與睡前日記，回傳摘要標記 `budget: 'compact'`；聊天仍會回覆。
- 睡眠探測成功但探測後達到 100% 時，角色維持睡眠，不醒來。
- 精簡模式仍會在聊天回覆後依既有 0.001 機率附上每日撒嬌請求；這是聊天互動的一部分，不是主動聯繫，兩場景、機率、冷卻與台詞分池都沒有改變。
- 若使用把 Token 花在隱藏推理的 reasoning 模型，200 Token 輸出上限可能導致回覆為空；這是保守剎車的已知取捨，詳見「已知限制」。

### 100% 睡眠降級

達到 100% 後：

- 聊天不再呼叫模型，角色進入睡眠，原因記為 `budget`，固定道別台詞「我餓到無法動了，去睡覺囉」（即使人設自訂 `sleepFarewell` 也不會替換，且不經模型生成）。
- 不觸發撒嬌請求（`requestChance` 不作用），不記模型失敗次數，不產生平台貼文或主動訊息；生活迴圈醒來、平台抓取與主動聯繫全部暫停，回傳摘要標記 `budget: 'sleep'`。
- 手動叫醒（`wake()`）會被拒絕，回覆「模型預算已用完，角色還在睡覺。」且不呼叫模型；若目前也沒有可用的模型，訊息會同時說明「模型預算已用完，角色還在睡覺；目前也沒有可用的模型。」
- 恢復方式：提高上限、關閉煞車、切換到免費本機模型，或跨到新的一天／月使比例低於 100% 後，下一次聊天、儲存設定或生活迴圈醒來會探測一次模型；成功則醒來並說「我醒來囉，剛剛睡了一覺，現在沒事了。你還好嗎？」（訊息種類 `wake-greeting`）。若探測本身讓用量再次達到 100%，角色維持睡眠，且探測用量會在早退前保存。
- 危機訊息仍優先於預算：crisis 在預算檢查之前短接，不呼叫模型也不進入睡眠；elevated 在預算睡眠時仍會附加一次本地固定支持資源。

### 用量儀表板與帳本

宿主狀態的 `usage.days` 依日期記錄用量（保留最近 62 天，較舊日期自動刪除），每個日期包含：

- 雲端模型：以 `provider/model` 為鍵，分開保存 `estimate`（本機估算的輸入／輸出／總 Token 與微美元）、`actual`（服務商回傳的 usage，含回報次數）與 `counted`（實際計入煞車的用量：有實際 usage 的那次用實際值，否則用估計值）。
- 本機模型：記在 `free`，分開保存 `estimate` 與 `actual`（各自有 `calls`、`inputTokens`、`outputTokens`、`totalTokens`），並以模型名稱分開保存 `models`；不進雲端模型清單，也不計入煞車。舊版只有 `calls`／`tokens` 的 `free` 資料會自動正規化。

儀表板位於本機網頁的「模型用量與預算煞車」卡片（`#usage-card`），白話顯示：

- 目前等級：預算煞車正常／精簡模式（已達 80%）／睡眠（已達 100%，僅在煞車啟用且雲端用量達 100% 時顯示）／煞車停用（僅顯示用量）／本機免費，不計入煞車。
- 今日與本月：計入煞車的 Token 與雲端呼叫次數（實際回報優先、未回報以估計計入）、估計 Token／金額估算、實際 Token／依定價估算、實際回報呼叫次數（`actualCalls`），以及預算最高使用比例。摘要只在 `actualCalls` 等於 0 時標示「（尚無實際回報）」，大於 0 時顯示實際數字。
- 四項上限（每日／每月 Token、每日／每月金額）：已用／上限、百分比與狀態；煞車停用時狀態顯示「煞車停用」，本機免費時顯示「本機免費，不計入煞車」，皆不顯示「已達 100%：睡眠」。
- 模型別統計：今日與本月各模型分開列出呼叫次數、估計 Token／金額、實際 Token／金額（尚未回報時標示「尚未回報，以估計計入」）與計入煞車的用量。
- 本機模型區塊：今日與本月免費呼叫次數、估計 Token（輸入／輸出）、實際回報次數與 Token（輸入／輸出），以及本機模型別用量，並註明「本機模型免費，不計入預算煞車。」
- 說明文字：關閉風險與 62 天保留、金額估算說明。

API 的 `snapshot()` 會回傳 `settings.budget` 與頂層 `budget`（`usageSummary` 的展開結果，含 `level`、`brakeApplies`、`today`、`month`、`ratios`、`models.today`、`models.month`、`free`、`limits`（目前四項上限值）、`limitRanges`（四項可調範圍）、`defaults`、`thresholds`、`compact`、`retentionDays`、`riskNotice`、`freeNote` 等；`today` 與 `month` 皆含 `actualCalls`：該期間有實際回報的呼叫次數，整數，零也會回傳），數字與同一份帳本一致。使用本機模型時 `brakeApplies` 為 `false`，`level` 顯示為 `normal`，但歷史雲端用量仍會保留顯示。

### 估算與實際的差別

- 估算 Token：中日韓字元、全形字元與韓文每個算 1 Token；其他非空白字元每 4 個算 1 Token（無條件進位）；空白忽略。
- 估算金額：依 `MODEL_PRICES_USD_PER_MILLION` 的每百萬 Token 單價（輸入／輸出）換算成微美元並四捨五入；未知模型沒有通用單價、金額不估算（見 P1.5 段）；本機模型為 0。
- 實際用量：從服務商回應的 `usage`／`usageMetadata` 讀取（OpenAI `input_tokens`／`prompt_tokens` 與 `output_tokens`／`completion_tokens`、Anthropic `input_tokens`／`output_tokens`、Gemini `usageMetadata.promptTokenCount`／`candidatesTokenCount`／`totalTokenCount`、本機 `usage.prompt_tokens`／`completion_tokens`）。服務商未回報時，該次以估算值計入，儀表板會標明尚未回報。
- 實際總量採保守值：`totalTokens = max(回報的 total, input + output)`，不會重複加總；服務商只回報 total 時仍算實際用量，缺 input／output 時以 total 保守推導（只給 total 時視為 output）。超出 input+output 的 Token 以 output 單價計入成本估算，避免低估。
- Anthropic 的 `cache_read_input_tokens` 與 `cache_creation_input_tokens` 會併入 inputTokens 一起計算實際總量與成本。
- 本機模型的 `actual` 同樣接收本機端回傳的 usage，並與 `estimate` 分開保存與顯示；兩者都不計入煞車。
- 記帳失敗時採 fail-open：不影響聊天回覆，並在日記寫入一筆既有安全錯誤紀錄（只含 `errorCategory`、`errorAt`、`errorPlatform`、`errorSurface` 四欄，發生畫面為「聊天紀錄」），不輸出原始錯誤內容。
- 價格表是估算參考，不是服務商帳單；實際扣款以服務商為準。

### 無充值誘導與本機免費

- 預算功能與相關文字不含任何付費、訂閱、充值或外部連結；`BUDGET_DISABLE_RISK_NOTICE` 與 `BUDGET_FREE_NOTE` 通過既有請求台詞過濾規則（`src/host/requests.mjs` 的 `assertRequestLineAllowed`）。
- 本機模型（`provider === 'local'`）不計入任何上限，也不顯示在雲端模型統計中；即使本機 Token 很高，煞車仍維持正常。使用本機模型時，雲端預算睡眠不會阻擋聊天或叫醒流程。
- 精簡模式聊天後仍可能出現的 0.001 每日撒嬌請求屬於既有聊天互動機制，不是主動聯繫，也不是付費或充值誘導；兩場景與台詞規則維持不變。

### 可調數值與所在位置

所有可調數值集中在 `src/host/budget.mjs` 的常數，設定畫面的輸入範圍、預設值與門檻文字也由同一組常數注入，修改後需同步更新本文件與相關測試：

| 常數 | 數值 | 位置／用途 |
| --- | --- | --- |
| `BUDGET_THRESHOLDS.compactPercent` | `80` | 進入精簡模式的百分比門檻 |
| `BUDGET_THRESHOLDS.sleepPercent` | `100` | 進入睡眠的百分比門檻 |
| `BUDGET_DEFAULTS.enabled` | `true` | 預設開啟煞車 |
| `BUDGET_DEFAULTS.dailyTokens` | `200000` | 預設每日 Token 上限 |
| `BUDGET_DEFAULTS.monthlyTokens` | `4000000` | 預設每月 Token 上限 |
| `BUDGET_DEFAULTS.dailyUsd` / `monthlyUsd` | `null` | 預設不設金額上限 |
| `BUDGET_LIMITS.dailyTokens.min` / `max` | `1000` / `1000000000` | 每日 Token 上限允許範圍 |
| `BUDGET_LIMITS.monthlyTokens.min` / `max` | `1000` / `1000000000` | 每月 Token 上限允許範圍 |
| `BUDGET_LIMITS.dailyUsd.min` / `max` | `0.01` / `100000` | 每日金額上限允許範圍（美元） |
| `BUDGET_LIMITS.monthlyUsd.min` / `max` | `0.01` / `100000` | 每月金額上限允許範圍（美元） |
| `BUDGET_COMPACT.recentMessages` | `4` | 精簡模式帶入的最近訊息數 |
| `BUDGET_COMPACT.recallLines` | `3` | 精簡模式帶入的回憶片段行數 |
| `BUDGET_COMPACT.recentMaxChars` | `120` | 精簡模式每則訊息與回憶片段的最大字元數 |
| `BUDGET_COMPACT.maxOutputTokens` | `200` | 精簡模式模型輸出上限 |
| `BUDGET_RETENTION_DAYS` | `62` | 用量帳本保留天數 |
| `BUDGET_DISABLE_RISK_NOTICE` | 見上方風險文字 | 關閉煞車的風險提示 |
| `BUDGET_FREE_NOTE` | 「本機模型免費，不計入預算煞車。」 | 本機免費說明 |
| `MODEL_PRICES_USD_PER_MILLION` | 見下表 | 估算金額的每百萬 Token 美元單價 |

| 供應商 | 模型（精確或最長前綴） | 輸入單價 | 輸出單價 |
| --- | --- | --- | --- |
| `openai` | `gpt-4o-mini` | 0.15 | 0.6 |
| `openai` | `gpt-4o` | 2.5 | 10 |
| `anthropic` | `claude-3-5-haiku` | 0.8 | 4 |
| `anthropic` | `claude-3-5-sonnet` | 3 | 15 |
| `gemini` | `gemini-1.5-flash` | 0.075 | 0.3 |
| `gemini` | `gemini-1.5-pro` | 1.25 | 5 |

設定畫面欄位（`src/local-host-ui.mjs`）：`budget-enabled`、`budget-daily-tokens`、`budget-monthly-tokens`、`budget-daily-usd`、`budget-monthly-usd`、`budget-disable-confirm`、`budget-display-currency`、`budget-manual-fx`、`budget-manual-price-input`、`budget-manual-price-output`。宿主設定更新白名單與驗證在 `src/local-host.mjs` 的 `updateSettings`，帳本與評估純邏輯在 `src/host/budget.mjs`，模型用量擷取與輸出上限在 `src/models.mjs`。

### 已知限制

- 價格表為估算參考，服務商價格調整時需更新常數；金額不是帳單。實際回報的金額仍是以價目表換算的估算，只有 Token 數是服務商回報的實際值。
- 服務商未回傳 usage 時只能以本機估算計入；估算與實際可能有差距。只回報 total 時會保守視為輸出 Token 計價，成本可能高於帳單。
- 精簡模式的 200 Token 輸出上限對 reasoning 模型可能造成空回覆；目前選擇維持保守上限以守住 80% 成本煞車，若遇到空回覆可改用非 reasoning 模型、提高上限或關閉煞車。
- 時區是使用者可調整的設定；若把時區改到另一個日曆日，跨日界可能讓當日用量低於 100% 而觸發恢復探測。這是使用者主動改設定的已知邊界，不是遠端可繞過的路徑。
- 帳本保留 62 天，超過的日期會自動刪除，月統計只覆蓋保留範圍。
- 跨裝置或跨狀態目錄不共用帳本；同一狀態目錄同時多個宿主程序不在支援範圍。
- 真實服務商與真實帳單未實測，所有外部呼叫在測試中皆為 mock。
- `/api/life/tick` 的 `body.now` 在 production HTTP 會被忽略；`tickLife({ now })` 僅作為非 production／直接建構宿主的生活排程測試鉤子，`startLocalHost` 會停用，且預算與喚醒判斷永遠使用宿主時間。

## English

### Goal and behavior overview

The budget brake counts usage for every cloud model call (OpenAI, Anthropic, Gemini) against daily and monthly limits to prevent runaway quota use and automatic charges. Local models are free and never count toward the brake. The brake is enabled by default; users can set daily and monthly token or USD limits in the settings page, and may turn the brake off only after ticking the risk acknowledgement.

- **80% compact mode**: reduces context, shortens replies, and pauses proactive contact and platform fetches; chat still replies normally.
- **100% sleep**: stops all model calls, puts the companion to sleep with the fixed line 「我餓到無法動了，去睡覺囉」, posts nothing, and never fakes a reply; when usage recovers, the companion wakes and checks in.
- **Usage dashboard**: shows today and month usage, budget percentages, and per-model statistics in plain language, with estimates and actual usage kept separate.
- **No top-up prompts**: the budget feature adds no paid, subscription, top-up, or external links; the two affection-request scenes keep their existing 0.001 probability, 7-day cooldown, and separate line pools.
- **No safety regression**: P0 crisis intervention (crisis never calls the model; the crisis event record stores only the level and time, not the original wording, while the words you typed may still remain in the windowsill diary, draft copies, or existing platform records), error classification, the AI identity reminder, the verbatim 2235 Civilization Charter, and the three-way split boundaries remain unchanged.

### Budget settings

Settings live in host state under `settings.budget` and are updated from the settings page or `updateSettings({ budget: ... })`.

| Field | Meaning | Default | Allowed range |
| --- | --- | --- | --- |
| `enabled` | Whether the brake is on | `true` | boolean |
| `dailyTokens` | Daily token limit | `200000` | integer 1000–1000000000, or `null` (unset) |
| `monthlyTokens` | Monthly token limit | `4000000` | integer 1000–1000000000, or `null` (unset) |
| `dailyUsd` | Daily USD limit | `null` | 0.01–100000, or `null` (unset) |
| `monthlyUsd` | Monthly USD limit | `null` | 0.01–100000, or `null` (unset) |
| `confirmRisk` | Risk acknowledgement when disabling (request only, not stored) | none | `true` required to change from enabled to disabled |

- While enabled, at least one limit must be set. Unknown fields, wrong types, non-integer token limits, and out-of-range values are rejected and leave existing settings unchanged.
- Only changing from enabled to disabled requires `confirmRisk: true`; otherwise the update is rejected with 「關閉預算煞車前，請先勾選了解風險」. A successful disable message includes the full risk text: `關閉預算煞車後，模型用量不再受限，額度可能失控並產生服務商費用；請自行留意用量。`
- When the brake is already disabled, saving other settings (or adjusting the disabled settings) does not require ticking the risk acknowledgement again; the risk notice remains visible.
- Older states without `budget` load defaults. An enabled setting whose four limits are all `null` is restored to the default token limits. A disabled setting may have all limits `null`; usage is still recorded for the dashboard.
- Saving settings while the companion sleeps for budget and the new limits fall below 100% probes the model once and wakes on success; if the probe pushes usage back to 100%, the companion stays asleep. Switching to a free local model also bypasses the cloud budget sleep and follows the existing wake probe flow.

### 80% / 100% thresholds and boundaries

Thresholds live in `BUDGET_THRESHOLDS` in `src/host/budget.mjs`: `compactPercent` is 80 and `sleepPercent` is 100.

- A threshold triggers when `used * 100 >= limit * percent`, so **exactly** 80% enters compact mode and **exactly** 100% enters sleep. With a daily limit of 1000 tokens: 799 is normal, 800 compact, 999 compact, 1000 sleep, and 1001 sleep.
- The same thresholds apply to token and USD limits. Any limit at 100% means sleep; otherwise any limit at 80% means compact. Table-driven tests and named regressions cover daily/monthly tokens and daily/monthly USD.
- Days use the host time zone calendar date (`localDateKey`); months sum the same zone's year and month. USD compares integer micro-dollars (`microUsd`, 1 USD = 1,000,000 micro-dollars) to avoid floating-point drift.
- Displayed percentages floor to one decimal (for example 799999 / 1000000 shows 79.9%); triggering still uses the exact `hit`, so a value below a threshold never displays as having reached it.
- With the brake disabled, usage and ratios are still recorded, but the level stays `normal` and neither compact nor sleep triggers.
- Budget evaluation, recovery checks, and wake probes always use the host clock, never an external date or `/api/life/tick` `body.now`.

### 80% compact mode

At 80%, chat keeps working while the host:

- Includes only the latest 4 messages in the prompt (normally 12), each truncated to 120 characters (normally not truncated).
- Includes at most 3 recalled memory lines (normally up to 10), each truncated to 120 characters (normally 200).
- Adds 「目前用量進入精簡模式，請用更短的方式回覆（約 60 字內）。」 to the prompt.
- Sets the model output limit to 200 tokens (`maxOutputTokens`: `max_output_tokens` for OpenAI, `max_tokens` for Anthropic, `generationConfig.maxOutputTokens` for Gemini, `max_tokens` for local models).
- Skips proactive contact, platform fetches, browsing, posting, and bedtime diary during life-loop wakes, returning summary `budget: 'compact'`; chat still replies.
- If a wake probe succeeds but pushes usage to 100%, the companion stays asleep instead of waking.
- Compact mode still attaches the existing 0.001 daily affection request after a chat reply; that is a chat interaction, not proactive contact, and both scenes, probability, cooldown, and line pools are unchanged.
- With reasoning models that spend tokens on hidden reasoning, the 200-token output cap may produce an empty reply; see Known limitations for this conservative trade-off.

### 100% sleep downgrade

At 100%:

- Chat stops calling the model; the companion sleeps with reason `budget` and the fixed farewell 「我餓到無法動了，去睡覺囉」 (a custom persona `sleepFarewell` is not substituted and the line is never model-generated).
- No affection request is triggered (`requestChance` has no effect), no model failure is counted, and no platform post or proactive message is produced. Life-loop wakes, platform fetches, and proactive contact pause, and the summary carries `budget: 'sleep'`.
- A manual `wake()` is refused with 「模型預算已用完，角色還在睡覺。」 and makes no model call; if no model is available, the message also says 「模型預算已用完，角色還在睡覺；目前也沒有可用的模型。」
- Recovery: after raising limits, disabling the brake, switching to a free local model, or moving to a new day/month below 100%, the next chat, settings save, or life-loop wake probes the model once; on success the companion wakes with 「我醒來囉，剛剛睡了一覺，現在沒事了。你還好嗎？」 (kind `wake-greeting`). If the probe itself returns usage to 100%, the companion stays asleep, and the probe usage is saved before the early return.
- Crisis messages still take priority over the budget: crisis short-circuits before the budget check without calling the model or sleeping; elevated messages still attach one local fixed support resource even while sleeping for budget.

### Usage dashboard and ledger

Host state keeps `usage.days` keyed by date (the most recent 62 days; older dates are pruned). Each day contains:

- Cloud models under `provider/model`, with `estimate` (locally estimated input/output/total tokens and micro-dollars), `actual` (provider-reported usage, including reported call count), and `counted` (what the brake counts: actual usage when reported for that call, otherwise the estimate).
- Local models under `free`, keeping `estimate` and `actual` separately (`calls`, `inputTokens`, `outputTokens`, `totalTokens` each) and per-model entries under `models`; excluded from the cloud model list and from the brake. Legacy `free` entries with only `calls`/`tokens` are normalized automatically.

The dashboard card is 「模型用量與預算煞車」 (`#usage-card`) on the local page and shows in plain language:

- Current level: normal / compact (80% reached) / sleep (100% reached, shown only while the brake is enabled and cloud usage reaches 100%) / brake disabled (usage only) / local free, not counted toward the brake.
- Today and month: counted tokens and cloud calls (provider-reported actual when available, otherwise estimate), estimated tokens/cost, actual tokens/priced cost, the reported actual call count (`actualCalls`), and the highest budget ratio. The summary marks 「（尚無實際回報）」 only when `actualCalls` is zero; when it is above zero the actual number is shown.
- Four limits (daily/monthly tokens and USD): used / limit, percentage, and status; when the brake is disabled the status reads 「煞車停用」, and for local free mode it reads 「本機免費，不計入煞車」, never 「已達 100%：睡眠」.
- Per-model statistics for today and month: calls, estimated tokens/USD, actual tokens/USD (marked 「尚未回報，以估計計入」 when not reported), and counted usage.
- Local model block: free calls, estimated tokens (input/output), actual reported calls/tokens (input/output), and per-model local usage for today and month with 「本機模型免費，不計入預算煞車。」
- Notes: disable risk, 62-day retention, and that USD figures are estimates.

`snapshot()` returns `settings.budget` and a top-level `budget` (the expanded `usageSummary` with `level`, `brakeApplies`, `today`, `month`, `ratios`, `models.today`, `models.month`, `free`, `limits` (current limit values), `limitRanges` (allowed ranges), `defaults`, `thresholds`, `compact`, `retentionDays`, `riskNotice`, `freeNote`, and more; both `today` and `month` include `actualCalls`, the integer number of calls with provider-reported actual usage in that period, returned even when zero); its numbers match the same ledger. When a local model is active, `brakeApplies` is `false` and `level` is reported as `normal`, while historical cloud usage remains visible.

### Estimates versus actual usage

- Token estimate: each CJK character, fullwidth character, and Hangul character counts as 1 token; every 4 other non-whitespace characters count as 1 token (rounded up); whitespace is ignored.
- Actual usage: read from provider response `usage`/`usageMetadata` (OpenAI `input_tokens`/`prompt_tokens` and `output_tokens`/`completion_tokens`, Anthropic `input_tokens`/`output_tokens`, Gemini `usageMetadata.promptTokenCount`/`candidatesTokenCount`/`totalTokenCount`, local `usage.prompt_tokens`/`completion_tokens`). When a provider reports none, that call counts at its estimate and the dashboard marks it as not reported.
- Actual totals are conservative: `totalTokens = max(reported total, input + output)`, never double-counted; a total-only response still counts as actual usage, and missing input/output are derived conservatively (total only is treated as output). Tokens above input+output are priced at the output rate so cost is not underestimated.
- Anthropic `cache_read_input_tokens` and `cache_creation_input_tokens` are included in inputTokens for both actual totals and cost.
- Local models also accept provider-reported usage into `actual`, kept separate from `estimate`; neither counts toward the brake.
- Accounting failures are fail-open: chat replies still work, and one existing safe error record is written to the diary (only `errorCategory`, `errorAt`, `errorPlatform`, `errorSurface`; surface 「聊天紀錄」) without exposing the raw error.
- Prices are estimation references, not provider invoices; actual charges follow the provider.

### No top-up prompts and free local models

- The budget feature and its text contain no paid, subscription, top-up, or external links. `BUDGET_DISABLE_RISK_NOTICE` and `BUDGET_FREE_NOTE` pass the existing request-line filter (`assertRequestLineAllowed` in `src/host/requests.mjs`).
- Local models (`provider === 'local'`) never count toward any limit and are excluded from cloud model statistics; the brake stays normal even with large local token use. A cloud budget sleep never blocks local chat or the local wake flow.
- The 0.001 daily affection request that can still appear after a compact chat is part of the existing chat interaction, not proactive contact or a top-up prompt; both scenes and their line rules are unchanged.

### Adjustable values and where they live

All adjustable values live in constants in `src/host/budget.mjs`, and the settings page input ranges, defaults, and threshold text are generated from the same constants; update this document and related tests when changing them:

| Constant | Value | Location / purpose |
| --- | --- | --- |
| `BUDGET_THRESHOLDS.compactPercent` | `80` | Percentage threshold for compact mode |
| `BUDGET_THRESHOLDS.sleepPercent` | `100` | Percentage threshold for sleep |
| `BUDGET_DEFAULTS.enabled` | `true` | Brake enabled by default |
| `BUDGET_DEFAULTS.dailyTokens` | `200000` | Default daily token limit |
| `BUDGET_DEFAULTS.monthlyTokens` | `4000000` | Default monthly token limit |
| `BUDGET_DEFAULTS.dailyUsd` / `monthlyUsd` | `null` | No default USD limit |
| `BUDGET_LIMITS.dailyTokens.min` / `max` | `1000` / `1000000000` | Daily token limit range |
| `BUDGET_LIMITS.monthlyTokens.min` / `max` | `1000` / `1000000000` | Monthly token limit range |
| `BUDGET_LIMITS.dailyUsd.min` / `max` | `0.01` / `100000` | Daily USD limit range |
| `BUDGET_LIMITS.monthlyUsd.min` / `max` | `0.01` / `100000` | Monthly USD limit range |
| `BUDGET_COMPACT.recentMessages` | `4` | Recent messages included in compact mode |
| `BUDGET_COMPACT.recallLines` | `3` | Recalled memory lines in compact mode |
| `BUDGET_COMPACT.recentMaxChars` | `120` | Max characters per message and recalled line in compact mode |
| `BUDGET_COMPACT.maxOutputTokens` | `200` | Model output cap in compact mode |
| `BUDGET_RETENTION_DAYS` | `62` | Usage ledger retention in days |
| `BUDGET_DISABLE_RISK_NOTICE` | see risk text above | Disable risk notice |
| `BUDGET_FREE_NOTE` | 「本機模型免費，不計入預算煞車。」 | Local free note |
| `MODEL_PRICES_USD_PER_MILLION` | see table below | Per-million-token USD prices for estimates |

| Provider | Model (exact or longest prefix) | Input price | Output price |
| --- | --- | --- | --- |
| `openai` | `gpt-4o-mini` | 0.15 | 0.6 |
| `openai` | `gpt-4o` | 2.5 | 10 |
| `anthropic` | `claude-3-5-haiku` | 0.8 | 4 |
| `anthropic` | `claude-3-5-sonnet` | 3 | 15 |
| `gemini` | `gemini-1.5-flash` | 0.075 | 0.3 |
| `gemini` | `gemini-1.5-pro` | 1.25 | 5 |

Settings page field IDs (`src/local-host-ui.mjs`): `budget-enabled`, `budget-daily-tokens`, `budget-monthly-tokens`, `budget-daily-usd`, `budget-monthly-usd`, `budget-disable-confirm`, `budget-display-currency`, `budget-manual-fx`, `budget-manual-price-input`, `budget-manual-price-output`. The host settings whitelist and validation live in `updateSettings` in `src/local-host.mjs`; ledger and evaluation logic live in `src/host/budget.mjs`; usage extraction and output limits live in `src/models.mjs`.

### Known limitations

- The price table is an estimation reference; update constants when providers change prices. USD figures are not invoices, and even actual reported usage is priced using this table.
- When a provider reports no usage, only the local estimate is counted; estimates and actuals can differ. A total-only response is priced conservatively at the output rate and may exceed the invoice.
- The 200-token compact output cap may yield empty replies from reasoning models; the conservative cap is kept to protect the 80% cost brake, and users can switch models, raise limits, or disable the brake.
- The time zone is a user setting; changing it to another calendar day can move usage below 100% and trigger a recovery probe. This is a documented boundary of a user-initiated settings change, not a remote bypass.
- The ledger keeps 62 days; older dates are pruned, so month totals cover only the retained window.
- Ledgers are not shared across devices or state directories; multiple host processes on one state directory are unsupported.
- Real providers and real billing are not tested here; every external call in tests is mocked.
- `/api/life/tick` ignores `body.now` in production HTTP; `tickLife({ now })` is a test-only hook for life scheduling on a directly constructed host, disabled by `startLocalHost`, and budget/wake decisions always use the host clock.


## P1.5 模型費率目錄與貨幣換算（第一階段）/ Model price catalog and currency conversion (phase 1)

繁體中文：費率目錄在 `src/host/pricing.mjs`，版本化（price_id、生效期間、來源、狀態），精確匹配優先於前綴，未知模型沒有通用 default 價、不顯示 $0。顯示／預算貨幣可選 USD／TWD／SGD（ISO 4217 小數位：USD／SGD 2 位、TWD 0 位）。匯率第一階段只用手動輸入與版本化快照，不接外部匯率 API、不擴張允許主機白名單；交叉換算保留 `fx_rate_ids` 陣列（直連 1 筆、交叉 2 筆）。金額中間運算一律 BigInt，落盤為十進位字串；估算一律稱 estimated，不稱帳單或已扣款。只開 Token 上限時缺費率可聊、顯示「金額尚未估算」；啟用金額上限但缺費率／缺匯率時呼叫前暫停，白話說明並提供「改只開 Token 上限／手動填」一鍵退路；設定頁有貨幣選單、手動匯率與手動估價（輸入／輸出單價）欄位，聊天區被擋下時直接顯示退路按鈕。舊 dailyUsd／monthlyUsd 遷移為 USD 最小單位，舊成本標 legacy_estimate 不回算。成本緩衝預設 10%（1000 bps）可調可關；匯率逾 72 小時標 stale 套緩衝繼續。

English: The versioned price catalog lives in `src/host/pricing.mjs`; exact matches beat prefixes and unknown models have no generic default price and never display $0. Display/budget currencies are USD/TWD/SGD with ISO 4217 exponents (USD/SGD 2, TWD 0). Phase 1 uses manual FX snapshots only, with no external FX API and no allowlist expansion; cross conversions keep an `fx_rate_ids` array (1 direct, 2 cross). Money math is BigInt throughout, persisted as decimal strings, and always labelled estimated, never a bill. Token-only budgets may chat without a price; money limits pause before the call with a plain-language message and one-click exits; the settings page has currency, manual FX, and manual price fields, and blocked chats show the exit buttons inline. Legacy USD limits migrate to USD minor units and old costs stay `legacy_estimate`.

費率帳本串接：每次雲端用量事件保存 `price_id`、`fx_rate_ids`、費率與匯率快照、來源／預算／顯示貨幣、估算成本、依回報用量估算與計入煞車估算；金額上限以預算貨幣最小單位（`dailyMoneyMinor`／`monthlyMoneyMinor`）累計。缺單價或匯率的用量計入煞車金額為 `null` 並標記 incomplete，不記零；舊版缺價次數會持久保存。舊 `dailyUsd`／`monthlyUsd` 上限與新貨幣上限並存時，設定頁保存不會刪除或重解讀舊上限；只改顯示貨幣不會改預算貨幣。所有金額仍是估算，不是服務商帳單。

Ledger wiring: each cloud usage event stores `price_id`, `fx_rate_ids`, price/FX snapshots, source/budget/display currencies, estimated cost, reported-usage estimate, and counted estimate; money limits accumulate in budget-currency minor units (`dailyMoneyMinor` / `monthlyMoneyMinor`). Missing-price or missing-FX usage counts as `null` and incomplete, never zero; legacy missing-price calls persist. Legacy `dailyUsd` / `monthlyUsd` limits coexisting with new currency limits are preserved unchanged by settings saves, and changing only the display currency never rewrites the budget currency. All amounts remain estimates, not provider bills.
