import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ERROR_CODES, ERROR_CODE_FIELDS, ERROR_PREFIXES, ERROR_REMINDER,
  createErrorRecord, errorExit, errorNotice, formatErrorText, normalizeErrorRecord, safeErrorInfo,
} from '../src/safe-errors.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

function runScript(cwd, args) {
  return spawnSync(process.execPath, ['scripts/error-exits.mjs', ...args], {
    cwd,
    encoding: 'utf8',
  });
}

function runCheck(cwd) {
  return runScript(cwd, ['--check']);
}

function gitIsAvailable() {
  const probe = spawnSync('git', ['--version'], { encoding: 'utf8' });
  return !probe.error && probe.status === 0;
}
function makeCopy(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ucp-error-exits-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(join(root, 'src'), join(dir, 'src'), { recursive: true });
  cpSync(join(root, 'scripts'), join(dir, 'scripts'), { recursive: true });
  mkdirSync(join(dir, 'docs'), { recursive: true });
  cpSync(join(root, 'docs', 'error-exits.md'), join(dir, 'docs', 'error-exits.md'));
  return dir;
}

function lastLineNumberAfterAppend(file, appended) {
  const before = readFileSync(file, 'utf8');
  const line = before.endsWith('\n')
    ? before.split('\n').length
    : before.split('\n').length + 1;
  appendFileSync(file, appended);
  return line;
}

test('B4 registry has complete fields for every ERROR_CODES entry', () => {
  assert.deepEqual(ERROR_CODE_FIELDS, ['errorCategory', 'errorAt', 'errorPlatform', 'errorSurface']);
  const entries = Object.values(ERROR_CODES);
  assert.equal(entries.length, 7);
  for (const entry of entries) {
    assert.equal(entry.code, entry.category);
    assert.equal(typeof entry.title, 'string');
    assert.ok(entry.title.length > 0);
    assert.equal(typeof entry.advice, 'string');
    assert.equal(entry.text, entry.advice ? `${entry.title}：${entry.advice}` : entry.title);
    assert.equal(entry.message, entry.text);
    assert.deepEqual(entry.fields, ERROR_CODE_FIELDS);
  }
  assert.ok(Object.keys(ERROR_PREFIXES).includes('modelNotReady'));
  const notice = errorExit('credentials', {
    prefixKey: 'modelNotReady', platform: 'x', surface: '聊天', at: '2026-01-01T00:00:00.000Z',
  });
  assert.equal(notice.noticeKind, 'error');
  assert.equal(notice.noticeCode, 'credentials');
  assert.equal(notice.noticeReminder, ERROR_REMINDER);
  assert.ok(notice.notice.includes('憑據錯誤'));
  assert.ok(notice.notice.includes(ERROR_REMINDER));
  assert.equal(notice.errorCategory, '憑據錯誤');
  assert.equal(notice.errorPlatform, 'x');
  assert.equal(notice.errorSurface, '聊天');
  assert.equal(notice.errorAt, '2026-01-01T00:00:00.000Z');
  assert.equal(Object.keys(notice).filter((key) => ERROR_CODE_FIELDS.includes(key)).length, 4);
});

test('B4 unique errorExit helper rejects raw errors and raw error fields without leaking raw text', () => {
  const rawSample = 'raw-sample-value-123';
  for (const action of [
    () => errorExit(new Error(rawSample)),
    () => errorExit('credentials', { error: new Error(rawSample) }),
    () => errorExit('credentials', { message: rawSample }),
    () => errorExit('credentials', { stack: rawSample }),
    () => errorExit('credentials', { prefix: rawSample }),
    () => errorExit('notRegistered'),
    () => errorNotice(new Error(rawSample)),
    () => safeErrorInfo(new Error(rawSample)),
  ]) {
    assert.throws(action, (error) => {
      assert.ok(error instanceof TypeError);
      assert.equal(String(error.message).includes(rawSample), false);
      return true;
    });
  }
});

test('B4 error-exit inventory is generated 1:1 from ERROR_CODES and passes --check on a clean tree', () => {
  const result = runCheck(root);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /error-exits: ok \(7 codes, 0 new violations, 0 stale baseline\)/);
  const docs = readFileSync(join(root, 'docs', 'error-exits.md'), 'utf8');
  assert.match(docs, /## 錯誤代碼 \/ Error Codes（7 筆 \/ 7 codes）/);
  const section = docs.split('## 錯誤代碼 / Error Codes')[1].split('\n## ')[0];
  const rows = section.split('\n').filter((line) => /^\| `[^`]+` \|/.test(line));
  const codes = rows.map((row) => row.match(/^\| `([^`]+)` \|/)[1]);
  assert.deepEqual(codes, Object.keys(ERROR_CODES));
  for (const entry of Object.values(ERROR_CODES)) {
    const row = rows.find((line) => line.startsWith(`| \`${entry.code}\` |`));
    assert.ok(row, entry.code);
    assert.ok(row.includes(entry.title), entry.code);
    assert.ok(row.includes(entry.text), entry.code);
    for (const field of ERROR_CODE_FIELDS) assert.ok(row.includes(field), field);
  }
});

test('B4 docs generation follows registry changes and --check fails until docs are regenerated', (t) => {
  const dir = makeCopy(t);
  const safeErrors = join(dir, 'src', 'safe-errors.mjs');
  const changed = readFileSync(safeErrors, 'utf8').replace("title: '連線成功'", "title: '連線成功（測試）'");
  assert.notEqual(changed, readFileSync(safeErrors, 'utf8'));
  writeFileSync(safeErrors, changed);
  const stale = runCheck(dir);
  assert.equal(stale.status, 1, `${stale.stdout}\n${stale.stderr}`);
  assert.match(`${stale.stdout}\n${stale.stderr}`, /docs\/error-exits\.md is out of sync with ERROR_CODES; run node scripts\/error-exits\.mjs --write/);
  const wrote = runScript(dir, ['--write']);
  assert.equal(wrote.status, 0, `${wrote.stdout}\n${wrote.stderr}`);
  assert.match(readFileSync(join(dir, 'docs', 'error-exits.md'), 'utf8'), /連線成功（測試）/);
  const fresh = runCheck(dir);
  assert.equal(fresh.status, 0, `${fresh.stdout}\n${fresh.stderr}`);
});

test('B4 static scan blocks new bare console.error, console.warn, and stderr writes outside whitelist', (t) => {
  const dir = makeCopy(t);
  const target = join(dir, 'src', 'local-host.mjs');
  appendFileSync(target, "\nconsole.error('new error');\nconsole.warn('new warn');\nprocess.stderr.write('new stderr');\n");
  const result = runCheck(dir);
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  const output = `${result.stdout}\n${result.stderr}`;
  assert.match(output, /src\/local-host\.mjs:\d+ \[naked-console-error\]/);
  assert.match(output, /src\/local-host\.mjs:\d+ \[naked-console-warn\]/);
  assert.match(output, /src\/local-host\.mjs:\d+ \[naked-stderr\]/);
});

test('B4 static scan blocks raw error text in HTTP responses and UI', (t) => {
  const dir = makeCopy(t);
  appendFileSync(join(dir, 'src', 'local-host.mjs'), '\njson(res, 500, { error: error.message });\n');
  appendFileSync(join(dir, 'src', 'local-host-ui.mjs'), '\nel.textContent = error.message;\n');
  const result = runCheck(dir);
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  const output = `${result.stdout}\n${result.stderr}`;
  assert.match(output, /src\/local-host\.mjs:\d+ \[raw-error-response\]/);
  assert.match(output, /src\/local-host-ui\.mjs:\d+ \[raw-error-ui\]/);
});

test('B4 static scan blocks unregistered error codes and hard-coded HTTP error strings', (t) => {
  const dir = makeCopy(t);
  appendFileSync(join(dir, 'src', 'local-host.mjs'), "\nerrorNotice('notRegistered', { platform: 'x' });\njson(res, 500, { error: 'new raw failure' });\n");
  const result = runCheck(dir);
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  const output = `${result.stdout}\n${result.stderr}`;
  assert.match(output, /src\/local-host\.mjs:\d+ \[unregistered-error-code\]/);
  assert.match(output, /src\/local-host\.mjs:\d+ \[hardcoded-http-error\]/);
});

test('B4 static scan blocks new hard-coded error wording in UI and notices', (t) => {
  const dir = makeCopy(t);
  appendFileSync(join(dir, 'src', 'local-host-ui.mjs'), "\n$('settings-message').textContent = '操作失敗，請重試';\n");
  const result = runCheck(dir);
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(`${result.stdout}\n${result.stderr}`, /src\/local-host-ui\.mjs:\d+ \[hardcoded-error-text\]/);
});

test('B4 baseline only shrinks and blocks new entries beyond the hard cap', (t) => {
  const dir = makeCopy(t);
  const target = join(dir, 'src', 'local-host.mjs');
  const line = lastLineNumberAfterAppend(target, "console.error('baseline cap probe');\n");
  const baselineFile = join(dir, 'scripts', 'error-exits-baseline.json');
  const baseline = JSON.parse(readFileSync(baselineFile, 'utf8'));
  baseline.entries.push({ file: 'src/local-host.mjs', line, rule: 'naked-console-error' });
  baseline.maxEntries = baseline.entries.length;
  writeFileSync(baselineFile, `${JSON.stringify(baseline, null, 2)}\n`);
  const result = runCheck(dir);
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(`${result.stdout}\n${result.stderr}`, /baseline can only shrink|hard cap/);
});

test('B4 baseline reports stale entries for removal', (t) => {
  const dir = makeCopy(t);
  const baselineFile = join(dir, 'scripts', 'error-exits-baseline.json');
  const baseline = JSON.parse(readFileSync(baselineFile, 'utf8'));
  baseline.entries[0] = { file: 'src/local-host.mjs', line: 99999, rule: 'naked-console-error' };
  writeFileSync(baselineFile, `${JSON.stringify(baseline, null, 2)}\n`);
  const result = runCheck(dir);
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(`${result.stdout}\n${result.stderr}`, /baseline stale: src\/local-host\.mjs:99999 \[naked-console-error\] — remove/);
});


test('B4-1 errorExit rejects prototype, accessor, non-enumerable, symbol, and raw error inputs without leaking them', () => {
  const raw = 'raw-sample-value-123';
  const protoOptions = Object.create({ platform: raw });
  const hiddenOptions = {};
  Object.defineProperty(hiddenOptions, 'platform', { value: raw, enumerable: false });
  const getterOptions = {};
  Object.defineProperty(getterOptions, 'platform', { get() { return raw; }, enumerable: true });
  const symbolOptions = { platform: 'x', [Symbol('raw')]: raw };
  for (const action of [
    () => errorExit('other', { platform: raw }),
    () => errorExit('other', { platform: 'https://user:pass@example.com' }),
    () => errorExit('other', protoOptions),
    () => errorExit('other', { __proto__: { platform: raw } }),
    () => errorExit('other', hiddenOptions),
    () => errorExit('other', getterOptions),
    () => errorExit('other', symbolOptions),
    () => errorExit('other', new Error(raw)),
    () => errorExit('other', new Date()),
    () => errorExit('other', new Map()),
    () => errorExit('other', { platform: 'x', message: raw }),
    () => errorExit('ok'),
    () => errorNotice('ok'),
    () => formatErrorText('other', { prefix: raw }),
    () => formatErrorText('other', protoOptions),
    () => safeErrorInfo('other', hiddenOptions),
  ]) {
    assert.throws(action, (error) => {
      assert.ok(error instanceof TypeError);
      assert.equal(String(error.message).includes(raw), false);
      return true;
    });
  }
  const safeInfo = safeErrorInfo('other', { platform: raw });
  assert.equal(JSON.stringify(safeInfo).includes(raw), false);
  assert.equal(safeInfo.platform, 'local');
  const record = createErrorRecord({ category: 'other', platform: raw, surface: 'chat' });
  assert.equal(JSON.stringify(record).includes(raw), false);
  assert.equal(record.errorPlatform, 'local');
  const normalized = normalizeErrorRecord({ errorCategory: 'other', platform: raw });
  assert.equal(JSON.stringify(normalized).includes(raw), false);
  assert.equal(normalized.errorPlatform, 'local');
  for (const platform of ['x', 'openai', 'local', 'youtube', 'meta']) {
    const notice = errorExit('credentials', { platform, surface: '聊天' });
    assert.equal(notice.errorPlatform, platform);
    assert.ok(notice.notice.includes('憑據錯誤'));
    assert.ok(notice.notice.includes('請重新產生 API key'));
    assert.ok(notice.notice.includes(ERROR_REMINDER));
    assert.equal(JSON.stringify(notice).includes(raw), false);
    assert.equal(JSON.stringify(notice).includes('/Users/'), false);
  }
});

test('B4-2 static scan blocks bracket, optional, alias, multiline, and template raw-error exits', (t) => {
  const dir = makeCopy(t);
  const host = join(dir, 'src', 'local-host.mjs');
  const ui = join(dir, 'src', 'local-host-ui.mjs');
  const hostCases = [
    ['naked-console-error', 'console["error"](\'x\');'],
    ['naked-console-error', "const c = console.error; c('x');"],
    ['naked-console-error', "console?.error('x');"],
    ['naked-console-error', "console\n.error('x');"],
    ['naked-console-warn', "const warnAlias = console.warn; warnAlias('x');"],
    ['naked-stderr', "process['stderr'].write('x');"],
    ['naked-stderr', "const out = process.stderr; out.write('x');"],
    ['raw-error-response', 'res.json({ error: error.message });'],
    ['raw-error-response', 'res.json({ error: String(error) });'],
    ['raw-error-response', 'res.json({ error: JSON.stringify(error) });'],
    ['raw-error-response', 'json(res, 500, { error });'],
    ['raw-error-response', 'json(res, 500, error);'],
    ['raw-error-response', 'const { message } = error; res.json({ error: message });'],
    ['raw-error-response', 'res.end(JSON.stringify(error));'],
    ['raw-error-output', 'console.log(`失敗：${error.message}`);'],
    ['raw-error-output', 'fail(`失敗：${error.message}`);'],
    ['raw-error-output', 'throw new Error(`失敗：${error.message}`);'],
    ['raw-error-response', 'const rawMessage = error.message; json(res, 500, { error: rawMessage });'],
    ['raw-error-response', "json(res, 500, { error: error['message'] });"],
    ['raw-error-response', 'json(res, 500, { error: String(e) });'],
    ['hardcoded-http-error', 'json(res, 500, { error: \'oops\' });'],
    ['unregistered-error-code', "const badCode = 'notRegistered'; errorNotice(badCode);"],
  ];
  for (const [rule, snippet] of hostCases) {
    lastLineNumberAfterAppend(host, `${snippet}\n`);
    const result = runCheck(dir);
    assert.equal(result.status, 1, `${rule}: ${snippet}\n${result.stdout}\n${result.stderr}`);
    const output = `${result.stdout}\n${result.stderr}`;
    assert.match(output, new RegExp(`src/local-host\\.mjs:\\d+ \\[${rule}\\]`), `${rule}: ${snippet}`);
  }
  for (const [rule, snippet] of [
    ['raw-error-ui', 'const { message } = error; el.textContent = message;'],
    ['raw-error-ui', 'const rawUi = error.message; el.textContent = rawUi;'],
    ['hardcoded-error-text', "const msg = '操作失敗，請重試'; el.textContent = msg;"],
  ]) {
    lastLineNumberAfterAppend(ui, `${snippet}\n`);
    const result = runCheck(dir);
    assert.equal(result.status, 1, `${rule}: ${snippet}\n${result.stdout}\n${result.stderr}`);
    const output = `${result.stdout}\n${result.stderr}`;
    assert.match(output, new RegExp(`src/local-host-ui\\.mjs:\\d+ \\[${rule}\\]`), `${rule}: ${snippet}`);
  }
  lastLineNumberAfterAppend(host, "\njson(\n  res,\n  500,\n  { error: 'oops' }\n);\n");
  const multi = runCheck(dir);
  assert.equal(multi.status, 1, `${multi.stdout}\n${multi.stderr}`);
  assert.match(`${multi.stdout}\n${multi.stderr}`, /\[hardcoded-http-error\] \{ error: 'oops' \}/);
});

test('B4-1 baseline --write-baseline cannot grow maxEntries or replace an old violation with a new one', (t) => {
  const dir = makeCopy(t);
  const baselineFile = join(dir, 'scripts', 'error-exits-baseline.json');
  const original = JSON.parse(readFileSync(baselineFile, 'utf8'));
  const target = join(dir, 'src', 'local-host.mjs');
  const line = lastLineNumberAfterAppend(target, "console.error('baseline grow probe');\n");
  const grow = runScript(dir, ['--write-baseline']);
  assert.equal(grow.status, 1, `${grow.stdout}\n${grow.stderr}`);
  assert.match(`${grow.stdout}\n${grow.stderr}`, /baseline can only shrink/);
  assert.deepEqual(JSON.parse(readFileSync(baselineFile, 'utf8')), original);

  const swapped = {
    version: 1,
    maxEntries: original.maxEntries,
    entries: [
      { file: 'src/local-host.mjs', line, rule: 'naked-console-error', snippet: "console.error('baseline grow probe');" },
      ...original.entries.slice(1),
    ],
  };
  swapped.digest = createHash('sha256').update(JSON.stringify({
    version: 1, maxEntries: swapped.maxEntries, entries: swapped.entries,
  })).digest('hex');
  writeFileSync(baselineFile, `${JSON.stringify(swapped, null, 2)}\n`);
  const replace = runScript(dir, ['--write-baseline']);
  assert.equal(replace.status, 1, `${replace.stdout}\n${replace.stderr}`);
  assert.match(`${replace.stdout}\n${replace.stderr}`, /baseline can only shrink/);
  assert.deepEqual(JSON.parse(readFileSync(baselineFile, 'utf8')), swapped);
});

test('B4-1 baseline --check fails on a manually edited baseline digest and stale entries', (t) => {
  const dir = makeCopy(t);
  const baselineFile = join(dir, 'scripts', 'error-exits-baseline.json');
  const baseline = JSON.parse(readFileSync(baselineFile, 'utf8'));
  baseline.entries[0].snippet = `${baseline.entries[0].snippet} edited`;
  writeFileSync(baselineFile, `${JSON.stringify(baseline, null, 2)}\n`);
  const edited = runCheck(dir);
  assert.equal(edited.status, 1, `${edited.stdout}\n${edited.stderr}`);
  assert.match(`${edited.stdout}\n${edited.stderr}`, /baseline can only shrink; baseline file was modified outside --write-baseline/);
});

function baselineDigest(baseline) {
  return createHash('sha256').update(JSON.stringify({
    version: 1, maxEntries: baseline.maxEntries, entries: baseline.entries,
  })).digest('hex');
}

test('B4 round 3 safe error helper rejects ok, proxy traps, and invalid surface or time', () => {
  const raw = 'proxy-secret-123';
  assert.throws(() => formatErrorText('ok'), TypeError);
  for (const options of [
    new Proxy({}, { ownKeys() { throw new Error(raw); } }),
    new Proxy({}, { getPrototypeOf() { throw new Error(raw); } }),
  ]) {
    assert.throws(() => errorExit('other', options), (error) => {
      assert.ok(error instanceof TypeError);
      assert.equal(String(error.message).includes(raw), false);
      return true;
    });
  }
  for (const options of [
    { surface: 'not-a-surface' },
    { at: 'not-a-date' },
    { at: new Date('invalid') },
  ]) {
    assert.throws(() => errorExit('other', options), TypeError);
  }
});

test('B4 round 3 static scan blocks indirect console, dynamic code, helper sinks, and raw shapes', (t) => {
  const dir = makeCopy(t);
  const probe = join(dir, 'src', '__scan_probe.mjs');
  const controls = join(dir, 'src', '__scan_control.mjs');
  writeFileSync(join(dir, 'src', '__scan_logger.mjs'), 'export const logger = console;\n');
  writeFileSync(join(dir, 'src', '__scan_helper.mjs'), 'export function respond(res, p) { json(res, 500, { error: p }); }\n');
  writeFileSync(join(dir, 'src', '__scan_detail.mjs'), 'export function detailOf(p) { return p.message; }\n');
  const cases = [
    ['dynamic-code', 'eval("console.warn(\'x\')");'],
    ['dynamic-code', 'const F = Function; F("console.warn(\'x\')")();'],
    ['dynamic-code', 'new Function("console.warn(\'x\')")();'],
    ['naked-console-warn', "const c = globalThis.console; c.warn('x');"],
    ['naked-console-warn', "const { warn } = console; warn('x');"],
    ['naked-console-warn', "const k = 'warn'; console[k]('x');"],
    ['naked-console-warn', "Reflect.get(console, 'warn')('x');"],
    ['raw-error-response', 'const send = res.json.bind(res); send({ error: error.message });'],
    ['raw-error-response', 'const sendJson = json; sendJson(res, 500, { error: error.message });'],
    ['raw-error-response', 'const raw = { message: \'SECRET\' }; json(res, 500, { ...raw });'],
    ['raw-error-response', "json(res, 500, { ...error, code: 'x' });"],
    ['raw-error-response', 'class Api { send(res, p) { json(res, 500, { error: p }); } }'],
    ['naked-stderr', "const p = process; p.stderr.write('x');"],
    ['raw-error-output', 'process.stdout.write(rawMessage);'],
    ['naked-console-warn', "import { logger } from './__scan_logger.mjs'; logger.warn('x');"],
    ['raw-error-response', "import { respond } from './__scan_helper.mjs'; respond(res, error);"],
    ['raw-error-response', "import { detailOf } from './__scan_detail.mjs'; res.json({ error: detailOf(error) });"],
    ['unregistered-error-code', "const o = { code: 'notRegistered' }; errorNotice(o.code);"],
    ['unregistered-error-code', "const code = 'notRegistered'; errorNotice(`${code}`);"],
    ['raw-error-response', 'res.json(error);'],
    ['raw-error-response', 'res.send(error);'],
    ['raw-error-response', 'res.json({ detail: error });'],
    ['raw-error-response', 'res.json({ ...error });'],
    ['raw-error-output', 'fail(error);'],
    ['raw-error-output', 'function bad(error) { throw error; }'],
    ['raw-error-output', 'console.log(error);'],
    ['raw-error-output', 'console.log({ detail: error });'],
    ['raw-error-output', "console.log('failed', error);"],
    ['raw-error-output', 'console.info(error.message);'],
    ['raw-error-output', 'process.stdout.write(error.message);'],
    ['raw-error-response', 'res.json({ error: error.toString() });'],
    ['raw-error-response', 'res.json({ error: error.cause });'],
    ['raw-error-response', 'res.json({ error: Object.assign({}, error) });'],
    ['raw-error-response', 'res.json({ error: structuredClone(error) });'],
    ['raw-error-response', "res.json({ error: error['mes' + 'sage'] });"],
    ['naked-console-error', 'const c2 = console; c2.error(error.message);'],
    ['naked-console-error', 'const { error: ce } = console; ce(error.message);'],
    ['raw-error-output', 'const logger2 = console; logger2.log(error.message);'],
    ['raw-error-output', "console['log'](error);"],
    ['naked-console-error', "import { error as consoleError } from 'node:console'; consoleError(error.message);"],
    ['naked-console-warn', "class Log { #w = console.warn; run() { this.#w('x'); } }"],
    ['dynamic-code', 'eval("console.error(error.message)");'],
    ['dynamic-code', 'Function("console.error(error.message)");'],
    ['raw-error-response', 'const respond = res.json.bind(res); respond({ error: error.message });'],
    ['raw-error-response', 'const { json } = res; json({ error: error.message });'],
    ['raw-error-response', 'function respondViaHelper2(raw) { res.json({ error: raw }); }'],
    ['raw-error-response', 'function respondViaOtherHelper(payload) { res.json({ detail: payload }); }'],
    ['raw-error-output', 'function returnError(error) { return { error }; }'],
    ['raw-error-output', 'function returnMessage(error) { return error.message; }'],
  ];
  const lines = [];
  const expected = [];
  for (const [rule, snippet] of cases) {
    lines.push(snippet);
    expected.push({ rule, snippet, line: lines.length });
  }
  writeFileSync(probe, `${lines.join('\n')}\n`);
  writeFileSync(controls, [
    'class A { #value = 1; run() { return this.#value; } }',
    'console.log(rawMessage);',
    "res.json({ title: 'ok', ...{} });",
    "res.json({ error: '固定文字' });",
    "console.log('ok');",
    'res.json({ ok: true });',
    "res.json({ error: errorExit('config', 'other') });",
  ].join('\n') + '\n');
  const result = runCheck(dir);
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  const output = `${result.stdout}\n${result.stderr}`;
  for (const entry of expected) {
    assert.match(output, new RegExp(`src/__scan_probe\\.mjs:${entry.line} \\[${entry.rule}\\]`), `${entry.rule}: ${entry.snippet}`);
  }
  assert.equal(output.includes('src/__scan_control.mjs:'), false, output);
});

test('B4 round 3 baseline snippet changes, digest recomputation, and base comparison fail closed', (t) => {
  if (!gitIsAvailable()) {
    t.skip('Git is not installed or not on PATH; the baseline comparison fixtures need git init and commits');
    return;
  }
  const dir = makeCopy(t);
  const firstRun = join(dir, 'scripts', 'first-run.mjs');
  const originalFirstRun = readFileSync(firstRun, 'utf8');
  const changedFirstRun = originalFirstRun.replace(
    "  console.error(`\\n安裝或檢查未完成：${safeText}`);",
    '  console.error(error);',
  );
  assert.notEqual(changedFirstRun, originalFirstRun);
  const firstRunErrorLine = originalFirstRun.split('\n')
    .findIndex((line) => line.includes('安裝或檢查未完成：${safeText}')) + 1;
  assert.ok(firstRunErrorLine > 0, 'first-run error line should exist');
  writeFileSync(firstRun, changedFirstRun);
  const changed = runCheck(dir);
  assert.equal(changed.status, 1, `${changed.stdout}\n${changed.stderr}`);
  assert.match(`${changed.stdout}\n${changed.stderr}`, new RegExp(`baseline snippet changed: scripts/first-run\\.mjs:${firstRunErrorLine} \\[naked-console-error\\]`));
  writeFileSync(firstRun, originalFirstRun.replace(
    "  console.error(`\\n安裝或檢查未完成：${safeText}`);",
    "  console.error('secret:' + token);",
  ));
  const changedAgain = runCheck(dir);
  assert.equal(changedAgain.status, 1, `${changedAgain.stdout}\n${changedAgain.stderr}`);
  assert.match(`${changedAgain.stdout}\n${changedAgain.stderr}`, new RegExp(`baseline snippet changed: scripts/first-run\\.mjs:${firstRunErrorLine} \\[naked-console-error\\]`));
  writeFileSync(firstRun, originalFirstRun);

  const baselineFile = join(dir, 'scripts', 'error-exits-baseline.json');
  const original = readFileSync(baselineFile, 'utf8');
  const baseline = JSON.parse(original);
  const added = {
    ...baseline,
    maxEntries: 14,
    entries: [
      ...baseline.entries,
      { file: 'src/local-host.mjs', line: 1, rule: 'naked-console-error', snippet: "console.error('added');" },
    ],
  };
  added.digest = baselineDigest(added);
  writeFileSync(baselineFile, `${JSON.stringify(added, null, 2)}\n`);
  const addResult = runCheck(dir);
  assert.equal(addResult.status, 1, `${addResult.stdout}\n${addResult.stderr}`);

  const raised = { ...baseline, maxEntries: 14 };
  raised.digest = baselineDigest(raised);
  writeFileSync(baselineFile, `${JSON.stringify(raised, null, 2)}\n`);
  const raisedResult = runCheck(dir);
  assert.equal(raisedResult.status, 1, `${raisedResult.stdout}\n${raisedResult.stderr}`);

  const swapped = {
    ...baseline,
    entries: [
      { file: 'src/local-host.mjs', line: 1, rule: 'naked-console-error', snippet: "console.error('swapped');" },
      ...baseline.entries.slice(1),
    ],
  };
  swapped.digest = baselineDigest(swapped);
  writeFileSync(baselineFile, `${JSON.stringify(swapped, null, 2)}\n`);
  const swapResult = runCheck(dir);
  assert.equal(swapResult.status, 1, `${swapResult.stdout}\n${swapResult.stderr}`);

  writeFileSync(baselineFile, original);
  const git = (args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  assert.equal(git(['init']).status, 0);
  assert.equal(git(['config', 'user.email', 'test@example.invalid']).status, 0);
  assert.equal(git(['config', 'user.name', 'Test']).status, 0);
  assert.equal(git(['add', '.']).status, 0);
  assert.equal(git(['commit', '-m', 'base']).status, 0);
  const baseClean = runScript(dir, ['--check', '--baseline-base', 'HEAD']);
  assert.equal(baseClean.status, 0, `${baseClean.stdout}\n${baseClean.stderr}`);
  writeFileSync(baselineFile, `${JSON.stringify(added, null, 2)}\n`);
  const baseAdded = runScript(dir, ['--check', '--baseline-base', 'HEAD']);
  assert.equal(baseAdded.status, 1, `${baseAdded.stdout}\n${baseAdded.stderr}`);
});

test('B4 round 3 write-baseline can shrink stale entries and lower maxEntries', (t) => {
  const dir = makeCopy(t);
  const target = join(dir, 'scripts', 'local-host.mjs');
  const original = readFileSync(target, 'utf8');
  const changed = original.replace(
    "console.error('本地宿主無法啟動：請確認 Node.js 可執行後再試。');",
    "process.stdout.write('x');",
  );
  assert.notEqual(changed, original);
  writeFileSync(target, changed);
  const stale = runCheck(dir);
  assert.equal(stale.status, 1, `${stale.stdout}\n${stale.stderr}`);
  const wrote = runScript(dir, ['--write-baseline']);
  assert.equal(wrote.status, 0, `${wrote.stdout}\n${wrote.stderr}`);
  const baseline = JSON.parse(readFileSync(join(dir, 'scripts', 'error-exits-baseline.json'), 'utf8'));
  assert.equal(baseline.entries.length, 12);
  assert.equal(baseline.maxEntries, 12);
  const clean = runCheck(dir);
  assert.equal(clean.status, 0, `${clean.stdout}\n${clean.stderr}`);
});

function sortBaselineEntries(entries) {
  return [...entries].sort((a, b) => a.file.localeCompare(b.file)
    || a.line - b.line || a.rule.localeCompare(b.rule));
}

function writeDigestBaseline(file, baseline) {
  baseline.digest = baselineDigest(baseline);
  writeFileSync(file, `${JSON.stringify(baseline, null, 2)}\n`);
}

test('B4 round 4 static scan blocks indirect console, process, response, dynamic, and errorNotice writes', (t) => {
  const dir = makeCopy(t);
  const probe = join(dir, 'src', '__r4_probe_b.mjs');
  const control = join(dir, 'src', '__r4_control_b.mjs');
  writeFileSync(join(dir, 'src', '__r4_helper_b.mjs'), [
    'export const respond = (res, p) => json(res, 500, { error: p });',
    'export const respond2 = (res, { p }) => json(res, 500, { error: p });',
  ].join('\n') + '\n');
  const cases = [
    ['naked-console-warn', "const w = console.warn.bind(console); w('x');"],
    ['naked-console-error', "const console2 = globalThis['console']; console2.error('x');"],
    ['naked-console-error', "globalThis?.console.error('x');"],
    ['naked-console-error', "console.error?.('x');"],
    ['naked-console-error', "console.error.call(console, 'x');"],
    ['naked-console-error', "console.error.apply(console, ['x']);"],
    ['raw-error-output', 'const l = console.log.bind(console); l(error.message);'],
    ['raw-error-output', 'const l2 = console.log; l2?.(error.message);'],
    ['raw-error-output', "console['log'].call(console, error.message);"],
    ['naked-console-warn', "class Log { #w = console.warn; run() { this.#w('x'); } }"],
    ['naked-console-error', "Reflect.get(globalThis,'console').error(error.message);"],
    ['naked-console-error', "Object.getOwnPropertyDescriptor(console,'error').value(error.message);"],
    ['naked-stderr', "const p = globalThis['process']; p.stderr.write('x');"],
    ['raw-error-output', 'const out = process.stdout; out.write(error.message);'],
    ['raw-error-output', 'const out2 = process.stdout.write; out2(error.message);'],
    ['raw-error-output', 'const out3 = process.stdout.write.bind(process.stdout); out3(error.message);'],
    ['naked-console-error', 'const a1 = console.error; const a2 = a1; const a3 = a2; a3(error.message);'],
    ['raw-error-response', 'res.json.call(res, { error: error.message });'],
    ['raw-error-response', 'const send = res.json.bind(res); const forward = send; forward({ error: error.message });'],
    ['dynamic-code', 'Reflect.get(globalThis, \'eval\')("console.warn(\'x\')");'],
    ['unregistered-error-code', "const o = { code: 'notRegistered' }; errorNotice(o['code']);"],
    ['unregistered-error-code', 'const { code: destructured } = o; errorNotice(destructured);'],
    ['unregistered-error-code', "const arr = ['notRegistered']; errorNotice(arr[0]);"],
    ['unregistered-error-code', "errorNotice(String('notRegistered'));"],
    ['raw-error-output', "globalThis['setTimeout'](l, 0, error.message);"],
    ['raw-error-output', 'Reflect.apply(l, console, [error.message]);'],
    ['naked-console-error', 'console.error`x ${error.message}`;'],
    ['raw-error-response', "import { respond } from './__r4_helper_b.mjs'; respond(res, error);"],
    ['raw-error-response', "import { respond2 } from './__r4_helper_b.mjs'; respond2(res, { p: error });"],
  ];
  const lines = ["import { respond, respond2 } from './__r4_helper_b.mjs';", ...cases.map(([, snippet]) => snippet)];
  writeFileSync(probe, `${lines.join('\n')}\n`);
  writeFileSync(control, [
    "console.log('ok');",
    "console.info('ok');",
    'res.json({ ok: true });',
  ].join('\n') + '\n');
  const result = runCheck(dir);
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  const output = `${result.stdout}\n${result.stderr}`;
  for (let index = 0; index < cases.length; index += 1) {
    const [rule, snippet] = cases[index];
    const line = index + 2;
    assert.match(output, new RegExp(`src/__r4_probe_b\\.mjs:${line} \\[${rule}\\]`), `${rule}: ${snippet}`);
  }
  assert.equal(output.includes('src/__r4_control_b.mjs:'), false, output);
});

test('B4 round 4 taint propagates through spread, wrappers, rest, nested objects, arrows, and getters', (t) => {
  const dir = makeCopy(t);
  const probe = join(dir, 'src', '__r4_probe_c.mjs');
  const control = join(dir, 'src', '__r4_control_c.mjs');
  const cases = [
    ['raw-error-response', 'const args = [{ error: error.message }]; res.json(...args);'],
    ['raw-error-output', 'const args2 = [error.message]; console.log(...args2);'],
    ['raw-error-response', 'const copy = Object.assign({}, error); res.json(copy);'],
    ['raw-error-response', 'const copy2 = structuredClone(error); res.json(copy2);'],
    ['raw-error-response', 'const str = JSON.stringify(error); res.send(str);'],
    ['raw-error-response', 'const { ...rest } = error; res.json({ error: rest });'],
    ['raw-error-response', 'const obj = { nested: { detail: error.message } }; res.json(obj);'],
    ['raw-error-response', 'const arr = [error.message]; res.json({ error: arr[0] });'],
    ['raw-error-response', 'const f = () => error.message; res.json({ error: f() });'],
    ['raw-error-response', 'const getter = { get detail() { return error.message; } }; res.json(getter);'],
  ];
  writeFileSync(probe, `${cases.map(([, snippet]) => snippet).join('\n')}\n`);
  writeFileSync(control, [
    'const ok = { ok: true }; res.json(ok);',
    "const argsOk = ['fixed']; console.log(...argsOk);",
    'const copySafe = Object.assign({}, { ok: true }); res.json(copySafe);',
  ].join('\n') + '\n');
  const result = runCheck(dir);
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  const output = `${result.stdout}\n${result.stderr}`;
  for (let index = 0; index < cases.length; index += 1) {
    const [rule, snippet] = cases[index];
    assert.match(output, new RegExp(`src/__r4_probe_c\\.mjs:${index + 1} \\[${rule}\\]`), `${rule}: ${snippet}`);
  }
  assert.equal(output.includes('src/__r4_control_c.mjs:'), false, output);
});

test('B4 round 4 baseline rejects duplicate approved fingerprints and unapproved swaps even with a recomputed digest', (t) => {
  const dir = makeCopy(t);
  const firstRun = join(dir, 'scripts', 'first-run.mjs');
  const localHost = join(dir, 'scripts', 'local-host.mjs');
  const baselineFile = join(dir, 'scripts', 'error-exits-baseline.json');
  const originalFirstRun = readFileSync(firstRun, 'utf8');
  const originalBaseline = JSON.parse(readFileSync(baselineFile, 'utf8'));

  const removedLine = "console.error('請記下上方第一個錯誤；若是網路／API 限制，確認連線後再雙擊啟動檔。');";
  assert.ok(originalFirstRun.includes(removedLine));
  writeFileSync(firstRun, originalFirstRun.replace(removedLine, "console.log('ok');"));
  const duplicateLine = lastLineNumberAfterAppend(localHost, "console.error('本地宿主無法啟動：請確認 Node.js 可執行後再試。');\n");

  const duplicate = {
    version: 1,
    maxEntries: originalBaseline.maxEntries,
    entries: sortBaselineEntries([
      ...originalBaseline.entries.filter((entry) => !(entry.file === 'scripts/first-run.mjs'
        && entry.rule === 'naked-console-error' && entry.snippet.includes('請記下上方第一個錯誤'))),
      {
        file: 'scripts/local-host.mjs', line: duplicateLine, rule: 'naked-console-error',
        snippet: "console.error('本地宿主無法啟動：請確認 Node.js 可執行後再試。');",
      },
    ]),
  };
  writeDigestBaseline(baselineFile, duplicate);
  const duplicateCheck = runCheck(dir);
  assert.equal(duplicateCheck.status, 1, `${duplicateCheck.stdout}\n${duplicateCheck.stderr}`);
  assert.match(`${duplicateCheck.stdout}\n${duplicateCheck.stderr}`, /baseline can only shrink; entry is not an approved legacy entry or exceeds its approved count/);
  const duplicateWrite = runScript(dir, ['--write-baseline']);
  assert.equal(duplicateWrite.status, 1, `${duplicateWrite.stdout}\n${duplicateWrite.stderr}`);
  assert.match(`${duplicateWrite.stdout}\n${duplicateWrite.stderr}`, /baseline can only shrink/);
  assert.deepEqual(JSON.parse(readFileSync(baselineFile, 'utf8')), duplicate);

  writeFileSync(firstRun, originalFirstRun);
  writeFileSync(localHost, readFileSync(localHost, 'utf8').slice(0, readFileSync(localHost, 'utf8').length - "console.error('本地宿主無法啟動：請確認 Node.js 可執行後再試。');\n".length));
  const unapprovedLine = lastLineNumberAfterAppend(localHost, "console.error('unapproved probe');\n");
  const unapproved = {
    version: 1,
    maxEntries: originalBaseline.maxEntries,
    entries: sortBaselineEntries([
      ...originalBaseline.entries.filter((entry) => !(entry.file === 'scripts/first-run.mjs'
        && entry.rule === 'naked-console-error' && entry.snippet.includes('請記下上方第一個錯誤'))),
      {
        file: 'scripts/local-host.mjs', line: unapprovedLine, rule: 'naked-console-error',
        snippet: "console.error('unapproved probe');",
      },
    ]),
  };
  writeDigestBaseline(baselineFile, unapproved);
  const unapprovedCheck = runCheck(dir);
  assert.equal(unapprovedCheck.status, 1, `${unapprovedCheck.stdout}\n${unapprovedCheck.stderr}`);
  assert.match(`${unapprovedCheck.stdout}\n${unapprovedCheck.stderr}`, /baseline can only shrink; entry is not an approved legacy entry or exceeds its approved count/);
  const unapprovedWrite = runScript(dir, ['--write-baseline']);
  assert.equal(unapprovedWrite.status, 1, `${unapprovedWrite.stdout}\n${unapprovedWrite.stderr}`);
  assert.match(`${unapprovedWrite.stdout}\n${unapprovedWrite.stderr}`, /baseline can only shrink/);
});

test('B4 round 4 baseline allows legal shrink relative to parent and rejects time-series restoration or reorder', (t) => {
  if (!gitIsAvailable()) {
    t.skip('Git is not installed or not on PATH; the baseline comparison fixtures need git init and commits');
    return;
  }
  const dir = makeCopy(t);
  const firstRun = join(dir, 'scripts', 'first-run.mjs');
  const localHost = join(dir, 'scripts', 'local-host.mjs');
  const baselineFile = join(dir, 'scripts', 'error-exits-baseline.json');
  const originalFirstRun = readFileSync(firstRun, 'utf8');
  const originalBaseline = JSON.parse(readFileSync(baselineFile, 'utf8'));
  const removedLine = "console.error('請記下上方第一個錯誤；若是網路／API 限制，確認連線後再雙擊啟動檔。');";
  assert.ok(originalFirstRun.includes(removedLine));
  const git = (args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  assert.equal(git(['init']).status, 0);
  assert.equal(git(['config', 'user.email', 'test@example.invalid']).status, 0);
  assert.equal(git(['config', 'user.name', 'Test']).status, 0);
  assert.equal(git(['add', '.']).status, 0);
  assert.equal(git(['commit', '-m', 'base']).status, 0);
  const baseCommit = git(['rev-parse', 'HEAD']).stdout.trim();

  writeFileSync(firstRun, originalFirstRun.replace(removedLine, "console.log('ok');"));
  const shrunkWrite = runScript(dir, ['--write-baseline']);
  assert.equal(shrunkWrite.status, 0, `${shrunkWrite.stdout}\n${shrunkWrite.stderr}`);
  const afterShrink = JSON.parse(readFileSync(baselineFile, 'utf8'));
  assert.equal(afterShrink.entries.length, 12);
  assert.equal(afterShrink.maxEntries, 12);
  const shrunkParentCheck = runScript(dir, ['--check', '--baseline-parent', baseCommit]);
  assert.equal(shrunkParentCheck.status, 0, `${shrunkParentCheck.stdout}\n${shrunkParentCheck.stderr}`);
  const shrunkBaseCheck = runScript(dir, ['--check', '--baseline-base', baseCommit]);
  assert.equal(shrunkBaseCheck.status, 0, `${shrunkBaseCheck.stdout}\n${shrunkBaseCheck.stderr}`);
  assert.equal(git(['add', '.']).status, 0);
  assert.equal(git(['commit', '-m', 'shrink']).status, 0);
  const shrinkCommit = git(['rev-parse', 'HEAD']).stdout.trim();

  writeFileSync(firstRun, originalFirstRun);
  const restoredBaseline = {
    version: 1,
    maxEntries: originalBaseline.maxEntries,
    entries: sortBaselineEntries(originalBaseline.entries),
  };
  writeDigestBaseline(baselineFile, restoredBaseline);
  const restoredBaseCheck = runScript(dir, ['--check', '--baseline-base', shrinkCommit]);
  assert.equal(restoredBaseCheck.status, 1, `${restoredBaseCheck.stdout}\n${restoredBaseCheck.stderr}`);
  assert.match(`${restoredBaseCheck.stdout}\n${restoredBaseCheck.stderr}`, /baseline can only shrink relative to/);
  const restoredParentCheck = runScript(dir, ['--check', '--baseline-parent', shrinkCommit]);
  assert.equal(restoredParentCheck.status, 1, `${restoredParentCheck.stdout}\n${restoredParentCheck.stderr}`);
  assert.match(`${restoredParentCheck.stdout}\n${restoredParentCheck.stderr}`, /baseline can only shrink relative to/);
  const restoredWrite = runScript(dir, ['--write-baseline', '--baseline-parent', shrinkCommit]);
  assert.equal(restoredWrite.status, 1, `${restoredWrite.stdout}\n${restoredWrite.stderr}`);
  assert.match(`${restoredWrite.stdout}\n${restoredWrite.stderr}`, /baseline can only shrink/);
  assert.deepEqual(JSON.parse(readFileSync(baselineFile, 'utf8')), restoredBaseline);
  const restoredDefaultWrite = runScript(dir, ['--write-baseline']);
  assert.equal(restoredDefaultWrite.status, 1, `${restoredDefaultWrite.stdout}\n${restoredDefaultWrite.stderr}`);
  assert.match(`${restoredDefaultWrite.stdout}\n${restoredDefaultWrite.stderr}`, /baseline can only shrink/);

  rmSync(join(dir, '.git'), { recursive: true, force: true });
  writeFileSync(firstRun, originalFirstRun);
  writeDigestBaseline(baselineFile, {
    version: 1,
    maxEntries: originalBaseline.maxEntries,
    entries: originalBaseline.entries,
  });
  const movedLocalHost = `\n${readFileSync(localHost, 'utf8')}`;
  writeFileSync(localHost, movedLocalHost);
  const movedWrite = runScript(dir, ['--write-baseline']);
  assert.equal(movedWrite.status, 0, `${movedWrite.stdout}\n${movedWrite.stderr}`);
  const moved = JSON.parse(readFileSync(baselineFile, 'utf8'));
  assert.equal(moved.entries.find((entry) => entry.file === 'scripts/local-host.mjs').line, 144);
  assert.equal(runCheck(dir).status, 0);

  const reordered = { ...moved, entries: [moved.entries[1], moved.entries[0], ...moved.entries.slice(2)] };
  writeDigestBaseline(baselineFile, reordered);
  const reorderedCheck = runCheck(dir);
  assert.equal(reorderedCheck.status, 1, `${reorderedCheck.stdout}\n${reorderedCheck.stderr}`);
  assert.match(`${reorderedCheck.stdout}\n${reorderedCheck.stderr}`, /baseline entries must be in canonical order/);
});

function writeCheckStubFiles(dir) {
  mkdirSync(join(dir, 'scripts'), { recursive: true });
  mkdirSync(join(dir, 'src'), { recursive: true });
  mkdirSync(join(dir, 'test'), { recursive: true });
  mkdirSync(join(dir, 'local-records'), { recursive: true });
  writeFileSync(join(dir, 'local-records', 'records.txt'), '');
  cpSync(join(root, 'scripts', 'check.mjs'), join(dir, 'scripts', 'check.mjs'));
  writeFileSync(join(dir, 'scripts', 'verify-integrity.mjs'), "console.log('verify stub');\n");
  writeFileSync(join(dir, 'scripts', 'secret-scan.mjs'), "console.log('secret stub');\n");
  writeFileSync(join(dir, 'scripts', 'error-exits.mjs'), [
    "import { writeFileSync } from 'node:fs';",
    "writeFileSync('check-args.json', JSON.stringify(process.argv.slice(2)));",
    "console.log('error-exits stub');",
  ].join('\n') + '\n');
  writeFileSync(join(dir, 'src', 'stub.mjs'), 'export const ok = 1;\n');
  writeFileSync(join(dir, 'test', 'pass.test.mjs'), [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "test('stub pass', () => assert.equal(1, 1));",
  ].join('\n') + '\n');
}

function makeCheckStubCopy(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ucp-check-stub-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeCheckStubFiles(dir);
  return dir;
}

test('B4 round 5 check.mjs passes parent baseline locally and fails closed in CI without one', (t) => {
  if (!gitIsAvailable()) {
    t.skip('Git is not installed or not on PATH; the baseline comparison fixtures need git init and commits');
    return;
  }
  const dir = makeCheckStubCopy(t);
  const run = (env = {}) => spawnSync(process.execPath, ['scripts/check.mjs'], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, CI: '', GITHUB_ACTIONS: '', ...env },
  });
  const argsFile = join(dir, 'check-args.json');
  const localNoGit = run();
  assert.equal(localNoGit.status, 0, `${localNoGit.stdout}\n${localNoGit.stderr}`);
  assert.match(localNoGit.stdout, /no Git history is available in this checkout; running error-exits --check without parent baseline comparison/);
  assert.deepEqual(JSON.parse(readFileSync(argsFile, 'utf8')), ['--check']);

  const git = (args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  assert.equal(git(['init']).status, 0);
  assert.equal(git(['config', 'user.email', 'test@example.invalid']).status, 0);
  assert.equal(git(['config', 'user.name', 'Test']).status, 0);
  assert.equal(git(['add', '.']).status, 0);
  assert.equal(git(['commit', '-m', 'base']).status, 0);
  writeFileSync(join(dir, 'src', 'stub.mjs'), 'export const ok = 2;\n');
  assert.equal(git(['add', '.']).status, 0);
  assert.equal(git(['commit', '-m', 'second']).status, 0);
  const parent = git(['rev-parse', 'HEAD^']).stdout.trim();
  rmSync(argsFile, { force: true });
  const localWithGit = run();
  assert.equal(localWithGit.status, 0, `${localWithGit.stdout}\n${localWithGit.stderr}`);
  assert.match(localWithGit.stdout, /baseline base a3a3711 is not available/);
  assert.deepEqual(JSON.parse(readFileSync(argsFile, 'utf8')), ['--check', '--baseline-parent', parent]);

  rmSync(argsFile, { force: true });
  const ciMissingBefore = run({ GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'push', GITHUB_EVENT_BEFORE: '' });
  assert.equal(ciMissingBefore.status, 1, `${ciMissingBefore.stdout}\n${ciMissingBefore.stderr}`);
  assert.match(ciMissingBefore.stdout, /refusing to skip parent baseline comparison/);
  assert.equal(existsSync(argsFile), false);
  const ciMissingPr = run({
    GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'pull_request', GITHUB_PR_BASE_SHA: '', GITHUB_PR_HEAD_SHA: '',
  });
  assert.equal(ciMissingPr.status, 1, `${ciMissingPr.stdout}\n${ciMissingPr.stderr}`);
  assert.match(ciMissingPr.stdout, /refusing to skip parent baseline comparison/);
});

test('B4 check.mjs resolves main-reachable baseline base in a fresh clone without the orphan commit', (t) => {
  if (!existsSync(join(root, '.git'))) {
    t.skip('fresh-clone fixture requires the repository Git history');
    return;
  }
  if (!gitIsAvailable()) {
    t.skip('Git is not installed or not on PATH; the fresh-clone fixture needs git fetch and commits');
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), 'ucp-check-fresh-clone-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  assert.equal(git(['init']).status, 0);
  const depth = spawnSync('git', ['rev-list', '--count', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim();
  assert.match(depth, /^\d+$/);
  const fetched = git(['fetch', '--no-tags', `--depth=${depth}`, root, 'HEAD']);
  assert.equal(fetched.status, 0, `${fetched.stdout}\n${fetched.stderr}`);
  assert.equal(git(['checkout', '-b', 'fresh-clone', 'FETCH_HEAD']).status, 0);
  assert.notEqual(git(['cat-file', '-e', '81d280a^{commit}']).status, 0, 'fresh clone must not contain the orphan baseline commit');
  assert.equal(git(['cat-file', '-e', 'a3a3711^{commit}']).status, 0);
  for (const entry of readdirSync(dir)) {
    if (entry !== '.git') rmSync(join(dir, entry), { recursive: true, force: true });
  }
  writeCheckStubFiles(dir);
  assert.equal(git(['config', 'user.email', 'test@example.invalid']).status, 0);
  assert.equal(git(['config', 'user.name', 'Test']).status, 0);
  assert.equal(git(['add', '-A']).status, 0);
  assert.equal(git(['commit', '-m', 'fresh clone fixture']).status, 0);
  const parent = git(['rev-parse', 'HEAD^']).stdout.trim();
  const result = spawnSync(process.execPath, ['scripts/check.mjs'], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, CI: '', GITHUB_ACTIONS: '' },
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'check-args.json'), 'utf8')), [
    '--check', '--baseline-base', 'a3a3711', '--baseline-parent', parent,
  ]);
});

test('B4 check.mjs fails closed in CI when the baseline base commit is missing', (t) => {
  if (!gitIsAvailable()) {
    t.skip('Git is not installed or not on PATH; the baseline comparison fixtures need git init and commits');
    return;
  }
  const dir = makeCheckStubCopy(t);
  const git = (args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  assert.equal(git(['init']).status, 0);
  assert.equal(git(['config', 'user.email', 'test@example.invalid']).status, 0);
  assert.equal(git(['config', 'user.name', 'Test']).status, 0);
  assert.equal(git(['add', '.']).status, 0);
  assert.equal(git(['commit', '-m', 'base']).status, 0);
  writeFileSync(join(dir, 'src', 'stub.mjs'), 'export const ok = 2;\n');
  assert.equal(git(['add', '.']).status, 0);
  assert.equal(git(['commit', '-m', 'second']).status, 0);
  const parent = git(['rev-parse', 'HEAD^']).stdout.trim();
  const argsFile = join(dir, 'check-args.json');
  const result = spawnSync(process.execPath, ['scripts/check.mjs'], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      CI: 'true',
      GITHUB_ACTIONS: 'true',
      GITHUB_EVENT_NAME: 'push',
      GITHUB_EVENT_BEFORE: parent,
    },
  });
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /CI checkout is missing baseline base a3a3711; refusing to skip relative baseline comparison/);
  assert.equal(existsSync(argsFile), false);
});

test('B4 round 5 static scan blocks destructured globals, descriptors, wrappers, spread, imports, and await/catch taint', (t) => {
  const dir = makeCopy(t);
  const probe = join(dir, 'src', '__r5_probe.mjs');
  const control = join(dir, 'src', '__r5_control.mjs');
  writeFileSync(join(dir, 'src', '__r5_alias.mjs'), [
    'export const { warn: exportedWarn } = console;',
    'export const [first] = [console.error];',
    "export const cAlias = globalThis['console'];",
  ].join('\n') + '\n');
  const cases = [
    ['naked-console-error', "const { error: ce2 } = globalThis['console']; ce2(error.message);"],
    ['naked-console-error', "const { error: ce3 } = globalThis?.console; ce3(error.message);"],
    ['naked-console-error', "const { error: ce4 } = (console); ce4(error.message);"],
    ['raw-error-output', "const { log } = console; log(error.message);"],
    ['naked-console-error', "const c2 = globalThis['con' + 'sole']; c2.error('x');"],
    ['naked-console-error', "console['er' + 'ror'](error.message);"],
    ['raw-error-output', "const { stdout: out2 } = process; out2.write(error.message);"],
    ['raw-error-response', 'const kept = await Promise.reject(error).catch(e => e); res.json({ error: kept });'],
    ['naked-console-warn', "const { console: c } = globalThis; c.warn('x');"],
    ['naked-stderr', "const { stderr } = globalThis['process']; stderr.write('x');"],
    ['raw-error-response', 'json.call(res, 500, { error: error.message });'],
    ['raw-error-response', 'json.apply(res, [500, { error: error.message }]);'],
    ['raw-error-response', 'const jb = json.bind(null, res); jb(500, { error: error.message });'],
    ['raw-error-response', 'const { json: j } = res; j({ error: error.message });'],
    ['raw-error-response', 'function sendParam({ message: m }) { res.json({ error: m }); }'],
    ['raw-error-response', 'const sendArrow = ({ message }) => res.json({ error: message });'],
    ['raw-error-response', 'class SendClass { send({ message }) { res.json({ error: message }); } }'],
    ['naked-console-error', "const { value: ce5 } = Object.getOwnPropertyDescriptor(console, 'error'); ce5(error.message);"],
    ['dynamic-code', "Reflect.get(globalThis, 'ev' + 'al')(\"console.warn('x')\");"],
    ['unregistered-error-code', "errorNotice.call(null, 'notRegistered');"],
    ['unregistered-error-code', "errorNotice.apply(null, ['notRegistered']);"],
    ['unregistered-error-code', "const en = errorNotice.bind(null); en('notRegistered');"],
    ['unregistered-error-code', "const codeArr = ['notRegistered']; errorNotice(...codeArr);"],
    ['naked-console-error', "import * as con from 'node:console'; con.error('x');"],
    ['naked-stderr', "import { stderr } from 'node:process'; stderr.write('x');"],
    ['naked-console-warn', "import { exportedWarn } from './__r5_alias.mjs'; exportedWarn('x');"],
    ['naked-console-error', "import { first } from './__r5_alias.mjs'; first(error.message);"],
    ['naked-console-error', "import { cAlias } from './__r5_alias.mjs'; cAlias.error('x');"],
    ['naked-console-warn', "import * as aliasNS from './__r5_alias.mjs'; aliasNS.cAlias.warn('x');"],
  ];
  writeFileSync(probe, `${cases.map(([, snippet]) => snippet).join('\n')}\n`);
  writeFileSync(control, [
    "console.log('ok');",
    "console.info('ok');",
    'res.json({ ok: true });',
    "const { warn: customWarn } = { warn() {} }; customWarn('ok');",
    "const { log: customLog } = { log() {} }; customLog('ok');",
  ].join('\n') + '\n');
  const result = runCheck(dir);
  assert.equal(result.status, 1, `${result.stdout}\n${result.stderr}`);
  const output = `${result.stdout}\n${result.stderr}`;
  for (let index = 0; index < cases.length; index += 1) {
    const [rule, snippet] = cases[index];
    assert.match(output, new RegExp(`src/__r5_probe\\.mjs:${index + 1} \\[${rule}\\]`), `${rule}: ${snippet}`);
  }
  assert.equal(output.includes('src/__r5_control.mjs:'), false, output);
});
test('B4 documentation qualifies scan coverage as representative and points to known limitations', () => {
  const platformWrites = readFileSync(join(root, 'docs', 'write', 'platform-writes.md'), 'utf8');
  const security = readFileSync(join(root, 'SECURITY.md'), 'utf8');
  const inventory = readFileSync(join(root, 'docs', 'error-exits.md'), 'utf8');
  assert.match(inventory, /## 已知限制 \/ Known Limitations/);
  for (const marker of [
    '{ ...console }', 'Object.assign({}, console)', 'Object.create(console)',
    '(0, console)', 'Promise.resolve(console)', 'process.getBuiltinModule',
    'not exhaustive', '非窮盡',
  ]) {
    assert.ok(inventory.includes(marker), `docs/error-exits.md should document ${marker}`);
  }
  for (const [name, text] of [
    ['docs/write/platform-writes.md', platformWrites],
    ['SECURITY.md', security],
  ]) {
    assert.match(text, /非窮盡|不是窮盡/, `${name} should say the scan is not exhaustive (zh)`);
    assert.match(text, /not exhaustive/i, `${name} should say the scan is not exhaustive (en)`);
    assert.match(text, /Known Limitations|已知限制/, `${name} should reference known limitations`);
    assert.match(text, /docs\/error-exits\.md/, `${name} should link to docs/error-exits.md`);
  }
  assert.match(platformWrites, /--baseline-parent/);
  assert.match(platformWrites, /not found/);
});
