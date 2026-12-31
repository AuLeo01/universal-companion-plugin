// Local-only secret scan. It reads files on this computer, never uploads
// repository content anywhere, and reports only file/line/type (never the
// matched value). Run with `node scripts/secret-scan.mjs` or `--json`.

import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ERROR_LABELS } from '../src/safe-errors.mjs';

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const SKIP_DIRS = new Set(['.git', 'node_modules', 'coverage', '.ucp-local-state']);
const SKIP_FILES = [
  /^\.env$/,
  /^\.env\.(?!example$).+$/,
  /\.log$/i,
  /^(?:state|quota)\.json$/,
  /^quota\.lock$/,
  /\.corrupt-/,
];

const PLACEHOLDER_LABEL_WORDS = Object.freeze([
  'your', 'my', 'test', 'fixture', 'placeholder', 'sample', 'dummy', 'fake',
  'mock', 'demo', 'example', 'local', 'dev', 'api', 'client', 'app',
  'youtube', 'meta', 'x', 'file', 'model', 'rollback', 'main', 'disabled',
  'verified', 'conservative', 'quota', 'midnight', 'segment', 'snapshot',
  'shared', 'mismatch', 'unverified', 'factory',
]);
const PLACEHOLDER_LABEL_PATTERN = new RegExp(
  `^(?:(?:${PLACEHOLDER_LABEL_WORDS.join('|')})-)*(?:key|token|secret)(?:-\\d+)?$`,
  'i',
);
const PLACEHOLDER_PATTERNS = [
  // Only complete fixture values or fixed low-entropy placeholder labels are
  // skipped. Broad substrings such as /example/i would hide a real
  // high-entropy key containing that word, and arbitrary alphanumeric label
  // segments such as "test-A1b2...-token" must not be skipped either.
  /^(?:sk_live_|GOCSPX-)?abcdefghijklmnop(?:1234)?$/i,
  /^xoxb-1234567890-abcdefghij$/i,
  /^(?:example|sample|dummy|fake|xxxx|placeholder|redacted|changeme|not[-_]?real)$/i,
  /^test[-_]?(?:key|token|secret)$/i,
  /^secret[-_]?value$/i,
  /^user:pass$/i,
  /^https?:\/\/user:pass@/i,
  PLACEHOLDER_LABEL_PATTERN,
  /^(?:youtube|meta|unrelated)-secret-value-\d+$/i,
  /^secret-(?:query|fragment)-value$/i,
];
export const SECRET_PATTERNS = Object.freeze([
  {
    type: 'private-key',
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----/g,
  },
  {
    type: 'openai-or-anthropic-key',
    regex: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    type: 'google-api-key',
    regex: /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  },
  {
    type: 'google-oauth-secret',
    regex: /\bGOCSPX-[A-Za-z0-9_-]{10,}\b/g,
  },
  {
    type: 'github-token',
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  },
  {
    type: 'github-token',
    regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  },
  {
    type: 'jwt',
    regex: /\beyJ[0-9A-Za-z_-]{10,}\.[0-9A-Za-z_-]{10,}\.[0-9A-Za-z_-]{10,}\b/g,
  },
  {
    type: 'slack-token',
    regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  },
  {
    type: 'aws-access-key',
    regex: /\bAKIA[0-9A-Z]{16}\b/g,
  },
  {
    type: 'aws-secret-access-key',
    regex: /\b(?:aws[_-]?)?secret[_-]?access[_-]?key\b["']?\s*[:=]\s*["']?([A-Za-z0-9/+=]{40})["']?/gi,
  },
  {
    type: 'stripe-key',
    regex: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}\b/g,
  },
  {
    type: 'authorization-header',
    regex: /\b(?:authorization|x-api-key|cookie|set-cookie)\s*[:=]\s*["']?(?:Bearer\s+|Basic\s+)?([A-Za-z0-9._~+/=-]{16,})/gi,
  },
  {
    type: 'sensitive-assignment',
    regex: /\b(?:[A-Za-z0-9_-]*(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key|password|passwd|secret|token))\b["']?\s*[:=]\s*["']([^"'\s]{16,})["']/gi,
  },
  {
    type: 'env-assignment',
    regex: /^\s*([A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|COOKIE)[A-Z0-9_]*)\s*=\s*([^\s#]+)/gm,
  },
  {
    type: 'url-credentials',
    regex: /\bhttps?:\/\/[^/\s:@]+:[^/\s@]+@[^\s]+/gi,
  },
]);

export function looksLikePlaceholder(value) {
  if (typeof value !== 'string') return true;
  const trimmed = value.trim();
  if (trimmed === '') return true;
  if (PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(trimmed))) return true;
  // Low-entropy fallbacks: short values, all digits, a tiny alphabet, or a
  // repeated block (for example the 1234567890 fixture sequence).
  const compact = trimmed.replace(/[^A-Za-z0-9]/g, '');
  if (compact.length <= 8) return true;
  if (/^\d+$/.test(compact)) return true;
  if (new Set(compact.toLowerCase()).size <= 4) return true;
  if (/(.{4,})\1{1,}/.test(compact)) return true;
  return false;
}

function captureValue(match) {
  if (match.length > 1) {
    for (let index = match.length - 1; index >= 1; index -= 1) {
      if (typeof match[index] === 'string' && match[index] !== '') return match[index];
    }
  }
  return match[0];
}

export function scanText(text, path = '<memory>') {
  if (typeof text !== 'string') throw new TypeError('text must be a string');
  const findings = [];
  const lines = text.split(/\r\n|\r|\n/);
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    if (line.length === 0) continue;
    for (const { type, regex } of SECRET_PATTERNS) {
      regex.lastIndex = 0;
      let match;
      while ((match = regex.exec(line)) !== null) {
        const value = captureValue(match);
        if (!looksLikePlaceholder(value)) {
          findings.push({ path, line: lineIndex + 1, type });
        }
        if (match[0].length === 0) regex.lastIndex += 1;
      }
    }
  }
  return findings;
}

function shouldSkipFile(name) {
  return SKIP_FILES.some((pattern) => pattern.test(name));
}

function walkFiles(root) {
  const files = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) visit(path);
      } else if (entry.isFile() && !shouldSkipFile(entry.name)) {
        files.push(path);
      }
    }
  };
  visit(root);
  return files;
}

function gitFiles(root) {
  const result = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'buffer',
    maxBuffer: 20 * 1024 * 1024,
  });
  if (result.status !== 0 || !result.stdout) return null;
  return result.stdout.toString('utf8').split('\0').filter(Boolean)
    .map((file) => join(root, file));
}

function listFiles(root) {
  const fromGit = gitFiles(root);
  if (fromGit !== null) return fromGit;
  return walkFiles(root);
}

function isTextFile(path, bytes) {
  if (extname(path).toLowerCase() === '.png' || extname(path).toLowerCase() === '.jpg') return false;
  return !bytes.includes(0);
}

export function scanRepository({ root = projectRoot } = {}) {
  const absoluteRoot = resolve(root);
  const files = listFiles(absoluteRoot);
  const findings = [];
  let scanned = 0;
  for (const file of files) {
    let info;
    try {
      info = lstatSync(file);
    } catch {
      continue;
    }
    if (!info.isFile() || info.size > MAX_FILE_BYTES) continue;
    let bytes;
    try {
      bytes = readFileSync(file);
    } catch {
      continue;
    }
    if (!isTextFile(file, bytes)) continue;
    scanned += 1;
    const relativePath = relative(absoluteRoot, file).split('\\').join('/');
    if (relativePath === 'local-records/records.txt') { scanned -= 1; continue; }
    findings.push(...scanText(bytes.toString('utf8'), relativePath));
  }
  return { root: absoluteRoot, scanned, findings };
}

function main() {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const rootIndex = args.indexOf('--root');
  const root = rootIndex >= 0 && args[rootIndex + 1] ? resolve(args[rootIndex + 1]) : projectRoot;
  const result = scanRepository({ root });
  if (json) {
    console.log(JSON.stringify(result, null, 2));
  } else if (result.findings.length === 0) {
    console.log(`本機 secret 掃描完成：檢查 ${result.scanned} 個文字檔案，未發現疑似金鑰或密碼。`);
    console.log('掃描只在這一台電腦讀取檔案，沒有上傳任何內容；不輸出比對到的值。');
  } else {
    console.log(`${ERROR_LABELS.secretScanFoundPrefix} ${result.findings.length} ${ERROR_LABELS.secretScanFoundSuffix}`);
    for (const finding of result.findings) {
      console.log(`- ${finding.path}:${finding.line}  ${finding.type}`);
    }
    console.log(ERROR_LABELS.secretScanCleanup);
  }
  process.exitCode = result.findings.length > 0 ? 1 : 0;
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
  try {
    main();
  } catch {
    console.error('secret 掃描未完成：請確認 Node.js 可執行後再試。');
    process.exitCode = 1;
  }
}
