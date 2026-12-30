#!/usr/bin/env node
// Build reproducible release archives from SHA256SUMS without third-party
// dependencies. The zip writer and the tar.gz writer use only Node built-ins,
// so the same command works on Windows, macOS, and Linux.
import { createHash } from 'node:crypto';
import {
  mkdirSync, readFileSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { deflateRawSync, gunzipSync, gzipSync, inflateRawSync } from 'node:zlib';

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const BINARY_PATTERN = /\.(?:webp|png|jpe?g|gif|ico|mp4)$/i;
const EXECUTABLE_PATHS = new Set(['START_HERE_MAC.command', 'START_HERE_LINUX.sh']);
const FORBIDDEN_SEGMENTS = new Set(['.git', 'node_modules', 'coverage', '.ucp-local-state']);
const FIXED_ZIP_TIME = 0;
const FIXED_ZIP_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;
const FIXED_TAR_MTIME = 1767225600; // 2026-01-01T00:00:00Z

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function isForbiddenPath(relativePath) {
  if (!relativePath || relativePath.startsWith('/') || relativePath.includes('\\')) return true;
  const parts = relativePath.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) return true;
  if (parts.some((part) => FORBIDDEN_SEGMENTS.has(part))) return true;
  const base = parts.at(-1);
  if (base === 'SHA256SUMS') return true;
  if (/^\.env$/i.test(base)) return true;
  if (/^\.env\./i.test(base) && !/^\.env\.example$/i.test(base)) return true;
  if (/^(?:state|quota)\.json$/i.test(base) || /^quota\.lock$/i.test(base)) return true;
  if (/^INSTALL-RESULT\.txt$/i.test(base) || /^persona\.local\.json$/i.test(base)) return true;
  if (/\.log$/i.test(base) || /\.corrupt-/i.test(base)) return true;
  if (/^credentials.*\.json$/i.test(base)) return true;
  if (/^.*token.*\.json$/i.test(base) || /^.*secret.*\.json$/i.test(base)) return true;
  return false;
}

function normalizeText(relativePath, bytes) {
  if (BINARY_PATTERN.test(relativePath)) return bytes;
  let text = bytes.toString('utf8').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (/\.(?:bat|ps1)$/i.test(relativePath)) text = text.replace(/\n/g, '\r\n');
  return Buffer.from(text, 'utf8');
}

export function parseManifest(root) {
  const manifestPath = join(root, 'SHA256SUMS');
  let manifest;
  try {
    manifest = readFileSync(manifestPath, 'utf8');
  } catch {
    throw new Error('SHA256SUMS is missing');
  }
  const entries = [];
  const seen = new Set();
  for (const line of manifest.split('\n')) {
    if (!line.trim()) continue;
    const match = /^([a-f0-9]{64})  (.+)$/.exec(line);
    if (!match) throw new Error('SHA256SUMS has a malformed line');
    const [, hash, relativePath] = match;
    if (isForbiddenPath(relativePath)) throw new Error(`SHA256SUMS lists a forbidden path: ${relativePath}`);
    if (seen.has(relativePath)) throw new Error(`SHA256SUMS lists a duplicate path: ${relativePath}`);
    seen.add(relativePath);
    entries.push({ hash, path: relativePath });
  }
  if (entries.length === 0) throw new Error('SHA256SUMS has no entries');
  entries.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  return entries;
}

function readPackageVersion(root) {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  if (typeof pkg.version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(pkg.version)) {
    throw new Error('package.json has an invalid version');
  }
  return pkg.version;
}

export function collectPackageFiles(root) {
  const entries = parseManifest(root);
  const files = [];
  for (const entry of entries) {
    let raw;
    try {
      raw = readFileSync(join(root, ...entry.path.split('/')));
    } catch {
      throw new Error(`SHA256SUMS file is missing: ${entry.path}`);
    }
    const data = normalizeText(entry.path, raw);
    if (sha256Hex(data) !== entry.hash) {
      throw new Error(`file does not match SHA256SUMS: ${entry.path}`);
    }
    files.push({
      path: entry.path,
      data,
      mode: EXECUTABLE_PATHS.has(entry.path) ? 0o755 : 0o644,
    });
  }
  const manifest = readFileSync(join(root, 'SHA256SUMS'));
  files.push({ path: 'SHA256SUMS', data: manifest, mode: 0o644 });
  files.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  return files;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1);
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) value = CRC_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

export function createZip(entries, rootName) {
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(`${rootName}/${entry.path}`, 'utf8');
    const data = entry.data;
    const compressed = deflateRawSync(data, { level: 9 });
    const useDeflate = compressed.length < data.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? compressed : data;
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(FIXED_ZIP_TIME, 10);
    local.writeUInt16LE(FIXED_ZIP_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localChunks.push(local, name, payload);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(FIXED_ZIP_TIME, 12);
    central.writeUInt16LE(FIXED_ZIP_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(((0o100000 | entry.mode) << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centralChunks.push(central, name);
    offset += local.length + name.length + payload.length;
  }
  const centralDirectory = Buffer.concat(centralChunks);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localChunks, centralDirectory, end]);
}

export function readZipEntries(buffer) {
  let endOffset = -1;
  for (let index = buffer.length - 22; index >= Math.max(0, buffer.length - 65557); index -= 1) {
    if (buffer.readUInt32LE(index) === 0x06054b50) {
      endOffset = index;
      break;
    }
  }
  if (endOffset < 0) throw new Error('zip end record is missing');
  const count = buffer.readUInt16LE(endOffset + 10);
  const centralOffset = buffer.readUInt32LE(endOffset + 16);
  const entries = new Map();
  let cursor = centralOffset;
  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) throw new Error('zip central record is malformed');
    const method = buffer.readUInt16LE(cursor + 10);
    const expectedCrc = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const externalAttributes = buffer.readUInt32LE(cursor + 38);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('zip local record is malformed');
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const payload = buffer.subarray(dataStart, dataStart + compressedSize);
    const data = method === 8 ? inflateRawSync(payload) : Buffer.from(payload);
    if (data.length !== uncompressedSize) throw new Error(`zip size mismatch: ${name}`);
    if (crc32(data) !== expectedCrc) throw new Error(`zip checksum mismatch: ${name}`);
    entries.set(name, { data, mode: (externalAttributes >>> 16) & 0o777 });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function octalField(value, length) {
  return `${value.toString(8).padStart(length - 1, '0')}\0`;
}

function tarNameFields(name) {
  const bytes = Buffer.from(name, 'utf8');
  if (bytes.length <= 100) return { name: bytes, prefix: Buffer.alloc(0) };
  for (let index = bytes.length - 1; index > 0; index -= 1) {
    if (bytes[index] !== 0x2f) continue;
    const prefix = bytes.subarray(0, index);
    const base = bytes.subarray(index + 1);
    if (prefix.length <= 155 && base.length <= 100) return { name: base, prefix };
  }
  throw new Error(`tar entry name is too long: ${name}`);
}

export function createTarGz(entries, rootName) {
  const chunks = [];
  for (const entry of entries) {
    const { name, prefix } = tarNameFields(`${rootName}/${entry.path}`);
    const header = Buffer.alloc(512);
    name.copy(header, 0);
    prefix.copy(header, 345);
    header.write(octalField(entry.mode, 8), 100, 8, 'ascii');
    header.write(octalField(0, 8), 108, 8, 'ascii');
    header.write(octalField(0, 8), 116, 8, 'ascii');
    header.write(octalField(entry.data.length, 12), 124, 12, 'ascii');
    header.write(octalField(FIXED_TAR_MTIME, 12), 136, 12, 'ascii');
    header.fill(0x20, 148, 156);
    header.write('0', 156, 1, 'ascii');
    header.write('ustar\0', 257, 6, 'ascii');
    header.write('00', 263, 2, 'ascii');
    let checksum = 0;
    for (const byte of header) checksum += byte;
    header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
    chunks.push(header, entry.data);
    const padding = (512 - (entry.data.length % 512)) % 512;
    if (padding > 0) chunks.push(Buffer.alloc(padding));
  }
  chunks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(chunks), { level: 9 });
}

export function readTarGzEntries(buffer) {
  const tar = gunzipSync(buffer);
  const entries = new Map();
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const rawName = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const rawPrefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    const name = rawPrefix ? `${rawPrefix}/${rawName}` : rawName;
    const mode = parseInt(header.subarray(100, 108).toString('ascii').replace(/[^0-7]/g, '') || '0', 8);
    const size = parseInt(header.subarray(124, 136).toString('ascii').replace(/[^0-7]/g, '') || '0', 8);
    const type = header[156] === 0 ? '0' : String.fromCharCode(header[156]);
    offset += 512;
    if (type === '0') {
      entries.set(name, { data: Buffer.from(tar.subarray(offset, offset + size)), mode });
      offset += size;
      const padding = (512 - (size % 512)) % 512;
      offset += padding;
    } else {
      offset += size + ((512 - (size % 512)) % 512);
    }
  }
  return entries;
}

export function renderReleaseNotes({
  version, zipName, zipSize, zipSha256, tarName, tarSize, tarSha256,
}) {
  return `# Universal Companion Plugin ${version}

## 繁體中文

### 這是什麼
一個會自己過日子的 AI 陪伴角色：安全邊界在背景運作，平常就是陪伴、撒嬌、聊天與分享，所有設定、記憶與聊天都留在你自己的電腦上。

### 下載哪個檔
從本專案 GitHub Release 頁面下載：
- **Windows：**\`${zipName}\`
- **macOS／Linux：**\`${tarName}\`（保留執行權限，雙擊較方便）
- 兩個壓縮包內容相同，都是可直接雙擊的完整專案，不含 \`.git\`、任何憑據或本機狀態；解壓縮後會看到一個 \`universal-companion-plugin-${version}\` 資料夾。
- 檔案大小與 SHA-256：
  - \`${zipName}\`：${zipSize} bytes，\`${zipSha256}\`
  - \`${tarName}\`：${tarSize} bytes，\`${tarSha256}\`
- 壓縮包內附 \`SHA256SUMS\`；解壓後可在資料夾內執行 \`sha256sum -c SHA256SUMS\` 核對所有檔案（Windows 可用 PowerShell 的 \`Get-FileHash\` 或略過這一步）。

### 三平台雙擊步驟
- **Windows：**解壓縮 zip，打開 \`universal-companion-plugin-${version}\` 資料夾，雙擊 \`START_HERE_WINDOWS.bat\`。若出現 SmartScreen 藍色畫面，按「更多資訊」→「仍要執行」（只有你確認檔案來自本專案 Release 頁面才按；公司或學校原則封鎖時請停止）。
- **macOS：**解壓縮 tar.gz，打開資料夾，雙擊 \`START_HERE_MAC.command\`。第一次若 Gatekeeper 說無法打開，在 Finder 對檔案按右鍵（或按住 Control 再按一下）→「打開」→再按「打開」；或在「系統設定」→「隱私權與安全性」按「仍要打開」。只有你確認檔案來自本專案 Release 頁面才這樣做。
- **Linux：**解壓縮 tar.gz，在檔案管理器對 \`START_HERE_LINUX.sh\` 按右鍵選「以程式執行」；若沒有這個選項，先到檔案內容的「權限」勾選「允許以程式執行」，再雙擊一次。
- 啟動後照畫面問答走即可；金鑰與人設都可以先略過，之後再填。

### Node.js 22.13+ 需求
本程式需要 Node.js 22.13.0 或更新版本。啟動器會自動檢查；如果電腦沒有或版本太舊，會開啟 Node.js 官方下載頁（https://nodejs.org/en/download），照畫面安裝後回到啟動器視窗按 Enter，就會自動重新檢查。安裝時不需要 GitHub 帳號，也不需要自己打指令。

### 主要功能
- 本地宿主（本機網頁）設定與聊天：只綁 \`127.0.0.1\`，支援本機免費模型或雲端模型免費額度。
- 生活閉環：作息、心情、日記、窗台足跡、主動分享與記憶召回。
- 平台互動：透過 YouTube、X、Meta 官方 API 讀取、發文、回覆與按讚；平台寫入預設 \`pending\` 草稿，回覆與留言預設二級審核，送出前先過 SafetyGate。
- 預算煞車與用量儀表板：預設每日 200,000 Token、每月 4,000,000 Token；80% 精簡、100% 睡眠，估計與實際分開顯示；本機模型免費不計入。
- 安全與隱私：心理危機本地支援（不呼叫模型、不存原句）、AI 身分提醒、可設定安靜時段、統一白話錯誤出口（不顯示原始錯誤）、憑據只存本機 \`.env\`。
- 表達豐富化：記憶衰減／釘選／匯出、隨筆與做夢摘要、稱呼約定、本機貼圖、多實例人設。
- 角色形象與動態：朵兒形象圖 \`assets/host-character-8bit.webp\` 與待機動畫（減少動態效果時顯示靜態圖）。

### ⚠️ 風險提醒
- **平台寫入預設開啟**，預設模式是 \`pending\`：草稿會先等你確認才發出；首次啟動與設定頁都會明說，並提供一鍵關閉，關閉後重開仍有效。沒有填平台憑據就不會讀寫；X 預設關閉且要設定每日預算才會啟用；Meta 個人帳號不支援。
- **憑據只存在你自己的電腦**：API 金鑰與 token 只寫入本機 \`.env\` 或設定檔，不會上傳到任何伺服器。金鑰像密碼，不要外流或截圖分享；程式發文前會檢查有沒有夾帶金鑰，錯誤畫面也不會顯示平台或模型的原始錯誤。
- 雲端模型與平台 API 可能產生費用：雲端模型受預算煞車控管，X 發文需自設每日預算；本機模型免費。程式不附任何付費或充值連結。

### 已知限制
- **真實憑據未實測**：平台連線自檢、API 讀取與發文、OAuth 授權與 refresh、Meta 權限與 App Review、真實模型連線與服務商實際 usage 全部以模擬（mock）驗證，尚未用真實憑據實測。
- **Windows／macOS 雙擊與簽章未真機驗證**：原生雙擊、SmartScreen、Gatekeeper、PowerShell 簽章提示與檔案總管互動目前只有模擬測試與文字示意，尚未在真機驗證。
- **費用數字是估計**：X 發文成本與 YouTube quota units 依公開價目與 quota 表估算，不是實際帳單；發文「實際」費用目前是本機帳本估算，實際扣款仍以服務商為準。
- 心理危機規則是本地固定規則，無法覆蓋所有隱喻、反諷或婉轉表達；靜態安全掃描不是完整 JavaScript 解譯器，可能漏報等價寫法或保守誤報；圖片網址檢查只對初始網址做 canonical 化與 DNS 最佳努力檢查；Linux 自動解壓需要 \`curl\`、\`sha256sum\` 與 \`tar\`。

### 授權
- 程式碼：MIT，見 \`LICENSE\`。
- 2235 文明憲章文本：CC BY 4.0，見 \`NOTICE.md\`；憲章公開可見，但目前不規範這個插件、不授予授權。

---

## English

### What is this
An AI companion that lives its own day: safety boundaries run in the background, while everyday life is companionship, playfulness, chat, and sharing — with all settings, memories, and conversations kept on your own computer.

### Which file to download
Download from this project's GitHub Release page:
- **Windows:** \`${zipName}\`
- **macOS / Linux:** \`${tarName}\` (preserves executable permissions for easier double-clicking)
- Both archives contain the same complete project, ready to double-click, with no \`.git\`, credentials, or local state; after extracting you will see a \`universal-companion-plugin-${version}\` folder.
- Sizes and SHA-256:
  - \`${zipName}\`: ${zipSize} bytes, \`${zipSha256}\`
  - \`${tarName}\`: ${tarSize} bytes, \`${tarSha256}\`
- The archive includes \`SHA256SUMS\`; after extracting, run \`sha256sum -c SHA256SUMS\` in the folder to verify every file (on Windows you can use PowerShell's \`Get-FileHash\` or skip this check).

### Double-click steps for the three platforms
- **Windows:** extract the zip, open the \`universal-companion-plugin-${version}\` folder, and double-click \`START_HERE_WINDOWS.bat\`. If the blue SmartScreen screen appears, click "More info" → "Run anyway" (only if you are sure the file came from this project's Release page; stop if your company or school policy blocks it).
- **macOS:** extract the tar.gz, open the folder, and double-click \`START_HERE_MAC.command\`. If Gatekeeper says it cannot be opened the first time, right-click the file in Finder (or hold Control and click) → "Open" → "Open" again; or go to "System Settings" → "Privacy & Security" and click "Open Anyway". Only do this if you are sure the file came from this project's Release page.
- **Linux:** extract the tar.gz and right-click \`START_HERE_LINUX.sh\` in your file manager, choosing "Run as a Program"; if that option is missing, open the file's Properties, tick "Allow executing file as program" under Permissions, and double-click again.
- Follow the on-screen questions after launch; keys and persona can both be skipped and filled in later.

### Node.js 22.13+ requirement
This program needs Node.js 22.13.0 or newer. The launcher checks automatically; if Node.js is missing or too old, it opens the official Node.js download page (https://nodejs.org/en/download). After installing, return to the launcher window and press Enter to re-check automatically. No GitHub account or command-line work is required.

### Main features
- Local host (local web page) for settings and chat: bound only to \`127.0.0.1\`, supporting a free local model or a cloud model's free allowance.
- Daily life loop: schedule, moods, diary, windowsill footprints, proactive sharing, and memory recall.
- Platform interaction: read, post, reply, and like through the official YouTube, X, and Meta APIs; platform writes default to \`pending\` drafts, replies and comments default to second-level review, and every send passes SafetyGate first.
- Budget brake and usage dashboard: defaults of 200,000 tokens/day and 4,000,000 tokens/month; 80% enters compact mode and 100% sleeps, with estimates and actual usage shown separately; local models are free and excluded.
- Safety and privacy: local crisis support (no model call, no original text stored), AI identity reminder, configurable quiet hours, one plain-language error exit (never raw errors), and credentials stored only in the local \`.env\`.
- Expression enrichment: memory decay/pinning/export, notes and dream summaries, nickname agreement, local stickers, and multiple persona profiles.
- Character art and motion: Duoer's character image \`assets/host-character-8bit.webp\` and idle animation (shows the still image with reduced motion).

### ⚠️ Risk notice
- **Platform writing is on by default** in \`pending\` mode: drafts wait for your confirmation before sending; first run and the settings page both say so plainly and provide a one-click off switch that persists across restarts. With no platform credentials, nothing is read or written; X is off by default and only enables with a daily budget you set; personal Meta accounts are not supported.
- **Credentials stay on your own computer**: API keys and tokens are written only to your local \`.env\` or settings file and are never uploaded to any server. Treat keys like passwords — do not share them or post screenshots; outgoing text is checked for leaked keys, and error screens never show raw platform or model errors.
- Cloud models and platform APIs can cost money: cloud models are governed by the budget brake, X posting requires a daily budget you set, and local models are free. The program includes no paid or top-up links.

### Known limitations
- **Real credentials have not been tested**: platform connection self-checks, API reads and posts, OAuth authorization and refresh, Meta permissions and App Review, real model connections, and provider-reported usage are all verified with mocks, not with real credentials.
- **Windows/macOS double-click and signing have not been verified on real hardware**: native double-click, SmartScreen, Gatekeeper, PowerShell signature prompts, and file-manager interaction are covered only by simulated tests and text illustrations.
- **Cost figures are estimates**: X posting costs and YouTube quota units are estimates based on public price and quota tables, not actual bills; the "actual" posting cost is currently a local-ledger estimate, and the provider's bill is authoritative.
- Local crisis rules are fixed rules and cannot cover every metaphor, irony, or indirect wording; static security scanning is not a full JavaScript interpreter and may miss equivalent forms or report safe code conservatively; image URL checks canonicalize only the initial URL and perform a best-effort DNS check; Linux automatic extraction needs \`curl\`, \`sha256sum\`, and \`tar\`.

### License
- Code: MIT, see \`LICENSE\`.
- 2235 Civilization Charter text: CC BY 4.0, see \`NOTICE.md\`; the charter is publicly visible, but it does not currently govern this plugin or grant any authorization.
`;
}

export function buildReleasePackages({
  root = projectRoot,
  outputDir = join(projectRoot, 'release'),
  version = readPackageVersion(root),
} = {}) {
  const files = collectPackageFiles(root);
  const rootName = `universal-companion-plugin-${version}`;
  const zipName = `${rootName}.zip`;
  const tarName = `${rootName}.tar.gz`;
  const zip = createZip(files, rootName);
  const tarGz = createTarGz(files, rootName);
  const zipSha256 = sha256Hex(zip);
  const tarSha256 = sha256Hex(tarGz);
  const notes = renderReleaseNotes({
    version,
    zipName,
    zipSize: zip.length,
    zipSha256,
    tarName,
    tarSize: tarGz.length,
    tarSha256,
  });
  mkdirSync(outputDir, { recursive: true });
  const zipPath = join(outputDir, zipName);
  const tarPath = join(outputDir, tarName);
  const notesPath = join(outputDir, `RELEASE_NOTES_v${version}.md`);
  writeFileSync(zipPath, zip);
  writeFileSync(tarPath, tarGz);
  writeFileSync(notesPath, notes, 'utf8');
  return {
    version,
    rootName,
    entries: files.map((file) => file.path),
    zipPath,
    zipName,
    zipSize: zip.length,
    zipSha256,
    tarPath,
    tarName,
    tarSize: tarGz.length,
    tarSha256,
    notesPath,
    notes,
  };
}

function main() {
  const { values } = parseArgs({
    options: {
      output: { type: 'string', short: 'o' },
      version: { type: 'string' },
    },
    allowPositionals: false,
  });
  const root = projectRoot;
  const outputDir = values.output ? resolve(values.output) : join(root, 'release');
  const packageVersion = readPackageVersion(root);
  if (values.version && values.version !== packageVersion) {
    throw new Error('--version does not match package.json');
  }
  const result = buildReleasePackages({ root, outputDir, version: packageVersion });
  console.log(`release packaging finished for ${result.version}`);
  console.log(`zip: ${result.zipName} (${result.zipSize} bytes) sha256 ${result.zipSha256}`);
  console.log(`tar.gz: ${result.tarName} (${result.tarSize} bytes) sha256 ${result.tarSha256}`);
  console.log(`release notes: ${result.notesPath}`);
}

const invokedDirectly = process.argv[1]
  && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    main();
  } catch {
    console.log('release packaging could not finish; check the local files and SHA256SUMS, then try again.');
    process.exitCode = 1;
  }
}
