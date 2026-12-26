import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, posix, resolve, sep, win32 } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline/promises';

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const minimumNode = [22, 13, 0];
const owner = 'AuLeo01';
const repository = 'universal-companion-plugin';
const branch = 'main';
const apiRoot = `https://api.github.com/repos/${owner}/${repository}`;
const rawRoot = `https://raw.githubusercontent.com/${owner}/${repository}`;
const userAgent = 'Universal-Companion-Plugin-First-Run';
const maximumFiles = 5_000;
const maximumBytes = 100 * 1024 * 1024;
const maximumMetadataBytes = 10 * 1024 * 1024;
const envVariables = [
  ['YOUTUBE_API_KEY', 'YouTube 讀取'],
  ['YOUTUBE_ACCESS_TOKEN', 'YouTube 留言／按讚'],
  ['X_BEARER_TOKEN', 'X（可略過；X 預設停用）'],
  ['META_ACCESS_TOKEN', 'Meta 粉專／Instagram／Threads'],
  ['MODEL_API_KEY', '模型服務（可略過）'],
];

function fail(message) {
  throw new Error(message);
}

function compareVersions(left, right) {
  for (let index = 0; index < right.length; index += 1) {
    const difference = (left[index] ?? 0) - right[index];
    if (difference !== 0) return difference;
  }
  return 0;
}

function assertNodeVersion() {
  const current = process.versions.node.split('.').map((part) => Number.parseInt(part, 10));
  if (compareVersions(current, minimumNode) < 0) {
    fail(`需要 Node.js 22.13.0 或更新版本；目前是 ${process.versions.node}。請使用啟動檔重新檢查。`);
  }
}

function assertSafeRelativePath(path) {
  if (typeof path !== 'string' || path === '' || path.includes('\\') || path.includes('\0') || path.startsWith('/')) {
    fail(`官方 tree 含有不允許的檔案路徑：${String(path)}`);
  }
  const parts = path.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..' || /[<>:"|?*\u0000-\u001f]$/.test(part))) {
    fail(`官方 tree 含有不安全或跨平台不相容的路徑：${path}`);
  }
  if (parts.some((part) => /[<>:"|?*\u0000-\u001f]/.test(part))) {
    fail(`官方 tree 含有不安全或跨平台不相容的路徑：${path}`);
  }
}

async function fetchResponse(url, { json = false } = {}) {
  let response;
  try {
    response = await fetch(url, {
      headers: json
        ? { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': userAgent }
        : { 'User-Agent': userAgent },
      redirect: 'follow',
      signal: AbortSignal.timeout(45_000),
    });
  } catch (error) {
    fail(`連線官方下載來源失敗：${error.message}`);
  }
  const requested = new URL(url);
  const finalUrl = new URL(response.url);
  if (finalUrl.origin !== requested.origin) fail('官方來源導向非預期網域，已停止下載。');
  if (!response.ok) {
    const detail = response.status === 403
      ? 'GitHub API 暫時拒絕請求或達到匿名查詢限制。'
      : `HTTP ${response.status}`;
    fail(`官方來源回應失敗：${detail}`);
  }
  return response;
}

async function fetchJson(url) {
  const response = await fetchResponse(url, { json: true });
  const bytes = await readBoundedResponse(response, maximumMetadataBytes, 'GitHub API metadata');
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    fail('官方 GitHub API 回傳的資料不是有效 JSON。');
  }
}

function verifyGitTreeSha(treeItems, expectedRootSha) {
  const childrenByParent = new Map();
  for (const item of treeItems) {
    const slash = item.path.lastIndexOf('/');
    const parent = slash < 0 ? '' : item.path.slice(0, slash);
    const name = slash < 0 ? item.path : item.path.slice(slash + 1);
    const children = childrenByParent.get(parent) ?? [];
    children.push({ ...item, name });
    childrenByParent.set(parent, children);
  }

  const verified = new Set();
  const reachable = new Set();
  function calculate(path, expectedSha) {
    const children = childrenByParent.get(path) ?? [];
    for (const child of children) {
      reachable.add(child.path);
      if (child.type === 'tree') calculate(child.path, child.sha);
    }
    const sorted = [...children].sort((left, right) => {
      const leftName = Buffer.from(`${left.name}${left.type === 'tree' ? '/' : '\0'}`);
      const rightName = Buffer.from(`${right.name}${right.type === 'tree' ? '/' : '\0'}`);
      return Buffer.compare(leftName, rightName);
    });
    const chunks = [];
    for (const child of sorted) {
      const mode = child.mode === '040000' ? '40000' : child.mode;
      chunks.push(Buffer.from(`${mode} ${child.name}\0`), Buffer.from(child.sha, 'hex'));
    }
    const body = Buffer.concat(chunks);
    const actualSha = createHash('sha1').update(`tree ${body.length}\0`).update(body).digest('hex');
    if (actualSha !== expectedSha) fail(`官方 Git tree SHA 不符：${path || '(root)'}`);
    verified.add(path);
    return actualSha;
  }

  calculate('', expectedRootSha);
  if (
    verified.size !== treeItems.filter((item) => item.type === 'tree').length + 1
    || reachable.size !== treeItems.length
  ) {
    fail('官方 Git tree 含有無法到達根目錄的項目。');
  }
}

async function resolveOfficialSnapshot() {
  console.log('正在向官方 GitHub API 解析當下版本，並固定本次安裝使用的單一快照……');
  const ref = await fetchJson(`${apiRoot}/git/ref/heads/${branch}`);
  const commitSha = ref?.object?.sha;
  if (ref?.object?.type !== 'commit' || !/^[a-f0-9]{40}$/.test(commitSha ?? '')) {
    fail('官方分支回應沒有有效 commit。');
  }

  const commit = await fetchJson(`${apiRoot}/git/commits/${commitSha}`);
  const treeSha = commit?.tree?.sha;
  if (commit?.sha !== commitSha || !/^[a-f0-9]{40}$/.test(treeSha ?? '')) {
    fail('官方 commit 回應沒有有效 commit 或 Git tree。');
  }

  const tree = await fetchJson(`${apiRoot}/git/trees/${treeSha}?recursive=1`);
  if (tree?.sha !== treeSha || tree.truncated === true || !Array.isArray(tree.tree)) {
    fail('官方 Git tree 不完整或與 commit 不一致，已停止下載。');
  }

  const entries = [];
  let totalBytes = 0;
  const seen = new Set();
  for (const item of tree.tree) {
    assertSafeRelativePath(item.path);
    if (seen.has(item.path)) fail(`官方 tree 含有重複項目：${item.path}`);
    seen.add(item.path);
    if (!/^[a-f0-9]{40}$/.test(item.sha ?? '')) fail(`官方 tree SHA 格式錯誤：${item.path}`);
    if (item.type === 'tree') {
      if (item.mode !== '040000') fail(`官方 tree 含有不支援的目錄模式：${item.path}`);
      continue;
    }
    if (item.type !== 'blob' || !['100644', '100755'].includes(item.mode)) {
      fail(`官方 tree 含有不支援的連結、子模組或檔案模式：${item.path}`);
    }
    if (!Number.isSafeInteger(item.size) || item.size < 0) {
      fail(`官方 tree 的檔案資料格式錯誤：${item.path}`);
    }
    totalBytes += item.size;
    entries.push(item);
  }
  if (entries.length === 0 || entries.length > maximumFiles || totalBytes > maximumBytes) {
    fail(`官方來源檔案數量或總大小超出安全範圍（${entries.length} 個檔案）。`);
  }
  verifyGitTreeSha(tree.tree, treeSha);
  return { commitSha, treeSha, entries, totalBytes };
}

function gitBlobSha(bytes) {
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

async function readBoundedResponse(response, maximumSize, path) {
  const announcedLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(announcedLength) && announcedLength > maximumSize) {
    await response.body?.cancel();
    fail(`官方來源回應超出安全大小上限：${path}`);
  }
  if (!response.body) fail(`官方檔案沒有下載內容：${path}`);

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maximumSize) {
      await reader.cancel();
      fail(`官方來源回應超出安全大小上限：${path}`);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, total);
}

function rawFileUrl(commitSha, path) {
  const encodedPath = path.split('/').map((part) => encodeURIComponent(part)).join('/');
  return `${rawRoot}/${commitSha}/${encodedPath}`;
}

async function downloadEntry(entry, commitSha, installationRoot) {
  const response = await fetchResponse(rawFileUrl(commitSha, entry.path));
  const bytes = await readBoundedResponse(response, entry.size, entry.path);
  if (bytes.length !== entry.size) fail(`官方檔案大小與 Git tree 不符：${entry.path}`);
  const actualSha = gitBlobSha(bytes);
  if (actualSha !== entry.sha) fail(`官方檔案 Git blob SHA 不符：${entry.path}`);

  const destination = resolve(installationRoot, ...entry.path.split('/'));
  const relativeDestination = destination.slice(installationRoot.length + 1);
  if (relativeDestination.startsWith(`..${sep}`) || relativeDestination === '..') {
    fail(`檔案路徑超出安裝資料夾：${entry.path}`);
  }
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, bytes, { flag: 'wx', mode: entry.mode === '100755' ? 0o755 : 0o644 });
}

async function downloadOfficialSource(snapshot, installationRoot) {
  console.log(`官方 commit：${snapshot.commitSha}`);
  console.log(`官方 tree：${snapshot.treeSha}；檔案 ${snapshot.entries.length} 個，約 ${Math.ceil(snapshot.totalBytes / 1024)} KB。`);
  let completed = 0;
  const batchSize = 6;
  for (let start = 0; start < snapshot.entries.length; start += batchSize) {
    const batch = snapshot.entries.slice(start, start + batchSize);
    const results = await Promise.allSettled(
      batch.map((entry) => downloadEntry(entry, snapshot.commitSha, installationRoot)),
    );
    const rejected = results.find((result) => result.status === 'rejected');
    if (rejected) throw rejected.reason;
    completed += batch.length;
    console.log(`官方來源檔案驗證進度：${completed}/${snapshot.entries.length}`);
  }
}

export function documentsPath({
  platform = process.platform,
  env = process.env,
  home = homedir(),
  exists = existsSync,
  readTextFile = (path) => readFileSync(path, 'utf8'),
  knownFolder = null,
} = {}) {
  // Join with the target platform's separator, not the host's, so paths
  // for another platform are formed correctly.
  const platformJoin = platform === 'win32' ? win32.join : posix.join;
  if (platform === 'win32') {
    // Ask Windows for the real Documents known folder; this follows
    // OneDrive known-folder redirection instead of guessing under home.
    const resolveKnownFolder = knownFolder ?? (() => {
      const result = spawnSync(
        'powershell.exe',
        ['-NoLogo', '-NoProfile', '-Command', "[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([Environment]::GetFolderPath('MyDocuments')))"],
        { encoding: 'utf8', timeout: 15_000, windowsHide: true },
      );
      return result.status === 0 ? Buffer.from(result.stdout.trim(), 'base64').toString('utf8') : '';
    });
    try {
      const folder = resolveKnownFolder();
      if (folder) return folder;
    } catch { /* fall through to the checks below */ }
    for (const name of ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial']) {
      if (env[name]) {
        const candidate = platformJoin(env[name], 'Documents');
        if (exists(candidate)) return candidate;
      }
    }
    return platformJoin(home, 'Documents');
  }
  if (platform === 'linux') {
    // Respect XDG user-dirs redirection (XDG_DOCUMENTS_DIR), which may
    // point outside ~/Documents or contain spaces.
    try {
      const configHome = env.XDG_CONFIG_HOME || platformJoin(home, '.config');
      const content = readTextFile(platformJoin(configHome, 'user-dirs.dirs'));
      const match = content.match(/^XDG_DOCUMENTS_DIR=(?:"([^"]*)"|(\S+))/m);
      if (match) {
        const expanded = (match[1] ?? match[2]).replace(/^\$HOME(?=\/|$)/, home);
        if (expanded.startsWith('/')) return expanded;
      }
    } catch { /* no user-dirs file; use the default below */ }
  }
  return platformJoin(home, 'Documents');
}

async function makeInstallationDirectory(commitSha) {
  const documents = documentsPath();
  await mkdir(documents, { recursive: true });
  const base = `Universal-Companion-Plugin-${commitSha.slice(0, 8)}`;
  for (let number = 1; number <= 100; number += 1) {
    const suffix = number === 1 ? '' : `-${number}`;
    const destination = join(documents, `${base}${suffix}`);
    try {
      await mkdir(destination);
      return destination;
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
    }
  }
  fail('無法在文件資料夾找到可用的新安裝資料夾名稱。');
}

function testEnvironment() {
  const env = { ...process.env, CI: '1' };
  for (const name of Object.keys(env)) {
    if (/(?:SECRET|TOKEN|KEY|PASSWORD|CREDENTIAL|SESSION|COOKIE|AUTH)/i.test(name) || name === 'NODE_OPTIONS' || name === 'NODE_PATH') {
      delete env[name];
    }
  }
  return env;
}

function runOfficialCheck(installationRoot) {
  console.log('\n正在執行剛從官方來源取得的 node scripts/check.mjs（Node.js 語法檢查與自動測試）。');
  console.log('測試使用模擬資料，不會使用你的 API 金鑰或發送平台貼文。\n');
  const result = spawnSync(process.execPath, ['scripts/check.mjs'], {
    cwd: installationRoot,
    encoding: 'utf8',
    env: testEnvironment(),
    maxBuffer: 20 * 1024 * 1024,
    timeout: 180_000,
    windowsHide: true,
  });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) fail(`無法執行官方檢查：${result.error.message}`);
  if (result.status !== 0) fail(`官方檢查未通過（結束狀態 ${result.status}）。`);
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  const testCount = output.match(/ℹ tests\s+(\d+)/)?.[1] ?? '請看上方測試摘要';
  return testCount;
}
function runLocalHost(cwd, { smoke = false } = {}) {
  console.log('\n正在開啟本地宿主（本機網頁；只綁 localhost、發文關閉、不連接社群平台）……');
  const args = ['scripts/local-host.mjs'];
  if (smoke) args.push('--smoke');
  const result = spawnSync(process.execPath, args, {
    cwd,
    stdio: 'inherit',
    env: { ...testEnvironment(), ...(smoke ? { UCP_LOCAL_HOST_SMOKE: '1' } : {}) },
    windowsHide: true,
  });
  if (result.error) fail(`無法開啟本地宿主：${result.error.message}`);
  if (result.status !== 0) fail(`本地宿主未完成（結束狀態 ${result.status}）。`);
}

function askLine(question) {
  const input = createInterface({ input: process.stdin, output: process.stdout });
  return input.question(question).then((answer) => {
    input.close();
    return answer.trim();
  });
}

function askHidden(question) {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== 'function') return Promise.resolve(null);
  return new Promise((resolveAnswer) => {
    let value = '';
    const stdin = process.stdin;
    const wasRaw = stdin.isRaw;
    process.stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    const finish = (answer) => {
      stdin.removeListener('data', onData);
      stdin.setRawMode(Boolean(wasRaw));
      process.stdout.write('\n');
      resolveAnswer(answer);
    };
    const onData = (chunk) => {
      for (const character of chunk.toString('utf8')) {
        if (character === '\r' || character === '\n') {
          finish(value);
          return;
        }
        if (character === '\u0003' || character === '\u0004') {
          finish(null);
          return;
        }
        if (character === '\u007f' || character === '\b') {
          value = value.slice(0, -1);
          continue;
        }
        if (character >= ' ' && character !== '\u007f') value += character;
      }
    };
    stdin.on('data', onData);
  });
}

function splitList(value) {
  return value.split(',').map((part) => part.trim()).filter(Boolean);
}

async function askWindows(label) {
  while (true) {
    const answer = await askLine(`${label}（格式 HH:MM-HH:MM，可用逗號分隔；Enter 略過）：`);
    if (!answer) return [];
    const windows = splitList(answer);
    const valid = windows.every((window) => /^(?:[01]\d|2[0-3]):[0-5]\d-(?:[01]\d|2[0-3]):[0-5]\d$/.test(window));
    if (valid) return windows.map((window) => {
      const [start, end] = window.split('-');
      return { start, end };
    });
    console.log('時間格式不正確，請用例如 09:00-18:00；若不設定，直接按 Enter。');
  }
}

async function configureEnvironment(installationRoot) {
  const selected = {};
  if (!(await askLine('要現在設定可選的 API／模型金鑰嗎？（y/N）：')).toLowerCase().startsWith('y')) {
    console.log('已略過金鑰設定；內建測試不需要金鑰。');
    return false;
  }
  const syncRoots = ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial']
    .map((name) => process.env[name]).filter(Boolean);
  const inSyncFolder = syncRoots.some((root) => installationRoot.toLowerCase().startsWith(root.toLowerCase()))
    || /(^|[\\/])OneDrive([\\/]|$)/i.test(installationRoot);
  if (inSyncFolder) {
    console.log('警告：安裝資料夾位於 OneDrive 同步範圍，寫入的 .env 金鑰可能會被同步上雲。');
    if (!(await askLine('仍要在此設定金鑰嗎？（y/N）：')).toLowerCase().startsWith('y')) {
      console.log('已略過金鑰設定。');
      return false;
    }
  }
  console.log('每項可直接按 Enter 略過；輸入內容不會顯示在畫面上。金鑰只會寫入安裝資料夾的 .env 純文字檔，不會由安裝器上傳；若資料夾在同步範圍，同步服務仍可能上傳它。');
  for (const [name, purpose] of envVariables) {
    const value = await askHidden(`${name}（${purpose}；Enter 略過）：`);
    if (value === null) {
      console.log('已中止金鑰問答，尚未寫入任何金鑰。');
      return false;
    }
    if (/[\r\n\0]/.test(value)) {
      console.log(`${name} 含有換行或控制字元，未儲存此值。`);
      continue;
    }
    if (value.length > 16_384) {
      console.log(`${name} 超過 16 KB，未儲存此值。`);
      continue;
    }
    if (value !== '') selected[name] = value;
  }
  if (Object.keys(selected).length === 0) {
    console.log('沒有輸入金鑰，因此未建立 .env。');
    return false;
  }
  const body = `${Object.entries(selected).map(([name, value]) => `${name}=${JSON.stringify(value)}`).join('\n')}\n`;
  await writeFile(join(installationRoot, '.env'), body, { flag: 'wx', mode: 0o600 });
  console.log('金鑰已寫入安裝資料夾的 .env。內建本地宿主會讀取這個檔案並把值傳給插件；其他宿主也必須自行載入。');
  return true;
}

async function configurePersona(installationRoot) {
  if (!(await askLine('要現在建立 persona 人設檔嗎？（y/N）：')).toLowerCase().startsWith('y')) {
    console.log('已略過 persona 設定；範例位於 docs/persona/example.json。');
    return false;
  }
  console.log('逐題輸入即可；清單以逗號分隔，多數欄位可按 Enter 略過。');
  const name = await askLine('人設名稱（必填）：');
  const traits = splitList(await askLine('個性特質（逗號分隔，可略過）：'));
  const description = await askLine('個性描述（可略過）：');
  const timezoneInput = await askLine('時區（IANA 名稱，例 Asia/Taipei；Enter 略過）：');
  const activeWindows = await askWindows('活躍時段');
  const quietWindows = await askWindows('安靜時段');
  const tone = await askLine('說話語氣（可略過）：');
  const catchphrases = splitList(await askLine('口頭禪（逗號分隔，可略過）：'));
  let emojiUse = (await askLine('emoji 使用頻率（never／sparingly／often，預設 sparingly）：')).toLowerCase();
  if (!emojiUse) emojiUse = 'sparingly';
  const postLengthText = await askLine('貼文最長字數（1–100000；Enter 略過）：');
  const interests = splitList(await askLine('興趣主題（逗號分隔，可略過）：'));
  const avoidTopics = splitList(await askLine('避免提及的主題（逗號分隔，可略過）：'));
  const boundaryNotes = await askLine('其他界線說明（可略過）：');

  const postLength = postLengthText === '' ? null : Number(postLengthText);
  const persona = {
    name,
    personality: { traits, description: description || null },
    schedule: {
      timezone: timezoneInput || null,
      activeWindows,
      quietWindows,
    },
    speakingStyle: {
      tone: tone || null,
      catchphrases,
      emojiUse,
      maxPostLength: postLength,
    },
    interests,
    boundaries: { avoidTopics, notes: boundaryNotes || null },
  };

  try {
    const { loadPersonaJson } = await import(pathToFileURL(join(installationRoot, 'src', 'persona.mjs')).href);
    const validated = loadPersonaJson(JSON.stringify(persona));
    const output = `${JSON.stringify(validated, null, 2)}\n`;
    await writeFile(join(installationRoot, 'persona.local.json'), output, { flag: 'wx', mode: 0o600 });
    console.log('persona 已經官方 validator 驗證並存為安裝資料夾的 persona.local.json。內建本地宿主會讀取並傳入；其他宿主仍需自行讀取。');
    return true;
  } catch (error) {
    console.log(`persona 未儲存：官方 validator 檢查未通過（${error.message}）。可稍後重新執行安裝器再設定。`);
    return false;
  }
}

async function writeInstallResult(installationRoot, snapshot, testCount) {
  const content = [
    'Universal Companion Plugin installation result',
    `Source: official GitHub API and raw files for ${owner}/${repository}`,
    `Commit: ${snapshot.commitSha}`,
    `Tree: ${snapshot.treeSha}`,
    `Git blob SHA-1 verified files: ${snapshot.entries.length}`,
    `Official node scripts/check.mjs: PASS (${testCount} tests reported by Node.js)`,
    `Node.js: ${process.versions.node}`,
    `Installer host platform: ${process.platform} ${process.arch}`,
    `Installer package SHA256SUMS: local integrity check only; it does not authenticate source origin.`,
    'Each run resolves the current official source and pins one commit/tree for this installation; every file matched its Git tree blob SHA.',
    'The GitHub API/HTTPS response is not a separate publisher signature or independent review.',
    'Local host: open this installed folder and double-click the same START_HERE launcher; it serves a loopback-only settings/chat page and posting stays disabled.',
    '',
  ].join('\n');
  await writeFile(join(installationRoot, 'INSTALL-RESULT.txt'), content, { flag: 'wx' });
}

async function main() {
  console.log('Universal Companion Plugin｜新手安裝與官方來源自我檢查');
  console.log('此安裝包包含插件核心與內建本地宿主（本機網頁）；可用本機模型或雲端免費額度聊天，發文維持關閉。');
  assertNodeVersion();
  console.log(`目前 Node.js：${process.versions.node}`);
  if (existsSync(join(projectRoot, 'INSTALL-RESULT.txt'))) {
    console.log('\n偵測到這是已安裝的資料夾；接下來開啟本地宿主（本機網頁；只綁 localhost、發文關閉）。');
    console.log('若你要重新安裝，請重新下載維護者提供的安裝包，不要在已安裝資料夾內重複安裝。');
    const integrity = spawnSync(process.execPath, ['scripts/verify-integrity.mjs'], {
      cwd: projectRoot,
      stdio: 'inherit',
      env: testEnvironment(),
      timeout: 60_000,
      windowsHide: true,
    });
    if (integrity.error) fail(`無法執行本機完整性檢查：${integrity.error.message}`);
    if (integrity.status !== 0) fail('安裝資料夾本機完整性檢查未通過；未開啟本地宿主。');
    const smoke = process.env.UCP_LOCAL_HOST_SMOKE === '1'
      || process.env.CI === '1'
      || process.env.UCP_SETUP_NONINTERACTIVE === '1';
    runLocalHost(projectRoot, { smoke });
    return;
  }

  console.log('\n第 1 步：先檢查你開啟的安裝套件本機完整性與安全回歸測試。');
  const localCheck = spawnSync(process.execPath, ['scripts/check.mjs'], {
    cwd: projectRoot,
    stdio: 'inherit',
    env: testEnvironment(),
    timeout: 180_000,
    windowsHide: true,
  });
  if (localCheck.error) fail(`無法啟動安裝套件自我檢查：${localCheck.error.message}`);
  if (localCheck.status !== 0) fail('安裝套件本機完整性或回歸測試未通過；未開始下載官方檔案。');
  console.log('\n安裝套件本機自我檢查通過。這項 manifest 只驗本機完整性，不證明程式來源。');

  const snapshot = await resolveOfficialSnapshot();
  const installationRoot = await makeInstallationDirectory(snapshot.commitSha);
  let keepInstallation = false;
  try {
    await downloadOfficialSource(snapshot, installationRoot);
    console.log(`\n官方檔案已下載到：${installationRoot}`);
    console.log(`Git blob SHA 比對通過：${snapshot.entries.length}/${snapshot.entries.length} 個官方檔案。`);
    const testCount = runOfficialCheck(installationRoot);
    console.log(`\n官方來源檢查通過：${testCount} 個測試。`);
    await writeInstallResult(installationRoot, snapshot, testCount);
    keepInstallation = true;

    console.log('\n第 2 步：設定皆可略過；它們不參與剛才的測試。');
    if (!process.stdin.isTTY || process.env.CI === '1' || process.env.UCP_SETUP_NONINTERACTIVE === '1') {
      console.log('目前沒有互動式終端機，已略過金鑰與 persona 問答。');
    } else {
      await configureEnvironment(installationRoot);
      await configurePersona(installationRoot);
    }

    console.log('\n安裝與官方測試完成。');
    console.log(`安裝位置：${installationRoot}`);
    console.log('下一步：先開啟本地宿主（本機網頁）確認插件核心可以載入，並設定模型後在私人通道聊天。');
    console.log('本地宿主只綁 localhost、發文維持關閉；它不讀取也不發文到社群平台。本專案仍沒有完整社群介面，也沒有官方相容宿主清單。');
    console.log('本地宿主會讀取 .env 與 persona.local.json；金鑰只留在這台電腦的記憶體，不寫進狀態檔。');
    console.log('persona 範例：docs/persona/example.json；空白模板：docs/persona/template.json。');
    console.log('本次使用官方 GitHub API/HTTPS 與固定 commit/tree；檔案逐一比對 Git blob SHA。這不是發布者簽章，仍應確認你啟動的是從維護者提供處取得的安裝器。');
    const interactive = process.stdin.isTTY && process.env.CI !== '1' && process.env.UCP_SETUP_NONINTERACTIVE !== '1';
    if (interactive) {
      if ((await askLine('要現在開啟本地宿主看看嗎？（y/N）：')).toLowerCase().startsWith('y')) {
        runLocalHost(installationRoot);
      } else {
        console.log('稍後可打開安裝資料夾，雙擊同一平台的 START_HERE_* 啟動檔，就會開啟本地宿主。');
      }
    } else {
      console.log('之後可打開安裝資料夾，雙擊同一平台的 START_HERE_* 啟動檔，就會開啟本地宿主。');
    }
  } finally {
    if (!keepInstallation) await rm(installationRoot, { recursive: true, force: true });
  }
}

function samePath(left, right) {
  try {
    const a = realpathSync(left);
    const b = realpathSync(right);
    return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
  } catch {
    return resolve(left) === resolve(right);
  }
}
const invokedDirectly = process.argv[1]
  && samePath(process.argv[1], fileURLToPath(import.meta.url));
if (invokedDirectly) {
  main().catch((error) => {
    console.error(`\n安裝或檢查未完成：${error.message}`);
    console.error('請記下上方第一個錯誤；若是網路／API 限制，確認連線後再雙擊啟動檔。');
    process.exitCode = 1;
  });
}
