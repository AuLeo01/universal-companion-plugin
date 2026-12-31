#!/usr/bin/env node
// Build reproducible release archives from SHA256SUMS without third-party
// dependencies. The zip writer and the tar.gz writer use only Node built-ins,
// so the same command works on Windows, macOS, and Linux.
import { createHash } from 'node:crypto';
import {
  lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { deflateRawSync, gunzipSync, gzipSync, inflateRawSync } from 'node:zlib';

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const BINARY_PATTERN = /\.(?:webp|png|jpe?g|gif|ico|mp4)$/i;
const EXECUTABLE_PATHS = new Set(['START_HERE_MAC.command', 'START_HERE_LINUX.sh']);
const FORBIDDEN_SEGMENTS = new Set(['.git', 'node_modules', 'coverage', '.ucp-local-state']);
const EXCLUDED_SCAN_DIRS = new Set(['.git', 'node_modules', 'coverage', '.ucp-local-state', 'release']);
const FIXED_ZIP_TIME = 0;
const FIXED_ZIP_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;
const LOCAL_RECORD_PATH = 'local-records/records.txt';
const FIXED_TAR_MTIME = 1767225600; // 2026-01-01T00:00:00Z

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function isReleasePath(relativePath) {
  return relativePath.split('/').some((part) => part.toLowerCase() === 'release');
}

function packagingError(message, relativePath) {
  const failure = new Error(relativePath ? `${message}: ${relativePath}` : message);
  if (relativePath) failure.relativePath = relativePath;
  return failure;
}

function scanForSymlinks(directory, relativeDir = '') {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (EXCLUDED_SCAN_DIRS.has(entry.name.toLowerCase())) continue;
    const relativePath = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
    const absolutePath = join(directory, entry.name);
    const stats = lstatSync(absolutePath);
    if (stats.isSymbolicLink()) {
      throw packagingError('release packaging stopped: symbolic link is not allowed', relativePath);
    }
    if (stats.isDirectory()) {
      scanForSymlinks(absolutePath, relativePath);
    } else if (!stats.isFile()) {
      throw packagingError('release packaging stopped: unsupported file type', relativePath);
    }
  }
}

function assertNoSymlinkPath(root, relativePath) {
  let current = root;
  for (const part of relativePath.split('/')) {
    current = join(current, part);
    let stats;
    try {
      stats = lstatSync(current);
    } catch {
      throw packagingError('SHA256SUMS file is missing', relativePath);
    }
    if (stats.isSymbolicLink()) {
      throw packagingError('release packaging stopped: symbolic link is not allowed', relativePath);
    }
  }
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
  assertNoSymlinkPath(root, 'SHA256SUMS');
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
    if (isReleasePath(relativePath)) continue;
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

export function assertLocalDataIntegrity(root) {
  let raw;
  try {
    raw = readFileSync(join(root, ...LOCAL_RECORD_PATH.split('/')));
  } catch {
    throw new Error('local data integrity check failed');
  }
  if (raw.length !== 0) throw new Error('local data integrity check failed');
}

export function collectPackageFiles(root) {
  assertLocalDataIntegrity(root);
  scanForSymlinks(root);
  const entries = parseManifest(root);
  const files = [];
  for (const entry of entries) {
    assertNoSymlinkPath(root, entry.path);
    let raw;
    try {
      raw = readFileSync(join(root, ...entry.path.split('/')));
    } catch {
      throw packagingError('SHA256SUMS file is missing', entry.path);
    }
    const data = entry.path === LOCAL_RECORD_PATH ? Buffer.alloc(0) : normalizeText(entry.path, raw);
    if (sha256Hex(data) !== entry.hash) {
      throw packagingError('file does not match SHA256SUMS', entry.path);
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

### 歡迎，這是給想養一位陪伴角色的你
這是一個會自己過日子的 AI 陪伴角色：她叫朵兒，平常會聊天、撒嬌、分享生活，也會有自己的作息、心情、日記和窗台小足跡。設定、記憶和聊天都留在你自己的電腦裡，安全邊界在背景安靜運作。

### 先下載哪個檔案？
到本專案的 GitHub Release 頁面，依照你的電腦選一個：
- **Windows：**下載 \`${zipName}\`
- **macOS／Linux：**下載 \`${tarName}\`（保留執行權限，雙擊比較方便）
- 兩個壓縮包內容一樣，都是解壓後就能用的完整專案，不會夾帶 \`.git\`、任何憑據或你的本機狀態。解壓後會看到一個 \`universal-companion-plugin-${version}\` 資料夾。
- 檔案大小與 SHA-256（可以把 SHA-256 想成檔案的「指紋」，用來確認下載到的檔案沒有被換過）：
  - \`${zipName}\`：${zipSize} bytes，\`${zipSha256}\`
  - \`${tarName}\`：${tarSize} bytes，\`${tarSha256}\`
- 壓縮包裡附有 \`SHA256SUMS\`。解壓後在資料夾內執行 \`sha256sum -c SHA256SUMS\`，就能一次核對所有檔案的指紋（Windows 可用 PowerShell 的 \`Get-FileHash\`，或先略過這一步）。
- 小提醒：解壓後的 \`INSTALL-ME-FIRST_zh-TW.md\`／\`INSTALL-ME-FIRST_en.md\` 也寫了同樣的下載與啟動步驟；如果兩邊寫的不一樣，請以本頁步驟為準。

### 第一次見面：三個平台怎麼開始

**Windows**
1. 對下載的 \`${zipName}\` 按右鍵，選「解壓縮全部」。
2. 打開解壓後的 \`universal-companion-plugin-${version}\` 資料夾。
3. 雙擊 \`START_HERE_WINDOWS.bat\`。
4. 如果跳出藍色的 SmartScreen 警告（Windows 對較新、較少人下載的程式常會先提醒），按「更多資訊」→「仍要執行」。只有你確認檔案來自本專案 Release 頁面才按；如果公司或學校電腦原則不允許，請停在這裡。
5. 看到文字視窗後，照下面的「第一次啟動會看到什麼」走。

**macOS**
1. 雙擊下載的 \`${tarName}\` 解壓縮。
2. 打開 \`universal-companion-plugin-${version}\` 資料夾。
3. 雙擊 \`START_HERE_MAC.command\`。
4. 第一次若 Gatekeeper（macOS 的安全檢查）說無法打開，請在 Finder 對檔案按右鍵（或按住 Control 再按一下）→「打開」→再按「打開」；也可以到「系統設定」→「隱私權與安全性」按「仍要打開」。只有你確認檔案來自本專案 Release 頁面才這樣做。
5. 看到文字視窗後，照下面的「第一次啟動會看到什麼」走。

**Linux**
1. 用檔案管理器解壓縮下載的 \`${tarName}\`。
2. 打開 \`universal-companion-plugin-${version}\` 資料夾。
3. 對 \`START_HERE_LINUX.sh\` 按右鍵，選「以程式執行」。
4. 如果沒有「以程式執行」這個選項，先到檔案內容的「權限」勾選「允許以程式執行」，再雙擊一次。
5. 看到文字視窗後，照下面的「第一次啟動會看到什麼」走。

**第一次啟動會看到什麼（三個平台大致相同）**
三個平台大致相同；Windows 與 macOS 在無法確認 Node.js 簽章時，可能會多問一次要不要繼續使用（Y/N），Linux 沒有這一關。
1. 啟動器會先檢查 Node.js 22.13.0 或更新版本。若沒有或版本太舊，它會自動打開官方下載頁（https://nodejs.org/en/download）：Windows 選 Windows Installer（.msi）、macOS 選 macOS Installer（.pkg）、Linux 下載 Linux Binary（.tar.xz）到 Downloads。Linux 不用自己解壓縮，啟動器會核對官方 SHA-256 後自動解壓到你的本機使用者資料夾（需要系統有 \`curl\`、\`sha256sum\`、\`tar\`；若沒有，請改用系統的圖形軟體管理器安裝 Node.js）。安裝完成後回到文字視窗按 Enter，啟動器會重新檢查。
2. 檢查通過後，它會先跑本機檢查、下載官方檔案到你的「文件」資料夾，再跑一次官方檢查；一般電腦大約需要 5–10 分鐘，較慢的電腦可能要十幾分鐘或更久（依電腦速度與網路而定）。文字視窗會一行一行顯示進度；檢查沒有固定時間上限，請讓它繼續跑、不要關閉視窗，不用自己打指令，也不用 \`npm install\`。真的想停下來時，隨時按 Ctrl+C 即可。
3. 跑完後會看到一連串設定問題（平台金鑰、安靜時段、時區、人設）。想先試試看，全部都可以直接按 Enter 略過或使用預設值，之後在設定頁慢慢補；時區若抓到系統時區，按 Enter 會直接使用，抓不到時按 Enter 會先略過，之後可在設定頁選。
4. 最後一題問「要現在開啟本地宿主看看嗎？（y/N）：」時，輸入 \`y\` 再按 Enter。
5. 成功時，文字視窗會顯示「本機網頁：http://127.0.0.1:...」和「按 Ctrl+C 或關閉此視窗即可結束」，瀏覽器通常會自動打開這個只有你這台電腦連得到的本機網頁。若瀏覽器沒有自動打開，把文字視窗顯示的網址貼到瀏覽器即可。
6. 文字視窗也會顯示安裝位置（在你的「文件」資料夾）；以後要再開，打開那個資料夾，雙擊同一個 \`START_HERE_*\` 啟動檔即可。

### 第一次打開會填什麼？
- 畫面會問你要用哪一種模型、要不要填平台金鑰、要不要設定人設與安靜時段。這些都可以先略過，之後在設定頁慢慢補。
- 本程式需要 Node.js 22.13.0 或更新版本。Node.js 是一個免費的執行程式，安裝它不會收費，也不需要 GitHub 帳號。啟動器會自動檢查；如果電腦沒有或版本太舊，會幫你打開 Node.js 官方下載頁（https://nodejs.org/en/download），照畫面安裝後回到啟動器視窗按 Enter，就會重新檢查。
- 想先免費試試，可以選本機模型；想用更會聊的雲端模型，再填入自己的金鑰即可。

### 費用怎麼控制？
- 雲端模型可能依用量收費，本機模型免費、不計入預算。程式內建「預算煞車」：預設每天 200,000 Token、每月 4,000,000 Token（Token 是模型計算文字用量的單位，約可想成一小段字詞；額度可在設定頁調整）。
- 用到每日或每月上限的 80% 時，朵兒會自動進入精簡模式：少帶一點上下文、回覆短一些、暫停主動聯繫與平台抓取，但聊天照常。
- 用到 100% 時會進入睡眠：停止呼叫模型、不發文，也不會假裝還在陪你，固定只會說「我餓到無法動了，去睡覺囉」。醒來後會報平安。
- 用量儀表板會用白話顯示今日與本月用量、預算比例、各模型用了多少，並把「估計」和「實際回報」分開列；沒有實際回報時會直接標示。
- 程式不附任何付費、儲值或充值連結；需要付費的服務都由你自己在原服務商設定。X（Twitter）預設關閉，要自己設定每日預算才會啟用；Meta 個人帳號目前不支援。
- 想停下來時，隨時按 Ctrl+C 或關閉啟動器視窗即可停止程式；停止後不會再呼叫模型或發文。

### 安全與隱私：鑰匙和資料放在哪裡？
- **平台寫入預設開啟**：第一次啟動與設定頁都會明說，預設會把平台貼文、回覆與留言先存成「待你確認的草稿」，你按了才會送出；回覆與留言預設還要再過一層人工審核。設定頁有一鍵關閉，關閉後重新開啟程式仍然有效。沒有填平台金鑰就不會讀寫平台。想讓程式完全停下來時，隨時按 Ctrl+C 或關閉啟動器視窗即可停止；關閉瀏覽器分頁不會停止程式。
- 所有平台貼文、回覆與留言送出前都會先過本機安全檢查（SafetyGate），避免把不該送出的內容或金鑰帶出去。
- **金鑰只留在你自己的電腦**：API 金鑰與 token 只寫入本機 \`.env\` 或設定檔，不會上傳到任何伺服器。金鑰就像只放在自己電腦裡的鑰匙，請不要外流或截圖分享；程式送出前會檢查文字有沒有夾帶金鑰，發生錯誤時也只顯示白話說明，不會顯示平台或模型的原始錯誤。
- 心理危機支援在本機用固定規則判斷，不呼叫模型，也不把訊息送給第三方；危機事件紀錄只保存分級與時間，不保存原句。不過，你輸入的原句仍可能留在窗台日記、草稿副本或平台既有的紀錄裡，這些位置不在危機事件紀錄的保證範圍內。
- 另外有 AI 身分提醒、可設定的安靜時段，以及統一的錯誤出口（不顯示原始錯誤）。

### 主要功能
- 本機網頁：只綁定 \`127.0.0.1\`（只有你自己的電腦連得到），用瀏覽器就能設定與聊天。
- 生活閉環：作息、心情、日記、窗台足跡、主動分享與記憶召回。
- 平台互動：透過 YouTube、X、Meta 的官方 API 讀取、發文、回覆與按讚，送出前先過安全檢查。
- 預算煞車與用量儀表板：80% 精簡、100% 睡眠，估計與實際分開顯示，本機模型免費不計入。
- 表達豐富化：記憶衰減／釘選／匯出、隨筆與做夢摘要、稱呼約定、本機貼圖、多實例人設。
- 角色形象與動態：朵兒形象圖在 \`assets/host-character-8bit.webp\`，並有待機動畫；開啟「減少動態效果」時會顯示靜態圖。

### 先說清楚：目前的已知限制
- **真實憑據尚未實測**：平台連線自檢、API 讀取與發文、OAuth 授權與 refresh、Meta 權限與 App Review、真實模型連線與服務商回報的用量，目前都用模擬（mock）驗證，還沒有用真實憑據跑過。
- **Windows／macOS 雙擊與簽章尚未真機驗證**：原生雙擊、SmartScreen、Gatekeeper、PowerShell 簽章提示與檔案總管互動，目前只有模擬測試與文字示意，尚未在真機上驗證。
- **費用數字是估計**：X 發文成本與 YouTube quota units 是依公開價目與 quota 表估算，不是實際帳單；發文的「實際」費用目前仍是本機帳本估算，實際扣款以服務商為準。
- 心理危機規則是本機固定規則，無法涵蓋所有隱喻、反諷或婉轉說法；靜態安全掃描不是完整的 JavaScript 解譯器，可能漏掉等價寫法，或對安全程式碼保守誤報；圖片網址檢查只會正規化初始網址並做盡力而為的 DNS 檢查；Linux 自動解壓需要 \`curl\`、\`sha256sum\` 與 \`tar\`。
- 平台寫入關閉後，已存在的平台端內容不會被自動刪除；刪除與修改仍以各平台為準。

### 遇到問題怎麼辦？
- 先看啟動器視窗的訊息；它會用白話告訴你下一步，不會顯示原始錯誤。
- 如果 Node.js 版本太舊，照啟動器打開的官方下載頁安裝新版本，再回視窗按 Enter。
- 如果畫面說檢查被中斷（例如按到 Ctrl+C），直接重新雙擊啟動檔再跑一次即可。
- 如果畫面說檢查沒有通過，往上看標示 ✖ 的失敗那幾行；如果是測試失敗，記下第一個失敗的測試名稱，重新執行仍失敗再回報。不要因為畫面提到 Node.js 就去重裝 Node.js。
- 如果防毒或系統提示擋住啟動檔，只有在你確認檔案來自本專案 Release 頁面時才選擇繼續；不確定就先停下，不要關閉防毒。
- 詳細設定與行為可以看解壓後的 \`README.md\` 與 \`docs/\` 資料夾；需要技術細節時再讀即可。

### 授權
- 程式碼：MIT，見 \`LICENSE\`。
- 2235 文明憲章文本：CC BY 4.0，見 \`NOTICE.md\`；憲章公開可見，但目前不規範這個插件、也不授予任何授權。

### 給開發者看的附錄
- 壓縮包以 \`SHA256SUMS\` 列出的檔案為準，內含 \`SHA256SUMS\` 本身，不含 \`.git\`、憑據、本機狀態或 \`release/\` 產物；所有檔案以固定時間戳打包，重跑會得到相同雜湊。
- 執行環境為 Node.js 22.13.0 以上、零第三方依賴；安全檢查、預算煞車、錯誤分類與危機規則都在本機執行。
- 平台上傳與模型呼叫在自動化測試中使用 mock；實際服務商回報的用量與計費仍以服務商為準。

---

## English

### Welcome — this is for you if you want to raise a companion
This is an AI companion who lives her own day: her name is Duoer (朵兒), and she chats, acts playful, shares everyday life, and keeps her own schedule, moods, diary, and little footprints on the windowsill. Settings, memories, and conversations stay on your own computer, while safety boundaries run quietly in the background.

### Which file should I download?
Go to this project's GitHub Release page and choose the file for your computer:
- **Windows:** download \`${zipName}\`
- **macOS / Linux:** download \`${tarName}\` (preserves executable permissions for easier double-clicking)
- Both archives contain the same complete project, ready to use after extracting, with no \`.git\`, credentials, or local state; after extracting you will see a \`universal-companion-plugin-${version}\` folder.
- Sizes and SHA-256 (think of SHA-256 as the file's fingerprint, used to confirm the download was not swapped):
  - \`${zipName}\`: ${zipSize} bytes, \`${zipSha256}\`
  - \`${tarName}\`: ${tarSize} bytes, \`${tarSha256}\`
- The archive includes \`SHA256SUMS\`; after extracting, run \`sha256sum -c SHA256SUMS\` in the folder to check every file's fingerprint at once (on Windows you can use PowerShell's \`Get-FileHash\` or skip this step for now).
- A small note: the \`INSTALL-ME-FIRST_zh-TW.md\` / \`INSTALL-ME-FIRST_en.md\` guides inside the archive also describe the same download and start steps. If the two differ, follow the steps on this page.

### First meeting: how to start on each platform

**Windows**
1. Right-click the downloaded \`${zipName}\` and choose "Extract All".
2. Open the extracted \`universal-companion-plugin-${version}\` folder.
3. Double-click \`START_HERE_WINDOWS.bat\`.
4. If the blue SmartScreen warning appears (Windows often shows this first for newer programs fewer people have downloaded), click "More info" → "Run anyway". Only do this if you are sure the file came from this project's Release page; stop if your company or school policy does not allow it.
5. When the text window appears, follow "What happens on first launch" below.

**macOS**
1. Double-click the downloaded \`${tarName}\` to extract it.
2. Open the \`universal-companion-plugin-${version}\` folder.
3. Double-click \`START_HERE_MAC.command\`.
4. If Gatekeeper (macOS's built-in security check) says it cannot be opened the first time, right-click the file in Finder (or hold Control and click) → "Open" → "Open" again; or go to "System Settings" → "Privacy & Security" and click "Open Anyway". Only do this if you are sure the file came from this project's Release page.
5. When the text window appears, follow "What happens on first launch" below.

**Linux**
1. Extract the downloaded \`${tarName}\` with your file manager.
2. Open the \`universal-companion-plugin-${version}\` folder.
3. Right-click \`START_HERE_LINUX.sh\` and choose "Run as a Program".
4. If that option is missing, open the file's Properties, tick "Allow executing file as program" under Permissions, and double-click again.
5. When the text window appears, follow "What happens on first launch" below.

**What happens on first launch (mostly the same on all three platforms)**
The three platforms are mostly the same; on Windows and macOS, if the launcher cannot verify the Node.js signature, it may ask once whether to continue (Y/N); Linux does not have this step.
1. The launcher first checks for Node.js 22.13.0 or newer. If it is missing or too old, the launcher opens the official download page (https://nodejs.org/en/download): choose the Windows Installer (.msi) on Windows, the macOS Installer (.pkg) on macOS, or download the Linux Binary (.tar.xz) to Downloads on Linux. On Linux you do not need to extract it yourself: the launcher verifies the official SHA-256 and extracts it into your local user folder (this needs \`curl\`, \`sha256sum\`, and \`tar\`; if they are missing, install Node.js with your system's graphical package manager). After installing, return to the text window and press Enter to check again.
2. Once Node.js is ready, the launcher runs a local check, downloads the official files to your Documents folder, and runs another official check; on most computers this takes about 5–10 minutes, and on slower computers it may take a dozen minutes or more (depending on your computer and connection). The window shows progress line by line; there is no fixed time limit, so please let it keep running and leave the window open. You do not need to type commands or run \`npm install\`. If you really want to stop it, press Ctrl+C at any time.
3. After that you will see a series of setup questions (platform keys, quiet hours, time zone, and persona). To try things first, you can press Enter to skip or accept the defaults for all of them and fill them in later on the settings page; for the time zone, pressing Enter uses the detected system time zone when one is found, and skips it for now when none is detected so you can choose it later on the settings page.
4. At the final question, "要現在開啟本地宿主看看嗎？（y/N）：" (Do you want to open the local host now?), type \`y\` and press Enter.
5. When it succeeds, the text window shows "本機網頁：http://127.0.0.1:..." (Local page: ...) and "按 Ctrl+C 或關閉此視窗即可結束" (Press Ctrl+C or close this window to finish), and your browser usually opens the local page automatically; only this computer can reach it. If the browser does not open by itself, paste the address shown in the text window into your browser.
6. The text window also shows the installation location (in your Documents folder); to open the app again later, open that folder and double-click the same \`START_HERE_*\` launcher.

### What will it ask on first launch?
- It will ask which kind of model to use, whether to enter platform keys, and whether to set a persona and quiet hours. You can skip all of these and fill them in later on the settings page.
- This program needs Node.js 22.13.0 or newer. Node.js is a free program that runs the app; installing it costs nothing and needs no GitHub account. The launcher checks automatically; if Node.js is missing or too old, it opens the official Node.js download page (https://nodejs.org/en/download). After installing, return to the launcher window and press Enter to check again.
- To try things for free first, choose a local model; if you want a more conversational cloud model, enter your own key later.

### How do I control costs?
- Cloud models may charge based on usage; local models are free and excluded from the budget. The built-in budget brake defaults to 200,000 tokens/day and 4,000,000 tokens/month (a token is the unit models use to count text usage, roughly a small chunk of words or characters; you can adjust the limits in settings).
- At 80% of the daily or monthly limit, Duoer enters compact mode: less context, shorter replies, and no proactive outreach or platform fetching, while chat continues normally.
- At 100%, she goes to sleep: model calls stop, nothing is posted, and she does not pretend to be awake; her fixed line is 「我餓到無法動了，去睡覺囉」 ("I'm too hungry to move — going to sleep"). After recovering, she wakes up and lets you know she is back.
- The usage dashboard shows today's and this month's usage, budget ratio, and usage by model in plain language, with estimates and actual reports listed separately; when there is no actual report yet, it says so directly.
- The program includes no paid, top-up, or recharge links; paid services are set up by you with each provider. X (Twitter) is off by default and only enables after you set a daily budget; personal Meta accounts are not supported.
- You can stop the program at any time by pressing Ctrl+C or closing the launcher window; once stopped, it will not call models or post anything.

### Safety and privacy: where are keys and data?
- **Platform writing is on by default**: first run and the settings page both say so plainly. By default, platform posts, replies, and comments become drafts waiting for your confirmation and are sent only after you approve; replies and comments also have a second review layer by default. The settings page has a one-click off switch that persists across restarts. With no platform keys, nothing is read from or written to platforms. To stop the program completely, press Ctrl+C or close the launcher window at any time; closing the browser tab does not stop it.
- Every platform post, reply, and comment passes a local safety check (SafetyGate) before sending, so content or keys that should not leave stay in.
- **Credentials stay on your own computer**: API keys and tokens are written only to your local \`.env\` or settings file and are never uploaded to any server. Treat API keys and tokens like keys you keep only on your own computer — do not share them or post screenshots; outgoing text is checked for leaked keys, and error screens show only plain-language explanations, never raw platform or model errors.
- Psychological crisis support uses fixed local rules, does not call a model, and does not send messages to third parties; the crisis event record stores only the level and time, not the original wording. However, the words you typed may still remain in the windowsill diary, draft copies, or existing platform records; those locations are outside the crisis event record's guarantee.
- There is also an AI identity reminder, configurable quiet hours, and one unified plain-language error exit (never raw errors).

### Main features
- Local web page: bound only to \`127.0.0.1\` (reachable only from your own computer), so you can use settings and chat in a browser.
- Daily life loop: schedule, moods, diary, windowsill footprints, proactive sharing, and memory recall.
- Platform interaction: read, post, reply, and like through the official YouTube, X, and Meta APIs, with a safety check before every send.
- Budget brake and usage dashboard: 80% compact mode, 100% sleep, estimates and actual usage shown separately, and local models free and excluded.
- Expression enrichment: memory decay/pinning/export, notes and dream summaries, nickname agreement, local stickers, and multiple persona profiles.
- Character art and motion: Duoer's character image at \`assets/host-character-8bit.webp\` and an idle animation; with reduced motion enabled, the still image is shown.

### Honest note: known limitations for now
- **Real credentials have not been tested**: platform connection self-checks, API reads and posts, OAuth authorization and refresh, Meta permissions and App Review, real model connections, and provider-reported usage are all verified with mocks, not with real credentials.
- **Windows/macOS double-click and signing have not been verified on real hardware**: native double-click, SmartScreen, Gatekeeper, PowerShell signature prompts, and file-manager interaction are covered only by simulated tests and text illustrations.
- **Cost figures are estimates**: X posting costs and YouTube quota units are estimates based on public price and quota tables, not actual bills; the "actual" posting cost is still a local-ledger estimate, and the provider's bill is authoritative.
- Local crisis rules are fixed rules and cannot cover every metaphor, irony, or indirect wording; static security scanning is not a full JavaScript interpreter and may miss equivalent forms or report safe code conservatively; image URL checks canonicalize only the initial URL and perform a best-effort DNS check; Linux automatic extraction needs \`curl\`, \`sha256sum\`, and \`tar\`.
- Turning platform writing off does not automatically delete content already on the platform; deletion and edits remain governed by each platform.

### If something goes wrong
- Check the launcher window first; it explains the next step in plain language and never shows raw errors.
- If Node.js is too old, install the newer version from the official download page the launcher opens, then return to the window and press Enter.
- If the window says the check was interrupted (for example, you pressed Ctrl+C), just double-click the launcher again to run it once more.
- If it says a check did not pass, look up at the lines marked ✖; if it was a test failure, note the name of the first failed test, and report it if it still fails after rerunning. Do not reinstall Node.js just because the message mentions Node.js.
- If antivirus or the system blocks the launcher, continue only if you are sure the file came from this project's Release page; if unsure, stop and do not disable antivirus.
- For detailed settings and behavior, read \`README.md\` and the \`docs/\` folder after extracting; there is no need to read them until you want the technical details.

### License
- Code: MIT, see \`LICENSE\`.
- 2235 Civilization Charter text: CC BY 4.0, see \`NOTICE.md\`; the charter is publicly visible, but it does not currently govern this plugin or grant any authorization.

### Developer appendix
- The archive is based on the files listed in \`SHA256SUMS\` and includes \`SHA256SUMS\` itself; it excludes \`.git\`, credentials, local state, and \`release/\` output. All files use fixed timestamps, so rebuilding produces the same hashes.
- Runtime: Node.js 22.13.0 or newer with zero third-party dependencies; safety checks, the budget brake, error categories, and crisis rules all run locally.
- Platform uploads and model calls use mocks in automated tests; actual provider-reported usage and billing remain authoritative with the provider.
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
  } catch (caught) {
    const stoppedAt = caught && typeof caught === 'object' && typeof caught.relativePath === 'string'
      ? caught.relativePath
      : '';
    console.log(stoppedAt
      ? `release packaging stopped at ${stoppedAt}; symbolic links and unsupported files are not allowed.`
      : 'release packaging could not finish; check the local files and SHA256SUMS, then try again.');
    process.exitCode = 1;
  }
}
