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
  assert.doesNotMatch(source, /https?:\/\/(?!\$\{|www\.googleapis\.com|api\.x\.com|graph\.facebook\.com|graph\.instagram\.com|graph\.threads\.net|api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|127\.0\.0\.1)/);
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
    join('D:\\OneDrive', 'Documents'),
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
