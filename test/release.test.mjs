import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertLocalDataIntegrity,
  buildReleasePackages,
  collectPackageFiles,
  parseManifest,
  readTarGzEntries,
  readZipEntries,
} from '../scripts/package-release.mjs';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const version = '0.9.1';
const rootName = `universal-companion-plugin-${version}`;
const executablePaths = new Set(['START_HERE_MAC.command', 'START_HERE_LINUX.sh']);

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function sortedPaths(paths) {
  return [...paths].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

function isLocalStatePath(path) {
  const base = path.split('/').at(-1);
  if (/(?:^|\/)(?:\.git|node_modules|coverage|\.ucp-local-state)(?:\/|$)/.test(path)) return true;
  if (base === '.env') return true;
  if (/^\.env\./i.test(base) && !/^\.env\.example$/i.test(base)) return true;
  if (/^(?:state|quota)\.json$/i.test(base) || /^quota\.lock$/i.test(base)) return true;
  if (/^credentials.*\.json$/i.test(base)) return true;
  if (/^.*token.*\.json$/i.test(base) || /^.*secret.*\.json$/i.test(base)) return true;
  if (/^INSTALL-RESULT\.txt$/i.test(base) || /^persona\.local\.json$/i.test(base)) return true;
  if (/\.log$/i.test(base) || /\.corrupt-/i.test(base)) return true;
  return false;
}

async function copyProject(destination) {
  await cp(projectRoot, destination, {
    recursive: true,
    filter: (source) => {
      const relativePath = relative(projectRoot, source).split(sep).join('/');
      if (relativePath === '') return true;
      const first = relativePath.split('/')[0];
      return !['.git', 'release', 'node_modules', 'coverage', '.ucp-local-state'].includes(first);
    },
  });
}

async function writeLocalState(root) {
  const files = {
    '.env': 'local env marker\n',
    '.env.local': 'local env marker\n',
    'state.json': '{"local":true}\n',
    'credentials.json': '{"value":"local-only"}\n',
    'oauth-token.json': '{"value":"local-only"}\n',
    'my-secret.json': '{"value":"local-only"}\n',
    'quota.json': '{"local":true}\n',
    'quota.lock': 'lock\n',
    'INSTALL-RESULT.txt': 'local install result\n',
    'persona.local.json': '{"name":"local"}\n',
    'debug.log': 'local log\n',
    '.ucp-local-state/state.json': '{"local":true}\n',
    'node_modules/example-package/index.js': 'export default 1;\n',
    'coverage/report.txt': 'local coverage\n',
  };
  for (const [relativePath, content] of Object.entries(files)) {
    const target = join(root, ...relativePath.split('/'));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content, 'utf8');
  }
}

async function extractEntries(entries, destination) {
  for (const [name, entry] of entries) {
    const target = join(destination, ...name.split('/'));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, entry.data);
  }
}

function runNode(args, cwd) {
  const result = spawnSync(process.execPath, args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, CI: '1' },
  });
  assert.equal(
    result.status,
    0,
    `node ${args.join(' ')} failed in ${cwd}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
  return result;
}

test('release archives match the manifest, exclude local state, and are reproducible', async () => {
  const sandbox = await mkdtemp(join(tmpdir(), 'ucp-release-archive-'));
  try {
    const project = join(sandbox, 'project');
    await copyProject(project);
    await writeLocalState(project);

    const outputA = join(sandbox, 'out-a');
    const outputB = join(sandbox, 'out-b');
    const first = buildReleasePackages({ root: project, outputDir: outputA });
    const second = buildReleasePackages({ root: project, outputDir: outputB });

    assert.equal(first.version, version);
    assert.equal(first.rootName, rootName);
    assert.equal(first.zipSha256, second.zipSha256);
    assert.equal(first.tarSha256, second.tarSha256);
    assert.equal(first.notes, second.notes);
    assert.deepEqual(await readFile(first.zipPath), await readFile(second.zipPath));
    assert.deepEqual(await readFile(first.tarPath), await readFile(second.tarPath));

    const manifestPaths = parseManifest(project).map((entry) => entry.path);
    assert.ok(manifestPaths.includes('scripts/package-release.mjs'));
    assert.ok(manifestPaths.includes('test/release.test.mjs'));
    const expectedPaths = sortedPaths([...manifestPaths, 'SHA256SUMS']);
    assert.deepEqual(first.entries, expectedPaths);

    const files = new Map(collectPackageFiles(project).map((file) => [file.path, file]));
    assert.equal(files.get('local-records/records.txt').data.length, 0);
    const zipEntries = readZipEntries(await readFile(first.zipPath));
    const tarEntries = readTarGzEntries(await readFile(first.tarPath));

    for (const [label, entries] of [['zip', zipEntries], ['tar.gz', tarEntries]]) {
      const names = [...entries.keys()];
      for (const name of names) {
        assert.ok(name.startsWith(`${rootName}/`), `${label} entry is outside the root folder: ${name}`);
      }
      const paths = sortedPaths(names.map((name) => name.slice(rootName.length + 1)));
      assert.deepEqual(paths, expectedPaths, `${label} entry list differs from manifest plus SHA256SUMS`);
      assert.ok(paths.includes('.env.example'), `${label} should include .env.example`);
      for (const path of paths) {
        assert.equal(isLocalStatePath(path), false, `${label} contains local or sensitive state: ${path}`);
      }
      for (const path of expectedPaths) {
        const entry = entries.get(`${rootName}/${path}`);
        assert.ok(entry, `${label} is missing ${path}`);
        const expectedFile = files.get(path);
        assert.ok(expectedFile, `missing package file ${path}`);
        assert.deepEqual(entry.data, expectedFile.data, `${label} bytes differ for ${path}`);
        const expectedMode = executablePaths.has(path) ? 0o755 : 0o644;
        assert.equal(entry.mode, expectedMode, `${label} mode differs for ${path}`);
      }
      for (const forbidden of ['.env', 'state.json', 'credentials.json', 'token.json', 'secret.json', 'node_modules/example-package/index.js']) {
        assert.equal(entries.has(`${rootName}/${forbidden}`), false, `${label} contains ${forbidden}`);
      }
    }

    for (const path of ['START_HERE_WINDOWS.bat', 'scripts/windows-launcher.ps1']) {
      const text = files.get(path).data.toString('utf8');
      assert.match(text, /\r\n/, `${path} should use CRLF in the archive`);
      assert.doesNotMatch(text, /(?<!\r)\n/, `${path} has a bare LF in the archive`);
    }
    for (const path of ['README.md', 'docs/STATUS.md', 'scripts/package-release.mjs']) {
      assert.doesNotMatch(files.get(path).data.toString('utf8'), /\r/, `${path} should use LF in the archive`);
    }
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test('unpacked release archives pass integrity, secret scan, and optional sha256sum verification', async () => {
  const sandbox = await mkdtemp(join(tmpdir(), 'ucp-release-unpack-'));
  try {
    const result = buildReleasePackages({ root: projectRoot, outputDir: join(sandbox, 'out') });
    const zipDir = join(sandbox, 'zip');
    const tarDir = join(sandbox, 'tar');
    await extractEntries(readZipEntries(await readFile(result.zipPath)), zipDir);
    await extractEntries(readTarGzEntries(await readFile(result.tarPath)), tarDir);

    const zipRoot = join(zipDir, rootName);
    const tarRoot = join(tarDir, rootName);
    assert.ok(existsSync(join(zipRoot, 'START_HERE_WINDOWS.bat')));
    assert.ok(existsSync(join(tarRoot, 'START_HERE_LINUX.sh')));

    runNode(['scripts/verify-integrity.mjs'], zipRoot);
    runNode(['scripts/secret-scan.mjs'], zipRoot);
    runNode(['--check', 'scripts/check.mjs'], zipRoot);
    runNode(['--check', 'scripts/package-release.mjs'], zipRoot);
    runNode(['scripts/verify-integrity.mjs'], tarRoot);

    const probe = spawnSync('sha256sum', ['--version'], { encoding: 'utf8' });
    if (probe.error?.code !== 'ENOENT' && probe.status === 0) {
      const check = spawnSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: zipRoot, encoding: 'utf8' });
      assert.equal(check.status, 0, `sha256sum -c failed\nstdout:\n${check.stdout}\nstderr:\n${check.stderr}`);
      assert.doesNotMatch(check.stdout, /FAILED/);
      const expectedCount = parseManifest(projectRoot).length;
      const okLines = check.stdout.split('\n').filter((line) => line.endsWith(': OK'));
      assert.equal(okLines.length, expectedCount, 'sha256sum -c should verify every manifest entry');
    }
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test('release notes are bilingual, include archive hashes and required facts, and match versions', async () => {
  const sandbox = await mkdtemp(join(tmpdir(), 'ucp-release-notes-'));
  try {
    const result = buildReleasePackages({ root: projectRoot, outputDir: join(sandbox, 'out') });
    const notes = await readFile(result.notesPath, 'utf8');
    assert.equal(result.notesPath, join(sandbox, 'out', `RELEASE_NOTES_v${version}.md`));
    assert.ok(notes.startsWith(`# Universal Companion Plugin ${version}`));

    const chineseIndex = notes.indexOf('## 繁體中文');
    const englishIndex = notes.indexOf('## English');
    assert.ok(chineseIndex >= 0, 'release notes should have a Traditional Chinese section');
    assert.ok(englishIndex > chineseIndex, 'English section should follow the Traditional Chinese section');

    const zhRequired = [
      '朵兒', '下載', 'START_HERE_WINDOWS.bat', 'START_HERE_MAC.command', 'START_HERE_LINUX.sh',
      'Node.js 22.13', 'SmartScreen', 'Gatekeeper', '主要功能', '127.0.0.1',
      '200,000', '4,000,000', '80%', '100%', '我餓到無法動了，去睡覺囉',
      '平台寫入預設開啟', '一鍵關閉', '金鑰只留在你自己的電腦', '.env',
      '不保存原句', '窗台日記', '草稿副本', '平台既有', '真實憑據尚未實測', 'mock',
      'Windows／macOS', '真機', 'X 發文成本', 'YouTube quota units',
      'MIT', 'CC BY 4.0', 'assets/host-character-8bit.webp', 'SHA-256', 'SHA256SUMS', '指紋',
      '大約', '分鐘', '成功時', '瀏覽器', 'Ctrl+C', '關閉啟動器視窗', '鑰匙',
      'INSTALL-ME-FIRST', '以本頁',
      '沒有固定時間上限', '較慢的電腦', '大致相同', '簽章', '抓不到',
      '檢查被中斷', '✖', '如果是測試失敗', '第一個失敗的測試名稱', '重裝 Node.js',
    ];
    for (const text of zhRequired) assert.ok(notes.includes(text), `release notes missing Chinese fact: ${text}`);

    const enRequired = [
      'Duoer', 'download', 'START_HERE_WINDOWS.bat', 'START_HERE_MAC.command', 'START_HERE_LINUX.sh',
      'Node.js 22.13', 'SmartScreen', 'Gatekeeper', '127.0.0.1',
      '200,000', '4,000,000', '80%', '100%', '我餓到無法動了，去睡覺囉',
      'Platform writing is on by default', 'one-click off', 'Credentials stay on your own computer', '.env',
      'crisis event record', 'original wording', 'windowsill diary', 'draft copies', 'platform records',
      'Real credentials have not been tested', 'mocks', 'Windows/macOS', 'real hardware',
      'X posting costs', 'YouTube quota units', 'MIT', 'CC BY 4.0',
      'assets/host-character-8bit.webp', 'SHA-256', 'SHA256SUMS', 'fingerprint',
      'about', 'minutes', 'succeeds', 'browser', 'Ctrl+C', 'launcher window', 'keys',
      'INSTALL-ME-FIRST', 'this page',
      'no fixed time limit', 'slower computers', 'mostly the same', 'signature', 'none is detected',
      'check was interrupted', '✖', 'test failure', 'first failed test', 'reinstall Node.js',
    ];
    for (const text of enRequired) assert.ok(notes.includes(text), `release notes missing English fact: ${text}`);
    assert.match(notes, /(?:自己電腦[^。]{0,40}鑰匙|鑰匙[^。]{0,40}自己電腦)/);
    assert.match(notes, /keys?[^.]{0,120}own computer/i);

    assert.ok(notes.includes(result.zipName));
    assert.ok(notes.includes(result.tarName));
    assert.ok(notes.includes(String(result.zipSize)));
    assert.ok(notes.includes(String(result.tarSize)));
    assert.ok(notes.includes(result.zipSha256));
    assert.ok(notes.includes(result.tarSha256));
    assert.equal(result.zipSha256, sha256(await readFile(result.zipPath)));
    assert.equal(result.tarSha256, sha256(await readFile(result.tarPath)));
    assert.equal(sha256(await readFile(result.zipPath)), result.zipSha256);

    assert.doesNotMatch(notes, /不存原句|原句不落地|原句不寫入|no original text stored/i);
    assert.doesNotMatch(notes, /雙代理|複核|review\/installer|待推送|尚未推送|未推送|CI\s*run|local commit|not pushed|unpushed/i);

    const packageJson = JSON.parse(await readFile(join(projectRoot, 'package.json'), 'utf8'));
    assert.equal(packageJson.version, version);
    const changelog = await readFile(join(projectRoot, 'CHANGELOG.md'), 'utf8');
    assert.match(changelog, new RegExp(`^## ${version.replace(/\./g, '\\.')}\\b`, 'm'));
    const status = await readFile(join(projectRoot, 'docs/STATUS.md'), 'utf8');
    assert.ok(status.includes(version), 'STATUS.md should mention the current release version');
    const readme = await readFile(join(projectRoot, 'README.md'), 'utf8');
    assert.match(readme, /releases\/latest/);
    assert.ok(readme.includes(`${rootName}.zip`));
    assert.ok(readme.includes(`${rootName}.tar.gz`));
    assert.ok(notes.includes(version));
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test('release archives exclude release directories at any depth, including manifest entries', async () => {
  const sandbox = await mkdtemp(join(tmpdir(), 'ucp-release-exclude-'));
  try {
    const project = join(sandbox, 'project');
    await copyProject(project);
    await mkdir(join(project, 'release'), { recursive: true });
    await writeFile(join(project, 'release', 'local.txt'), 'top-level release marker\n', 'utf8');
    await mkdir(join(project, 'nested', 'release', 'deeper'), { recursive: true });
    await writeFile(join(project, 'nested', 'release', 'deeper', 'note.txt'), 'nested release marker\n', 'utf8');
    const manifestPath = join(project, 'SHA256SUMS');
    const originalManifest = await readFile(manifestPath, 'utf8');
    const skippedPath = 'nested/release/from-manifest.txt';
    await writeFile(manifestPath, `${originalManifest}${'a'.repeat(64)}  ${skippedPath}\n`, 'utf8');

    const manifestPaths = parseManifest(project).map((entry) => entry.path);
    assert.equal(manifestPaths.includes(skippedPath), false, 'manifest entries under release/ should be skipped');
    const result = buildReleasePackages({ root: project, outputDir: join(sandbox, 'out') });
    assert.equal(result.entries.some((path) => /(?:^|\/)release(?:\/|$)/.test(path)), false);
    const zipEntries = readZipEntries(await readFile(result.zipPath));
    const tarEntries = readTarGzEntries(await readFile(result.tarPath));
    for (const [label, entries] of [['zip', zipEntries], ['tar.gz', tarEntries]]) {
      for (const name of entries.keys()) {
        const path = name.slice(result.rootName.length + 1);
        assert.equal(/(?:^|\/)release(?:\/|$)/.test(path), false, `${label} includes release path: ${name}`);
      }
      assert.equal(entries.has(`${result.rootName}/release/local.txt`), false);
      assert.equal(entries.has(`${result.rootName}/nested/release/deeper/note.txt`), false);
      assert.equal(entries.has(`${result.rootName}/${skippedPath}`), false);
    }
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test('release packaging stops on symbolic links and does not create output', {
  skip: process.platform === 'win32' ? 'symbolic links may require elevated privileges on Windows' : false,
}, async () => {
  const sandbox = await mkdtemp(join(tmpdir(), 'ucp-release-symlink-'));
  try {
    const project = join(sandbox, 'project');
    await copyProject(project);
    const outside = join(sandbox, 'outside.txt');
    await writeFile(outside, 'symlink target must not be packaged\n', 'utf8');
    await symlink(outside, join(project, 'docs', 'outside-link.txt'));
    const outputDir = join(sandbox, 'out');
    assert.throws(
      () => buildReleasePackages({ root: project, outputDir }),
      (error) => {
        assert.match(error.message, /symbolic link/i);
        assert.ok(error.message.includes('docs/outside-link.txt'));
        assert.equal(error.relativePath, 'docs/outside-link.txt');
        return true;
      },
    );
    assert.equal(existsSync(outputDir), false, 'failed packaging should not create output');
    assert.equal(existsSync(join(outputDir, `${rootName}.zip`)), false);
    assert.equal(existsSync(join(outputDir, `${rootName}.tar.gz`)), false);
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test('release packaging refuses a manifest file that no longer matches its hash', async () => {
  const sandbox = await mkdtemp(join(tmpdir(), 'ucp-release-tamper-'));
  try {
    const project = join(sandbox, 'project');
    await copyProject(project);
    const readmePath = join(project, 'README.md');
    const original = await readFile(readmePath, 'utf8');
    await writeFile(readmePath, `${original}\nchanged after manifest generation\n`, 'utf8');
    assert.throws(
      () => buildReleasePackages({ root: project, outputDir: join(sandbox, 'out') }),
      /does not match SHA256SUMS/,
    );
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test('non-empty local records fail integrity and release packaging generically', async () => {
  const sandbox = await mkdtemp(join(tmpdir(), 'ucp-local-integrity-'));
  try {
    const project = join(sandbox, 'project');
    await copyProject(project);
    await writeFile(join(project, 'local-records', 'records.txt'), 'marker\n', 'utf8');
    assert.throws(() => assertLocalDataIntegrity(project), /local data integrity check failed/);
    assert.throws(
      () => buildReleasePackages({ root: project, outputDir: join(sandbox, 'out') }),
      /local data integrity check failed/,
    );
    const result = spawnSync(process.execPath, ['scripts/check.mjs'], {
      cwd: project, encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stdout, /本機資料完整性檢查未通過/);
    assert.doesNotMatch(result.stdout + result.stderr, /records\.txt|withdrawal|退縮/);
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});
