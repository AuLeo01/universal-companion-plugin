# 宿主角色形象圖 / Host character image

## 繁體中文

`assets/host-character-8bit.webp` 是宿主角色第一個專屬形象圖，由使用者提供，原始檔原樣入庫：248564 bytes，SHA-256 為 `4c3d888e42f6c378d16688a66f1f40e383fd428a240d594a6c87e839d56376f9`。檔案是 WebP（RIFF/WEBP），保留原本的 C2PA 來源標示（`c2pa.claim`、`c2pa.actions`、`c2pa.hash.data` 等），入庫時沒有重新編碼、strip 或改動任何位元組。

`.gitattributes` 將 `*.webp`、`*.png`、`*.jpg`、`*.jpeg`、`*.gif`、`*.ico` 標為 `binary`，避免 Git 對圖片做換行或文字轉換。`scripts/verify-integrity.mjs` 對這些二進位格式使用原始位元組計算 SHA-256，因此 `SHA256SUMS` 中的圖片雜湊可直接用 `sha256sum -c` 驗證；文字檔只做換行正規化（`.bat`／`.ps1` 轉 CRLF、其餘轉 LF），不補尾換行，所以每一筆 manifest 都與 checkout 實際位元組相符。圖片內容只要改動一個位元組，雜湊就會不同，完整性檢查會失敗。

## English

`assets/host-character-8bit.webp` is the first dedicated character image for the host role. It was supplied by the user and committed byte for byte: 248564 bytes, SHA-256 `4c3d888e42f6c378d16688a66f1f40e383fd428a240d594a6c87e839d56376f9`. The file is WebP (RIFF/WEBP) and keeps its original C2PA provenance markers (`c2pa.claim`, `c2pa.actions`, `c2pa.hash.data`, and others). It was not re-encoded, stripped, or otherwise altered.

`.gitattributes` marks `*.webp`, `*.png`, `*.jpg`, `*.jpeg`, `*.gif`, and `*.ico` as `binary` so Git does not apply line-ending or text conversion. `scripts/verify-integrity.mjs` hashes these binary formats from their raw bytes, so their entries in `SHA256SUMS` can be checked directly with `sha256sum -c`; text files use line-ending normalization only (`.bat`/`.ps1` to CRLF, everything else to LF) without adding a trailing newline, so every manifest entry matches the checked-out bytes. Changing a single byte of the image changes its hash and fails the integrity check.
