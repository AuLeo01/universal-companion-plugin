import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const manifestPath = join(projectRoot, 'SHA256SUMS');
const executableDirectories = ['src', 'test', 'scripts'];
const localRecordPath = 'local-records/records.txt';
const binaryExtensionPattern = /\.(?:webp|png|jpe?g|gif|ico|mp4)$/i;
function isBinaryPath(relativePath) {
  return binaryExtensionPattern.test(relativePath);
}

function fail(message) {
  console.error(`完整性檢查失敗：${message}`);
  process.exit(1);
}

function walk(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolutePath = join(directory, entry.name);
    if (entry.isSymbolicLink()) {
      const relativePath = relative(projectRoot, absolutePath).split(sep).join('/');
      fail(`執行目錄不允許符號連結：${relativePath}`);
    }
    if (entry.isDirectory()) files.push(...walk(absolutePath));
    else if (entry.isFile()) files.push(absolutePath);
    else {
      const relativePath = relative(projectRoot, absolutePath).split(sep).join('/');
      fail(`執行目錄包含不支援的檔案類型：${relativePath}`);
    }
  }
  return files;
}

let manifest;
try {
  manifest = readFileSync(manifestPath, 'utf8');
} catch {
  fail('找不到 SHA256SUMS。請確認下載來源並重新取得完整安裝包。');
}

const entries = new Map();
for (const [index, line] of manifest.split(/\r?\n/).entries()) {
  if (line.trim() === '') continue;
  const match = /^([a-f0-9]{64})  ([^\r\n]+)$/.exec(line);
  if (!match) fail(`SHA256SUMS 第 ${index + 1} 行格式錯誤。`);

  const [, expectedHash, relativePath] = match;
  const absolutePath = resolve(projectRoot, relativePath);
  const fromRoot = relative(projectRoot, absolutePath);
  const canonicalPath = fromRoot.split(sep).join('/');
  if (
    relativePath === 'SHA256SUMS'
    || relativePath.includes('\\')
    || isAbsolute(relativePath)
    || fromRoot === ''
    || fromRoot === '..'
    || fromRoot.startsWith(`..${sep}`)
    || relativePath !== canonicalPath
  ) {
    fail(`manifest 含有不允許或非標準的路徑：${relativePath}`);
  }
  if (entries.has(relativePath)) fail(`manifest 有重複項目：${relativePath}`);
  entries.set(relativePath, expectedHash);
}

if (entries.size === 0) fail('SHA256SUMS 沒有可驗證的檔案。');

for (const directory of executableDirectories) {
  for (const absolutePath of walk(join(projectRoot, directory))) {
    const relativePath = relative(projectRoot, absolutePath).split(sep).join('/');
    if (!entries.has(relativePath)) {
      fail(`SHA256SUMS 未列出執行目錄檔案：${relativePath}`);
    }
  }
}

for (const [relativePath, expectedHash] of entries) {
  let content;
  try {
    content = readFileSync(join(projectRoot, relativePath));
  } catch {
    fail(`缺少 manifest 列出的檔案：${relativePath}`);
  }
  if (relativePath === localRecordPath) continue; // shipped blank; local content is not integrity-checked
  let actualHash;
  if (isBinaryPath(relativePath)) {
    // Binary files are hashed as raw bytes so `sha256sum -c` matches the
    // manifest and any single-byte change is detected.
    actualHash = createHash('sha256').update(content).digest('hex');
  } else {
    // Hash the canonical text form so checkout line-ending conversion
    // (bat/ps1 to CRLF, everything else to LF) does not cause false
    // integrity failures. Missing final newlines are part of the file bytes
    // and are not added, so every manifest entry matches `sha256sum -c`.
    let text = content.toString('utf8').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (/\.(bat|ps1)$/.test(relativePath)) text = text.replace(/\n/g, '\r\n');
    actualHash = createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
  }
  if (actualHash !== expectedHash) {
    fail(`檔案與 manifest 不符：${relativePath}。請重新下載完整安裝包。`);
  }
}

console.log(`完整性檢查通過：已比對 ${entries.size} 個檔案的 SHA-256，且 src/test/scripts 無漏列檔案。`);
