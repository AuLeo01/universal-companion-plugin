import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

try {
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  if (readFileSync(join(root, 'local-records', 'records.txt')).length !== 0) throw new Error('integrity');
} catch {
  console.log('check: 本機資料完整性檢查未通過');
  process.exit(1);
}

function filesUnder(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...filesUnder(path));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

execFileSync(process.execPath, ['scripts/verify-integrity.mjs'], { stdio: 'inherit' });
execFileSync(process.execPath, ['scripts/secret-scan.mjs'], { stdio: 'inherit' });

const roots = ['src', 'test', 'scripts'];
const codeFiles = roots.flatMap(filesUnder).filter((file) => file.endsWith('.mjs')).sort();
for (const file of codeFiles) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}
const isCI = process.env.CI === 'true' || process.env.GITHUB_ACTIONS === 'true';
function gitOutput(args) {
  return execFileSync('git', args, {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}
function resolveCommit(ref) {
  if (!ref) return null;
  try {
    return gitOutput(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  } catch {
    return null;
  }
}
function failClosed(message) {
  console.log(`check: ${message}`);
  process.exit(1);
}
let baselineParent = null;
if (isCI) {
  const event = process.env.GITHUB_EVENT_NAME || '';
  if (event === 'pull_request' || event.startsWith('pull_request_')) {
    const baseSha = process.env.GITHUB_PR_BASE_SHA || '';
    const headSha = process.env.GITHUB_PR_HEAD_SHA || '';
    if (!baseSha || !headSha) {
      failClosed('CI pull_request is missing base/head SHA; refusing to skip parent baseline comparison');
    }
    try {
      baselineParent = gitOutput(['merge-base', baseSha, headSha]);
    } catch {
      failClosed(`CI pull_request could not compute merge-base for ${baseSha}..${headSha}; refusing to skip parent baseline comparison`);
    }
  } else if (event === 'push') {
    const before = process.env.GITHUB_EVENT_BEFORE || '';
    if (!before || /^0+$/.test(before)) {
      failClosed('CI push is missing github.event.before; refusing to skip parent baseline comparison');
    }
    baselineParent = resolveCommit(before);
    if (!baselineParent) {
      failClosed(`CI push parent commit ${before} is not available; refusing to skip parent baseline comparison`);
    }
  } else {
    failClosed(`CI event "${event || 'unknown'}" has no parent commit source; refusing to skip parent baseline comparison`);
  }
} else {
  const head = resolveCommit('HEAD');
  if (!head) {
    console.log('check: no Git history is available in this checkout; running error-exits --check without parent baseline comparison');
  } else {
    baselineParent = resolveCommit('HEAD^');
    if (!baselineParent) {
      console.log('check: local checkout has no parent commit; running error-exits --check without parent baseline comparison');
    }
  }
}
const BASELINE_BASE = 'a3a3711';
const baselineBaseAvailable = resolveCommit(BASELINE_BASE) !== null;
if (!baselineBaseAvailable) {
  if (isCI) {
    failClosed(`CI checkout is missing baseline base ${BASELINE_BASE}; refusing to skip relative baseline comparison`);
  }
  console.log(`check: baseline base ${BASELINE_BASE} is not available in this checkout; running error-exits --check without ${BASELINE_BASE} baseline comparison`);
}
execFileSync(process.execPath, [
  'scripts/error-exits.mjs',
  '--check',
  ...(baselineBaseAvailable ? ['--baseline-base', BASELINE_BASE] : []),
  ...(baselineParent ? ['--baseline-parent', baselineParent] : []),
], { stdio: 'inherit' });

const isTestFile = (file) => {
  const basename = file.slice(Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\')) + 1);
  return /(?:\.(?:test|spec)|^test(?:-[^.]+)?)\.(?:cjs|mjs|js)$/.test(basename);
};
const testFiles = filesUnder('test').filter(isTestFile).sort();
if (testFiles.length === 0) throw new Error('No manifest-verified test files were found under test/.');
execFileSync(process.execPath, ['--test', ...testFiles], { stdio: 'inherit' });
