# 宿主角色形象圖 / Host character image

## 繁體中文

`assets/host-character-8bit.webp` 是宿主角色第一個專屬形象圖，由 AuLeo 提供，原始檔原樣入庫：248564 bytes，SHA-256 為 `4c3d888e42f6c378d16688a66f1f40e383fd428a240d594a6c87e839d56376f9`。檔案是 WebP（RIFF/WEBP），保留原本的 C2PA 來源標示（`c2pa.claim`、`c2pa.actions`、`c2pa.hash.data` 等），入庫時沒有重新編碼、strip 或改動任何位元組。

`assets/host-character-idle.mp4.b64` 是（解碼後為 mp4，459435 bytes）朵兒的真動態待機動畫（459435 bytes，SHA-256 `5e0ff1dd412bfc149b4d263ffe530480da4b72efd18648f4769dd1647346f951`）：微笑揮手、雙腳前後晃、眨眼與呼吸律動一體生成，不是圖層位移。宿主介面以本機固定路徑載入並循環播放，`prefers-reduced-motion` 時停播並顯示上方靜態形象圖作 poster。

`.gitattributes` 將 `*.webp`、`*.png`、`*.jpg`、`*.jpeg`、`*.gif`、`*.ico`、`*.mp4` 標為 `binary`，避免 Git 對圖片做換行或文字轉換。`scripts/verify-integrity.mjs` 對這些二進位格式使用原始位元組計算 SHA-256，因此 `SHA256SUMS` 中的圖片雜湊可直接用 `sha256sum -c` 驗證；文字檔只做換行正規化（`.bat`／`.ps1` 轉 CRLF、其餘轉 LF），不補尾換行，所以每一筆 manifest 都與 checkout 實際位元組相符。圖片內容只要改動一個位元組，雜湊就會不同，完整性檢查會失敗。

## English

`assets/host-character-8bit.webp` is the first dedicated character image for the host role. It was supplied by AuLeo and committed byte for byte: 248564 bytes, SHA-256 `4c3d888e42f6c378d16688a66f1f40e383fd428a240d594a6c87e839d56376f9`. The file is WebP (RIFF/WEBP) and keeps its original C2PA provenance markers (`c2pa.claim`, `c2pa.actions`, `c2pa.hash.data`, and others). It was not re-encoded, stripped, or otherwise altered.

`assets/host-character-idle.mp4.b64` is (decodes to the mp4, 459435 bytes) Duoer's true-motion idle animation (459435 bytes, SHA-256 `5e0ff1dd412bfc149b4d263ffe530480da4b72efd18648f4769dd1647346f951`): smiling wave, swinging feet, blinking, and breathing generated as one motion, not layer displacement. The host UI loads it from a fixed local path and loops it; with `prefers-reduced-motion` it pauses and shows the still image above as poster.

`.gitattributes` marks `*.webp`, `*.png`, `*.jpg`, `*.jpeg`, `*.gif`, `*.ico`, and `*.mp4` as `binary` so Git does not apply line-ending or text conversion. `scripts/verify-integrity.mjs` hashes these binary formats from their raw bytes, so their entries in `SHA256SUMS` can be checked directly with `sha256sum -c`; text files use line-ending normalization only (`.bat`/`.ps1` to CRLF, everything else to LF) without adding a trailing newline, so every manifest entry matches the checked-out bytes. Changing a single byte of the image changes its hash and fails the integrity check.
