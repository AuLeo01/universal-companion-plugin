import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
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
  // The embedded IANA TLD snapshot legitimately contains delegated TLDs such
  // as .analytics and .weibo; it is data, not an endpoint or telemetry hook.
  // Scan it separately below and keep the banned-word scan for code files.
  const tldFile = join(projectRoot, 'src', 'x-url-tlds.mjs');
  const source = (await Promise.all(
    sourceFiles.filter((file) => file !== tldFile).map((file) => readFile(file, 'utf8')))).join('\n');
  assert.doesNotMatch(source, /bilibili|douyin|xiaohongshu|weibo|analytics|sentry/i);
  assert.doesNotMatch(source, /telemetry\s*:\s*true/i);
  assert.doesNotMatch(source, /https?:\/\/(?!\$\{|www\.googleapis\.com|api\.x\.com|graph\.facebook\.com|graph\.instagram\.com|graph\.threads\.net|oauth2\.googleapis\.com|www\.youtube\.com|x\.com|www\.facebook\.com|www\.instagram\.com|www\.threads\.net|api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|127\.0\.0\.1|localhost|developers\.google\.com|console\.cloud\.google\.com|support\.google\.com|console\.x\.com|docs\.x\.com|developers\.facebook\.com)/);
  const tldSource = await readFile(tldFile, 'utf8');
  assert.match(tldSource, /^\/\/ Complete IANA delegated top-level domain list/);
  assert.match(tldSource, /export const X_URL_TLDS = Object\.freeze\(\[/);
  assert.doesNotMatch(
    tldSource.replace('https://data.iana.org/TLD/tlds-alpha-by-domain.txt', ''),
    /https?:\/\//,
  );
});

test('CI actions are pinned to full commit SHAs', async () => {
  const workflow = await readFile(join(projectRoot, '.github/workflows/ci.yml'), 'utf8');
  const uses = [...workflow.matchAll(/uses:\s*([^\s]+)/g)].map((match) => match[1]);
  assert.ok(uses.length >= 2);
  for (const ref of uses) assert.match(ref, /^actions\/[a-z-]+@[0-9a-f]{40}$/);
});

test('CI check steps receive GitHub event variables for parent baseline comparison', async () => {
  const workflow = await readFile(join(projectRoot, '.github/workflows/ci.yml'), 'utf8');
  const requiredKeys = [
    'GITHUB_EVENT_NAME', 'GITHUB_EVENT_BEFORE', 'GITHUB_PR_BASE_SHA', 'GITHUB_PR_HEAD_SHA',
  ];
  const jobEnvMatch = workflow.match(/^ {4}env:\n((?: {6}[^\n]*\n)+)/m);
  const jobEnv = jobEnvMatch?.[1] || '';
  const jobHasAll = requiredKeys.every((key) => new RegExp(`^ {6}${key}:`, 'm').test(jobEnv));
  // Tag pushes have no event.before; CI sets GITHUB_EVENT_BEFORE via a
  // preceding step writing to $GITHUB_ENV (HEAD^ for tags). Accept that
  // when the other keys are in job env.
  const beforeViaGithubEnv = /GITHUB_EVENT_BEFORE=.*>> "\$GITHUB_ENV"/.test(workflow)
    && requiredKeys.filter((k) => k !== 'GITHUB_EVENT_BEFORE')
      .every((key) => new RegExp(`^ {6}${key}:`, 'm').test(jobEnv));
  const steps = workflow.split(/^ {6}- /m).slice(1);
  const checkSteps = steps.filter((step) => /^\s*run:\s*npm (?:test|run check)\b/m.test(step));
  assert.ok(checkSteps.length >= 2, 'expected both npm test and npm run check steps');
  for (const step of checkSteps) {
    const stepEnvMatch = step.match(/^ {8}env:\n((?: {10}[^\n]*\n)+)/m);
    const stepEnv = stepEnvMatch?.[1] || '';
    const stepHasAll = requiredKeys.every((key) => new RegExp(`^ {10}${key}:`, 'm').test(stepEnv));
    assert.ok(jobHasAll || stepHasAll || beforeViaGithubEnv, `CI check step is missing GitHub event env: ${step.split('\n')[0]}`);
  }
});

test('nested installer check environment strips GitHub event variables and keeps the CI marker', async () => {
  const firstRunUrl = new URL('../scripts/first-run.mjs', import.meta.url).href;
  const script = `import { testEnvironment } from ${JSON.stringify(firstRunUrl)}; process.stdout.write(JSON.stringify(testEnvironment()));`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: projectRoot,
    encoding: 'utf8',
    env: {
      ...process.env,
      CI: 'true',
      GITHUB_ACTIONS: 'true',
      GITHUB_EVENT_NAME: 'push',
      GITHUB_EVENT_BEFORE: 'f'.repeat(40),
      GITHUB_PR_BASE_SHA: 'a'.repeat(40),
      GITHUB_PR_HEAD_SHA: 'b'.repeat(40),
      GITHUB_SHA: 'c'.repeat(40),
      GITHUB_REF: 'refs/heads/review/installer',
      GITHUB_REF_NAME: 'review/installer',
      GITHUB_HEAD_REF: 'feature',
      GITHUB_BASE_REF: 'main',
      GITHUB_EVENT_PATH: '/tmp/github-event.json',
      GITHUB_TOKEN: 'fake-token',
    },
  });
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  assert.equal(result.status, 0, output);
  const env = JSON.parse(result.stdout);
  assert.equal(env.CI, '1');
  assert.equal(env.UCP_INSTALLER_CHECK_ACTIVE, '1');
  assert.deepEqual(Object.keys(env).filter((name) => /^GITHUB_/i.test(name)), []);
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
test('Windows/macOS startup simulation handles spaces, Chinese names, sync folders, and permissions', async () => {
  const { documentsPath, syncFolderNotice, makeInstallationDirectory } = await import('../scripts/first-run.mjs');
  const winHome = 'C:\\Users\\王 小明';
  const winDocs = documentsPath({
    platform: 'win32',
    env: { OneDrive: `${winHome}\\OneDrive` },
    home: winHome,
    knownFolder: () => `${winHome}\\OneDrive\\Documents`,
  });
  assert.equal(winDocs, `${winHome}\\OneDrive\\Documents`);
  assert.match(
    syncFolderNotice(`${winDocs}\\Universal-Companion-Plugin-abcdef12`, {
      platform: 'win32', env: { OneDrive: `${winHome}\\OneDrive` }, home: winHome, exists: () => false,
    }),
    /OneDrive/,
  );
  assert.match(
    syncFolderNotice(`${winHome}\\OneDrive - Company\\Documents\\Universal-Companion-Plugin-abcdef12`, {
      platform: 'win32', env: {}, home: winHome, exists: () => false,
    }),
    /OneDrive/,
  );
  const macHome = '/Users/王 小明';
  assert.equal(documentsPath({ platform: 'darwin', env: {}, home: macHome }), `${macHome}/Documents`);
  const iCloudPath = `${macHome}/Library/Mobile Documents/com~apple~CloudDocs/Universal-Companion-Plugin-abcdef12`;
  assert.match(
    syncFolderNotice(iCloudPath, { platform: 'darwin', env: {}, home: macHome, exists: () => false }),
    /iCloud/,
  );
  assert.match(
    syncFolderNotice(`${macHome}/Documents/Universal-Companion-Plugin-abcdef12`, {
      platform: 'darwin', env: {}, home: macHome,
      exists: (candidate) => candidate.includes('com~apple~CloudDocs'),
    }),
    /iCloud/,
  );
  const sandbox = await mkdtemp(join(tmpdir(), 'ucp-startup-'));
  try {
    const docs = join(sandbox, '王 小明', 'My Documents');
    const first = await makeInstallationDirectory('abcdef1234567890', { documentsDir: docs });
    assert.equal(first, join(docs, 'Universal-Companion-Plugin-abcdef12'));
    const second = await makeInstallationDirectory('abcdef1234567890', { documentsDir: docs });
    assert.equal(second, join(docs, 'Universal-Companion-Plugin-abcdef12-2'));
    const denied = Object.assign(new Error('permission denied'), { code: 'EACCES' });
    await assert.rejects(
      () => makeInstallationDirectory('abcdef1234567890', {
        documentsDir: join(sandbox, 'locked'),
        mkdirImpl: async () => { throw denied; },
      }),
      /沒有權限寫入/,
    );
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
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
  assert.match(guide, /平台寫入預設開啟/);
  assert.match(guide, /一鍵關閉/);
  assert.match(guide, /生活閉環/);
  assert.match(guide, /窗台足跡/);
  assert.match(guide, /X 預設關閉/);
  assert.match(guide, /個人(?:（Facebook／Instagram ）)?帳號不支援/);
  assert.match(guide, /未實作/);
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
  const status = await readFile(join(projectRoot, 'docs/STATUS.md'), 'utf8');
  assert.match(status, /0\.9\.0/);
  assert.match(status, /main/);
  assert.match(status, /CI[^\n]*(?:通過|pass)/i);
  assert.match(status, /Ubuntu/);
  assert.match(status, /Windows/);
  assert.match(status, /macOS/);
  assert.match(status, /success|通過/i);
  assert.doesNotMatch(status, /d42f3da|前一個已推送 HEAD|2775ba4|52362024037|上一個階段推送到|commit 由回信申報|the commit is reported in the reply|Historical CI records|CI 紀錄（歷史事實）/);
  assert.match(guide, /即使 CI 通過也不等於實機雙擊驗證/);
  assert.match(guide, /Windows、macOS 的安裝流程/);
  assert.match(guide, /docs\/STATUS\.md/);
  // Foundation-gap guidance: OS gates, paths, self-test, cost display, share flow.
  assert.match(guide, /Windows SmartScreen/);
  assert.match(guide, /仍要執行/);
  assert.match(guide, /Gatekeeper/);
  assert.match(guide, /仍要打開/);
  assert.match(guide, /中文使用者名稱/);
  assert.match(guide, /iCloud/);
  assert.match(guide, /沒有權限寫入/);
  assert.match(guide, /連線自檢（不發文）/);
  assert.match(guide, /US\$0\.010/);
  assert.match(guide, /費用：預估/);
  assert.match(guide, /分享六步/);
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
    assert.match(output, /平台寫入告知/);
    assert.match(output, /平台寫入：開啟（預設模式 pending/);
    assert.match(output, /本地宿主測試啟動成功/);
    assert.doesNotMatch(output, /正在向官方 GitHub API 解析/);
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test('launcher local and official checks have no fixed wall-clock timeout and still fail closed', async () => {
  const { runLocalCheck, runOfficialCheck } = await import('../scripts/first-run.mjs');
  const localCalls = [];
  runLocalCheck('/tmp/ucp-local-root', {
    spawn: (command, args, options) => {
      localCalls.push({ command, args, options });
      return { status: 0 };
    },
  });
  assert.equal(localCalls.length, 1);
  assert.equal(localCalls[0].command, process.execPath);
  assert.deepEqual(localCalls[0].args, ['scripts/check.mjs']);
  assert.equal(localCalls[0].options.cwd, '/tmp/ucp-local-root');
  assert.equal(localCalls[0].options.stdio, 'inherit');
  assert.equal(Object.hasOwn(localCalls[0].options, 'timeout'), false);
  assert.equal(localCalls[0].options.timeout, undefined);

  const officialCalls = [];
  const originalWrite = process.stdout.write;
  let testCount;
  try {
    process.stdout.write = () => true;
    testCount = runOfficialCheck('/tmp/ucp-official-root', {
      spawn: (command, args, options) => {
        officialCalls.push({ command, args, options });
        return { status: 0, stdout: 'ℹ tests 475\n', stderr: '' };
      },
    });
  } finally {
    process.stdout.write = originalWrite;
  }
  assert.equal(testCount, '475');
  assert.equal(officialCalls.length, 1);
  assert.equal(officialCalls[0].command, process.execPath);
  assert.deepEqual(officialCalls[0].args, ['scripts/check.mjs']);
  assert.equal(officialCalls[0].options.cwd, '/tmp/ucp-official-root');
  assert.equal(officialCalls[0].options.encoding, 'utf8');
  assert.equal(Object.hasOwn(officialCalls[0].options, 'timeout'), false);
  assert.equal(officialCalls[0].options.timeout, undefined);

  assert.throws(
    () => runLocalCheck('/tmp/ucp-local-root', { spawn: () => ({ error: new Error('ENOENT') }) }),
    /找不到或無法執行 Node\.js/,
  );
  assert.throws(
    () => runLocalCheck('/tmp/ucp-local-root', { spawn: () => ({ status: 1 }) }),
    /本機檢查沒有通過/,
  );
  assert.throws(
    () => runOfficialCheck('/tmp/ucp-official-root', { spawn: () => ({ error: new Error('ENOENT') }) }),
    /找不到或無法執行 Node\.js/,
  );
  assert.throws(
    () => runOfficialCheck('/tmp/ucp-official-root', { spawn: () => ({ status: 1 }) }),
    /官方檢查沒有通過/,
  );
});

test('launcher check failures tell the user what happened without blaming Node.js for test failures', async () => {
  const { runLocalCheck, runOfficialCheck } = await import('../scripts/first-run.mjs');
  const errorWithCode = (code) => Object.assign(new Error(`stub failure ${code}`), { code });
  const cases = [
    {
      name: 'ENOENT',
      branch: 'node',
      result: { error: errorWithCode('ENOENT'), status: null, signal: null },
      expected: /找不到或無法執行 Node\.js/,
      forbidden: /沒有通過|測試失敗/,
    },
    {
      name: 'EACCES',
      branch: 'node',
      result: { error: errorWithCode('EACCES'), status: null, signal: null },
      expected: /找不到或無法執行 Node\.js/,
      forbidden: /沒有通過|測試失敗/,
    },
    {
      name: 'ENOBUFS',
      branch: 'buffer',
      result: { error: errorWithCode('ENOBUFS'), status: null, signal: 'SIGTERM' },
      expected: /輸出太多.*截斷.*不是測試失敗/,
      forbidden: /找不到或無法執行 Node\.js/,
    },
    {
      name: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
      branch: 'buffer',
      result: { error: errorWithCode('ERR_CHILD_PROCESS_STDIO_MAXBUFFER'), status: null, signal: 'SIGTERM' },
      expected: /輸出太多.*截斷.*不是測試失敗/,
      forbidden: /找不到或無法執行 Node\.js/,
    },
    {
      name: 'ETIMEDOUT',
      branch: 'timeout',
      result: { error: errorWithCode('ETIMEDOUT'), status: null, signal: 'SIGTERM' },
      expected: /時間上限中止.*不是 Node\.js 的問題/,
      forbidden: /找不到或無法執行 Node\.js/,
    },
    {
      name: 'SIGINT',
      branch: 'interrupted',
      result: { status: null, signal: 'SIGINT' },
      expected: /被中斷.*重新雙擊啟動檔/,
      forbidden: /找不到或無法執行 Node\.js|沒有通過/,
    },
    {
      name: 'status1',
      branch: 'failed',
      result: { status: 1, signal: null },
      expected: /沒有通過.*✖.*測試失敗.*第一個失敗的測試名稱/,
      forbidden: /請確認 Node\.js 可執行|找不到或無法執行 Node\.js|紅色叉叉/,
    },
  ];
  const runners = [
    { label: 'local', run: (result) => runLocalCheck('/tmp/ucp-local-root', { spawn: () => result }) },
    {
      label: 'official',
      run: (result) => runOfficialCheck('/tmp/ucp-official-root', {
        spawn: () => ({ stdout: '', stderr: '', ...result }),
      }),
    },
  ];
  for (const { label, run } of runners) {
    const messagesByBranch = new Map();
    for (const { name, branch, result, expected, forbidden } of cases) {
      let caught;
      try {
        run(result);
      } catch (error) {
        caught = error;
      }
      assert.ok(caught, `${label} ${name} should fail`);
      assert.equal(caught.name, 'InstallerFailure', `${label} ${name}`);
      assert.match(caught.message, expected, `${label} ${name}`);
      assert.doesNotMatch(caught.message, forbidden, `${label} ${name}`);
      assert.doesNotMatch(caught.message, /stub failure|\/tmp\/ucp-/, `${label} ${name}`);
      if (branch === 'buffer' && label === 'official') {
        assert.match(caught.message, /20 MB/, `${label} ${name}`);
      }
      if (messagesByBranch.has(branch)) {
        assert.equal(caught.message, messagesByBranch.get(branch), `${label} ${branch} should share one message`);
      } else {
        messagesByBranch.set(branch, caught.message);
      }
    }
    assert.equal(messagesByBranch.size, 5, `${label} should cover five distinct failure branches`);
    assert.equal(new Set(messagesByBranch.values()).size, 5, `${label} branches should not share messages`);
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

test('manifest hashes match checkout bytes with only line-ending normalization', async () => {
  const manifest = await readFile(join(projectRoot, 'SHA256SUMS'), 'utf8');
  for (const line of manifest.split('\n')) {
    if (!line.trim()) continue;
    const [expected, path] = [line.slice(0, 64), line.slice(66)];
    if (/\.(?:webp|png|jpe?g|gif|ico|mp4)$/i.test(path)) {
      const bytes = await readFile(join(projectRoot, path));
      assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, path);
      continue;
    }
    let text = (await readFile(join(projectRoot, path), 'utf8')).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (/\.(bat|ps1)$/.test(path)) text = text.replace(/\n/g, '\r\n');
    const content = Buffer.from(text, 'utf8');
    assert.equal(createHash('sha256').update(content).digest('hex'), expected, path);
  }
});
test('sha256sum verifies every entry in the checkout manifest', async (t) => {
  const probe = spawnSync('sha256sum', ['--version'], { encoding: 'utf8' });
  if (probe.error) {
    if (process.platform === 'linux') assert.fail(`Linux requires sha256sum: ${probe.error.message}`);
    t.skip('sha256sum is not available on this platform');
    return;
  }
  const result = spawnSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: projectRoot, encoding: 'utf8' });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const lines = (result.stdout ?? '').split('\n').filter(Boolean);
  const manifestLines = (await readFile(join(projectRoot, 'SHA256SUMS'), 'utf8')).split('\n').filter((line) => line.trim());
  assert.equal(lines.length, manifestLines.length);
  for (const line of lines) assert.match(line, /: OK$/);
  assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /FAILED/);
});
test('sha256sum and verify-integrity fail after a one-byte text change', async () => {
  const sandbox = await mkdtemp(join(tmpdir(), 'universal-companion-text-integrity-'));
  try {
    const copy = join(sandbox, 'repo');
    await cp(projectRoot, copy, { recursive: true, filter: (source) => basename(source) !== '.git' });
    const target = join(copy, '.github', 'workflows', 'ci.yml');
    const changed = Buffer.from(await readFile(target));
    const flipIndex = changed.findIndex((byte, index) =>
      index > changed.length / 4
      && ((byte >= 0x41 && byte <= 0x5a) || (byte >= 0x61 && byte <= 0x7a)));
    assert.notEqual(flipIndex, -1, 'ci.yml must contain an ASCII letter to flip');
    changed[flipIndex] ^= 0x20;
    await writeFile(target, changed);
    const verifier = spawnSync(process.execPath, ['scripts/verify-integrity.mjs'], { cwd: copy, encoding: 'utf8' });
    assert.notEqual(verifier.status, 0);
    assert.match(`${verifier.stdout}\n${verifier.stderr}`, /檔案與 manifest 不符：\.github\/workflows\/ci\.yml/);
    const sha256sum = spawnSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: copy, encoding: 'utf8' });
    if (sha256sum.error) {
      if (process.platform === 'linux') assert.fail(`Linux requires sha256sum: ${sha256sum.error.message}`);
    } else {
      assert.notEqual(sha256sum.status, 0);
      assert.match(sha256sum.stdout, /\.github\/workflows\/ci\.yml: FAILED/);
    }
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test('binary manifest hashes use raw bytes and detect a one-byte change', async () => {
  const sandbox = await mkdtemp(join(tmpdir(), 'universal-companion-binary-integrity-'));
  try {
    await mkdir(join(sandbox, 'scripts'));
    await mkdir(join(sandbox, 'src'));
    await mkdir(join(sandbox, 'test'));
    await mkdir(join(sandbox, 'assets'));
    await cp(join(projectRoot, 'scripts', 'verify-integrity.mjs'), join(sandbox, 'scripts', 'verify-integrity.mjs'));
    const bytes = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x00, 0xff, 0x0a, 0x0d, 0x57, 0x45, 0x42, 0x50]);
    const binaryPath = join(sandbox, 'assets', 'host-character-8bit.webp');
    await writeFile(binaryPath, bytes);
    const expected = createHash('sha256').update(bytes).digest('hex');
    const verifier = await readFile(join(sandbox, 'scripts', 'verify-integrity.mjs'));
    const verifierHash = createHash('sha256').update(verifier).digest('hex');
    const manifest = `${expected}  assets/host-character-8bit.webp\n${verifierHash}  scripts/verify-integrity.mjs\n`;
    await writeFile(join(sandbox, 'SHA256SUMS'), manifest);
    const pass = spawnSync(process.execPath, ['scripts/verify-integrity.mjs'], { cwd: sandbox, encoding: 'utf8' });
    assert.equal(pass.status, 0, `${pass.stdout}\n${pass.stderr}`);
    const sha256sum = spawnSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: sandbox, encoding: 'utf8' });
    if (!sha256sum.error) assert.equal(sha256sum.status, 0, `${sha256sum.stdout}\n${sha256sum.stderr}`);
    const changed = Buffer.from(bytes);
    changed[changed.length - 1] ^= 0x01;
    await writeFile(binaryPath, changed);
    const failed = spawnSync(process.execPath, ['scripts/verify-integrity.mjs'], { cwd: sandbox, encoding: 'utf8' });
    assert.notEqual(failed.status, 0);
    assert.match(`${failed.stdout}\n${failed.stderr}`, /檔案與 manifest 不符：assets\/host-character-8bit\.webp/);
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test('fresh install resolves the matching branch snapshot and installs the local host files', {
  skip: process.env.UCP_INSTALLER_CHECK_ACTIVE === '1',
  timeout: 240_000,
}, async () => {
  const { computeLocalTreeSha } = await import('../scripts/first-run.mjs');
  const manifest = await readFile(join(projectRoot, 'SHA256SUMS'), 'utf8');
  const files = new Map();
  for (const line of manifest.split('\n')) {
    if (!line.trim()) continue;
    const path = line.slice(66);
    files.set(path, await readFile(join(projectRoot, path)));
  }
  files.set('SHA256SUMS', Buffer.from(manifest, 'utf8'));
  const blobSha = (bytes) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
  const treeShaFromChildren = (children) => {
    const sorted = [...children].sort((left, right) => Buffer.compare(Buffer.from(left.sort), Buffer.from(right.sort)));
    const body = Buffer.concat(sorted.flatMap((child) => [Buffer.from(child.header), Buffer.from(child.sha, 'hex')]));
    return createHash('sha1').update(`tree ${body.length}\0`).update(body).digest('hex');
  };
  const makeNode = () => ({ files: new Map(), dirs: new Map() });
  const treeRoot = makeNode();
  for (const [path, bytes] of files) {
    const parts = path.split('/');
    let node = treeRoot;
    for (const part of parts.slice(0, -1)) {
      if (!node.dirs.has(part)) node.dirs.set(part, makeNode());
      node = node.dirs.get(part);
    }
    node.files.set(parts.at(-1), bytes);
  }
  const treeItems = [];
  const finalizeTree = (node, prefix) => {
    const children = [];
    for (const [name, bytes] of node.files) {
      const sha = blobSha(bytes);
      const path = prefix ? `${prefix}/${name}` : name;
      treeItems.push({ path, mode: '100644', type: 'blob', sha, size: bytes.length });
      children.push({ sort: `${name}\0`, header: `100644 ${name}\0`, sha });
    }
    for (const [name, child] of node.dirs) {
      const path = prefix ? `${prefix}/${name}` : name;
      const sha = finalizeTree(child, path);
      treeItems.push({ path, mode: '040000', type: 'tree', sha });
      children.push({ sort: `${name}/`, header: `40000 ${name}\0`, sha });
    }
    return treeShaFromChildren(children);
  };
  const branchTreeSha = finalizeTree(treeRoot, '');
  assert.equal(branchTreeSha, computeLocalTreeSha(projectRoot));
  const branchSha = 'b'.repeat(40);
  const mainSha = 'a'.repeat(40);
  const mainReadme = Buffer.from('# old main snapshot without local host\n', 'utf8');
  const mainBlobSha = blobSha(mainReadme);
  const mainTreeSha = treeShaFromChildren([
    { sort: 'README.md\0', header: '100644 README.md\0', sha: mainBlobSha },
  ]);
  const mainItems = [{ path: 'README.md', mode: '100644', type: 'blob', sha: mainBlobSha, size: mainReadme.length }];
  const rawRequests = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const send = (status, body, type = 'application/json') => {
      const bytes = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
      res.writeHead(status, { 'content-type': type, 'content-length': bytes.length });
      res.end(bytes);
    };
    const path = url.pathname;
    if (path === '/api/git/ref/heads/main') {
      send(200, { object: { type: 'commit', sha: mainSha } });
      return;
    }
    if (path === `/api/git/commits/${mainSha}`) {
      send(200, { sha: mainSha, tree: { sha: mainTreeSha } });
      return;
    }
    if (path === `/api/git/commits/${branchSha}`) {
      send(200, { sha: branchSha, tree: { sha: branchTreeSha } });
      return;
    }
    if (path === `/api/git/trees/${mainTreeSha}`) {
      send(200, { sha: mainTreeSha, truncated: false, tree: mainItems });
      return;
    }
    if (path === `/api/git/trees/${branchTreeSha}`) {
      send(200, { sha: branchTreeSha, truncated: false, tree: treeItems });
      return;
    }
    if (path === '/api/branches') {
      send(200, [
        { name: 'main', commit: { sha: mainSha } },
        { name: 'review/installer', commit: { sha: branchSha } },
      ]);
      return;
    }
    if (path.startsWith('/raw/')) {
      const parts = path.slice('/raw/'.length).split('/');
      const commit = parts.shift();
      const filePath = parts.map((part) => decodeURIComponent(part)).join('/');
      if (commit === branchSha && files.has(filePath)) {
        rawRequests.push(filePath);
        send(200, files.get(filePath), 'application/octet-stream');
        return;
      }
      if (commit === mainSha && filePath === 'README.md') {
        send(200, mainReadme, 'text/plain');
        return;
      }
    }
    send(404, { error: 'not found' });
  });
  const sandbox = await mkdtemp(join(tmpdir(), 'universal-companion-fresh-'));
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const port = server.address().port;
    const firstRunUrl = new URL('../scripts/first-run.mjs', import.meta.url).href;
    const wrapperPath = join(sandbox, 'run-installer.mjs');
    await writeFile(wrapperPath, [
      `import { main } from ${JSON.stringify(firstRunUrl)};`,
      'await main({ root: process.env.UCP_TEST_ROOT, apiRoot: process.env.UCP_TEST_API_ROOT, rawRoot: process.env.UCP_TEST_RAW_ROOT, documentsDir: process.env.UCP_TEST_DOCUMENTS_DIR });',
      '',
    ].join('\n'));
    const child = spawn(process.execPath, [wrapperPath], {
      cwd: projectRoot,
      env: {
        ...process.env,
        CI: '1',
        GITHUB_ACTIONS: 'true',
        GITHUB_EVENT_NAME: 'push',
        GITHUB_EVENT_BEFORE: 'HEAD^',
        GITHUB_PR_BASE_SHA: 'a'.repeat(40),
        GITHUB_PR_HEAD_SHA: 'b'.repeat(40),
        GITHUB_SHA: 'c'.repeat(40),
        GITHUB_REF: 'refs/heads/review/installer',
        UCP_SETUP_NONINTERACTIVE: '1',
        UCP_INSTALLER_CHECK_ACTIVE: '1',
        UCP_TEST_ROOT: projectRoot,
        UCP_TEST_API_ROOT: `http://127.0.0.1:${port}/api`,
        UCP_TEST_RAW_ROOT: `http://127.0.0.1:${port}/raw`,
        UCP_TEST_DOCUMENTS_DIR: join(sandbox, 'documents'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const code = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    const output = `${stdout}\n${stderr}`;
    assert.equal(code, 0, output);
    assert.match(output, /官方來源分支：review\/installer（Git tree 與這個安裝包完全相同）/);
    assert.doesNotMatch(output, /沒有分支的 Git tree 與這個安裝包相同/);
    const installedRoot = /安裝位置：(.+)/.exec(stdout)?.[1]?.trim();
    assert.ok(installedRoot, output);
    for (const path of [
      'scripts/local-host.mjs', 'src/host-entry.mjs', 'src/host.mjs', 'src/state.mjs',
      'src/local-host.mjs', 'src/local-host-ui.mjs', 'src/host/persona.mjs', 'src/host/requests.mjs',
    ]) {
      assert.ok(rawRequests.includes(path), `missing raw download: ${path}`);
      const bytes = await readFile(join(installedRoot, path));
      assert.ok(bytes.length > 0, path);
    }
    const resultText = await readFile(join(installedRoot, 'INSTALL-RESULT.txt'), 'utf8');
    assert.match(resultText, /Source branch: review\/installer/);
    assert.match(resultText, new RegExp(`Commit: ${branchSha}`));
    assert.match(resultText, /Installer package Git tree matches source tree: yes/);
    assert.match(resultText, /Official node scripts\/check\.mjs: PASS/);
    const installedReadme = await readFile(join(installedRoot, 'README.md'), 'utf8');
    assert.notEqual(installedReadme, mainReadme.toString());
    const hostCheck = spawnSync(process.execPath, ['scripts/local-host.mjs', '--check'], {
      cwd: installedRoot,
      encoding: 'utf8',
      env: { ...process.env, UCP_STATE_DIR: join(sandbox, 'host-state') },
    });
    const hostOutput = `${hostCheck.stdout ?? ''}\n${hostCheck.stderr ?? ''}`;
    assert.equal(hostCheck.status, 0, hostOutput);
    assert.match(hostOutput, /本地宿主（本機網頁）/);
    assert.match(hostOutput, /平台寫入：開啟（預設模式 pending/);
    assert.match(hostOutput, /生活閉環/);
    assert.match(hostOutput, /窗台足跡/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(sandbox, { recursive: true, force: true });
  }
});

test('fresh install fails closed when no official branch tree matches instead of installing main', {
  skip: process.env.UCP_INSTALLER_CHECK_ACTIVE === '1',
  timeout: 240_000,
}, async () => {
  const mainSha = 'a'.repeat(40);
  const otherSha = 'b'.repeat(40);
  const mainTreeSha = '1'.repeat(40);
  const otherTreeSha = '2'.repeat(40);
  const rawRequests = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const send = (status, body) => {
      const bytes = Buffer.from(JSON.stringify(body));
      res.writeHead(status, { 'content-type': 'application/json', 'content-length': bytes.length });
      res.end(bytes);
    };
    if (url.pathname === '/api/git/ref/heads/main') {
      send(200, { object: { type: 'commit', sha: mainSha } });
      return;
    }
    if (url.pathname === `/api/git/commits/${mainSha}`) {
      send(200, { sha: mainSha, tree: { sha: mainTreeSha } });
      return;
    }
    if (url.pathname === `/api/git/commits/${otherSha}`) {
      send(200, { sha: otherSha, tree: { sha: otherTreeSha } });
      return;
    }
    if (url.pathname === '/api/branches') {
      send(200, [
        { name: 'main', commit: { sha: mainSha } },
        { name: 'review/installer', commit: { sha: otherSha } },
      ]);
      return;
    }
    if (url.pathname.startsWith('/raw/')) rawRequests.push(url.pathname);
    send(404, { error: 'not found' });
  });
  const sandbox = await mkdtemp(join(tmpdir(), 'universal-companion-no-match-'));
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const port = server.address().port;
    const firstRunUrl = new URL('../scripts/first-run.mjs', import.meta.url).href;
    const wrapperPath = join(sandbox, 'run-installer.mjs');
    await writeFile(wrapperPath, [
      `import { main } from ${JSON.stringify(firstRunUrl)};`,
      'await main({ root: process.env.UCP_TEST_ROOT, apiRoot: process.env.UCP_TEST_API_ROOT, rawRoot: process.env.UCP_TEST_RAW_ROOT, documentsDir: process.env.UCP_TEST_DOCUMENTS_DIR });',
      '',
    ].join('\n'));
    const child = spawn(process.execPath, [wrapperPath], {
      cwd: projectRoot,
      env: {
        ...process.env,
        CI: '1',
        UCP_SETUP_NONINTERACTIVE: '1',
        UCP_INSTALLER_CHECK_ACTIVE: '1',
        UCP_TEST_ROOT: projectRoot,
        UCP_TEST_API_ROOT: `http://127.0.0.1:${port}/api`,
        UCP_TEST_RAW_ROOT: `http://127.0.0.1:${port}/raw`,
        UCP_TEST_DOCUMENTS_DIR: join(sandbox, 'documents'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const code = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    const output = `${stdout}\n${stderr}`;
    assert.notEqual(code, 0, output);
    assert.match(output, /找不到 Git tree 與這個安裝包完全相同的官方分支版本/);
    assert.match(output, /未改裝官方 main/);
    assert.doesNotMatch(stdout, /官方檔案已下載/);
    assert.deepEqual(rawRequests, []);
    let installedFiles = [];
    try {
      installedFiles = await filesUnder(join(sandbox, 'documents'));
    } catch (error) {
      assert.equal(error.code, 'ENOENT');
    }
    assert.equal(installedFiles.some((file) => file.endsWith('INSTALL-RESULT.txt')), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(sandbox, { recursive: true, force: true });
  }
});

function markdownWithoutFences(markdown) {
  let inFence = false;
  return markdown.split(/\r?\n/).filter((line) => {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      return false;
    }
    return !inFence;
  }).join('\n');
}

function githubHeadingSlugs(markdown) {
  const slugs = new Set();
  const counts = new Map();
  for (const line of markdownWithoutFences(markdown).split('\n')) {
    const match = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (!match) continue;
    const base = match[1]
      .replace(/`([^`]*)`/g, '$1')
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .trim()
      .replace(/\s+/g, '-');
    const count = counts.get(base) ?? 0;
    counts.set(base, count + 1);
    slugs.add(count === 0 ? base : `${base}-${count}`);
  }
  return slugs;
}

test('INSTALL guides and README internal links and section anchors resolve to existing headings', async () => {
  const files = [
    join(projectRoot, 'INSTALL-ME-FIRST_zh-TW.md'),
    join(projectRoot, 'INSTALL-ME-FIRST_en.md'),
    join(projectRoot, 'README.md'),
  ];
  const slugCache = new Map();
  const slugsFor = async (filePath) => {
    if (!slugCache.has(filePath)) {
      slugCache.set(filePath, githubHeadingSlugs(await readFile(filePath, 'utf8')));
    }
    return slugCache.get(filePath);
  };
  let anchorCount = 0;
  for (const filePath of files) {
    const markdown = await readFile(filePath, 'utf8');
    const links = [...markdownWithoutFences(markdown).matchAll(
      /(?<!!)\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g,
    )];
    for (const [, label, rawTarget] of links) {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(rawTarget)) continue;
      const hashIndex = rawTarget.indexOf('#');
      const pathPart = hashIndex === -1 ? rawTarget : rawTarget.slice(0, hashIndex);
      const anchorPart = hashIndex === -1 ? '' : rawTarget.slice(hashIndex + 1);
      const targetPath = pathPart === ''
        ? filePath
        : resolve(dirname(filePath), decodeURIComponent(pathPart));
      assert.ok(
        existsSync(targetPath),
        `${basename(filePath)} link "${label}" target does not exist: ${rawTarget}`,
      );
      if (anchorPart !== '') {
        anchorCount += 1;
        const slugs = await slugsFor(targetPath);
        const anchor = decodeURIComponent(anchorPart);
        assert.ok(
          slugs.has(anchor),
          `${basename(filePath)} link "${label}" points to a missing heading anchor in ${basename(targetPath)}: ${anchor}`,
        );
      }
    }
  }
  assert.ok(anchorCount >= 4, `expected internal section links in the INSTALL guides, found ${anchorCount}`);
});

test('project docs avoid unpushed current-state phrases and STATUS keeps pushed CI facts', async () => {
  const status = await readFile(join(projectRoot, 'docs/STATUS.md'), 'utf8');
  assert.match(status, /0\.9\.0/);
  assert.match(status, /main/);
  assert.match(status, /CI[^\n]*(?:通過|pass)/i);
  assert.match(status, /Ubuntu/);
  assert.match(status, /Windows/);
  assert.match(status, /macOS/);
  assert.match(status, /success|通過/i);
  assert.doesNotMatch(status, /d42f3da|前一個已推送 HEAD|2775ba4|52362024037/);
  const docs = [
    join(projectRoot, 'README.md'),
    join(projectRoot, 'INSTALL-ME-FIRST_zh-TW.md'),
    join(projectRoot, 'INSTALL-ME-FIRST_en.md'),
    join(projectRoot, 'SECURITY.md'),
    ...(await filesUnder(join(projectRoot, 'docs'))).filter((file) => file.endsWith('.md')),
  ];
  const forbidden = [
    /尚未\s*push/i,
    /未\s*push/i,
    /尚未推送/,
    /未推送/,
    /CI\s*尚未執行/,
    /尚未執行\s*CI/,
    /待推送後/,
    /\bnever pushed\b/i,
    /\bnot pushed\b/i,
    /\bunpushed\b/i,
    /\blocal commit\b/i,
    /\bcommitted locally\b/i,
  ];
  for (const file of docs) {
    const text = await readFile(file, 'utf8');
    for (const pattern of forbidden) {
      assert.doesNotMatch(
        text,
        pattern,
        `${basename(file)} contains forbidden unpushed-status wording: ${pattern}`,
      );
    }
  }
});

test('CHANGELOG describes changes without CI runs, test counts, or push status', async () => {
  const changelog = await readFile(join(projectRoot, 'CHANGELOG.md'), 'utf8');
  const forbidden = [
    /CI\s*run/i,
    /測試數/,
    /\b\d+\s*\/\s*\d+\s*(?:通過|測試|pass|passed)\b/i,
    /\b\d+\s+(?:tests?|項測試)\b/i,
    /\btests?\s*[:：]?\s*\d+\b/i,
    /尚未\s*push/i,
    /未\s*push/i,
    /尚未推送/,
    /未推送/,
    /已推送/,
    /推送狀態/,
    /\blocal commit\b/i,
    /\bcommitted locally\b/i,
    /\bnot pushed\b/i,
    /\bunpushed\b/i,
  ];
  for (const pattern of forbidden) {
    assert.doesNotMatch(changelog, pattern, `CHANGELOG contains forbidden wording: ${pattern}`);
  }
});
test('0.9.1 notes in CHANGELOG and STATUS describe the Git-dependent test skip without test counts', async () => {
  const changelog = await readFile(join(projectRoot, 'CHANGELOG.md'), 'utf8');
  const section = changelog.split(/^## /m).find((part) => part.startsWith('0.9.1')) ?? '';
  assert.ok(section.length > 0, 'CHANGELOG should have a 0.9.1 section');
  assert.match(section, /baseline|基線/i, 'CHANGELOG 0.9.1 should mention the baseline comparison tests');
  assert.match(section, /fresh-clone/i, 'CHANGELOG 0.9.1 should mention the fresh-clone fixture');
  assert.match(section, /Git/, 'CHANGELOG 0.9.1 should mention Git');
  assert.match(section, /略過|skip/i, 'CHANGELOG 0.9.1 should say those tests are skipped without Git');
  assert.doesNotMatch(section, /\d+\s*(?:個|項)?\s*(?:測試|tests?)/i, 'CHANGELOG 0.9.1 should not state a test count');
  const status = await readFile(join(projectRoot, 'docs/STATUS.md'), 'utf8');
  const statusHead = status.split(/^## /m).find((part) => part.startsWith('目前版本現況')) ?? '';
  assert.ok(statusHead.length > 0, 'STATUS should have a current release section');
  assert.match(statusHead, /baseline|基線/i);
  assert.match(statusHead, /fresh-clone/i);
  assert.match(statusHead, /Git/);
  assert.match(statusHead, /略過|skip/i);
  assert.doesNotMatch(statusHead, /\d+\s*(?:個|項)\s*測試/, 'STATUS should not state how many tests are skipped');
});
