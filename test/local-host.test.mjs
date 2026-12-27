import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  LocalCompanionHost, defaultStateDir, readLocalEnvironment, startLocalHost,
  writeLocalEnvironmentValue,
} from '../src/local-host.mjs';
import { renderLocalHostHtml, safeInlineScriptJson } from '../src/local-host-ui.mjs';
import {
  DAILY_REQUEST_LINES, DEFAULT_SLEEP_FAREWELL, SLEEP_REQUEST_LINES,
} from '../src/host/requests.mjs';

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ucp-local-host-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function response(body, status = 200) {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => (name.toLowerCase() === 'content-length' ? String(Buffer.byteLength(text)) : null) },
    async text() { return text; },
    async json() { return body; },
    async cancel() {},
  };
}

function localOk(text) {
  return response({ choices: [{ message: { content: text } }] });
}

function openaiOk(text) {
  return response({ output_text: text });
}

function failure(status = 429) {
  return response({ error: 'quota exceeded' }, status);
}

function personaJson(overrides = {}) {
  return {
    name: '小葵',
    personality: { description: '溫和、好奇', traits: ['溫和', '好奇'] },
    schedule: { activeWindows: [{ start: '00:00', end: '23:59' }], timezone: 'Asia/Taipei' },
    speakingStyle: { tone: '口語、短句', catchphrases: [], emojiUse: 'sparingly', maxPostLength: 280 },
    interests: [],
    boundaries: { avoidTopics: [], notes: '不假裝知道沒發生的事。' },
    ...overrides,
  };
}

function makeHost(t, options = {}) {
  const dir = tempDir(t);
  const envPath = join(dir, '.env');
  const personaPath = join(dir, 'persona.json');
  if (options.persona) writeFileSync(personaPath, JSON.stringify(options.persona));
  const fetchImpl = options.fetchImpl ?? (async () => localOk('我在這裡。'));
  const host = new LocalCompanionHost({
    root: dir,
    stateDir: join(dir, 'state'),
    envPath,
    personaPath,
    examplePersonaPath: join(dir, 'missing-example.json'),
    fetchImpl,
    now: options.now ?? (() => new Date('2026-01-01T12:00:00.000Z')),
    random: options.random ?? (() => 0.5),
    proactiveIntervalMs: 0,
    requestChance: options.requestChance ?? 0,
    ...options.host,
  });
  return { host, dir, envPath, personaPath };
}

test('local environment helpers read only known names and update values privately', (t) => {
  const dir = tempDir(t);
  const envPath = join(dir, '.env');
  const yt = ['YOUTUBE', 'API', 'KEY'].join('_');
  const model = ['MODEL', 'API', 'KEY'].join('_');
  writeFileSync(envPath, [
    '# comment',
    `${yt}="unit-value-one"`,
    `${model}='unit-value-two'`,
    'UNRELATED=keep-this-line',
    '',
  ].join('\n'));
  const read = readLocalEnvironment(envPath);
  assert.equal(read.count, 2);
  assert.equal(read.values[yt], 'unit-value-one');
  assert.equal(read.values[model], 'unit-value-two');
  assert.equal(read.values.UNRELATED, undefined);

  writeLocalEnvironmentValue(envPath, model, 'next-unit-value');
  const updated = readFileSync(envPath, 'utf8');
  assert.match(updated, /UNRELATED=keep-this-line/);
  assert.equal(readLocalEnvironment(envPath).values[model], 'next-unit-value');
  assert.equal(readLocalEnvironment(envPath).values[yt], 'unit-value-one');
  writeLocalEnvironmentValue(envPath, 'MODEL_NAME', 'unit-model-name');
  assert.equal(readLocalEnvironment(envPath).values.MODEL_NAME, 'unit-model-name');
  assert.throws(() => writeLocalEnvironmentValue(envPath, 'UNRELATED', 'x'), /unsupported/);
  if (process.platform !== 'win32') {
    assert.equal(statSync(envPath).mode & 0o777, 0o600);
  }
  assert.deepEqual(readLocalEnvironment(join(dir, 'missing.env')), { values: {}, count: 0 });
});

test('default state directory follows the platform convention', () => {
  const slashes = (value) => value.split('\\').join('/');
  assert.equal(
    defaultStateDir({ platform: 'linux', env: { UCP_STATE_DIR: '/tmp/custom' }, home: '/home/u' }),
    resolve('/tmp/custom'),
  );
  assert.match(slashes(defaultStateDir({ platform: 'linux', env: {}, home: '/home/u' })),
    /\.local\/share\/universal-companion$/);
  assert.match(slashes(defaultStateDir({ platform: 'darwin', env: {}, home: '/Users/u' })),
    /Library\/Application Support\/UniversalCompanion$/);
  assert.match(slashes(defaultStateDir({ platform: 'win32', env: {}, home: 'C:\\Users\\u' })),
    /UniversalCompanion$/);
});

test('chat and state survive a restart without storing model keys in state', async (t) => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return localOk('你好呀，今天過得怎麼樣？');
  };
  let current = new Date('2026-01-01T12:00:00.000Z');
  const now = () => new Date(current);
  const first = makeHost(t, { fetchImpl, now });
  const reply = await first.host.chat('嗨', { now: current });
  assert.equal(reply.sleeping, undefined);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /127\.0\.0\.1:11434\/v1\/chat\/completions$/);
  const messages = reply.state.messages;
  assert.equal(messages.length, 2);
  assert.equal(messages[0].text, '嗨');
  assert.equal(messages[1].text, '你好呀，今天過得怎麼樣？');
  assert.equal(messages[1].kind, 'chat');
  assert.equal(reply.state.stats.chats, 1);
  first.host.close();

  const restarted = new LocalCompanionHost({
    root: first.dir,
    stateDir: join(first.dir, 'state'),
    envPath: first.envPath,
    personaPath: first.personaPath,
    examplePersonaPath: join(first.dir, 'missing-example.json'),
    fetchImpl,
    now,
    proactiveIntervalMs: 0,
    requestChance: 0,
  });
  const snapshot = restarted.snapshot();
  assert.equal(snapshot.messages.length, 2);
  assert.equal(snapshot.messages[1].text, '你好呀，今天過得怎麼樣？');
  assert.equal(snapshot.stats.chats, 1);
  restarted.close();
  assert.ok(existsSync(join(first.dir, 'state', 'host', 'state.json')));
  assert.ok(existsSync(join(first.dir, 'state', 'core', 'state.json')));
});

test('quota failure puts the companion to sleep with the default farewell, does not call the model while asleep, and wakes with a greeting', async (t) => {
  let mode = 'fail';
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (mode === 'fail') return failure(429);
    return localOk('我在。');
  };
  const { host } = makeHost(t, { fetchImpl, host: { autoWakeOnChat: false } });
  const slept = await host.chat('嗨', { now: new Date('2026-01-01T12:00:00.000Z') });
  assert.equal(slept.sleeping, true);
  assert.equal(calls, 1);
  assert.equal(slept.state.sleep.sleeping, true);
  assert.equal(slept.state.sleep.reason, 'quota');
  assert.equal(slept.state.sleep.farewell, DEFAULT_SLEEP_FAREWELL);
  assert.equal(slept.state.sleep.farewell, '我餓到無法動了，去睡覺囉');
  assert.ok(slept.state.messages.some((m) => m.kind === 'sleep-farewell' && m.text === DEFAULT_SLEEP_FAREWELL));

  const asleep = await host.chat('你在嗎？', { now: new Date('2026-01-01T12:01:00.000Z') });
  assert.equal(asleep.sleeping, true);
  assert.equal(calls, 1, 'sleeping host must not call the model');
  assert.equal(asleep.state.messages.at(-1).role, 'user');
  assert.match(asleep.notice, /睡覺/);

  // A failed probe keeps sleeping and still does not fabricate a reply.
  const failedWake = await host.wake({ now: new Date('2026-01-01T12:02:00.000Z') });
  assert.equal(failedWake.woke, false);
  assert.equal(host.snapshot().sleep.sleeping, true);
  assert.equal(calls, 2);

  mode = 'ok';
  const woke = await host.wake({ now: new Date('2026-01-01T12:03:00.000Z') });
  assert.equal(woke.woke, true);
  assert.equal(woke.state.sleep.sleeping, false);
  const greeting = woke.state.messages.at(-1);
  assert.equal(greeting.kind, 'wake-greeting');
  assert.match(greeting.text, /醒來/);
  assert.equal(calls, 3);
  assert.equal(host.snapshot().stats.sleeps, 1);
  assert.equal(host.snapshot().stats.wakes, 1);
});

test('persona customizes farewell and both request scenes; records and cooldowns stay separate and can be disabled', async (t) => {
  let mode = 'fail';
  const fetchImpl = async () => (mode === 'fail' ? failure(402) : localOk('好呀。'));
  const persona = personaJson({
    host: {
      sleepFarewell: '今天先到這裡，我要去睡了。',
      sleepRequestLines: ['自訂睡眠討食台詞'],
      dailyRequestLines: ['自訂日常討食台詞'],
    },
  });
  const { host } = makeHost(t, {
    fetchImpl,
    persona,
    requestChance: 1,
    host: { autoWakeOnChat: false },
  });
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  const slept = await host.chat('嗨', { now: t0 });
  assert.equal(slept.sleeping, true);
  assert.equal(slept.state.sleep.reason, 'quota');
  assert.equal(slept.state.sleep.farewell, '今天先到這裡，我要去睡了。');
  assert.equal(slept.state.sleep.requestLine, '自訂睡眠討食台詞');
  assert.ok(slept.state.messages.some((m) => m.kind === 'sleep-request' && m.text === '自訂睡眠討食台詞'));
  assert.ok(!slept.state.messages.some((m) => m.text === '自訂日常討食台詞'));

  const refused = await host.chat('不要', { now: new Date('2026-01-01T12:01:00.000Z') });
  assert.equal(refused.state.requests.sleep.coolingDown, true);
  assert.equal(refused.state.requests.daily.coolingDown, false);
  assert.equal(refused.state.requests.sleep.lastOutcome, 'refused');
  assert.equal(host.requestTracker.snapshot().scenes.daily.history.length, 0);

  mode = 'ok';
  const woke = await host.wake({ now: new Date('2026-01-01T12:02:00.000Z') });
  assert.equal(woke.woke, true);

  // Disabling the daily scene prevents its request from appearing.
  const disabled = await host.updateSettings({ requests: { daily: { enabled: false } } });
  assert.equal(disabled.state.requests.daily.enabled, false);
  const afterDisable = await host.chat('嗨', { now: new Date('2026-01-01T12:03:00.000Z') });
  assert.ok(!afterDisable.state.messages.some((m) => m.text === '自訂日常討食台詞'));

  await host.updateSettings({ requests: { daily: { enabled: true } } });
  const daily = await host.chat('嗨', { now: new Date('2026-01-01T12:04:00.000Z') });
  const dailyLine = daily.state.messages.find((m) => m.kind === 'daily-request');
  assert.ok(dailyLine);
  assert.equal(dailyLine.text, '自訂日常討食台詞');
  const histories = host.requestTracker.snapshot().scenes;
  assert.equal(histories.daily.history.length, 1);
  assert.equal(histories.sleep.history.length, 1);
  assert.notEqual(histories.sleep.history[0].line, histories.daily.history[0].line);

  const dailyRefused = await host.chat('不要', { now: new Date('2026-01-01T12:05:00.000Z') });
  assert.equal(dailyRefused.state.requests.daily.coolingDown, true);
  assert.equal(dailyRefused.state.requests.sleep.coolingDown, true);
  const sleepUntil = Date.parse(dailyRefused.state.requests.sleep.cooldownUntil);
  const dailyUntil = Date.parse(dailyRefused.state.requests.daily.cooldownUntil);
  assert.ok(sleepUntil - t0.getTime() >= 7 * 24 * 60 * 60 * 1000);
  assert.ok(dailyUntil - new Date('2026-01-01T12:05:00.000Z').getTime() >= 7 * 24 * 60 * 60 * 1000);
  const finalHistories = host.requestTracker.snapshot().scenes;
  assert.equal(finalHistories.sleep.history.length, 1);
  assert.equal(finalHistories.daily.history.length, 1);

  // Default pools are used when the persona does not provide custom lines.
  const defaultHost = makeHost(t, {
    fetchImpl: async () => failure(429),
    requestChance: 1,
    host: { autoWakeOnChat: false },
  });
  const defaultSleep = await defaultHost.host.chat('嗨', { now: t0 });
  assert.ok(SLEEP_REQUEST_LINES.includes(defaultSleep.state.sleep.requestLine));
  assert.ok(!DAILY_REQUEST_LINES.includes(defaultSleep.state.sleep.requestLine));
});

test('settings update writes model keys to .env only, validates local endpoints, and never exposes the key in state', async (t) => {
  const fetchImpl = async () => openaiOk('雲端回覆。');
  const { host, envPath, dir } = makeHost(t, { fetchImpl });
  const fakeKey = ['unit', 'test', 'only', 'key'].join('-');
  const updated = await host.updateSettings({
    provider: 'openai', model: 'gpt-4o-mini', modelApiKey: fakeKey,
  });
  assert.equal(updated.state.model.provider, 'openai');
  assert.equal(updated.state.model.hasApiKey, true);
  assert.equal(updated.state.model.writeEnabled, false);
  assert.equal(updated.state.model.readOnly, true);
  assert.equal(readLocalEnvironment(envPath).values.MODEL_API_KEY, fakeKey);
  const stateText = readFileSync(join(dir, 'state', 'host', 'state.json'), 'utf8');
  assert.ok(!stateText.includes(fakeKey), 'state must not contain the model key');
  assert.ok(!JSON.stringify(updated.state).includes(fakeKey), 'snapshot must not contain the model key');
  const chat = await host.chat('你好');
  assert.equal(chat.state.messages.at(-1).text, '雲端回覆。');

  await host.updateSettings({ provider: 'local' });
  assert.equal(host.snapshot().model.provider, 'local');
  await assert.rejects(
    () => host.updateSettings({ baseUrl: 'http://127.0.0.1:9999/v1' }),
    /非預設本機端點/,
  );
  await assert.rejects(
    () => host.updateSettings({ baseUrl: 'http://example.com/v1' }),
    /loopback/,
  );
  const custom = await host.updateSettings({
    baseUrl: 'http://127.0.0.1:9999/v1', allowCustomLocalEndpoint: true,
  });
  assert.equal(custom.state.model.baseUrl, 'http://127.0.0.1:9999/v1');
  assert.equal(custom.state.model.allowCustomLocalEndpoint, true);
  const defaultEndpoint = await host.updateSettings({
    baseUrl: 'http://127.0.0.1:11434/v1', allowCustomLocalEndpoint: false,
  });
  assert.equal(defaultEndpoint.state.model.baseUrl, 'http://127.0.0.1:11434/v1');
  assert.equal(defaultEndpoint.state.model.allowCustomLocalEndpoint, false);
});

test('proactive messages follow the persona schedule, share desire, and restraint gaps', async (t) => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return localOk('好久沒看到你了，最近還好嗎？');
  };
  const { host } = makeHost(t, {
    fetchImpl,
    persona: personaJson(),
    host: {
      reconnectAfterMs: 60_000,
      reconnectCooldownMs: 300_000,
      proactiveMinGapMs: 30_000,
      shareSilenceMs: 60_000,
    },
  });
  const t0 = new Date(2026, 0, 1, 12, 0, 0);
  await host.chat('嗨', { now: t0 });
  assert.equal(calls, 1);
  assert.equal(await host.tickProactive({ now: new Date(t0.getTime() + 30_000) }), null);
  const first = await host.tickProactive({ now: new Date(t0.getTime() + 60_000) });
  assert.equal(first.reason, 'reconnect');
  assert.equal(first.text, '好久沒看到你了，最近還好嗎？');
  assert.equal(calls, 2);
  assert.equal(await host.tickProactive({ now: new Date(t0.getTime() + 70_000) }), null);
  assert.equal(await host.tickProactive({ now: new Date(t0.getTime() + 120_000) }), null);
  assert.equal(calls, 2, 'cooldown must prevent repeated proactive messages');
  const second = await host.tickProactive({ now: new Date(t0.getTime() + 360_000) });
  assert.equal(second.reason, 'reconnect');
  assert.equal(calls, 3);
  const proactiveMessages = host.snapshot().messages.filter((m) => m.kind === 'proactive-reconnect');
  assert.equal(proactiveMessages.length, 2);

  // Share desire triggers a share message when silence is short and the score is high.
  let shareCalls = 0;
  const shareHost = makeHost(t, {
    fetchImpl: async () => { shareCalls += 1; return localOk('突然想到你。'); },
    persona: personaJson(),
    host: {
      reconnectAfterMs: 10 * 24 * 60 * 60 * 1000,
      shareSilenceMs: 1_000,
      proactiveMinGapMs: 30_000,
    },
  }).host;
  await shareHost.chat('嗨', { now: t0 });
  shareHost.companion.shareDesire.observe(1);
  const share = await shareHost.tickProactive({ now: new Date(t0.getTime() + 2_000) });
  assert.equal(share.reason, 'share');
  assert.equal(share.text, '突然想到你。');
  assert.equal(shareCalls, 2);
  assert.equal(await shareHost.tickProactive({ now: new Date(t0.getTime() + 3_000) }), null);
  assert.equal(shareCalls, 2);

  // Outside the active window nothing is sent.
  const late = await shareHost.tickProactive({ now: new Date(2026, 0, 1, 23, 59, 0) });
  assert.equal(late, null);
});

test('loopback HTTP server requires its per-run token, checks Origin, and serves a self-contained page', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ucp-local-host-'));
  let server;
  t.after(async () => {
    try {
      await server?.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  const fetchImpl = async () => localOk('本機回覆。');
  server = await startLocalHost({
    root: dir,
    stateDir: join(dir, 'state'),
    envPath: join(dir, '.env'),
    personaPath: join(dir, 'missing-persona.json'),
    examplePersonaPath: join(dir, 'missing-example.json'),
    fetchImpl,
    proactiveIntervalMs: 0,
    requestChance: 0,
  });
  assert.equal(server.server.address().address, '127.0.0.1');
  assert.ok(server.port > 0);
  const base = `http://127.0.0.1:${server.port}`;
  const token = server.host.token;

  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /本機私人通道/);
  const csp = page.headers.get('content-security-policy');
  assert.ok(csp);
  assert.doesNotMatch(csp, /unsafe-inline/);
  const nonce = /'nonce-([^']+)'/.exec(csp)?.[1];
  assert.ok(nonce);
  assert.ok(html.includes(`<style nonce="${nonce}">`));
  assert.ok(html.includes(`<script nonce="${nonce}">`));
  assert.ok(!/\sstyle=/i.test(html));
  assert.ok(!/<script[^>]+src=/i.test(html));
  assert.ok(!/<link[^>]+href=/i.test(html));
  assert.ok(!/https?:\/\/(?!127\.0\.0\.1)/i.test(html));

  const noToken = await fetch(`${base}/api/state`);
  assert.equal(noToken.status, 403);
  const withToken = await fetch(`${base}/api/state`, { headers: { 'x-ucp-token': token } });
  assert.equal(withToken.status, 200);
  const state = await withToken.json();
  assert.equal(state.model.writeEnabled, false);
  assert.equal(state.model.readOnly, true);

  const evilOrigin = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'x-ucp-token': token, origin: 'http://evil.example', 'content-type': 'application/json' },
    body: JSON.stringify({ text: '你好' }),
  });
  assert.equal(evilOrigin.status, 403);

  const chat = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: {
      'x-ucp-token': token, origin: base, 'content-type': 'application/json',
    },
    body: JSON.stringify({ text: '你好' }),
  });
  assert.equal(chat.status, 200);
  const chatBody = await chat.json();
  assert.equal(chatBody.state.messages.at(-1).text, '本機回覆。');

  const settings = await fetch(`${base}/api/settings`, {
    method: 'POST',
    headers: { 'x-ucp-token': token, 'content-type': 'application/json' },
    body: JSON.stringify({ requests: { daily: { enabled: false } } }),
  });
  assert.equal(settings.status, 200);
  const settingsBody = await settings.json();
  assert.equal(settingsBody.state.requests.daily.enabled, false);

  const wake = await fetch(`${base}/api/wake`, {
    method: 'POST',
    headers: { 'x-ucp-token': token, 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(wake.status, 200);
  const wakeBody = await wake.json();
  assert.equal(wakeBody.alreadyAwake, true);
});

test('sleep request appears only when the sleep reason is quota exhaustion', async (t) => {
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  const scenarios = [
    ['quota', async () => failure(429), true],
    ['quota', async () => failure(402), true],
    ['unreachable', async () => { throw new Error('fetch failed'); }, false],
    ['unavailable', async () => failure(400), false],
  ];
  for (const [reason, fetchImpl, expectsRequest] of scenarios) {
    const { host } = makeHost(t, { fetchImpl, requestChance: 1 });
    const result = await host.chat('嗨', { now: t0 });
    assert.equal(result.sleeping, true, reason);
    assert.equal(result.state.sleep.reason, reason);
    assert.equal(result.state.sleep.farewell, DEFAULT_SLEEP_FAREWELL);
    assert.ok(result.state.messages.some((m) => m.kind === 'sleep-farewell'));
    const requestMessages = result.state.messages.filter((m) => m.kind === 'sleep-request');
    if (expectsRequest) {
      assert.equal(requestMessages.length, 1, reason);
      assert.ok(SLEEP_REQUEST_LINES.includes(result.state.sleep.requestLine));
      assert.equal(result.state.requests.sleep.triggers, 1);
      assert.equal(host.requestTracker.snapshot().scenes.sleep.history.length, 1);
    } else {
      assert.equal(requestMessages.length, 0, reason);
      assert.equal(result.state.sleep.requestLine, null);
      assert.equal(result.state.requests.sleep.triggers, 0);
      assert.equal(host.requestTracker.snapshot().scenes.sleep.history.length, 0);
    }
  }
});
test('autoWakeOnChat defaults to false: a sleeping host does not probe the model on chat', async (t) => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return failure(429); };
  const { host } = makeHost(t, { fetchImpl });
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  const slept = await host.chat('嗨', { now: t0 });
  assert.equal(slept.sleeping, true);
  assert.equal(calls, 1);
  const asleep = await host.chat('你在嗎？', { now: new Date(t0.getTime() + 600_000) });
  assert.equal(asleep.sleeping, true);
  assert.equal(calls, 1, 'sleeping chat must not call the model with default settings');
  assert.match(asleep.notice, /睡覺/);
});
test('settings changes only probe a sleeping host when model settings actually change', async (t) => {
  let mode = 'fail';
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return mode === 'fail' ? failure(429) : localOk('我在。');
  };
  const { host } = makeHost(t, { fetchImpl });
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  const slept = await host.chat('嗨', { now: t0 });
  assert.equal(slept.sleeping, true);
  assert.equal(calls, 1);
  mode = 'ok';
  const toggled = await host.updateSettings(
    { requests: { daily: { enabled: false } } }, { now: new Date(t0.getTime() + 1_000) });
  assert.equal(toggled.state.sleep.sleeping, true);
  assert.equal(calls, 1, 'toggling a request scene must not wake the model');
  const modelChanged = await host.updateSettings(
    { model: 'llama3.2:1b' }, { now: new Date(t0.getTime() + 2_000) });
  assert.equal(calls, 2);
  assert.equal(modelChanged.state.sleep.sleeping, false);
  assert.match(modelChanged.message, /醒來/);
});
test('updateSettings rejects baseUrl with userinfo, query, hash, or backslashes and stores no secret', async (t) => {
  const fetchImpl = async () => localOk('好。');
  const { host, dir } = makeHost(t, { fetchImpl });
  const badUrls = [
    'http://user:pass@127.0.0.1:11434/v1',
    'http://127.0.0.1:11434/v1?token=secret-query-value',
    'http://127.0.0.1:11434/v1#secret-fragment-value',
    ['http://127.0.0.1:11434', '\\', '@evil.example/v1'].join(''),
  ];
  for (const baseUrl of badUrls) {
    await assert.rejects(
      () => host.updateSettings({ baseUrl, allowCustomLocalEndpoint: true }),
      /本機模型網址/,
      baseUrl,
    );
    const snapshotText = JSON.stringify(host.snapshot());
    for (const secret of ['user:pass', 'secret-query-value', 'secret-fragment-value', 'evil.example']) {
      assert.ok(!snapshotText.includes(secret), `${secret} leaked into snapshot`);
    }
    const statePath = join(dir, 'state', 'host', 'state.json');
    if (existsSync(statePath)) {
      const stateText = readFileSync(statePath, 'utf8');
      for (const secret of ['user:pass', 'secret-query-value', 'secret-fragment-value', 'evil.example']) {
        assert.ok(!stateText.includes(secret), `${secret} leaked into state.json`);
      }
    }
  }
});
test('concurrent proactive ticks are single-flight and a sleep during the model await suppresses the message', async (t) => {
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  // Concurrent ticks: only one model call and one proactive message.
  let calls = 0;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const fetchImpl = async () => {
    calls += 1;
    if (calls === 1) return localOk('嗨。');
    return gate;
  };
  const { host } = makeHost(t, {
    fetchImpl,
    persona: personaJson(),
    host: {
      reconnectAfterMs: 60_000,
      reconnectCooldownMs: 300_000,
      proactiveMinGapMs: 30_000,
      shareSilenceMs: 60_000,
    },
  });
  await host.chat('嗨', { now: t0 });
  assert.equal(calls, 1);
  const first = host.tickProactive({ now: new Date(t0.getTime() + 60_000) });
  await new Promise((resolve) => setImmediate(resolve));
  const second = await host.tickProactive({ now: new Date(t0.getTime() + 60_000) });
  assert.equal(second, null);
  release(localOk('好久沒看到你了。'));
  const firstResult = await first;
  assert.equal(firstResult.reason, 'reconnect');
  assert.equal(calls, 2);
  assert.equal(host.snapshot().messages.filter((m) => m.kind === 'proactive-reconnect').length, 1);

  // Sleep race: sleep begins while the proactive model call is pending.
  let raceCalls = 0;
  let releaseRace;
  const raceGate = new Promise((resolve) => { releaseRace = resolve; });
  const raceHost = makeHost(t, {
    fetchImpl: async () => {
      raceCalls += 1;
      if (raceCalls === 1) return localOk('嗨。');
      if (raceCalls === 2) return raceGate;
      return failure(429);
    },
    persona: personaJson(),
    host: {
      reconnectAfterMs: 60_000,
      reconnectCooldownMs: 300_000,
      proactiveMinGapMs: 30_000,
      shareSilenceMs: 60_000,
    },
  }).host;
  await raceHost.chat('嗨', { now: t0 });
  const pending = raceHost.tickProactive({ now: new Date(t0.getTime() + 60_000) });
  await new Promise((resolve) => setImmediate(resolve));
  const slept = await raceHost.chat('晚安', { now: new Date(t0.getTime() + 61_000) });
  assert.equal(slept.sleeping, true);
  releaseRace(localOk('這句不該出現。'));
  assert.equal(await pending, null);
  assert.equal(raceHost.snapshot().messages.filter((m) => m.kind?.startsWith('proactive')).length, 0);
  assert.ok(!raceHost.snapshot().messages.some((m) => m.text === '這句不該出現。'));
});
test('local host page escapes script token content and line separators', () => {
  const hostileToken = ['abc</script>', '<script>alert(1)</script>'].join('');
  const html = renderLocalHostHtml({ token: hostileToken, nonce: 'test-nonce' });
  assert.ok(!html.includes('abc</script><script>'));
  assert.ok(html.includes('abc\\u003c/script\\u003e\\u003cscript\\u003ealert(1)\\u003c/script\\u003e'));
  assert.ok(html.includes('<script nonce="test-nonce">'));
  const json = safeInlineScriptJson('a\u2028b\u2029c');
  assert.ok(json.includes('\\u2028'));
  assert.ok(json.includes('\\u2029'));
  assert.ok(!json.includes('\u2028'));
  assert.ok(!json.includes('\u2029'));
});
