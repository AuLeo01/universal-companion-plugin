# 專案狀態紀錄 / Project status log

本文件收錄 CI、測試數與推送狀態等紀錄類內容，從 README 移出，
讓 README 只留使用者需要先看的東西。版本變更見 `../CHANGELOG.md`。

This file holds CI, test-count, and push-status records moved out of
the README. See `../CHANGELOG.md` for version changes.

## 目前狀態

- main 已合併第二級生活閉環，CI 三平台通過。
- Windows／macOS 原生雙擊與 Gatekeeper 尚未真機驗證。
- 真實平台憑據未實測（測試使用 mock）。

## CI 紀錄（移自 README）

**CI 狀態（2026-12-27）**：`main` 的 `bb417bf`（CI run 52044538316）Ubuntu、Windows、macOS 三個 job 全部通過；`639313d` 為備份分支 `backup/v0.5-main-639313d` 的歷史狀態（CI run 51950895518 三平台通過）。`review/installer` 的 `2c10fd4`（CI run 51979383362）三個 job 也全部通過；上一個階段已推送到 `review/installer` 的 `7d64260`（CI run 51999821836）三平台全部通過：Ubuntu、Windows 首次即通過，macOS job 首次因 GitHub 託管機器沒有容量、在開始前被取消（不是測試失敗），重跑 failed job 後通過（2026-12-26T20:06:50Z–20:07:38Z），整體 conclusion success。較早的 `0c05a59`（CI run 51979648605）整體失敗，原因是 macOS job 同樣因機器容量在開始前被取消（Ubuntu、Windows 通過）。先前階段推送到 `review/installer` 的 `ea7bd98`（CI run 52080697775）Ubuntu、Windows、macOS 三個 job 全部通過（整體 conclusion success）；前一個提交 `c3a34ea`（內容同 `cf26c17`）的 CI run 52079693668，Ubuntu、macOS 通過，Windows 因 `test/local-host.test.mjs` 兩個 POSIX 檔案模式斷言失敗，由 `ea7bd98` 修正後通過，未改產品行為。遠端 `review/installer` 的 `6b8c9ba`（含深夜變數、時區、README 雙語、固定句型、深夜優先與驗收邊界調整）已推送，CI run 52130777169 Ubuntu、Windows、macOS 三個 job 全部通過（整體 conclusion success）。本分支在 Linux ARM64 沙盒的自動測試目前 253/253 通過（含第二階段宿主、adapters、write-policy、獨立審查與複核回歸測試，以及固定句型、深夜優先與本輪阻擋修正的安靜時段測試；第二階段推送時的 `ea7bd98` 為 217/217）。Windows 與 macOS 的原生雙擊流程（含 Gatekeeper）仍未真機驗證。


**CI status (as of 2026-12-27):** on `main` at `bb417bf`, CI run 52044538316 passes all three jobs (Ubuntu, Windows, and macOS); `639313d` is the historical state preserved on backup branch `backup/v0.5-main-639313d` (CI run 51950895518, all three jobs passed). On `review/installer`, `2c10fd4` (run 51979383362) also passes all three jobs, and the previous-stage pushed branch HEAD `7d64260` (run 51999821836) passed all three jobs: Ubuntu and Windows succeeded on the first run, while the macOS job was initially cancelled before starting because GitHub's hosted macOS runner had no capacity (not a test failure) and passed after re-running the failed job (2026-12-26T20:06:50Z–20:07:38Z), making the overall conclusion success. Earlier run 51979648605 on `0c05a59` failed overall because its macOS job was cancelled before starting for the same runner-capacity reason (Ubuntu and Windows passed). The previously pushed `review/installer` HEAD `ea7bd98` passed CI run 52080697775 on all three jobs (Ubuntu, Windows, and macOS; overall conclusion success); its predecessor `c3a34ea` (content identical to `cf26c17`) in run 52079693668 passed Ubuntu and macOS but failed Windows because two POSIX file-mode assertions in `test/local-host.test.mjs` returned `0o666`, and `ea7bd98` guards those assertions on `win32` without changing product behavior. The remote `review/installer` commit `6b8c9ba` (quiet-hours variable, time zone, bilingual README, fixed patterns, deep-night priority, and the acceptance-boundary adjustment) has been pushed, and CI run 52130777169 passes all three jobs (Ubuntu, Windows, and macOS; overall conclusion success). The branch was also verified in a Linux ARM64 sandbox: the current test suite is 253/253 (including the stage-2 host, adapters, write-policy, independent-review and recheck regression tests, and the fixed-pattern, deep-night, and this round's blocker-fix quiet-hours tests; the pushed stage-2 `ea7bd98` was 217/217). Native double-click flows on Windows and macOS (including Gatekeeper) are still not verified on real hardware.


