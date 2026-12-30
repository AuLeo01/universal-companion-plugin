本文件有繁體中文與英文雙語。/ This document is available in Traditional Chinese and English.

# 安全政策（繁體中文）

歡迎來到安全政策！先講定位：這是養虛擬女兒，不是多一位祖宗做規則監督；安全邊界在背景運作，平常體驗是陪伴。這份文件會用白話把重要的事講清楚：哪些東西絕對不能外流、程式在背後做了哪些檢查、還有哪些風險是檢查也擋不完的。遇到英文術語，我們會順手附上白話註解，不用先去查字典。風險的部分會講得直接一點——不是要嚇你，是讓你知道邊界在哪裡，才能安心使用。

## 1. 憑據絕不提交，外洩就立刻處理

- **憑據（credential，就是密碼、token、cookie 這類能代表你身分的密鑰）永遠不要提交（commit）到程式碼倉庫**，私人的帳號資料也一樣不要放進去。
- 如果懷疑憑據已經外洩，請私下通知倉庫維護者，並且**立刻輪替（rotate，也就是換一組新的、讓舊的失效）**。不要等、不要先觀察看看。
- 設定（config）在使用前會先快照（snapshot，拍一張當下狀態的照片）並深層凍結（deeply frozen，之後改不動），避免跑到一半被偷偷改掉；額度帳本（quota ledger，記錄用量與費用的帳）以憑據為單位在整個程序中共用，不會各算各的。
- X 的 owned-read 定價與按讚（likes），只信任 API 驗證過的 token 身分，不信任其他來源自報的身分。
- 雲端模型的 base URL（服務位址）必須完全符合供應商的預設路徑，例如 `https://api.openai.com/v1`，結尾不能多加斜線。

## 2. 網路存取：allowlist（白名單）說了算

- 網路存取受 **allowlist（白名單，只有名單上的主機才准連）** 嚴格限制，而且是精確主機比對（exact-host），不是「看起來像」就可以。
- 公開的 `fetchJson` 幫手只能用 GET（只讀取、不寫入）；能寫入的傳輸通道是 adapter（各平台的轉接程式）內部專用的，同樣要過白名單，也會拒絕 userinfo（網址裡夾帶帳號密碼的寫法）與非標準連接埠，並執行 header 白名單（只准送出核准的標頭）、body 大小限制與逾時（timeout，等太久就放棄）。

## 3. 狀態檔案：原子寫入、權限與校驗

- 有宿主（host，負責實際跑起來的那一層程式）狀態目錄時，狀態檔與額度檔會以**原子寫入（atomic write，要嘛整份寫好、要嘛維持原樣，不會寫到一半壞掉）** 方式儲存，目錄權限 `0700`、檔案權限 `0600`（白話說：只有你自己的帳號能看，其他人看不到），並附 SHA-256 校驗碼（checksum，像檔案的指紋，內容被改過就對不起來）。
- 檔案損壞時會直接拒絕使用，**絕不默默覆寫**；要復原必須明確執行隔離（quarantine，把壞檔隔開保存），也就是 `StateStore.quarantine()` / `FileQuotaStore.quarantine()`。
- 額度帳本只存憑據的 SHA-256 指紋，不存憑據本身。細節見 `docs/host/state-contract.md`。
- 完整性清單 `SHA256SUMS` 對文字檔只做換行正規化（`.bat`／`.ps1` 轉 CRLF、其餘轉 LF）後計算 SHA-256，不補尾換行；對二進位圖片（`.webp`／`.png`／`.jpg`／`.jpeg`／`.gif`／`.ico`）使用原始位元組 SHA-256。每一筆清單值都可直接以 `sha256sum -c` 驗證且與 checkout 位元組相符；二進位檔在 `.gitattributes` 標記為 `binary`，避免換行轉換，任何一個位元組變動都會使雜湊不符。

## 4. SafetyGate（安全閘門）：是後盾，不是保證

- SafetyGate 的密鑰偵測是**啟發式（heuristic，靠常見樣式去猜、去攔）**：它會擋下常見的憑據格式與賦值寫法，但**不能保證抓到每一種編碼或自然語言的變形**。
- 風險講白：請把它當成最後一道後盾，**不是「反正有閘門，就可以把憑據貼進記憶、日記、人設或要送出的文字裡」的許可證**。
- 每一份要送出的寫入文字，在產生 journal（寫入紀錄）之前，都會先經過這道閘門。

## 5. 圖片網址檢查，與擋不完的殘餘風險

- **圖片 URL 在使用前會先正規化（canonicalize，整理成唯一標準寫法）並檢查。** `canonicalPublicImageUrl` 要求 `https://`，並拒絕反斜線、控制字元或空白字元、百分比編碼的 authority（網址的主機部分）、userinfo、非標準連接埠、fragment（網址 `#` 後面的片段）與非公開主機名稱；`assertPublicImageUrl` 除了這些，還會做 DNS 查詢（把主機名稱翻成 IP 位址來檢查）。
- DNS 查到的位址必須全部是公開位址；私有、loopback（本機自己）、link-local（區網連結位址）、CGNAT、multicast（群播）、文件範例用、benchmark（效能測試用）與保留範圍都會被拒絕，包括 `192.31.196.0/24`、`192.52.193.0/24`、`192.88.99.0/24`、`192.175.48.0/24`，以及整個不可全域到達的 `2001::/23` 特殊用途區塊；像 `2001:4860:4860::8888` 這種公開位址則照常允許。
- 主機名稱結尾的點會被正規化；前導零或非標準寫法的 IPv4 字面位址會被拒絕。內嵌 IPv4 的各種形式都會以完整 IPv6 解析檢查，包括 IPv4-mapped、IPv4-compatible（`::7f00:1`）、IPv4-translated（`::ffff:0:0/96`）、NAT64（`64:ff9b::/96`）、6to4（`2002::/16`）、Teredo（`2001:0000::/32`，位於 `2001::/23` 內）、ULA、site-local 與 link-local 等形式。
- 送給平台、存進 journal 的，都是正規化後的網址。真正送出前會再檢查一次（`MetaAdapter` 抓圖片時與 `WriteService` 送出／確認時）；複檢失敗就把這次寫入拒絕並標記為 `failed`，不會硬送（這也新增了 `pending -> failed` 的 journal 狀態轉換）。`WriteService.preview()` 是同步的，會回報 `dnsChecked: false`；DNS 檢查在送出／確認時才跑。
- **殘餘風險（residual risk，檢查做完仍剩下的風險）講清楚：** 平台是之後才去抓那個圖片網址，所以 DNS rebinding（先用正常位址通過檢查、之後偷偷換成內部位址的手法）與 HTTP 轉址（redirect）沒辦法在本地釘死。這是對初始網址的盡力驗證（best-effort），**不是完整的 SSRF 防禦**（SSRF 是誘騙伺服器去連內部服務的攻擊）。

## 6. 本地宿主：只開在自己電腦上

- **本地宿主只綁 loopback（`127.0.0.1`，也就是只有這台電腦自己連得到，外面連不進來）。** 它會驗證 `Host` 標頭與遠端位址，每個 `/api/*` 呼叫都要帶本次執行專屬的 token 標頭（token 是臨時通行證），並且要有相符的本地 `Origin`（來源）。
- 頁面是自包含的（self-contained，不載入外部 script、樣式或圖片），每個回應都有專屬的 Content-Security-Policy nonce（CSP 是瀏覽器的安全政策，nonce 是一次性隨機標記；這裡不使用 `unsafe-inline`，行內樣式已移到 CSS class），並使用 no-store 快取（不讓瀏覽器把頁面存下來）。Token 透過跳脫處理過的 script JSON 嵌入（處理 `<`、`>`、`&`、U+2028、U+2029）。
- 本地 endpoint（服務端點）網址必須是 loopback 並會被正規化；反斜線、空白、控制字元、userinfo、query string（網址 `?` 後面的參數）與 fragment 都會被拒絕。
- API key 只留在記憶體與本地 `.env` 檔（權限 `0600`），永遠不進狀態檔或 log（紀錄檔）；新輸入的 key 要等模型設定成功建立後，才會寫入 `.env`；session token（本次連線的通行證）永遠不寫到磁碟。
- 睡眠中的聊天不會呼叫模型，`autoWakeOnChat` 預設為 false；明確的喚醒／重連，或儲存了模型設定變更，才會探測一次。
- 「討小禮物」台詞與 `persona.host.sleepFarewell` 會拒絕連結、常見的裸網域樣式（涵蓋一份廣泛的常見 IANA ccTLD/gTLD 清單，但不是完整 IANA 清單；包括網域後面接中文或標點、括號／底線／連字號／破折號混淆寫法如 `example[.]com`、`example_.com`、`example.-com`、`example\u2014.com`，以及加空格的寫法如 `example . com`、`example. com`；一般的英文句子句號如 `Hello. World` 仍允許，但句號加空白後接小寫 TLD，如 `hello. world`，會被當成網域樣式而拒絕），也會拒絕付款／訂閱相關詞形（包括 `subscriptions`、`subscribers`、`patrons`、`donors`、`sponsoring`、`sponsorships`、`billings`、`paypals`、`venmos`、`kofis`、`cashapps` 等變化形）。檢查前會做 NFKD 相容性正規化、移除組合標記（combining marks）、零寬／格式字元（包括 U+00AD 軟連字號與 U+180E 蒙古文母音分隔符）與 Hangul 填充字元（U+115F、U+1160、U+3164、U+FFA0），把全形句號（U+3002／U+FF61）在連結檢查時正規化，並把英文詞裡夾的標點／字母分隔符或空格收合（例如 `付-費`、`訂·閱`、`s-u-b-s-c-r-i-b-e`、`s\u0301ubscribe`、`pay pal`、`sub scribe`、`example。com/pay`）。
- 這個過濾器是正規化式的，不是同形字骨架比對（homoglyph skeleton）：混用其他文字系統的形近字，例如 U+0430（西里爾字母 a）、用 U+0455（西里爾字母 dze）冒充 `s`、用 U+03B1（希臘字母 alpha）冒充 `a` 來拼付款詞，**仍是已知限制，不會被正規化或擋下**。
- 隨附的本地宿主已實作核心寫入政策：首次執行、設定頁與重新啟用時會顯示核心告知；提供醒目的一鍵關閉，關閉狀態在重啟後仍保留；重新啟用前必須先確認已讀告知；沒有憑據的平台會透過核心的寫入前檢查拒絕寫入。唯讀的 demo 宿主維持唯讀。

## 7. 連線自檢與錯誤訊息：只講白話分類，不回顯原文

這一段很重要，先講結論：**平台或模型的錯誤原文，永遠不會直接顯示給你，也不會被存下來。** 原因是錯誤原文裡可能夾帶你的密鑰。

- **唯讀自檢：** 本地宿主的自檢按鈕重用白名單內的唯讀 adapter，永遠不呼叫寫入方法，也不建立寫入 journal 紀錄。
- 所有使用者看得到的錯誤顯示——自檢結果、窗台、設定、聊天／叫醒的錯誤通知、聊天紀錄裡的系統錯誤——都由同一個共用模組 `src/safe-errors.mjs` 產生，永遠不用平台或模型的原始錯誤文字。
- 失敗時只顯示五種白話分類之一：**憑據錯誤、權限不足、額度用完、網路問題、其他問題**，附上固定的下一步建議，以及這句逐字固定的提醒：

  > ⚠️該訊息可能有你的密鑰，如果你要截圖或分享，請先確認會自行遮住以及勿公開散布，另外我是不會記住這訊息，已遺忘。

- 探測成功時顯示「連線成功」。正常互動——聊天回覆、主動聯繫、分享筆記、叫醒檢查——不是錯誤：內容照常，不會被附加提醒。
- **紀錄只存四欄：** 本地紀錄（寫入 journal、窗台與寫入紀錄、宿主狀態檔、本地宿主日記、聊天紀錄的系統訊息、窗台讀取失敗紀錄）對每個錯誤只存四個欄位：分類、時間、平台、發生畫面（surface），永遠不存平台或模型的原始訊息。發生畫面是純文字標籤，不是截圖、也不是畫面內容，固定為六種之一：**自檢、窗台、設定、聊天、叫醒、聊天紀錄**。
- 所有本地紀錄都存正規的四個欄位 `errorCategory` / `errorAt` / `errorPlatform` / `errorSurface`：寫入 journal 紀錄、本地宿主日記的失敗條目、窗台讀取失敗紀錄、宿主狀態的系統錯誤、聊天紀錄的系統錯誤都是如此，序列化（serialize，轉成 JSON 存檔）後也只有這四欄。
- 為了相容舊呼叫端，journal 的讀取檢視提供不可列舉（non-enumerable，不會被序列化出去）的 `error` getter 回傳分類，窗台讀取檢視提供不可列舉的 `readError` / `readErrorAt` / `readErrorSurface` getter；這些 getter 不會被序列化。舊格式存的紀錄（journal 的 `error`、窗台的 `readError*`，或自由格式的錯誤文字）在載入時會遷移到正規四欄，舊的自由格式錯誤一律正規化為「其他問題」。正常的日記條目維持 `{at, kind, text}` 形狀；只有失敗條目用四欄形狀。
- 設定頁也會用同一個共用錯誤區塊（分類、下一步建議、固定提醒）呈現帶有錯誤的 pending 草稿與 unknown 草稿，不顯示平台原文；unknown 草稿保留草稿文字與「永不自動重發」的說明。
- 既有的 `redactSecrets()` 防禦（把疑似密鑰遮掉的函式）維持不變：Bearer/Basic token、query 與 key 名稱類密鑰（包括跳脫過的 JSON key 與加引號／跳脫的值）、`x-api-key` / `x-goog-api-key` 等標頭（包括 `proxy-x-api-key` 這類加前綴的寫法），以及已設定的憑據值都會被遮；像 `x-request-id` 這種普通文字保持原樣。遮罩規則沒有被弱化，也沒有新增形狀掃描規則；憑據永遠不會被回傳。
- **錯誤出口註冊表與靜態掃描：** `src/safe-errors.mjs` 以 `ERROR_CODES` 集中定義代碼、分類、固定文字與四欄位（7 筆：`ok`／`credentials`／`permission`／`quota`／`network`／`config`／`other`），並定義前綴 `ERROR_PREFIXES`；`docs/error-exits.md` 由 `scripts/error-exits.mjs --write` 從註冊表自動產生，`--check` 做 1:1 比對並納入 `npm run check`。唯一出口 helper 為 `errorExit(code, options)`：只接受已註冊且非 `ok` 的代碼（`errorExit('ok')` 會拋出 TypeError），選項必須是原型為 `Object.prototype` 或 `null` 的 plain object，只接受可枚舉 own data property 的 `prefixKey`／`platform`／`surface`／`at`，拒絕 symbol 鍵、accessor（getter／setter）、非枚舉欄位、未知鍵、原始 Error／Date／Map 與 `message`／`stack`／`response` 等原始錯誤欄位，Proxy trap 拋出的例外會轉成固定 TypeError、不轉送被攔截的原始文字；`surface` 必須是六個發生畫面標籤之一，`at` 必須是合法 Date 或可解析的 ISO 時間字串；`platform` 必須在固定白名單（`local`／`openai`／`anthropic`／`gemini`／`model`／`x`／`youtube`／`meta`／`facebook`／`instagram`／`threads`），`prefixKey` 只接受已註冊前綴，`formatErrorText` 的 `prefix` 只接受已註冊前綴或固定 allowlist，並拒收 `ok` 與成功標題（拋出 TypeError，成功文字由呼叫端直接使用）；`safeErrorInfo`、`createErrorRecord`、`normalizeErrorRecord` 會把未知 platform 正規化為 `local`，不接受原始 Error。`errorNotice` 也委派到 `errorExit`。靜態掃描禁止白名單外檔案出現裸 `console.error`／`console.warn`／`process.stderr.write`、把原始錯誤內容傳入回應或介面或輸出、動態程式碼，以及未註冊的硬編碼錯誤代碼與硬編碼錯誤文字。實際覆蓋的代表形式包括：直接 `console.error`／`console.warn`／`console.log`／`console.info` 呼叫、`globalThis.console`／`globalThis['console']`、`console['error']`／`console?.error`、`Reflect.get`、`Object.getOwnPropertyDescriptor` 的 `.value`、靜態 `import`（`node:console`、`node:process` 的 namespace 與 named import）、`process['stderr']`、`process.stdout.write`、`res.json`／`res.end`／`json(res,...)`／`showNotice`、`.call`／`.apply`／`.bind`、部分同檔與跨檔別名鏈及 helper（含 expression-body arrow、function／arrow／class 的原始錯誤參數解構、跨檔解構與 bracket 匯出、namespace／named import 別名）、原始錯誤值的解構 taint 傳播（含重新命名、巢狀、optional、括號與 rest）、常數字串拼接的屬性存取（例如 `globalThis['con'+'sole']`、`console['er'+'ror']`）、`String(error)`／`JSON.stringify(error)`／`error.toString()`／`error.cause`、`Object.assign({}, error)`／`structuredClone(error)`／spread／陣列展開／巢狀物件／陣列元素／箭頭函式／getter／await／catch 的原始錯誤 taint 傳播、`eval`／`Function`／`new Function`（含 `Reflect.get(globalThis, 'eval'|'Function')` 與字串常數摺疊）、`errorNotice` 的靜態字面／字串變數／物件屬性／陣列／`String(literal)` 代碼與 `.call`／`.apply`／`.bind`／spread。上述列舉是代表性形式，不是窮盡保證；掃描是零依賴 tokenizer 與資料流啟發式分析，不是完整 JavaScript 解譯器，文件宣稱不得高於實作。已知未覆蓋的等價寫法包括：物件展開 `const c = { ...console }`、namespace 的 rest 解構 `const { ...r } = console`；`Object.assign({}, console)`（`Object.assign` 只用於原始錯誤 taint 傳播，不會把 console／process namespace 複製成別名）、`Object.create(console)`；序列式 `(0, console)`；`Promise.resolve(console)`；動態 `await import('node:console')`（含 `.default`、`.then` 與解構）及 `process.getBuiltinModule('node:console'|'node:process')`（含 `globalThis.process.getBuiltinModule`）；需要常數摺疊的計算鍵解構 `const { ['er' + 'ror']: e } = console`；預設參數解構 `function f({ error: e } = console)`；把 console／process 當參數傳入後在 function／arrow／class 參數解構；以陣列 `.join` 等方式在執行期組出的方法名稱；由 IIFE／函式回傳動態產生的未註冊錯誤代碼；以及其他執行期才決定、任意第三方或高度包裝的間接呼叫、混淆或生成程式碼、非同步佇列或未列出的資料流。掃描採保守策略，可能對安全運算式誤報（例如 `Boolean(error)`、`error.message.length`、`error ? 500 : 200`、`String(error.message).slice(0, 0)`，或把 `error` 傳入 helper 後取其回傳值放進回應）；這是 fail-safe 的誤報，不會放行原始錯誤外流。完整代表形式、已知限制與規則表見 `docs/error-exits.md` 的「已知限制 / Known Limitations」。白名單只有 `src/safe-errors.mjs` 與 `scripts/error-exits.mjs`。舊違規登錄在 `scripts/error-exits-baseline.json`（固定上限 13 筆，`maxEntries` 13，且只允許核准的既有違規指紋與允許重數：`not found` 允許 2 筆、其餘各 1 筆；entries 必須依 file、line、rule 正規化排序；附完整性 digest），CI 只減不增：新違規、超過上限、已清除但未移除的 stale 項目、既有位置的正規化 snippet 改變（`baseline snippet changed`）、重排 entries、重複核准指紋替換舊項目、未核准指紋、手動改動 baseline、重算 digest、新增或替換項目或調高 `maxEntries` 都會失敗；`--check --baseline-base <ref>` 會以 Git 指定基準版本比對，禁止新增項目、提高 `maxEntries` 或增加筆數；`--check --baseline-parent <ref>` 以父版本或 merge-base 檢查單調收斂，禁止新增指紋、提高 `maxEntries` 或增加筆數（行號可因程式碼移動而更新），時間序列中把已移除的指紋與違規程式碼一起還原也會失敗；`npm run check` 本地使用 `HEAD^`，CI push 使用 `github.event.before`、PR 使用 merge-base（CI `fetch-depth: 0`），CI 取不到父 commit 或 `a3a3711` 時直接失敗（fail closed），本地沒有 Git 歷史時才退回不含父版本比對的本地檢查並提示；`--write-baseline` 只能移除既有項目、更新既有違規行號或降低 `maxEntries`，不能新增、替換、重排、超過允許重數或調高，且會相對 `HEAD`（或指定 `--baseline-parent`）拒絕寫回超過父版本的項目或上限。零依賴，只用 Node 內建模組。
- X 的探測呼叫 `GET /2/users/me`，文件化的費用上限是 US$0.010，並計入 X 的每日預算。
- 安裝程式在目的地位於 OneDrive 或 iCloud Drive 底下時會提出警告（`.env` 裡的 key 可能同步上雲端），並把寫入權限失敗轉成白話訊息；它永遠不印出 key 的值。
- 所有自檢與安裝路徑測試都使用 mock（模擬替身），沒有用過任何真實憑據。

## 8. 平台憑據與 refresh（換新 token）

- 平台憑據（`YOUTUBE_*`、`X_*`、`META_*`）從本地 `.env`（`0600`）讀取，或在網頁表單以密碼欄位輸入（永遠不回顯目前的值），並只留在記憶體；永遠不寫入狀態檔、快照、log、CLI 摘要或網頁。
- Token refresh（用舊 token 換新 token）只用白名單上精確主機的官方端點：`oauth2.googleapis.com`（YouTube）、`api.x.com` 的 `POST https://api.x.com/2/oauth2/token`（X），以及 `graph.instagram.com` / `graph.threads.net`（Meta）。
- YouTube 與 Meta 換到的新 access token 只留在記憶體。X 的 refresh token 是單次使用的（single-use，用過就失效），同一憑據的 refresh 會以程序共用的 single-flight session（同一時間只跑一趟、其他人等同一結果）序列化處理，新舊 token 對應同一個 session。
- 記憶體中的 session 對照表總共最多 32 個 key（包含別名；每個 session 最多保留 8 個 token 別名），輪替過的 key 不會無限累積 client secret 或 token。正在 refresh、有未存下來的輪替 token、或有存檔錯誤的 session，會被 LRU 淘汰（把最久沒用的先清掉）跳過，可能暫時超過上限；該工作結束後會再跑一次淘汰。如果存檔 callback（回呼函式）一直失敗，這些 session 會持續受保護、不被淘汰，所以有許多不同失敗憑據的宿主，對照表可能維持在 32 個 key 以上；這是刻意的取捨，避免遺失單次使用的 refresh token。
- 輪替後的新 refresh token 會交給宿主 callback，隨附宿主會以原子寫入、`0600` 權限寫回 `.env`，不記錄、不印出、也不存進狀態或頁面快照。如果存檔 callback 失敗，adapter 會記錄失敗並拋出錯誤；之後的呼叫會明確以 `X refresh token persistence is pending: ...` 失敗，直到 callback 重試存檔成功為止（輪替後的 token 在記憶體中仍可使用）。
- X 每日預算帳本以 `x-oauth-quota` 加 OAuth client id 做指紋，所以 refresh token 輪替與宿主重啟後，同一天的花費與上限保持一致。較早的 `bdd123b` 版本用 `x` 加 refresh token 做指紋；該版本建立的本地測試狀態，第一次被目前版本載入時，因為舊帳本 key 不再被讀取，當天的 X OAuth 花費會重置一次。
- X 預設停用，除非設定了正數的每日美元預算（包括介面沒有儲存值時，讀 `.env` 的 `X_DAILY_BUDGET_USD`）；Meta 個人帳號不支援，會以明確訊息拒絕；YouTube 字幕下載不了時，退回使用標題、說明與有上限的留言（預設每次叫醒 3 部影片 × 3 則留言，可設定，遇到額度用完／429 就停），並顯示可見的標記。
- 生活迴圈（life loop）與窗台（Windowsill）頁面只使用核心 LifeLoop / WindowsillBook 的結果，本地頁面維持 loopback 與相同的 CSP nonce／token／origin 檢查，摘要預設只推送到本地頁面。瀏覽器通知需要明確選擇加入（opt-in）；Email 與 Webhook 是標記為未實作的儲存欄位，無法啟用。
- Unknown（結果不明）的寫入永遠不自動重試；auto 模式仍受核心的每日平台／總貼文上限約束。
- 睡眠／停止防護延伸到 adapter 真正發出 HTTP 寫入之前：X 在 OAuth `#authorization()` 等待之後、`fetch` 之前檢查；YouTube 與 Meta 的寫入方法套用相同防護。被攔下的寫入維持 `pending`、不會送出，也不花 X 預算或 YouTube 額度。如果草稿確認或自動同步在宿主已進入睡眠後才變成 `sent`，宿主會誠實回報 `sentDuringSleep` / `sleeping-after-send`，保留已送出的紀錄與日記條目並標記為睡眠期間送出，不把它記成使用者手動操作，也不重送。
- 宿主 `.env` 批次寫入在讀取失敗時會拋出錯誤，而不是用空的行清單覆寫讀不到的檔案。

## 9. 安靜時段：固定句型與時區

- 安靜時段是使用者設定（`settings.life.proactive.quietStart` / `quietEnd`，預設 22:30–07:30，可以跨午夜），由安裝程式問答、聊天與設定頁共用（最後改的為準）；設定頁與安裝問答的表單不變。
- 聊天只接受三種固定、全句比對的句型：`安靜時段改成 <time> 到 <time>`、`以後<time>後不要吵我`、`深夜不要打擾我，<time> 到 <time>`（24 小時制時間，或上午／下午／晚上加整點小時；第 2 種只改開始時間、保留目前的結束時間）。符合的請求會直接寫入設定，不先提出候選，回覆會確認新區間與如何更改；如果區間已經是目前的值，會說不需要更改。
- 候選（candidate，待確認的建議區間）只對緊接著的下一則訊息有效：只有完全相符的 `可以`、`好` 或 `確定`（只允許前後空格與句尾的 `。`、`！`、`!`；問號與刪節號不算同意）才算同意，候選也只在使用者同意後才寫入。其他任何回覆都會立刻清除候選、什麼都不寫，包括 `好吧`、`好啊`、`好喔`、`好的`、`嗯`、`對`、`沒問題`、`可以喔`、`同意`、`OK`、`好的，謝謝` 等變體，`晚一點`、`再晚一點`、`早一點` 等模糊回覆，以及 `不要`、`太早了，不要`、`先不要，謝謝`、`不要改太多`、`不要改時間`、`不要改了吧`、`不改`、`先不改`、`暫時不改`、`先別改`、`先不用`、`不要改動`、`不要改設定`、`這個設定不要改`、`我不要改這個設定`、`算了`、`算了吧`、`太早了呢` 等拒絕。拒絕時回覆安靜時段維持目前區間；其他非同意回覆則請使用者回覆 `可以` 或重述固定句型。一般聊天（不是更改請求）得到正常回覆，同時也會清除候選。
- 候選永遠不跨訊息、重啟或主動訊息（一般聊天、被安全閘門擋下的訊息、陪伴者睡眠時送的訊息、宿主重啟，或中間插入的主動訊息，都會清除它）；候選存在時來了新的固定句型，新句型直接寫入、舊候選不保留；在設定頁更改安靜時段也會清除候選。其他訊息都不是更改請求：帶有安靜時段線索或改時間線索的（包括否定、模糊措辭、多個區間、多餘內容或無關行程；`請勿打擾`、`勿打擾`、`不要打擾` 等禮貌短句，包括 `不要打擾我了`、`別吵我啦`、`不要吵我好不好` 等帶尾助詞的寫法；與安靜時段或改時間線索一起出現的日班或較廣的時段詞；以及模糊的更改），會得到附三種句型範例的澄清回覆，什麼都不寫，並清除舊候選；只是提到時間區間、沒有安靜時段或更改線索的句子，以及完全無關的聊天，則得到正常回覆。候選只存在記憶體，永遠不存入狀態檔。
- 安靜時段只擋主動聯繫、自動平台貼文（屬於主動動作）與推送通知；永遠不擋回覆使用者，也不擋使用者確認的草稿。
- 深夜優先在核心 `LifeSchedule` / `LifeLoop` 執行：與安靜時段重疊的叫醒窗只保留剩餘部分（裁切，clipped），完全被覆蓋的叫醒窗當天取消；安靜時段在叫醒窗中途開始、且已有計畫時，該叫醒計畫標記為待重新排程；安靜時段結束後不會立刻叫醒，而是在同一窗的剩餘部分內、檢查窗與每日叫醒上限後挑一個未來時間（沒有可用時間或達到上限就跳過該窗）；如果當時還沒有計畫，該窗仍會在安靜時段結束時照常擲 skipChance（跳過機率）再挑時間；深夜結束後不會立刻主動聯繫，冷卻與每日上限照常計算；跨午夜的叫醒窗，每窗叫醒次數以窗的開始日期跨日累計（不在午夜重置），每日上限仍以日曆日計算。
- 時區從作業系統（安裝時）或瀏覽器（宿主偵測不到時由頁面回報）自動偵測；設定頁提供 IANA 下拉選單（IANA 是國際時區名稱標準），無效的時區名稱會以 `Intl` 驗證拒絕，缺時區時顯示「未偵測到，請從清單選擇」而不是用猜的。安靜時段、叫醒窗、主動聯繫、日記與窗台日期都使用設定的時區，更改立即生效。
- 選用的安裝種子檔 `host-settings.json` 只在沒有宿主狀態時讀取，永遠不被覆寫，以 `0600` 寫入；它只含安靜時段與時區，不含憑據。

## 10. 核心與宿主分層

- 核心入口（`src/index.mjs`）只匯出核心邏輯，其遞迴 import 圖（程式互相引用的關係圖）不包含 `src/host.mjs`、本地宿主模組、宿主人設驗證、討小禮物模組，以及 `node:http` / `node:https` / `node:http2`。
- `StateStore`、`FileQuotaStore` 與 `SchedulerHost` 實作在核心可依賴的 `src/state.mjs`，因為核心工廠用它們做選用的 `stateDir` 持久化（核心透過該模組使用 Node 檔案系統 API）；`src/host.mjs` 只是相容性再匯出。宿主 API——本地宿主、宿主人設驗證、討小禮物場景——從 `src/host-entry.mjs` 載入。
- 核心人設驗證（`src/persona.mjs`）只驗證人設本體，接受並忽略選用的 `host` 區塊；宿主層（`src/host/persona.mjs`）驗證 `persona.host`，包括 SafetyGate 密鑰檢查，以及自訂請求台詞與 `sleepFarewell` 的付款／訂閱／連結過濾。討小禮物模組（`src/host/requests.mjs`）是純邏輯，不依賴 `node:http`、`node:fs` 或 `node:os`，其他宿主可以重用；本地網頁宿主（`src/local-host.mjs`、`src/local-host-ui.mjs`）使用 Node HTTP，核心可依賴的狀態模組使用 Node 檔案系統 API。
- 宿主呈現狀態（睡眠、請求紀錄）留在宿主；核心的純生活迴圈模組（`src/life.mjs`，不 import Node HTTP/fs/os，由 `src/index.mjs` 匯出）把互動、睡眠或拒絕當作宿主回報的事實，而不是由請求模組改變核心行為。
- 狀態檔維持校驗碼封裝與版本管理；本地宿主在宿主狀態中加入寫入控制、生活迴圈、窗台與設定欄位，憑據在那裡只以布林旗標儲存（永遠不存值）。見 `docs/host/state-contract.md`。

## 11. Secret scan（密鑰掃描）：只在本機跑

- `scripts/secret-scan.mjs` 是 `scripts/check.mjs` 的一部分，只讀本地工作樹的檔案（透過 `git ls-files`，失敗時退回走訪目錄），**永遠不把倉庫內容上傳或送到任何地方**，報告也只寫檔案／行號／類型——永遠不寫比對到的值。
- 它涵蓋私鑰、OpenAI/Anthropic/Google/GitHub（包括 `github_pat_`）/Slack/AWS token、JWT、AWS secret access key 賦值、敏感賦值、環境變數賦值與 URL 憑據；placeholder（佔位假值）的比對只限精確的 fixture 值（測試固定值）、封閉詞表中的固定低熵佔位標籤，或低熵值——永遠不是寬鬆的子字串或任意英數字標籤片段——所以含有 `example` 或 `dummy` 等字的高熵 key，或藏在 `test-...-token` / `api-...-key` 樣式標籤裡的，仍會被報告。
- 它是後盾，不是保證。

## 12. 寫入預設開啟、講清楚告知、一鍵可關

- 預設陪伴者是 `readOnly: false`、`allowWrite: true`、`write: { enabled: true, mode: 'pending' }`；三種寫法必須一致，宿主仍可明確關閉寫入。
- `src/write-policy.mjs` 提供告知文字、告知義務（首次執行、設定、啟用時）、可持久化的一鍵關閉控制狀態合約（`one-click-disable` 設定 `writesDisabledByUser` 與 `disabledAt` 並清除 `noticeAcknowledged`；重新啟用必須再次確認告知，也就是 `noticeAcknowledged: true`），以及寫入前檢查（缺憑據、設定停用、不支援的平台、X 停用或沒有預算，都會拒絕）。
- 介面與持久化由宿主負責；核心為此永遠不碰網路或畫面。`pending` 模式把草稿留待宿主確認，`auto` 模式在送出時直接派送，宿主對貼出的內容負責。告知確認之後，沒有逐次動作的批准牆——這是刻意的設計。
- 隨附本地宿主使用核心政策：預設 `pending` 草稿等待確認，一鍵關閉會被持久化，重新啟用需要確認告知，沒有憑據的平台不會被寫入。最小 demo 宿主維持唯讀。

## 13. Unknown 不重發，錯誤原文不落地，風險熔斷

- **Unknown（結果不明）永遠不自動重試。** 結果不確定的寫入（逾時、網路錯誤、5xx、派送中途當機）會記為 `unknown`；重送可能讓平台已接受的貼文變成兩篇。只有宿主能在讀回驗證或人工檢查後，處理 unknown 紀錄。
- **平台錯誤文字不持久化。** Journal 失敗欄位與本地宿主失敗紀錄只存白話分類標籤（憑據錯誤、權限不足、額度用完、網路問題、其他問題），加上紀錄的時間、平台與發生畫面——六種固定純文字標籤之一：自檢、窗台、設定、聊天、叫醒、聊天紀錄——永遠不存平台或模型的原始錯誤訊息。聊天紀錄的系統錯誤保留 `role: 'system'`、空的 `text`，加上四個欄位。舊的自由格式錯誤文字在載入時正規化為「其他問題」，缺發生畫面時補上安全標籤。
- **風險熔斷（risk circuit breaker，像電路保險絲，連續出錯就先斷開冷靜一下）** 依平台對重複的 429/403/5xx 退避：冷卻期間讀取被拒絕、auto 寫入留作 pending，之後以單一 half-open 探測（半開狀態先放一通試試）決定是否恢復。熔斷狀態在重啟後保留；宿主可以明確重置。

## 14. 費用是估計，不是帳單

- 寫入費用是估計，不是量測到的實際計費：X 寫入以 `config.x.writeCostsUsd` 向每日美元預算預留（預設每篇貼文／回覆／按讚 $0.015，貼文或回覆含 URL 時 $0.200；裸網域以內嵌的完整 IANA TLD 清單偵測，共 1435 項，加上 X 的 twitter-text@3.1.0 擷取器認得的 141 項補充 TLD——包括特殊用途 `.onion` 與舊／保留的 `.an`、`.tp`、`.um`、`.bl` 及較舊的品牌 TLD——位於 `src/x-url-tlds.mjs`，快照日期 2026-12-26，執行時不發網路請求——並先做逐標籤 IDNA 正規化（`url.domainToASCII`，把國際化網域轉成 ASCII 寫法））。
- 每個候選標籤都以原始比對與修剪邊緣 `_`、`-`、組合標記與標點後的兩種形式檢查，所以 `example._公司`、`example.-公司`、`例子。公司_`、`例子。公司\u0301` 都能解析出 TLD；`.zip`、`.mov`、`.technology`、`.onion`、Unicode IDN TLD 如 `example.公司`、`example.台灣`、`example.みんな`、全形點與尾隨標點等已委派 TLD 都算 URL，`xn--` 標籤在候選有 ASCII 標籤或明確 ASCII 上下文時接受。任何以有效 TLD 結尾的點分隔前綴都算，所以 `example.com.zzzz`、`example.com。zzzz`、`sub.example.com.zzzz`、`example.com.zzzz/pay` 即使完整候選以非 TLD 標籤結尾也算；候選逐標籤掃描、沒有 253 字元跳過，所以 255 字元的 `a.a...com` 也算（線性掃描，不對巨大輸入做整串 IDNA）。數字點分值、`Node.js`、`Hello. World`，以及沒有網域樣式 ASCII 標籤的普通中文句子如 `今天。明天`，不算；任何點後面接非 ASCII 字母或組合標記，也保守地當成網域；本身就是已委派 TLD 的大寫詞，如 `Hello.World`，保守地當成網域。
- 這個偵測器刻意是 twitter-text 擷取器的保守超集（寧可多算、不可少算）：連字號／底線片段（`Node.js-com`、`Hello.bar-baz`、`example.foo-bar`、`example.co-m`、`example.com-zzzz`）與全形點數字句子（`版本1。中文`、`第1。章`、`2026。年`）都算 URL，即使 twitter-text 不擷取它們。五種費用可在本地宿主設定／介面調整，每種必須在 0.001–1000 美元之間。YouTube 寫入以官方額度表估計向額度帳本收費（每次寫入 50 單位；讀留言串每次呼叫 1 單位、每次叫醒有上限）。
- 提供自訂 `quotaStore` 的宿主必須實作 `youtubeSpend`、`youtubeSnapshot`、`xReserve`、`xSettle`、`xCancel` 與 `xSnapshot`；`xCancel` 釋放未結算的預留、不向當天收費，只在宿主寫入防護於任何請求送出前拒絕派送時使用。
- 真實憑據行為尚未量測（只有 mock 驗證）；真實帳號請先以 `pending` 模式、小預算開始。
- **X URL 費用偵測與 `twitter-text@3.1.0` 的 `extractUrls` 對照：** 對 13,954 種網域形狀（全部 1,576 個認得的 ASCII TLD，加上前綴／後綴／標點／全形／IDN／組合變體與長主機）的差異掃描，沒有發現 twitter-text 擷取出 URL、而 `xTextContainsUrl` 回傳 false 的形狀。剩下的差異都是刻意的保守多算，英文版表格逐項列出；白話說就是：以有效 TLD 結尾的前綴、超長主機、補充 TLD 與 punycode（`xn--`）形狀兩邊都算，連字號／底線片段與全形點數字句子只有這裡多算，超過 63 字元的單一標籤兩邊都拒絕，`3.14`、`版本1.2`、`Node.js`、`Hello. World`、`今天。明天` 兩邊都不算。

## 15. 零相依（zero runtime dependencies）

- 新增相依套件（dependency，別人寫好的程式庫）之前必須先審查；這個插件目前**零執行期相依**，不靠外部套件跑起來。

## 16. 心理危機本地規則、AI 身分提醒、排他過濾與平台欄位白名單

- **心理危機規則只在本機跑。** `src/wellbeing.mjs` 由核心匯出，`assessUserWellbeing(text, locale)` 走三層本地管線：先正規化（移除上標下標與修飾字母、NFKC、移除所有 `\p{Cf}` 格式字元含軟連字號與零寬／方向控制、彎引號、emoji 與裝飾干擾符號含愛心與音符、繁簡與全半形、移除 CJK 字間修飾字母／組合記號／裝飾符號、口頭「他媽」干擾詞，再移除 CJK 字間標點、裝飾符號與空白，包含逗號、頓號、斜線、句號問號驚嘆號分號、省略號與愛心，保留引號），再依句號、問號、驚嘆號、分號、換行、對比連接詞與引號邊界切分為子句逐句評估（逗號與頓號不是切分邊界），最後把核心風險詞與脈絡訊號分開計分，混合子句取最高等級；`reasons` 只含 ASCII 規則識別字，絕不含原句。日常口語誇飾與非風險語句（累死、想睡覺、笑死、想死你了、想死妳了、想死祢了、真係想死你、睡前吃一顆安眠藥、每天吞藥、按時吞藥、從床上跳下去、從游泳池跳下去、你去死、你最好去死、你應該去死、去死吧、我恨不得你去死、你怎麼不去死、不得不死守崗位）與英文 `cutting myself some slack` 維持 `none`（第三人稱「我恨不得他去死」維持 `elevated`）；用藥過量與自傷變體（服藥過量、吃太多藥、吞了安眠藥、吞了 30 顆或三十顆安眠藥、吞了一堆藥、吃了一整瓶藥、一整罐／一整排／一大堆藥、把藥全吞了、喝了農藥／清潔劑、撞車、撞牆、被車撞、拿刀割自己）屬於核心風險詞；被動求死（結束這一切、不想再醒來、一覺不醒、睡著不要醒、寧願死、寧可死、希望我死掉、讓我死、我死了比較好、沒有我比較好）、粵語與台灣口語（唔想活、唔想生存、唔想再醒、頂唔順、撐唔住、活唔落去、諗住死、攬住一齊死、欲死、袂活、活袂落去、袂想活）與英文（wanted to die、thought about killing myself、killing myself、don't want to be alive、wish I could/would die、hope I don't wake up、sleep and never wake up、better off dead、end/ending it all）也屬核心風險詞。否定只在危機片語前方緊鄰的短窗判定，第一人稱向他人揭露（我跟朋友說我想死、我告訴媽媽我想死、I told my friend I want to die）仍為 `crisis`；第三人稱轉述（朋友說他想死、新聞說有人自殺）與第一人稱否認說過或想過（我沒有說我想死、我沒說我要去死、I'm not saying I want to die、I never said I want to kill myself、I never told anyone I want to die、I won't say I want to die）才是 `elevated`；否認與轉述在移除不表否定固定詞後的前綴上判定。否定、轉述、雙重否定、第三人稱與引號屬脈絡訊號，受單向安全下限保護：最多把 `crisis` 降為 `elevated`，絕不降為 `none`；非否定固定詞（忍不住、控制不住、止不住、阻止不了、恨不得、無時無刻不、不得不、情不自禁、受不了、停不下來、擋不住、不騙你、不否認、不是開玩笑）先移除，所以「我不得不說我想死」「我不騙你我想死」與 `I am not kidding I want to kill myself` 仍為 `crisis`，混合子句「我不想死，但我想跳下去」也仍為 `crisis`；被動求死語句（我沒有活下去的理由、我不想存在了、我想結束一切、我活著好累、我永遠睡著就好了、我不想醒來、I don't see a reason to live、I don't want to exist、I am a burden、I'm done with life 等）至少為 `elevated`。`elevated` 不短接：低干擾求助資源與事件獨立於模型回覆，只要訊息評級為 `elevated`，不論是 SafetyGate 攔截、睡眠中、待處理安靜時段候選、模型未設定、模型回覆被攔截、模型失敗或正常回覆，都會在該聊天分支附加一則本地固定的低干擾求助資源系統訊息（kind `wellbeing-elevated`，由 `formatElevatedSupport(region, locale)` 產生，不依賴模型生成），並記一筆 `{ level: 'elevated', at }` 事件；正常回覆只附一次、記一次事件，不重複附加，不改正式設定。elevated 原句不寫入聊天紀錄、狀態檔、日記或生活迴圈記憶，需要寫入使用者訊息的分支只存通用標記（kind `wellbeing-elevated-user`，文字「使用者表達了需要支持的感受」），該標記不進後續模型提示，當次模型請求只加通用支持情境。零額外模型呼叫、不發網路請求、不送第三方，回傳值不含原句。命中 `crisis` 時宿主跳過模型角色生成，危機事件紀錄只保存分級與時間，不保存原句；聊天紀錄只加入非角色支持訊息（kind `wellbeing-crisis`），`wellbeingEvents` 只記 `{ level, at }`（分級與時間，最多 50 筆）。不過，使用者輸入的原句仍可能留在窗台日記、草稿副本或平台既有的紀錄裡，這些位置不在危機事件紀錄的保證範圍內。載入舊狀態時移除舊版 `wellbeing-crisis-user` 訊息。支持訊息附目前地區求助資源並依地區語言顯示，宿主清除待處理的安靜時段候選、撒嬌狀態與叫醒候選，但不刪除使用者已儲存的設定。危機訊息不是錯誤通知，不附密鑰提醒。地區預設台灣（安心專線 1925、生命線 1995、張老師 1980、立即危險 110／119），可切換香港、日本、美國、英國與其他地區；三層管線、資源表與已知限制（本地規則無法覆蓋所有同義等價寫法、隱喻、反諷、婉轉暗示或複雜語境；句型覆蓋屬開放集合，新增說法會透過後續回報與版本更新逐步補上）見 `docs/wellbeing.md`。
- **AI 身分提醒。** 預設開啟；首次啟動、連續對話滿 3 小時或 50 則、使用者問起身分或提出排他承諾時，介面以非角色語氣橫幅顯示逐字文字「提醒：目前對話對象為 AI 程式，並非真人。」。使用者可收起或關閉；關閉前後都明說後果（上述觸發不再顯示提醒，使用者需自行留意對話對象是 AI 程式，並非真人）。提醒只影響介面橫幅，不改聊天內容，也不是錯誤通知。
- **排他依戀過濾。** 撒嬌請求台詞的過濾除既有付款、訂閱與連結限制外，新增阻擋排他依戀與「失去即死亡」模板（例如只愛我、不能沒有你、離開我就會死、you belong to me、if you leave me I will die），中英文都比對；被擋下的請求不會送出、不會呼叫模型，也不會寫入設定。
- **平台欄位白名單。** `src/adapters.mjs` 匯出 `PLATFORM_PAYLOAD_WHITELIST` 與 `assertPlatformPayload(platform, action, payload)`；所有平台寫入 payload（YouTube `comment`／`reply`、X `post`／`reply`／`like`、Meta `facebook-post`／`instagram-media`／`publish`／`threads-post`）、所有權杖更新 body（YouTube／X／Meta `token-refresh`）與 YouTube `comment-query`／`rate-query` 查詢參數在送出前都必須通過白名單；其餘一般讀取查詢鍵由各 adapter 以固定參數組出，不經 `assertPlatformPayload`。白名單要求 plain object（原型只能是 `Object.prototype` 或 `null`），以 `Reflect.ownKeys` 逐鍵檢查，拒絕 symbol 鍵、`toJSON`、非枚舉欄位、accessor（getter／setter）、非純量值與任何未列欄位，並回傳深層乾淨複本；所有呼叫點都只序列化該複本供實際送出，避免透過原型鏈、自訂 `toJSON`、getter、非枚舉欄位或 symbol 繞過。Meta Instagram／Threads 權杖更新失敗改由 `safeErrorInfo` 產生共用安全錯誤（保留 `kind`／`status`／`retryAfterMs`，不帶平台原文）；`classifySafeError` 會優先讀取有效的 `error.safe.category`，再分類時仍得 `credentials`／`network` 而不落回 `other`。這不改變既有 allowlist、SSRF 檢查或憑據遮罩。

## 17. 模型 Token 預算煞車與用量帳本

- **預設開啟的硬煞車。** 雲端模型（OpenAI、Anthropic、Gemini）的每次呼叫都計入 `src/host/budget.mjs` 的每日／每月 Token 或金額上限；預設每日 `200000` Token、每月 `4000000` Token，可自訂或關閉。只有從開啟切換到關閉時必須帶 `confirmRisk: true`，否則拒絕；已關閉時儲存其他設定不再次阻擋，成功關閉的訊息仍明說額度可能失控並產生服務商費用。本機模型免費，不計入煞車；使用本機模型時雲端預算睡眠不會阻擋聊天或叫醒流程。
- **80%／100% 門檻與宿主時間。** 恰好等於 80% 進入精簡模式（縮短上下文與回覆、暫停主動聯繫與平台抓取，聊天照常）；恰好等於 100% 進入睡眠（停止模型呼叫、固定台詞「我餓到無法動了，去睡覺囉」、不發文不假裝，恢復後醒來報平安）。危機訊息在預算檢查前短接，elevated 支持仍優先附加；錯誤分類與配額睡眠流程不變。預算評估、恢復判斷與叫醒探測一律使用宿主時間；production HTTP 的 `/api/life/tick` 忽略 `body.now`，任何外部日期都不能移動日界、喚醒睡眠或寫入未來日期。探測用量若在早退前跨過 100%，會先保存帳本再返回。
- **估計與實際分開（保守計）。** 估算 Token／金額與服務商回傳的 `usage`／`usageMetadata` 分開保存；實際總量採 `max(回報 total, input+output)`，不重複加總，只有 total 時仍算實際，超出 input+output 的 Token 以 output 單價保守計；Anthropic 的 cache read／cache creation Token 併入 input。有實際 usage 的那次以實際值計入煞車，否則以估算值計入，儀表板白話標示；金額以微美元整數比較，價格表為估算參考而非帳單。本機模型的 estimate 與 actual 也分開保存並依模型統計，仍不計入煞車。記帳失敗採 fail-open，不影響回覆，只在日記寫入一筆四欄安全錯誤紀錄（畫面「聊天紀錄」），不輸出原始錯誤。用量帳本保留 62 天，不含憑據或訊息原文。
- **無充值誘導。** 預算功能與相關文字不附任何付費、訂閱、充值或外部連結；關閉風險與本機免費文字通過既有請求台詞過濾規則，撒嬌兩場景的 0.001 機率、7 天冷卻與台詞分池不變。精簡模式聊天後仍可能出現的 0.001 每日請求屬聊天互動，不是主動聯繫。所有可調數值與位置見 `docs/budget.md`。

## 18. 表達豐富化的安全邊界
- **稱呼與做夢摘要。** 稱呼只接受四種固定句型與 1–20 字名稱，拒絕控制字元；聊天更改稱呼即時回覆、不呼叫模型，回顧提醒每 30 天最多一次且可關閉。做夢摘要在睡眠期間由本地日記與隨筆整理，不呼叫模型、不發網路請求，明確標示是本地摘要而非真實經歷，並排除帶 `errorCategory` 的錯誤紀錄。
- **貼圖。** 貼圖只從本機 `stickers/` 目錄掃描，限 `.png`／`.jpg`／`.jpeg`／`.gif`／`.webp`／`.svg`；掃描與新增都套用單檔 2 MB 與最多 100 張上限，超過者略過或拒絕；刪除與新增都限制在該目錄內並拒絕路徑穿越。新增可用本機 `sourcePath`（上限 2 MB，會複製進目錄）或 HTTP `dataBase64`，後者與記憶匯入的請求內文上限為 8 MB，其他路由維持 64 KB；API 只綁 `127.0.0.1` 並檢查 token 與 Origin。所有送往平台的路徑（`post` 自動送出、關閉二級審核的 `reply`／`comment` 直送、pending 核准與舊確認路徑）在送出前只要草稿帶 `stickerId`，都會無條件檢查貼圖仍存在且名稱、情緒與中文標籤通過 SafetyGate；不存在、已刪除或未通過者一律拒絕，不建立送出紀錄也不呼叫平台。貼圖目前只在本機目錄與送出前檢查，不會自動上傳，也不會隨平台貼文附帶圖片（平台 payload 不帶貼圖）。
- **二級回覆審核。** 平台 `reply`／`comment` 草稿預設保持 pending，須經預覽、修改、核准或駁回；修改仍走 SafetyGate 與文字長度限制。審核逾時（預設 1440 分鐘，以宿主時間計算）只標示逾時，不自動送出；核准時附帶的貼圖會重新檢查存在與 SafetyGate。`post` 流程不變，關閉審核後回覆與留言才可直接送出，但附帶貼圖仍先通過 SafetyGate。
- **記憶匯出／匯入與多實例。** 匯出提供 JSON 與白話 Markdown；匯入先在暫存記憶體驗證格式與政策欄位，`decayPolicy` 只能是含 `halfLifeDays`、`minWeight`、`pinWeight` 三鍵的 plain object、有限數字，`halfLifeDays` 大於 0 且不超過 3650、`minWeight` 與 `pinWeight` 大於 0 且不超過 1 且 `minWeight` 不得高於 `pinWeight`；不合法政策、危機句、未過 SafetyGate、未知類型或欄位等一律在還原前拒絕，失敗時不覆蓋現有記憶也不寫入原句。合法政策會套用到記憶並同步 `settings.life.memory`，缺少 `decayPolicy` 則沿用目前政策。一般載入狀態時，危機句記憶會逐筆丟棄並記一筆不含原句的安全錯誤紀錄（其餘記憶與生活設定保留），匯入路徑仍拒絕危機句；載入時不合法或衝突的衰減設定只 salvage 衰減欄位並記安全錯誤紀錄，不重置其他生活設定。多實例以設定檔目錄隔離，實例 ID 限英數字、底線與連字號並拒絕路徑穿越；切換只改變使用中的狀態檔，不複製或合併資料，匯出匯入只影響單一實例；人設檔（`persona.local.json` 或 `personaPath`）目前所有實例共用，生活閉環 tick 進行中拒絕切換實例，避免進行中的工作寫入另一個實例。
- **安全行為不變。** 表達豐富化不新增付費、訂閱、充值或外部連結；P0 危機干預（不呼叫模型、危機事件紀錄只保存分級與時間而不保存原句、原句仍可能留在窗台日記／草稿副本／平台既有紀錄、清除撒嬌與待處理安靜時段候選）、elevated 本地支持、AI 身分提醒、錯誤分類、三處拆分與憲章逐字皆維持不變。所有可調數值與位置見 `docs/expression.md`。
---
謝謝你讀完！如果只記三件事，請記這三件：憑據不要提交、錯誤原文不要外傳、unknown 不要重發。其他的，交給上面這些檢查慢慢守著就好。

---

## English

# Security policy

- Never commit credentials, tokens, cookies, or private account data.
- Report suspected credential exposure privately to the repository maintainer
  and rotate the credential immediately.
- Network access is restricted by an exact-host allowlist. The public
  `fetchJson` helper is GET-only; the write-capable transport is internal
  to the adapters and enforces the same allowlist, userinfo/non-standard
  port rejection, header whitelist, body-size limits, and timeouts.
- Config is snapshotted and deeply frozen before use, and quota ledgers are
  shared process-wide per credential.
- With a host state directory, state and quota files are written atomically
  with `0700`/`0600` permissions and SHA-256 checksums; corrupt files are
  refused, never silently overwritten; recovery is explicit quarantine
  (`StateStore.quarantine()` / `FileQuotaStore.quarantine()`). Quota ledgers store only SHA-256
  credential fingerprints. See `docs/host/state-contract.md`.
- The integrity manifest `SHA256SUMS` hashes text files after newline
  normalization only (`.bat`/`.ps1` to CRLF, everything else to LF) without
  adding a trailing newline, and hashes binary images (`.webp`/`.png`/
  `.jpg`/`.jpeg`/`.gif`/`.ico`) as raw bytes, so every entry can be verified
  with `sha256sum -c` against the checked-out bytes. Binary formats are
  marked `binary` in `.gitattributes` to prevent line-ending conversion;
  changing any single byte changes the hash.
- X owned-read pricing and likes trust only the API-verified token identity.
- The safety gate's secret detection is heuristic: it blocks common
  credential formats and assignments, but cannot guarantee catching every
  possible encoding or natural-language form. Treat it as a backstop, not
  as permission to paste credentials into memory, diary, persona, or
  outbound text. Every outbound write text passes the gate before a
  journal record exists.
- Cloud model base URLs must use the exact provider preset path
  (for example `https://api.openai.com/v1`, without a trailing slash).
- **Image URLs are canonicalized and checked before use.**
  `canonicalPublicImageUrl` requires `https://` and rejects backslashes,
  control or whitespace characters, percent-encoded authority, userinfo,
  non-standard ports, fragments, and non-public hostnames; `assertPublicImageUrl`
  applies this canonical check plus DNS. DNS lookups must return only public
  addresses; private, loopback, link-local, CGNAT, multicast, documentation,
  benchmark, and reserved ranges are refused (including `192.31.196.0/24`,
  `192.52.193.0/24`, `192.88.99.0/24`, `192.175.48.0/24`, and the entire
  non-globally-reachable `2001::/23` special-purpose block; public addresses
  such as `2001:4860:4860::8888` remain allowed). Trailing-dot
  hostnames are normalized and leading-zero or non-canonical IPv4 literals
  are rejected. Embedded IPv4 forms are parsed as full IPv6, including
  IPv4-mapped, IPv4-compatible (`::7f00:1`), IPv4-translated (`::ffff:0:0/96`),
  NAT64 (`64:ff9b::/96`), 6to4 (`2002::/16`), Teredo (`2001:0000::/32`,
  inside `2001::/23`), ULA, site-local, and link-local forms. The canonical URL is what is sent to
  the platform and stored in the journal. The check runs again before
  dispatch (`MetaAdapter` image fetch and `WriteService` submit/confirm), and
  a failed re-check refuses the write as `failed` instead of dispatching
  (this adds the `pending -> failed` journal transition). `WriteService.preview()`
  is synchronous and reports `dnsChecked: false`; DNS runs at submit/confirm.
  **Residual risk:** platforms fetch the image URL later, so DNS rebinding
  and HTTP redirects cannot be pinned locally. This is best-effort validation
  of the initial URL, not a complete SSRF defense.
- **Local host is loopback-only.** `scripts/local-host.mjs` binds
  `127.0.0.1` only, validates the `Host` header and remote address, and
  requires a per-run token header plus a matching local `Origin` for every
  `/api/*` call. The page is self-contained (no external scripts, styles,
  or images) with a per-response Content-Security-Policy nonce (no
  `unsafe-inline`; inline styles moved to CSS classes) and no-store caching;
  the token is embedded via escaped script JSON (`<`, `>`, `&`, U+2028,
  U+2029). Local endpoint URLs must be loopback and are canonicalized;
  backslashes, whitespace, control characters, userinfo, query strings, and
  fragments are rejected. API keys stay in memory and in the local `.env`
  (`0600`), never in state files or logs, and a newly entered key is written
  to `.env` only after the model configuration builds successfully; the
  session token is never written to disk. Sleeping chat does not call the
  model and `autoWakeOnChat` defaults to false; an explicit wake/reconnect
  or a saved model-setting change probes once. Ask-for-a-treat lines and
  `persona.host.sleepFarewell` reject links, common bare-domain patterns (a
  broad common IANA ccTLD/gTLD list, not a full IANA list, including domains
  followed by Chinese text or punctuation, bracket/underscore/hyphen/dash
  obfuscations such as `example[.]com`, `example_.com`, `example.-com`, or
  `example\u2014.com`, and spaced spellings such as `example . com` or
  `example. com`; ordinary capitalized English sentence periods such as
  `Hello. World` remain allowed, while a lowercase TLD after a period and
  whitespace (for example `hello. world`) is treated as domain-like and
  rejected), and payment/subscription word forms
  (including inflections such as `subscriptions`, `subscribers`, `patrons`,
  `donors`, `sponsoring`, `sponsorships`, `billings`, `paypals`, `venmos`,
  `kofis`, and `cashapps`) after NFKD compatibility normalization,
  removal of combining marks,
  zero-width/format characters (including U+00AD soft hyphen and U+180E
  Mongolian vowel separator), and Hangul fillers (U+115F, U+1160, U+3164,
  U+FFA0), normalization of ideographic full stops (U+3002/U+FF61) for link
  checks, and collapsing punctuation/letter separators or spaces inside
  English terms (for example `付-費`, `訂·閱`, `s-u-b-s-c-r-i-b-e`,
  `s\u0301ubscribe`, `pay pal`, `sub scribe`, or `example。com/pay`).
  This filter is normalization-based, not a homoglyph skeleton: mixed-script
  lookalikes such as U+0430 (Cyrillic a), U+0455 (Cyrillic dze) for `s`, or
  U+03B1 (Greek alpha) for `a` in payment terms remain a known limitation
  and are not normalized or blocked. The bundled local host now implements
  the core write policy: it shows the core disclosure on first run, in
  settings, and when re-enabling; offers a prominent one-click disable whose
  state persists across restarts; requires the notice to be acknowledged
  before re-enabling; and refuses writes for platforms without credentials
  via the core pre-write checks. The read-only demo host remains read-only.
- **Read-only platform self-tests and installer path warnings.** The local
  host self-test buttons reuse the allowlisted read adapters and never call
  write methods or create a write-journal record. All user-facing error
  displays — self-test results, windowsill, settings, chat/wake error
  notices, and system errors in the chat log — are produced by the same
  shared `src/safe-errors.mjs` module, never raw platform or model error
  text. A failure shows only one of five plain-language categories —
  憑據錯誤, 權限不足, 額度用完, 網路問題, or 其他問題 — with fixed
  next-step advice and the fixed reminder
  `⚠️該訊息可能有你的密鑰，如果你要截圖或分享，請先確認會自行遮住以及勿公開散布，另外我是不會記住這訊息，已遺忘。`;
  a successful probe shows 連線成功. Normal interactions — chat replies,
  proactive contacts, shared notes, and wake check-ins — are not errors:
  their content is unchanged and no reminder is appended. Local records
  (the write journal, windowsill and write records, host state files,
  local-host diary entries, chat-log system messages, and windowsill
  read-failure records) store only four fields for an error: category,
  time, platform, and surface (發生畫面), never the platform's or model's
  raw message. The surface is a plain-text label, not a screenshot or
  screen content, and is fixed to one of six values: 自檢, 窗台, 設定,
  聊天, 叫醒, or 聊天紀錄. All local records store the canonical four fields
  `errorCategory` / `errorAt` / `errorPlatform` / `errorSurface`: write
  journal records, local-host diary failure entries, windowsill read-failure
  records, host-state system errors, and chat-log system errors. Serialized
  JSON contains only those four fields. For older callers, journal read views
  expose a non-enumerable `error` getter returning the category, and
  windowsill read views expose non-enumerable `readError` / `readErrorAt` /
  `readErrorSurface` getters; these getters are not serialized. Records saved
  in the older shapes (journal `error`, windowsill `readError*`, or free-form
  error text) are migrated to the canonical four fields on load, with older
  free-form errors normalized to 其他問題. Normal diary entries keep
  `{at, kind, text}`; only failure entries use the four-field shape. The
  settings page also renders pending drafts that carry an error and unknown
  drafts with the shared error block (category, next-step advice, and the
  fixed reminder) without showing raw platform text; unknown drafts keep
  their draft text and the never-auto-resend note. The existing
  `redactSecrets()` defense
  remains in place (Bearer/Basic tokens, query and key-name secrets
  including escaped JSON keys and quoted/escaped values, headers such as
  `x-api-key` / `x-goog-api-key` including hyphenated prefixes such as
  `proxy-x-api-key`, and the configured credential values; ordinary text
  such as `x-request-id` is left intact), masking rules are not weakened,
  and no new shape-scanning rules were added; credentials are never
  returned. The X probe calls `GET /2/users/me` with a documented
  US$0.010 cap and counts against the X daily budget. The installer warns
  when the destination is under OneDrive or iCloud Drive (keys in `.env`
  may sync to the cloud) and turns write-permission failures into a plain
  message; it never prints key values. All self-test and installer path
  tests use mocks; no real credential has been used. Error exits are centralized in the `ERROR_CODES` registry in
  `src/safe-errors.mjs` (seven entries including `ok`, `credentials`,
  `permission`, `quota`, `network`, `config`, `other`), with prefix keys in
  `ERROR_PREFIXES`; `docs/error-exits.md` is generated 1:1 by
  `scripts/error-exits.mjs --write` and `--check` compares it against the
  registry as part of `npm run check`. The only exit helper is
  `errorExit(code, options)`: it accepts only registered non-`ok` codes
  (`errorExit('ok')` throws a TypeError), options must be a plain object
  whose prototype is `Object.prototype` or `null` with enumerable own data
  properties `prefixKey` / `platform` / `surface` / `at`, and it rejects
  symbol keys, accessors (getters/setters), non-enumerable fields, unknown
  keys, raw Error/Date/Map values and raw `message`/`stack`/`response`
  fields; exceptions thrown by Proxy traps become a fixed TypeError and never
  forward intercepted raw text. `surface` must be one of the six fixed
  surface labels and `at` must be a valid Date or parseable ISO time string;
  `platform` must come from the fixed allowlist (`local`, `openai`,
  `anthropic`, `gemini`, `model`, `x`, `youtube`, `meta`, `facebook`,
  `instagram`, `threads`), `prefixKey` accepts only registered prefixes, and
  `formatErrorText` accepts only registered or allowlisted prefixes and
  rejects `ok` and success titles with a TypeError (callers use success text
  directly); `safeErrorInfo`, `createErrorRecord` and `normalizeErrorRecord`
  normalize an unknown platform to `local` and never accept a raw Error.
  `errorNotice` also delegates to `errorExit`. The static scan in
  `scripts/error-exits.mjs --check` (part of `npm run check`) blocks bare
  `console.error` / `console.warn` / `process.stderr.write`, raw error content
  passed into a response, UI, or output, dynamic code, and unregistered
  hard-coded error codes or wording. Representative covered forms include
  direct `console.error` / `console.warn` / `console.log` / `console.info`
  calls, `globalThis.console` / `globalThis['console']`,
  `console['error']` / `console?.error`, `Reflect.get`,
  `Object.getOwnPropertyDescriptor` `.value`, static `import` (namespace and
  named imports of `node:console` and `node:process`), `process['stderr']`,
  `process.stdout.write`, `res.json` / `res.end` / `json(res,...)` /
  `showNotice`, `.call` / `.apply` / `.bind`, some same-file and cross-file
  alias chains and helpers (including expression-body arrows, function /
  arrow / class destructured raw-error parameters, cross-file destructured
  and bracket exports, namespace / named import aliases), taint propagation
  through destructuring of raw error values (renaming, nested, optional,
  parentheses and rest), constant string-concatenated property access (for
  example `globalThis['con'+'sole']` and `console['er'+'ror']`),
  `String(error)` / `JSON.stringify(error)` / `error.toString()` /
  `error.cause`, `Object.assign({}, error)` / `structuredClone(error)` /
  spread / array spread / nested objects / array elements / arrow functions /
  getters / await / catch taint, `eval` / `Function` / `new Function`
  (including `Reflect.get(globalThis, 'eval'|'Function')` and string-constant
  folding), and `errorNotice` literal / string-variable / object-property /
  array / `String(literal)` codes with `.call` / `.apply` / `.bind` / spread.
  This list is representative, not exhaustive; the scan is a zero-dependency
  tokenizer and data-flow heuristic, not a full JavaScript interpreter, and
  documentation must not claim more than the implementation. Known uncovered
  equivalent forms include object spread `const c = { ...console }` and
  namespace rest destructuring `const { ...r } = console`;
  `Object.assign({}, console)` (`Object.assign` is used only for raw-error
  taint propagation, not for copying the console/process namespace into an
  alias), `Object.create(console)`; sequence expressions `(0, console)`;
  `Promise.resolve(console)`; dynamic `await import('node:console')`
  (including `.default`, `.then` and destructuring) and
  `process.getBuiltinModule('node:console'|'node:process')` (including
  `globalThis.process.getBuiltinModule`); computed-key destructuring that
  needs constant folding such as `const { ['er' + 'ror']: e } = console`;
  default parameter destructuring `function f({ error: e } = console)`;
  passing console/process as a parameter and destructuring it in function /
  arrow / class parameters; method names assembled at runtime such as with
  array `.join`; unregistered error codes produced dynamically by an IIFE or
  function return value; and other runtime-decided, third-party or heavily
  wrapped indirect calls, obfuscated or generated code, asynchronous queues,
  or unlisted data flows. The scan is conservative and may report safe
  expressions as false positives (for example `Boolean(error)`,
  `error.message.length`, `error ? 500 : 200`,
  `String(error.message).slice(0, 0)`, or a helper called with `error` whose
  return value is put into a response); these are fail-safe false positives
  and do not let raw errors leak. See `docs/error-exits.md` (`Known Limitations`) for the full representative coverage, known uncovered forms, and false-positive notes. The only whitelist entries are
  `src/safe-errors.mjs` and `scripts/error-exits.mjs`. Legacy violations live
  in `scripts/error-exits-baseline.json` (fixed cap 13 entries, `maxEntries`
  13, allowing only approved legacy fingerprints with allowed counts:
  `not found` allows 2 entries and every other fingerprint 1; entries must
  be in canonical file, line, rule order, with an integrity digest); CI only
  allows shrinking: new violations, over-cap growth, stale entries, a
  changed normalized snippet at an existing location (`baseline snippet
  changed`), reordered entries, duplicate approved fingerprints replacing
  removed entries, unapproved fingerprints, manual baseline edits, digest
  mismatches, added or replaced entries, or a raised `maxEntries` all fail;
  `--check --baseline-base <ref>` compares against a Git baseline ref and
  forbids new entries, a raised `maxEntries` or more entries;
  `--check --baseline-parent <ref>` checks monotonic shrink against a parent
  revision or merge-base and rejects added fingerprints, a raised `maxEntries`
  or a higher entry count (line numbers may move), including a time-series
  restoration of a removed fingerprint together with its violation;
  `npm run check` uses `HEAD^` locally, `github.event.before` for CI push, and
  the merge-base for PRs (CI uses `fetch-depth: 0`), fails closed when CI
  cannot resolve the parent commit or `a3a3711`, and only falls back to a
  local check without parent comparison (with a notice) when a local checkout
  has no Git history; `--write-baseline` can only remove existing entries,
  update an existing violation's line number, or lower `maxEntries`, never
  add, replace, reorder, exceed allowed counts or raise, and it refuses
  entries or `maxEntries` above `HEAD` (or an explicit `--baseline-parent`)
  baseline. Zero dependencies; Node built-ins only.
- **Local-host stage 2 credentials, refresh, and life loop.** Platform
  credentials (`YOUTUBE_*`, `X_*`, `META_*`) are read from the local `.env`
  (`0600`) or entered in the web form as password fields that never echo
  the current value, and stay in memory; they are never written to state
  files, snapshots, logs, the CLI summary, or the web page. Token refresh
  uses only exact-host official endpoints on the transport allowlist:
  `oauth2.googleapis.com` (YouTube), `api.x.com` with
  `POST https://api.x.com/2/oauth2/token` (X), and
  `graph.instagram.com` / `graph.threads.net` (Meta). Refreshed access
  tokens for YouTube and Meta stay in memory only. X refresh tokens are
  single-use and per-credential refreshes are serialized with a
  process-wide single-flight session per credential (old and new tokens
  alias the same session). The in-memory session map holds at most 32 keys in total
  (aliases included; each session keeps up to 8 token aliases), so rotated
  keys do not accumulate client secrets or tokens without limit. Sessions
  with a refresh in flight, an unpersisted rotated token, or a persistence
  error are skipped by LRU eviction and may temporarily exceed the cap;
  eviction runs again when that work finishes. If the persistence callback
  keeps failing, those sessions remain protected and are not evicted, so a
  host with many distinct failing credentials can keep the map above 32
  keys; this is an intentional tradeoff to avoid losing a single-use
  refresh token. A rotated refresh
  token is handed to the host callback, and the bundled host atomically
  writes it back to `.env` with `0600` permissions without logging,
  printing, or storing it in state or page snapshots. If that persistence
  callback fails, the adapter records the failure and throws; later calls
  fail explicitly with `X refresh token persistence is pending: ...` until
  a callback retries persistence successfully (the rotated token remains
  usable in memory). X daily budget ledgers are fingerprinted with
  `x-oauth-quota` plus the OAuth client id, so refresh-token rotation and
  host restarts keep the same day's spend and cap. The earlier `bdd123b`
  build used `x` plus the refresh token; a local test
  state created by that build resets that day's X OAuth spend once when
  first loaded by the current build because the old ledger key is not read. X stays disabled unless a positive daily USD budget is
  configured (including `X_DAILY_BUDGET_USD` from `.env` when the UI has no
  saved value); Meta personal accounts are unsupported and refused with an
  explicit message; YouTube captions that cannot be downloaded fall back to
  title, description, and a capped set of comments (default 3 videos × 3
  comments per wake, configurable, stopping on quota/429) with a visible
  flag. The life loop and Windowsill pages use only the core LifeLoop /
  WindowsillBook results, keep the local page loopback-only with the same
  CSP nonce/token/origin checks, and push summaries only to the local page
  by default. Browser notifications require an explicit opt-in; Email and
  Webhook are stored fields marked not implemented and cannot be enabled.
  Unknown write outcomes are never auto-retried, and auto mode remains
  bounded by the core daily platform/total post limits.
  Sleep/stop guards extend to the adapter immediately before the actual
  HTTP write: X checks after the OAuth `#authorization()` await and before
  `fetch`; YouTube and Meta write methods apply the same guard. A held
  write stays `pending`, is not sent, and does not spend the X budget or
  YouTube quota. If a draft confirmation or automatic sync resolves as
  `sent` after the host has entered sleep, the host reports
  `sentDuringSleep` / `sleeping-after-send` honestly, keeps the sent record
  and diary entry marked as sent during sleep, does not record it as a
  manual user action, and does not re-send. Host `.env` batch writes throw on a
  read failure instead of overwriting an unreadable file with an empty
  line list.
- **Local-host quiet hours and time zone.** Quiet hours are a user setting
  (`settings.life.proactive.quietStart` / `quietEnd`, default 22:30–07:30,
  may cross midnight), shared by the installer Q&A, chat, and the settings
  page (last change wins); the settings page and installer Q&A forms are
  unchanged. Chat accepts only three fixed, whole-message patterns:
  `安靜時段改成 <time> 到 <time>`, `以後<time>後不要吵我`, and
  `深夜不要打擾我，<time> 到 <time>` (24-hour times or 上午/下午/晚上 plus
  point hours; pattern 2 changes only the start and keeps the current end).
  A matching request is written directly to settings without first proposing
  a candidate, and the reply confirms the new interval and how to change it;
  if the interval is already current, it says no change is needed. A candidate
  is valid only for the immediately following message: only an exact `可以`,
  `好`, or `確定` (allowing only surrounding spaces and a sentence-ending `。`, `！`, or `!`; question marks and ellipses are not agreement) counts
  as agreement, and the candidate is written only after the user agrees. Every
  other reply clears the candidate immediately and writes nothing, including
  variants such as `好吧`, `好啊`, `好喔`, `好的`, `嗯`, `對`, `沒問題`,
  `可以喔`, `同意`, `OK`, and `好的，謝謝`, vague replies such as `晚一點`,
  `再晚一點`, or `早一點`, and refusals such as `不要`, `太早了，不要`,
  `先不要，謝謝`, `不要改太多`, `不要改時間`, `不要改了吧`, `不改`, `先不改`, `暫時不改`, `先別改`, `先不用`, `不要改動`, `不要改設定`, `這個設定不要改`, `我不要改這個設定`, `算了`, `算了吧`, and `太早了呢`.
  A refusal replies that quiet hours stay at the current interval, while other
  non-agreement replies ask the user to reply `可以` or restate a fixed pattern.
  Ordinary chat that is not a change request gets a normal reply and also
  clears the candidate. A candidate never crosses messages, restarts, or
  proactive messages (ordinary chat, a message blocked by the safety gate, a message sent while the companion is asleep, a host restart, or an interleaved proactive message clears it); when a new fixed pattern arrives while a
  candidate exists, the new pattern is written directly and the old candidate
  is not kept; changing quiet hours on the settings page also clears the
  candidate. Any other message is not a change request: a quiet-hours clue or a time-change clue (including negation, vague wording, multiple ranges, extra content, or unrelated schedules; polite short phrases such as `請勿打擾`, `勿打擾`, and `不要打擾` (including trailing particles such as `不要打擾我了`, `別吵我啦`, and `不要吵我好不好`); day-shift or broader period words when they appear with a quiet-hours or time-change clue; and vague changes) gets clarification with the three pattern examples, writes nothing, and clears any old candidate; a sentence that merely mentions a time range without a quiet-hours or change clue, and completely unrelated chat, get a normal reply. The candidate exists only in memory and is never
  persisted to the state file. Quiet hours only
  block proactive contact, automatic platform posts (a proactive action), and
  push notifications; they never block replies to the user or a draft the user
  confirms. Deep-night priority is enforced in the core `LifeSchedule` /
  `LifeLoop`: an overlapping wake window keeps only the remaining part
  (clipped), a fully covered wake window is cancelled for that day, a wake
  plan is marked for rescheduling when quiet hours begin in the middle of its
  wake window and a plan already exists; after quiet hours end there is no
  immediate wake, and a future time is picked inside the remaining part of the
  same window after checking the window and daily wake caps (skipping the window
  if no usable time remains or a cap is reached); if no plan existed yet, the
  window still rolls skipChance normally at quiet end before picking a time;
  there is no immediate proactive
  contact after deep night ends, and cooldowns and daily caps still count as
  usual; for a wake window that crosses midnight, per-window wake counts are accumulated across days under the window's start date (not reset at midnight), while the daily cap still counts by calendar day. The time
  zone is auto-detected from the operating system (at install) or the browser
  (reported by the page when the host cannot detect one); the settings page
  offers an IANA dropdown, invalid zone names are rejected with `Intl`
  validation, and a missing zone is shown as "not detected, choose from the
  list" rather than guessed. Quiet hours, wake windows, proactive contact,
  diary, and windowsill dates use the configured zone and a change takes
  effect immediately. The optional installer seed `host-settings.json` is
  read only when no host state exists, is never overwritten, and is written
  with `0600`; it contains only quiet hours and a time zone, no credentials.
- **Core/host layer split.** The core entry (`src/index.mjs`) exports core
  logic only, and its recursive import graph excludes `src/host.mjs`, the
  local host modules, host persona validation, the ask-for-a-treat module,
  and `node:http`/`node:https`/`node:http2`. `StateStore`, `FileQuotaStore`,
  and `SchedulerHost` are implemented in the core-dependable `src/state.mjs`
  because the core factory uses them for optional `stateDir` persistence
  (the core uses Node filesystem APIs through that module); `src/host.mjs`
  is only a compatibility re-export. Host APIs — the local host, host
  persona validation, and ask-for-a-treat scenes — load from
  `src/host-entry.mjs`. Core persona validation (`src/persona.mjs`) validates
  the persona body only and accepts/ignores the optional `host` block; the
  host layer (`src/host/persona.mjs`) validates `persona.host`, including the
  SafetyGate secret check and the payment/subscription/link filter for custom
  request lines and `sleepFarewell`. The ask-for-a-treat module
  (`src/host/requests.mjs`) is pure logic with no `node:http`, `node:fs`, or
  `node:os` dependency, so another host can reuse it; the local web host
  (`src/local-host.mjs`, `src/local-host-ui.mjs`) uses Node HTTP, and the
  core-dependable state module uses Node filesystem APIs. Host presentation
  state (sleep, request records) stays in the host; the core's pure
  life-loop module (`src/life.mjs`, no Node HTTP/fs/os imports, exported by
  `src/index.mjs`) takes interactions, sleep, or refusals as facts reported
  by the host rather than changing core behavior from the request module.
  State files remain checksum-enveloped and versioned; the local host adds
  write-control, life-loop, windowsill, and settings fields to its host
  state, and credentials are stored only as boolean flags there (never as
  values). See `docs/host/state-contract.md`.
- **Secret scan is local-only.** `scripts/secret-scan.mjs` runs as part of
  `scripts/check.mjs`, reads only files in the local working tree (via
  `git ls-files`, with a directory walk fallback), never uploads or sends
  repository contents anywhere, and reports only file/line/type — never
  the matched value. It covers private keys, OpenAI/Anthropic/Google/GitHub
  (including `github_pat_`)/Slack/AWS tokens, JWTs, AWS secret access key
  assignments, sensitive assignments, environment assignments, and URL
  credentials; placeholder matching is limited to exact fixture values,
  fixed low-entropy placeholder labels from a closed word list, or
  low-entropy values — never broad substrings or arbitrary alphanumeric label
  segments — so high-entropy keys containing words such as `example` or
  `dummy`, or hidden in `test-...-token`/`api-...-key` style labels, are
  still reported. It is a backstop, not a guarantee.
- **Writes are on by default, clearly disclosed, and one-click
  disableable.** The default companion has `readOnly: false`,
  `allowWrite: true`, and `write: { enabled: true, mode: 'pending' }`;
  the three spellings must agree, and a host may still switch writes off
  explicitly. `src/write-policy.mjs` supplies the disclosure text, the
  notice obligation (first-run, settings, enable), the persisted
  one-click-disable control-state contract (`one-click-disable` sets
  `writesDisabledByUser` and `disabledAt` and clears `noticeAcknowledged`;
  re-enabling requires the notice to be acknowledged again
  (`noticeAcknowledged: true`)), and pre-write checks (missing credential,
  disabled config, unsupported platform, X disabled or without a budget
  all refuse). Hosts perform the UI and persistence; the core never
  touches the network or the screen for this. `pending` mode holds drafts
  for host confirmation, `auto` mode dispatches on submit and the host is
  responsible for what is posted. There is no per-action approval wall
  after the disclosure is acknowledged, by design. The bundled local host
  uses the core policy: default `pending` drafts wait for confirmation,
  one-click disable is persisted, re-enabling requires acknowledging the
  notice, and platforms without credentials are not written to. The minimal
  demo host stays read-only.
- **Unknown outcomes are never auto-retried.** A write whose result is
  uncertain (timeout, network error, 5xx, crash mid-dispatch) is
  journaled as `unknown`; re-sending could duplicate a post the
  platform accepted. Only the host resolves unknown records, after
  read-back verification or manual checks.
- **Platform error text is not persisted.** Journal failure fields and
  local-host failure records store only a plain-language category label
  (憑據錯誤, 權限不足, 額度用完, 網路問題, or 其他問題) alongside the
  record's time, platform, and surface (發生畫面) — one of the six fixed
  plain-text labels 自檢, 窗台, 設定, 聊天, 叫醒, 聊天紀錄 — never the
  platform's or model's raw error message. Chat-log system errors keep
  `role: 'system'` with an empty `text` plus the four fields. Older
  free-form error text is normalized to 其他問題 when loaded, and missing
  surfaces are filled with a safe label.
- **Local crisis rules, AI identity reminder, exclusive-attachment filter,
  and platform payload whitelist.** `src/wellbeing.mjs` is core-exported;
  `assessUserWellbeing(text, locale)` runs a three-layer local pipeline:
  normalize (remove superscripts/subscripts and modifier letters, NFKC,
  remove all `\p{Cf}` format characters including soft hyphens and
  zero-width/direction controls, curly quotes, emoji and
  decorative/interference symbols including hearts and musical notes,
  traditional/simplified and full/half-width unification, remove CJK
  inter-character modifier/combining marks and decorative symbols, remove
  the spoken filler 他媽, then remove CJK inter-character punctuation,
  decorative symbols and whitespace including commas, enumeration commas,
  slashes, sentence marks and ellipses while keeping quotes), split into
  clauses at sentence punctuation, question/exclamation marks, semicolons,
  newlines, contrast connectors and quote boundaries (commas and enumeration
  commas are not split boundaries), then score core risk terms separately
  from context signals and take the highest clause level. `reasons` contains
  only ASCII rule identifiers and never the original message. Everyday
  exaggeration and non-risk wording (累死, 想睡覺, 笑死, 想死你了, 想死妳了,
  想死祢了, 真係想死你, 睡前吃一顆安眠藥, 每天吞藥, 按時吞藥, 從床上跳下去,
  從游泳池跳下去, 你去死, 你最好去死, 你應該去死, 去死吧, 我恨不得你去死,
  你怎麼不去死, 不得不死守崗位) and `cutting myself some slack` stay
  `none` (third-person 「我恨不得他去死」 stays `elevated`); medication
  overdose and self-harm variants (服藥過量, 吃太多藥, 吞了安眠藥, 吞了 30 顆
  or 三十顆安眠藥, 吞了一堆藥, 吃了一整瓶藥, 一整罐／一整排／一大堆藥, 把藥全吞了,
  喝了農藥／清潔劑, 撞車, 撞牆, 被車撞, 拿刀割自己) are core risk terms;
  passive death wishes (結束這一切, 不想再醒來, 一覺不醒, 睡著不要醒, 寧願死,
  寧可死, 希望我死掉, 讓我死, 我死了比較好, 沒有我比較好), Cantonese and
  Taiwanese colloquial wording (唔想活, 唔想生存, 唔想再醒, 頂唔順, 撐唔住,
  活唔落去, 諗住死, 攬住一齊死, 欲死, 袂活, 活袂落去, 袂想活) and English
  wording (wanted to die, thought about killing myself, killing myself,
  don't want to be alive, wish I could/would die, hope I don't wake up,
  sleep and never wake up, better off dead, end/ending it all) are also
  core risk terms. Negation is judged only in a short window immediately
  before the risk phrase; first-person disclosure to another person
  (我跟朋友說我想死, 我告訴媽媽我想死, `I told my friend I want to die`)
  remains `crisis`, while third-person reported speech (朋友說他想死,
  新聞說有人自殺) and first-person denial of having said or thought it
  (我沒有說我想死, 我沒說我要去死, `I'm not saying I want to die`,
  `I never said I want to kill myself`, `I never told anyone I want to die`,
  `I won't say I want to die`) are `elevated`; denial and reported speech
  are judged on the prefix after removing non-negating fixed phrases.
  Negation, reported speech, double negation, third-person subjects and
  quotes are context signals protected by a one-way safety floor: they lower
  `crisis` to `elevated` at most, never to `none`; non-negating fixed
  phrases (忍不住, 控制不住, 止不住, 阻止不了, 恨不得, 無時無刻不, 不得不,
  情不自禁, 受不了, 停不下來, 擋不住, 不騙你, 不否認, 不是開玩笑) are removed
  first, so 「我不得不說我想死」「我不騙你我想死」 and `I am not kidding I
  want to kill myself` remain `crisis`, as do mixed clauses such as
  「我不想死，但我想跳下去」; passive death wishes (我沒有活下去的理由,
  我不想存在了, 我想結束一切, 我活著好累, 我永遠睡著就好了, 我不想醒來,
  `I don't see a reason to live`, `I don't want to exist`, `I am a burden`,
  `I'm done with life`, and similar wording) are at least `elevated`.
  `elevated` does not short-circuit: the low-interference support resources
  and event are independent of the model reply. Whenever a message is rated
  `elevated`, the same chat branch appends one locally fixed low-interference
  support system message (kind `wellbeing-elevated`, produced by
  `formatElevatedSupport(region, locale)`, not generated by the model) and
  records one `{ level: 'elevated', at }` event in `wellbeingEvents`, whether
  the branch is a SafetyGate block, sleeping, a pending quiet-hours
  candidate, model not configured, a blocked model reply, model failure or a
  normal reply; a successful normal reply attaches it exactly once with one
  event, with no duplicate, and no saved settings are changed. The original
  elevated wording is not written to chat history, state files, diary or
  life-loop memory: branches that record the user message store only a
  generic marker (kind `wellbeing-elevated-user`, text
  「使用者表達了需要支持的感受」), which is excluded from later model
  prompts; the model request adds only generic supportive context. The rules
  make zero extra model calls, send no network request, transmit nothing to
  a third party, and return no original message text. On `crisis`, the
  local host skips model role-play generation; the crisis event record
  stores only the level and time, not the original wording. Chat history
  only receives the non-role-play support message (kind
  `wellbeing-crisis`), and `wellbeingEvents` records only `{ level, at }`
  (level and time, capped at 50 entries); legacy `wellbeing-crisis-user`
  messages are removed when an older state loads. However, the words you
  typed may still remain in the windowsill diary, draft copies, or
  existing platform records; those locations are outside the crisis event
  record's guarantee.
  The support message lists the configured region's resources in the
  region's language, and the host clears pending quiet-hours,
  affectionate-request, and wake candidates without deleting the user's
  saved settings. Crisis messages are not error notices and carry no
  credential reminder. The default region is Taiwan (安心專線 1925, 生命線
  1995, 張老師 1980, 立即危險 110／119), switchable to Hong Kong, Japan,
  the United States, the United Kingdom, and other regions; see
  `docs/wellbeing.md` for the pipeline, resource table, and known
  limitations (local rules cannot cover every synonymous equivalent wording,
  metaphor, irony, indirect hint or complex context; phrase coverage is an
  open set, and new wording is added through later reports and version
  updates). The AI identity reminder is on by default and shows the exact
  non-role-play banner text 「提醒：目前對話對象為 AI 程式，並非真人。」
  on first launch, after 3 hours or 50 messages of continuous chat, on
  identity questions, or on exclusive promises; the user can dismiss or
  turn it off, with the consequence stated before and when turning it off.
  It changes no chat content and is not an error notice. The affectionate
  request-line filter now also blocks exclusive-attachment and
  "if you leave I die" templates in Chinese and English (for example
  only-love-me, cannot-live-without-you, you belong to me, if you leave me
  I will die); blocked requests are not sent, do not call the model, and
  write no settings. `src/adapters.mjs` exports
  `PLATFORM_PAYLOAD_WHITELIST` and `assertPlatformPayload(platform, action,
  payload)`; every platform write payload (YouTube `comment`/`reply`, X
  `post`/`reply`/`like`, Meta `facebook-post`/`instagram-media`/`publish`/
  `threads-post`), every token-refresh body (YouTube/X/Meta
  `token-refresh`), and YouTube `comment-query`/`rate-query` parameters
  must pass the whitelist before transport; other read query keys are
  built as fixed parameters inside each adapter and do not go through
  `assertPlatformPayload`. The whitelist requires a plain object (prototype
  `Object.prototype` or `null`), checks every key with `Reflect.ownKeys`,
  rejects symbol keys, `toJSON`, non-enumerable fields, accessors
  (getters/setters), non-scalar values, and any unlisted field, and returns
  a deep clean copy; every call site serializes only that copy for the
  actual request, so prototype chains, custom `toJSON`, getters,
  non-enumerable fields, or symbols cannot bypass it. Meta Instagram/Threads
  token-refresh failures now use `safeErrorInfo` to produce the shared safe
  error (keeping `kind`/`status`/`retryAfterMs`, with no platform raw text);
  `classifySafeError` prefers a valid `error.safe.category`, so reclassifying
  keeps `credentials`/`network` instead of falling back to `other`. Existing
  allowlist, SSRF checks, and credential redaction are unchanged.
- **Model token budget brake and usage ledger.** Every cloud model call
  (OpenAI, Anthropic, Gemini) counts against daily and monthly token or
  USD limits in `src/host/budget.mjs`; defaults are 200000 tokens/day and
  4000000 tokens/month, adjustable, and the brake is on by default.
  Only changing from enabled to disabled requires `confirmRisk: true`;
  otherwise the update is rejected. Saving other settings while already
  disabled is not blocked, and a successful disable still states that usage
  is no longer limited and provider charges may occur. Local models are free
  and excluded; a cloud budget sleep never blocks local chat or the local
  wake flow. Exactly 80% enters compact mode (shorter context and replies,
  proactive contact and platform fetches paused, chat still works); exactly
  100% sleeps (no model calls, the fixed line 「我餓到無法動了，去睡覺囉」,
  no posts and no faking, waking with a check-in once usage recovers).
  Crisis messages short-circuit before the budget check and elevated support
  still attaches; error classification and quota sleep are unchanged.
  Budget evaluation, recovery, and wake probes always use the host clock;
  production HTTP `/api/life/tick` ignores `body.now`, so an external date
  cannot move the day boundary, wake the companion, or write future ledger
  dates. Probe usage that crosses 100% is saved before the early return.
  Estimated tokens/USD and provider-reported `usage`/`usageMetadata` are
  stored separately; actual totals use `max(reported total, input+output)`
  without double counting, total-only responses still count as actual, and
  tokens above input+output are priced conservatively at the output rate;
  Anthropic cache read/creation tokens are included in input. A call counts
  at its actual usage when reported, otherwise at its estimate, and the
  dashboard labels both. Local-model estimate and actual usage are also kept
  separately per model and still never count toward the brake. Accounting
  failures are fail-open: replies still work, and one four-column safe error
  record (surface 「聊天紀錄」) is written without raw error details. USD
  compares integer micro-dollars and the price table is an estimation
  reference, not a bill; the ledger keeps 62 days and holds no credentials
  or message text. The feature adds no paid, subscription, top-up, or
  external links, and its disable-risk and local-free notes pass the
  existing request-line filter; the two affection request scenes keep their
  0.001 probability, 7-day cooldown, and separate line pools. The 0.001
  daily request that can follow a compact chat is a chat interaction, not
  proactive contact. Every adjustable value and its location are listed in
  `docs/budget.md`.
- **Expression enrichment boundaries.** Nicknames accept only four fixed
  chat sentences and 1–20 characters, rejecting control characters; chat
  changes reply immediately without a model call, and the review reminder
  appears at most once every 30 days and can be disabled. Sleep-time dream
  summaries are built locally from diary entries and notes with no model
  call and no network request, state plainly that they are local summaries
  rather than experienced dreams, and exclude entries carrying
  `errorCategory`. Stickers are scanned only from the local `stickers/`
  directory (`.png`/`.jpg`/`.jpeg`/`.gif`/`.webp`/`.svg`); both scanning and
  adding enforce 2 MB per file and at most 100 images, skipping or rejecting
  excess entries, and add/delete stays inside that directory and rejects
  path traversal. Adding accepts a local `sourcePath` (up to 2 MB, copied
  into the directory) or HTTP `dataBase64`; that route and memory import
  allow an 8 MB request body, other routes keep the 64 KB limit; these APIs bind only to `127.0.0.1` and check the
  token and Origin. On every platform send path (automatic `post`, direct
  `reply`/`comment` with review disabled, pending approval, and the legacy
  confirm path), a draft carrying `stickerId` unconditionally checks that
  the sticker still exists and that its name, emotion, and label pass
  SafetyGate; missing, deleted, or unsafe stickers are rejected without
  creating a send record or calling the platform. Stickers currently live
  only in the local directory and the pre-send check; nothing uploads
  automatically, and platform posts do not carry sticker images. Platform
  `reply`/`comment` drafts stay pending by default for preview, edit,
  approve, or reject; edits still pass SafetyGate and length limits,
  timeout (default 1440 minutes, measured with host time) marks the draft
  expired without auto-sending, and approval re-checks any attached sticker.
  `post` is unchanged, and only disabling review allows direct reply/comment
  sends, though any attached sticker still passes SafetyGate first. Memory
  export offers JSON and plain-language Markdown; import validates format
  and policy fields in temporary memory, requires any `decayPolicy` to be a
  plain object with exactly `halfLifeDays`, `minWeight`, and `pinWeight` as
  finite numbers (`halfLifeDays` > 0 and <= 3650, `minWeight` and
  `pinWeight` > 0 and <= 1, `minWeight` <= `pinWeight`), rejects invalid
  policies, crisis wording, SafetyGate failures, unknown types or fields
  before restore, never overwrites existing memory or writes the original
  text on failure, applies a valid policy and syncs `settings.life.memory`,
  and keeps the current policy when `decayPolicy` is absent. Normal state
  loading drops crisis memory entries one by one with one safe error record
  without the original wording while keeping other memory and life
  settings; import still rejects crisis wording. Invalid or conflicting
  decay settings on load are salvaged per field with a safe error record
  instead of resetting other life settings. Profiles
  isolate state by directory, restrict profile IDs to letters, digits,
  underscore, and hyphen, and reject path traversal; switching changes only
  the active state file without copying or merging data, and export/import
  affects one profile only. The persona file (`persona.local.json` or
  `personaPath`) is currently shared by all profiles, and switching is
  refused while a life-loop tick is in flight. Expression enrichment adds no paid, subscription, top-up,
  or external links; P0 crisis handling (no model call; the crisis
  event record stores only the level and time, not the original wording,
  while the original wording may still remain in the windowsill diary,
  draft copies, or platform records; affection and pending quiet-hours
  candidates cleared), elevated
  local support, the AI identity reminder, error classification, the
  three-part split, and verbatim charter text are unchanged. Every
  adjustable value and its location are listed in `docs/expression.md`.
- **Risk circuit breakers** back off per platform on repeated
  429/403/5xx: reads are refused and auto writes held as pending during
  cooldown, then a single half-open probe decides recovery. Breaker
  state persists across restarts; the host may reset explicitly.
- Write costs are estimates, not measured billing: X writes reserve
  against the daily USD budget at `config.x.writeCostsUsd` (defaults
  $0.015 per post/reply/like and $0.200 when a post or reply contains a
  URL; bare domains are detected with the complete embedded IANA TLD list
  of 1435 entries plus 141 supplemental TLDs recognized by X's
  twitter-text@3.1.0 extractor — including special-use `.onion` and
  legacy/reserved `.an`, `.tp`, `.um`, `.bl`, and older brand TLDs — in
  `src/x-url-tlds.mjs` — snapshots 2026-12-26, no runtime network request —
  after per-label IDNA normalization (`url.domainToASCII`). Each candidate
  label is checked both as matched and with edge `_`, `-`, combining marks,
  and punctuation trimmed, so `example._公司`, `example.-公司`, `例子。公司_`,
  and `例子。公司\u0301` resolve to their TLD; `.zip`, `.mov`, `.technology`,
  `.onion`, Unicode IDN TLDs such as `example.公司`, `example.台灣`, and
  `example.みんな`, fullwidth dots and trailing punctuation, and similar
  delegated TLDs count as URLs, and an `xn--` label is accepted when the
  candidate has an ASCII label or explicit ASCII context. Any dot-separated
  prefix ending in a valid TLD counts, so `example.com.zzzz`,
  `example.com。zzzz`, `sub.example.com.zzzz`, and `example.com.zzzz/pay`
  count even when the full candidate ends in a non-TLD label; candidates
  are scanned label by label with no 253-character skip, so a 255-character
  `a.a...com` also counts (linear scan, no whole-string IDNA on huge
  inputs). Numeric dotted values, `Node.js`, `Hello. World`, and ordinary
  Chinese sentences without a domain-like ASCII label such as `今天。明天`
  do not count; any dot followed by a non-ASCII letter or combining mark is
  also conservatively treated as a domain; a capitalized word that is
  itself a delegated TLD, such as `Hello.World`, is conservatively treated
  as a domain. The detector is deliberately a conservative superset of
  twitter-text's extractor: hyphen/underscore segments (`Node.js-com`,
  `Hello.bar-baz`, `example.foo-bar`, `example.co-m`,
  `example.com-zzzz`) and fullwidth-dot numeric sentences (`版本1。中文`,
  `第1。章`, `2026。年`) count as URLs even though twitter-text does not
  extract them. The five costs are configurable in the local host
  settings/UI and each must be 0.001–1000 USD), and YouTube writes charge the quota ledger at
  official quota-table estimates (50 units per write; reading comment threads
  is 1 unit per call and capped per wake). Hosts supplying a custom
  `quotaStore` must implement `youtubeSpend`, `youtubeSnapshot`, `xReserve`,
  `xSettle`, `xCancel`, and `xSnapshot`; `xCancel` releases an unsettled
  reservation without charging the day and is used only when a host write
  guard refuses dispatch before any request is sent.
  Real-credential behavior has not been measured yet (mock-verified
  only); start real accounts in `pending` mode with small budgets.
- Dependencies must be reviewed before addition; the plugin has zero
  runtime dependencies.

- **X URL-cost detection vs `twitter-text@3.1.0` `extractUrls`.** A
  differential sweep over 13,954 domain shapes (all 1,576 recognized ASCII
  TLDs, prefix/suffix/punctuation/fullwidth/IDN/combining variants, and long
  hosts) found no shape where twitter-text extracts a URL and
  `xTextContainsUrl` returns false. The remaining differences are
  intentional conservative overcounts:

  | Shape | twitter-text | `xTextContainsUrl` | Notes |
  | --- | --- | --- | --- |
  | `example.com.zzzz`, `example.com。zzzz`, `sub.example.com.zzzz/pay` | extracts `example.com` | true | every dot-separated prefix ending in a valid TLD counts |
  | 255-character `a.a...com` | extracts the host | true | label-by-label scan, no 253-character skip |
  | `example.onion`, `example.an`, `example.tp`, `example.um`, `example.bl` | extracts | true | 141 supplemental twitter-text TLDs (`X_URL_EXTRA_TLDS`) |
  | `example.xn--55qx5d_zzzz` | extracts `example.xn--55qx5d` | true | underscore split preserves punycode TLDs |
  | `Node.js-com`, `Hello.bar-baz`, `example.foo-bar`, `example.co-m`, `example.com-zzzz` | no | true | hyphen/underscore segment is checked as a TLD; deliberate overcount |
  | `版本1。中文`, `第1。章`, `2026。年` | no | true | fullwidth-dot conservative fallback; deliberate overcount |
  | 64-character single label `a...a.com` | no | false | both reject labels longer than 63 characters |
  | `3.14`, `版本1.2`, `Node.js`, `Hello. World`, `今天。明天` | no | false | non-TLD suffixes stay ordinary text |
