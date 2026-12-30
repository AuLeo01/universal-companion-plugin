# 表達豐富化：記憶、稱呼、貼圖、回顧與多實例

這份文件說明虛擬女兒定位下的表達豐富化功能，以及所有可調整數值。核心純邏輯在 `src/expression.mjs`（稱呼句型、情緒標籤、做夢摘要文字、二級審核常數），記憶衰減與匯出在 `src/life.mjs`，宿主行為與狀態在 `src/local-host.mjs`。所有功能都在本機運作；除了原本的聊天模型呼叫之外，這些整理與掃描不新增任何模型或網路呼叫。

## 1. 記憶衰減、釘選與匯出

記憶權重依年齡衰減，公式如下：

```
weight = max(minWeight, 0.5 ** (ageDays / halfLifeDays))
```

- 剛寫入的記憶權重為 1，每過一個半衰期減半，低於 `minWeight` 時以 `minWeight` 計。
- 召喚排序先看權重，權重相同時以較新的 `createdAt` 優先，再以索引排序。
- 釘選的記憶權重固定為 `pinWeight`，永不衰減；清理與裁切（prune／trim）會先保留釘選項目。
- 短期記憶、長期記憶與日記各自沿用原本的保留天數（短期預設 14 天、日記預設 90 天、長期上限預設 200 筆），衰減只影響召回排序，不會提前刪除日記。
- 設定與匯入的衰減數值只要求大於 0（`halfLifeDays` 上限 3650，`minWeight` 與 `pinWeight` 上限 1）；極小的 `halfLifeDays` 或 `minWeight` 會讓舊記憶幾乎立刻衰減到 `minWeight`，但權重仍不會低於 `minWeight`。

匯出提供兩種格式：

- JSON：完整記憶狀態，可再匯入還原。
- 白話 Markdown：給人閱讀的摘要，內含可還原的 JSON 區塊。

匯入前會先解析並在暫存記憶體中驗證：若帶 `format` 或 `version`，兩者都必須是 `universal-companion-memory` 與 `1`；未知頂層鍵、未知記憶類型、缺欄位、重複 id、`nextId` 過小、`pinned` 或 `recallEnabled` 非布林、未通過 SafetyGate 的文字，以及本地危機規則判定為 `crisis` 的句子都會拒絕，不覆蓋現有記憶，也不把原句寫入狀態。`decayPolicy` 若存在，必須是只含 `halfLifeDays`、`minWeight`、`pinWeight` 三鍵的 plain object，三者皆為有限數字，`halfLifeDays` 大於 0 且不超過 3650，`minWeight` 與 `pinWeight` 大於 0 且不超過 1，且 `minWeight` 不得高於 `pinWeight`；不合法時在還原前拒絕，合法時套用到記憶並由宿主同步 `settings.life.memory` 的衰減設定，缺少 `decayPolicy` 則沿用目前政策。驗證通過才還原；匯出與匯入的往返（含釘選與不同衰減設定）有自動化測試。

一般載入（例如宿主重開讀取 `state.json`）不會因單筆記憶文字而拒絕整份生活狀態：若既有記憶中有本地危機規則判定為 `crisis` 的條目，載入時逐筆丟棄該筆並記一則不含原句的安全錯誤紀錄（發生畫面「設定」），其餘記憶、窗台與其他生活設定照常保留；匯入路徑仍維持上述危機句拒絕且不覆蓋現有記憶。

## 2. 隨筆與做夢摘要

- 隨筆（notes）是使用者在本機新增的短句，最多保留 `MAX_NOTES` 筆（預設 300），超過時丟棄最舊的；新增與列出時會先刪除超過 `diaryRetentionDays`（預設 90 天）或晚於目前時間的隨筆。`snapshot()` 只輸出最近 50 筆隨筆，`GET /api/notes` 回傳完整保留清單。
- 進入睡眠時，宿主在本地從最近 `retentionDays` 天（沿用日記保留天數，預設 90 天）的日記與隨筆挑出最近 `maxSourceEntries` 筆，每筆截取至多 `maxSnippetChars` 字，整理成做夢摘要。
- 整理過程不呼叫模型、不發網路請求。摘要文字明確寫出「這是我睡前在本地整理的摘要，沒有呼叫模型，也不是我真的經歷過的夢。」，並附上來源日期；沒有資料時也如實說明。
- 睡眠、醒來與做夢摘要本身的日記，以及錯誤紀錄（含 `errorCategory` 的項目）不會進入摘要。
- 醒來後先留下做夢摘要，再產生原本的醒來報平安訊息。

## 3. 稱呼約定

- 稱呼欄位可由設定直接填寫，也可在聊天中輸入固定句型即時更改，不呼叫模型。支援四種句型：
  - `叫我○○`（可加「請／以後／之後」）
  - `你可以叫我○○`
  - `我的稱呼是○○`
  - `稱呼我為○○`
- 名稱長度 1–20 字，不接受控制字元；引號會自動去除。
- 若開啟回顧提醒，每 `reviewIntervalDays` 天（預設 30 天）最多提醒一次，詢問是否仍使用這個稱呼；提醒可獨立關閉，關閉後不再出現。
- 透過設定頁或 API 把 `nickname.value` 改成不同稱呼時，`lastReviewAt` 才重設為當下時間；儲存相同稱呼不重置回顧計時。
- 稱呼設定只影響角色對使用者的稱呼，不改變系統提示中的安全規則。

## 4. 表情包（貼圖）

- 宿主掃描本機狀態目錄下的 `stickers/` 目錄（含子目錄），只接受 `.png`、`.jpg`、`.jpeg`、`.gif`、`.webp`、`.svg`；掃描與新增都套用單檔上限 2 MB，最多 `maxStickers` 張（預設 100，依 id 排序後取前 100 張），超過大小或上限的檔案會略過。
- 情緒由檔名或目錄名稱對應：`<情緒>_<名稱>.<副檔名>`、`<情緒>-<名稱>.<副檔名>`，或放在以情緒命名的子目錄中。認不得的前綴會歸為 `neutral`。
- 情緒標籤：`happy`（開心／快樂／高興／笑）、`sad`（難過／傷心／哭）、`angry`（生氣／怒／氣）、`surprised`（驚訝／吃驚／嚇到）、`love`（喜歡／愛心／撒嬌）、`tired`（累了／想睡／疲倦）、`neutral`（平常／一般／中性，預設）。
- 使用者可在設定頁或 API 新增、刪除貼圖，也可單張檢查是否可送往平台。新增可用 `sourcePath` 指定本機圖片（上限 2 MB，會複製進 `stickers/`）或 `dataBase64`；HTTP `dataBase64` 與記憶匯入的請求內文上限為 8 MB（`MAX_IMPORT_BODY_BYTES`），可上傳完整 2 MB 貼圖；其他路由維持 64 KB。這些 API 只綁 `127.0.0.1` 並有 token 與 Origin 檢查。
- 所有送往平台的路徑在送出前只要草稿帶 `stickerId`，都會無條件檢查該貼圖仍存在且名稱、情緒與中文標籤通過 SafetyGate；`post` 自動送出、關閉二級審核的 `reply`／`comment` 直送、pending 草稿的核准與舊確認路徑都一樣。不存在、已刪除或未通過者一律拒絕，不建立送出紀錄也不呼叫平台；送出的紀錄與底層 write journal 都會保留 `stickerId`，已送出草稿的 `pendingMeta` 會清除，不會累積。
- 貼圖目前只存在本機狀態目錄與送出前的 SafetyGate 檢查，不會自動上傳到任何平台，也不會隨平台貼文附帶圖片（平台 payload 不帶貼圖）。

## 5. 二級回覆審核

- 預設開啟。套用於送往平台的 `reply` 與 `comment` 草稿；`post` 維持原本流程。
- 草稿建立後為 pending，必須經使用者「預覽、修改、核准、駁回」其中流程：可先預覽、修改文字（仍走 SafetyGate 與長度限制）、核准送出或駁回。
- 審核逾時（預設 1440 分鐘，以宿主時間計算）不會自動送出，草稿留在 pending 並標示已逾時；使用者仍可預覽、修改、核准或駁回。
- 核准送出時若草稿附帶貼圖，會先重新檢查該貼圖仍存在且通過 SafetyGate；被刪除或不安全時不送出。
- 關閉二級審核後，回覆與留言草稿可依原本流程直接送出，但附帶貼圖仍先通過 SafetyGate；`post` 不受影響。
- 使用者可調整審核開關與逾時分鐘數（1–43200 分鐘）。

## 6. 多實例人設

- 狀態以設定檔 ID 隔離：預設實例使用原本的狀態目錄，其他實例使用 `<狀態目錄>/profiles/<id>`。各實例的記憶、日記、預算、草稿、貼圖、設定與用量帳本各自獨立。
- 切換實例只切換目前使用的狀態檔，不複製或合併彼此的資料；切換後畫面與 API 只讀寫該實例的狀態。
- 人設檔（`persona.local.json` 或 `personaPath`）目前不依實例分開，所有實例共用同一份人設；聊天、模型呼叫、生活閉環、草稿核准／派送、設定儲存等進行中工作（含 HTTP 請求內文尚未讀完）期間會拒絕切換實例（請稍後再試），避免進行中的工作寫入另一個實例。
- 建立與切換可從設定頁或 API 操作；預設實例永遠存在，不可刪除。實例 ID 會正規化並限制在安全字元內，避免路徑穿越。
- 匯出與匯入以單一實例為單位，還原後不會影響其他實例。

## 可調數值總表

| 名稱 | 預設值 | 範圍 | 定義位置 | 說明 |
| --- | --- | --- | --- | --- |
| `MEMORY_POLICY.decay.halfLifeDays` | 30 | 大於 0–3650（設定與匯入驗證；極小值會讓舊記憶立刻衰減到 `minWeight`） | `src/life.mjs`、`src/local-host.mjs`（`life.memory.decayHalfLifeDays`） | 記憶衰減半衰期（天） |
| `MEMORY_POLICY.decay.minWeight` | 0.05 | 大於 0–1（設定與匯入驗證，且不得高於 `pinWeight`；極小值會讓舊記憶立刻衰減到 `minWeight`） | `src/life.mjs`、`src/local-host.mjs`（`life.memory.decayMinWeight`） | 衰減後最低權重 |
| `MEMORY_POLICY.decay.pinWeight` | 1 | 大於 0–1（設定與匯入驗證） | `src/life.mjs`、`src/local-host.mjs`（`life.memory.pinWeight`） | 釘選記憶固定權重 |
| `NICKNAME_POLICY.maxLength` | 20 | 1–20 字 | `src/expression.mjs` | 稱呼長度上限 |
| `NICKNAME_POLICY.reviewIntervalDays` | 30 | 1–365 | `src/expression.mjs`、`src/local-host.mjs`（`settings.nickname.reviewIntervalDays`） | 稱呼回顧間隔（天） |
| `settings.nickname.reviewEnabled` | true | true／false | `src/local-host.mjs` | 是否啟用稱呼回顧提醒 |
| `STICKER_POLICY.maxStickers` | 100 | 固定上限 | `src/expression.mjs` | 本機貼圖張數上限 |
| `STICKER_POLICY.maxNameLength` | 40 | 40 字截斷 | `src/expression.mjs` | 貼圖顯示名稱長度上限 |
| `STICKER_POLICY.extensions` | `.png`、`.jpg`、`.jpeg`、`.gif`、`.webp`、`.svg` | 固定清單 | `src/expression.mjs` | 允許的貼圖副檔名 |
| 貼圖單檔大小 | 2 MB | 固定上限 | `src/local-host.mjs` | 掃描與新增貼圖的檔案大小上限；HTTP base64 上傳 body 上限 8 MB |
| `DREAM_POLICY.retentionDays` | 90（沿用日記保留天數） | 1–3650（日記設定） | `src/expression.mjs`、`src/local-host.mjs`（`settings.life.memory.diaryRetentionDays`） | 做夢摘要取用資料的天數 |
| `DREAM_POLICY.maxSourceEntries` | 8 | 固定上限 | `src/expression.mjs` | 做夢摘要最多取用的日記／隨筆筆數 |
| `DREAM_POLICY.maxSnippetChars` | 120 | 固定上限 | `src/expression.mjs` | 每筆摘要擷取字數 |
| `MAX_NOTES` | 300 | 固定上限 | `src/local-host.mjs` | 隨筆保留筆數 |
| `REPLY_REVIEW_POLICY.defaultEnabled` | true | true／false | `src/expression.mjs`、`src/local-host.mjs`（`settings.replyReview.enabled`） | 二級回覆審核預設開關 |
| `REPLY_REVIEW_POLICY.defaultTimeoutMinutes` | 1440 | 1–43200（設定驗證） | `src/expression.mjs`、`src/local-host.mjs`（`settings.replyReview.timeoutMinutes`） | 草稿審核逾時（分鐘），逾時不自動送出 |
| `MAX_BODY_BYTES` | 64 KB | 固定上限 | `src/local-host.mjs` | 本地宿主一般 HTTP 請求內文上限；記憶匯入與貼圖上傳例外 8 MB |

以上數值若未在設定頁提供欄位，仍可透過設定檔或 API 的對應欄位調整；調整後的行為以本表與各模組常數為準。

---

# Expression enrichment: memory, nickname, stickers, review, and profiles

This document describes the expression-enrichment features for the virtual-daughter role, together with every adjustable value. Pure logic lives in `src/expression.mjs` (nickname sentences, emotion tags, dream-summary text, reply-review constants), memory decay and export live in `src/life.mjs`, and host behavior and state live in `src/local-host.mjs`. Everything runs locally; apart from the existing chat model calls, these scans and summaries add no model or network calls.

## 1. Memory decay, pinning, and export

Memory weight decays with age:

```
weight = max(minWeight, 0.5 ** (ageDays / halfLifeDays))
```

- A new memory starts at weight 1, halves every half-life, and never falls below `minWeight`.
- Recall sorts by weight first, then newer `createdAt`, then index.
- Pinned memories keep a fixed `pinWeight` and never decay; prune and trim keep pinned entries first.
- Short-term memory, long-term memory, and diary keep their existing retention settings (short-term default 14 days, diary default 90 days, long-term default 200 entries). Decay changes recall order only and does not delete diary entries early.
- Settings and import validation only require decay values greater than 0 (`halfLifeDays` up to 3650, `minWeight` and `pinWeight` up to 1); very small `halfLifeDays` or `minWeight` values make old memories decay to `minWeight` almost immediately, while weight never drops below `minWeight`.

Export has two formats:

- JSON: the full memory state, restorable by import.
- Plain-language Markdown: a human-readable summary with a restorable JSON block.

Import parses and validates in temporary memory first. When `format` or `version` is present, both must be `universal-companion-memory` and `1`; unknown top-level keys, unknown memory types, missing fields, duplicate IDs, a too-small `nextId`, non-boolean `pinned` or `recallEnabled`, text that fails SafetyGate, and text classified as `crisis` by the local crisis rules are rejected without overwriting existing memory or writing the original text to state. If `decayPolicy` is present, it must be a plain object with exactly `halfLifeDays`, `minWeight`, and `pinWeight`, all finite numbers, with `halfLifeDays` greater than 0 and at most 3650, `minWeight` and `pinWeight` greater than 0 and at most 1, and `minWeight` no higher than `pinWeight`; invalid values are rejected before restore, valid values are applied to memory and the host syncs `settings.life.memory` decay settings, and a missing `decayPolicy` keeps the current policy. Only validated data is restored. Round-trip tests cover export and import, including pinned entries and different decay settings.

Normal loading (for example, the host reading `state.json` after a restart) never rejects the whole life state because of a single memory entry: entries classified as `crisis` by the local crisis rules are dropped one by one and one safe error record without the original wording is written (surface 設定), while the remaining memory, windowsill, and other life settings are kept. Import still rejects crisis wording and leaves existing memory untouched as described above.

## 2. Notes and dream summaries

- Notes are short user entries kept locally, up to `MAX_NOTES` (default 300); the oldest are dropped first. Adding or listing notes first drops notes older than `diaryRetentionDays` (default 90) or later than the current time. `snapshot()` exposes only the latest 50 notes, while `GET /api/notes` returns the full retained list.
- When entering sleep, the host locally builds a dream summary from diary entries and notes in the last `retentionDays` days (the diary retention setting, default 90), taking the latest `maxSourceEntries` entries and at most `maxSnippetChars` characters each.
- This summary makes no model call and no network request. Its text states plainly: 「這是我睡前在本地整理的摘要，沒有呼叫模型，也不是我真的經歷過的夢。」 and includes source dates; it also says so when there is nothing to summarize.
- Sleep, wake, and dream-summary diary entries, plus error records (entries with `errorCategory`), are excluded.
- On waking, the dream summary is recorded first, followed by the existing wake-greeting message.

## 3. Nickname convention

- The nickname can be set in settings or changed instantly in chat with fixed sentences, without calling the model:
  - `叫我○○` (optionally prefixed with 請／以後／之後)
  - `你可以叫我○○`
  - `我的稱呼是○○`
  - `稱呼我為○○`
- Names are 1–20 characters; control characters are rejected and surrounding quotes are removed.
- When review reminders are enabled, at most one reminder appears every `reviewIntervalDays` days (default 30) asking whether to keep the nickname. Reminders can be disabled separately.
- Changing `nickname.value` to a different nickname through the settings page or API resets `lastReviewAt`; saving the same nickname does not reset the review timer.
- The nickname only changes how the character addresses the user; it does not alter safety rules in the system prompt.

## 4. Stickers

- The host scans `stickers/` under the local state directory (including subdirectories). Accepted extensions are `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.svg`; both scanning and adding enforce a 2 MB per-file limit and `maxStickers` (default 100, sorted by ID and cut at 100), skipping files that exceed either limit.
- Emotion comes from the file name (`<emotion>_<name>.<ext>`, `<emotion>-<name>.<ext>`) or an emotion-named subdirectory. Unknown prefixes fall back to `neutral`.
- Emotion tags: `happy` (開心／快樂／高興／笑), `sad` (難過／傷心／哭), `angry` (生氣／怒／氣), `surprised` (驚訝／吃驚／嚇到), `love` (喜歡／愛心／撒嬌), `tired` (累了／想睡／疲倦), `neutral` (平常／一般／中性, default).
- Users can add, delete, and check stickers in settings or via API. Adding accepts `sourcePath` for a local image (up to 2 MB, copied into `stickers/`) or `dataBase64`; HTTP `dataBase64` and memory import allow an 8 MB request body (`MAX_IMPORT_BODY_BYTES`), enough for a full 2 MB sticker; other routes keep the 64 KB cap. These APIs bind only to `127.0.0.1` and check the token and Origin.
- On every platform send path, a draft carrying `stickerId` unconditionally checks that the sticker still exists and that its name, emotion, and label pass SafetyGate: automatic `post` sends, direct `reply`/`comment` sends with review disabled, pending approval, and the legacy confirm path all behave the same. Missing, deleted, or unsafe stickers are rejected without creating a send record or calling the platform; sent records and the underlying write journal retain `stickerId`, and `pendingMeta` is cleared once a draft is sent so it does not accumulate.
- Stickers currently live only in the local state directory and the pre-send SafetyGate check; they are never uploaded automatically and are not attached to platform posts (the platform payload carries no sticker).

## 5. Second-level reply review

- Enabled by default. Applies to platform-bound `reply` and `comment` drafts; `post` keeps its existing flow.
- A draft starts pending and requires the user to preview, edit, approve, or reject it: preview the text, edit it (still subject to SafetyGate and length limits), approve for sending, or reject.
- A review timeout (default 1440 minutes, measured with host time) never auto-sends; the draft stays pending and is marked expired, and the user can still preview, edit, approve, or reject it.
- On approval, an attached sticker is re-checked for existence and SafetyGate clearance; a deleted or unsafe sticker is not sent.
- With review disabled, reply and comment drafts may be sent directly as before, but any attached sticker still passes SafetyGate first; `post` is unaffected.
- Review on/off and timeout minutes (1–43200) are adjustable.

## 6. Multiple persona profiles

- State is isolated by profile ID: the default profile uses the existing state directory, and other profiles use `<state dir>/profiles/<id>`. Each profile has its own memory, diary, budget, drafts, stickers, settings, and usage ledger.
- Switching profiles only changes which state file is active; data is never copied or merged between profiles, and the UI and API read and write only the active profile.
- The persona file (`persona.local.json` or `personaPath`) is currently shared by all profiles rather than isolated per profile; switching profiles is refused while chat, model calls, the life loop, draft approval/dispatch, settings saves, or an unread HTTP request body are in flight (retry shortly), so in-flight work cannot write into another profile.
- Profiles can be created and switched in settings or via API. The default profile always exists and cannot be deleted. Profile IDs are normalized and restricted to safe characters to prevent path traversal.
- Export and import operate on one profile and never affect others.

## Adjustable values

| Name | Default | Range | Definition | Purpose |
| --- | --- | --- | --- | --- |
| `MEMORY_POLICY.decay.halfLifeDays` | 30 | greater than 0 to 3650 (settings and import validation; very small values decay old memories to `minWeight` immediately) | `src/life.mjs`, `src/local-host.mjs` (`life.memory.decayHalfLifeDays`) | Memory decay half-life in days |
| `MEMORY_POLICY.decay.minWeight` | 0.05 | greater than 0 to 1 (settings and import validation; must not exceed `pinWeight`; very small values decay old memories to `minWeight` immediately) | `src/life.mjs`, `src/local-host.mjs` (`life.memory.decayMinWeight`) | Minimum decayed weight |
| `MEMORY_POLICY.decay.pinWeight` | 1 | greater than 0 to 1 (settings and import validation) | `src/life.mjs`, `src/local-host.mjs` (`life.memory.pinWeight`) | Fixed weight for pinned memories |
| `NICKNAME_POLICY.maxLength` | 20 | 1–20 characters | `src/expression.mjs` | Nickname length limit |
| `NICKNAME_POLICY.reviewIntervalDays` | 30 | 1–365 | `src/expression.mjs`, `src/local-host.mjs` (`settings.nickname.reviewIntervalDays`) | Nickname review interval in days |
| `settings.nickname.reviewEnabled` | true | true/false | `src/local-host.mjs` | Enable nickname review reminders |
| `STICKER_POLICY.maxStickers` | 100 | fixed cap | `src/expression.mjs` | Maximum local stickers |
| `STICKER_POLICY.maxNameLength` | 40 | truncated at 40 | `src/expression.mjs` | Sticker display-name length |
| `STICKER_POLICY.extensions` | `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.svg` | fixed list | `src/expression.mjs` | Allowed sticker extensions |
| Sticker file size | 2 MB | fixed cap | `src/local-host.mjs` | Maximum size for scanning and adding stickers; HTTP base64 uploads have an 8 MB body cap |
| `DREAM_POLICY.retentionDays` | 90 (diary retention) | 1–3650 (diary setting) | `src/expression.mjs`, `src/local-host.mjs` (`settings.life.memory.diaryRetentionDays`) | Days of diary/notes used for dream summaries |
| `DREAM_POLICY.maxSourceEntries` | 8 | fixed cap | `src/expression.mjs` | Maximum source entries per dream summary |
| `DREAM_POLICY.maxSnippetChars` | 120 | fixed cap | `src/expression.mjs` | Characters kept per entry |
| `MAX_NOTES` | 300 | fixed cap | `src/local-host.mjs` | Number of notes retained |
| `REPLY_REVIEW_POLICY.defaultEnabled` | true | true/false | `src/expression.mjs`, `src/local-host.mjs` (`settings.replyReview.enabled`) | Reply-review default |
| `REPLY_REVIEW_POLICY.defaultTimeoutMinutes` | 1440 | 1–43200 (settings validation) | `src/expression.mjs`, `src/local-host.mjs` (`settings.replyReview.timeoutMinutes`) | Review timeout in minutes; expiry never auto-sends |
| `MAX_BODY_BYTES` | 64 KB | fixed cap | `src/local-host.mjs` | Default local host HTTP request-body limit; memory import and sticker upload allow 8 MB |

Values without a settings-page field can still be adjusted through the settings file or API; behavior follows this table and the module constants.
