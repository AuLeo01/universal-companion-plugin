import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { createUniversalCompanion } from '../src/index.mjs';

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));

const credentialEnvironment = new Map([
  ['YOUTUBE_API_KEY', 'youtubeApiKey'],
  ['YOUTUBE_ACCESS_TOKEN', 'youtubeAccessToken'],
  ['X_BEARER_TOKEN', 'xBearerToken'],
  ['META_ACCESS_TOKEN', 'metaAccessToken'],
  ['MODEL_API_KEY', 'modelApiKey'],
]);

/**
 * Read only the credential names this demo understands from a local .env.
 * Values stay in memory and are never printed or written anywhere.
 */
export function readLocalEnvironment(path) {
  if (!existsSync(path)) return { values: {}, count: 0 };
  const values = {};
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return { values: {}, count: 0 };
  }
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = /^([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/.exec(trimmed);
    if (!match) continue;
    const [, name, raw] = match;
    if (!credentialEnvironment.has(name)) continue;
    let value = raw;
    try {
      value = JSON.parse(raw);
    } catch {
      value = raw.replace(/^['"]|['"]$/g, '');
    }
    if (typeof value === 'string' && value !== '') values[name] = value;
  }
  return { values, count: Object.keys(values).length };
}

/**
 * Prefer persona.local.json created by the installer; otherwise show the
 * shipped example. Invalid local files are ignored with a warning instead
 * of preventing the read-only demo from opening.
 */
export function loadLocalPersona(root = projectRoot) {
  const localPath = join(root, 'persona.local.json');
  const examplePath = join(root, 'docs', 'persona', 'example.json');
  const localExists = existsSync(localPath);
  const path = localExists ? localPath : examplePath;
  if (!existsSync(path)) {
    return { persona: null, label: '未設定', warning: null };
  }
  const label = localExists ? '你的 persona.local.json' : '官方範例 docs/persona/example.json';
  try {
    return { persona: JSON.parse(readFileSync(path, 'utf8')), label, warning: null };
  } catch (error) {
    return {
      persona: null,
      label: '讀取失敗',
      warning: `人設檔無法讀取或不是有效 JSON，已忽略（${error.message}）。`,
    };
  }
}

/**
 * Create the smallest honest host example: no network platforms are enabled,
 * writes are explicitly switched off (stage 1 keeps this demo read-only
 * while the core default becomes writes-on; host integration lands in
 * stage 2), and no state is persisted.
 */
export function createDemoCompanion(root = projectRoot) {
  const environment = readLocalEnvironment(join(root, '.env'));
  const credentials = {};
  for (const [name, key] of credentialEnvironment) {
    if (environment.values[name]) credentials[key] = environment.values[name];
  }
  const personaInfo = loadLocalPersona(root);
  const companion = createUniversalCompanion({
    config: {
      readOnly: true,
      allowWrite: false,
      write: { enabled: false, mode: 'pending' },
      youtube: { enabled: false },
      x: { enabled: false },
      meta: {
        facebookPage: false,
        instagramProfessional: false,
        threads: false,
      },
    },
    credentials,
    persona: personaInfo.persona,
  });
  return { companion, environmentCount: environment.count, personaInfo };
}

export function describeDemo({ companion, environmentCount, personaInfo }) {
  const persona = companion.persona;
  const windows = persona?.schedule?.activeWindows ?? [];
  const active = windows.length > 0
    ? windows.map((window) => `${window.start}–${window.end}`).join('、')
    : '核心預設 20:00–22:00（尚未載入人設時段）';
  const timezone = persona?.schedule?.timezone ? `（${persona.schedule.timezone}）` : '';
  return [
    'Universal Companion Plugin｜本地示範宿主（唯讀）',
    '這不是社群 App，不會連線到平台，也不會發文。',
    '',
    '【已載入】',
    '插件核心：成功建立',
    `發文：${companion.config.write.enabled ? '開啟' : '關閉（預設）'}`,
    `唯讀模式：${companion.config.readOnly ? '是' : '否'}`,
    '網路平台：全部關閉（此示範不連線）',
    `金鑰：${environmentCount === 0 ? '未找到 .env，或沒有可用的金鑰欄位' : `已從 .env 讀取 ${environmentCount} 個欄位（不顯示內容）`}`,
    `人設：${persona ? `${persona.name}（${personaInfo.label}）` : '未載入'}`,
    `人設活躍時段：${active}${timezone}`,
    '狀態儲存：本次示範不寫入檔案',
    '',
    '下一步：這只證明插件核心能在你的電腦載入。私人聊天請開啟內建本地宿主（scripts/local-host.mjs，本機網頁）；平台讀取或發文仍需要另一個支援此插件的宿主，本專案沒有內建完整社群介面。',
  ];
}

export async function runMinimalHost({
  root = projectRoot,
  waitForClose = false,
  write = (line) => console.log(line),
} = {}) {
  const demo = createDemoCompanion(root);
  for (const line of describeDemo(demo)) write(line);
  if (demo.personaInfo.warning) write(`注意：${demo.personaInfo.warning}`);
  if (waitForClose) {
    write('');
    write('按 Enter 關閉視窗。');
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    await prompt.question('');
    prompt.close();
  }
  return demo;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const checkOnly = args.has('--check')
    || process.env.UCP_HOST_NONINTERACTIVE === '1'
    || !process.stdin.isTTY;
  const waitForClose = !args.has('--no-wait') && !checkOnly;
  await runMinimalHost({ waitForClose });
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
    console.error(`本地示範宿主無法啟動：${error.message}`);
    process.exitCode = 1;
  });
}
