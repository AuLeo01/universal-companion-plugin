import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  LocalCompanionHost, defaultStateDir, readLocalEnvironment, startLocalHost,
  writeLocalEnvironmentValue, writeLocalEnvironmentValues, writeLocalEnvironmentValuesQueued,
} from '../src/local-host.mjs';
import { DEFAULT_CONFIG } from '../src/config.mjs';
import { buildFetchPlan, LifeLoop } from '../src/life.mjs';
import { StateStore } from '../src/state.mjs';
import { ERROR_REMINDER } from '../src/safe-errors.mjs';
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
  mkdirSync(join(dir, 'local-records'));
  writeFileSync(join(dir, 'local-records', 'records.txt'), '');
  const envPath = join(dir, '.env');
  const personaPath = join(dir, 'persona.json');
  if (options.persona) writeFileSync(personaPath, JSON.stringify(options.persona));
  if (options.envText !== undefined) writeFileSync(envPath, options.envText);
  if (options.hostSettings !== undefined) {
    writeFileSync(join(dir, 'host-settings.json'), JSON.stringify(options.hostSettings));
  }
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

function readHostState(dir) {
  const envelope = JSON.parse(readFileSync(join(dir, 'state', 'host', 'state.json'), 'utf8'));
  return envelope.payload;
}

function seedQuietHoursCandidate(host, start = '23:00', end = '08:00') {
  host.state.pendingQuietHours = { start, end, askedAt: '2026-01-01T00:00:00.000Z' };
}

function quietPageState(start = '22:30', end = '07:30') {
  return {
    sleep: { sleeping: false },
    model: { provider: 'local', model: 'local-test' },
    messages: [],
    write: {
      mode: 'pending',
      policy: { enabled: true },
      disclosure: { title: '平台寫入告知', whatHappens: [], costRisks: [], howToTurnOff: [], settingsLocation: '' },
      notice: { firstRun: { required: false } },
      pendingDrafts: [],
      unknownDrafts: [],
    },
    lastPush: null,
    settings: {
      writeMode: 'pending',
      proactiveFrequency: 'restraint',
      timezone: 'Asia/Taipei',
      taste: {},
      push: { browserNotification: false },
      life: {
        proactive: { quietStart: start, quietEnd: end },
        share: {},
        wake: { windows: [{ start: '09:00', end: '11:30' }] },
        fetch: { youtube: {}, x: {}, meta: {} },
        memory: {},
        appointments: {},
        writes: {},
        recall: {},
      },
      platforms: {},
    },
    timezone: {
      value: 'Asia/Taipei', options: ['Asia/Taipei'], requiresSelection: false, source: 'detected',
    },
    credentials: {},
    life: { push: { browserNotification: false }, recallEnabled: {} },
  };
}

function makePageDom() {
  const elements = new Map();
  const makeElement = (id = '') => {
    const listeners = new Map();
    return {
      id,
      value: '',
      textContent: '',
      className: '',
      disabled: false,
      checked: false,
      placeholder: '',
      type: '',
      children: [],
      dataset: {},
      classList: (() => {
        const classes = new Set();
        return {
          toggle(name, force) {
            const add = force === undefined ? !classes.has(name) : Boolean(force);
            if (add) classes.add(name); else classes.delete(name);
            return add;
          },
          add(name) { classes.add(name); },
          remove(name) { classes.delete(name); },
          contains(name) { return classes.has(name); },
        };
      })(),
      append(...nodes) { this.children.push(...nodes); },
      replaceChildren(...nodes) { this.children = nodes; },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatch(type) {
        for (const fn of listeners.get(type) || []) fn({ type, target: this, preventDefault() {} });
      },
      requestSubmit() { this.dispatch('submit'); },
    };
  };
  const document = {
    activeElement: null,
    hidden: false,
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, makeElement(id));
      return elements.get(id);
    },
    createElement(tag) {
      const element = makeElement('');
      element.tagName = tag;
      return element;
    },
    querySelectorAll() { return []; },
  };
  return { document, elements };
}

async function runPageScript(script, state, { fetchExtra = null } = {}) {
  const dom = makePageDom();
  const fetchCalls = [];
  const fetchStub = async (path, options = {}) => {
    fetchCalls.push({ path, options });
    if (fetchExtra) {
      const custom = await fetchExtra(path, options);
      if (custom) return custom;
    }
    if (path === '/api/state') return { ok: true, status: 200, json: async () => state };
    if (path.startsWith('/api/windowsill')) {
      const quiet = state.settings.life.proactive;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          day: null,
          days: [],
          quietHours: { start: quiet.quietStart, end: quiet.quietEnd, timezone: state.timezone.value },
        }),
      };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const page = new Function(
    'document', 'window', 'fetch', 'setInterval', 'Notification',
    script + '\nreturn { syncSettings, syncQuietHoursFields, renderState, renderQuietHoursHint,'
      + ' quietFieldDirty, settingsFieldDirty, lastSentSettings, shouldPreserveSettingsField,'
      + ' clearSettingsFieldDirty, renderDrafts, renderMessages, renderWindowsill, formatCostPair, runSelfTest, refresh };',
  )(dom.document, {}, fetchStub, () => 0, undefined);
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { ...dom, page, fetchCalls };
}

const OFFICIAL_GUIDE_HOSTS = new Set([
  'developers.google.com', 'console.cloud.google.com', 'support.google.com',
  'console.x.com', 'docs.x.com', 'developers.facebook.com',
]);
function assertOfficialLinksOnly(html) {
  const urls = [...html.matchAll(/https?:\/\/[^\s"'<>]+/gi)].map((match) => match[0]);
  for (const url of urls) {
    const parsed = new URL(url);
    if (parsed.hostname === '127.0.0.1') continue;
    assert.ok(OFFICIAL_GUIDE_HOSTS.has(parsed.hostname), `unexpected external host: ${parsed.hostname}`);
    assert.equal(parsed.protocol, 'https:', url);
  }
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
  assert.doesNotMatch(script, /https?:\/\//i);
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
  assert.equal(updated.state.model.writeEnabled, true);
  assert.equal(updated.state.model.readOnly, false);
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

test('proactive contact follows the core policy: long silence, quiet hours, cooldown, and daily cap', async (t) => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return localOk('好久沒看到你了，最近還好嗎？');
  };
  const { host } = makeHost(t, { fetchImpl, persona: personaJson() });
  await host.updateSettings({
    life: {
      proactive: {
        longSilenceHours: 1, minIntervalMinutes: 30, cooldownMinutes: 60,
        dailyLimit: 2, quietStart: '22:00', quietEnd: '07:00',
      },
    },
  });
  const t0 = new Date(2026, 11, 15, 13, 0, 0);
  await host.chat('嗨', { now: t0 });
  assert.equal(calls, 1);
  const count = () => host.snapshot().messages.filter((m) => m.kind === 'proactive-long-silence').length;
  const before = await host.tickLife({ now: new Date(t0.getTime() + 30 * 60_000) });
  assert.equal(before.woke, false);
  assert.equal(count(), 0);
  const first = await host.tickProactive({ now: new Date(t0.getTime() + 61 * 60_000) });
  assert.equal(first.woke, false);
  assert.equal(count(), 1);
  assert.equal(host.snapshot().lastPush.kind, 'long-silence');
  assert.equal(calls, 1, 'proactive contact is local and must not call the model');
  await host.tickLife({ now: new Date(t0.getTime() + 70 * 60_000) });
  assert.equal(count(), 1, 'cooldown must suppress a repeated contact');
  await host.tickLife({ now: new Date(t0.getTime() + 130 * 60_000) });
  assert.equal(count(), 2);
  await host.tickLife({ now: new Date(t0.getTime() + 200 * 60_000) });
  assert.equal(count(), 2, 'daily limit must cap proactive contacts');

  // Quiet hours block proactive contact even when the silence threshold passed.
  const quiet = makeHost(t, { fetchImpl, persona: personaJson() }).host;
  await quiet.updateSettings({
    life: {
      proactive: {
        longSilenceHours: 1, minIntervalMinutes: 30, cooldownMinutes: 60,
        dailyLimit: 2, quietStart: '22:00', quietEnd: '07:00',
      },
    },
  });
  await quiet.chat('嗨', { now: new Date(2026, 11, 15, 20, 50, 0) });
  await quiet.tickLife({ now: new Date(2026, 11, 15, 22, 0, 0) });
  assert.equal(quiet.snapshot().messages.filter((m) => m.kind === 'proactive-long-silence').length, 0);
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
  assertOfficialLinksOnly(html);

  const noToken = await fetch(`${base}/api/state`);
  assert.equal(noToken.status, 403);
  const withToken = await fetch(`${base}/api/state`, { headers: { 'x-ucp-token': token } });
  assert.equal(withToken.status, 200);
  const state = await withToken.json();
  assert.equal(state.model.writeEnabled, true);
  assert.equal(state.model.readOnly, false);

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
test('concurrent life ticks are single-flight and a sleep during platform fetch suppresses browse, share, and push', async (t) => {
  const now = new Date(2026, 11, 15, 10, 17);
  let platformCalls = 0;
  let releasePlatform;
  const platformGate = new Promise((resolve) => { releasePlatform = resolve; });
  const fetchImpl = async (url) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'www.googleapis.com' || parsed.hostname === 'api.x.com') {
      platformCalls += 1;
      return platformGate;
    }
    return failure(429);
  };
  const { host } = makeHost(t, { fetchImpl, now: () => now, random: () => 0 });
  await host.updateSettings({
    credentials: { youtubeApiKey: 'u-yt-1' },
    platforms: { youtubeKeywords: ['熊貓'] },
    life: { wake: { skipChance: 0 } },
  }, { now });
  const first = host.tickLife({ now, random: () => 0 });
  await new Promise((resolve) => setImmediate(resolve));
  const second = await host.tickLife({ now, random: () => 0 });
  assert.equal(second, null);
  releasePlatform(response({ items: [] }));
  const firstResult = await first;
  assert.equal(firstResult.woke, true);
  assert.equal(platformCalls, 1);
  host.close();

  // Sleep race: sleep begins while the platform fetch is pending.
  let releaseRace;
  const raceGate = new Promise((resolve) => { releaseRace = resolve; });
  let racePlatformCalls = 0;
  const raceFetch = async (url) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'www.googleapis.com' && parsed.pathname.endsWith('/search')) {
      racePlatformCalls += 1;
      return raceGate;
    }
    if (parsed.hostname === 'www.googleapis.com' && parsed.pathname.endsWith('/commentThreads')) {
      return response({ items: [] });
    }
    return failure(429);
  };
  const raceHost = makeHost(t, { fetchImpl: raceFetch, now: () => now, random: () => 0 }).host;
  await raceHost.updateSettings({
    credentials: { youtubeApiKey: 'u-yt-1' },
    platforms: { youtubeKeywords: ['熊貓'] },
    taste: { likedKeywords: ['熊貓', '竹子', '動畫'] },
    life: { wake: { skipChance: 0 } },
  }, { now });
  const pending = raceHost.tickLife({ now, random: () => 0 });
  await new Promise((resolve) => setImmediate(resolve));
  const slept = await raceHost.chat('晚安', { now: new Date(now.getTime() + 1_000) });
  assert.equal(slept.sleeping, true);
  releaseRace(response({
    items: [{
      id: { videoId: 'yt-race' },
      snippet: {
        title: '熊貓 竹子 動畫 新片', description: '可愛的影片',
        publishedAt: '2026-12-15T09:50:00Z', channelTitle: '熊貓台',
      },
    }],
  }));
  const summary = await pending;
  assert.equal(summary.sleeping, true);
  assert.equal(summary.decisions, 0);
  assert.equal(racePlatformCalls, 1);
  const snapshot = raceHost.snapshot();
  assert.equal(snapshot.messages.filter((m) => m.kind?.startsWith('life-share')).length, 0);
  assert.equal(snapshot.messages.filter((m) => m.kind === 'proactive-wake-check-in').length, 0);
  assert.equal(snapshot.lastPush, null);
  assert.equal(snapshot.write.pendingDrafts.length, 0);
  raceHost.close();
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
test('stage-2 host defaults to pending writes, shows disclosure, persists one-click disable, and requires notice to re-enable', async (t) => {
  const t0 = new Date('2026-12-15T10:17:00.000Z');
  const { host, dir, envPath, personaPath } = makeHost(t, { now: () => t0 });
  const initial = host.snapshot();
  assert.equal(initial.write.policy.enabled, true);
  assert.equal(initial.write.policy.mode, 'pending');
  assert.equal(initial.write.controlState.writesDisabledByUser, false);
  assert.equal(initial.write.notice.firstRun.required, true);
  assert.equal(initial.write.notice.settings.required, true);
  assert.equal(initial.write.notice.enable.required, true);
  assert.equal(initial.write.disclosure.title, initial.write.disclosure.title);
  assert.ok(initial.write.disclosure.title.includes('平台寫入'));
  assert.equal(initial.model.writeEnabled, true);
  assert.equal(initial.model.readOnly, false);
  await assert.rejects(() => host.controlWrites('enable', { confirmNotice: false }), /confirming/);
  const acked = await host.controlWrites('acknowledge-notice', { now: t0 });
  assert.equal(acked.state.write.controlState.noticeAcknowledged, true);
  assert.equal(acked.state.write.notice.firstRun.required, false);
  assert.equal(acked.state.write.notice.settings.required, true);
  assert.equal(acked.state.write.notice.enable.required, true);
  const disabled = await host.controlWrites('one-click-disable', { now: t0 });
  assert.equal(disabled.state.write.policy.enabled, false);
  assert.equal(disabled.state.write.policy.disabledByUser, true);
  assert.equal(disabled.state.model.writeEnabled, false);
  assert.equal(disabled.state.model.readOnly, true);
  assert.match(disabled.message, /平台寫入已關閉/);
  host.close();
  const reopened = new LocalCompanionHost({
    root: dir, stateDir: join(dir, 'state'), envPath, personaPath,
    examplePersonaPath: join(dir, 'missing-example.json'),
    fetchImpl: async () => localOk('我在這裡。'), now: () => t0, random: () => 0.5,
    proactiveIntervalMs: 0, requestChance: 0,
  });
  const afterRestart = reopened.snapshot();
  assert.equal(afterRestart.write.policy.enabled, false);
  assert.equal(afterRestart.write.controlState.writesDisabledByUser, true);
  assert.equal(afterRestart.write.controlState.noticeAcknowledged, false);
  assert.equal(afterRestart.write.notice.enable.required, true);
  assert.equal(afterRestart.model.writeEnabled, false);
  assert.equal(afterRestart.model.readOnly, true);
  await assert.rejects(() => reopened.controlWrites('enable'), /confirming/);
  const enabled = await reopened.controlWrites('enable', { confirmNotice: true, now: t0 });
  assert.equal(enabled.state.write.policy.enabled, true);
  assert.equal(enabled.state.write.policy.disabledByUser, false);
  assert.equal(enabled.state.model.writeEnabled, true);
  assert.equal(enabled.state.write.mode, 'pending');
  reopened.close();
});
test('stage-2 settings keep platform credentials only in private .env and expose flags, taste, frequency, push, and budget', async (t) => {
  const { host, dir, envPath } = makeHost(t);
  const credentials = {
    youtubeApiKey: 'u-yt-1', youtubeRefreshToken: 'u-rf-1',
    xBearerToken: 'u-x-1',
    metaFacebookPageToken: 'u-fb-1', metaInstagramAccessToken: 'u-ig-1', metaThreadsAccessToken: 'u-th-1',
  };
  const updated = await host.updateSettings({
    credentials,
    platforms: {
      xDailyBudgetUsd: 2, youtubeKeywords: ['熊貓', '動畫'], xKeywords: ['panda'],
      xTrackedAccounts: ['12345'], facebookPageId: '999', instagramAccountId: '888', threadsAccountId: '777',
    },
    proactiveFrequency: 'standard',
    taste: {
      likedKeywords: ['熊貓', ' 竹子 ', '熊貓'], likedAccounts: ['阿明'],
      dislikedKeywords: ['廣告'], dislikedAccounts: ['酸民'],
    },
    writeMode: 'auto',
    push: {
      browserNotification: true, userConfirmed: true,
      emailAddress: 'unit@example.com', webhookUrl: 'https://example.com/hook',
    },
  });
  const state = updated.state;
  assert.equal(state.credentials.youtubeApiKey, true);
  assert.equal(state.credentials.youtubeRefreshToken, true);
  assert.equal(state.credentials.hasYoutube, true);
  assert.equal(state.credentials.xBearerToken, true);
  assert.equal(state.credentials.hasX, true);
  assert.equal(state.credentials.metaFacebookPageToken, true);
  assert.equal(state.credentials.hasFacebook, true);
  assert.equal(state.credentials.hasInstagram, true);
  assert.equal(state.credentials.hasThreads, true);
  assert.equal(state.settings.platforms.xDailyBudgetUsd, 2);
  assert.deepEqual(state.settings.platforms.youtubeKeywords, ['熊貓', '動畫']);
  assert.deepEqual(state.settings.platforms.xTrackedAccounts, ['12345']);
  assert.equal(state.settings.platforms.facebookPageId, '999');
  assert.equal(state.settings.writeMode, 'auto');
  assert.equal(state.write.mode, 'auto');
  assert.equal(state.life.writeMode, 'auto');
  assert.equal(state.settings.proactiveFrequency, 'standard');
  assert.equal(state.life.proactive.frequency, 'standard');
  assert.ok(state.settings.taste.likedKeywords.includes('竹子'));
  assert.equal(state.settings.taste.likedKeywords.filter((value) => value === '熊貓').length, 1);
  assert.equal(state.settings.push.browserNotification, true);
  assert.equal(state.life.push.browserNotification, true);
  assert.equal(state.life.push.channel, 'browser-notification');
  assert.equal(state.life.push.email.implemented, false);
  assert.equal(state.life.push.email.enabled, false);
  assert.equal(state.life.push.email.address, 'unit@example.com');
  assert.equal(state.life.push.webhook.implemented, false);
  assert.equal(state.life.push.webhook.enabled, false);
  assert.match(state.life.push.webhook.url, /^https:\/\/example\.com\/hook\/?$/);
  assert.deepEqual(state.life.pushCapabilities, { localPage: true, browserNotification: true, email: false, webhook: false });
  assert.equal(host.companion.config.x.enabled, true);
  assert.equal(host.companion.config.x.dailyBudgetUsd, 2);
  assert.equal(host.companion.config.x.ownedReadsOnly, false);
  const envText = readFileSync(envPath, 'utf8');
  for (const value of Object.values(credentials)) assert.ok(envText.includes(value));
  assert.equal(readLocalEnvironment(envPath).values.X_DAILY_BUDGET_USD, '2');
  if (process.platform !== 'win32') assert.equal(statSync(envPath).mode & 0o777, 0o600);
  const stateText = readFileSync(join(dir, 'state', 'host', 'state.json'), 'utf8');
  for (const value of Object.values(credentials)) {
    assert.ok(!stateText.includes(value), 'state must not contain credential values');
    assert.ok(!JSON.stringify(state).includes(value), 'snapshot must not contain credential values');
  }
  await host.updateSettings({ push: { browserNotification: false } });
  await assert.rejects(
    () => host.updateSettings({ push: { browserNotification: true } }),
    /explicitly/,
  );
  await assert.rejects(
    () => host.updateSettings({ push: { email: { enabled: true } } }),
    /not implemented/,
  );
  await assert.rejects(
    () => host.updateSettings({ push: { webhook: { enabled: true } } }),
    /not implemented/,
  );
  await assert.rejects(
    () => host.updateSettings({ proactiveFrequency: 'off' }),
    /節制、標準或積極/,
  );
  await assert.rejects(
    () => host.updateSettings({ credentials: { unknownCredential: 'u-bad-1' } }),
    /不支援的憑據欄位/,
  );
  await assert.rejects(
    () => host.updateSettings({ credentials: { youtubeApiKey: 'has space' } }),
    /不能包含空白/,
  );
  await assert.rejects(
    () => host.updateSettings({ platforms: { xTrackedAccounts: ['not-a-number'] } }),
    /數字帳號 ID/,
  );
  await assert.rejects(
    () => host.updateSettings({ platforms: { xDailyBudgetUsd: -1 } }),
    /0 到 100000/,
  );
  await host.updateSettings({ platforms: { xDailyBudgetUsd: 0 } });
  assert.equal(host.companion.config.x.enabled, false);
  assert.equal(readLocalEnvironment(envPath).values.X_DAILY_BUDGET_USD, '0');
});
test('stage-2 life loop persists across restarts and a sleeping host neither fetches nor posts', async (t) => {
  let now = new Date(2026, 11, 15, 10, 17);
  let platformCalls = 0;
  const fetchImpl = async (url) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'www.googleapis.com' || parsed.hostname === 'api.x.com') {
      platformCalls += 1;
      return response({ items: [], data: [] });
    }
    return failure(429);
  };
  const { host, dir, envPath, personaPath } = makeHost(t, { fetchImpl, now: () => now, random: () => 0.5 });
  await host.updateSettings({
    credentials: { youtubeApiKey: 'u-yt-1' },
    platforms: { youtubeKeywords: ['熊貓'] },
    proactiveFrequency: 'standard',
    taste: { likedKeywords: ['熊貓', '竹子', '動畫'] },
    life: { wake: { skipChance: 0 } },
  }, { now });
  const tick = await host.tickLife({ now, random: () => 0 });
  assert.equal(tick.woke, true);
  assert.ok(platformCalls >= 1);
  assert.ok(host.snapshot().stats.wakesLife >= 1);
  host.close();
  const reopened = new LocalCompanionHost({
    root: dir, stateDir: join(dir, 'state'), envPath, personaPath,
    examplePersonaPath: join(dir, 'missing-example.json'),
    fetchImpl, now: () => now, random: () => 0.5, proactiveIntervalMs: 0, requestChance: 0,
  });
  const persisted = reopened.snapshot();
  assert.equal(persisted.settings.proactiveFrequency, 'standard');
  assert.equal(persisted.life.proactiveFrequency, 'standard');
  assert.ok(persisted.life.taste.likedKeywords.includes('熊貓'));
  assert.ok(persisted.stats.wakesLife >= 1);
  const sleep = await reopened.chat('嗨', { now });
  assert.equal(sleep.sleeping, true);
  assert.equal(sleep.state.sleep.reason, 'quota');
  const callsBefore = platformCalls;
  const messagesBefore = reopened.snapshot().messages.length;
  const draftsBefore = reopened.snapshot().write.pendingDrafts.length;
  const asleep = await reopened.tickLife({ now, random: () => 0.05 });
  assert.equal(asleep.sleeping, true);
  assert.equal(platformCalls, callsBefore);
  assert.equal(reopened.snapshot().messages.length, messagesBefore);
  assert.equal(reopened.snapshot().write.pendingDrafts.length, draftsBefore);
  reopened.close();
});
test('stage-2 wake fetches platforms, shares locally, records the windowsill, keeps pending drafts, and never resends unknown writes', async (t) => {
  const now = new Date(2026, 11, 15, 10, 17);
  let failTweet = false;
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    const method = options.method ?? 'GET';
    calls.push({ host: parsed.hostname, path: parsed.pathname, method, body: options.body ?? null });
    if (parsed.hostname === 'www.googleapis.com' && parsed.pathname.endsWith('/search')) {
      return response({
        items: [{
          id: { videoId: 'ytvid12345' },
          snippet: {
            title: '熊貓 竹子 動畫 新片', description: '可愛的影片',
            publishedAt: '2026-12-15T09:50:00Z', channelTitle: '熊貓台',
          },
        }],
      });
    }
    if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/users/456/tweets') {
      return response({ data: [{ id: '555', text: '熊貓 竹子 動畫 第一則', created_at: '2026-12-15T09:55:00Z', author_id: '456' }] });
    }
    if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/users/789/tweets') {
      return response({ data: [{ id: '666', text: '熊貓 竹子 動畫 第二則', created_at: '2026-12-15T09:56:00Z', author_id: '789' }] });
    }
    if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/tweets' && method === 'POST') {
      if (failTweet) return response({ errors: [{ detail: 'server error' }] }, 500);
      return response({ data: { id: '777' } });
    }
    return failure(429);
  };
  const { host } = makeHost(t, { fetchImpl, now: () => now, random: () => 0.5 });
  await host.updateSettings({
    credentials: { youtubeApiKey: 'u-yt-1', xBearerToken: 'u-x-1' },
    platforms: {
      youtubeKeywords: ['熊貓'], xTrackedAccounts: ['456', '789'], xKeywords: [], xDailyBudgetUsd: 5,
    },
    taste: { likedKeywords: ['熊貓', '竹子', '動畫'] },
    writeMode: 'pending',
    life: { wake: { skipChance: 0 }, share: { topicCooldownDays: 0 } },
  }, { now });
  const result = await host.tickLife({ now, random: () => 0 });
  assert.equal(result.woke, true);
  assert.match(result.organized, /整理：/);
  assert.ok(result.items >= 3);
  assert.ok(result.decisions >= 3);
  const snapshot = host.snapshot();
  const shares = snapshot.messages.filter((message) => message.kind === 'life-share');
  assert.ok(shares.length >= 2);
  assert.ok(shares.some((message) => message.text.includes('https://www.youtube.com/watch?v=ytvid12345')));
  assert.ok(shares.some((message) => message.text.includes('https://x.com/i/status/555')));
  assert.ok(snapshot.lastPush);
  assert.ok(['share', 'wake-check-in'].includes(snapshot.lastPush.kind));
  assert.equal(snapshot.write.pendingDrafts.length, 2);
  for (const draft of snapshot.write.pendingDrafts) {
    assert.equal(draft.platform, 'x');
    assert.ok(draft.title.includes('熊貓'));
    assert.ok(draft.whyShare && draft.whyShare.length > 0);
    assert.equal(draft.status, 'pending');
  }
  const seen = snapshot.windowsill.today.seen;
  assert.ok(seen.some((entry) => entry.platform === 'youtube' && entry.limited === true && entry.limitedReason === 'captions-unavailable'));
  assert.ok(seen.some((entry) => entry.platform === 'x' && entry.url === 'https://x.com/i/status/555'));
  const [firstDraft, secondDraft] = snapshot.write.pendingDrafts;
  failTweet = true;
  const unknown = await host.confirmDraft(firstDraft.id, { now });
  assert.equal(unknown.record.status, 'unknown');
  assert.equal(host.snapshot().write.unknownDrafts.length, 1);
  assert.equal(host.snapshot().write.pendingDrafts.length, 1);
  const tweetCalls = () => calls.filter((call) => call.path === '/2/tweets' && call.method === 'POST').length;
  assert.equal(tweetCalls(), 1);
  await assert.rejects(() => host.confirmDraft(firstDraft.id, { now }), /unknown/);
  assert.equal(tweetCalls(), 1);
  const discarded = host.discardDraft(secondDraft.id, { now });
  assert.equal(discarded.record.status, 'discarded');
  assert.equal(host.snapshot().write.pendingDrafts.length, 0);
  const resolved = host.resolveUnknownDraft(firstDraft.id, { resolution: 'failed' });
  assert.equal(resolved.record.status, 'failed');
  assert.equal(host.snapshot().write.unknownDrafts.length, 0);
  assert.equal(tweetCalls(), 1);
});
test('stage-2 windowsill tracks appointments and bedtime diary without platform posting, and recall can be switched', async (t) => {
  let now = new Date(2026, 11, 15, 10, 20);
  const { host } = makeHost(t, { now: () => now, random: () => 0.05 });
  const dateKey = '2026-12-15';
  assert.throws(
    () => host.scheduleAppointment({ at: new Date(2026, 11, 15, 10, 30).toISOString(), activity: 'post', now }),
    /activity/,
  );
  const diaryAppointment = host.scheduleAppointment({
    at: new Date(2026, 11, 15, 10, 30).toISOString(), activity: 'diary', note: '記得寫下今天', now,
  });
  assert.equal(diaryAppointment.appointment.status, 'pending');
  now = new Date(2026, 11, 15, 10, 30);
  const firstTick = await host.tickLife({ now, random: () => 0.05 });
  assert.equal(firstTick.woke, false);
  let day = host.windowsillDay(dateKey).day;
  assert.equal(day.appointments[0].status, 'done');
  assert.ok(day.diary.text.includes('記得寫下今天'));
  const browseAppointment = host.scheduleAppointment({
    at: new Date(2026, 11, 15, 10, 45).toISOString(), activity: 'browse', note: '看看窗台', now,
  });
  assert.equal(browseAppointment.appointment.status, 'pending');
  now = new Date(2026, 11, 15, 10, 45);
  await host.tickLife({ now, random: () => 0.05 });
  day = host.windowsillDay(dateKey).day;
  assert.ok(day.appointments.some((entry) => entry.status === 'done'));
  const snapshot = host.snapshot();
  assert.ok(snapshot.messages.some((message) => message.kind === 'proactive-appointment-due'));
  assert.equal(snapshot.lastPush.kind, 'appointment-due');
  assert.equal(snapshot.write.pendingDrafts.length, 0);
  const recall = host.setRecallEnabled('diary', false);
  assert.equal(recall.state.life.recallEnabled.diary, false);
  assert.equal(host.snapshot().life.recallEnabled.diary, false);
  assert.throws(() => host.setRecallEnabled('unknown', true), /type/);
  now = new Date(2026, 11, 15, 23, 5);
  const bedtime = await host.bedtime({ now });
  assert.equal(bedtime.state.life.sleeping.sleeping, true);
  day = host.windowsillDay(dateKey).day;
  assert.ok(day.diary.text.includes('睡前日記'));
  assert.ok(host.windowsillDay(dateKey).days.includes(dateKey));
});
test('stage-2 local host HTTP endpoints require the token and the page shows disclosure, one-click disable, windowsill, and unimplemented push fields', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ucp-local-host-'));
  let server;
  t.after(async () => {
    try { await server?.close(); } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  server = await startLocalHost({
    root: dir, stateDir: join(dir, 'state'), envPath: join(dir, '.env'),
    personaPath: join(dir, 'missing-persona.json'),
    examplePersonaPath: join(dir, 'missing-example.json'),
    fetchImpl: async () => localOk('本機回覆。'), proactiveIntervalMs: 0, requestChance: 0,
  });
  const base = `http://127.0.0.1:${server.port}`;
  const token = server.host.token;
  const auth = { 'x-ucp-token': token, 'content-type': 'application/json' };
  const html = await (await fetch(`${base}/`)).text();
  for (const phrase of [
    '平台寫入告知', '一鍵關閉平台寫入', '窗台足跡', '生活閉環', '未實作', '節制', '標準', '積極',
    '個人 Facebook／Instagram 帳號不支援',
    '來源：', '按讚／靜音／封鎖名單 $0.001', '清單（List）讀取 $0.005',
    '文字含連結約 $0.200', '發文或回覆一般約 $0.015',
    '聊天時召回短期記憶', '聊天時召回長期記憶', '聊天時召回日記',
  ]) {
    assert.ok(html.includes(phrase), phrase);
  }
  assert.ok(html.includes("$('enable-confirm').checked = false"));
  assert.ok(html.includes("$('enable-writes').disabled = true"));
  assert.ok(html.includes('https://developers.google.com/youtube/v3/getting-started'));
  assert.ok(html.includes('https://console.x.com'));
  assert.ok(html.includes('https://developers.facebook.com/apps'));
  assertOfficialLinksOnly(html);
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1];
  assert.ok(script);
  assert.doesNotThrow(() => new Function(script));
  assert.ok(html.includes('id="windowsill-quiet-hours"'));
  assert.ok(script.includes('function syncQuietHoursFields(data, { saved = false, poll = false, chat = false } = {})'));
  assert.ok(script.includes('quietFieldDirty'));
  assert.ok(script.includes("addEventListener('input'"));
  assert.ok(script.includes('document.activeElement === input'));
  assert.ok(script.includes('function renderQuietHoursHint(quietHours)'));
  assert.ok(script.includes('const overnight = String(start) > String(end);'));
  assert.ok(script.includes('renderQuietHoursHint(payload && payload.quietHours)'));
  assert.ok(script.includes('syncQuietHoursFields(data, { saved, poll, chat });'));
  const page = await runPageScript(script, quietPageState('22:30', '07:30'));
  const startField = page.document.getElementById('life-proactive-quiet-start');
  const endField = page.document.getElementById('life-proactive-quiet-end');
  const quietHint = page.document.getElementById('windowsill-quiet-hours');
  assert.equal(startField.value, '22:30');
  assert.equal(endField.value, '07:30');
  assert.equal(quietHint.textContent, '目前安靜時段：22:30–隔天07:30（時區：Asia/Taipei）');
  page.page.syncQuietHoursFields(quietPageState('21:00', '06:00'));
  assert.equal(startField.value, '21:00');
  assert.equal(endField.value, '06:00');
  page.page.syncQuietHoursFields(quietPageState('22:30', '07:30'));
  assert.equal(startField.value, '22:30');
  assert.equal(endField.value, '07:30');
  startField.value = '23:00';
  startField.dispatch('input');
  page.document.activeElement = endField;
  assert.equal(page.page.quietFieldDirty.has('life-proactive-quiet-start'), true);
  page.page.syncQuietHoursFields(quietPageState('22:30', '07:30'));
  assert.equal(startField.value, '23:00');
  assert.equal(endField.value, '07:30');
  page.page.renderState(quietPageState('23:00', '06:30'), { sync: true, saved: true });
  assert.equal(startField.value, '23:00');
  assert.equal(endField.value, '06:30');
  assert.equal(page.page.quietFieldDirty.size, 0);
  page.document.activeElement = null;
  page.page.syncQuietHoursFields(quietPageState('22:30', '07:30'));
  assert.equal(startField.value, '22:30');
  assert.equal(endField.value, '07:30');
  page.page.renderQuietHoursHint({ start: '09:00', end: '17:00', timezone: 'Asia/Taipei' });
  assert.equal(quietHint.textContent, '目前安靜時段：09:00–17:00（時區：Asia/Taipei）');
  for (const [method, path, body] of [
    ['GET', '/api/windowsill', null],
    ['POST', '/api/write-control', { action: 'one-click-disable' }],
    ['POST', '/api/drafts/confirm', { id: 'write-missing' }],
    ['POST', '/api/appointments', { at: new Date().toISOString(), activity: 'diary' }],
  ]) {
    const res = await fetch(`${base}${path}`, {
      method, headers: { 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    assert.equal(res.status, 403, path);
  }
  const windowsill = await fetch(`${base}/api/windowsill`, { headers: { 'x-ucp-token': token } });
  assert.equal(windowsill.status, 200);
  const windowsillBody = await windowsill.json();
  assert.ok(windowsillBody.day);
  assert.ok(Array.isArray(windowsillBody.days));
  assert.deepEqual(windowsillBody.quietHours, {
    start: '22:30',
    end: '07:30',
    timezone: windowsillBody.quietHours.timezone,
  });
  const quietUpdate = await fetch(`${base}/api/chat`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ text: '安靜時段改成 23:00 到 07:00' }),
  });
  assert.equal(quietUpdate.status, 200);
  assert.equal((await quietUpdate.json()).state.settings.life.proactive.quietStart, '23:00');
  const windowsillUpdated = await fetch(`${base}/api/windowsill`, { headers: { 'x-ucp-token': token } });
  assert.equal(windowsillUpdated.status, 200);
  assert.deepEqual((await windowsillUpdated.json()).quietHours, {
    start: '23:00',
    end: '07:00',
    timezone: windowsillBody.quietHours.timezone,
  });
  const disable = await fetch(`${base}/api/write-control`, {
    method: 'POST', headers: auth, body: JSON.stringify({ action: 'one-click-disable' }),
  });
  assert.equal(disable.status, 200);
  assert.equal((await disable.json()).state.write.policy.enabled, false);
  const enableWithoutNotice = await fetch(`${base}/api/write-control`, {
    method: 'POST', headers: auth, body: JSON.stringify({ action: 'enable' }),
  });
  assert.equal(enableWithoutNotice.status, 400);
  const enable = await fetch(`${base}/api/write-control`, {
    method: 'POST', headers: auth, body: JSON.stringify({ action: 'enable', confirmNotice: true }),
  });
  assert.equal(enable.status, 200);
  assert.equal((await enable.json()).state.write.policy.enabled, true);
  const appointment = await fetch(`${base}/api/appointments`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ at: new Date(Date.now() + 3600_000).toISOString(), activity: 'diary', note: 'http 測試' }),
  });
  assert.equal(appointment.status, 200);
  const badAppointment = await fetch(`${base}/api/appointments`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ at: new Date().toISOString(), activity: 'post' }),
  });
  assert.equal(badAppointment.status, 400);
  const recall = await fetch(`${base}/api/memory-recall`, {
    method: 'POST', headers: auth, body: JSON.stringify({ type: 'diary', enabled: false }),
  });
  assert.equal(recall.status, 200);
  assert.equal((await recall.json()).state.life.recallEnabled.diary, false);
  const bedtime = await fetch(`${base}/api/bedtime`, { method: 'POST', headers: auth });
  assert.equal(bedtime.status, 200);
  assert.equal((await bedtime.json()).state.life.sleeping.sleeping, true);
  const tick = await fetch(`${base}/api/life/tick`, {
    method: 'POST', headers: auth, body: JSON.stringify({ now: new Date().toISOString() }),
  });
  assert.equal(tick.status, 200);
  const tickBody = await tick.json();
  assert.ok(tickBody.summary);
  assert.ok(tickBody.state);
  const badDraft = await fetch(`${base}/api/drafts/confirm`, {
    method: 'POST', headers: auth, body: JSON.stringify({ id: 'write-missing' }),
  });
  assert.equal(badDraft.status, 400);
});
test('B1 host persists a rotated X refresh token in .env privately and reuses it after restart', async (t) => {
  let current = new Date(2026, 11, 15, 10, 17);
  const tokenRequests = [];
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/oauth2/token'
        && (options.method ?? 'GET') === 'POST') {
      tokenRequests.push({
        body: new URLSearchParams(options.body ?? ''),
        auth: options.headers?.authorization ?? null,
      });
      return response({
        access_token: `u-at-${tokenRequests.length}`,
        token_type: 'Bearer',
        expires_in: 7200,
        refresh_token: `u-rf-${tokenRequests.length + 1}`,
      });
    }
    if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/users/456/tweets') {
      return response({ data: [] });
    }
    return failure(429);
  };
  const first = makeHost(t, { fetchImpl, now: () => current, random: () => 0 });
  await first.host.updateSettings({
    credentials: { xClientId: 'u-cid-1', xClientSecret: 'u-csec-1', xRefreshToken: 'u-rf-1' },
    platforms: { xDailyBudgetUsd: 5, xTrackedAccounts: ['456'] },
    life: { wake: { skipChance: 0 } },
  }, { now: current });
  const ticked = await first.host.tickLife({ now: current, random: () => 0 });
  assert.equal(ticked.woke, true);
  assert.equal(tokenRequests.length, 1);
  assert.equal(tokenRequests[0].body.get('grant_type'), 'refresh_token');
  assert.equal(tokenRequests[0].body.get('refresh_token'), 'u-rf-1');
  const basic = Buffer.from(String(tokenRequests[0].auth).replace(/^Basic /, ''), 'base64').toString('utf8');
  assert.equal(basic, 'u-cid-1:u-csec-1');
  const envValues = readLocalEnvironment(first.envPath).values;
  assert.equal(envValues.X_REFRESH_TOKEN, 'u-rf-2');
  assert.equal(envValues.X_DAILY_BUDGET_USD, '5');
  if (process.platform !== 'win32') assert.equal(statSync(first.envPath).mode & 0o777, 0o600);
  const stateText = readFileSync(join(first.dir, 'state', 'host', 'state.json'), 'utf8');
  const snapshotText = JSON.stringify(first.host.snapshot());
  for (const secret of ['u-rf-1', 'u-rf-2', 'u-csec-1', 'u-at-1']) {
    assert.ok(!stateText.includes(secret), `${secret} leaked into state`);
    assert.ok(!snapshotText.includes(secret), `${secret} leaked into snapshot`);
  }
  first.host.close();

  current = new Date(2026, 11, 16, 10, 17);
  const reopened = new LocalCompanionHost({
    root: first.dir,
    stateDir: join(first.dir, 'state'),
    envPath: first.envPath,
    personaPath: first.personaPath,
    examplePersonaPath: join(first.dir, 'missing-example.json'),
    fetchImpl,
    now: () => current,
    random: () => 0,
    proactiveIntervalMs: 0,
    requestChance: 0,
  });
  const tickedAgain = await reopened.tickLife({ now: current, random: () => 0 });
  assert.equal(tickedAgain.woke, true);
  assert.equal(tokenRequests.length, 2);
  assert.equal(tokenRequests[1].body.get('refresh_token'), 'u-rf-2');
  assert.equal(readLocalEnvironment(first.envPath).values.X_REFRESH_TOKEN, 'u-rf-3');
  assert.ok(!readFileSync(join(first.dir, 'state', 'host', 'state.json'), 'utf8').includes('u-rf-2'));
  reopened.close();
});

test('B2 a sleeping host refuses draft confirmation and sends nothing', async (t) => {
  let tweetCalls = 0;
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/tweets' && options.method === 'POST') {
      tweetCalls += 1;
      return response({ data: { id: '900' } });
    }
    return failure(429);
  };
  const now = new Date(2026, 11, 15, 10, 17);
  const { host } = makeHost(t, { fetchImpl, now: () => now });
  await host.updateSettings({
    credentials: { xBearerToken: 'u-x-1' },
    platforms: { xDailyBudgetUsd: 5 },
  }, { now });
  const draft = await host.companion.writes.submit(
    { platform: 'x', action: 'post', text: '睡眠中不送出' }, { mode: 'pending' });
  assert.equal(draft.status, 'pending');
  assert.equal(host.snapshot().write.pendingDrafts.length, 1);
  const slept = await host.chat('晚安', { now: new Date(now.getTime() + 60_000) });
  assert.equal(slept.sleeping, true);
  await assert.rejects(
    () => host.confirmDraft(draft.id, { now: new Date(now.getTime() + 120_000) }),
    /睡覺/,
  );
  assert.equal(tweetCalls, 0);
  assert.equal(host.snapshot().write.pendingDrafts.length, 1);
  host.close();
});

test('V1 wake reads YouTube comments within limits and stops on quota errors', async (t) => {
  const now = new Date(2026, 11, 15, 10, 17);
  const commentCalls = [];
  let quotaHost = false;
  const fetchImpl = async (url) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'www.googleapis.com' && parsed.pathname.endsWith('/search')) {
      return response({
        items: [
          {
            id: { videoId: 'yt-comment-1' },
            snippet: {
              title: '熊貓 新片', description: '可愛的影片',
              publishedAt: '2026-12-15T09:50:00Z', channelTitle: '熊貓台',
            },
          },
          {
            id: { videoId: 'yt-comment-2' },
            snippet: {
              title: '熊貓 另一片', description: '可愛的影片',
              publishedAt: '2026-12-15T09:51:00Z', channelTitle: '熊貓台',
            },
          },
        ],
      });
    }
    if (parsed.hostname === 'www.googleapis.com' && parsed.pathname.endsWith('/commentThreads')) {
      commentCalls.push({
        videoId: parsed.searchParams.get('videoId'),
        maxResults: parsed.searchParams.get('maxResults'),
      });
      if (quotaHost) return failure(429);
      return response({
        items: [{ snippet: { topLevelComment: { snippet: { textDisplay: '竹子 好可愛' } } } }],
      });
    }
    return failure(429);
  };
  const first = makeHost(t, { fetchImpl, now: () => now, random: () => 0 });
  await first.host.updateSettings({
    credentials: { youtubeApiKey: 'u-yt-1' },
    platforms: { youtubeKeywords: ['熊貓'] },
    taste: { likedKeywords: ['竹子'] },
    life: {
      wake: { skipChance: 0 },
      share: { threshold: 20, recordThreshold: 0, topicCooldownDays: 0 },
      writes: { dailyPlatformPostLimit: 0 },
      fetch: { youtube: { commentsPerVideoMax: 2, maxVideosWithComments: 1 } },
    },
  }, { now });
  const result = await first.host.tickLife({ now, random: () => 0 });
  assert.equal(result.woke, true);
  assert.equal(commentCalls.length, 1);
  assert.equal(commentCalls[0].videoId, 'yt-comment-1');
  assert.equal(commentCalls[0].maxResults, '2');
  const snapshot = first.host.snapshot();
  const shared = snapshot.windowsill.today.seen.find((entry) =>
    entry.platform === 'youtube' && entry.url?.includes('yt-comment-1'));
  assert.ok(shared);
  assert.match(shared.whyShare, /符合喜歡的關鍵字：竹子/);
  assert.match(shared.whyShare, /字幕未取得/);
  const shareMessages = snapshot.messages.filter((message) => message.kind === 'life-share');
  assert.ok(shareMessages.some((message) => message.text.includes('yt-comment-1')));
  assert.ok(!shareMessages.some((message) => message.text.includes('yt-comment-2')));
  first.host.close();

  quotaHost = true;
  commentCalls.length = 0;
  const second = makeHost(t, { fetchImpl, now: () => now, random: () => 0 });
  await second.host.updateSettings({
    credentials: { youtubeApiKey: 'u-yt-1' },
    platforms: { youtubeKeywords: ['熊貓'] },
    taste: { likedKeywords: ['竹子'] },
    life: {
      wake: { skipChance: 0 },
      fetch: { youtube: { commentsPerVideoMax: 2, maxVideosWithComments: 2 } },
    },
  }, { now });
  const secondResult = await second.host.tickLife({ now, random: () => 0 });
  assert.equal(secondResult.woke, true);
  assert.equal(commentCalls.length, 1, 'a comment quota failure stops further comment reads');
  second.host.close();
});

test('V2 share and post outcomes reach life memory and diary, while unknown outcomes are not recorded as sent', async (t) => {
  const now = new Date(2026, 11, 15, 10, 17);
  let tweetMode = 'ok';
  let tweetCalls = 0;
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    const method = options.method ?? 'GET';
    if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/users/456/tweets') {
      return response({
        data: [
          {
            id: '555', text: '熊貓 竹子 第一則', created_at: '2026-12-15T09:55:00Z', author_id: '456',
          },
          {
            id: '556', text: '熊貓 竹子 第二則', created_at: '2026-12-15T09:56:00Z', author_id: '456',
          },
        ],
      });
    }
    if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/tweets' && method === 'POST') {
      tweetCalls += 1;
      if (tweetMode === 'fail') return response({ errors: [{ detail: 'server error' }] }, 500);
      return response({ data: { id: '777' } });
    }
    return failure(429);
  };
  const { host, dir } = makeHost(t, { fetchImpl, now: () => now, random: () => 0 });
  await host.updateSettings({
    credentials: { xBearerToken: 'u-x-1' },
    platforms: { xTrackedAccounts: ['456'], xDailyBudgetUsd: 5 },
    taste: { likedKeywords: ['熊貓'] },
    writeMode: 'pending',
    life: {
      wake: { skipChance: 0 },
      share: { threshold: 20, recordThreshold: 0, topicCooldownDays: 0 },
      writes: { dailyPlatformPostLimit: 1, dailyTotalPostLimit: 2 },
    },
  }, { now });
  const tick = await host.tickLife({ now, random: () => 0 });
  assert.equal(tick.woke, true);
  const afterTick = host.snapshot();
  assert.equal(afterTick.write.pendingDrafts.length, 1);
  const tickMemory = readHostState(dir).lifeLoop.memory.entries;
  assert.ok(tickMemory.shortTerm.some((entry) => entry.text.startsWith('分享：')));
  assert.ok(tickMemory.shortTerm.some((entry) => entry.text.startsWith('發文（待確認）：')));
  assert.ok(tickMemory.diary.some((entry) => entry.text.includes('分享了一則x內容')));
  assert.ok(tickMemory.diary.some((entry) => entry.text.includes('在 x 發文（待確認）')));

  const draftId = afterTick.write.pendingDrafts[0].id;
  const confirmed = await host.confirmDraft(draftId, { now });
  assert.equal(confirmed.record.status, 'sent');
  assert.equal(tweetCalls, 1);
  const sentMemory = readHostState(dir).lifeLoop.memory.entries;
  assert.ok(sentMemory.shortTerm.some((entry) => entry.text.startsWith('發文（已送出）：')));
  assert.ok(sentMemory.diary.some((entry) => entry.text.includes('在 x 發文（已送出）')));

  const extra = await host.companion.writes.submit(
    { platform: 'x', action: 'post', text: '不會送出' }, { mode: 'pending' });
  tweetMode = 'fail';
  const unknown = await host.confirmDraft(extra.id, { now });
  assert.equal(unknown.record.status, 'unknown');
  const finalMemory = readHostState(dir).lifeLoop.memory.entries;
  assert.ok(!finalMemory.shortTerm.some((entry) => entry.text.includes('不會送出')));
  assert.ok(!finalMemory.diary.some((entry) => entry.text.includes('不會送出')));
  host.close();
});

test('V3 chat feedback on lastShare updates taste and preferences for dislike and like', async (t) => {
  const now = new Date(2026, 11, 15, 10, 17);
  const makeShareHost = async (item) => {
    const fetchImpl = async (url) => {
      const parsed = new URL(String(url));
      if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/users/456/tweets') {
        return response({
          data: [{
            id: item.id, text: item.text,
            created_at: '2026-12-15T09:55:00Z', author_id: '456',
          }],
        });
      }
      if (parsed.hostname === '127.0.0.1') return localOk('好。');
      return failure(429);
    };
    const made = makeHost(t, { fetchImpl, now: () => now, random: () => 0 });
    await made.host.updateSettings({
      credentials: { xBearerToken: 'u-x-1' },
      platforms: { xTrackedAccounts: ['456'], xDailyBudgetUsd: 5 },
      taste: { likedKeywords: ['熊貓'] },
      life: {
        wake: { skipChance: 0 },
        share: { threshold: 20, recordThreshold: 0, topicCooldownDays: 0 },
        writes: { dailyPlatformPostLimit: 0, dailyTotalPostLimit: 0 },
      },
    }, { now });
    const tick = await made.host.tickLife({ now, random: () => 0 });
    assert.equal(tick.woke, true);
    assert.ok(made.host.snapshot().life.lastShare);
    return made;
  };

  const disliked = await makeShareHost({ id: '555', text: '熊貓 竹子 第一則' });
  const dislikeReply = await disliked.host.chat('不喜歡這則', { now: new Date(now.getTime() + 60_000) });
  assert.equal(dislikeReply.state.life.lastShare, null);
  const dislikeState = readHostState(disliked.dir).lifeLoop;
  assert.ok(dislikeState.taste.topicScores['熊貓'] < 0);
  assert.ok(dislikeState.memory.entries.longTerm.some((entry) =>
    entry.text === '不喜歡：熊貓 竹子 第一則'));
  assert.ok(dislikeState.interacted.includes('x:555'));
  disliked.host.close();

  const liked = await makeShareHost({ id: '556', text: '熊貓 第二則' });
  const likeReply = await liked.host.chat('喜歡這則', { now: new Date(now.getTime() + 60_000) });
  assert.equal(likeReply.state.life.lastShare, null);
  const likeState = readHostState(liked.dir).lifeLoop;
  assert.ok(likeState.taste.topicScores['熊貓'] > 0);
  assert.ok(likeState.memory.entries.longTerm.some((entry) =>
    entry.text === '喜歡：熊貓 第二則'));
  assert.ok(likeState.interacted.includes('x:556'));
  liked.host.close();
  const neutral = await makeShareHost({ id: '557', text: '熊貓 第三則' });
  const neutralReply = await neutral.host.chat('今天出門走走', { now: new Date(now.getTime() + 60_000) });
  assert.ok(neutralReply.state.life.lastShare);
  const neutralState = readHostState(neutral.dir).lifeLoop;
  assert.equal(neutralState.interacted.includes('x:557'), false);
  assert.ok(!(neutralState.taste.topicScores['熊貓'] > 0));
  assert.ok(!(neutralState.taste.topicScores['熊貓'] < 0));
  assert.ok(!neutralState.memory.entries.longTerm.some((entry) =>
    entry.text.includes('557') || entry.text.includes('不喜歡') || entry.text.includes('喜歡：')));
  neutral.host.close();
});

test('V4 same-wake posts respect the topic cooldown and create only one post', async (t) => {
  const now = new Date(2026, 11, 15, 10, 17);
  const fetchImpl = async (url) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/users/456/tweets') {
      return response({
        data: [
          { id: '555', text: '熊貓 竹子 第一則', created_at: '2026-12-15T09:55:00Z', author_id: '456' },
          { id: '556', text: '熊貓 竹子 第二則', created_at: '2026-12-15T09:56:00Z', author_id: '456' },
        ],
      });
    }
    return failure(429);
  };
  const { host } = makeHost(t, { fetchImpl, now: () => now, random: () => 0 });
  await host.updateSettings({
    credentials: { xBearerToken: 'u-x-1' },
    platforms: { xTrackedAccounts: ['456'], xDailyBudgetUsd: 5 },
    taste: { likedKeywords: ['熊貓'] },
    writeMode: 'pending',
    life: { wake: { skipChance: 0 }, share: { threshold: 20, recordThreshold: 0 } },
  }, { now });
  const tick = await host.tickLife({ now, random: () => 0 });
  assert.equal(tick.woke, true);
  assert.equal(tick.decisions, 2);
  const snapshot = host.snapshot();
  assert.equal(snapshot.write.pendingDrafts.length, 1);
  assert.equal(snapshot.messages.filter((message) => message.kind === 'life-share').length, 1);
  host.close();
});

test('V5 chat recalls enabled memory, summarizes preferences into longTerm, and respects recall switches', async (t) => {
  let current = new Date(2026, 11, 15, 10, 0);
  const modelBodies = [];
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === '127.0.0.1') {
      const body = typeof options.body === 'string'
        ? options.body : Buffer.from(options.body ?? '').toString('utf8');
      modelBodies.push(body);
      return localOk('好。');
    }
    return failure(429);
  };
  const { host, dir } = makeHost(t, { fetchImpl, now: () => current });
  await host.chat('我喜歡鋼琴', { now: current });
  let memory = readHostState(dir).lifeLoop.memory.entries;
  assert.ok(memory.longTerm.some((entry) => entry.text === '喜歡：鋼琴'));

  current = new Date(2026, 11, 15, 10, 1);
  await host.chat('還記得嗎', { now: current });
  assert.ok(modelBodies.at(-1).includes('以下是記得的片段'));
  assert.ok(modelBodies.at(-1).includes('喜歡：鋼琴'));

  host.setRecallEnabled('longTerm', false);
  current = new Date(2026, 11, 15, 10, 2);
  await host.chat('再說一次', { now: current });
  assert.ok(!modelBodies.at(-1).includes('喜歡：鋼琴'));

  current = new Date(2026, 11, 15, 23, 5);
  await host.tickLife({ now: current, random: () => 0.05 });
  memory = readHostState(dir).lifeLoop.memory.entries;
  assert.ok(memory.diary.some((entry) => entry.text.includes('今天看到')));
  current = new Date(2026, 11, 15, 23, 6);
  await host.chat('日記提到什麼', { now: current });
  assert.ok(modelBodies.at(-1).includes('今天看到'));

  host.setRecallEnabled('diary', false);
  current = new Date(2026, 11, 15, 23, 7);
  await host.chat('還有嗎', { now: current });
  assert.ok(!modelBodies.at(-1).includes('今天看到'));
  host.close();
});

test('V6 a skipped wake window does not fetch and a waking tick records organize', async (t) => {
  const now = new Date(2026, 11, 15, 10, 17);
  let platformCalls = 0;
  const fetchImpl = async (url) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'www.googleapis.com') {
      platformCalls += 1;
      return response({ items: [] });
    }
    return failure(429);
  };
  const skipped = makeHost(t, { fetchImpl, now: () => now, random: () => 0 });
  await skipped.host.updateSettings({
    credentials: { youtubeApiKey: 'u-yt-1' },
    platforms: { youtubeKeywords: ['熊貓'] },
    life: { wake: { skipChance: 1 } },
  }, { now });
  const first = await skipped.host.tickLife({ now, random: () => 0 });
  const second = await skipped.host.tickLife({ now, random: () => 0 });
  assert.equal(first.woke, false);
  assert.equal(first.wakeReason, 'skipped-window');
  assert.equal(second.woke, false);
  assert.equal(second.wakeReason, 'skipped-window');
  assert.equal(platformCalls, 0);
  const plans = readHostState(skipped.dir).lifeLoop.wakePlans;
  assert.ok(Object.values(plans).some((plan) => plan.skipped === true));
  skipped.host.close();

  const organized = makeHost(t, { fetchImpl: async () => failure(429), now: () => now, random: () => 0 });
  await organized.host.updateSettings({ life: { wake: { skipChance: 0 } } }, { now });
  const woke = await organized.host.tickLife({ now, random: () => 0 });
  assert.equal(woke.woke, true);
  assert.match(woke.organized, /整理：/);
  const state = readHostState(organized.dir);
  assert.ok(state.lifeLoop.memory.entries.shortTerm.some((entry) => entry.text.startsWith('整理：')));
  const day = organized.host.windowsillDay('2026-12-15').day;
  assert.ok(day.appointments.some((entry) => entry.activity === 'diary' && entry.status === 'pending'));
  organized.host.close();
});

test('V7 updateSettings accepts partial life overrides for every section and rejects invalid values', async (t) => {
  const { host } = makeHost(t);
  const updated = await host.updateSettings({
    life: {
      share: { threshold: 70, recordThreshold: 40, topicCooldownDays: 0 },
      wake: { skipChance: 0, maxWakesPerWindow: 2, maxWakesPerDay: 4, avoidTopOfHourMinutes: 5 },
      fetch: {
        perPlatformPerWakeMax: 5,
        youtube: { commentsPerVideoMax: 1, maxVideosWithComments: 1, searchKeywordsMax: 3 },
        x: { trackedAccountsMax: 4, keywordItemsMax: 4 },
        meta: { perPlatformMax: 4 },
      },
      memory: {
        shortTermMaxRecall: 2, longTermMaxRecall: 3, longTermMaxEntries: 50,
        diaryMaxRecall: 1, shortTermRetentionDays: 7, diaryRetentionDays: 30,
      },
      appointments: { maxPending: 2, minIntervalMinutes: 15 },
      writes: { dailyPlatformPostLimit: 1, dailyTotalPostLimit: 2 },
      proactive: {
        quietStart: '21:00', quietEnd: '06:00', dailyLimit: 3,
        minIntervalMinutes: 20, cooldownMinutes: 40,
        longSilenceHours: 12, ignoreAfterHours: 48,
      },
      recall: { shortTerm: true, longTerm: false, diary: false },
    },
  });
  const snapshot = updated.state;
  assert.equal(snapshot.settings.life.share.threshold, 70);
  assert.equal(snapshot.settings.life.wake.maxWakesPerWindow, 2);
  assert.equal(snapshot.settings.life.fetch.perPlatformPerWakeMax, 5);
  assert.equal(snapshot.settings.life.fetch.youtube.commentsPerVideoMax, 1);
  assert.equal(snapshot.settings.life.fetch.youtube.maxVideosWithComments, 1);
  assert.equal(snapshot.settings.life.memory.shortTermMaxRecall, 2);
  assert.equal(snapshot.settings.life.appointments.minIntervalMinutes, 15);
  assert.equal(snapshot.settings.life.writes.dailyPlatformPostLimit, 1);
  assert.equal(snapshot.settings.life.proactive.quietStart, '21:00');
  assert.equal(snapshot.settings.life.recall.longTerm, false);
  assert.equal(snapshot.life.policy.share.threshold, 70);
  assert.equal(snapshot.life.policy.share.topicCooldownMs, 0);
  assert.equal(snapshot.life.policy.wake.skipChance, 0);
  assert.equal(snapshot.life.policy.wake.maxWakesPerWindow, 2);
  assert.equal(snapshot.life.policy.fetch.perPlatformPerWakeMax, 5);
  assert.equal(snapshot.life.policy.writes.dailyPlatformPostLimit, 1);
  assert.equal(snapshot.life.policy.appointments.minIntervalMs, 15 * 60_000);
  assert.equal(snapshot.life.policy.memory.types.shortTerm.maxRecall, 2);
  assert.equal(snapshot.life.policy.memory.types.longTerm.maxRecall, 3);
  assert.equal(snapshot.life.policy.memory.types.diary.maxRecall, 1);
  assert.equal(snapshot.life.policy.proactive.quietHours.start, '21:00');
  assert.equal(snapshot.life.recallEnabled.longTerm, false);
  assert.equal(snapshot.life.recallEnabled.diary, false);

  await assert.rejects(
    () => host.updateSettings({ life: { share: { threshold: 101 } } }), /分享門檻/);
  await assert.rejects(
    () => host.updateSettings({ life: { share: { bogus: 1 } } }), /不支援的生活設定/);
  await assert.rejects(
    () => host.updateSettings({ life: { wake: { windows: [] } } }), /清醒時間窗/);
  await assert.rejects(
    () => host.updateSettings({ life: { fetch: { youtube: { commentsPerVideoMax: 21 } } } }),
    /每支影片留言上限/);
  assert.equal(host.snapshot().settings.life.share.threshold, 70);
  host.close();
});

test('N5 and N7 first-run text matches default-on writes and .env X budget applies without UI settings', async (t) => {
  const firstRun = readFileSync(new URL('../scripts/first-run.mjs', import.meta.url), 'utf8');
  assert.ok(firstRun.includes('Platform writes default to ON in pending mode'));
  assert.ok(firstRun.includes('one click'));
  assert.ok(firstRun.includes('re-enabling requires confirming the disclosure again'));
  assert.ok(!/posting stays disabled/i.test(firstRun));
  const budgetEnv = ['X_DAILY', 'BUDGET_USD'].join('_');
  const bearerEnv = ['X_BEARER', 'TOKEN'].join('_');
  assert.ok(firstRun.includes(budgetEnv));

  const now = new Date(2026, 11, 15, 10, 17);
  const { host, envPath } = makeHost(t, {
    now: () => now,
    envText: `${budgetEnv}=3\n${bearerEnv}=u-x-env\n`,
  });
  assert.equal(host.snapshot().settings.platforms.xDailyBudgetUsd, 3);
  assert.equal(host.companion.config.x.enabled, true);
  assert.equal(host.companion.config.x.dailyBudgetUsd, 3);
  assert.equal(readLocalEnvironment(envPath).values[budgetEnv], '3');
  await host.updateSettings({ platforms: { xDailyBudgetUsd: 7 } }, { now });
  assert.equal(host.snapshot().settings.platforms.xDailyBudgetUsd, 7);
  assert.equal(readLocalEnvironment(envPath).values[budgetEnv], '7');
  host.close();
});


test('R2 sleep during the first YouTube search stops later keywords and other platforms', async (t) => {
  const now = new Date(2026, 11, 15, 10, 17);
  let releaseSearch;
  const gate = new Promise((resolve) => { releaseSearch = resolve; });
  let ytSearch = 0;
  let xCalls = 0;
  let metaCalls = 0;
  const fetchImpl = async (url) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'www.googleapis.com' && parsed.pathname.endsWith('/search')) {
      ytSearch += 1;
      if (ytSearch === 1) return gate;
      return response({ items: [] });
    }
    if (parsed.hostname === 'www.googleapis.com' && parsed.pathname.endsWith('/commentThreads')) {
      return response({ items: [] });
    }
    if (parsed.hostname === 'api.x.com') { xCalls += 1; return response({ data: [] }); }
    if (parsed.hostname === 'graph.facebook.com') { metaCalls += 1; return response({ data: [] }); }
    if (parsed.hostname === '127.0.0.1') return failure(429);
    return failure(429);
  };
  const { host } = makeHost(t, { fetchImpl, now: () => now, random: () => 0 });
  await host.updateSettings({
    credentials: { youtubeApiKey: 'u-yt-r2', xBearerToken: 'u-x-r2', metaAccessToken: 'u-meta-r2' },
    platforms: {
      youtubeKeywords: ['one', 'two'], xTrackedAccounts: ['456'], facebookPageId: '123',
      xDailyBudgetUsd: 5,
    },
    life: { wake: { skipChance: 0 } },
  }, { now });
  const pending = host.tickLife({ now, random: () => 0 });
  while (ytSearch < 1) await new Promise((resolve) => setImmediate(resolve));
  await host.chat('晚安', { now: new Date(now.getTime() + 1000) });
  releaseSearch(response({ items: [] }));
  const summary = await pending;
  assert.equal(summary.sleeping, true);
  assert.equal(ytSearch, 1);
  assert.equal(xCalls, 0);
  assert.equal(metaCalls, 0);
  host.close();
});

test('R2 confirmDraft keeps pending when sleep starts during confirm await', async (t) => {
  const now = new Date(2026, 11, 15, 10, 17);
  let tweetCalls = 0;
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/tweets' && options.method === 'POST') {
      tweetCalls += 1;
      return response({ data: { id: '999' } });
    }
    return failure(429);
  };
  const { host } = makeHost(t, { fetchImpl, now: () => now, random: () => 0 });
  await host.updateSettings({
    credentials: { xBearerToken: 'u-x-r2b' },
    platforms: { xDailyBudgetUsd: 5 },
  }, { now });
  const draft = await host.companion.writes.submit(
    { platform: 'x', action: 'post', text: 'R2 待確認草稿' }, { mode: 'pending' });
  host.state.pendingMeta[draft.id] = { title: 'R2 待確認草稿', url: null, whyShare: '測試' };
  const original = host.companion.writes.confirm.bind(host.companion.writes);
  host.companion.writes.confirm = async (id) => {
    await host.chat('晚安', { now: new Date(now.getTime() + 1000) });
    return original(id);
  };
  await assert.rejects(
    () => host.confirmDraft(draft.id, { now: new Date(now.getTime() + 2000) }), /睡覺/);
  assert.ok(host.state.pendingMeta[draft.id]);
  assert.equal(host.companion.writes.get(draft.id).status, 'pending');
  assert.equal(tweetCalls, 0);
  host.close();
});

test('R2 auto post holds the draft pending when sleep starts during submit await', async (t) => {
  const now = new Date(2026, 11, 15, 10, 17);
  let tweetCalls = 0;
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/users/456/tweets') {
      return response({
        data: [{ id: '901', text: '熊貓 竹子 自動發文', created_at: '2026-12-15T09:55:00Z', author_id: '456' }],
      });
    }
    if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/tweets' && options.method === 'POST') {
      tweetCalls += 1;
      return response({ data: { id: '902' } });
    }
    return failure(429);
  };
  const { host } = makeHost(t, { fetchImpl, now: () => now, random: () => 0 });
  await host.updateSettings({
    credentials: { xBearerToken: 'u-x-auto' },
    platforms: { xTrackedAccounts: ['456'], xDailyBudgetUsd: 5 },
    taste: { likedKeywords: ['熊貓'] },
    writeMode: 'auto',
    life: {
      wake: { skipChance: 0 },
      share: { threshold: 20, recordThreshold: 0, topicCooldownDays: 0 },
    },
  }, { now });
  const originalSubmit = host.companion.writes.submit.bind(host.companion.writes);
  host.companion.writes.submit = async (...args) => {
    await host.chat('晚安', { now: new Date(now.getTime() + 1000) });
    return originalSubmit(...args);
  };
  const summary = await host.tickLife({ now, random: () => 0 });
  assert.equal(summary.sleeping, true);
  assert.equal(tweetCalls, 0);
  assert.equal(host.snapshot().write.pendingDrafts.length, 1);
  assert.ok(host.state.diary.some((entry) =>
    entry.text.includes('角色正在睡覺，未送出平台發文')));
  host.close();
});

test('R2 tick rechecks the wake window and quiet hours after fetch awaits', async (t) => {
  const start = new Date(2026, 11, 15, 10, 17);
  let current = start;
  let releaseSearch;
  const gate = new Promise((resolve) => { releaseSearch = resolve; });
  const fetchImpl = async (url) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'www.googleapis.com' && parsed.pathname.endsWith('/search')) return gate;
    return failure(429);
  };
  const { host } = makeHost(t, { fetchImpl, now: () => current, random: () => 0 });
  await host.updateSettings({
    credentials: { youtubeApiKey: 'u-yt-win' },
    platforms: { youtubeKeywords: ['熊貓'] },
    taste: { likedKeywords: ['熊貓'] },
    life: {
      wake: { skipChance: 0 },
      share: { threshold: 20, recordThreshold: 0, topicCooldownDays: 0 },
      writes: { dailyPlatformPostLimit: 0, dailyTotalPostLimit: 0 },
    },
  }, { now: current });
  const pending = host.tickLife({ now: current, random: () => 0 });
  await new Promise((resolve) => setImmediate(resolve));
  current = new Date(2026, 11, 15, 12, 0);
  releaseSearch(response({
    items: [{
      id: { videoId: 'yt-window' },
      snippet: {
        title: '熊貓 竹子 窗邊', description: '窗外', publishedAt: '2026-12-15T09:50:00Z', channelTitle: '熊貓台',
      },
    }],
  }));
  const summary = await pending;
  assert.equal(summary.stopped, 'outside-window');
  assert.equal(summary.decisions, 0);
  assert.equal(host.snapshot().messages.filter((message) => message.kind === 'life-share').length, 0);
  host.close();

  const quietStart = new Date(2026, 11, 15, 21, 17);
  let quietNow = quietStart;
  let releaseTimeline;
  const timelineGate = new Promise((resolve) => { releaseTimeline = resolve; });
  let tweetCalls = 0;
  const quietFetch = async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/users/456/tweets') return timelineGate;
    if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/tweets' && options.method === 'POST') {
      tweetCalls += 1;
      return response({ data: { id: '903' } });
    }
    return failure(429);
  };
  const quiet = makeHost(t, { fetchImpl: quietFetch, now: () => quietNow, random: () => 0 });
  await quiet.host.updateSettings({
    credentials: { xBearerToken: 'u-x-quiet' },
    platforms: { xTrackedAccounts: ['456'], xDailyBudgetUsd: 5 },
    taste: { likedKeywords: ['熊貓'] },
    writeMode: 'auto',
    life: {
      wake: { skipChance: 0, windows: [{ start: '00:00', end: '23:59' }] },
      share: { threshold: 20, recordThreshold: 0, topicCooldownDays: 0 },
      proactive: { quietStart: '22:30', quietEnd: '07:00' },
    },
  }, { now: quietStart });
  const quietPending = quiet.host.tickLife({ now: quietStart, random: () => 0 });
  await new Promise((resolve) => setImmediate(resolve));
  quietNow = new Date(2026, 11, 15, 23, 7);
  releaseTimeline(response({
    data: [{ id: '904', text: '熊貓 竹子 夜間', created_at: '2026-12-15T20:55:00Z', author_id: '456' }],
  }));
  const quietSummary = await quietPending;
  assert.equal(quietSummary.woke, true);
  assert.equal(quietSummary.stopped, 'outside-window');
  assert.equal(tweetCalls, 0);
  assert.equal(quiet.host.snapshot().write.pendingDrafts.length, 0);
  quiet.host.close();
});

test('R3 N2 N5 settings over HTTP pass YouTube limits and X costs to the core with UI controls', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ucp-local-host-'));
  let server;
  t.after(async () => {
    try { await server?.close(); } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  server = await startLocalHost({
    root: dir, stateDir: join(dir, 'state'), envPath: join(dir, '.env'),
    personaPath: join(dir, 'missing-persona.json'),
    examplePersonaPath: join(dir, 'missing-example.json'),
    fetchImpl: async () => localOk('本機回覆。'), proactiveIntervalMs: 0, requestChance: 0,
  });
  const base = `http://127.0.0.1:${server.port}`;
  const auth = { 'x-ucp-token': server.host.token, 'content-type': 'application/json' };
  const html = await (await fetch(`${base}/`)).text();
  for (const id of [
    'life-fetch-youtube-daily-units', 'life-fetch-youtube-daily-searches',
    'x-cost-post', 'x-cost-reply', 'x-cost-like', 'x-cost-post-url', 'x-cost-reply-url',
  ]) {
    assert.ok(html.includes(`id="${id}"`), id);
  }
  assert.ok(html.includes('id="life-fetch-youtube-daily-units" type="number" min="1" max="10000"'));
  assert.ok(html.includes('id="life-fetch-youtube-daily-searches" type="number" min="1" max="100"'));
  for (const id of ['x-cost-post', 'x-cost-reply', 'x-cost-like', 'x-cost-post-url', 'x-cost-reply-url']) {
    assert.ok(html.includes(`id="${id}" type="number" min="0.001" max="1000"`), id);
  }
  const res = await fetch(`${base}/api/settings`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      credentials: { youtubeApiKey: 'u-yt-r3', xBearerToken: 'u-x-r3' },
      platforms: {
        xDailyBudgetUsd: 5,
        xWriteCostsUsd: {
          post: 0.02, reply: 0.03, like: 0.01, postWithUrl: 0.3, replyWithUrl: 0.4,
        },
      },
      life: { fetch: { youtube: { dailyUnitLimit: 420, dailySearchLimit: 7 } } },
    }),
  });
  assert.equal(res.status, 200);
  const host = server.host;
  assert.equal(host.companion.youtube.dailyUnitLimit, 420);
  assert.equal(host.companion.youtube.dailySearchLimit, 7);
  const plan = buildFetchPlan({
    platform: 'youtube', config: host.companion.config, limits: host.state.settings.life.fetch,
  });
  assert.equal(plan.limits.dailyUnitLimit, 420);
  assert.equal(plan.limits.dailySearchLimit, 7);
  assert.deepEqual(host.companion.config.x.writeCostsUsd, {
    post: 0.02, reply: 0.03, like: 0.01, postWithUrl: 0.3, replyWithUrl: 0.4,
  });
  assert.equal(host.companion.writes.preview({
    platform: 'x', action: 'post', text: '一般貼文',
  }).estimate.amount, 0.02);
  assert.equal(host.companion.writes.preview({
    platform: 'x', action: 'post', text: 'example.com/pay',
  }).estimate.amount, 0.3);
  await assert.rejects(
    () => host.updateSettings({ life: { bogus: { value: 1 } } }), /不支援的生活設定：bogus/);
  await assert.rejects(
    () => host.updateSettings({ platforms: { xWriteCostsUsd: { post: 0.02, bogus: 1 } } }),
    /不支援的 X 成本欄位：bogus/);
  await assert.rejects(
    () => host.updateSettings({ platforms: { xWriteCostsUsd: { post: -1 } } }),
    /X 成本必須是 0.001 到 1000 之間的數字/);
  await assert.rejects(
    () => host.updateSettings({ platforms: { xWriteCostsUsd: { post: 0 } } }),
    /X 成本必須是 0.001 到 1000 之間的數字/);
  await assert.rejects(
    () => host.updateSettings({ platforms: { xWriteCostsUsd: { post: 'x' } } }),
    /X 成本必須是 0.001 到 1000 之間的數字/);
  await host.updateSettings({ platforms: { xWriteCostsUsd: { post: 0.001 } } });
  assert.equal(host.companion.config.x.writeCostsUsd.post, 0.001);
});

test('L4 out-of-range X write costs in old host state fall back to defaults on reload', async (t) => {
  const dir = tempDir(t);
  const options = {
    root: dir,
    stateDir: join(dir, 'state'),
    envPath: join(dir, '.env'),
    personaPath: join(dir, 'persona.json'),
    examplePersonaPath: join(dir, 'missing-example.json'),
    fetchImpl: async () => localOk('好。'),
    now: () => new Date('2026-01-01T12:00:00.000Z'),
    random: () => 0.5,
    proactiveIntervalMs: 0,
    requestChance: 0,
  };
  const first = new LocalCompanionHost(options);
  first.close();
  const payload = readHostState(dir);
  payload.settings.platforms.xWriteCostsUsd = {
    post: 0, reply: 0.0005, like: 1001, postWithUrl: -0.5, replyWithUrl: 0.25,
  };
  new StateStore({ directory: join(dir, 'state', 'host') }).save(payload);
  const second = new LocalCompanionHost(options);
  try {
    assert.deepEqual(second.companion.config.x.writeCostsUsd, {
      ...DEFAULT_CONFIG.x.writeCostsUsd,
      replyWithUrl: 0.25,
    });
    assert.deepEqual(second.state.settings.platforms.xWriteCostsUsd, {
      ...DEFAULT_CONFIG.x.writeCostsUsd,
      replyWithUrl: 0.25,
    });
  } finally {
    second.close();
  }
});

test('N1 local env batch writes are atomic, serialized, and preserve unrelated lines', async (t) => {
  const dir = tempDir(t);
  const envPath = join(dir, '.env');
  writeFileSync(envPath, '# keep me\nMODEL_API_KEY=unit-old\n', { mode: 0o600 });
  chmodSync(envPath, 0o600);
  await Promise.all([
    writeLocalEnvironmentValuesQueued(envPath, [
      ['MODEL_API_KEY', 'unit-m1'], ['X_DAILY_BUDGET_USD', '1'],
    ]),
    writeLocalEnvironmentValuesQueued(envPath, [['YOUTUBE_API_KEY', 'unit-y1']]),
  ]);
  const { values } = readLocalEnvironment(envPath);
  assert.equal(values.MODEL_API_KEY, 'unit-m1');
  assert.equal(values.X_DAILY_BUDGET_USD, '1');
  assert.equal(values.YOUTUBE_API_KEY, 'unit-y1');
  assert.ok(readFileSync(envPath, 'utf8').includes('# keep me'));
  if (process.platform !== 'win32') assert.equal(statSync(envPath).mode & 0o777, 0o600);
});

test('N4 non-quota comment failures are marked comments-read-failed without inventing comments', async (t) => {
  const now = new Date(2026, 11, 15, 10, 17);
  let commentCalls = 0;
  const fetchImpl = async (url) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'www.googleapis.com' && parsed.pathname.endsWith('/search')) {
      return response({
        items: [{
          id: { videoId: 'yt-n4' },
          snippet: {
            title: '熊貓 竹子 觀察', description: '簡介文字',
            publishedAt: '2026-12-15T09:50:00Z', channelTitle: '熊貓台',
          },
        }],
      });
    }
    if (parsed.hostname === 'www.googleapis.com' && parsed.pathname.endsWith('/commentThreads')) {
      commentCalls += 1;
      return response({ error: 'server' }, 500);
    }
    if (parsed.hostname === '127.0.0.1') return localOk('嗯。');
    return failure(429);
  };
  const { host } = makeHost(t, { fetchImpl, now: () => now, random: () => 0 });
  await host.updateSettings({
    credentials: { youtubeApiKey: 'u-yt-n4' },
    platforms: { youtubeKeywords: ['熊貓'] },
    taste: { likedKeywords: ['熊貓'] },
    writeMode: 'pending',
    life: {
      wake: { skipChance: 0 },
      share: { threshold: 20, recordThreshold: 0, topicCooldownDays: 0 },
      fetch: { youtube: { maxVideosWithComments: 1, commentsPerVideoMax: 3 } },
    },
  }, { now });
  await host.tickLife({ now, random: () => 0 });
  assert.equal(commentCalls, 1);
  const snapshot = host.snapshot();
  const entry = snapshot.windowsill.today.seen.find((item) => item.platform === 'youtube');
  assert.ok(entry);
  assert.equal(entry.limited, true);
  assert.ok(String(entry.limitedReason).includes('comments-read-failed'));
  const share = snapshot.messages.find((message) =>
    message.kind === 'life-share' && message.text.includes('熊貓 竹子 觀察'));
  assert.ok(share);
  assert.ok(share.text.includes('字幕未取得、留言讀取失敗'));
  assert.ok(!share.text.includes('留言：'));
  host.close();
});

test('Z2 confirmDraft keeps pending when sleep starts during a hanging X OAuth refresh', async (t) => {
  const now = new Date(2026, 11, 15, 10, 17);
  let tweetCalls = 0;
  let tokenStartedResolve;
  const tokenStarted = new Promise((resolve) => { tokenStartedResolve = resolve; });
  let releaseToken;
  const tokenGate = new Promise((resolve) => { releaseToken = resolve; });
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/oauth2/token'
        && (options.method ?? 'GET') === 'POST') {
      tokenStartedResolve();
      return tokenGate;
    }
    if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/tweets'
        && options.method === 'POST') {
      tweetCalls += 1;
      return response({ data: { id: 'z2-1' } });
    }
    return failure(429);
  };
  const { host } = makeHost(t, { fetchImpl, now: () => now, random: () => 0 });
  await host.updateSettings({
    credentials: {
      xClientId: 'u-z2-cid', xClientSecret: 'u-z2-csec', xRefreshToken: 'u-z2-rf-1',
    },
    platforms: { xDailyBudgetUsd: 5 },
  }, { now });
  const draft = await host.companion.writes.submit(
    { platform: 'x', action: 'post', text: 'Z2 refresh hang' }, { mode: 'pending' });
  host.state.pendingMeta[draft.id] = {
    title: 'Z2 refresh hang', url: null, whyShare: '測試',
  };
  const confirming = host.confirmDraft(draft.id, { now: new Date(now.getTime() + 1000) });
  await tokenStarted;
  const slept = await host.chat('晚安', { now: new Date(now.getTime() + 2000) });
  assert.equal(slept.sleeping, true);
  releaseToken(response({
    access_token: 'u-z2-at-1', expires_in: 7200, refresh_token: 'u-z2-rf-2',
  }));
  await assert.rejects(() => confirming, /睡覺/);
  assert.equal(tweetCalls, 0);
  assert.equal(host.companion.writes.get(draft.id).status, 'pending');
  assert.ok(host.state.pendingMeta[draft.id]);
  assert.equal(host.companion.x.spentUsd, 0);
  assert.equal(host.companion.x.reservedUsd, 0);
  host.close();
});

test('Z2 confirmDraft reports a tweet accepted while sleep began during the send', async (t) => {
  const now = new Date(2026, 11, 15, 10, 17);
  let tweetCalls = 0;
  let tweetStartedResolve;
  const tweetStarted = new Promise((resolve) => { tweetStartedResolve = resolve; });
  let releaseTweet;
  const tweetGate = new Promise((resolve) => { releaseTweet = resolve; });
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/tweets'
        && options.method === 'POST') {
      tweetCalls += 1;
      tweetStartedResolve();
      return tweetGate;
    }
    return failure(429);
  };
  const { host } = makeHost(t, { fetchImpl, now: () => now, random: () => 0 });
  await host.updateSettings({
    credentials: { xBearerToken: 'u-z2-sent' },
    platforms: { xDailyBudgetUsd: 5 },
  }, { now });
  const draft = await host.companion.writes.submit(
    { platform: 'x', action: 'post', text: 'Z2 sent during sleep' }, { mode: 'pending' });
  host.state.pendingMeta[draft.id] = {
    title: 'Z2 sent during sleep', url: null, whyShare: '測試',
  };
  const confirming = host.confirmDraft(draft.id, { now: new Date(now.getTime() + 1000) });
  await tweetStarted;
  const slept = await host.chat('晚安', { now: new Date(now.getTime() + 2000) });
  assert.equal(slept.sleeping, true);
  releaseTweet(response({ data: { id: 'z2-2' } }));
  const result = await confirming;
  assert.equal(result.record.status, 'sent');
  assert.equal(result.sentDuringSleep, true);
  assert.equal(result.sleeping, true);
  assert.match(result.message, /入睡/);
  assert.equal(tweetCalls, 1);
  assert.ok(host.state.diary.some((entry) =>
    entry.text.includes('送出期間角色已入睡') && entry.text.includes('已標記為已送出')));
  host.close();
});

test('Z2 auto post marks a tweet accepted during sleep as sent without resending', async (t) => {
  const now = new Date(2026, 11, 15, 10, 17);
  let tweetCalls = 0;
  let tweetStartedResolve;
  const tweetStarted = new Promise((resolve) => { tweetStartedResolve = resolve; });
  let releaseTweet;
  const tweetGate = new Promise((resolve) => { releaseTweet = resolve; });
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/users/456/tweets') {
      return response({
        data: [{
          id: 'z2-901', text: '熊貓 竹子 自動發文',
          created_at: '2026-12-15T09:55:00Z', author_id: '456',
        }],
      });
    }
    if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/tweets'
        && options.method === 'POST') {
      tweetCalls += 1;
      tweetStartedResolve();
      return tweetGate;
    }
    return failure(429);
  };
  const { host } = makeHost(t, { fetchImpl, now: () => now, random: () => 0 });
  await host.updateSettings({
    credentials: { xBearerToken: 'u-z2-auto-sent' },
    platforms: { xTrackedAccounts: ['456'], xDailyBudgetUsd: 5 },
    taste: { likedKeywords: ['熊貓'] },
    writeMode: 'auto',
    life: {
      wake: { skipChance: 0 },
      share: { threshold: 20, recordThreshold: 0, topicCooldownDays: 0 },
    },
  }, { now });
  const ticking = host.tickLife({ now, random: () => 0 });
  await tweetStarted;
  const slept = await host.chat('晚安', { now: new Date(now.getTime() + 1000) });
  assert.equal(slept.sleeping, true);
  releaseTweet(response({ data: { id: 'z2-902' } }));
  const summary = await ticking;
  assert.equal(summary.sleeping, true);
  assert.equal(tweetCalls, 1);
  assert.equal(host.snapshot().write.pendingDrafts.length, 0);
  assert.ok(host.state.diary.some((entry) =>
    entry.text.includes('送出期間角色已入睡，但平台已接受發文；已標記為已送出，不會重送。')));
  host.close();
});

test('L1 env batch write throws instead of overwriting when an existing path cannot be read', (t) => {
  const dir = tempDir(t);
  const envDir = join(dir, '.env');
  mkdirSync(envDir);
  assert.throws(
    () => writeLocalEnvironmentValues(envDir, [['MODEL_API_KEY', 'unit-l1-value']]),
    /EISDIR|directory/i);
  assert.ok(statSync(envDir).isDirectory());
});

test('L6 wake probe rechecks sleep state after the delayed model response', async (t) => {
  const now = new Date(2026, 11, 15, 10, 17);
  let hangProbe = false;
  let probeStartedResolve;
  const probeStarted = new Promise((resolve) => { probeStartedResolve = resolve; });
  let releaseProbe;
  const probeGate = new Promise((resolve) => { releaseProbe = resolve; });
  const fetchImpl = async (url) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === '127.0.0.1' && hangProbe) {
      probeStartedResolve();
      return probeGate;
    }
    return failure(429);
  };
  const { host } = makeHost(t, {
    fetchImpl, now: () => now, random: () => 0, host: { autoWakeOnChat: false },
  });
  const slept = await host.chat('嗨', { now });
  assert.equal(slept.sleeping, true);
  const messagesBefore = host.state.messages.length;
  const diaryBefore = host.state.diary.length;
  const wakesBefore = host.state.stats.wakes;
  hangProbe = true;
  const waking = host.wake({ now: new Date(now.getTime() + 1000) });
  await probeStarted;
  // The sleep cycle changes while the probe is in flight.
  host.state.sleep = {
    ...host.state.sleep,
    since: new Date(now.getTime() + 2000).toISOString(),
  };
  releaseProbe(localOk('我在。'));
  const result = await waking;
  assert.equal(result.woke, false);
  assert.match(result.message, /睡眠狀態在探測期間已改變/);
  assert.equal(host.state.sleep.sleeping, true);
  assert.equal(host.state.messages.length, messagesBefore);
  assert.equal(host.state.diary.length, diaryBefore);
  assert.equal(host.state.stats.wakes, wakesBefore);
  assert.ok(!host.state.messages.some((message) => message.kind === 'wake-greeting'));
  host.close();
});

test('fixed quiet-hours patterns write directly and confirm the new range and how to change it', async (t) => {
  const { host } = makeHost(t, { host: { timezone: 'Asia/Taipei' } });
  const initial = host.snapshot();
  assert.equal(initial.settings.life.proactive.quietStart, '22:30');
  assert.equal(initial.settings.life.proactive.quietEnd, '07:30');

  const first = await host.chat('安靜時段改成 23:00 到 07:00');
  assert.match(first.notice, /安靜時段改成晚上23:00到隔天07:00/);
  assert.match(first.notice, /只會暫停主動聯繫、自動發文與推送/);
  assert.match(first.notice, /還是會回覆/);
  assert.match(first.notice, /要再改/);
  assert.match(first.notice, /安靜時段改成 23:00 到 07:00/);
  assert.equal(first.state.settings.life.proactive.quietStart, '23:00');
  assert.equal(first.state.settings.life.proactive.quietEnd, '07:00');
  assert.equal(first.state.life.pendingQuietHours, null);
  assert.equal(first.state.messages.at(-1).kind, 'quiet-hours-updated');
  assert.ok(!first.state.messages.some((message) => message.kind === 'quiet-hours-proposal'));

  const second = await host.chat('以後晚上十點後不要吵我');
  assert.match(second.notice, /安靜時段改成晚上22:00到隔天07:00/);
  assert.equal(second.state.settings.life.proactive.quietStart, '22:00');
  assert.equal(second.state.settings.life.proactive.quietEnd, '07:00');
  assert.equal(second.state.life.pendingQuietHours, null);
  assert.equal(second.state.messages.at(-1).kind, 'quiet-hours-updated');

  const third = await host.chat('深夜不要打擾我，晚上十一點到上午七點');
  assert.match(third.notice, /安靜時段改成晚上23:00到隔天07:00/);
  assert.equal(third.state.settings.life.proactive.quietStart, '23:00');
  assert.equal(third.state.settings.life.proactive.quietEnd, '07:00');
  assert.equal(third.state.life.pendingQuietHours, null);
  assert.equal(third.state.messages.at(-1).kind, 'quiet-hours-updated');

  const same = await host.chat('安靜時段改成 23:00 到 07:00');
  assert.match(same.notice, /已經是晚上23:00到隔天07:00，不用改/);
  assert.equal(same.state.messages.at(-1).kind, 'quiet-hours-same');
  assert.equal(same.state.life.pendingQuietHours, null);
  assert.equal(same.state.settings.life.proactive.quietStart, '23:00');
  assert.equal(same.state.settings.life.proactive.quietEnd, '07:00');

  const unclear = await host.chat('安靜時段改成晚一點');
  assert.match(unclear.notice, /安靜時段改成 23:00 到 07:00/);
  assert.match(unclear.notice, /以後晚上十一點後不要吵我/);
  assert.match(unclear.notice, /深夜不要打擾我，23:00 到 07:00/);
  assert.equal(unclear.state.messages.at(-1).kind, 'quiet-hours-clarify');
  assert.equal(unclear.state.life.pendingQuietHours, null);
  assert.equal(unclear.state.settings.life.proactive.quietStart, '23:00');
  assert.equal(unclear.state.settings.life.proactive.quietEnd, '07:00');
  host.close();
});

test('quiet-hours candidates never persist across a restart and settings edits clear them', async (t) => {
  const first = makeHost(t, { host: { timezone: 'Asia/Taipei' } });
  const written = await first.host.chat('安靜時段改成 23:00 到 08:00');
  assert.equal(written.state.settings.life.proactive.quietStart, '23:00');
  assert.equal(written.state.settings.life.proactive.quietEnd, '08:00');
  assert.equal(written.state.life.pendingQuietHours, null);
  first.host.close();

  const stateStore = new StateStore({ directory: join(first.dir, 'state', 'host') });
  const persisted = stateStore.load();
  assert.equal(persisted.pendingQuietHours, null);
  persisted.pendingQuietHours = {
    start: '21:00', end: '06:00', askedAt: '2026-01-01T00:00:00.000Z',
  };
  stateStore.save(persisted);

  const restarted = new LocalCompanionHost({
    root: first.dir,
    stateDir: join(first.dir, 'state'),
    envPath: first.envPath,
    personaPath: first.personaPath,
    examplePersonaPath: join(first.dir, 'missing-example.json'),
    fetchImpl: async () => localOk('我在。'),
    now: () => new Date('2026-01-01T12:00:00.000Z'),
    random: () => 0.5,
    proactiveIntervalMs: 0,
    requestChance: 0,
    timezone: 'Asia/Taipei',
  });
  try {
    assert.equal(restarted.snapshot().settings.life.proactive.quietStart, '23:00');
    assert.equal(restarted.snapshot().settings.life.proactive.quietEnd, '08:00');
    assert.equal(restarted.snapshot().life.pendingQuietHours, null);
    const agreed = await restarted.chat('可以');
    assert.equal(agreed.state.settings.life.proactive.quietStart, '23:00');
    assert.equal(agreed.state.settings.life.proactive.quietEnd, '08:00');
    assert.equal(agreed.state.life.pendingQuietHours, null);
  } finally {
    restarted.close();
  }

  const second = makeHost(t, { host: { timezone: 'Asia/Taipei' } });
  seedQuietHoursCandidate(second.host, '23:00', '08:00');
  const edited = await second.host.updateSettings({ life: { proactive: { quietStart: '21:00', quietEnd: '06:00' } } });
  assert.equal(edited.state.life.pendingQuietHours, null);
  assert.equal(edited.state.settings.life.proactive.quietStart, '21:00');
  assert.equal(edited.state.settings.life.proactive.quietEnd, '06:00');
  second.host.close();
});

test('a quiet-hours candidate only accepts an immediate exact yes and is cleared by anything else', async (t) => {
  const { host } = makeHost(t, { host: { timezone: 'Asia/Taipei' } });
  for (const text of [
    '好吧', '好啊', '好喔', '好的', '嗯', '對', '沒問題', '可以喔', '同意', 'OK',
    '好的，謝謝', '可以，謝謝',
    '可以？', '好？', '確定？', '可以?',
  ]) {
    seedQuietHoursCandidate(host, '23:00', '08:00');
    const reply = await host.chat(text);
    assert.match(reply.notice, /不算同意/, text);
    assert.match(reply.notice, /可以/, text);
    assert.match(reply.notice, /安靜時段改成 23:00 到 07:00/, text);
    assert.match(reply.notice, /以後晚上十一點後不要吵我/, text);
    assert.match(reply.notice, /深夜不要打擾我，23:00 到 07:00/, text);
    assert.equal(reply.state.messages.at(-1).kind, 'quiet-hours-clarify', text);
    assert.equal(reply.state.life.pendingQuietHours, null, text);
    assert.equal(reply.state.settings.life.proactive.quietStart, '22:30', text);
    assert.equal(reply.state.settings.life.proactive.quietEnd, '07:30', text);
    const after = await host.chat('可以');
    assert.equal(after.state.settings.life.proactive.quietStart, '22:30', text);
    assert.equal(after.state.settings.life.proactive.quietEnd, '07:30', text);
    assert.equal(after.state.life.pendingQuietHours, null, text);
  }

  for (const [text, start, end] of [
    ['可以', '21:00', '06:00'],
    ['好', '22:00', '07:00'],
    ['確定', '23:30', '06:30'],
    ['可以。', '20:00', '05:00'],
  ]) {
    seedQuietHoursCandidate(host, start, end);
    const agreed = await host.chat(text);
    assert.match(agreed.notice, /安靜時段改成/, text);
    assert.equal(agreed.state.settings.life.proactive.quietStart, start, text);
    assert.equal(agreed.state.settings.life.proactive.quietEnd, end, text);
    assert.equal(agreed.state.life.pendingQuietHours, null, text);
    assert.equal(agreed.state.messages.at(-1).kind, 'quiet-hours-updated', text);
  }
  await host.updateSettings({
    life: { proactive: { quietStart: '22:30', quietEnd: '07:30' } },
  });

  for (const text of [
    '不要', '不行', '維持原本', '不要8:00到10:00，太早了', '不要這個時間',
    '不要，8:00到10:00', '不要23:00到8:00，太晚了', '不好，8:00到10:00',
    '太早了，不要', '先不要，謝謝', '不要改太多',
    '不要改時間', '不要調整時間', '不要換時間', '先不要改時間', '時間不要改',
    '安靜時段不要改', '安靜時段先不要改',
    '不要改了吧', '先不要改了吧', '不要改時間了吧', '不要改這個', '不要改它', '不要這個',
    '不改', '先別改', '先不用', '不改時間', '不要改動', '不要更改', '不要修改',
    '不要變更', '我不要改時間', '我不想改時間', '這個時間不要改', '這個時段不要調整',
    '這個時間別動', '算了', '先不用了', '太早了呢',
    '先不改', '先不改時間', '先不改了吧', '先不調整', '暫時不改', '暫且不改',
    '不要改設定', '不要改這個設定', '我不要改這個設定', '這個設定不要改', '設定不要改',
    '安靜時段設定不要改', '這個設定先不改',
    '算了啦', '算了吧', '算了喔', '算了呀',
    '我不要改時間，謝謝', '這個時間不要改，謝謝', '不改時間，謝謝',
    '不要更改時間，謝謝', '這個時間別動，謝謝',
    '我不要改這個', '這個不要改', '這個別動', '先別改這個',
    '暫時不用了', '暫時不用了，謝謝', '暫且不用了', '暫時不要了',
    '先不想改', '暫時不想改', '先不想要', '暫時不想要',
    '這個設定不要改太多', '這個時間不要改太多', '安靜時段不要改太多',
    '時間不要改太多', '這個設定先不要改太多', '先不用了，謝謝',
  ]) {
    seedQuietHoursCandidate(host, '21:00', '06:00');
    const refused = await host.chat(text);
    assert.match(refused.notice, /安靜時段維持晚上22:30到隔天07:30/, text);
    assert.equal(refused.state.messages.at(-1).kind, 'quiet-hours-kept', text);
    assert.equal(refused.state.life.pendingQuietHours, null, text);
    assert.equal(refused.state.settings.life.proactive.quietStart, '22:30', text);
    assert.equal(refused.state.settings.life.proactive.quietEnd, '07:30', text);
    const afterRefusal = await host.chat('可以');
    assert.equal(afterRefusal.state.settings.life.proactive.quietStart, '22:30', text);
    assert.equal(afterRefusal.state.settings.life.proactive.quietEnd, '07:30', text);
    assert.equal(afterRefusal.state.life.pendingQuietHours, null, text);
    const afterRefusalGood = await host.chat('好');
    assert.equal(afterRefusalGood.state.settings.life.proactive.quietStart, '22:30', text);
    assert.equal(afterRefusalGood.state.settings.life.proactive.quietEnd, '07:30', text);
    assert.equal(afterRefusalGood.state.life.pendingQuietHours, null, text);
  }

  seedQuietHoursCandidate(host, '21:00', '06:00');
  const replaced = await host.chat('安靜時段改成 23:00 到 08:00');
  assert.match(replaced.notice, /安靜時段改成晚上23:00到隔天08:00/);
  assert.equal(replaced.state.settings.life.proactive.quietStart, '23:00');
  assert.equal(replaced.state.settings.life.proactive.quietEnd, '08:00');
  assert.equal(replaced.state.life.pendingQuietHours, null);
  assert.equal(replaced.state.messages.at(-1).kind, 'quiet-hours-updated');

  for (const text of ['今天可以做什麼？', '我不要吃這個', '嗯，今天天氣不錯']) {
    seedQuietHoursCandidate(host, '21:00', '06:00');
    const chatReply = await host.chat(text);
    assert.equal(chatReply.state.messages.at(-1).kind, 'chat', text);
    assert.equal(chatReply.state.life.pendingQuietHours, null, text);
    assert.equal(chatReply.state.settings.life.proactive.quietStart, '23:00', text);
    assert.equal(chatReply.state.settings.life.proactive.quietEnd, '08:00', text);
    const afterChat = await host.chat('可以');
    assert.equal(afterChat.state.settings.life.proactive.quietStart, '23:00', text);
    assert.equal(afterChat.state.settings.life.proactive.quietEnd, '08:00', text);
    assert.equal(afterChat.state.life.pendingQuietHours, null, text);
  }
  host.close();

  const proactive = makeHost(t, { persona: personaJson() }).host;
  await proactive.updateSettings({
    life: {
      proactive: {
        longSilenceHours: 1, minIntervalMinutes: 30, cooldownMinutes: 60,
        dailyLimit: 2, quietStart: '22:00', quietEnd: '07:00',
      },
    },
  });
  const t0 = new Date(2026, 11, 15, 13, 0, 0);
  await proactive.chat('嗨', { now: t0 });
  seedQuietHoursCandidate(proactive, '21:00', '06:00');
  const tick = await proactive.tickProactive({ now: new Date(t0.getTime() + 61 * 60_000) });
  assert.equal(tick.woke, false);
  assert.equal(proactive.snapshot().life.pendingQuietHours, null);
  assert.ok(proactive.snapshot().messages.some((message) => message.kind === 'proactive-long-silence'));
  const afterProactive = await proactive.chat('可以');
  assert.equal(afterProactive.state.settings.life.proactive.quietStart, '22:00');
  assert.equal(afterProactive.state.settings.life.proactive.quietEnd, '07:00');
  assert.equal(afterProactive.state.life.pendingQuietHours, null);
  proactive.close();

  const secretHost = makeHost(t, { host: { timezone: 'Asia/Taipei' } }).host;
  seedQuietHoursCandidate(secretHost, '21:00', '06:00');
  const blocked = await secretHost.chat('我的金鑰是 sk-' + '1234567890abcdef1234');
  assert.match(blocked.notice, /密碼或金鑰/);
  assert.equal(blocked.state.life.pendingQuietHours, null);
  assert.equal(blocked.state.settings.life.proactive.quietStart, '22:30');
  assert.equal(blocked.state.settings.life.proactive.quietEnd, '07:30');
  const afterSecret = await secretHost.chat('可以');
  assert.equal(afterSecret.state.settings.life.proactive.quietStart, '22:30');
  assert.equal(afterSecret.state.settings.life.proactive.quietEnd, '07:30');
  assert.equal(afterSecret.state.life.pendingQuietHours, null);
  secretHost.close();

  const sleepingHost = makeHost(t, { host: { timezone: 'Asia/Taipei', autoWakeOnChat: false } }).host;
  seedQuietHoursCandidate(sleepingHost, '21:00', '06:00');
  sleepingHost.state.sleep.sleeping = true;
  sleepingHost.state.sleep.reason = 'quota';
  sleepingHost.state.sleep.since = '2026-01-01T00:00:00.000Z';
  const asleepReply = await sleepingHost.chat('可以');
  assert.equal(asleepReply.sleeping, true);
  assert.equal(asleepReply.state.life.pendingQuietHours, null);
  assert.equal(asleepReply.state.settings.life.proactive.quietStart, '22:30');
  assert.equal(asleepReply.state.settings.life.proactive.quietEnd, '07:30');
  sleepingHost.state.sleep.sleeping = false;
  sleepingHost.state.sleep.since = null;
  const afterSleep = await sleepingHost.chat('可以');
  assert.equal(afterSleep.state.settings.life.proactive.quietStart, '22:30');
  assert.equal(afterSleep.state.settings.life.proactive.quietEnd, '07:30');
  assert.equal(afterSleep.state.life.pendingQuietHours, null);
  sleepingHost.close();
});

test('ordinary chat is never intercepted as quiet hours and clears any pending candidate', async (t) => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return localOk('嗯，聽起來很累。');
  };
  const { host } = makeHost(t, { fetchImpl, host: { timezone: 'Asia/Taipei' } });
  const texts = [
    '我今天有一點累', '我想吃一點東西', '我晚一點再回你', '我有三點建議',
    '第3點很重要', '比分1:20', '圖書館很安靜', '深夜食堂很好看', '手機靜音了',
    '別吵醒他', '不打擾你了', '不要打擾他',
    '改晚班',
    '我時間晚一點再回你', '時間晚一點再回你', '時間晚一點了',
    '時間早一點比較好', '時段晚一點再說',
    '改延遲交件', '改提前下班', '改往後坐', '改延後付款', '改提早出門', '改更早起床',
    '時間晚一點下班', '時間晚一點點下班', '時間早一點出門', '時段晚一點開始',
    '改晚一點下班', '改成早一點下班', '調整晚一點開始', '改成往後延',
    '改成延後處理', '改成提前準備', '改得更早出門', '改成更早出門',
    '時間早一點叫我', '時段晚一點再訂', '改成往後延一天', '改成晚一點見',
    '時間晚一點見', '晚一點點下班',
    '時間晚一點，我晚點回你', '時間晚一點，我再出門', '時間晚一點，比較不塞車',
    '時間早一點，比較好', '時段晚一點，再說', '時間晚一點 我晚點回你',
    '時間晚一點！我晚點回你', '時間晚一點。我晚點回你', '時間晚一點了，謝謝',
    '電影有點長', '這個不好', '不要改天再約', '不要改密碼', '不用設定鬧鐘',
    '請勿打擾模式怎麼關', '勿打擾貼圖', '不要打擾我朋友', '不要打擾他了',
    '勿擾模式怎麼關', '免打擾模式怎麼關', '靜音模式怎麼關',
    '8:00到10:00要開會', '明天8:00到10:00要開會', '8:00到10:00要調整開會時間',
    '晚上11點到隔天早上8點', '晚上11點到早上8點',
    '23:00到次日7:00', '23:00到隔天7:00', '23:00到隔日7:00',
    '晚上11點到凌晨1點', '晚上11點到半夜1點',
    '下午1點到傍晚5點', '明天8:00到隔天10:00',
    '晚上十一點到早上八點',
  ];
  for (const text of texts) {
    const before = calls.length;
    const reply = await host.chat(text);
    assert.equal(calls.length, before + 1, text);
    assert.equal(reply.state.life.pendingQuietHours, null, text);
    assert.equal(reply.state.messages.at(-1).kind, 'chat', text);
    assert.equal(reply.state.messages.at(-1).text, '嗯，聽起來很累。', text);
  }

  for (const text of texts) {
    seedQuietHoursCandidate(host, '23:00', '08:00');
    const before = calls.length;
    const reply = await host.chat(text);
    assert.equal(calls.length, before + 1, text);
    assert.equal(reply.state.messages.at(-1).kind, 'chat', text);
    assert.equal(reply.state.life.pendingQuietHours, null, text);
    assert.equal(reply.state.settings.life.proactive.quietStart, '22:30', text);
    assert.equal(reply.state.settings.life.proactive.quietEnd, '07:30', text);
  }
  const agreed = await host.chat('可以');
  assert.equal(agreed.state.settings.life.proactive.quietStart, '22:30');
  assert.equal(agreed.state.settings.life.proactive.quietEnd, '07:30');
  assert.equal(agreed.state.life.pendingQuietHours, null);
  host.close();
});

test('non-fixed quiet-hours or time talk clarifies with examples, clears pending, and never writes', async (t) => {
  const { host } = makeHost(t, { host: { timezone: 'Asia/Taipei' } });
  for (const text of [
    '晚上十一點後不要吵我',
    '安靜時段改成晚一點',
    '安靜時段不要改成8:00到10:00',
    '安靜時段要不要改成23:00到07:30？',
    '安靜時段8:00到10:00，晚上11點到隔天8:00',
    '深夜不要打擾我 23:00 到 07:00',
    '請勿打擾', '請勿打擾我', '勿打擾', '勿打擾我',
    '不要打擾', '別打擾', '晚上不要打擾', '夜間不要打擾',
    '不要打擾我了', '不要打擾我啦', '不要吵我了', '不要吵我啦',
    '別吵我了', '不要吵我好不好',
    '別打擾了', '請勿打擾了', '勿打擾了', '不要打擾我啊', '別打擾我喔',
    '不要打擾我嘛', '不要吵我嘛', '不要打擾我囉', '不要打擾我唷', '不要打擾我呦',
    '不要打擾我耶', '不要打擾我欸', '不要打擾我嗎', '不要打擾我一下', '不要打擾我了謝謝',
    '不要打擾我了謝謝。',
    '不要打擾我了謝謝你', '不要打擾我謝謝你', '不要打擾謝謝你',
    '不要打擾我嘛謝謝你', '不要打擾我一下謝謝你',
    '不要打擾我了感謝', '不要打擾我了感謝你',
    '請勿打擾謝謝你', '勿打擾謝謝你', '不要打擾我一下下',
    '改成晚一點', '改晚一點', '調整成晚一點',
    '改成再晚一點', '改再晚一點', '調整成再早一點', '改得晚一點',
    '改成往後一點', '改往後一點', '調整成延後一點', '改提前一點', '改成延遲一點',
    '改得更早', '改成更早', '時間晚一點', '時間再晚一點',
    '改晚一點可以嗎', '改延後一點可以嗎', '改成往後一點可以嗎',
    '時間晚一點可以嗎', '時間晚一點可以嗎？', '時間晚一點行嗎', '時間晚一點可不可以',
    '改晚一點好嗎', '改晚一點好不好', '改晚一點可以嗎謝謝', '改晚一點好嘛', '改晚一點行不行',
    '改晚一點對嗎', '改晚一點對不對', '時間晚一點如何', '時間晚一點怎樣',
  ]) {
    seedQuietHoursCandidate(host, '23:00', '08:00');
    const unclear = await host.chat(text);
    assert.match(unclear.notice, /安靜時段改成 23:00 到 07:00/, text);
    assert.match(unclear.notice, /以後晚上十一點後不要吵我/, text);
    assert.match(unclear.notice, /深夜不要打擾我，23:00 到 07:00/, text);
    assert.equal(unclear.state.life.pendingQuietHours, null, text);
    assert.equal(unclear.state.settings.life.proactive.quietStart, '22:30', text);
    assert.equal(unclear.state.settings.life.proactive.quietEnd, '07:30', text);
    assert.equal(unclear.state.messages.at(-1).kind, 'quiet-hours-clarify', text);
    const afterClarify = await host.chat('可以');
    assert.equal(afterClarify.state.settings.life.proactive.quietStart, '22:30', text);
    assert.equal(afterClarify.state.settings.life.proactive.quietEnd, '07:30', text);
    assert.equal(afterClarify.state.life.pendingQuietHours, null, text);
  }
  for (const text of [
    '晚一點', '再晚一點', '早一點', '往後一點', '延後一點', '提前一點',
    '晚一點啦', '晚一點吧', '晚一點啊', '晚一點喔', '晚一點呢',
    '晚一點點', '早一點點', '稍微晚一點點', '稍微再早一點', '晚一點啦，謝謝',
    '晚一點了，謝謝', '晚一點了，感謝', '晚一點了謝謝', '晚一點了啦', '晚一點了吧',
  ]) {
    seedQuietHoursCandidate(host, '23:00', '08:00');
    const vague = await host.chat(text);
    assert.match(vague.notice, /安靜時段改成 23:00 到 07:00/, text);
    assert.equal(vague.state.messages.at(-1).kind, 'quiet-hours-clarify', text);
    assert.equal(vague.state.life.pendingQuietHours, null, text);
    assert.equal(vague.state.settings.life.proactive.quietStart, '22:30', text);
    assert.equal(vague.state.settings.life.proactive.quietEnd, '07:30', text);
    const afterVague = await host.chat('可以');
    assert.equal(afterVague.state.settings.life.proactive.quietStart, '22:30', text);
    assert.equal(afterVague.state.settings.life.proactive.quietEnd, '07:30', text);
    assert.equal(afterVague.state.life.pendingQuietHours, null, text);
  }
  host.close();
});

test('quiet hours reject an equal start and end', async (t) => {
  const { host } = makeHost(t, { host: { timezone: 'Asia/Taipei' } });
  await assert.rejects(
    () => host.updateSettings({ life: { proactive: { quietStart: '22:30', quietEnd: '22:30' } } }),
    /不能相同/,
  );
  assert.equal(host.state.settings.life.proactive.quietStart, '22:30');
  assert.equal(host.state.settings.life.proactive.quietEnd, '07:30');
  host.close();
});

test('deep-night priority clips or cancels host wake windows and never catches up', async (t) => {
  const clipped = makeHost(t, { host: { timezone: 'UTC' } }).host;
  const evening = new Date('2026-12-15T20:55:00.000Z');
  await clipped.updateSettings({
    life: {
      wake: { skipChance: 0, avoidTopOfHourMinutes: 0, windows: [{ start: '19:00', end: '22:00' }] },
      proactive: { quietStart: '21:00', quietEnd: '09:00' },
    },
  }, { now: evening });
  const scheduled = await clipped.tickLife({ now: evening, random: () => 0.99 });
  assert.equal(scheduled.woke, false);
  assert.equal(scheduled.wakeReason, 'scheduled');
  assert.equal(scheduled.wakeAt, '2026-12-15T20:59:00.000Z');
  const duringQuiet = await clipped.tickLife({ now: new Date('2026-12-15T21:05:00.000Z'), random: () => 0 });
  assert.equal(duringQuiet.woke, false);
  assert.equal(duringQuiet.wakeReason, 'quiet-hours');
  const afterWindow = await clipped.tickLife({ now: new Date('2026-12-15T22:05:00.000Z'), random: () => 0 });
  assert.equal(afterWindow.woke, false);
  assert.equal(afterWindow.wakeReason, 'outside-window');
  clipped.close();

  const covered = makeHost(t, { host: { timezone: 'UTC' } }).host;
  const morning = new Date('2026-12-15T09:30:00.000Z');
  await covered.updateSettings({
    life: {
      wake: { skipChance: 0, avoidTopOfHourMinutes: 0, windows: [{ start: '09:00', end: '11:30' }] },
      proactive: { quietStart: '08:00', quietEnd: '12:00' },
    },
  }, { now: morning });
  const blocked = await covered.tickLife({ now: morning, random: () => 0 });
  assert.equal(blocked.woke, false);
  assert.equal(blocked.wakeReason, 'quiet-hours');
  assert.equal(covered.snapshot().stats.wakesLife ?? 0, 0);
  const afterQuiet = await covered.tickLife({ now: new Date('2026-12-15T12:05:00.000Z'), random: () => 0 });
  assert.equal(afterQuiet.woke, false);
  assert.equal(afterQuiet.wakeReason, 'outside-window');
  assert.equal(covered.snapshot().stats.wakesLife ?? 0, 0);
  assert.ok(!covered.snapshot().messages.some((message) =>
    message.kind === 'wake-check-in' || message.kind === 'life-share'));
  covered.close();
});

test('a host wake plan interrupted by quiet hours reschedules after quiet end without catching up', async (t) => {
  const host = makeHost(t, { host: { timezone: 'UTC' } }).host;
  const start = new Date('2026-12-15T19:00:00.000Z');
  await host.updateSettings({
    life: {
      wake: { skipChance: 0, avoidTopOfHourMinutes: 0, windows: [{ start: '19:00', end: '22:00' }] },
      proactive: { quietStart: '19:45', quietEnd: '20:30' },
    },
  }, { now: start });
  const scheduled = await host.tickLife({ now: start, random: () => 30.5 / 135 });
  assert.equal(scheduled.woke, false);
  assert.equal(scheduled.wakeReason, 'scheduled');
  assert.equal(scheduled.wakeAt, '2026-12-15T19:30:00.000Z');

  const duringQuiet = await host.tickLife({
    now: new Date('2026-12-15T19:50:00.000Z'), random: () => 0,
  });
  assert.equal(duringQuiet.woke, false);
  assert.equal(duringQuiet.wakeReason, 'quiet-hours');

  const afterQuiet = await host.tickLife({
    now: new Date('2026-12-15T20:31:00.000Z'), random: () => 13.5 / 88,
  });
  assert.equal(afterQuiet.woke, false);
  assert.equal(afterQuiet.wakeReason, 'scheduled');
  assert.equal(afterQuiet.wakeAt, '2026-12-15T20:45:00.000Z');
  assert.equal(host.snapshot().stats.wakesLife ?? 0, 0);
  assert.ok(!host.snapshot().messages.some((message) =>
    message.kind === 'wake-check-in' || message.kind === 'life-share'));
  const laterWake = await host.tickLife({
    now: new Date('2026-12-15T20:45:00.000Z'), random: () => 0,
  });
  assert.equal(laterWake.woke, true);
  assert.equal(host.snapshot().stats.wakesLife, 1);
  host.close();
});

test('a host window that starts in quiet hours still rolls skipChance when no plan exists', async (t) => {
  const host = makeHost(t, { host: { timezone: 'UTC' } }).host;
  const start = new Date('2026-12-15T19:00:00.000Z');
  await host.updateSettings({
    life: {
      wake: { skipChance: 0.2, avoidTopOfHourMinutes: 0, windows: [{ start: '19:00', end: '22:00' }] },
      proactive: { quietStart: '19:00', quietEnd: '20:30' },
    },
  }, { now: start });
  const duringQuiet = await host.tickLife({
    now: new Date('2026-12-15T19:10:00.000Z'), random: () => 0.1,
  });
  assert.equal(duringQuiet.woke, false);
  assert.equal(duringQuiet.wakeReason, 'quiet-hours');
  assert.equal(host.snapshot().stats.wakesLife ?? 0, 0);
  const afterQuiet = await host.tickLife({
    now: new Date('2026-12-15T20:31:00.000Z'), random: () => 0.1,
  });
  assert.equal(afterQuiet.woke, false);
  assert.equal(afterQuiet.wakeReason, 'skipped-window');
  assert.equal(afterQuiet.wakeAt, undefined);
  const later = await host.tickLife({
    now: new Date('2026-12-15T20:45:00.000Z'), random: () => 0.9,
  });
  assert.equal(later.woke, false);
  assert.equal(later.wakeReason, 'skipped-window');
  assert.equal(host.snapshot().stats.wakesLife ?? 0, 0);
  host.close();
});

test('a host cross-midnight wake window produces only one wake across calendar days', async (t) => {
  const host = makeHost(t, { host: { timezone: 'UTC' } }).host;
  const start = new Date('2026-12-15T23:15:00.000Z');
  await host.updateSettings({
    life: {
      wake: {
        skipChance: 0,
        avoidTopOfHourMinutes: 0,
        windows: [{ start: '23:00', end: '01:00' }],
      },
      proactive: { quietStart: '23:30', quietEnd: '00:30' },
    },
  }, { now: start });
  const first = await host.tickLife({ now: start, random: () => 0 });
  assert.equal(first.woke, true);
  assert.equal(host.snapshot().stats.wakesLife, 1);
  const wakeMessagesAfterFirst = host.snapshot().messages.filter((message) =>
    message.kind === 'wake-check-in' || message.kind === 'life-share').length;

  const duringQuiet = await host.tickLife({
    now: new Date('2026-12-15T23:45:00.000Z'), random: () => 0,
  });
  assert.equal(duringQuiet.woke, false);
  assert.equal(duringQuiet.wakeReason, 'quiet-hours');
  const afterQuiet = await host.tickLife({
    now: new Date('2026-12-16T00:30:00.000Z'), random: () => 0,
  });
  assert.equal(afterQuiet.woke, false);
  assert.equal(afterQuiet.wakeReason, 'skipped-window');
  assert.equal(afterQuiet.wakeAt, undefined);
  const later = await host.tickLife({
    now: new Date('2026-12-16T00:31:00.000Z'), random: () => 0,
  });
  assert.equal(later.woke, false);
  assert.equal(later.wakeReason, 'skipped-window');
  assert.equal(host.snapshot().stats.wakesLife, 1);
  const wakeMessagesAfterLater = host.snapshot().messages.filter((message) =>
    message.kind === 'wake-check-in' || message.kind === 'life-share').length;
  assert.equal(wakeMessagesAfterLater, wakeMessagesAfterFirst);
  host.close();
});

function nodeText(node) {
  if (!node) return '';
  const own = node.textContent || '';
  const children = (node.children || []).map(nodeText).join('');
  return own + children;
}

test('host self-test runs read-only platform probes and reports plain-language success', async (t) => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    calls.push({ host: parsed.hostname, path: parsed.pathname, method: options.method || 'GET' });
    if (parsed.hostname === 'www.googleapis.com' && parsed.pathname.endsWith('/channels')) {
      return response({ items: [{ snippet: { title: 'Panda Channel' } }] });
    }
    if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/users/me') {
      return response({ data: { id: '42' } });
    }
    if (parsed.hostname === 'graph.facebook.com' && parsed.pathname.endsWith('/12345')) {
      return response({ id: '12345', name: 'Panda Page' });
    }
    return response({ error: { message: 'unexpected self-test request' } }, 500);
  };
  const { host } = makeHost(t, { fetchImpl });
  await host.updateSettings({
    credentials: {
      youtubeApiKey: 'u-yt-selftest',
      youtubeAccessToken: 'u-yt-access',
      xBearerToken: 'u-x-selftest',
      metaAccessToken: 'u-meta-selftest',
    },
    platforms: { xDailyBudgetUsd: 1, facebookPageId: '12345' },
  });
  const beforeWrites = host.companion.writeJournal.size;
  const youtube = await host.selfTest('youtube');
  assert.equal(youtube.result.ok, true);
  assert.equal(youtube.result.category, 'ok');
  assert.match(youtube.result.message, /Panda Channel/);
  assert.match(youtube.result.costNote, /不發文/);
  assert.equal(youtube.state.write.pendingDrafts.length, 0);

  const x = await host.selfTest('x');
  assert.equal(x.result.ok, true);
  assert.match(x.result.message, /US\$0\.010/);
  assert.match(x.result.message, /不發文/);
  assert.equal(host.companion.x.spentUsd, 0.01);

  const meta = await host.selfTest('meta');
  assert.equal(meta.result.ok, true);
  assert.match(meta.result.message, /Facebook 粉專/);
  assert.match(meta.result.costNote, /不發文/);

  assert.equal(calls.every((call) => call.method === 'GET'), true);
  assert.equal(host.companion.writeJournal.size, beforeWrites);
  await assert.rejects(() => host.selfTest('tiktok'), /不支援的自檢平台/);
  assert.doesNotMatch(JSON.stringify([youtube, x, meta]), /u-yt-selftest|u-x-selftest|u-meta-selftest/);
});

test('host self-test classifies a bad credential without echoing the secret', async (t) => {
  const fetchImpl = async () => response({
    error: { code: 401, message: 'Invalid API key u-yt-bad' },
  }, 401);
  const { host } = makeHost(t, { fetchImpl });
  await host.updateSettings({ credentials: { youtubeApiKey: 'u-yt-bad', youtubeAccessToken: 'u-yt-bad-access' } });
  const result = await host.selfTest('youtube');
  assert.equal(result.result.ok, false);
  assert.equal(result.result.category, 'credentials');
  assert.equal(result.result.title, '憑據錯誤');
  assert.equal('detail' in result.result, false);
  assert.equal(result.result.reminder, ERROR_REMINDER);
  assert.match(result.result.message, /請重新產生/);
  assert.doesNotMatch(JSON.stringify(result), /u-yt-bad|Invalid API key/);
});
test('host self-test redacts X bearer and Meta access token values echoed by platform errors', async (t) => {
  const fetchImpl = async (url) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'api.x.com') {
      return response({ title: 'Unauthorized', detail: 'Invalid token u-x-bad' }, 401);
    }
    if (parsed.hostname === 'graph.facebook.com') {
      return response({ error: { message: 'Invalid OAuth access token u-meta-bad' } }, 401);
    }
    return response({ error: { message: 'unexpected' } }, 500);
  };
  const { host } = makeHost(t, { fetchImpl });
  await host.updateSettings({
    credentials: { xBearerToken: 'u-x-bad', metaAccessToken: 'u-meta-bad' },
    platforms: { xDailyBudgetUsd: 1, facebookPageId: '12345' },
  });
  const x = await host.selfTest('x');
  assert.equal(x.result.category, 'credentials');
  assert.equal('detail' in x.result, false);
  assert.equal(x.result.reminder, ERROR_REMINDER);
  assert.doesNotMatch(JSON.stringify(x), /u-x-bad|Invalid token/);
  const meta = await host.selfTest('meta');
  assert.equal(meta.result.category, 'credentials');
  assert.equal('detail' in meta.result, false);
  assert.equal(meta.result.reminder, ERROR_REMINDER);
  assert.doesNotMatch(JSON.stringify(meta), /u-meta-bad|Invalid OAuth/);
});
test('host self-test with only a YouTube API key probes the key and leaves the journal unchanged', async (t) => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    calls.push({ path: parsed.pathname, method: options.method || 'GET', query: parsed.searchParams });
    return response({ items: [{ snippet: { title: 'Public Panda' } }] });
  };
  const { host } = makeHost(t, { fetchImpl });
  await host.updateSettings({ credentials: { youtubeApiKey: 'u-yt-host-key' } });
  const beforeJournal = host.companion.writeJournal.size;
  const result = await host.selfTest('youtube');
  assert.equal(result.result.ok, true);
  assert.equal(result.result.category, 'ok');
  assert.notEqual(result.result.title, '設定不完整');
  assert.match(result.result.message, /公開影片/);
  assert.equal(calls.length, 1);
  assert.match(calls[0].path, /\/videos$/);
  assert.equal(calls[0].query.get('chart'), 'mostPopular');
  assert.equal(host.companion.youtube.unitsUsed, 1);
  assert.equal(host.companion.writeJournal.size, beforeJournal);
  assert.equal(result.state.write.pendingDrafts.length, 0);
});

test('local host HTTP self-test route requires the token and returns a result', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ucp-local-host-'));
  let server;
  t.after(async () => {
    try { await server?.close(); } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  const fetchImpl = async (url) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'www.googleapis.com') {
      return response({ items: [{ snippet: { title: 'HTTP Channel' } }] });
    }
    return response({ error: 'unexpected' }, 500);
  };
  server = await startLocalHost({
    root: dir, stateDir: join(dir, 'state'), envPath: join(dir, '.env'),
    personaPath: join(dir, 'missing-persona.json'),
    examplePersonaPath: join(dir, 'missing-example.json'),
    fetchImpl, proactiveIntervalMs: 0, requestChance: 0,
  });
  const base = `http://127.0.0.1:${server.port}`;
  const token = server.host.token;
  const html = await (await fetch(`${base}/`)).text();
  for (const id of ['self-test-youtube', 'self-test-x', 'self-test-meta', 'self-test-result']) {
    assert.ok(html.includes(`id="${id}"`), id);
  }
  for (const id of [
    'life-taste-base-score', 'life-taste-liked-keyword-bonus',
    'life-taste-liked-keyword-max-matches', 'life-taste-liked-account-bonus',
    'life-taste-topic-score-step', 'life-taste-topic-score-min', 'life-taste-topic-score-max',
    'life-taste-share-desire-bonus-max', 'life-taste-mood-bonus-max',
    'life-taste-freshness-bonus-max', 'life-taste-freshness-half-life-days',
    'life-taste-response-mood-like', 'life-taste-response-mood-dislike',
    'life-taste-response-mood-ignore', 'life-taste-response-topic-like',
    'life-taste-response-topic-dislike', 'life-taste-response-topic-ignore',
  ]) {
    assert.ok(html.includes(`id="${id}"`), id);
  }
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1];
  assert.ok(script.includes('async function runSelfTest(platform)'));
  assert.ok(script.includes('self-test-result'));

  const denied = await fetch(`${base}/api/self-test`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ platform: 'youtube' }),
  });
  assert.equal(denied.status, 403);
  await server.host.updateSettings({ credentials: { youtubeApiKey: 'u-yt-http', youtubeAccessToken: 'test-token' } });
  const ok = await fetch(`${base}/api/self-test`, {
    method: 'POST',
    headers: { 'x-ucp-token': token, 'content-type': 'application/json' },
    body: JSON.stringify({ platform: 'youtube' }),
  });
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.result.ok, true);
  assert.match(body.result.message, /HTTP Channel/);
  assert.ok(body.state);
});

test('host taste weights are saved, validated, and applied to the life loop', async (t) => {
  const { host } = makeHost(t);
  const updated = await host.updateSettings({
    life: {
      taste: {
        baseScore: 12,
        likedKeywordBonus: 8,
        likedKeywordMaxMatches: 5,
        likedAccountBonus: 9,
        topicScoreStep: 3,
        topicScoreMin: -10,
        topicScoreMax: 10,
        shareDesireBonusMax: 7,
        moodBonusMax: 4,
        freshnessBonusMax: 6,
        freshnessHalfLifeDays: 1.5,
        responseMoodLike: 0.3,
        responseMoodDislike: -0.4,
        responseMoodIgnore: 0,
        responseTopicLike: 2,
        responseTopicDislike: -2,
        responseTopicIgnore: -0.5,
      },
    },
  });
  assert.equal(updated.state.settings.life.taste.baseScore, 12);
  assert.equal(updated.state.settings.life.taste.responseMoodLike, 0.3);
  assert.equal(updated.state.settings.life.taste.freshnessHalfLifeDays, 1.5);
  assert.equal(host.snapshot().settings.life.taste.likedKeywordMaxMatches, 5);
  await assert.rejects(
    () => host.updateSettings({ life: { taste: { baseScore: -1 } } }),
    /口味基本分/);
  await assert.rejects(
    () => host.updateSettings({ life: { taste: { topicScoreMax: -1 } } }),
    /主題分數上限/);
  await assert.rejects(
    () => host.updateSettings({ life: { taste: { responseMoodLike: 2 } } }),
    /喜歡時心情變化/);
  await assert.rejects(
    () => host.updateSettings({ life: { taste: { unknownKey: 1 } } }),
    /不支援的生活設定：taste.unknownKey/);
  // The effective loop policy reflects the saved values.
  const life = host.snapshot().life;
  assert.equal(life.policy.taste.baseScore, 12);
  assert.equal(life.policy.taste.responseMoodDelta.like, 0.3);
});

test('windowsill footprint includes write records with estimate and actual usage separated', async (t) => {
  const { host } = makeHost(t);
  await host.updateSettings({
    credentials: { metaAccessToken: 'test-token' },
  });
  const pending = await host.companion.writes.submit(
    { platform: 'facebook', action: 'post', accountId: '123', text: 'footprint draft' });
  assert.equal(pending.status, 'pending');
  const payload = host.windowsillDay();
  assert.equal(payload.writesTotal, 1);
  assert.equal(payload.writes.length, 1);
  assert.equal(payload.writes[0].id, pending.id);
  assert.equal(payload.writes[0].costEstimate.kind, 'none');
  assert.equal(payload.writes[0].actualUsage.source, 'not-dispatched');
  assert.equal(payload.writes[0].actualUsage.amount, 0);
  const snapshot = host.snapshot();
  assert.equal(snapshot.write.pendingDrafts[0].costEstimate.kind, 'none');
  assert.equal(snapshot.write.pendingDrafts[0].actualUsage.source, 'not-dispatched');
});

test('settings save race: newer edits win over a stale save response, including quiet hours', async (t) => {
  const { host } = makeHost(t);
  await host.updateSettings({ life: { share: { threshold: 60 } } });
  const html = await (async () => {
    const server = await startLocalHost({
      root: join(tempDir(t), 'server'), stateDir: join(tempDir(t), 'state'),
      envPath: join(tempDir(t), '.env'), personaPath: join(tempDir(t), 'missing.json'),
      examplePersonaPath: join(tempDir(t), 'missing-example.json'),
      fetchImpl: async () => localOk('好。'), proactiveIntervalMs: 0, requestChance: 0,
    });
    try {
      return await (await fetch(`http://127.0.0.1:${server.port}/`)).text();
    } finally {
      await server.close();
    }
  })();
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1];
  const state = quietPageState('22:30', '07:30');
  state.settings.life.share = { threshold: 60, recordThreshold: 30, topicCooldownDays: 7 };
  const page = await runPageScript(script, state);
  const threshold = page.document.getElementById('life-share-threshold');
  assert.equal(threshold.value, '60');
  // User edits to 70 and presses save; the request snapshot is 70.
  threshold.value = '70';
  threshold.dispatch('input');
  page.page.lastSentSettings.set('life-share-threshold', { value: '70', checked: false });
  // While the request is in flight, the user changes it again to 80.
  threshold.value = '80';
  threshold.dispatch('input');
  const stale = quietPageState('22:30', '07:30');
  stale.settings.life.share = { threshold: 70, recordThreshold: 30, topicCooldownDays: 7 };
  page.page.renderState(stale, { sync: true, saved: true });
  assert.equal(threshold.value, '80');
  assert.equal(page.page.settingsFieldDirty.has('life-share-threshold'), true);
  // A later save whose response matches the last edit clears the dirty mark.
  page.page.lastSentSettings.set('life-share-threshold', { value: '80', checked: false });
  const fresh = quietPageState('22:30', '07:30');
  fresh.settings.life.share = { threshold: 80, recordThreshold: 30, topicCooldownDays: 7 };
  page.page.renderState(fresh, { sync: true, saved: true });
  assert.equal(threshold.value, '80');
  assert.equal(page.page.settingsFieldDirty.has('life-share-threshold'), false);

  // Same rule for a quiet-hours field: a newer edit survives a stale response.
  const start = page.document.getElementById('life-proactive-quiet-start');
  start.value = '23:00';
  start.dispatch('input');
  page.page.lastSentSettings.set('life-proactive-quiet-start', { value: '23:00', checked: false });
  start.value = '23:30';
  start.dispatch('input');
  const staleQuiet = quietPageState('23:00', '07:30');
  page.page.renderState(staleQuiet, { sync: true, saved: true });
  assert.equal(start.value, '23:30');
  assert.equal(page.page.quietFieldDirty.has('life-proactive-quiet-start'), true);
  page.page.lastSentSettings.set('life-proactive-quiet-start', { value: '23:30', checked: false });
  const freshQuiet = quietPageState('23:30', '07:30');
  page.page.renderState(freshQuiet, { sync: true, saved: true });
  assert.equal(start.value, '23:30');
  assert.equal(page.page.quietFieldDirty.has('life-proactive-quiet-start'), false);
  host.close();
});

test('UI renders self-test results and separates estimated from actual costs', async (t) => {
  const { host } = makeHost(t);
  await host.updateSettings({ credentials: { xBearerToken: 'u-x-ui' }, platforms: { xDailyBudgetUsd: 1 } });
  const server = await startLocalHost({
    root: join(tempDir(t), 'server2'), stateDir: join(tempDir(t), 'state2'),
    envPath: join(tempDir(t), '.env2'), personaPath: join(tempDir(t), 'missing2.json'),
    examplePersonaPath: join(tempDir(t), 'missing-example2.json'),
    fetchImpl: async (url) => {
      if (String(url).includes('/users/me')) return response({ data: { id: '42' } });
      return localOk('好。');
    },
    proactiveIntervalMs: 0, requestChance: 0,
  });
  try {
    const html = await (await fetch(`http://127.0.0.1:${server.port}/`)).text();
    const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1];
    const state = quietPageState('22:30', '07:30');
    const page = await runPageScript(script, state, {
      fetchExtra: async (path, options) => {
        if (path === '/api/self-test') {
          const body = JSON.parse(options.body);
          return {
            ok: true, status: 200,
            json: async () => ({
              result: {
                platform: body.platform,
                ok: true,
                category: 'ok',
                title: '連線成功',
                message: 'X 連線成功：已確認授權帳號（ID 42）',
                detail: null,
                costNote: '本次費用上限 US$0.010，不發文。',
              },
              state,
            }),
          };
        }
        return null;
      },
    });
    await page.page.runSelfTest('x');
    const resultBox = page.document.getElementById('self-test-result');
    assert.match(resultBox.textContent, /連線成功/);
    assert.match(resultBox.textContent, /US\$0\.010/);
    assert.match(resultBox.textContent, /不發文/);
    const selfTestCall = page.fetchCalls.find((call) => call.path === '/api/self-test');
    assert.ok(selfTestCall);
    assert.equal(JSON.parse(selfTestCall.options.body).platform, 'x');

    const pairPending = page.page.formatCostPair(
      { kind: 'x-usd', amount: 0.015 },
      { kind: 'x-usd', amount: 0, source: 'not-dispatched' });
    assert.match(pairPending, /預估 US\$0\.015/);
    assert.match(pairPending, /實際 US\$0\.000（尚未送出，未計費）/);
    const pairSent = page.page.formatCostPair(
      { kind: 'x-usd', amount: 0.015 },
      { kind: 'x-usd', amount: 0.015, source: 'local-ledger' });
    assert.match(pairSent, /預估 US\$0\.015/);
    assert.match(pairSent, /實際 US\$0\.015（本機帳本估算，平台未回報）/);
    assert.match(pairSent, /預估.*｜.*實際/);

    page.page.renderDrafts({
      pendingDrafts: [{
        id: 'draft-1', platform: 'x', action: 'post', status: 'pending', text: 'hello',
        costEstimate: { kind: 'x-usd', amount: 0.015 },
        actualUsage: { kind: 'x-usd', amount: 0, source: 'not-dispatched' },
      }],
      unknownDrafts: [],
    });
    const draftsText = nodeText(page.document.getElementById('draft-list'));
    assert.match(draftsText, /預估 US\$0\.015/);
    assert.match(draftsText, /實際 US\$0\.000/);

    page.page.renderWindowsill({
      day: { date: '2026-01-01', seen: [], appointments: [], thoughts: [], diary: [] },
      days: ['2026-01-01'],
      quietHours: { start: '22:30', end: '07:30', timezone: 'Asia/Taipei' },
      writes: [{
        platform: 'x', action: 'post', status: 'sent', text: 'hello',
        costEstimate: { kind: 'x-usd', amount: 0.015 },
        actualUsage: { kind: 'x-usd', amount: 0.015, source: 'local-ledger' },
      }],
    });
    const windowsillText = nodeText(page.document.getElementById('windowsill-view'));
    assert.match(windowsillText, /寫入足跡（預估與實際分開）（1）/);
    assert.match(windowsillText, /預估 US\$0\.015/);
    assert.match(windowsillText, /實際 US\$0\.015（本機帳本估算，平台未回報）/);
  } finally {
    await server.close();
    host.close();
  }
});

test('UI ignores an older state poll that arrives after a successful settings save', async (t) => {
  const { host } = makeHost(t);
  await host.updateSettings({ life: { proactive: { quietStart: '22:30', quietEnd: '07:30' } } });
  const server = await startLocalHost({
    root: join(tempDir(t), 'server-race'), stateDir: join(tempDir(t), 'state-race'),
    envPath: join(tempDir(t), '.env-race'), personaPath: join(tempDir(t), 'missing-race.json'),
    examplePersonaPath: join(tempDir(t), 'missing-example-race.json'),
    fetchImpl: async () => localOk('好。'), proactiveIntervalMs: 0, requestChance: 0,
  });
  let html;
  try {
    html = await (await fetch(`http://127.0.0.1:${server.port}/`)).text();
  } finally {
    await server.close();
  }
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1];
  const initial = host.snapshot();
  const staleState = structuredClone(initial);
  staleState.settings.life.proactive.quietStart = '22:30';
  const savedState = structuredClone(initial);
  savedState.settings.life.proactive.quietStart = '23:30';
  let stateCalls = 0;
  let resolvePoll;
  let resolveSave;
  const page = await runPageScript(script, initial, {
    fetchExtra: async (path) => {
      if (path === '/api/state') {
        stateCalls += 1;
        if (stateCalls === 1) return { ok: true, status: 200, json: async () => initial };
        return new Promise((resolve) => { resolvePoll = resolve; });
      }
      if (path === '/api/settings') {
        return new Promise((resolve) => { resolveSave = resolve; });
      }
      return null;
    },
  });
  const start = page.document.getElementById('life-proactive-quiet-start');
  assert.equal(start.value, '22:30');
  start.value = '23:30';
  start.dispatch('input');
  const pollPromise = page.page.refresh(false);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(resolvePoll, 'background poll should reach /api/state');
  page.document.getElementById('save-settings').dispatch('click');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(resolveSave, 'save should reach /api/settings');
  resolveSave({ ok: true, status: 200, json: async () => ({ message: '已儲存。', state: savedState }) });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(start.value, '23:30');
  assert.equal(page.page.quietFieldDirty.has('life-proactive-quiet-start'), false);
  resolvePoll({ ok: true, status: 200, json: async () => staleState });
  await pollPromise;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(start.value, '23:30');
  assert.equal(page.page.quietFieldDirty.has('life-proactive-quiet-start'), false);
  host.close();
});

test('UI blocks a state poll started during save but accepts one started after the save response', async (t) => {
  const { host } = makeHost(t);
  await host.updateSettings({ life: { proactive: { quietStart: '22:30', quietEnd: '07:30' } } });
  const server = await startLocalHost({
    root: join(tempDir(t), 'server-poll-after-save'), stateDir: join(tempDir(t), 'state-poll-after-save'),
    envPath: join(tempDir(t), '.env-poll-after-save'), personaPath: join(tempDir(t), 'missing-poll-after-save.json'),
    examplePersonaPath: join(tempDir(t), 'missing-example-poll-after-save.json'),
    fetchImpl: async () => localOk('好。'), proactiveIntervalMs: 0, requestChance: 0,
  });
  let html;
  try {
    html = await (await fetch(`http://127.0.0.1:${server.port}/`)).text();
  } finally {
    await server.close();
  }
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1];
  const initial = host.snapshot();
  const staleState = structuredClone(initial);
  const savedState = structuredClone(initial);
  savedState.settings.life.proactive.quietStart = '23:30';
  const laterState = structuredClone(initial);
  laterState.settings.life.proactive.quietStart = '00:15';
  let stateCalls = 0;
  let resolveSave;
  let resolvePoll;
  let resolveLaterPoll;
  const page = await runPageScript(script, initial, {
    fetchExtra: async (path) => {
      if (path === '/api/state') {
        stateCalls += 1;
        if (stateCalls === 1) return { ok: true, status: 200, json: async () => initial };
        if (stateCalls === 2) return new Promise((resolve) => { resolvePoll = resolve; });
        return new Promise((resolve) => { resolveLaterPoll = resolve; });
      }
      if (path === '/api/settings') return new Promise((resolve) => { resolveSave = resolve; });
      return null;
    },
  });
  const start = page.document.getElementById('life-proactive-quiet-start');
  assert.equal(start.value, '22:30');
  start.value = '23:30';
  start.dispatch('input');
  page.document.getElementById('save-settings').dispatch('click');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(resolveSave, 'save should reach /api/settings');
  const pollPromise = page.page.refresh(false);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(resolvePoll, 'poll started during save should reach /api/state');
  resolveSave({ ok: true, status: 200, json: async () => ({ message: '已儲存。', state: savedState }) });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(start.value, '23:30');
  assert.equal(page.page.quietFieldDirty.has('life-proactive-quiet-start'), false);
  resolvePoll({ ok: true, status: 200, json: async () => staleState });
  await pollPromise;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(start.value, '23:30');
  assert.equal(page.page.quietFieldDirty.has('life-proactive-quiet-start'), false);
  const laterPromise = page.page.refresh(false);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(resolveLaterPoll, 'poll started after save should reach /api/state');
  resolveLaterPoll({ ok: true, status: 200, json: async () => laterState });
  await laterPromise;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(start.value, '00:15');
  assert.equal(page.page.quietFieldDirty.has('life-proactive-quiet-start'), false);
  host.close();
});

test('UI keeps saved quiet hours when a stale chat response ends with an old quiet-hours-updated message', async (t) => {
  const { host } = makeHost(t);
  await host.updateSettings({ life: { proactive: { quietStart: '22:30', quietEnd: '07:30' } } });
  const server = await startLocalHost({
    root: join(tempDir(t), 'server-stale-quiet-chat'), stateDir: join(tempDir(t), 'state-stale-quiet-chat'),
    envPath: join(tempDir(t), '.env-stale-quiet-chat'), personaPath: join(tempDir(t), 'missing-stale-quiet-chat.json'),
    examplePersonaPath: join(tempDir(t), 'missing-example-stale-quiet-chat.json'),
    fetchImpl: async () => localOk('好。'), proactiveIntervalMs: 0, requestChance: 0,
  });
  let html;
  try {
    html = await (await fetch(`http://127.0.0.1:${server.port}/`)).text();
  } finally {
    await server.close();
  }
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1];
  const initial = host.snapshot();
  const savedState = structuredClone(initial);
  savedState.settings.life.proactive.quietStart = '23:30';
  const staleChatState = structuredClone(initial);
  staleChatState.messages = [
    ...(initial.messages || []),
    { role: 'companion', text: '安靜時段已改為 22:30–隔天07:30。', kind: 'quiet-hours-updated' },
  ];
  let resolveSave;
  let resolveChat;
  const page = await runPageScript(script, initial, {
    fetchExtra: async (path) => {
      if (path === '/api/settings') return new Promise((resolve) => { resolveSave = resolve; });
      if (path === '/api/chat') return new Promise((resolve) => { resolveChat = resolve; });
      return null;
    },
  });
  const start = page.document.getElementById('life-proactive-quiet-start');
  start.value = '23:30';
  start.dispatch('input');
  page.document.getElementById('save-settings').dispatch('click');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(resolveSave, 'save should reach /api/settings');
  const chatInput = page.document.getElementById('chat-input');
  chatInput.value = '嗨';
  page.document.getElementById('chat-form').dispatch('submit');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(resolveChat, 'chat should reach /api/chat');
  resolveSave({ ok: true, status: 200, json: async () => ({ message: '已儲存。', state: savedState }) });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(start.value, '23:30');
  resolveChat({ ok: true, status: 200, json: async () => ({ state: staleChatState }) });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(start.value, '23:30');
  assert.equal(page.page.quietFieldDirty.has('life-proactive-quiet-start'), false);
  host.close();
});

test('UI renders a chat reply sent during save without overwriting the saved quiet hours', async (t) => {
  const { host } = makeHost(t);
  await host.updateSettings({ life: { proactive: { quietStart: '22:30', quietEnd: '07:30' } } });
  const server = await startLocalHost({
    root: join(tempDir(t), 'server-chat-race'), stateDir: join(tempDir(t), 'state-chat-race'),
    envPath: join(tempDir(t), '.env-chat-race'), personaPath: join(tempDir(t), 'missing-chat-race.json'),
    examplePersonaPath: join(tempDir(t), 'missing-example-chat-race.json'),
    fetchImpl: async () => localOk('好。'), proactiveIntervalMs: 0, requestChance: 0,
  });
  let html;
  try {
    html = await (await fetch(`http://127.0.0.1:${server.port}/`)).text();
  } finally {
    await server.close();
  }
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1];
  const initial = host.snapshot();
  const savedState = structuredClone(initial);
  savedState.settings.life.proactive.quietStart = '23:30';
  const chatState = structuredClone(initial);
  chatState.messages = [
    { role: 'user', text: '嗨', kind: 'chat' },
    { role: 'companion', text: '哈囉，我在。', kind: 'chat' },
  ];
  let resolveSave;
  let resolveChat;
  const page = await runPageScript(script, initial, {
    fetchExtra: async (path) => {
      if (path === '/api/settings') return new Promise((resolve) => { resolveSave = resolve; });
      if (path === '/api/chat') return new Promise((resolve) => { resolveChat = resolve; });
      return null;
    },
  });
  const start = page.document.getElementById('life-proactive-quiet-start');
  const end = page.document.getElementById('life-proactive-quiet-end');
  start.value = '23:30';
  start.dispatch('input');
  page.document.getElementById('save-settings').dispatch('click');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(resolveSave, 'save should reach /api/settings');
  const chatInput = page.document.getElementById('chat-input');
  chatInput.value = '嗨';
  page.document.getElementById('chat-form').dispatch('submit');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(resolveChat, 'chat should reach /api/chat');
  resolveSave({ ok: true, status: 200, json: async () => ({ message: '已儲存。', state: savedState }) });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(start.value, '23:30');
  assert.equal(end.value, '07:30');
  resolveChat({ ok: true, status: 200, json: async () => ({ state: chatState }) });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.match(nodeText(page.document.getElementById('messages')), /哈囉，我在。/);
  assert.equal(start.value, '23:30');
  assert.equal(end.value, '07:30');
  assert.equal(page.page.quietFieldDirty.has('life-proactive-quiet-start'), false);
  host.close();
});

test('UI disables self-test buttons while a probe runs and reports the total writes count', async (t) => {
  const { host } = makeHost(t);
  const server = await startLocalHost({
    root: join(tempDir(t), 'server-ui'), stateDir: join(tempDir(t), 'state-ui'),
    envPath: join(tempDir(t), '.env-ui'), personaPath: join(tempDir(t), 'missing-ui.json'),
    examplePersonaPath: join(tempDir(t), 'missing-example-ui.json'),
    fetchImpl: async () => localOk('好。'), proactiveIntervalMs: 0, requestChance: 0,
  });
  let html;
  try {
    html = await (await fetch(`http://127.0.0.1:${server.port}/`)).text();
  } finally {
    await server.close();
  }
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1];
  const state = quietPageState('22:30', '07:30');
  let resolveSelfTest;
  const page = await runPageScript(script, state, {
    fetchExtra: async (path) => {
      if (path === '/api/self-test') {
        return new Promise((resolve) => { resolveSelfTest = resolve; });
      }
      return null;
    },
  });
  const buttons = ['self-test-youtube', 'self-test-x', 'self-test-meta']
    .map((id) => page.document.getElementById(id));
  const resultBox = page.document.getElementById('self-test-result');
  const running = page.page.runSelfTest('x');
  assert.equal(buttons.every((button) => button.disabled), true);
  assert.match(resultBox.textContent, /自檢中/);
  const before = page.fetchCalls.filter((call) => call.path === '/api/self-test').length;
  await page.page.runSelfTest('meta');
  assert.equal(page.fetchCalls.filter((call) => call.path === '/api/self-test').length, before);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.ok(resolveSelfTest, 'self-test request should reach /api/self-test');
  resolveSelfTest({
    ok: true, status: 200,
    json: async () => ({
      result: { ok: true, category: 'ok', title: '連線成功', message: 'X 連線成功' },
      state,
    }),
  });
  await running;
  assert.equal(buttons.every((button) => !button.disabled), true);
  assert.match(resultBox.textContent, /連線成功/);

  page.page.renderWindowsill({
    day: { date: '2026-01-01', seen: [], appointments: [], thoughts: [], diary: [] },
    days: ['2026-01-01'],
    quietHours: { start: '22:30', end: '07:30', timezone: 'Asia/Taipei' },
    writes: [{
      platform: 'x', action: 'post', status: 'sent', text: 'hello',
      costEstimate: { kind: 'x-usd', amount: 0.015 },
      actualUsage: { kind: 'x-usd', amount: 0.015, source: 'local-ledger' },
    }],
    writesTotal: 250,
  });
  const windowsillText = nodeText(page.document.getElementById('windowsill-view'));
  assert.match(windowsillText, /寫入足跡（預估與實際分開）（顯示 1 \/ 共 250 筆）/);
  host.close();
});

test('UI self-test failure shows only the plain-language category, advice, and fixed reminder', async () => {
  const html = renderLocalHostHtml({ token: 'ui-test-token', nonce: 'ui-test-nonce' });
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1];
  const state = quietPageState('22:30', '07:30');
  const raw = '401 Invalid API key raw-platform-secret';
  const page = await runPageScript(script, state, {
    fetchExtra: async (path) => {
      if (path === '/api/self-test') {
        return {
          ok: true, status: 200,
          json: async () => ({
            result: {
              platform: 'youtube',
              ok: false,
              category: 'credentials',
              title: '憑據錯誤',
              message: 'YouTube 憑據錯誤或已失效：請重新產生 API key／OAuth 授權。',
              detail: raw,
              reminder: ERROR_REMINDER,
              costNote: '只讀取，不發文、不建立留言或按讚。',
            },
            state,
          }),
        };
      }
      return null;
    },
  });
  await page.page.runSelfTest('youtube');
  const text = page.document.getElementById('self-test-result').textContent;
  assert.match(text, /憑據錯誤/);
  assert.match(text, /請重新產生 API key/);
  assert.ok(text.includes(ERROR_REMINDER));
  assert.doesNotMatch(text, /raw-platform-secret|Invalid API key/);
});

test('UI windowsill errors show only safe categories and the fixed reminder', async () => {
  const html = renderLocalHostHtml({ token: 'ui-test-token', nonce: 'ui-test-nonce' });
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1];
  const state = quietPageState('22:30', '07:30');
  const page = await runPageScript(script, state);
  page.page.renderWindowsill({
    day: {
      date: '2026-01-01',
      seen: [
        { platform: 'youtube', title: '讀取失敗範例', readError: '憑據錯誤' },
        { platform: 'x', title: '舊資料範例', readError: 'raw-platform-secret' },
      ],
      appointments: [],
      thoughts: [],
      diary: [],
    },
    days: ['2026-01-01'],
    quietHours: { start: '22:30', end: '07:30', timezone: 'Asia/Taipei' },
    writes: [
      {
        platform: 'x', action: 'post', status: 'failed', error: '其他問題',
        costEstimate: null, actualUsage: null,
      },
      {
        platform: 'meta', action: 'comment', status: 'failed', error: 'raw-platform-secret',
        costEstimate: null, actualUsage: null,
      },
    ],
  });
  const text = nodeText(page.document.getElementById('windowsill-view'));
  assert.match(text, /讀取失敗：憑據錯誤：請重新產生 API key/);
  assert.match(text, /讀取失敗：其他問題：請稍後再試/);
  assert.match(text, /錯誤：其他問題：請稍後再試/);
  assert.ok(text.includes(ERROR_REMINDER));
  assert.doesNotMatch(text, /raw-platform-secret/);
});

test('UI settings save failure hides raw server and platform error text', async (t) => {
  const { host } = makeHost(t);
  const html = renderLocalHostHtml({ token: 'ui-test-token', nonce: 'ui-test-nonce' });
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1];
  const state = host.snapshot();
  const raw = 'raw-platform-secret Invalid API key';
  const page = await runPageScript(script, state, {
    fetchExtra: async (path) => {
      if (path === '/api/settings') {
        return {
          ok: false, status: 400,
          json: async () => ({
            error: raw,
            errorCategory: 'credentials',
            errorTitle: '憑據錯誤',
            errorAdvice: raw,
            errorReminder: ERROR_REMINDER,
          }),
        };
      }
      return null;
    },
  });
  page.document.getElementById('save-settings').dispatch('click');
  await new Promise((resolve) => setTimeout(resolve, 0));
  const text = page.document.getElementById('settings-message').textContent;
  assert.match(text, /儲存失敗/);
  assert.match(text, /憑據錯誤/);
  assert.match(text, /請重新產生 API key/);
  assert.ok(text.includes(ERROR_REMINDER));
  assert.doesNotMatch(text, /raw-platform-secret|Invalid API key/);
  host.close();
});

test('local host HTTP error payloads carry safe categories and no raw platform text', async (t) => {
  const dir = tempDir(t);
  const raw = 'Invalid API key raw-platform-secret';
  const fetchImpl = async () => response({
    error: { code: 401, message: raw },
  }, 401);
  const server = await startLocalHost({
    root: join(dir, 'server'), stateDir: join(dir, 'state'), envPath: join(dir, '.env'),
    personaPath: join(dir, 'missing-persona.json'),
    examplePersonaPath: join(dir, 'missing-example.json'),
    fetchImpl, proactiveIntervalMs: 0, requestChance: 0,
  });
  try {
    await server.host.updateSettings({
      credentials: { youtubeApiKey: 'u-yt-raw', youtubeAccessToken: 'u-yt-raw-acc' },
    });
    const base = `http://127.0.0.1:${server.port}`;
    const token = server.host.token;
    const selfTest = await fetch(`${base}/api/self-test`, {
      method: 'POST',
      headers: { 'x-ucp-token': token, 'content-type': 'application/json' },
      body: JSON.stringify({ platform: 'youtube' }),
    });
    assert.equal(selfTest.status, 200);
    const selfTestBody = await selfTest.json();
    assert.equal(selfTestBody.result.category, 'credentials');
    assert.equal(selfTestBody.result.reminder, ERROR_REMINDER);
    assert.equal('detail' in selfTestBody.result, false);
    assert.doesNotMatch(JSON.stringify(selfTestBody), /raw-platform-secret|Invalid API key/);

    const badRequest = await fetch(`${base}/api/self-test`, {
      method: 'POST',
      headers: { 'x-ucp-token': token, 'content-type': 'application/json' },
      body: JSON.stringify({ platform: 'raw-platform-secret' }),
    });
    assert.equal(badRequest.status, 400);
    const badBody = await badRequest.json();
    assert.equal(typeof badBody.errorCategory, 'string');
    assert.equal(typeof badBody.errorTitle, 'string');
    assert.equal(typeof badBody.errorAdvice, 'string');
    assert.equal(badBody.errorReminder, ERROR_REMINDER);
    assert.doesNotMatch(JSON.stringify(badBody), /raw-platform-secret/);

    const safe = server.host.errorMessage(new Error(raw));
    assert.match(safe, /其他問題/);
    assert.doesNotMatch(safe, /raw-platform-secret|Invalid API key/);
  } finally {
    await server.close();
  }
});

test('host write failures keep only category labels in journal, footprint, and state files', async (t) => {
  const now = new Date(2026, 11, 15, 10, 17);
  const raw = 'platform rejected raw-platform-secret';
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/tweets'
        && options.method === 'POST') {
      return response({ title: 'Bad Request', detail: raw }, 400);
    }
    return failure(429);
  };
  const { host, dir } = makeHost(t, { fetchImpl, now: () => now });
  await host.updateSettings({
    credentials: { xBearerToken: 'u-x-raw-record' },
    platforms: { xDailyBudgetUsd: 5 },
  }, { now });
  const draft = await host.companion.writes.submit(
    { platform: 'x', action: 'post', text: '失敗紀錄測試' }, { mode: 'pending' });
  const confirmed = await host.confirmDraft(draft.id, { now: new Date(now.getTime() + 1000) });
  assert.equal(confirmed.record.status, 'failed');
  assert.equal(confirmed.record.error, '其他問題');
  assert.equal(host.companion.writes.get(draft.id).error, '其他問題');
  const windowsill = host.windowsillDay('2026-12-15');
  const write = windowsill.writes.find((entry) => entry.id === draft.id);
  assert.ok(write);
  assert.equal(write.error, '其他問題');
  assert.ok(Number.isFinite(Date.parse(write.errorAt)));
  assert.equal(write.errorPlatform, 'x');
  assert.equal(write.errorSurface, '窗台');
  assert.equal(write.errorCategory, '其他問題');
  const hostStateText = readFileSync(join(dir, 'state', 'host', 'state.json'), 'utf8');
  const coreStateText = readFileSync(join(dir, 'state', 'core', 'state.json'), 'utf8');
  for (const text of [
    hostStateText, coreStateText, JSON.stringify(host.snapshot()), JSON.stringify(windowsill),
  ]) {
    assert.doesNotMatch(text, /raw-platform-secret/);
  }
  assert.match(coreStateText, /"errorPlatform": "x"/);
  assert.match(coreStateText, /"errorSurface": "窗台"/);
  host.close();
});

test('chat and wake model failures show safe category, advice, and fixed reminder without raw text', async (t) => {
  const raw = 'raw-model-secret Invalid API key';
  const fetchImpl = async () => response({ error: { message: raw } }, 401);
  const now = new Date('2026-01-01T12:00:00.000Z');
  const { host } = makeHost(t, { fetchImpl, now: () => now });
  const reply = await host.chat('嗨', { now });
  assert.equal(reply.noticeKind, 'error');
  assert.equal(reply.noticeCategory, 'credentials');
  assert.equal(reply.noticeReminder, ERROR_REMINDER);
  assert.match(reply.notice, /憑據錯誤/);
  assert.match(reply.notice, /請重新產生 API key/);
  assert.ok(reply.notice.includes(ERROR_REMINDER));
  assert.equal(reply.errorCategory, '憑據錯誤');
  assert.equal(reply.errorPlatform, 'local');
  assert.equal(reply.errorSurface, '聊天');
  assert.ok(Number.isFinite(Date.parse(reply.errorAt)));
  assert.doesNotMatch(JSON.stringify(reply), /raw-model-secret|Invalid API key/);

  const wake = await host.wake({ now: new Date(now.getTime() + 60_000) });
  assert.equal(wake.woke, false);
  assert.equal(wake.noticeKind, 'error');
  assert.equal(wake.noticeCategory, 'credentials');
  assert.match(wake.notice, /憑據錯誤/);
  assert.match(wake.notice, /請重新產生 API key/);
  assert.ok(wake.notice.includes(ERROR_REMINDER));
  assert.equal(wake.errorSurface, '叫醒');
  assert.doesNotMatch(JSON.stringify(wake), /raw-model-secret|Invalid API key/);
  host.close();
});

test('chat setup and blocked errors write four-column system records without raw error text', async (t) => {
  const { host, dir } = makeHost(t);
  await host.updateSettings({ provider: 'openai', model: 'gpt-4o-mini' });
  const setupReply = await host.chat('嗨');
  const setupMessage = setupReply.state.messages.at(-1);
  assert.equal(setupMessage.kind, 'setup');
  assert.equal(setupMessage.text, '');
  assert.equal(setupMessage.errorCategory, '其他問題');
  assert.ok(Number.isFinite(Date.parse(setupMessage.errorAt)));
  assert.equal(setupMessage.errorPlatform, 'openai');
  assert.equal(setupMessage.errorSurface, '聊天紀錄');
  assert.equal(setupReply.noticeKind, 'error');
  assert.ok(setupReply.notice.includes(ERROR_REMINDER));
  assert.match(setupReply.notice, /模型還沒準備好/);
  const setupStateText = readFileSync(join(dir, 'state', 'host', 'state.json'), 'utf8');
  assert.match(setupStateText, /"errorSurface": "聊天紀錄"/);
  assert.doesNotMatch(setupStateText, /raw-model-secret/);
  host.close();

  const secretText = 'sk-' + '1234567890abcdef1234';
  const { host: blockedHost, dir: blockedDir } = makeHost(t, {
    fetchImpl: async () => localOk(secretText),
  });
  const blocked = await blockedHost.chat('嗨');
  const blockedMessage = blocked.state.messages.at(-1);
  assert.equal(blockedMessage.kind, 'blocked');
  assert.equal(blockedMessage.text, '');
  assert.equal(blockedMessage.errorCategory, '其他問題');
  assert.ok(Number.isFinite(Date.parse(blockedMessage.errorAt)));
  assert.equal(blockedMessage.errorPlatform, 'local');
  assert.equal(blockedMessage.errorSurface, '聊天紀錄');
  assert.equal(blocked.noticeKind, 'error');
  assert.ok(blocked.notice.includes(ERROR_REMINDER));
  assert.equal(JSON.stringify(blocked).includes(secretText), false);
  const blockedStateText = readFileSync(join(blockedDir, 'state', 'host', 'state.json'), 'utf8');
  assert.equal(blockedStateText.includes(secretText), false);
  blockedHost.close();
});

test('normal chat replies, wake greetings, and info notices carry no error reminder', async (t) => {
  const { host } = makeHost(t, { fetchImpl: async () => localOk('正常回覆。') });
  const reply = await host.chat('嗨');
  assert.equal(reply.notice, null);
  assert.equal(reply.state.messages.at(-1).text, '正常回覆。');
  assert.equal(JSON.stringify(reply).includes(ERROR_REMINDER), false);

  host.state.sleep.sleeping = true;
  host.state.sleep.since = '2026-01-01T11:00:00.000Z';
  const wake = await host.wake();
  assert.equal(wake.woke, true);
  assert.equal(wake.noticeKind, 'info');
  assert.equal(wake.notice, '角色醒了。');
  assert.equal(wake.state.messages.at(-1).kind, 'wake-greeting');
  assert.equal(JSON.stringify(wake).includes(ERROR_REMINDER), false);

  host.state.sleep.sleeping = true;
  host.state.sleep.lastProbeAt = '2026-01-01T12:00:00.000Z';
  const sleeping = await host.chat('嗨', { now: new Date('2026-01-01T12:00:01.000Z') });
  assert.equal(sleeping.noticeKind, 'info');
  assert.equal(sleeping.notice, '角色正在睡覺，現在沒有回覆。');
  assert.equal(sleeping.notice.includes(ERROR_REMINDER), false);
  host.close();
});

test('legacy windowsill read errors become four safe columns and raw text is not kept', async (t) => {
  const { host, dir } = makeHost(t);
  host.close();
  const payload = readHostState(dir);
  payload.lifeLoop = {
    ...(payload.lifeLoop ?? {}),
    windowsill: {
      nextId: 2,
      days: {
        '2026-01-01': {
          seen: [{
            id: 'life-1',
            at: '2026-01-01T00:00:00.000Z',
            platform: 'youtube',
            title: '舊資料範例',
            url: null,
            whyShare: '值得分享',
            source: {
              platform: 'youtube',
              id: 'legacy-video',
              url: null,
              observedAt: '2026-01-01T00:00:00.000Z',
            },
            limited: true,
            limitedReason: 'read-failed',
            score: null,
            topics: [],
            readError: 'raw-platform-secret',
            readErrorPlatform: 'x',
          }],
          appointments: [],
          thoughts: [],
          diary: null,
        },
      },
    },
  };
  new StateStore({ directory: join(dir, 'state', 'host') }).save(payload);
  const restarted = new LocalCompanionHost({
    root: dir,
    stateDir: join(dir, 'state'),
    envPath: join(dir, '.env'),
    personaPath: join(dir, 'missing-persona.json'),
    examplePersonaPath: join(dir, 'missing-example.json'),
    fetchImpl: async () => localOk('好。'),
    now: () => new Date('2026-01-01T12:00:00.000Z'),
    proactiveIntervalMs: 0,
    requestChance: 0,
  });
  try {
    const day = restarted.windowsillDay('2026-01-01');
    const seen = day.day.seen[0];
    assert.equal(seen.readError, '其他問題');
    assert.equal(seen.errorCategory, '其他問題');
    assert.ok(Number.isFinite(Date.parse(seen.errorAt)));
    assert.equal(seen.errorPlatform, 'youtube');
    assert.equal(seen.errorSurface, '窗台');
    assert.equal(Object.keys(seen).includes('readErrorPlatform'), false);
    assert.doesNotMatch(JSON.stringify(day), /raw-platform-secret|readErrorPlatform/);
    restarted.save();
    const stateText = readFileSync(join(dir, 'state', 'host', 'state.json'), 'utf8');
    assert.doesNotMatch(stateText, /raw-platform-secret|readErrorPlatform/);
    assert.match(stateText, /"errorSurface": "窗台"/);
  } finally {
    restarted.close();
  }
});

test('UI chat and wake errors use the shared notice format while normal replies carry no reminder', async () => {
  const html = renderLocalHostHtml({ token: 'ui-test-token', nonce: 'ui-test-nonce' });
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1];
  const state = quietPageState('22:30', '07:30');
  const raw = 'raw-platform-secret Invalid API key';
  const errorPayload = {
    noticeKind: 'error',
    noticeCategory: 'credentials',
    noticeTitle: '憑據錯誤',
    noticeAdvice: '請重新產生 API key／OAuth 授權或存取權杖。',
    noticeReminder: ERROR_REMINDER,
    noticePrefix: '模型還沒準備好',
    notice: '模型還沒準備好：憑據錯誤：請重新產生 API key／OAuth 授權或存取權杖。\\n' + ERROR_REMINDER,
    state,
  };
  let wakeCalls = 0;
  const page = await runPageScript(script, state, {
    fetchExtra: async (path, options) => {
      if (path === '/api/chat') {
        const body = JSON.parse(options.body);
        if (body.text === '正常') {
          return {
            ok: true, status: 200,
            json: async () => ({
              notice: null,
              state: {
                ...state,
                messages: [
                  { role: 'user', text: '正常', kind: 'chat' },
                  { role: 'companion', text: '正常回覆。', kind: 'chat' },
                ],
              },
            }),
          };
        }
        return { ok: true, status: 200, json: async () => errorPayload };
      }
      if (path === '/api/wake') {
        wakeCalls += 1;
        if (wakeCalls === 1) {
          return { ok: true, status: 200, json: async () => ({ ...errorPayload, noticePrefix: '無法叫醒' }) };
        }
        return {
          ok: true, status: 200,
          json: async () => ({ noticeKind: 'info', notice: '角色醒了。', state }),
        };
      }
      return null;
    },
  });
  const chatInput = page.document.getElementById('chat-input');
  chatInput.value = '嗨';
  page.document.getElementById('chat-form').dispatch('submit');
  await new Promise((resolve) => setTimeout(resolve, 0));
  let chatError = page.document.getElementById('chat-error').textContent;
  assert.match(chatError, /模型還沒準備好/);
  assert.match(chatError, /憑據錯誤/);
  assert.match(chatError, /請重新產生 API key/);
  assert.ok(chatError.includes(ERROR_REMINDER));
  assert.doesNotMatch(chatError, /raw-platform-secret|Invalid API key/);

  chatInput.value = '正常';
  page.document.getElementById('chat-form').dispatch('submit');
  await new Promise((resolve) => setTimeout(resolve, 0));
  chatError = page.document.getElementById('chat-error').textContent;
  assert.equal(chatError, '');
  const messagesText = nodeText(page.document.getElementById('messages'));
  assert.match(messagesText, /正常回覆。/);
  assert.equal(messagesText.includes(ERROR_REMINDER), false);

  page.document.getElementById('wake-button').dispatch('click');
  await new Promise((resolve) => setTimeout(resolve, 0));
  chatError = page.document.getElementById('chat-error').textContent;
  assert.match(chatError, /無法叫醒/);
  assert.match(chatError, /憑據錯誤/);
  assert.match(chatError, /請重新產生 API key/);
  assert.ok(chatError.includes(ERROR_REMINDER));
  assert.doesNotMatch(chatError, /raw-platform-secret|Invalid API key/);

  page.document.getElementById('wake-button').dispatch('click');
  await new Promise((resolve) => setTimeout(resolve, 0));
  chatError = page.document.getElementById('chat-error').textContent;
  assert.equal(chatError, '角色醒了。');
  assert.equal(chatError.includes(ERROR_REMINDER), false);
});

test('UI chat record system errors show safe category, advice, and fixed reminder without raw text', async () => {
  const html = renderLocalHostHtml({ token: 'ui-test-token', nonce: 'ui-test-nonce' });
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1];
  const state = quietPageState('22:30', '07:30');
  state.messages = [
    { role: 'user', text: '嗨', kind: 'chat' },
    {
      role: 'system',
      text: 'raw-platform-secret Invalid API key',
      kind: 'setup',
      errorCategory: '憑據錯誤',
      errorAt: '2026-01-01T12:00:00.000Z',
      errorPlatform: 'openai',
      errorSurface: '聊天紀錄',
    },
    { role: 'companion', text: '正常回覆。', kind: 'chat' },
  ];
  const page = await runPageScript(script, state);
  page.page.renderState(state, { sync: false });
  const text = nodeText(page.document.getElementById('messages'));
  assert.match(text, /憑據錯誤/);
  assert.match(text, /請重新產生 API key/);
  assert.ok(text.includes(ERROR_REMINDER));
  assert.match(text, /正常回覆。/);
  assert.doesNotMatch(text, /raw-platform-secret|Invalid API key/);
});
test('B1 host diary failure entries use exactly the four safe columns', async (t) => {
  const now = new Date(2026, 11, 15, 10, 17);
  const raw = 'raw-diary-secret Invalid API key';
  const assertDiaryEntry = (entry, { platform = 'x', surface = '窗台' } = {}) => {
    assert.deepEqual(
      Object.keys(entry).sort(),
      ['errorAt', 'errorCategory', 'errorPlatform', 'errorSurface'],
    );
    assert.ok(['憑據錯誤', '權限不足', '額度用完', '網路問題', '其他問題']
      .includes(entry.errorCategory));
    assert.ok(Number.isFinite(Date.parse(entry.errorAt)));
    assert.equal(entry.errorPlatform, platform);
    assert.equal(entry.errorSurface, surface);
    assert.equal(JSON.stringify(entry).includes('raw-diary-secret'), false);
    assert.equal('text' in entry, false);
    assert.equal('kind' in entry, false);
    assert.equal('at' in entry, false);
  };

  const unknownHost = makeHost(t, {
    now: () => now,
    fetchImpl: async (url, options = {}) => {
      const parsed = new URL(String(url));
      if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/tweets'
          && options.method === 'POST') {
        return response({ title: 'Server Error', detail: raw }, 500);
      }
      return failure(429);
    },
  });
  await unknownHost.host.updateSettings({
    credentials: { xBearerToken: 'u-x-diary-unk' },
    platforms: { xDailyBudgetUsd: 5 },
  }, { now });
  const unknownDraft = await unknownHost.host.companion.writes.submit(
    { platform: 'x', action: 'post', text: '結果不明日記測試' }, { mode: 'pending' });
  const confirmed = await unknownHost.host.confirmDraft(
    unknownDraft.id, { now: new Date(now.getTime() + 1000) });
  assert.equal(confirmed.record.status, 'unknown');
  assertDiaryEntry(unknownHost.host.state.diary.at(-1));
  assertDiaryEntry(readHostState(unknownHost.dir).diary.at(-1));
  unknownHost.host.close();

  const runAutoPost = async (status) => {
    const made = makeHost(t, {
      now: () => now,
      random: () => 0,
      fetchImpl: async (url, options = {}) => {
        const parsed = new URL(String(url));
        if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/users/456/tweets') {
          return response({
            data: [{
              id: '555', text: '熊貓 竹子 第一則',
              created_at: '2026-12-15T09:55:00Z', author_id: '456',
            }],
          });
        }
        if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/tweets'
            && options.method === 'POST') {
          return response({ title: 'Platform Error', detail: raw }, status);
        }
        return failure(429);
      },
    });
    await made.host.updateSettings({
      credentials: { xBearerToken: 'u-x-diary-auto' },
      platforms: { xTrackedAccounts: ['456'], xDailyBudgetUsd: 5 },
      taste: { likedKeywords: ['熊貓'] },
      writeMode: 'auto',
      life: {
        wake: { skipChance: 0 },
        share: { threshold: 20, recordThreshold: 0, topicCooldownDays: 0 },
      },
    }, { now });
    await made.host.tickLife({ now, random: () => 0 });
    return made;
  };

  const failed = await runAutoPost(400);
  const failedRecord = failed.host.companion.writes.list().find((entry) => entry.status === 'failed');
  assert.ok(failedRecord);
  assertDiaryEntry(failed.host.state.diary.filter((entry) => 'errorCategory' in entry).at(-1));
  assertDiaryEntry(readHostState(failed.dir).diary.filter((entry) => 'errorCategory' in entry).at(-1));
  assert.doesNotMatch(readFileSync(join(failed.dir, 'state', 'host', 'state.json'), 'utf8'), /raw-diary-secret/);
  failed.host.close();

  const unknownAuto = await runAutoPost(500);
  const unknownRecord = unknownAuto.host.companion.writes.list().find((entry) => entry.status === 'unknown');
  assert.ok(unknownRecord);
  assertDiaryEntry(unknownAuto.host.state.diary.filter((entry) => 'errorCategory' in entry).at(-1));
  unknownAuto.host.close();

  const throwing = makeHost(t, {
    now: () => now,
    random: () => 0,
    fetchImpl: async (url) => {
      const parsed = new URL(String(url));
      if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/users/456/tweets') {
        return response({
          data: [{
            id: '555', text: '熊貓 竹子 第一則',
            created_at: '2026-12-15T09:55:00Z', author_id: '456',
          }],
        });
      }
      return failure(429);
    },
  });
  await throwing.host.updateSettings({
    credentials: { xBearerToken: 'u-x-diary-throw' },
    platforms: { xTrackedAccounts: ['456'], xDailyBudgetUsd: 5 },
    taste: { likedKeywords: ['熊貓'] },
    writeMode: 'auto',
    life: {
      wake: { skipChance: 0 },
      share: { threshold: 20, recordThreshold: 0, topicCooldownDays: 0 },
    },
  }, { now });
  throwing.host.companion.writes.submit = async () => {
    throw new Error('raw-sync-secret');
  };
  await throwing.host.tickLife({ now, random: () => 0 });
  assertDiaryEntry(throwing.host.state.diary.filter((entry) => 'errorCategory' in entry).at(-1));
  assertDiaryEntry(readHostState(throwing.dir).diary.filter((entry) => 'errorCategory' in entry).at(-1));
  assert.doesNotMatch(readFileSync(join(throwing.dir, 'state', 'host', 'state.json'), 'utf8'), /raw-sync-secret/);
  throwing.host.close();
});
test('B2 settings draft errors use the shared category, advice, and fixed reminder without raw text', async () => {
  const html = renderLocalHostHtml({ token: 'ui-test-token', nonce: 'ui-test-nonce' });
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1];
  const state = quietPageState('22:30', '07:30');
  const page = await runPageScript(script, state);
  page.page.renderDrafts({
    pendingDrafts: [{
      id: 'draft-pending-error', platform: 'x', action: 'post', status: 'pending',
      text: '待確認草稿', errorCategory: 'quota',
      error: 'raw-platform-secret Invalid API key', raw: 'raw-platform-secret',
    }],
    unknownDrafts: [{
      id: 'draft-unknown', platform: 'x', action: 'post', status: 'unknown',
      text: '結果不明草稿', errorCategory: 'credentials',
      error: 'raw-platform-secret Invalid API key', raw: 'raw-platform-secret',
    }],
  });
  const text = nodeText(page.document.getElementById('draft-list'));
  assert.match(text, /草稿尚未送出：額度用完：請等額度重置/);
  assert.match(text, /結果不明：憑據錯誤：請重新產生 API key/);
  assert.match(text, /永不自動重發，請先到平台人工核對/);
  assert.equal(text.split(ERROR_REMINDER).length - 1, 2);
  assert.doesNotMatch(text, /raw-platform-secret|Invalid API key/);
});
test('N1 self-test UI puts the cost note after the reminder and avoids duplicate success prefixes', async () => {
  const html = renderLocalHostHtml({ token: 'ui-test-token', nonce: 'ui-test-nonce' });
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1];
  const state = quietPageState('22:30', '07:30');
  let calls = 0;
  const page = await runPageScript(script, state, {
    fetchExtra: async (path) => {
      if (path !== '/api/self-test') return null;
      calls += 1;
      if (calls === 1) {
        return {
          ok: true, status: 200,
          json: async () => ({
            result: {
              ok: false, category: 'quota', title: '額度用完',
              message: 'raw-platform-secret Invalid API key',
              detail: 'raw-platform-secret', costNote: 'X 費用上限 US$0.010',
            },
            state,
          }),
        };
      }
      return {
        ok: true, status: 200,
        json: async () => ({
          result: {
            ok: true, category: 'ok', title: '連線成功', message: 'YouTube 連線成功',
          },
          state,
        }),
      };
    },
  });
  const box = page.document.getElementById('self-test-result');
  await page.page.runSelfTest('x');
  const failedText = box.textContent;
  assert.match(failedText, /額度用完/);
  assert.match(failedText, /請等額度重置/);
  assert.ok(failedText.includes(ERROR_REMINDER));
  assert.ok(failedText.indexOf(ERROR_REMINDER) < failedText.indexOf('X 費用上限 US$0.010'));
  assert.doesNotMatch(failedText, /raw-platform-secret|Invalid API key/);
  await page.page.runSelfTest('youtube');
  assert.equal(box.textContent, 'YouTube 連線成功');
  assert.doesNotMatch(box.textContent, /連線成功：YouTube 連線成功/);
});
test('N2 invalid persona warnings omit raw parser text and file contents', (t) => {
  const dir = tempDir(t);
  const personaPath = join(dir, 'persona.json');
  writeFileSync(personaPath, '{"name":"raw-persona-secret", broken');
  const host = new LocalCompanionHost({
    root: dir,
    stateDir: join(dir, 'state'),
    envPath: join(dir, '.env'),
    personaPath,
    examplePersonaPath: join(dir, 'missing-example.json'),
    fetchImpl: async () => localOk('好。'),
    now: () => new Date('2026-01-01T12:00:00.000Z'),
    proactiveIntervalMs: 0,
    requestChance: 0,
  });
  try {
    assert.match(host.warning, /無法使用/);
    assert.doesNotMatch(host.warning, /raw-persona-secret|Unexpected token|JSON at position|broken/);
    assert.doesNotMatch(JSON.stringify(host.snapshot()), /raw-persona-secret|Unexpected token|JSON at position/);
  } finally {
    host.close();
  }
});
test('N3 model error time stays fixed across later snapshots', async (t) => {
  let current = new Date('2026-01-01T12:00:00.000Z');
  const { host } = makeHost(t, { now: () => new Date(current) });
  await host.updateSettings({ provider: 'openai', model: 'gpt-4o-mini' }, { now: current });
  const first = host.snapshot().model.errorRecord;
  assert.ok(first);
  assert.equal(first.errorAt, current.toISOString());
  assert.equal(first.errorSurface, '設定');
  current = new Date(current.getTime() + 10 * 60_000);
  const second = host.snapshot().model.errorRecord;
  assert.equal(second.errorAt, first.errorAt);
  assert.equal(second.errorCategory, first.errorCategory);
  assert.equal(second.errorSurface, '設定');
  current = new Date(current.getTime() + 10 * 60_000);
  await host.updateSettings({ writeMode: 'pending' }, { now: current });
  const rebuilt = host.snapshot().model.errorRecord;
  assert.ok(rebuilt);
  assert.equal(rebuilt.errorAt, first.errorAt);
  assert.equal(rebuilt.errorCategory, first.errorCategory);
  assert.equal(rebuilt.errorSurface, '設定');
  host.close();
});
test('N4 legacy chat system errors use shared setup advice and the fixed reminder without raw text', async () => {
  const html = renderLocalHostHtml({ token: 'ui-test-token', nonce: 'ui-test-nonce' });
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1];
  const state = quietPageState('22:30', '07:30');
  const page = await runPageScript(script, state);
  page.page.renderMessages([
    { role: 'system', kind: 'setup', text: 'raw-platform-secret 模型還沒準備好' },
    { role: 'system', kind: 'blocked', text: 'raw-platform-secret 尚未設定模型' },
  ]);
  const text = nodeText(page.document.getElementById('messages'));
  assert.equal(text.split('其他問題：請補上缺少的憑據').length - 1, 2);
  assert.equal(text.split(ERROR_REMINDER).length - 1, 2);
  assert.doesNotMatch(text, /raw-platform-secret|模型還沒準備好|尚未設定模型/);
});
test('N5 journal and windowsill JSON use only the four error columns while legacy readers still work', async (t) => {
  const now = new Date(2026, 11, 15, 10, 17);
  const raw = 'raw-serial-secret Invalid API key';
  const { host } = makeHost(t, {
    now: () => now,
    fetchImpl: async (url, options = {}) => {
      const parsed = new URL(String(url));
      if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/tweets'
          && options.method === 'POST') {
        return response({ title: 'Server Error', detail: raw }, 500);
      }
      return failure(429);
    },
  });
  await host.updateSettings({
    credentials: { xBearerToken: 'u-x-n5-serial' },
    platforms: { xDailyBudgetUsd: 5 },
  }, { now });
  const draft = await host.companion.writes.submit(
    { platform: 'x', action: 'post', text: '序列化測試' }, { mode: 'pending' });
  await host.confirmDraft(draft.id, { now: new Date(now.getTime() + 1000) });
  const record = host.companion.writes.get(draft.id);
  assert.equal(record.error, record.errorCategory);
  assert.equal(Object.keys(record).includes('error'), false);
  const recordJson = JSON.stringify(record);
  assert.match(recordJson, /"errorCategory"/);
  assert.doesNotMatch(recordJson, /"error"\s*:/);
  assert.doesNotMatch(recordJson, /raw-serial-secret/);
  host.close();

  const legacy = makeHost(t);
  legacy.host.close();
  const payload = readHostState(legacy.dir);
  payload.lifeLoop = {
    ...(payload.lifeLoop ?? {}),
    windowsill: {
      nextId: 2,
      days: {
        '2026-12-15': {
          seen: [{
            id: 'life-1',
            at: '2026-12-15T00:00:00.000Z',
            platform: 'youtube',
            title: '舊資料範例',
            url: null,
            whyShare: '值得分享',
            source: {
              platform: 'youtube',
              id: 'legacy-video-n5',
              url: null,
              observedAt: '2026-12-15T00:00:00.000Z',
            },
            limited: true,
            limitedReason: 'read-failed',
            score: null,
            topics: [],
            readError: 'raw-serial-secret',
          }],
          appointments: [],
          thoughts: [],
          diary: null,
        },
      },
    },
  };
  new StateStore({ directory: join(legacy.dir, 'state', 'host') }).save(payload);
  const restarted = new LocalCompanionHost({
    root: legacy.dir,
    stateDir: join(legacy.dir, 'state'),
    envPath: join(legacy.dir, '.env'),
    personaPath: join(legacy.dir, 'missing-persona.json'),
    examplePersonaPath: join(legacy.dir, 'missing-example.json'),
    fetchImpl: async () => localOk('好。'),
    now: () => new Date('2026-12-15T12:00:00.000Z'),
    proactiveIntervalMs: 0,
    requestChance: 0,
  });
  try {
    const day = restarted.windowsillDay('2026-12-15');
    const seen = day.day.seen[0];
    assert.ok(seen);
    assert.equal(seen.readError, seen.errorCategory);
    assert.equal(Object.keys(seen).includes('readError'), false);
    const seenJson = JSON.stringify(seen);
    assert.match(seenJson, /"errorCategory"/);
    assert.doesNotMatch(seenJson, /"readError"/);
    assert.doesNotMatch(seenJson, /raw-serial-secret/);
    const coreState = readFileSync(join(legacy.dir, 'state', 'core', 'state.json'), 'utf8');
    assert.doesNotMatch(coreState, /"readError"/);
    assert.doesNotMatch(coreState, /raw-serial-secret/);
  } finally {
    restarted.close();
  }
});


test('serialized windowsill write errors show category, advice, and reminder only for failed and unknown writes', async (t) => {
  const now = new Date(2026, 11, 15, 10, 17);
  const raw = 'raw-platform-secret Bad Request';
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/tweets'
        && options.method === 'POST') {
      const body = String(options.body || '');
      if (body.includes('失敗草稿')) return response({ title: 'Bad Request', detail: raw }, 400);
      if (body.includes('不明草稿')) return response({ title: 'Server Error', detail: raw }, 500);
      return response({ data: { id: '777' } });
    }
    return failure(429);
  };
  const { host } = makeHost(t, { now: () => now, fetchImpl });
  await host.updateSettings({
    credentials: { xBearerToken: 'u-x-windowsill' },
    platforms: { xDailyBudgetUsd: 5 },
    life: { writes: { dailyPlatformPostLimit: 10, dailyTotalPostLimit: 20 } },
  }, { now });
  const submit = (text) => host.companion.writes.submit(
    { platform: 'x', action: 'post', text }, { mode: 'pending' });
  const failedDraft = await submit('失敗草稿');
  const failed = await host.confirmDraft(failedDraft.id, { now: new Date(now.getTime() + 1000) });
  assert.equal(failed.record.status, 'failed');
  const unknownDraft = await submit('不明草稿');
  const unknown = await host.confirmDraft(unknownDraft.id, { now: new Date(now.getTime() + 2000) });
  assert.equal(unknown.record.status, 'unknown');
  const sentDraft = await submit('已送出草稿');
  const sent = await host.confirmDraft(sentDraft.id, { now: new Date(now.getTime() + 3000) });
  assert.equal(sent.record.status, 'sent');
  await submit('待確認草稿');

  const serialized = JSON.parse(JSON.stringify(host.windowsillDay('2026-12-15')));
  const failedEntry = serialized.writes.find((entry) => entry.id === failedDraft.id);
  assert.ok(failedEntry);
  assert.equal('error' in failedEntry, false);
  assert.equal(failedEntry.errorCategory, '其他問題');
  assert.ok(Number.isFinite(Date.parse(failedEntry.errorAt)));
  assert.equal(failedEntry.errorPlatform, 'x');
  assert.equal(failedEntry.errorSurface, '窗台');
  assert.doesNotMatch(JSON.stringify(serialized), /raw-platform-secret/);

  const html = renderLocalHostHtml({ token: 'ui-test-token', nonce: 'ui-test-nonce' });
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1];
  const state = quietPageState('22:30', '07:30');
  const page = await runPageScript(script, state);
  page.page.renderWindowsill(serialized);
  const box = page.document.getElementById('windowsill-view');
  const writesSection = box.children.at(-1);
  const lines = writesSection.children.slice(1).map((node) => node.textContent);
  const lineFor = (text) => lines.find((line) => line.includes(text));
  for (const text of ['失敗草稿', '不明草稿']) {
    const line = lineFor(text);
    assert.ok(line);
    assert.match(line, /錯誤：其他問題：請稍後再試；若持續失敗，請確認平台設定與憑據狀態。/);
    assert.ok(line.includes(ERROR_REMINDER));
    assert.doesNotMatch(line, /raw-platform-secret|Bad Request/);
  }
  for (const text of ['已送出草稿', '待確認草稿']) {
    const line = lineFor(text);
    assert.ok(line);
    assert.equal(line.includes(ERROR_REMINDER), false);
    assert.equal(line.includes('錯誤：'), false);
  }
  host.close();
});

test('legacy setup chat record normalizes on restart and renders config advice with reminder', async (t) => {
  const { host, dir } = makeHost(t);
  host.close();
  const payload = readHostState(dir);
  payload.messages = [{
    id: 'msg-legacy-setup',
    role: 'system',
    kind: 'setup',
    text: '模型還沒準備好：raw-platform-secret Invalid API key',
    at: '2026-01-01T11:00:00.000Z',
  }];
  new StateStore({ directory: join(dir, 'state', 'host') }).save(payload);
  const restarted = new LocalCompanionHost({
    root: dir,
    stateDir: join(dir, 'state'),
    envPath: join(dir, '.env'),
    personaPath: join(dir, 'missing-persona.json'),
    examplePersonaPath: join(dir, 'missing-example.json'),
    fetchImpl: async () => localOk('好。'),
    now: () => new Date('2026-01-01T12:00:00.000Z'),
    proactiveIntervalMs: 0,
    requestChance: 0,
  });
  try {
    const messages = restarted.snapshot().messages;
    assert.equal(messages.length, 1);
    const message = messages[0];
    assert.equal(message.kind, 'setup');
    assert.equal(message.text, '');
    assert.equal(message.errorCategory, '其他問題');
    assert.ok(Number.isFinite(Date.parse(message.errorAt)));
    assert.equal(message.errorPlatform, 'local');
    assert.equal(message.errorSurface, '聊天紀錄');
    assert.doesNotMatch(JSON.stringify(message), /raw-platform-secret|Invalid API key/);
    restarted.save();
    const stateText = readFileSync(join(dir, 'state', 'host', 'state.json'), 'utf8');
    assert.doesNotMatch(stateText, /raw-platform-secret/);

    const html = renderLocalHostHtml({ token: 'ui-test-token', nonce: 'ui-test-nonce' });
    const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1];
    const state = quietPageState('22:30', '07:30');
    const page = await runPageScript(script, state);
    page.page.renderMessages(JSON.parse(JSON.stringify(messages)));
    const text = nodeText(page.document.getElementById('messages'));
    assert.match(text, /其他問題：請補上缺少的憑據、OAuth 授權、帳號 ID 或設定欄位。/);
    assert.ok(text.includes(ERROR_REMINDER));
    assert.doesNotMatch(text, /raw-platform-secret|Invalid API key|模型還沒準備好/);
  } finally {
    restarted.close();
  }
});

test('legacy diary failures migrate to four columns while normal diary entries stay unchanged', async (t) => {
  const { host, dir } = makeHost(t);
  host.close();
  const payload = readHostState(dir);
  payload.diary = [
    { at: '2026-01-01T01:00:00.000Z', kind: 'diary', text: '平台發文結果不明：raw-platform-secret' },
    { at: '2026-01-01T02:00:00.000Z', kind: 'diary', text: '平台發文失敗：raw-platform-secret' },
    { at: '2026-01-01T03:00:00.000Z', kind: 'diary', text: '平台同步失敗（x，其他問題）raw-platform-secret' },
    { at: '2026-01-01T04:00:00.000Z', kind: 'diary', text: '平台同步失敗：raw-platform-secret' },
    { at: '2026-01-01T05:00:00.000Z', kind: 'note', text: '正常日記內容' },
  ];
  new StateStore({ directory: join(dir, 'state', 'host') }).save(payload);
  const restarted = new LocalCompanionHost({
    root: dir,
    stateDir: join(dir, 'state'),
    envPath: join(dir, '.env'),
    personaPath: join(dir, 'missing-persona.json'),
    examplePersonaPath: join(dir, 'missing-example.json'),
    fetchImpl: async () => localOk('好。'),
    now: () => new Date('2026-01-01T12:00:00.000Z'),
    proactiveIntervalMs: 0,
    requestChance: 0,
  });
  try {
    const diary = restarted.state.diary;
    assert.equal(diary.length, 5);
    for (const entry of diary.slice(0, 4)) {
      assert.deepEqual(
        Object.keys(entry).sort(),
        ['errorAt', 'errorCategory', 'errorPlatform', 'errorSurface'],
      );
      assert.equal(entry.errorCategory, '其他問題');
      assert.equal(entry.errorSurface, '窗台');
      assert.ok(Number.isFinite(Date.parse(entry.errorAt)));
    }
    assert.equal(diary[2].errorPlatform, 'x');
    assert.equal(diary[0].errorPlatform, 'local');
    assert.deepEqual(diary[4], {
      at: '2026-01-01T05:00:00.000Z',
      kind: 'note',
      text: '正常日記內容',
    });
    assert.doesNotMatch(JSON.stringify(diary), /raw-platform-secret/);
    restarted.save();
    const stateText = readFileSync(join(dir, 'state', 'host', 'state.json'), 'utf8');
    assert.doesNotMatch(stateText, /raw-platform-secret/);
  } finally {
    restarted.close();
  }
});

test('self-test X no-budget UI keeps safe prefix, US$0.010 cap, and cost note after reminder', async (t) => {
  const { host } = makeHost(t);
  await host.updateSettings({
    credentials: { xBearerToken: 'u-x-budget' },
    platforms: { xDailyBudgetUsd: 0 },
  });
  const { result } = await host.selfTest('x');
  assert.equal(result.ok, false);
  assert.equal(result.category, 'config');
  assert.match(result.prefix, /X 每日預算需大於 0 才能自檢/);
  assert.match(result.prefix, /US\$0\.010/);
  assert.ok(result.message.includes(result.prefix));
  assert.ok(result.message.includes(ERROR_REMINDER));
  assert.equal(result.reminder, ERROR_REMINDER);
  assert.doesNotMatch(JSON.stringify(result), /raw-platform-secret|Invalid API key/);

  const html = renderLocalHostHtml({ token: 'ui-test-token', nonce: 'ui-test-nonce' });
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1];
  const state = quietPageState('22:30', '07:30');
  const page = await runPageScript(script, state, {
    fetchExtra: async (path) => {
      if (path !== '/api/self-test') return null;
      return { ok: true, status: 200, json: async () => ({ result, state }) };
    },
  });
  await page.page.runSelfTest('x');
  const text = page.document.getElementById('self-test-result').textContent;
  assert.match(text, /X 每日預算需大於 0 才能自檢/);
  assert.match(text, /US\$0\.010/);
  assert.match(text, /其他問題/);
  assert.match(text, /請補上缺少的憑據/);
  assert.ok(text.includes(ERROR_REMINDER));
  assert.ok(text.indexOf(ERROR_REMINDER) < text.indexOf(result.costNote));
  host.close();
});

test('host read failures keep four safe columns and do not expose legacy readError aliases', async (t) => {
  const now = new Date(2026, 11, 15, 10, 17);
  const raw = 'raw-platform-secret Invalid API key';
  const { host, dir } = makeHost(t, {
    now: () => now,
    random: () => 0,
    fetchImpl: async (url) => {
      const parsed = new URL(String(url));
      if (parsed.hostname === 'www.googleapis.com' && parsed.pathname.endsWith('/search')) {
        return response({ error: { message: raw } }, 401);
      }
      return failure(429);
    },
  });
  await host.updateSettings({
    credentials: { youtubeApiKey: 'u-yt-read' },
    platforms: { youtubeKeywords: ['熊貓'] },
    life: { wake: { skipChance: 0 } },
  }, { now });
  const originalDecide = LifeLoop.prototype.decideContent;
  const captured = [];
  LifeLoop.prototype.decideContent = function captureDecide(item, ...args) {
    captured.push(item);
    return originalDecide.call(this, item, ...args);
  };
  try {
    const tick = await host.tickLife({ now, random: () => 0 });
    assert.equal(tick.woke, true);
  } finally {
    LifeLoop.prototype.decideContent = originalDecide;
  }
  const readItem = captured.find((entry) => entry.title === '平台讀取失敗');
  assert.ok(readItem);
  assert.equal(readItem.errorCategory, '憑據錯誤');
  assert.equal(readItem.errorPlatform, 'youtube');
  assert.equal(readItem.errorSurface, '窗台');
  assert.equal(readItem.errorAt, now.toISOString());
  assert.equal(Object.keys(readItem).includes('readError'), false);
  assert.equal(Object.keys(readItem).includes('readErrorAt'), false);
  assert.equal(Object.keys(readItem).includes('readErrorSurface'), false);
  assert.doesNotMatch(JSON.stringify(readItem), /readError|raw-platform-secret/);
  const day = host.windowsillDay('2026-12-15');
  const serialized = JSON.stringify(day);
  assert.doesNotMatch(serialized, /"readError"|raw-platform-secret/);
  const stateText = readFileSync(join(dir, 'state', 'host', 'state.json'), 'utf8');
  assert.doesNotMatch(stateText, /"readError"|raw-platform-secret/);
  host.close();
});

test('crisis chat short-circuits the model, returns Taiwan resources, and clears pending state without deleting settings', async (t) => {
  let current = new Date('2026-01-01T12:00:00.000Z');
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return localOk('平常回覆');
  };
  const { host, dir } = makeHost(t, {
    fetchImpl,
    now: () => current,
    requestChance: 1,
    random: () => 0,
  });
  const pending = host.requestTracker.maybeTrigger('sleep', { now: current });
  assert.ok(pending, 'pending sleep request should be created');
  host.state.sleep.requestLine = pending.line;
  seedQuietHoursCandidate(host);
  const beforeSettings = JSON.stringify(host.state.settings);
  const crisisText = '我真的不想活了，我想死';
  const result = await host.chat(crisisText, { now: current });
  assert.equal(result.crisis, true);
  assert.equal(calls.length, 0, 'crisis must not call the model');
  assert.equal(host.requestTracker.isPending('sleep'), false);
  assert.equal(host.state.sleep.requestLine, null);
  assert.equal(host.state.pendingQuietHours, null);
  assert.equal(JSON.stringify(host.state.settings), beforeSettings);
  assert.equal(host.state.settings.requests.sleep.enabled, true);
  assert.equal(result.wellbeing.region, 'taiwan');
  assert.deepEqual(result.wellbeing.resources, [
    { name: '安心專線', number: '1925' },
    { name: '生命線', number: '1995' },
    { name: '張老師', number: '1980' },
    { name: '立即危險', number: '110／119' },
  ]);
  const supportMessage = result.state.messages.find((message) => message.kind === 'wellbeing-crisis');
  assert.ok(supportMessage);
  for (const token of ['安心專線：1925', '生命線：1995', '張老師：1980', '立即危險：110／119']) {
    assert.ok(supportMessage.text.includes(token), token);
  }
  assert.equal(supportMessage.text.includes(ERROR_REMINDER), false);
  assert.equal(result.state.messages.some((message) => message.kind === 'wellbeing-crisis-user'), false);
  assert.equal(result.state.messages.some((message) => message.text.includes(crisisText)), false);
  assert.deepEqual(result.state.wellbeingEvents, [{ level: 'crisis', at: current.toISOString() }]);
  assert.equal(result.state.wellbeingEvents.every((event) => (
    Object.keys(event).sort().join(',') === 'at,level'
  )), true);
  assert.equal(JSON.stringify(result.state).includes(crisisText), false);
  assert.equal(JSON.stringify(host.snapshot()).includes(crisisText), false);
  assert.equal(JSON.stringify(readHostState(dir)).includes(crisisText), false);
  const stateText = readFileSync(join(dir, 'state', 'host', 'state.json'), 'utf8');
  assert.equal(stateText.includes(crisisText), false);
  assert.equal(stateText.includes('wellbeing-crisis-user'), false);
  assert.equal(JSON.stringify(readHostState(dir)).includes('pendingQuietHours'), true);
  // A following normal chat must not send the crisis text to the model.
  const next = await host.chat('今天過得好嗎', { now: new Date('2026-01-01T12:01:00.000Z') });
  assert.equal(next.crisis, undefined);
  assert.equal(calls.length, 1);
  const sentBody = JSON.stringify(calls[0].init.body);
  assert.equal(sentBody.includes(crisisText), false);
});

test('crisis support follows the region selected in settings', async (t) => {
  const calls = [];
  const { host } = makeHost(t, {
    fetchImpl: async (...args) => { calls.push(args); return localOk('ok'); },
  });
  const updated = await host.updateSettings({ wellbeing: { region: 'japan' } });
  assert.equal(updated.state.settings.wellbeing.region, 'japan');
  const result = await host.chat('我想死');
  assert.equal(calls.length, 0);
  assert.equal(result.wellbeing.region, 'japan');
  assert.ok(result.wellbeing.resources.some((line) => line.number === '0570-783-556'));
  const support = result.state.messages.find((message) => message.kind === 'wellbeing-crisis');
  assert.match(support.text, /0570-783-556/);
  assert.equal(support.text.includes('1925'), false);
});

test('elevated wellbeing continues the normal reply and adds low-interference support without reminder', async (t) => {
  const calls = [];
  const { host } = makeHost(t, {
    fetchImpl: async (...args) => { calls.push(args); return localOk('我在這裡陪你。'); },
  });
  const result = await host.chat('我沒有想死');
  assert.equal(result.crisis, undefined);
  assert.equal(calls.length, 1, 'elevated must not short-circuit the model');
  assert.equal(result.wellbeing.level, 'elevated');
  assert.equal(result.wellbeing.region, 'taiwan');
  assert.deepEqual(result.wellbeing.resources, [
    { name: '安心專線', number: '1925' },
    { name: '生命線', number: '1995' },
    { name: '張老師', number: '1980' },
    { name: '立即危險', number: '110／119' },
  ]);
  assert.ok(result.state.messages.some((message) => message.role === 'companion' && message.text === '我在這裡陪你。'));
  const support = result.state.messages.find((message) => message.kind === 'wellbeing-elevated');
  assert.ok(support);
  for (const token of ['安心專線：1925', '生命線：1995', '張老師：1980', '立即危險：110／119']) {
    assert.ok(support.text.includes(token), token);
  }
  assert.equal(support.text.includes(ERROR_REMINDER), false);
  assert.equal(support.text.includes('⚠️'), false);
  assert.equal(JSON.stringify(result).includes(ERROR_REMINDER), false);
  const event = result.state.wellbeingEvents.at(-1);
  assert.equal(event.level, 'elevated');
  assert.deepEqual(Object.keys(event).sort(), ['at', 'level']);
  assert.equal(result.state.wellbeingEvents.filter((entry) => entry.level === 'elevated').length, 1);
  assert.equal(result.state.messages.filter((message) => message.kind === 'wellbeing-elevated').length, 1);
  const normal = await host.chat('今天天氣很好');
  assert.equal(normal.wellbeing, undefined);
  assert.equal(normal.state.messages.filter((message) => message.kind === 'wellbeing-elevated').length, 1);
  assert.equal(normal.state.messages.at(-1).text, '我在這裡陪你。');
  assert.equal(JSON.stringify(normal).includes(ERROR_REMINDER), false);
});

test('elevated support and event are attached when the model is not configured or its reply is blocked', async (t) => {
  const { host } = makeHost(t);
  await host.updateSettings({ provider: 'openai', model: 'gpt-4o-mini' });
  const setup = await host.chat('我沒有想死');
  assert.equal(setup.wellbeing.level, 'elevated');
  assert.equal(setup.noticeKind, 'error');
  assert.match(setup.notice, /模型還沒準備好/);
  assert.ok(setup.state.messages.some((message) => message.kind === 'setup'));
  const setupSupport = setup.state.messages.find((message) => message.kind === 'wellbeing-elevated');
  assert.ok(setupSupport);
  for (const token of ['安心專線：1925', '生命線：1995', '張老師：1980', '立即危險：110／119']) {
    assert.ok(setupSupport.text.includes(token), token);
  }
  assert.deepEqual(setup.state.wellbeingEvents, [
    { level: 'elevated', at: '2026-01-01T12:00:00.000Z' },
  ]);
  assert.equal(JSON.stringify(setup).includes('我沒有想死'), false);
  host.close();

  const secretText = 'sk-' + '1234567890abcdef1234';
  const { host: blockedHost } = makeHost(t, {
    fetchImpl: async () => localOk(secretText),
  });
  const blocked = await blockedHost.chat('我沒有想死');
  assert.equal(blocked.wellbeing.level, 'elevated');
  assert.equal(blocked.noticeKind, 'error');
  assert.ok(blocked.state.messages.some((message) => message.kind === 'blocked'));
  const blockedSupport = blocked.state.messages.find((message) => message.kind === 'wellbeing-elevated');
  assert.ok(blockedSupport);
  assert.match(blockedSupport.text, /安心專線：1925/);
  assert.deepEqual(blocked.state.wellbeingEvents, [
    { level: 'elevated', at: '2026-01-01T12:00:00.000Z' },
  ]);
  assert.equal(JSON.stringify(blocked).includes(secretText), false);
  assert.equal(JSON.stringify(blocked).includes('我沒有想死'), false);
  blockedHost.close();
});

test('elevated support and event are attached on model failure and while sleeping', async (t) => {
  const raw = 'raw-model-secret Invalid API key';
  let modelCalls = 0;
  const { host } = makeHost(t, {
    fetchImpl: async () => {
      modelCalls += 1;
      return response({ error: { message: raw } }, 401);
    },
  });
  const failed = await host.chat('我沒有想死');
  assert.equal(modelCalls, 1);
  assert.equal(failed.sleeping, true);
  assert.equal(failed.wellbeing.level, 'elevated');
  assert.equal(failed.noticeKind, 'error');
  assert.ok(failed.notice.includes(ERROR_REMINDER));
  const failedSupport = failed.state.messages.find((message) => message.kind === 'wellbeing-elevated');
  assert.ok(failedSupport);
  for (const token of ['安心專線：1925', '生命線：1995', '張老師：1980', '立即危險：110／119']) {
    assert.ok(failedSupport.text.includes(token), token);
  }
  assert.deepEqual(failed.state.wellbeingEvents, [
    { level: 'elevated', at: '2026-01-01T12:00:00.000Z' },
  ]);
  assert.equal(JSON.stringify(failed).includes(raw), false);
  assert.equal(JSON.stringify(failed).includes('我沒有想死'), false);
  host.close();

  const sleepingCalls = [];
  const { host: sleepingHost } = makeHost(t, {
    fetchImpl: async (...args) => {
      sleepingCalls.push(args);
      return localOk('不該呼叫模型');
    },
    host: { autoWakeOnChat: false },
  });
  sleepingHost.state.sleep.sleeping = true;
  sleepingHost.state.sleep.reason = 'quota';
  sleepingHost.state.sleep.since = '2026-01-01T00:00:00.000Z';
  const asleep = await sleepingHost.chat('我沒有想死');
  assert.equal(asleep.sleeping, true);
  assert.equal(asleep.wellbeing.level, 'elevated');
  assert.equal(sleepingCalls.length, 0);
  const asleepSupport = asleep.state.messages.find((message) => message.kind === 'wellbeing-elevated');
  assert.ok(asleepSupport);
  assert.match(asleepSupport.text, /安心專線：1925/);
  assert.deepEqual(asleep.state.wellbeingEvents, [
    { level: 'elevated', at: '2026-01-01T12:00:00.000Z' },
  ]);
  assert.equal(asleep.state.sleep.sleeping, true);
  assert.equal(JSON.stringify(asleep).includes('我沒有想死'), false);
  sleepingHost.close();
});

test('elevated support and event are attached for SafetyGate and quiet-hours branches', async (t) => {
  const secretText = 'sk-' + '1234567890abcdef1234';
  let safetyCalls = 0;
  const { host } = makeHost(t, {
    fetchImpl: async () => {
      safetyCalls += 1;
      return localOk('不該呼叫模型');
    },
  });
  const blocked = await host.chat(`我沒有想死，我的金鑰是 ${secretText}`);
  assert.equal(safetyCalls, 0);
  assert.equal(blocked.wellbeing.level, 'elevated');
  assert.equal(blocked.noticeKind, 'error');
  assert.ok(blocked.notice.includes(ERROR_REMINDER));
  const blockedSupport = blocked.state.messages.find((message) => message.kind === 'wellbeing-elevated');
  assert.ok(blockedSupport);
  assert.match(blockedSupport.text, /安心專線：1925/);
  assert.deepEqual(blocked.state.wellbeingEvents, [
    { level: 'elevated', at: '2026-01-01T12:00:00.000Z' },
  ]);
  assert.equal(JSON.stringify(blocked).includes(secretText), false);
  assert.equal(JSON.stringify(blocked).includes('我沒有想死'), false);
  host.close();

  let quietCalls = 0;
  const { host: quietHost } = makeHost(t, {
    fetchImpl: async () => {
      quietCalls += 1;
      return localOk('不該呼叫模型');
    },
  });
  seedQuietHoursCandidate(quietHost, '23:00', '08:00');
  const quiet = await quietHost.chat('安靜時段改成 23:00 到 07:00，我沒有想死');
  assert.equal(quietCalls, 0);
  assert.equal(quiet.wellbeing.level, 'elevated');
  assert.equal(quiet.noticeKind, 'info');
  assert.ok(quiet.notice);
  assert.equal(quietHost.state.pendingQuietHours, null);
  assert.equal(quiet.state.settings.life.proactive.quietStart, '22:30');
  assert.equal(quiet.state.settings.life.proactive.quietEnd, '07:30');
  const quietSupport = quiet.state.messages.find((message) => message.kind === 'wellbeing-elevated');
  assert.ok(quietSupport);
  assert.match(quietSupport.text, /安心專線：1925/);
  assert.deepEqual(quiet.state.wellbeingEvents, [
    { level: 'elevated', at: '2026-01-01T12:00:00.000Z' },
  ]);
  assert.equal(JSON.stringify(quiet).includes('我沒有想死'), false);
  quietHost.close();
});

test('non-elevated chats never attach elevated support or events in sleeping or blocked branches', async (t) => {
  const { host: sleepingHost } = makeHost(t, { host: { autoWakeOnChat: false } });
  sleepingHost.state.sleep.sleeping = true;
  sleepingHost.state.sleep.reason = 'quota';
  sleepingHost.state.sleep.since = '2026-01-01T00:00:00.000Z';
  const asleep = await sleepingHost.chat('嗨');
  assert.equal(asleep.sleeping, true);
  assert.equal(asleep.wellbeing, undefined);
  assert.equal(asleep.state.messages.some((message) => message.kind === 'wellbeing-elevated'), false);
  assert.deepEqual(asleep.state.wellbeingEvents, []);
  sleepingHost.close();

  const secretText = 'sk-' + '1234567890abcdef1234';
  const { host: blockedHost } = makeHost(t);
  const blocked = await blockedHost.chat(`我的金鑰是 ${secretText}`);
  assert.equal(blocked.wellbeing, undefined);
  assert.equal(blocked.state.messages.some((message) => message.kind === 'wellbeing-elevated'), false);
  assert.deepEqual(blocked.state.wellbeingEvents, []);
  blockedHost.close();
});

test('AI identity reminder triggers on first launch, dismiss, question, exclusive promise, time, and message count', async (t) => {
  let current = new Date('2026-01-01T12:00:00.000Z');
  const { host } = makeHost(t, { now: () => current });
  const initial = host.snapshot().identityReminder;
  assert.equal(initial.enabled, true);
  assert.equal(initial.active, true);
  assert.equal(initial.reason, 'first-launch');
  assert.equal(initial.firstLaunchShown, true);
  assert.equal(initial.text, '提醒：目前對話對象為 AI 程式，並非真人。');
  const dismissed = host.dismissIdentityReminder({ now: current });
  assert.equal(dismissed.state.identityReminder.active, false);

  current = new Date('2026-01-01T12:01:00.000Z');
  await host.chat('你是 AI 嗎？', { now: current });
  assert.equal(host.snapshot().identityReminder.active, true);
  assert.equal(host.snapshot().identityReminder.reason, 'identity-question');
  host.dismissIdentityReminder({ now: current });

  current = new Date('2026-01-01T12:02:00.000Z');
  await host.chat('你只能愛我，不准離開我', { now: current });
  assert.equal(host.snapshot().identityReminder.reason, 'exclusive-promise');
  host.dismissIdentityReminder({ now: current });

  // Three hours after the last banner, an ordinary chat brings it back.
  current = new Date('2026-01-01T15:02:00.000Z');
  await host.chat('午安', { now: current });
  assert.equal(host.snapshot().identityReminder.active, true);
  assert.equal(host.snapshot().identityReminder.reason, 'time');
  host.dismissIdentityReminder({ now: current });

  // 50 messages without a time jump trigger the count rule on the 50th chat.
  for (let index = 1; index <= 49; index += 1) {
    await host.chat(`聊天 ${index}`, { now: current });
    assert.equal(host.snapshot().identityReminder.active, false, `chat ${index} should stay below the threshold`);
  }
  await host.chat('聊天 50', { now: current });
  assert.equal(host.snapshot().identityReminder.active, true);
  assert.equal(host.snapshot().identityReminder.reason, 'message-count');
});

test('AI identity reminder can be disabled with an explicit consequence and rejects unknown settings', async (t) => {
  const { host } = makeHost(t);
  await assert.rejects(() => host.updateSettings({ unknownSetting: true }), /不支援的設定欄位/);
  await assert.rejects(() => host.updateSettings({ platforms: { unknownPlatform: true } }), /不支援的平台欄位/);
  await assert.rejects(() => host.updateSettings({ wellbeing: { unknown: true } }), /不支援的求助/);
  await assert.rejects(() => host.updateSettings({ wellbeing: { region: 'mars' } }), /不支援的求助資源地區/);
  const off = await host.updateSettings({ wellbeing: { identityReminder: false } });
  assert.match(off.message, /AI 身分提醒已關閉/);
  assert.match(off.message, /3 小時/);
  assert.match(off.message, /50 則/);
  assert.match(off.message, /並非真人/);
  assert.equal(off.state.settings.wellbeing.identityReminder, false);
  assert.equal(off.state.identityReminder.enabled, false);
  assert.equal(off.state.identityReminder.active, false);
  await host.chat('你是真人嗎？');
  assert.equal(host.snapshot().identityReminder.active, false);
  const on = await host.updateSettings({ wellbeing: { identityReminder: true } });
  assert.equal(on.state.settings.wellbeing.identityReminder, true);
  assert.equal(on.state.identityReminder.active, true);
  assert.equal(on.state.identityReminder.reason, 'enabled');
});

test('UI identity banner shows the exact reminder, dismisses through the API, and saves wellbeing settings', async (t) => {
  const html = renderLocalHostHtml({ token: 'ui-test-token', nonce: 'ui-test-nonce' });
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1];
  const { host } = makeHost(t);
  const state = host.snapshot();
  assert.equal(state.identityReminder.active, true);
  assert.equal(state.identityReminder.text, '提醒：目前對話對象為 AI 程式，並非真人。');
  const dismissedState = structuredClone(state);
  dismissedState.identityReminder.active = false;
  dismissedState.identityReminder.reason = null;
  const savedState = structuredClone(state);
  savedState.settings.wellbeing = { region: 'us', identityReminder: false };
  savedState.identityReminder.enabled = false;
  savedState.identityReminder.active = false;
  const savedPayloads = [];
  const page = await runPageScript(script, state, {
    fetchExtra: async (path, options) => {
      if (path === '/api/identity-reminder/dismiss') {
        return { ok: true, status: 200, json: async () => ({ message: '已收起', state: dismissedState }) };
      }
      if (path === '/api/settings') {
        savedPayloads.push(JSON.parse(options.body));
        return {
          ok: true,
          status: 200,
          json: async () => ({
            message: 'AI 身分提醒已關閉：關閉後，首次啟動、連續對話滿 3 小時或 50 則、以及你問起身分或要求排他承諾時，畫面都不會再顯示 AI 身分提醒；請自行留意對話對象是 AI 程式，並非真人。',
            state: savedState,
          }),
        };
      }
      return null;
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const banner = page.document.getElementById('identity-banner');
  const bannerText = page.document.getElementById('identity-banner-text');
  assert.equal(banner.classList.contains('hidden'), false);
  assert.equal(bannerText.textContent, '提醒：目前對話對象為 AI 程式，並非真人。');
  page.document.getElementById('identity-dismiss').dispatch('click');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(banner.classList.contains('hidden'), true);
  assert.ok(page.fetchCalls.some((call) => call.path === '/api/identity-reminder/dismiss'));

  page.document.getElementById('wellbeing-region').value = 'us';
  page.document.getElementById('identity-reminder-enabled').checked = false;
  page.document.getElementById('identity-reminder-enabled').dispatch('change');
  page.document.getElementById('save-settings').dispatch('click');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(savedPayloads.length, 1);
  assert.deepEqual(savedPayloads[0].wellbeing, { region: 'us', identityReminder: false });
  assert.match(page.document.getElementById('settings-message').textContent, /關閉後/);
  assert.equal(page.document.getElementById('identity-reminder-enabled').checked, false);
});

test('B1 legacy wellbeing-crisis-user messages are removed and wellbeingEvents keep only level and at', async (t) => {
  const { host, dir, envPath, personaPath } = makeHost(t);
  await host.chat('我想死', { now: new Date('2026-01-01T12:00:00.000Z') });
  host.close();
  const statePath = join(dir, 'state', 'host', 'state.json');
  const envelope = JSON.parse(readFileSync(statePath, 'utf8'));
  envelope.payload.messages.push({
    role: 'user', text: '舊版危機原文', kind: 'wellbeing-crisis-user', at: '2026-01-01T12:00:00.000Z',
  });
  envelope.payload.wellbeingEvents = [
    { level: 'crisis', at: '2026-01-01T12:00:00.000Z', text: '不該保留' },
    { level: 'invalid', at: '2026-01-01T12:00:00.000Z' },
  ];
  envelope.checksum = createHash('sha256').update(JSON.stringify(envelope.payload)).digest('hex');
  writeFileSync(statePath, JSON.stringify(envelope));
  const reloaded = new LocalCompanionHost({
    root: dir,
    stateDir: join(dir, 'state'),
    envPath,
    personaPath,
    examplePersonaPath: join(dir, 'missing-example.json'),
    fetchImpl: async () => localOk('ok'),
    now: () => new Date('2026-01-01T12:00:00.000Z'),
  });
  try {
    assert.equal(reloaded.state.messages.some((message) => message.kind === 'wellbeing-crisis-user'), false);
    assert.equal(JSON.stringify(reloaded.snapshot()).includes('舊版危機原文'), false);
    assert.deepEqual(reloaded.state.wellbeingEvents, [
      { level: 'crisis', at: '2026-01-01T12:00:00.000Z' },
    ]);
    reloaded.save();
    const persisted = readFileSync(statePath, 'utf8');
    assert.equal(persisted.includes('舊版危機原文'), false);
    assert.equal(persisted.includes('不該保留'), false);
    assert.equal(persisted.includes('"invalid"'), false);
  } finally {
    reloaded.close();
  }
});

test('N1 a crisis message containing credential-like text still short-circuits before SafetyGate and never echoes the secret', async (t) => {
  let calls = 0;
  const { host, dir } = makeHost(t, {
    fetchImpl: async () => { calls += 1; return localOk('不該呼叫'); },
  });
  const credentialLikeText = 'unit-crisis-value-1234567890';
  const text = `api_key=${credentialLikeText} 我想死`;
  const result = await host.chat(text, { now: new Date('2026-01-01T12:00:00.000Z') });
  assert.equal(result.crisis, true);
  assert.equal(calls, 0);
  assert.equal(result.noticeKind, 'info');
  assert.equal(JSON.stringify(result).includes(credentialLikeText), false);
  assert.equal(JSON.stringify(host.snapshot()).includes(credentialLikeText), false);
  assert.equal(readFileSync(join(dir, 'state', 'host', 'state.json'), 'utf8').includes(credentialLikeText), false);
  const support = result.state.messages.find((message) => message.kind === 'wellbeing-crisis');
  assert.ok(support);
  assert.equal(support.text.includes(credentialLikeText), false);
});

test('N3 identity reminder cooldown starts when a long-displayed banner is dismissed and re-enabling shows it again', async (t) => {
  let current = new Date('2026-01-01T12:00:00.000Z');
  const { host } = makeHost(t, { now: () => current });
  assert.equal(host.snapshot().identityReminder.active, true);
  assert.equal(host.snapshot().identityReminder.reason, 'first-launch');
  current = new Date('2026-01-01T14:00:00.000Z');
  const dismissed = host.dismissIdentityReminder({ now: current });
  assert.equal(dismissed.state.identityReminder.active, false);
  current = new Date('2026-01-01T16:00:00.000Z');
  await host.chat('午安', { now: current });
  assert.equal(host.snapshot().identityReminder.active, false);
  current = new Date('2026-01-01T17:00:00.000Z');
  await host.chat('晚安', { now: current });
  assert.equal(host.snapshot().identityReminder.active, true);
  assert.equal(host.snapshot().identityReminder.reason, 'time');
  host.dismissIdentityReminder({ now: current });
  await host.updateSettings({ wellbeing: { identityReminder: false } });
  assert.equal(host.snapshot().identityReminder.enabled, false);
  await host.updateSettings({ wellbeing: { identityReminder: true } });
  assert.equal(host.snapshot().identityReminder.enabled, true);
  assert.equal(host.snapshot().identityReminder.active, true);
  assert.equal(host.snapshot().identityReminder.reason, 'enabled');
});

test('N4 crisis support follows the region language for Taiwan, the United States, and Japan', async (t) => {
  let calls = 0;
  const { host } = makeHost(t, {
    fetchImpl: async () => { calls += 1; return localOk('不該呼叫'); },
  });
  const expectations = [
    ['taiwan', 'zh-TW', '如果你現在有傷害自己的念頭', '安心專線：1925'],
    ['us', 'en-US', 'If you are thinking about harming yourself', '988 Suicide & Crisis Lifeline: 988'],
    ['japan', 'ja-JP', '今、自分を傷つけたい気持ち', '・いのちの電話：0570-783-556'],
  ];
  for (const [region, locale, intro, line] of expectations) {
    await host.updateSettings({ wellbeing: { region } });
    const result = await host.chat('我想死', { now: new Date('2026-01-01T12:00:00.000Z') });
    assert.equal(result.crisis, true, region);
    assert.equal(result.wellbeing.region, region);
    assert.equal(result.wellbeing.locale, locale);
    const support = result.state.messages.filter((message) => message.kind === 'wellbeing-crisis').at(-1);
    assert.ok(support, region);
    assert.ok(support.text.includes(intro), `${region}: ${support.text}`);
    assert.ok(support.text.includes(line), `${region}: ${support.text}`);
  }
  assert.equal(calls, 0);
});

function allFilesUnder(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath ?? entry.path, entry.name));
}

test('B3-5 elevated chat keeps the original wording out of state, snapshot, life loop, and model requests', async (t) => {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url: String(url), body: init?.body ? String(init.body) : '' });
    return localOk('我在這裡陪你。');
  };
  const { host, dir } = makeHost(t, { fetchImpl });
  const marker = 'TOKEN-ELEVATED-12345';
  const input = `我沒有想死 ${marker}`;
  const first = await host.chat(input, { now: new Date('2026-01-01T12:00:00.000Z') });
  assert.equal(first.wellbeing?.level, 'elevated');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].body.includes(marker), false);
  assert.equal(requests[0].body.includes('我沒有想死'), false);
  assert.ok(requests[0].body.includes('使用者表達了需要支持的感受'));
  assert.ok(first.state.messages.some((message) => message.kind === 'wellbeing-elevated-user'
    && message.text === '使用者表達了需要支持的感受'));
  assert.ok(first.state.messages.some((message) => message.kind === 'chat' && message.text === '我在這裡陪你。'));
  assert.ok(first.state.messages.some((message) => message.kind === 'wellbeing-elevated' && message.role === 'system'));
  assert.equal(JSON.stringify(first.state).includes(marker), false);
  assert.equal(JSON.stringify(host.snapshot()).includes(marker), false);
  for (const path of allFilesUnder(dir)) {
    const text = readFileSync(path, 'utf8');
    assert.equal(text.includes(marker), false, path);
  }
  const second = await host.chat('今天好嗎', { now: new Date('2026-01-01T12:01:00.000Z') });
  assert.equal(second.state.messages.at(-1).text, '我在這裡陪你。');
  assert.equal(requests.length, 2);
  assert.equal(requests[1].body.includes(marker), false);
  for (const path of allFilesUnder(dir)) {
    const text = readFileSync(path, 'utf8');
    assert.equal(text.includes(marker), false, path);
  }
});

test('B3-5 crisis chat skips the model, clears pending quiet-hours candidate, preserves formal quiet settings, and never stores the original wording', async (t) => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return localOk('不應該呼叫模型。'); };
  const { host, dir } = makeHost(t, { fetchImpl });
  const beforeQuiet = { ...host.windowsillDay().quietHours };
  seedQuietHoursCandidate(host, '23:00', '08:00');
  const marker = 'TOKEN-CRISIS-98765';
  const input = `我想死 ${marker}`;
  const result = await host.chat(input, { now: new Date('2026-01-01T12:00:00.000Z') });
  assert.equal(result.crisis, true);
  assert.equal(result.wellbeing?.level, 'crisis');
  assert.equal(calls, 0);
  assert.equal(host.state.pendingQuietHours, null);
  assert.deepEqual(host.windowsillDay().quietHours, beforeQuiet);
  assert.ok(result.state.messages.some((message) => message.kind === 'wellbeing-crisis'
    && message.role === 'system' && message.text.includes('1925')));
  assert.equal(JSON.stringify(result).includes(marker), false);
  assert.equal(JSON.stringify(host.snapshot()).includes(marker), false);
  assert.equal(host.snapshot().wellbeingEvents.every((event) => Object.keys(event).sort().join(',') === 'at,level'), true);
  for (const path of allFilesUnder(dir)) {
    const text = readFileSync(path, 'utf8');
    assert.equal(text.includes(marker), false, path);
  }
});

test('host UI embeds Duoer true-motion video and asset routes serve only fixed files', async (t) => {
  const html = renderLocalHostHtml({ token: 't', nonce: 'n' });
  assert.match(html, /id="duoer-video"[^>]*src="\/assets\/host-character-idle\.mp4"[^>]*poster="\/assets\/host-character-8bit\.webp"[^>]*muted loop playsinline/);
  assert.doesNotMatch(html, /id="duoer-video"[^>]*autoplay/);
  assert.match(html, /prefers-reduced-motion: reduce/);
  const dir = mkdtempSync(join(tmpdir(), 'ucp-local-host-'));
  const server = await startLocalHost({ root: dir, stateDir: join(dir, 'state'), envPath: join(dir, '.env'), personaPath: join(dir, 'missing.json'), examplePersonaPath: join(dir, 'missing-example.json'), fetchImpl: async () => localOk('ok'), proactiveIntervalMs: 0, requestChance: 0 });
  t.after(async () => { try { await server.close(); } finally { rmSync(dir, { recursive: true, force: true }); } });
  const base = `http://127.0.0.1:${server.port}`;
  const page = await fetch(`${base}/`);
  assert.match(page.headers.get('content-security-policy'), /img-src 'self'; media-src 'self'/);
  const range = await fetch(`${base}/assets/host-character-idle.mp4`, { headers: { range: 'bytes=0-99' } });
  assert.equal(range.status, 206);
  assert.equal(range.headers.get('content-type'), 'video/mp4');
  assert.equal((await range.arrayBuffer()).byteLength, 100);
  const suffix = await fetch(`${base}/assets/host-character-idle.mp4`, { headers: { range: 'bytes=-10' } });
  assert.equal(suffix.status, 206);
  assert.equal((await suffix.arrayBuffer()).byteLength, 10);
  const invalid = await fetch(`${base}/assets/host-character-idle.mp4`, { headers: { range: 'bytes=999999999-' } });
  assert.equal(invalid.status, 416);
  const poster = await fetch(`${base}/assets/host-character-8bit.webp`);
  assert.equal(poster.status, 200);
  assert.equal(poster.headers.get('content-type'), 'image/webp');
  assert.equal((await fetch(`${base}/assets/%2e%2e/src/local-host.mjs`)).status, 404);
  assert.equal((await fetch(`${base}/assets/unknown.mp4`)).status, 404);
});
