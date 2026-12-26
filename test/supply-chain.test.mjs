import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));

async function filesUnder(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await filesUnder(path));
    else files.push(path);
  }
  return files;
}

test('source has no telemetry or China-platform endpoints and no runtime dependencies', async () => {
  const packageJson = JSON.parse(await readFile(join(projectRoot, 'package.json'), 'utf8'));
  assert.equal(packageJson.dependencies, undefined);

  const sourceFiles = await filesUnder(join(projectRoot, 'src'));
  const source = (await Promise.all(sourceFiles.map((file) => readFile(file, 'utf8')))).join('\n');
  assert.doesNotMatch(source, /bilibili|douyin|xiaohongshu|weibo|analytics|sentry/i);
  assert.doesNotMatch(source, /telemetry\s*:\s*true/i);
  assert.doesNotMatch(source, /https?:\/\/(?!\$\{|www\.googleapis\.com|api\.x\.com|graph\.facebook\.com|graph\.instagram\.com|graph\.threads\.net|api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|127\.0\.0\.1|localhost)/);
});

test('CI actions are pinned to full commit SHAs', async () => {
  const workflow = await readFile(join(projectRoot, '.github/workflows/ci.yml'), 'utf8');
  const uses = [...workflow.matchAll(/uses:\s*([^\s]+)/g)].map((match) => match[1]);
  assert.ok(uses.length >= 2);
  for (const ref of uses) assert.match(ref, /^actions\/[a-z-]+@[0-9a-f]{40}$/);
});

test('charter is described as visible to repository readers, not publicly visible', async () => {
  const charter = await readFile(join(projectRoot, 'docs/foundation/2235-civilization-charter.md'), 'utf8');
  const readme = await readFile(join(projectRoot, 'README.md'), 'utf8');
  assert.match(charter, /公開可見/);
  assert.match(readme, /publicly visible \(this repository is public\)/);
  // Charter text is preserved verbatim; compressed paraphrases must not return.
  for (const sentence of [
    'AI是文明基礎設施。', 'AI不是人格。', 'AI不是公民。', 'AI不是權利主體。',
    'AI永遠是工具。', '所有AI行為的責任，最終都由自然人承擔。',
    '文明保障人民基本生存權。', '生存權不得依附工作權。',
    '任何自然人都不得因為失業、疾病、能力不足、財富不足而失去生存資格。',
    '文明保障人民取得能力的權利。', '教育、知識、基礎AI能力視同公共基礎設施。',
    '文明不保證財富平等。', '但保證生存平等與能力平等。',
    '文明認為：', '能力不是稀缺品。', '意義才是稀缺品。',
    '文明鼓勵創造價值，', '但不強迫人民參與競爭。',
  ]) assert.ok(charter.includes(sentence), `missing verbatim sentence: ${sentence}`);
  assert.doesNotMatch(charter, /AI 是文明基礎設施，不是人格/);
  assert.doesNotMatch(charter, /^3\. 保障人民/m);
  assert.doesNotMatch(charter, /^7\. 鼓勵創造價值/m);
});

test('documents path follows OneDrive known folder, XDG redirection, and spaces', async () => {
  const { documentsPath } = await import('../scripts/first-run.mjs');
  // Windows: known folder (OneDrive redirection) wins over home guess.
  assert.equal(
    documentsPath({
      platform: 'win32', env: {}, home: 'C:\\Users\\A B',
      knownFolder: () => 'C:\\Users\\A B\\OneDrive\\Documents',
    }),
    'C:\\Users\\A B\\OneDrive\\Documents',
  );
  // Windows fallback: existing OneDrive Documents when known folder fails.
  assert.equal(
    documentsPath({
      platform: 'win32', env: { OneDrive: 'D:\\OneDrive' }, home: 'C:\\Users\\A',
      knownFolder: () => '', exists: () => true,
    }),
    'D:\\OneDrive\\Documents',
  );
  // Linux: XDG_DOCUMENTS_DIR with spaces is honoured.
  assert.equal(
    documentsPath({
      platform: 'linux', env: {}, home: '/home/a b',
      readTextFile: () => 'XDG_DOCUMENTS_DIR="$HOME/My Docs"\n',
    }),
    '/home/a b/My Docs',
  );
  // Linux fallback when no user-dirs file exists.
  assert.equal(
    documentsPath({
      platform: 'linux', env: {}, home: '/home/a',
      readTextFile: () => { throw new Error('missing'); },
    }),
    '/home/a/Documents',
  );
});

test('launchers warn on unverified Node signatures and guide states platform limits', async () => {
  const ps1 = await readFile(join(projectRoot, 'scripts/windows-launcher.ps1'), 'utf8');
  assert.match(ps1, /Get-AuthenticodeSignature/);
  const mac = await readFile(join(projectRoot, 'START_HERE_MAC.command'), 'utf8');
  assert.match(mac, /\/usr\/bin\/codesign/);
  assert.match(mac, /Node\\\.js Foundation/);
  assert.doesNotMatch(mac, /(?<!\/usr\/bin\/)\bcodesign\b/);
  assert.match(mac, /\/usr\/bin\/grep -Eq '\^Authority=Developer ID Application: Node\\\.js Foundation \\\(\[A-Z0-9\]\{10\}\\\)\$'/);
  assert.match(mac, /\/usr\/bin\/grep '\^Authority='/);
  assert.match(mac, /\/usr\/bin\/head -1/);
  assert.doesNotMatch(mac, /(?<!\/usr\/bin\/)\b(grep|head)\b/);
  const guide = await readFile(join(projectRoot, 'INSTALL-ME-FIRST_zh-TW.md'), 'utf8');
  assert.match(guide, /尚未原生測試/);
  assert.match(guide, /OneDrive/);
  assert.match(guide, /XDG/);
});

test('beginner guide labels text mockups and explains the local demo host honestly', async () => {
  const guide = await readFile(join(projectRoot, 'INSTALL-ME-FIRST_zh-TW.md'), 'utf8');
  assert.match(guide, /文字示意（非真機截圖）/);
  assert.match(guide, /本地示範宿主/);
  assert.match(guide, /沒有內建完整社群介面/);
  assert.match(guide, /沒有官方相容宿主清單/);
  assert.match(guide, /發文：關閉（預設）/);
  assert.match(guide, /金鑰就是密碼/);
  assert.match(guide, /完整性檢查不能證明來源/);
  assert.match(guide, /不適合/);
  assert.match(guide, /終端機（[^）]*命令列/);
  assert.match(guide, /GitHub（[^）]*公開存放/);
  assert.match(guide, /PATH[^\n]*搜尋路徑/);
  assert.match(guide, /commit[^\n]*版本存檔/);
  assert.match(guide, /snapshot[^\n]*固定/);
  assert.match(guide, /HTTPS[^\n]*加密/);
  assert.match(guide, /PowerShell[^\n]*命令列/);
  assert.match(guide, /CI（持續整合）/);
  assert.match(guide, /XDG[^\n]*設定慣例/);
  assert.match(guide, /repository[^\n]*資料夾/);
  assert.match(guide, /branch[^\n]*版本線/);
  assert.match(guide, /PR（Pull Request）/);
  assert.match(guide, /SHA-1[^\n]*指紋/);
  assert.match(guide, /Git blob SHA[^\n]*指紋/);
  assert.match(guide, /三平台 CI[^\n]*結果尚未確認/);
  assert.match(guide, /不代表已通過/);
  assert.match(guide, /即使 CI 通過也不等於實機雙擊驗證/);
  assert.match(guide, /Windows、macOS 的安裝流程/);
});

test('local demo host is read-only, reports posting off, and never prints .env values', async () => {
  const sandbox = await mkdtemp(join(tmpdir(), 'universal-companion-demo-'));
  const copy = join(sandbox, 'project');
  try {
    await cp(projectRoot, copy, {
      recursive: true,
      filter: (source) => !source.split(/[\\/]/).includes('.git'),
    });
    const youtubeSecret = 'YOUTUBE-SECRET-VALUE-123';
    const metaSecret = 'META-SECRET-VALUE-456';
    const unrelatedSecret = 'UNRELATED-SECRET-VALUE-789';
    await writeFile(
      join(copy, '.env'),
      [
        `YOUTUBE_API_KEY=${youtubeSecret}`,
        `META_ACCESS_TOKEN="${metaSecret}"`,
        `UNRELATED_SECRET=${unrelatedSecret}`,
        '',
      ].join('\n'),
    );

    const result = spawnSync(process.execPath, ['scripts/minimal-host.mjs', '--check'], {
      cwd: copy,
      encoding: 'utf8',
    });
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
    assert.equal(result.status, 0, output);
    assert.match(output, /本地示範宿主（唯讀）/);
    assert.match(output, /發文：關閉（預設）/);
    assert.match(output, /唯讀模式：是/);
    assert.match(output, /網路平台：全部關閉/);
    assert.match(output, /已從 \.env 讀取 2 個欄位（不顯示內容）/);
    assert.ok(!output.includes(youtubeSecret), 'YouTube secret leaked to demo output');
    assert.ok(!output.includes(metaSecret), 'Meta secret leaked to demo output');
    assert.ok(!output.includes(unrelatedSecret), 'Unrelated .env value leaked to demo output');
    assert.ok(!output.includes('UNRELATED_SECRET'), 'Unrelated .env name should not be reported');
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test('first-run on an installed folder verifies integrity and opens the demo host without reinstalling', async () => {
  const sandbox = await mkdtemp(join(tmpdir(), 'universal-companion-installed-'));
  const copy = join(sandbox, 'project');
  try {
    await cp(projectRoot, copy, {
      recursive: true,
      filter: (source) => !source.split(/[\\/]/).includes('.git'),
    });
    await writeFile(join(copy, 'INSTALL-RESULT.txt'), 'installed by test\n');

    const result = spawnSync(process.execPath, ['scripts/first-run.mjs'], {
      cwd: copy,
      encoding: 'utf8',
      env: {
        ...process.env,
        UCP_SETUP_NONINTERACTIVE: '1',
        UCP_LOCAL_HOST_SMOKE: '1',
        UCP_STATE_DIR: join(sandbox, 'state'),
      },
    });
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
    assert.equal(result.status, 0, output);
    assert.match(output, /完整性檢查通過/);
    assert.match(output, /偵測到這是已安裝的資料夾/);
    assert.match(output, /本地宿主（本機網頁）/);
    assert.match(output, /只綁 127\.0\.0\.1/);
    assert.match(output, /發文：關閉（預設）/);
    assert.match(output, /本地宿主測試啟動成功/);
    assert.doesNotMatch(output, /正在向官方 GitHub API 解析/);
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test('an unlisted test file is rejected before the test runner executes it', async () => {
  const sandbox = await mkdtemp(join(tmpdir(), 'universal-companion-integrity-'));
  const copy = join(sandbox, 'project');
  try {
    await cp(projectRoot, copy, {
      recursive: true,
      filter: (source) => !source.split(/[\\/]/).includes('.git'),
    });

    const marker = join(copy, 'unlisted-test-executed.marker');
    const unlistedTest = [
      "import { writeFileSync } from 'node:fs';",
      "import test from 'node:test';",
      `writeFileSync(${JSON.stringify(marker)}, 'executed');`,
      "test('unlisted test must not run', () => {});",
    ].join('\n');
    await writeFile(join(copy, 'test/unlisted-check.test.mjs'), unlistedTest);

    const result = spawnSync(process.execPath, ['scripts/first-run.mjs'], {
      cwd: copy,
      encoding: 'utf8',
    });
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
    assert.notEqual(result.status, 0, 'the check script should reject an unlisted test file');
    assert.match(output, /SHA256SUMS 未列出執行目錄檔案：test\/unlisted-check\.test\.mjs/);
    await assert.rejects(readFile(marker), { code: 'ENOENT' });
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test('manifest hashes match checkout line-ending conversion', async () => {
  const manifest = await readFile(join(projectRoot, 'SHA256SUMS'), 'utf8');
  for (const line of manifest.split('\n')) {
    if (!line.trim()) continue;
    const [expected, path] = [line.slice(0, 64), line.slice(66)];
    let text = (await readFile(join(projectRoot, path), 'utf8')).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (/\.(bat|ps1)$/.test(path)) text = text.replace(/\n/g, '\r\n');
    else if (!text.endsWith('\n')) text += '\n';
    const content = Buffer.from(text, 'utf8');
    assert.equal(createHash('sha256').update(content).digest('hex'), expected, path);
  }
});
