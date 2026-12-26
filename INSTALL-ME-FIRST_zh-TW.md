# Universal Companion Plugin｜新手安裝指南

## 先知道它是什麼

這是**插件核心函式庫，沒有自己的使用者介面**。它不能單獨開啟成聊天或社群 App；要實際使用，仍需要相容的 **Node.js 宿主程式**載入它。本安裝包會取得官方程式、執行檢查、引導可選設定；不會替你安裝或連接特定宿主。

新手不需要 GitHub 經驗、搜尋檔案或輸入終端機命令。以下先說 Windows，再提供 macOS 和 Linux 步驟。

## 1. 雙擊啟動

請在維護者提供的安裝套件資料夾中，依作業系統開啟啟動檔：

- **Windows：**雙擊 `START_HERE_WINDOWS.bat`。
- **macOS：**雙擊 `START_HERE_MAC.command`。若 Gatekeeper 第一次阻擋，請在 Finder 對檔案按住 Control 再按一下，選「打開」，並在系統確認畫面再次選「打開」。
- **Linux：**在檔案管理器對 `START_HERE_LINUX.sh` 按右鍵，選「以程式執行」或相近選項。若沒有這個選項，開啟檔案內容的「權限」設定，勾選「允許以程式執行」，再雙擊一次。

啟動器需要 Node.js **22.13.0 或更新版本**。如果找不到合格版本，它會顯示並嘗試開啟 Node.js 官方下載頁：

`https://nodejs.org/en/download`

依頁面選擇適合你系統的安裝方式：

- **Windows：**下載 Windows Installer（`.msi`）並依畫面完成安裝。
- **macOS：**下載 macOS Installer（`.pkg`）並依畫面完成安裝。
- **Linux：**依處理器選 Linux Binary（`.tar.xz`），下載到 `Downloads`，**不要手動解壓**。啟動器會從 Node 官方網站讀取該版本的 `SHASUMS256.txt`，先驗證壓縮包 SHA-256，再解壓到你的本機使用者資料夾。若系統缺少 `curl`、`sha256sum` 或 `tar`，請改用 Linux 發行版的圖形化軟體管理器安裝 Node.js 22.13.0 或更新版本。自動解壓支援 x64、ARM64 和 ARMv7l 架構。

完成安裝或下載後，回到啟動器視窗按 Enter。啟動器會重新搜尋並檢查版本，達標後自動繼續；不必輸入 `node --version` 或安裝命令。若 Linux 沒有 `xdg-open` 或 `gio`，請在瀏覽器網址列開啟上方官方網址。

## 2. 官方來源與檢查內容

啟動器先檢查安裝套件的本機完整性與安全回歸測試。之後每次執行都會從官方 GitHub API 解析當時的來源版本，並為該次安裝固定單一 commit 和 Git tree；官方檔案直接從 HTTPS raw 檔案來源逐一取得。安裝器會確認整個 tree 可從根目錄到達、重新計算 Git tree SHA，並逐檔比對 Git blob SHA-1 和宣告大小。下載大小受限制，任何不符都會停止。

安裝套件內的 `SHA256SUMS` **只用來發現本機檔案遺漏或變動，不能證明發布者身分或來源真偽**。官方 API／HTTPS 與 Git SHA 比對不是獨立發布者簽章。Linux 的 Node 壓縮包會對照 Node 官方 HTTPS 清單做 SHA-256 檢查，該清單也不是另一種簽章。

下載的官方程式會放在「文件」資料夾中名為 `Universal-Companion-Plugin-<版本識別碼>` 的新資料夾。新資料夾名稱本身不含空格；若同名資料夾已存在會改用新名稱，不會覆寫。測試程序不會繼承環境裡名稱含 key、token、secret、password 或 credentials 的變數。

接著會以 `node scripts/check.mjs` 執行剛下載的官方語法檢查與自動測試。測試使用模擬資料，不使用已設定的 API 金鑰、不連接社群平台，也不發文。畫面會顯示測試摘要，並將結果存於安裝資料夾的 `INSTALL-RESULT.txt`。

若檢查失敗，畫面會顯示錯誤；安裝器不會進入金鑰或 persona 問答。請記下第一個錯誤與作業系統，再交給維護者協助。

## 3. 可略過的金鑰問答

官方測試通過後，安裝器會詢問要不要設定 API／模型金鑰。沒有金鑰、暫時不想設定，或還沒有相容宿主，都可以選擇略過；金鑰不參與剛才的測試。

選擇設定後，依提示逐項輸入。輸入內容不會回顯；每項都能按 Enter 略過：

| 名稱 | 用途 |
| --- | --- |
| `YOUTUBE_API_KEY` | YouTube 讀取 |
| `YOUTUBE_ACCESS_TOKEN` | YouTube 留言／按讚 |
| `X_BEARER_TOKEN` | X（可略過；X 預設停用） |
| `META_ACCESS_TOKEN` | Meta 粉專／Instagram／Threads |
| `MODEL_API_KEY` | 模型服務（可略過） |

輸入的值會寫入安裝資料夾中的 `.env` 純文字檔。安裝器不會上傳這些值，也不會自行替它們加密；請只在自己信任的電腦上設定。若安裝資料夾位於 OneDrive 同步範圍，安裝器會先警告並要求確認，因為同步服務可能把 `.env` 上傳。插件核心**不會自動讀取 `.env`**，相容宿主必須自行載入該檔案，再把需要的值傳給插件。沒有宿主支援時，先略過即可。

## 4. 可略過的 persona 人設問答

安裝器也會詢問是否建立 persona。依題目輸入名稱、個性、時區、活躍／安靜時段、說話方式、興趣及避免提及的主題；清單以逗號分隔，多數欄位可留白。時段格式如 `09:00-18:00`，emoji 選項為 `never`、`sparingly`、`often`。

完成後，內容會先交給官方 `src/persona.mjs` validator 驗證，通過才存成安裝資料夾的 `persona.local.json`。宿主仍須自行讀取並傳入 persona；安裝器不會自動連接宿主。

persona 範例在 `docs/persona/example.json`，空白模板在 `docs/persona/template.json`。即使略過問答，也能先看範例了解欄位。

## 5. 測試通過後的下一步

「安裝與官方測試完成」代表來源檔案已比對，語法檢查和自動測試已通過。接下來需要選擇一個相容的 Node.js 宿主程式，依**宿主自己的文件**整合，讓宿主載入 `src/index.mjs`；若要使用金鑰或 persona，也要由宿主自行載入並傳入。

README 的 **Smallest working example** 是給開發者參考的 API 範例，不是宿主安裝或連接步驟；依預設設定執行時可能還需要平台憑證。只有測試通過不代表已連接帳號或可以發文。專案沒有內建桌面介面，也沒有替你完成特定宿主、帳號授權或平台憑證設定；發文能力預設關閉。

## 跨平台測試狀態與已知限制

- **已實測：**Linux ARM64 Sandbox 上執行安裝器、從官方來源取得 38 個檔案並逐一通過 Git blob SHA 驗證，官方檢查 75/75 通過（當次官方來源檢查數；本機安裝套件測試數可能不同）；另完成 Linux 啟動器和互動問答測試。這不代表各種 Linux 發行版桌面環境都已測試。
- Linux x64 沙盒已實際跑過「Node.js 缺失」提示分支，以及 `.tar.xz` 官方 SHA-256 驗證與自動解壓分支（Node.js 22.13.0）；Windows／macOS 的 Node 缺失分支仍未原生實跑。
- **尚未原生測試：**Windows、macOS 的安裝流程、PowerShell／Gatekeeper、桌面雙擊、PATH 更新與不同檔案管理器互動。CI 已設定三平台（Ubuntu／Windows／macOS）跑本機檢查，但 CI 通過不等於實機雙擊驗證；在 CI 實際跑過且實機驗證前，不得把這些平台標示為通過。
- Linux 啟動器會先使用 PATH 或標準位置中符合版本的 Node.js；若改用 `Downloads` 中的官方壓縮包，會先比對 Node 官方 SHA-256 清單。Windows 和 macOS 安裝方式依 Node 官方頁面提供的 `.msi`／`.pkg`；啟動器會在執行既有 Node 前檢查其發布者簽章與簽署者（Windows 用 Authenticode、macOS 用 codesign），無法確認時會警告並要求你輸入確認才繼續。安裝 `.msi`／`.pkg` 前，仍建議確認下載來源是 `nodejs.org`，並在系統安裝畫面核對發布者名稱。
- 安裝位置會跟隨系統的「文件」資料夾設定：Windows 讀取已知資料夾（包含 OneDrive 導向），Linux 讀取 XDG `XDG_DOCUMENTS_DIR` 導向；路徑含空格時安裝器本身可處理。官方上游測試對含空格的完整檔案路徑處理有限，若家目錄本身含空格，官方測試仍可能失敗，屆時請記下第一個錯誤。
- Linux 自動驗證並解壓 Node 壓縮包需要 `curl`、`sha256sum` 和 `tar`；不支援的處理器架構需透過發行版圖形化軟體管理器安裝合格 Node.js。
- 實際平台帳號、真實憑證與發文流程未在本次測試中驗證；官方自動測試使用模擬資料。

## 遇到問題

**按 Enter 後仍找不到 Node.js：**確認官方安裝或下載已完成，且版本至少為 22.13.0。Linux 若下載了 `.tar.xz`，請確認檔案留在 `Downloads`，啟動器會自行驗證與解壓。官方下載頁：`https://nodejs.org/en/download`。

**Linux Node 壓縮包無法驗證：**確認網路正常，並重新從 Node 官方下載頁取得符合處理器架構的 `.tar.xz`。不要略過 SHA-256 比對。

**GitHub API 暫時拒絕請求：**確認網路連線，稍後重新雙擊啟動檔；此時官方來源尚未完成下載。

**Git blob SHA 或 Git tree 驗證失敗：**安裝器會停止且不執行下載內容。請記下錯誤，不要手動略過比對。

**官方測試失敗：**記下第一個錯誤、Node.js 版本及作業系統。重新雙擊啟動檔會建立另一個新安裝資料夾，不會覆寫先前的資料夾。

**Linux 啟動檔無法執行：**在檔案管理器開啟檔案內容，把啟動檔設為「允許以程式執行」，再雙擊。不要把檔案拖進文字編輯器。
