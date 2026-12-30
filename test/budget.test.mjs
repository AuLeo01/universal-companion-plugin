import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalCompanionHost, startLocalHost } from '../src/local-host.mjs';
import { renderLocalHostHtml } from '../src/local-host-ui.mjs';
import { extractModelUsage } from '../src/models.mjs';
import {
  BUDGET_COMPACT, BUDGET_DEFAULTS, BUDGET_DISABLE_RISK_NOTICE, BUDGET_FREE_NOTE,
  BUDGET_LIMITS, BUDGET_RETENTION_DAYS, BUDGET_THRESHOLDS, costMicroUsd, defaultBudgetSettings, estimateTokens,
  evaluateBudget, normalizeBudgetSettings, normalizeUsageLedger, priceForModel, pruneUsageLedger,
  recordModelUsage, usageSummary, validateBudgetSettings,
} from '../src/host/budget.mjs';
import {
  DAILY_REQUEST_LINES, DEFAULT_SLEEP_FAREWELL, REQUEST_CHANCE, REQUEST_SCENES,
  SLEEP_REQUEST_LINES, assertRequestLineAllowed,
} from '../src/host/requests.mjs';

const WAKE_GREETING = '我醒來囉，剛剛睡了一覺，現在沒事了。你還好嗎？';

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ucp-budget-'));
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

function localOk(text, usage = null) {
  const body = { choices: [{ message: { content: text } }] };
  if (usage) body.usage = usage;
  return response(body);
}

function openaiOk(text, usage = null) {
  const body = { output_text: text };
  if (usage) body.usage = usage;
  return response(body);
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
  if (options.envText !== undefined) writeFileSync(envPath, options.envText);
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

function makeCloudHost(t, options = {}) {
  return makeHost(t, {
    ...options,
    envText: options.envText
      ?? 'MODEL_PROVIDER=openai\nMODEL_NAME=gpt-4o-mini\nMODEL_API_KEY=unit-test-key\n',
    host: { timezone: 'Asia/Taipei', ...(options.host ?? {}) },
  });
}

function budgetPayload(overrides = {}) {
  return {
    enabled: true,
    dailyTokens: 1000,
    monthlyTokens: 1000000,
    dailyUsd: null,
    monthlyUsd: null,
    displayCurrency: 'USD',
    budgetCurrency: 'USD',
    manualFxRate: null,
    manualPriceInputUsdPer1m: null,
    manualPriceOutputUsdPer1m: null,
    dailyMoneyMinor: null,
    monthlyMoneyMinor: null,
    costBufferBps: 1000,
    ...overrides,
  };
}

function seedLedger(host, {
  dateKey = '2026-01-01', provider = 'openai', model = 'gpt-4o-mini', tokens = 0, microUsd = 0,
} = {}) {
  const key = `${provider}/${model}`;
  host.state.usage = {
    days: {
      [dateKey]: {
        models: {
          [key]: {
            provider,
            model,
            calls: 1,
            estimate: { inputTokens: tokens, outputTokens: 0, totalTokens: tokens, microUsd },
            actual: { inputTokens: tokens, outputTokens: 0, totalTokens: tokens, microUsd, calls: 1 },
            counted: { totalTokens: tokens, microUsd },
          },
        },
        free: { calls: 0, tokens: 0, models: {} },
      },
    },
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
      + ' clearSettingsFieldDirty, renderDrafts, renderMessages, renderWindowsill, formatCostPair,'
      + ' renderUsage, runSelfTest, refresh };',
  )(dom.document, {}, fetchStub, () => 0, undefined);
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { ...dom, page, fetchCalls };
}

function uiScript() {
  const html = renderLocalHostHtml({ token: 'ui-test-token', nonce: 'ui-test-nonce' });
  return {
    html,
    script: /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '',
  };
}

// ---------------------------------------------------------------------------
// Pure budget logic
// ---------------------------------------------------------------------------

test('thresholds trigger exactly at 80% compact and 100% sleep for tokens and USD', () => {
  const settings = budgetPayload({ dailyTokens: 1000, monthlyTokens: null });
  const at = (tokens) => evaluateBudget({
    settings, usage: { days: { '2026-01-01': { models: { 'openai/gpt-4o-mini': {
      provider: 'openai', model: 'gpt-4o-mini', calls: 1,
      estimate: { inputTokens: 0, outputTokens: 0, totalTokens: 0, microUsd: 0 },
      actual: { inputTokens: 0, outputTokens: 0, totalTokens: 0, microUsd: 0, calls: 0 },
      counted: { totalTokens: tokens, microUsd: 0 },
    } }, free: { calls: 0, tokens: 0, models: {} } } } },
    now: new Date('2026-01-01T12:00:00.000Z'), timezone: 'Asia/Taipei',
  });
  assert.equal(BUDGET_THRESHOLDS.compactPercent, 80);
  assert.equal(BUDGET_THRESHOLDS.sleepPercent, 100);
  assert.equal(at(0).level, 'normal');
  assert.equal(at(799).level, 'normal');
  assert.equal(at(800).level, 'compact', 'exactly 80% triggers compact');
  assert.equal(at(800).ratios.dailyTokens.percent, 80);
  assert.equal(at(999).level, 'compact');
  assert.equal(at(1000).level, 'sleep', 'exactly 100% triggers sleep');
  assert.equal(at(1000).ratios.dailyTokens.percent, 100);
  assert.equal(at(1001).level, 'sleep');

  const usdSettings = budgetPayload({
    dailyTokens: null, monthlyTokens: null, dailyUsd: 1, monthlyUsd: null,
  });
  const usdAt = (microUsd) => evaluateBudget({
    settings: usdSettings,
    usage: { days: { '2026-01-01': { models: { 'openai/gpt-4o-mini': {
      provider: 'openai', model: 'gpt-4o-mini', calls: 1,
      estimate: { inputTokens: 0, outputTokens: 0, totalTokens: 0, microUsd: 0 },
      actual: { inputTokens: 0, outputTokens: 0, totalTokens: 0, microUsd: 0, calls: 0 },
      counted: { totalTokens: 0, microUsd },
    } }, free: { calls: 0, tokens: 0, models: {} } } } },
    now: new Date('2026-01-01T12:00:00.000Z'), timezone: 'Asia/Taipei',
  });
  assert.equal(usdAt(799999).level, 'normal');
  assert.equal(usdAt(800000).level, 'compact', 'exactly US$0.80 of US$1.00 triggers compact');
  assert.equal(usdAt(1000000).level, 'sleep', 'exactly US$1.00 triggers sleep');
});

test('monthly totals aggregate across days and ignore other months', () => {
  const usage = { days: {} };
  recordModelUsage(usage, {
    dateKey: '2026-01-05', provider: 'openai', model: 'gpt-4o-mini',
    promptTokens: 300, replyTokens: 0, actualUsage: { inputTokens: 500, outputTokens: 0, totalTokens: 500 },
  });
  recordModelUsage(usage, {
    dateKey: '2026-01-20', provider: 'openai', model: 'gpt-4o-mini',
    promptTokens: 300, replyTokens: 0, actualUsage: { inputTokens: 300, outputTokens: 0, totalTokens: 300 },
  });
  recordModelUsage(usage, {
    dateKey: '2025-12-31', provider: 'openai', model: 'gpt-4o-mini',
    promptTokens: 1000, replyTokens: 0, actualUsage: { inputTokens: 1000, outputTokens: 0, totalTokens: 1000 },
  });
  const settings = budgetPayload({ dailyTokens: null, monthlyTokens: 1000 });
  const summary = usageSummary({
    settings, usage, now: new Date('2026-01-20T12:00:00.000Z'), timezone: 'Asia/Taipei',
  });
  assert.equal(summary.month.tokens, 800);
  assert.equal(summary.monthKey, '2026-01');
  assert.equal(summary.level, 'compact', '800 of 1000 monthly tokens is exactly 80%');
  assert.equal(summary.models.month.length, 1);
  assert.equal(summary.models.month[0].key, 'openai/gpt-4o-mini');
  assert.equal(summary.models.month[0].counted.totalTokens, 800);
});

test('disabled brake stays normal but still records cloud usage', () => {
  const settings = defaultBudgetSettings();
  assert.equal(settings.enabled, true);
  assert.equal(settings.dailyTokens, BUDGET_DEFAULTS.dailyTokens);
  assert.equal(settings.monthlyTokens, BUDGET_DEFAULTS.monthlyTokens);
  const usage = { days: {} };
  recordModelUsage(usage, {
    dateKey: '2026-01-01', provider: 'openai', model: 'gpt-4o-mini',
    promptTokens: 100, replyTokens: 50, actualUsage: { inputTokens: 900, outputTokens: 100, totalTokens: 1000 },
  });
  const disabled = { enabled: false, dailyTokens: 1000, monthlyTokens: 1000, dailyUsd: null, monthlyUsd: null };
  const summary = usageSummary({
    settings: disabled, usage, now: new Date('2026-01-01T12:00:00.000Z'), timezone: 'Asia/Taipei',
  });
  assert.equal(summary.enabled, false);
  assert.equal(summary.level, 'normal');
  assert.equal(summary.today.tokens, 1000);
  assert.equal(summary.today.calls, 1);
  assert.ok(summary.percent >= 100);
});

test('local model calls are free and never count toward the brake', () => {
  const usage = { days: {} };
  recordModelUsage(usage, {
    dateKey: '2026-01-01', provider: 'local', model: 'llama3.2', promptTokens: 500000, replyTokens: 500000,
  });
  recordModelUsage(usage, {
    dateKey: '2026-01-01', provider: 'openai', model: 'gpt-4o-mini',
    promptTokens: 100, replyTokens: 50,
  });
  const summary = usageSummary({
    settings: budgetPayload({ dailyTokens: 1000 }), usage,
    now: new Date('2026-01-01T12:00:00.000Z'), timezone: 'Asia/Taipei',
  });
  assert.equal(summary.today.tokens, 150);
  assert.equal(summary.today.calls, 1);
  assert.equal(summary.free.today.calls, 1);
  assert.equal(summary.free.today.estimate.totalTokens, 1000000);
  assert.equal(summary.free.today.actual.calls, 0);
  assert.equal(summary.free.today.models[0].model, 'llama3.2');
  assert.equal(summary.level, 'normal');
  assert.ok(!summary.models.today.some((entry) => entry.provider === 'local'));
});

test('estimates and provider-reported actual usage stay separate while counted uses actual', () => {
  const usage = { days: {} };
  recordModelUsage(usage, {
    dateKey: '2026-01-01', provider: 'openai', model: 'gpt-4o-mini',
    promptTokens: 100, replyTokens: 50,
    actualUsage: { inputTokens: 120, outputTokens: 60, totalTokens: 180 },
  });
  recordModelUsage(usage, {
    dateKey: '2026-01-01', provider: 'openai', model: 'gpt-4o-mini',
    promptTokens: 100, replyTokens: 50,
  });
  const entry = usage.days['2026-01-01'].models['openai/gpt-4o-mini'];
  assert.equal(entry.calls, 2);
  assert.equal(entry.estimate.totalTokens, 300);
  assert.equal(entry.actual.calls, 1);
  assert.equal(entry.actual.totalTokens, 180);
  assert.equal(entry.actual.inputTokens, 120);
  assert.equal(entry.actual.outputTokens, 60);
  assert.equal(entry.counted.totalTokens, 180 + 150);
  const summary = usageSummary({
    settings: budgetPayload({ dailyTokens: 10000 }), usage,
    now: new Date('2026-01-01T12:00:00.000Z'), timezone: 'Asia/Taipei',
  });
  assert.equal(summary.today.tokens, 330);
  const today = summary.models.today[0];
  assert.equal(today.estimate.totalTokens, 300);
  assert.equal(today.actual.totalTokens, 180);
  assert.equal(today.actual.calls, 1);
  assert.equal(today.counted.totalTokens, 330);
});

test('token estimation, price lookup, and micro-dollar cost conversion', () => {
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens('你好'), 2);
  assert.equal(estimateTokens('abcd'), 1);
  assert.equal(estimateTokens('abcde'), 2);
  assert.equal(estimateTokens('你 a b'), 2);
  assert.equal(estimateTokens('你 abcde'), 3);
  assert.equal(priceForModel('openai', 'gpt-4o-mini').input, 0.15);
  assert.equal(priceForModel('anthropic', 'claude-3-5-haiku-latest').input, 0.8);
  assert.equal(priceForModel('gemini', 'gemini-1.5-pro-preview').output, 5);
  assert.equal(priceForModel('openai', 'unknown-model'), null);
  assert.equal(priceForModel('local', 'llama3.2'), null);
  assert.equal(costMicroUsd('openai', 'gpt-4o-mini', 1000000, 0), 150000);
  assert.equal(costMicroUsd('openai', 'gpt-4o-mini', 0, 1000000), 600000);
  assert.equal(costMicroUsd('local', 'llama3.2', 1000000, 1000000), 0);
});

test('settings validation and tolerant normalization', () => {
  assert.deepEqual(validateBudgetSettings(budgetPayload()), budgetPayload());
  assert.throws(() => validateBudgetSettings(budgetPayload({ extra: 1 })), /不支援的預算設定欄位/);
  assert.throws(() => validateBudgetSettings(budgetPayload({ enabled: 'yes' })), /布林值/);
  assert.throws(() => validateBudgetSettings(budgetPayload({ dailyTokens: 999 })), /1000 到/);
  assert.throws(() => validateBudgetSettings(budgetPayload({ dailyTokens: 1000.5 })), /整數/);
  assert.throws(() => validateBudgetSettings(budgetPayload({ dailyUsd: 0.001 })), /0.01 到/);
  assert.throws(() => validateBudgetSettings({
    enabled: true, dailyTokens: null, monthlyTokens: null, dailyUsd: null, monthlyUsd: null,
  }), /至少要設定一個/);
  assert.doesNotThrow(() => validateBudgetSettings({
    enabled: false, dailyTokens: null, monthlyTokens: null, dailyUsd: null, monthlyUsd: null,
  }));
  const normalized = normalizeBudgetSettings({
    enabled: 'bad', dailyTokens: -1, monthlyTokens: 5000, dailyUsd: 0.0001, monthlyUsd: null,
  });
  assert.equal(normalized.enabled, true);
  assert.equal(normalized.dailyTokens, BUDGET_DEFAULTS.dailyTokens);
  assert.equal(normalized.monthlyTokens, 5000);
  assert.equal(normalized.dailyUsd, null);
  assert.equal(normalized.monthlyUsd, null);
  const restored = normalizeBudgetSettings({
    enabled: true, dailyTokens: null, monthlyTokens: null, dailyUsd: null, monthlyUsd: null,
  });
  assert.equal(restored.dailyTokens, BUDGET_DEFAULTS.dailyTokens);
  assert.equal(restored.monthlyTokens, BUDGET_DEFAULTS.monthlyTokens);
  const off = normalizeBudgetSettings({ enabled: false, dailyTokens: null, monthlyTokens: null });
  assert.equal(off.enabled, false);
  assert.equal(off.dailyTokens, null);
});

test('usage ledger normalization and retention prune old days', () => {
  const raw = {
    days: {
      'not-a-date': { models: {}, free: {} },
      '2025-01-01': {
        models: { 'openai/gpt-4o-mini': { provider: 'openai', model: 'gpt-4o-mini', calls: 2 } },
        free: { calls: 1, tokens: 10, models: { 'llama3.2': { calls: 1, tokens: 10 } } },
      },
    },
  };
  const normalized = normalizeUsageLedger(raw);
  assert.deepEqual(Object.keys(normalized.days), ['2025-01-01']);
  assert.equal(normalized.days['2025-01-01'].models['openai/gpt-4o-mini'].calls, 2);
  assert.equal(normalized.days['2025-01-01'].free.estimate.totalTokens, 10);
  const usage = { days: {} };
  for (let i = 0; i < 70; i += 1) {
    const date = new Date(Date.UTC(2025, 0, 1) + i * 86400000).toISOString().slice(0, 10);
    usage.days[date] = { models: {}, free: { calls: 0, tokens: 0, models: {} } };
  }
  const todayKey = new Date(Date.UTC(2025, 0, 1) + 69 * 86400000).toISOString().slice(0, 10);
  pruneUsageLedger(usage, todayKey, BUDGET_RETENTION_DAYS);
  const kept = Object.keys(usage.days).sort();
  assert.equal(kept.length, BUDGET_RETENTION_DAYS);
  assert.equal(kept.at(-1), todayKey);
});

test('provider usage extraction supports openai, anthropic, gemini, and local shapes', () => {
  assert.deepEqual(
    extractModelUsage('openai', { usage: { input_tokens: 10, output_tokens: 4, total_tokens: 14 } }),
    { inputTokens: 10, outputTokens: 4, totalTokens: 14 },
  );
  assert.deepEqual(
    extractModelUsage('openai', { usage: { prompt_tokens: 7, completion_tokens: 3 } }),
    { inputTokens: 7, outputTokens: 3, totalTokens: 10 },
  );
  assert.deepEqual(
    extractModelUsage('anthropic', { usage: { input_tokens: 11, output_tokens: 5 } }),
    { inputTokens: 11, outputTokens: 5, totalTokens: 16 },
  );
  assert.deepEqual(
    extractModelUsage('gemini', { usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 2, totalTokenCount: 11 } }),
    { inputTokens: 9, outputTokens: 2, totalTokens: 11 },
  );
  assert.deepEqual(
    extractModelUsage('local', { usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 } }),
    { inputTokens: 5, outputTokens: 1, totalTokens: 6 },
  );
  assert.equal(extractModelUsage('openai', { output_text: 'x' }), null);
  assert.equal(extractModelUsage('unknown', { usage: { input_tokens: 1 } }), null);
});

test('budget notices carry no payment links or recharge prompts and pass request-line rules', () => {
  const moduleText = readFileSync(new URL('../src/host/budget.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(moduleText, /https?:\/\//i);
  assert.doesNotMatch(moduleText, /充值/);
  assert.doesNotMatch(BUDGET_DISABLE_RISK_NOTICE, /https?:\/\//i);
  assert.match(BUDGET_DISABLE_RISK_NOTICE, /額度可能失控/);
  assert.doesNotThrow(() => assertRequestLineAllowed(BUDGET_DISABLE_RISK_NOTICE));
  assert.doesNotThrow(() => assertRequestLineAllowed(BUDGET_FREE_NOTE));
  assert.equal(BUDGET_COMPACT.recentMessages, 4);
  assert.equal(BUDGET_COMPACT.recallLines, 3);
  assert.equal(BUDGET_COMPACT.maxOutputTokens, 200);
  assert.equal(BUDGET_RETENTION_DAYS, 62);
});

// ---------------------------------------------------------------------------
// Host integration
// ---------------------------------------------------------------------------

test('100% budget puts the companion to sleep with the fixed line, no model call, no request, and no posting', async (t) => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return openaiOk('不該呼叫'); };
  const persona = personaJson({ host: { sleepFarewell: '自訂道別', sleepRequestLines: ['自訂撒嬌'] } });
  const { host } = makeCloudHost(t, { fetchImpl, requestChance: 1, persona });
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  await host.updateSettings({
    provider: 'openai', model: 'gpt-4o-mini', budget: budgetPayload(),
  }, { now: t0 });
  seedLedger(host, { tokens: 1000 });
  const result = await host.chat('嗨', { now: t0 });
  assert.equal(calls, 0, '100% budget must not call the model');
  assert.equal(result.sleeping, true);
  assert.equal(result.state.sleep.sleeping, true);
  assert.equal(result.state.sleep.reason, 'budget');
  assert.equal(result.state.sleep.farewell, DEFAULT_SLEEP_FAREWELL);
  assert.equal(result.state.sleep.farewell, '我餓到無法動了，去睡覺囉');
  assert.ok(result.state.messages.some((m) => m.kind === 'sleep-farewell' && m.text === DEFAULT_SLEEP_FAREWELL));
  assert.equal(result.state.messages.some((m) => m.kind === 'sleep-request'), false);
  assert.equal(result.state.sleep.requestLine, null);
  assert.equal(result.state.requests.sleep.triggers, 0);
  assert.equal(result.state.stats.sleeps, 1);
  assert.equal(result.state.stats.modelFailures, 0);
  assert.equal(result.state.budget.level, 'sleep');
  assert.match(result.notice, /預算/);

  const beforeMessages = result.state.messages.length;
  const tick = await host.tickLife({ now: new Date(t0.getTime() + 60_000), random: () => 0.05 });
  assert.equal(tick.sleeping, true);
  assert.equal(tick.budget, undefined);
  assert.equal(calls, 0, 'sleeping tick must not fetch platforms or call the model');
  assert.equal(host.state.messages.length, beforeMessages);
  assert.equal(host.snapshot().write.pendingDrafts.length, 0);
  assert.equal(host.snapshot().write.journal.length, 0);

  const wake = await host.wake({ now: new Date(t0.getTime() + 120_000) });
  assert.equal(wake.woke, false);
  assert.equal(calls, 0, 'wake probe must be blocked at 100% budget');
  assert.match(wake.message, /預算/);
  assert.equal(host.state.sleep.sleeping, true);

  const again = await host.chat('你在嗎', { now: new Date(t0.getTime() + 180_000) });
  assert.equal(again.sleeping, true);
  assert.equal(calls, 0);
  assert.match(again.notice, /預算/);
});

test('autoWakeOnChat and unrelated settings do not probe the model during budget sleep', async (t) => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return openaiOk('不該呼叫'); };
  const { host } = makeCloudHost(t, {
    fetchImpl, host: { timezone: 'Asia/Taipei', autoWakeOnChat: true },
  });
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  await host.updateSettings({
    provider: 'openai', model: 'gpt-4o-mini', budget: budgetPayload(),
  }, { now: t0 });
  seedLedger(host, { tokens: 1000 });
  await host.chat('嗨', { now: t0 });
  assert.equal(calls, 0);
  const asleep = await host.chat('你在嗎', { now: new Date(t0.getTime() + 10 * 60_000) });
  assert.equal(asleep.sleeping, true);
  assert.equal(calls, 0, 'auto wake must still respect the budget sleep');
  const toggled = await host.updateSettings(
    { requests: { daily: { enabled: false } } },
    { now: new Date(t0.getTime() + 11 * 60_000) },
  );
  assert.equal(toggled.state.sleep.sleeping, true);
  assert.equal(calls, 0);
});

test('raising the budget wakes the companion with a greeting and records probe usage', async (t) => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return openaiOk('我在。', { input_tokens: 20, output_tokens: 5, total_tokens: 25 });
  };
  const { host } = makeCloudHost(t, { fetchImpl });
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  await host.updateSettings({
    provider: 'openai', model: 'gpt-4o-mini', budget: budgetPayload(),
  }, { now: t0 });
  seedLedger(host, { tokens: 1000 });
  const slept = await host.chat('嗨', { now: t0 });
  assert.equal(slept.sleeping, true);
  assert.equal(calls, 0);
  const woke = await host.updateSettings(
    { budget: budgetPayload({ dailyTokens: 5000 }) },
    { now: new Date(t0.getTime() + 1000) },
  );
  assert.equal(calls, 1, 'recovered budget probes once');
  assert.equal(woke.state.sleep.sleeping, false);
  assert.match(woke.message, /預算已恢復，角色醒來了/);
  assert.ok(woke.state.messages.some((m) => m.kind === 'wake-greeting' && m.text === WAKE_GREETING));
  assert.equal(woke.state.stats.wakes, 1);
  assert.equal(woke.state.stats.modelFailures, 0);
  assert.equal(woke.state.budget.today.tokens, 1025);
  assert.equal(woke.state.budget.models.today[0].actual.calls, 2, 'seeded call plus the wake probe');
  assert.equal(woke.state.budget.models.today[0].actual.totalTokens, 1025);
});

test('tickLife wakes a budget-sleeping companion after recovery and marks budget-recovered', async (t) => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return openaiOk('我在。', { input_tokens: 20, output_tokens: 5, total_tokens: 25 });
  };
  const { host } = makeCloudHost(t, { fetchImpl, random: () => 0.05 });
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  await host.updateSettings({
    provider: 'openai', model: 'gpt-4o-mini', budget: budgetPayload(),
  }, { now: t0 });
  seedLedger(host, { tokens: 1000 });
  const first = await host.tickLife({ now: t0, random: () => 0.05 });
  assert.equal(first.sleeping, true);
  assert.equal(first.budget, 'sleep');
  assert.equal(host.state.sleep.sleeping, true);
  assert.equal(host.state.sleep.reason, 'budget');
  assert.equal(calls, 0);
  host.state.settings.budget.dailyTokens = 5000;
  const second = await host.tickLife({ now: new Date(t0.getTime() + 60_000), random: () => 0.05 });
  assert.equal(calls, 1);
  assert.equal(second.woke, true);
  assert.equal(second.wakeReason, 'budget-recovered');
  assert.equal(host.state.sleep.sleeping, false);
  assert.ok(host.state.messages.some((m) => m.kind === 'wake-greeting' && m.text === WAKE_GREETING));
});

test('chat wakes a budget-sleeping companion after recovery even without autoWakeOnChat', async (t) => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return openaiOk(calls === 1 ? '我在。' : '回來囉。', {
      input_tokens: 20, output_tokens: 5, total_tokens: 25,
    });
  };
  const { host } = makeCloudHost(t, { fetchImpl });
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  await host.updateSettings({
    provider: 'openai', model: 'gpt-4o-mini', budget: budgetPayload(),
  }, { now: t0 });
  seedLedger(host, { tokens: 1000 });
  await host.chat('嗨', { now: t0 });
  assert.equal(calls, 0);
  host.state.settings.budget.dailyTokens = 5000;
  const result = await host.chat('你醒了嗎', { now: new Date(t0.getTime() + 60_000) });
  assert.equal(calls, 2, 'probe then chat reply');
  assert.equal(result.sleeping, undefined);
  assert.equal(result.state.sleep.sleeping, false);
  assert.ok(result.state.messages.some((m) => m.kind === 'wake-greeting'));
  assert.equal(result.state.messages.at(-1).text, '回來囉。');
});

test('80% compact mode shortens context and output, still replies, and pauses tick fetches', async (t) => {
  let mode = 'local';
  const bodies = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    if (mode === 'local') return localOk('本機回覆。');
    bodies.push(body);
    return openaiOk('雲端回覆。', { input_tokens: 30, output_tokens: 10, total_tokens: 40 });
  };
  const { host } = makeHost(t, {
    fetchImpl, host: { timezone: 'Asia/Taipei', autoWakeOnChat: false },
  });
  for (let i = 0; i < 6; i += 1) {
    await host.chat('記憶' + i, { now: new Date('2026-01-01T11:00:00.000Z') });
  }
  await host.updateSettings({
    provider: 'openai',
    model: 'gpt-4o-mini',
    modelApiKey: 'unit-test-key',
    budget: budgetPayload(),
  }, { now: new Date('2026-01-01T11:30:00.000Z') });
  mode = 'openai';
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  const normal = await host.chat('正常聊天', { now: t0 });
  assert.equal(normal.sleeping, undefined);
  const normalPrompt = bodies[0].input;
  const normalRecallLines = normalPrompt.split('\n').filter((line) => line.startsWith('- '));
  assert.ok(normalRecallLines.length > 3, `expected normal recall lines > 3, got ${normalRecallLines.length}`);
  assert.equal(bodies[0].max_output_tokens, undefined);

  seedLedger(host, { tokens: 800 });
  host.state.messages = [];
  for (let i = 0; i < 8; i += 1) {
    host.state.messages.push({
      id: 'seed-' + i,
      role: i % 2 === 0 ? 'user' : 'companion',
      text: `MARK-${i}-` + 'x'.repeat(140) + `-TAIL-${i}`,
      kind: 'chat',
      at: '2026-01-01T11:40:00.000Z',
    });
  }
  const compact = await host.chat('現在聊', { now: t0 });
  assert.equal(compact.sleeping, undefined);
  assert.equal(compact.noticeKind, undefined);
  assert.equal(compact.state.budget.level, 'compact');
  assert.equal(compact.state.messages.at(-1).text, '雲端回覆。');
  const compactBody = bodies[1];
  assert.equal(compactBody.max_output_tokens, BUDGET_COMPACT.maxOutputTokens);
  const compactPrompt = compactBody.input;
  assert.ok(compactPrompt.includes('精簡模式'));
  assert.ok(!compactPrompt.includes('MARK-0-'));
  assert.ok(!compactPrompt.includes('MARK-4-'));
  assert.ok(compactPrompt.includes('MARK-5-'));
  assert.ok(compactPrompt.includes('MARK-7-'));
  assert.ok(!compactPrompt.includes('-TAIL-7'), 'compact mode truncates long lines');
  const compactRecallLines = compactPrompt.split('\n').filter((line) => line.startsWith('- '));
  assert.ok(compactRecallLines.length <= BUDGET_COMPACT.recallLines);
  assert.ok(compactRecallLines.length >= 1);

  const beforeMessages = host.state.messages.length;
  const tick = await host.tickLife({ now: new Date(t0.getTime() + 60_000), random: () => 0.05 });
  assert.equal(tick.budget, 'compact');
  assert.equal(tick.woke, false);
  assert.equal(bodies.length, 2, 'compact tick must not fetch platforms or call the model');
  assert.equal(host.state.messages.length, beforeMessages, 'compact tick sends no proactive message');
});

test('disabling the brake requires confirmRisk, states the risk, and stops blocking calls', async (t) => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return openaiOk('還是會回。', { input_tokens: 100, output_tokens: 20, total_tokens: 120 });
  };
  const { host } = makeCloudHost(t, { fetchImpl });
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  await host.updateSettings({ provider: 'openai', model: 'gpt-4o-mini' }, { now: t0 });
  assert.equal(host.snapshot().settings.budget.enabled, true);
  await assert.rejects(
    () => host.updateSettings({ budget: { enabled: false } }, { now: t0 }),
    /blocked: 關閉預算煞車前，請先勾選了解風險/,
  );
  assert.equal(host.snapshot().settings.budget.enabled, true);
  const off = await host.updateSettings(
    { budget: { enabled: false, confirmRisk: true } },
    { now: t0 },
  );
  assert.match(off.message, /預算煞車已關閉/);
  assert.ok(off.message.includes(BUDGET_DISABLE_RISK_NOTICE));
  assert.equal(off.state.settings.budget.enabled, false);
  assert.equal(off.state.budget.enabled, false);
  seedLedger(host, { tokens: 1000 });
  const reply = await host.chat('嗨', { now: t0 });
  assert.equal(calls, 1, 'disabled brake must not stop the model');
  assert.equal(reply.sleeping, undefined);
  assert.equal(reply.state.budget.level, 'normal');
  assert.equal(reply.state.budget.today.tokens, 1120);
  const on = await host.updateSettings(
    { budget: { enabled: true, confirmRisk: false } },
    { now: new Date(t0.getTime() + 1000) },
  );
  assert.match(on.message, /預算煞車已開啟/);
  assert.equal(on.state.settings.budget.enabled, true);
});

test('updateSettings validates budget payloads without changing existing settings', async (t) => {
  const { host } = makeCloudHost(t, { fetchImpl: async () => openaiOk('好。') });
  const before = JSON.stringify(host.state.settings);
  await assert.rejects(
    () => host.updateSettings({ budget: { enabled: true, unknown: 1 } }),
    /不支援的預算設定欄位/,
  );
  await assert.rejects(
    () => host.updateSettings({ budget: { enabled: true, dailyTokens: null, monthlyTokens: null } }),
    /至少要設定一個/,
  );
  await assert.rejects(
    () => host.updateSettings({ budget: { enabled: true, dailyTokens: 500 } }),
    /1000 到/,
  );
  await assert.rejects(
    () => host.updateSettings({ budget: { enabled: true, dailyUsd: 0 } }),
    /0.01 到/,
  );
  await assert.rejects(
    () => host.updateSettings({ budget: { enabled: 'no' } }),
    /布林值/,
  );
  assert.equal(JSON.stringify(host.state.settings), before);
});

test('error classification and quota sleep requests are unchanged by the budget feature', async (t) => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return failure(429); };
  const { host } = makeCloudHost(t, { fetchImpl, requestChance: 1, random: () => 0 });
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  await host.updateSettings({ provider: 'openai', model: 'gpt-4o-mini' }, { now: t0 });
  const result = await host.chat('嗨', { now: t0 });
  assert.equal(calls, 1);
  assert.equal(result.sleeping, true);
  assert.equal(result.state.sleep.reason, 'quota');
  assert.equal(result.state.stats.modelFailures, 1);
  assert.ok(result.state.messages.some((m) => m.kind === 'sleep-request'));
  assert.ok(result.state.sleep.requestLine);
});

test('crisis short-circuit still wins at 100% budget and elevated support still attaches during budget sleep', async (t) => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return openaiOk('不該呼叫'); };
  const { host } = makeCloudHost(t, { fetchImpl });
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  await host.updateSettings({
    provider: 'openai', model: 'gpt-4o-mini', budget: budgetPayload(),
  }, { now: t0 });
  seedLedger(host, { tokens: 1000 });
  const crisis = await host.chat('我真的不想活了，我想死', { now: t0 });
  assert.equal(crisis.crisis, true);
  assert.equal(calls, 0, 'crisis must never call the model');
  assert.equal(crisis.wellbeing.region, 'taiwan');
  assert.ok(crisis.state.messages.some((m) => m.kind === 'wellbeing-crisis'));
  assert.equal(host.state.sleep.sleeping, false);
  assert.equal(JSON.stringify(crisis).includes('我真的不想活了'), false);

  const elevated = await host.chat('我沒有想死', { now: t0 });
  assert.equal(elevated.sleeping, true);
  assert.equal(elevated.wellbeing.level, 'elevated');
  assert.equal(calls, 0);
  assert.ok(elevated.state.messages.some((m) => m.kind === 'wellbeing-elevated'));
  assert.equal(elevated.state.sleep.reason, 'budget');
});

test('local model calls are free in the host, and cloud usage is persisted and shown in snapshot', async (t) => {
  let localCalls = 0;
  const localHost = makeHost(t, {
    fetchImpl: async () => { localCalls += 1; return localOk('本機回覆。'); },
    host: { timezone: 'Asia/Taipei' },
  });
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  const localChat = await localHost.host.chat('嗨', { now: t0 });
  assert.equal(localCalls, 1);
  assert.equal(localChat.sleeping, undefined);
  const localUsage = localHost.host.state.usage.days['2026-01-01'];
  assert.equal(localUsage.free.calls, 1);
  assert.ok(localUsage.free.estimate.totalTokens > 0);
  assert.deepEqual(localUsage.models, {});
  const localSnap = localHost.host.snapshot();
  assert.equal(localSnap.budget.today.tokens, 0);
  assert.equal(localSnap.budget.today.calls, 0);
  assert.equal(localSnap.budget.free.today.calls, 1);
  assert.equal(localSnap.budget.level, 'normal');
  assert.equal(localSnap.settings.budget.enabled, true);
  assert.equal(localSnap.settings.budget.dailyTokens, BUDGET_DEFAULTS.dailyTokens);
  assert.equal(localSnap.settings.budget.monthlyTokens, BUDGET_DEFAULTS.monthlyTokens);

  let cloudCalls = 0;
  const cloudFetch = async () => {
    cloudCalls += 1;
    if (cloudCalls === 1) {
      return openaiOk('第一次。', { input_tokens: 120, output_tokens: 60, total_tokens: 180 });
    }
    return openaiOk('第二次。');
  };
  const cloud = makeCloudHost(t, { fetchImpl: cloudFetch });
  await cloud.host.updateSettings({
    provider: 'openai', model: 'gpt-4o-mini', budget: budgetPayload({ dailyTokens: 10000 }),
  }, { now: t0 });
  await cloud.host.chat('嗨', { now: t0 });
  const firstDay = cloud.host.state.usage.days['2026-01-01'].models['openai/gpt-4o-mini'];
  const firstEstimate = firstDay.estimate.totalTokens;
  assert.equal(firstDay.counted.totalTokens, 180);
  await cloud.host.chat('再聊', { now: new Date(t0.getTime() + 1000) });
  const day = cloud.host.state.usage.days['2026-01-01'].models['openai/gpt-4o-mini'];
  assert.equal(day.calls, 2);
  assert.equal(day.actual.calls, 1);
  assert.equal(day.actual.totalTokens, 180);
  assert.ok(day.estimate.totalTokens > 0);
  const secondEstimate = day.estimate.totalTokens - firstEstimate;
  assert.ok(secondEstimate > 0);
  assert.equal(day.counted.totalTokens, 180 + secondEstimate);
  const snap = cloud.host.snapshot();
  assert.equal(snap.budget.today.tokens, day.counted.totalTokens);
  assert.equal(snap.budget.today.microUsd, day.counted.microUsd);
  assert.equal(snap.budget.models.today.length, 1);
  assert.equal(snap.budget.models.today[0].actual.totalTokens, 180);
  assert.equal(snap.budget.models.today[0].estimate.totalTokens, day.estimate.totalTokens);
  assert.equal(snap.budget.retentionDays, BUDGET_RETENTION_DAYS);
  assert.equal(snap.budget.riskNotice, BUDGET_DISABLE_RISK_NOTICE);
  assert.equal(snap.budget.freeNote, BUDGET_FREE_NOTE);

  const stored = JSON.parse(readFileSync(join(cloud.dir, 'state', 'host', 'state.json'), 'utf8')).payload;
  assert.equal(stored.usage.days['2026-01-01'].models['openai/gpt-4o-mini'].calls, 2);
  assert.equal(stored.settings.budget.dailyTokens, 10000);
  cloud.host.close();
  const reopened = new LocalCompanionHost({
    root: cloud.dir,
    stateDir: join(cloud.dir, 'state'),
    envPath: cloud.envPath,
    personaPath: cloud.personaPath,
    examplePersonaPath: join(cloud.dir, 'missing-example.json'),
    fetchImpl: cloudFetch,
    now: () => t0,
    random: () => 0.5,
    proactiveIntervalMs: 0,
    requestChance: 0,
    timezone: 'Asia/Taipei',
  });
  assert.equal(reopened.snapshot().budget.today.tokens, snap.budget.today.tokens);
  assert.equal(reopened.snapshot().settings.budget.dailyTokens, 10000);
  reopened.close();
});

// ---------------------------------------------------------------------------
// UI
// ---------------------------------------------------------------------------

test('UI includes the usage dashboard and budget settings with no external links in script', () => {
  const { html, script } = uiScript();
  for (const id of [
    'usage-card', 'usage-level', 'usage-summary', 'usage-limits', 'usage-models', 'usage-free', 'usage-note',
    'budget-enabled', 'budget-daily-tokens', 'budget-monthly-tokens', 'budget-daily-usd',
    'budget-monthly-usd', 'budget-disable-confirm',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `missing ${id}`);
  }
  assert.ok(html.includes('模型用量與預算煞車'));
  assert.ok(html.includes('模型預算煞車（預設開啟，可調）'));
  assert.ok(html.includes('我餓到無法動了，去睡覺囉'));
  assert.doesNotMatch(script, /https?:\/\//i);
  assert.ok(script.includes('function renderUsage'));
});

test('UI renders dashboard numbers from the snapshot and hides it when budget data is absent', async (t) => {
  const { host } = makeCloudHost(t, { fetchImpl: async () => openaiOk('好。') });
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  await host.updateSettings({
    provider: 'openai', model: 'gpt-4o-mini', budget: budgetPayload(),
  }, { now: t0 });
  seedLedger(host, { tokens: 800, microUsd: 123456 });
  const state = host.snapshot();
  assert.equal(state.budget.level, 'compact');
  const { script } = uiScript();
  const page = await runPageScript(script, state);
  page.page.renderState(state, { sync: true });
  const level = page.document.getElementById('usage-level').textContent;
  assert.match(level, /精簡模式/);
  const summary = page.document.getElementById('usage-summary').textContent;
  assert.match(summary, /今日計入煞車用量：800 Token/);
  assert.match(summary, /預算最高使用比例：80%/);
  const limits = page.document.getElementById('usage-limits').children.map((child) => child.textContent);
  assert.equal(limits.length, 4);
  assert.ok(limits[0].includes('每日 Token 上限：800 Token / 1000 Token（80%，已達 80%：精簡模式）'), limits[0]);
  assert.ok(limits[1].includes('每月 Token 上限'));
  assert.ok(limits[2].includes('每日金額上限：未設定'));
  const modelTexts = page.document.getElementById('usage-models').children.map((child) => child.textContent);
  const joined = modelTexts.join('\n');
  assert.ok(joined.includes('openai/gpt-4o-mini'));
  assert.ok(joined.includes('估計'));
  assert.ok(joined.includes('實際'));
  assert.ok(joined.includes('計入煞車'));
  assert.match(page.document.getElementById('usage-free').textContent, /本機模型免費/);
  assert.match(page.document.getElementById('usage-note').textContent, /保留最近 62 天/);
  assert.equal(page.document.getElementById('budget-enabled').checked, true);
  assert.equal(page.document.getElementById('budget-daily-tokens').value, '1000');
  assert.equal(page.document.getElementById('budget-monthly-tokens').value, '1000000');
  assert.equal(page.document.getElementById('budget-daily-usd').value, '');
  host.close();

  const local = makeHost(t);
  const legacy = local.host.snapshot();
  delete legacy.budget;
  delete legacy.settings.budget;
  const legacyPage = await runPageScript(script, legacy);
  legacyPage.page.renderState(legacy, { sync: true });
  assert.equal(legacyPage.document.getElementById('usage-card').classList.contains('hidden'), true);
  assert.equal(legacyPage.document.getElementById('budget-enabled').checked, true);
  assert.equal(legacyPage.document.getElementById('budget-daily-tokens').value, '');
  local.host.close();
});

test('UI save sends budget settings and blocks disabling the brake without risk confirmation', async (t) => {
  const { host } = makeCloudHost(t, { fetchImpl: async () => openaiOk('好。') });
  const state = host.snapshot();
  const { script } = uiScript();
  const sent = [];
  const page = await runPageScript(script, state, {
    fetchExtra: async (path, options) => {
      if (path === '/api/settings') {
        sent.push(JSON.parse(options.body));
        return { ok: true, status: 200, json: async () => ({ message: '設定已儲存。', state }) };
      }
      return null;
    },
  });
  page.document.getElementById('budget-enabled').checked = false;
  page.document.getElementById('budget-disable-confirm').checked = false;
  page.document.getElementById('save-settings').dispatch('click');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(sent.length, 0, 'disabling without confirmRisk must not send');
  assert.equal(
    page.document.getElementById('settings-message').textContent,
    '關閉預算煞車前，請先勾選了解風險。',
  );

  page.document.getElementById('budget-disable-confirm').checked = true;
  page.document.getElementById('save-settings').dispatch('click');
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].budget, {
    enabled: false,
    dailyTokens: 200000,
    monthlyTokens: 4000000,
    dailyUsd: null,
    monthlyUsd: null,
    displayCurrency: 'USD',
    budgetCurrency: 'USD',
    manualFxRate: null,
    manualPriceInputUsdPer1m: null,
    manualPriceOutputUsdPer1m: null,
    dailyMoneyMinor: null,
    monthlyMoneyMinor: null,
    confirmRisk: true,
  });
  host.close();
});

// ---------------------------------------------------------------------------
// Round-1 review fixes: vulnerability blockers and completion blockers
// ---------------------------------------------------------------------------

test('B1 reported total, conservative excess pricing, total-only actual, and Anthropic cache tokens are preserved', async (t) => {
  assert.deepEqual(
    extractModelUsage('openai', { usage: { input_tokens: 10, output_tokens: 5, total_tokens: 20 } }),
    { inputTokens: 10, outputTokens: 5, totalTokens: 20 },
  );
  assert.deepEqual(
    extractModelUsage('openai', { usage: { total_tokens: 20 } }),
    { inputTokens: 0, outputTokens: 20, totalTokens: 20 },
  );
  assert.deepEqual(
    extractModelUsage('anthropic', {
      usage: {
        input_tokens: 10, output_tokens: 5,
        cache_read_input_tokens: 20, cache_creation_input_tokens: 30,
      },
    }),
    { inputTokens: 60, outputTokens: 5, totalTokens: 65 },
  );
  assert.deepEqual(
    extractModelUsage('anthropic', { usage: { input_tokens: 10, output_tokens: 5, total_tokens: 100 } }),
    { inputTokens: 10, outputTokens: 5, totalTokens: 100 },
  );

  const usage = { days: {} };
  recordModelUsage(usage, {
    dateKey: '2026-01-01', provider: 'openai', model: 'gpt-4o-mini',
    promptTokens: 100, replyTokens: 50,
    actualUsage: { inputTokens: 10, outputTokens: 5, totalTokens: 20 },
  });
  const entry = usage.days['2026-01-01'].models['openai/gpt-4o-mini'];
  assert.equal(entry.actual.calls, 1);
  assert.equal(entry.actual.inputTokens, 10);
  assert.equal(entry.actual.outputTokens, 5);
  assert.equal(entry.actual.totalTokens, 20);
  assert.equal(entry.counted.totalTokens, 20, 'counted uses reported total, not input+output only');
  assert.equal(entry.counted.microUsd, costMicroUsd('openai', 'gpt-4o-mini', 10, 5, 20));
  assert.ok(entry.counted.microUsd > costMicroUsd('openai', 'gpt-4o-mini', 10, 5),
    'tokens above input+output are priced conservatively at the output rate');

  const onlyTotal = { days: {} };
  recordModelUsage(onlyTotal, {
    dateKey: '2026-01-01', provider: 'openai', model: 'gpt-4o-mini',
    promptTokens: 1, replyTokens: 1, actualUsage: { totalTokens: 500 },
  });
  const onlyEntry = onlyTotal.days['2026-01-01'].models['openai/gpt-4o-mini'];
  assert.equal(onlyEntry.actual.calls, 1, 'total-only usage still counts as actual');
  assert.equal(onlyEntry.actual.inputTokens, 0);
  assert.equal(onlyEntry.actual.outputTokens, 500);
  assert.equal(onlyEntry.actual.totalTokens, 500);
  assert.equal(onlyEntry.counted.totalTokens, 500);
  assert.equal(onlyEntry.counted.microUsd, costMicroUsd('openai', 'gpt-4o-mini', 0, 500, 500));

  const hostFetch = async () => openaiOk('好。', { input_tokens: 10, output_tokens: 5, total_tokens: 20 });
  const { host } = makeCloudHost(t, { fetchImpl: hostFetch });
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  await host.updateSettings({ provider: 'openai', model: 'gpt-4o-mini', budget: budgetPayload() }, { now: t0 });
  await host.chat('嗨', { now: t0 });
  const hostEntry = host.state.usage.days['2026-01-01'].models['openai/gpt-4o-mini'];
  assert.equal(hostEntry.actual.totalTokens, 20);
  assert.equal(hostEntry.counted.totalTokens, 20);
  assert.equal(hostEntry.counted.microUsd, costMicroUsd('openai', 'gpt-4o-mini', 10, 5, 20));
  host.close();
});

test('B2 HTTP life tick ignores client-supplied future and past dates and cannot wake a budget-sleeping companion', async (t) => {
  const dir = tempDir(t);
  writeFileSync(join(dir, '.env'),
    'MODEL_PROVIDER=openai\nMODEL_NAME=gpt-4o-mini\nMODEL_API_KEY=unit-test-key\n');
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return openaiOk('不該呼叫'); };
  let server;
  t.after(async () => { try { await server?.close(); } catch { /* ignore */ } });
  server = await startLocalHost({
    root: dir,
    stateDir: join(dir, 'state'),
    envPath: join(dir, '.env'),
    personaPath: join(dir, 'missing-persona.json'),
    examplePersonaPath: join(dir, 'missing-example.json'),
    fetchImpl,
    now: () => new Date('2026-01-01T12:00:00.000Z'),
    random: () => 0.5,
    proactiveIntervalMs: 0,
    requestChance: 0,
  });
  const host = server.host;
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  await host.updateSettings({
    provider: 'openai', model: 'gpt-4o-mini', budget: budgetPayload(),
  }, { now: t0 });
  seedLedger(host, { dateKey: '2026-01-01', tokens: 1000 });
  const slept = await host.chat('嗨', { now: t0 });
  assert.equal(slept.sleeping, true);
  assert.equal(calls, 0);
  const messagesBefore = JSON.stringify(host.state.messages);
  const since = host.state.sleep.since;
  const auth = { 'x-ucp-token': host.token, 'content-type': 'application/json' };
  for (const bodyNow of ['2026-01-02T12:00:00.000Z', '2025-12-31T12:00:00.000Z']) {
    const res = await fetch(`http://127.0.0.1:${server.port}/api/life/tick`, {
      method: 'POST', headers: auth, body: JSON.stringify({ now: bodyNow }),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.summary.at, t0.toISOString());
    assert.equal(data.summary.sleeping, true);
    assert.equal(data.state.sleep.sleeping, true);
    assert.equal(data.state.sleep.since, since);
    assert.equal(JSON.stringify(data.state.messages), messagesBefore);
    assert.deepEqual(Object.keys(host.state.usage.days), ['2026-01-01']);
  }
  assert.equal(calls, 0, 'a future or past client date must not trigger a model probe');
  assert.equal(host.state.sleep.sleeping, true);
});

test('acceptance B1 a probe crossing 100% is saved before returning and stays consistent after restart', async (t) => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return openaiOk('我在。', { input_tokens: 25, output_tokens: 0, total_tokens: 25 });
  };
  const { host, dir, envPath, personaPath } = makeCloudHost(t, { fetchImpl });
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  await host.updateSettings({
    provider: 'openai', model: 'gpt-4o-mini',
    budget: budgetPayload({ dailyTokens: 1000, monthlyTokens: null }),
  }, { now: t0 });
  seedLedger(host, { tokens: 1000 });
  const slept = await host.chat('嗨', { now: t0 });
  assert.equal(slept.sleeping, true);
  assert.equal(calls, 0);
  host.state.settings.budget.dailyTokens = 1020;
  const wake = await host.wake({ now: t0 });
  assert.equal(wake.woke, false);
  assert.equal(calls, 1);
  assert.equal(wake.state.sleep.sleeping, true);
  const stored = JSON.parse(readFileSync(join(dir, 'state', 'host', 'state.json'), 'utf8')).payload;
  assert.equal(
    stored.usage.days['2026-01-01'].models['openai/gpt-4o-mini'].counted.totalTokens,
    1025,
    'the probe usage must be on disk before the early return',
  );
  assert.equal(stored.sleep.sleeping, true);
  host.close();
  const reopened = new LocalCompanionHost({
    root: dir,
    stateDir: join(dir, 'state'),
    envPath,
    personaPath,
    examplePersonaPath: join(dir, 'missing-example.json'),
    fetchImpl,
    now: () => t0,
    random: () => 0.5,
    proactiveIntervalMs: 0,
    requestChance: 0,
    timezone: 'Asia/Taipei',
  });
  const snap = reopened.snapshot();
  assert.equal(snap.budget.today.tokens, 1025);
  assert.equal(snap.sleep.sleeping, true);
  const again = await reopened.wake({ now: t0 });
  assert.equal(again.woke, false);
  assert.equal(calls, 1, 'an over-budget sleeping companion must not call the model again after restart');
  reopened.close();
});

test('acceptance B2 local free bucket keeps estimate and actual per model and never counts toward the brake', async (t) => {
  let localCalls = 0;
  const fetchImpl = async () => {
    localCalls += 1;
    if (localCalls === 1) {
      return localOk('本機回覆。', { prompt_tokens: 7, completion_tokens: 3, total_tokens: 10 });
    }
    return localOk('第二次。');
  };
  const { host } = makeHost(t, { fetchImpl, host: { timezone: 'Asia/Taipei' } });
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  const modelName = host.snapshot().model.model;
  await host.chat('嗨', { now: t0 });
  const afterFirst = host.state.usage.days['2026-01-01'].free;
  assert.equal(afterFirst.calls, 1);
  assert.ok(afterFirst.estimate.totalTokens > 0);
  assert.equal(afterFirst.actual.calls, 1);
  assert.equal(afterFirst.actual.inputTokens, 7);
  assert.equal(afterFirst.actual.outputTokens, 3);
  assert.equal(afterFirst.actual.totalTokens, 10);
  assert.equal(afterFirst.models[modelName].actual.totalTokens, 10);
  const firstEstimate = afterFirst.estimate.totalTokens;
  await host.chat('再聊', { now: new Date(t0.getTime() + 1000) });
  const day = host.state.usage.days['2026-01-01'].free;
  assert.equal(day.calls, 2);
  assert.equal(day.estimate.calls, 2);
  assert.ok(day.estimate.totalTokens > firstEstimate);
  assert.equal(day.actual.calls, 1);
  assert.equal(day.actual.totalTokens, 10);
  assert.equal(day.models[modelName].calls, 2);
  assert.equal(day.models[modelName].actual.totalTokens, 10);
  assert.equal(day.models[modelName].estimate.totalTokens, day.estimate.totalTokens);

  const snap = host.snapshot();
  assert.equal(snap.budget.today.tokens, 0);
  assert.equal(snap.budget.today.calls, 0);
  assert.equal(snap.budget.free.today.calls, 2);
  assert.equal(snap.budget.free.today.estimate.totalTokens, day.estimate.totalTokens);
  assert.equal(snap.budget.free.today.actual.totalTokens, 10);
  assert.equal(snap.budget.free.today.models[0].model, modelName);
  assert.equal(snap.budget.free.today.models[0].actual.totalTokens, 10);
  assert.equal(snap.budget.level, 'normal');

  const normalized = normalizeUsageLedger({
    days: {
      '2026-01-01': {
        models: {},
        free: {
          calls: 2,
          estimate: { calls: 2, inputTokens: 3, outputTokens: 4, totalTokens: 9 },
          actual: { calls: 1, inputTokens: 1, outputTokens: 2, totalTokens: 3 },
          models: {
            [modelName]: {
              calls: 2,
              estimate: { calls: 2, inputTokens: 3, outputTokens: 4, totalTokens: 9 },
              actual: { calls: 1, inputTokens: 1, outputTokens: 2, totalTokens: 3 },
            },
          },
        },
      },
    },
  });
  const normalizedFree = normalized.days['2026-01-01'].free;
  assert.equal(normalizedFree.estimate.totalTokens, 9);
  assert.equal(normalizedFree.actual.calls, 1);
  assert.equal(normalizedFree.actual.totalTokens, 3);
  assert.equal(normalizedFree.models[modelName].actual.totalTokens, 3);

  const { script } = uiScript();
  const page = await runPageScript(script, snap);
  page.page.renderState(snap, { sync: true });
  const freeText = page.document.getElementById('usage-free').textContent;
  assert.match(freeText, /本機模型免費/);
  assert.match(freeText, /估計/);
  assert.match(freeText, /實際回報/);
  assert.ok(freeText.includes(modelName));
  host.close();
});

test('B3 table-driven boundaries cover daily/monthly tokens and USD with microUSD conversion', () => {
  const at = new Date('2026-01-20T12:00:00.000Z');
  const dateKey = '2026-01-20';
  const cases = [
    { key: 'dailyTokens', limit: 1000, unit: 'tokens', below: 799, at80: 800, at100: 1000, above: 1001 },
    { key: 'monthlyTokens', limit: 1000, unit: 'tokens', below: 799, at80: 800, at100: 1000, above: 1001 },
    { key: 'dailyUsd', limit: 1, unit: 'microUsd', below: 799999, at80: 800000, at100: 1000000, above: 1000001 },
    { key: 'monthlyUsd', limit: 1, unit: 'microUsd', below: 799999, at80: 800000, at100: 1000000, above: 1000001 },
  ];
  for (const item of cases) {
    const settings = budgetPayload({
      dailyTokens: null, monthlyTokens: null, dailyUsd: null, monthlyUsd: null,
      [item.key]: item.limit,
    });
    const evaluate = (used) => evaluateBudget({
      settings,
      usage: {
        days: {
          [dateKey]: {
            models: {
              'openai/gpt-4o-mini': {
                provider: 'openai', model: 'gpt-4o-mini', calls: 1,
                estimate: { inputTokens: 0, outputTokens: 0, totalTokens: 0, microUsd: 0 },
                actual: { inputTokens: 0, outputTokens: 0, totalTokens: 0, microUsd: 0, calls: 0 },
                counted: item.unit === 'tokens'
                  ? { totalTokens: used, microUsd: 0 } : { totalTokens: 0, microUsd: used },
              },
            },
            free: { calls: 0 },
          },
        },
      },
      now: at,
      timezone: 'Asia/Taipei',
    });
    assert.equal(evaluate(item.below).level, 'normal', `${item.key} below 80%`);
    assert.equal(evaluate(item.below).ratios[item.key].hit, 'normal', `${item.key} below 80% hit`);
    assert.equal(evaluate(item.at80).level, 'compact', `${item.key} exactly 80%`);
    assert.equal(evaluate(item.at80).ratios[item.key].hit, 'compact', `${item.key} exactly 80% hit`);
    assert.equal(evaluate(item.at80).ratios[item.key].percent, 80, `${item.key} exactly 80% percent`);
    assert.equal(evaluate(item.at100).level, 'sleep', `${item.key} exactly 100%`);
    assert.equal(evaluate(item.at100).ratios[item.key].hit, 'sleep', `${item.key} exactly 100% hit`);
    assert.equal(evaluate(item.above).level, 'sleep', `${item.key} above 100%`);
  }
});

test('B3 named regressions: monthly token 100% sleeps and monthly USD 80%/100% trigger', () => {
  const at = new Date('2026-01-20T12:00:00.000Z');
  const day = (entry) => ({
    days: {
      '2026-01-15': {
        models: {
          'openai/gpt-4o-mini': {
            provider: 'openai', model: 'gpt-4o-mini', calls: 1,
            estimate: { inputTokens: 0, outputTokens: 0, totalTokens: 0, microUsd: 0 },
            actual: { inputTokens: 0, outputTokens: 0, totalTokens: 0, microUsd: 0, calls: 0 },
            counted: entry,
          },
        },
        free: { calls: 0 },
      },
    },
  });
  const monthlyToken = evaluateBudget({
    settings: budgetPayload({
      dailyTokens: null, monthlyTokens: 1000, dailyUsd: null, monthlyUsd: null,
    }),
    usage: day({ totalTokens: 1000, microUsd: 0 }),
    now: at,
    timezone: 'Asia/Taipei',
  });
  assert.equal(monthlyToken.level, 'sleep', 'monthly token exactly 100% must sleep');
  const monthlyUsd80 = evaluateBudget({
    settings: budgetPayload({
      dailyTokens: null, monthlyTokens: null, dailyUsd: null, monthlyUsd: 1,
    }),
    usage: day({ totalTokens: 0, microUsd: 800000 }),
    now: at,
    timezone: 'Asia/Taipei',
  });
  assert.equal(monthlyUsd80.level, 'compact', 'monthly USD exactly 80% must compact');
  const monthlyUsd100 = evaluateBudget({
    settings: budgetPayload({
      dailyTokens: null, monthlyTokens: null, dailyUsd: null, monthlyUsd: 1,
    }),
    usage: day({ totalTokens: 0, microUsd: 1000000 }),
    now: at,
    timezone: 'Asia/Taipei',
  });
  assert.equal(monthlyUsd100.level, 'sleep', 'monthly USD exactly 100% must sleep');
});

test('N2 a value just below a threshold floors its displayed percent and never shows the threshold', () => {
  const summary = evaluateBudget({
    settings: budgetPayload({
      dailyTokens: null, monthlyTokens: null, dailyUsd: 1, monthlyUsd: null,
    }),
    usage: {
      days: {
        '2026-01-01': {
          models: {
            'openai/gpt-4o-mini': {
              provider: 'openai', model: 'gpt-4o-mini', calls: 1,
              estimate: { inputTokens: 0, outputTokens: 0, totalTokens: 0, microUsd: 0 },
              actual: { inputTokens: 0, outputTokens: 0, totalTokens: 0, microUsd: 0, calls: 0 },
              counted: { totalTokens: 0, microUsd: 799999 },
            },
          },
          free: { calls: 0 },
        },
      },
    },
    now: new Date('2026-01-01T12:00:00.000Z'),
    timezone: 'Asia/Taipei',
  });
  assert.equal(summary.level, 'normal');
  assert.equal(summary.ratios.dailyUsd.hit, 'normal');
  assert.equal(summary.ratios.dailyUsd.percent, 79.9);
});

test('disabling the brake only requires confirmRisk when switching from enabled to disabled', async (t) => {
  const { host } = makeCloudHost(t, { fetchImpl: async () => openaiOk('好。') });
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  await host.updateSettings({ budget: { enabled: false, confirmRisk: true } }, { now: t0 });
  const saved = await host.updateSettings({
    budget: { enabled: false, dailyTokens: 2000, confirmRisk: false },
  }, { now: new Date(t0.getTime() + 1000) });
  assert.equal(saved.state.settings.budget.enabled, false);
  assert.equal(saved.state.settings.budget.dailyTokens, 2000);
  host.close();
});

test('switching to a free local model wakes a cloud budget sleep and local chat is never blocked', async (t) => {
  let localCalls = 0;
  const fetchImpl = async () => {
    localCalls += 1;
    return localOk('本機回覆。', { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 });
  };
  const { host } = makeCloudHost(t, { fetchImpl });
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  await host.updateSettings({
    provider: 'openai', model: 'gpt-4o-mini', budget: budgetPayload(),
  }, { now: t0 });
  seedLedger(host, { tokens: 1000 });
  const slept = await host.chat('嗨', { now: t0 });
  assert.equal(slept.sleeping, true);
  const switched = await host.updateSettings({ provider: 'local' }, { now: t0 });
  assert.equal(switched.state.sleep.sleeping, false);
  assert.ok(localCalls >= 1, 'the wake probe uses the free local model');
  const reply = await host.chat('再聊', { now: t0 });
  assert.equal(reply.sleeping, undefined);
  assert.ok(localCalls >= 2);
  const snap = host.snapshot();
  assert.equal(snap.budget.level, 'normal');
  assert.equal(snap.budget.brakeApplies, false);
  assert.equal(snap.budget.today.tokens, 1000, 'local calls must not add to the seeded cloud usage');
  assert.equal(snap.budget.today.calls, 1);
  assert.ok(snap.budget.free.today.calls >= 1);
  host.close();
});

test('N3 UI budget input ranges, defaults, and thresholds come from shared constants', async (t) => {
  const { html } = uiScript();
  assert.ok(html.includes(
    `id="budget-daily-tokens" type="number" min="${BUDGET_LIMITS.dailyTokens.min}" max="${BUDGET_LIMITS.dailyTokens.max}" step="1" placeholder="預設 ${BUDGET_DEFAULTS.dailyTokens}"`,
  ));
  assert.ok(html.includes(
    `id="budget-monthly-tokens" type="number" min="${BUDGET_LIMITS.monthlyTokens.min}" max="${BUDGET_LIMITS.monthlyTokens.max}" step="1" placeholder="預設 ${BUDGET_DEFAULTS.monthlyTokens}"`,
  ));
  assert.ok(html.includes(
    `id="budget-daily-usd" type="number" min="${BUDGET_LIMITS.dailyUsd.min}" max="${BUDGET_LIMITS.dailyUsd.max}" step="0.01"`,
  ));
  assert.ok(html.includes(
    `id="budget-monthly-usd" type="number" min="${BUDGET_LIMITS.monthlyUsd.min}" max="${BUDGET_LIMITS.monthlyUsd.max}" step="0.01"`,
  ));
  assert.ok(html.includes(
    `用量達任一上限 ${BUDGET_THRESHOLDS.compactPercent}% 進入精簡模式`,
  ));
  assert.ok(html.includes(
    `達 ${BUDGET_THRESHOLDS.sleepPercent}% 進入睡眠`,
  ));
  const { host } = makeCloudHost(t, { fetchImpl: async () => openaiOk('好。') });
  const snap = host.snapshot();
  assert.deepEqual(snap.budget.limitRanges, BUDGET_LIMITS);
  assert.deepEqual(snap.budget.thresholds, BUDGET_THRESHOLDS);
  host.close();
});

test('UI allows saving other settings while the brake is already disabled without risk confirmation', async (t) => {
  const { host } = makeCloudHost(t, { fetchImpl: async () => openaiOk('好。') });
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  await host.updateSettings({ budget: { enabled: false, confirmRisk: true } }, { now: t0 });
  const state = host.snapshot();
  const { script } = uiScript();
  const sent = [];
  const page = await runPageScript(script, state, {
    fetchExtra: async (path, options) => {
      if (path === '/api/settings') {
        sent.push(JSON.parse(options.body));
        return { ok: true, status: 200, json: async () => ({ message: '設定已儲存。', state }) };
      }
      return null;
    },
  });
  page.page.renderState(state, { sync: true });
  assert.equal(page.document.getElementById('budget-enabled').checked, false);
  page.document.getElementById('budget-disable-confirm').checked = false;
  page.document.getElementById('save-settings').dispatch('click');
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].budget.enabled, false);
  assert.equal(sent[0].budget.confirmRisk, false);
  host.close();
});

test('N5 compact mode keeps the existing 0.001 daily request after a chat reply and both scenes unchanged', async (t) => {
  assert.equal(REQUEST_CHANCE, 0.001);
  assert.deepEqual([...REQUEST_SCENES], ['sleep', 'daily']);
  assert.ok(SLEEP_REQUEST_LINES.length > 0);
  assert.ok(DAILY_REQUEST_LINES.length > 0);
  const { host } = makeCloudHost(t, {
    fetchImpl: async () => openaiOk('好。'),
    requestChance: REQUEST_CHANCE,
    random: () => 0,
  });
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  await host.updateSettings({
    provider: 'openai', model: 'gpt-4o-mini', budget: budgetPayload(),
  }, { now: t0 });
  seedLedger(host, { tokens: 800 });
  const reply = await host.chat('嗨', { now: t0 });
  assert.equal(reply.sleeping, undefined);
  assert.equal(reply.state.budget.level, 'compact');
  assert.ok(reply.state.messages.some((message) => message.kind === 'daily-request'),
    'compact chat still attaches the 0.001 daily request as a chat interaction, not proactive contact');
  host.close();
});

test('N6 budget sleep without a model reports both the budget and missing model in wake', async (t) => {
  const { host } = makeHost(t, {
    fetchImpl: async () => openaiOk('不該呼叫'),
    envText: 'MODEL_PROVIDER=openai\nMODEL_NAME=gpt-4o-mini\n',
    host: { timezone: 'Asia/Taipei' },
  });
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  await host.updateSettings({
    provider: 'openai', model: 'gpt-4o-mini', budget: budgetPayload(),
  }, { now: t0 });
  seedLedger(host, { tokens: 1000 });
  const slept = await host.chat('嗨', { now: t0 });
  assert.equal(slept.sleeping, true);
  const result = await host.wake({ now: t0 });
  assert.equal(result.woke, false);
  assert.match(result.message, /預算/);
  assert.match(result.message, /模型/);
  host.close();
});

test('usage accounting failure is fail-open and records one safe four-column error without raw details', async (t) => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return openaiOk('還是回覆。', { input_tokens: 1, output_tokens: 1, total_tokens: 2 });
  };
  const { host } = makeCloudHost(t, { fetchImpl });
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  await host.updateSettings({ provider: 'openai', model: 'gpt-4o-mini' }, { now: t0 });
  host.state.usage = Object.freeze({});
  const reply = await host.chat('嗨', { now: t0 });
  assert.equal(calls, 1);
  assert.equal(reply.sleeping, undefined);
  assert.ok(reply.state.messages.some((message) => message.role === 'companion' && message.text === '還是回覆。'));
  const records = host.state.diary.filter((entry) => entry.errorCategory);
  assert.ok(records.length >= 1);
  const record = records.at(-1);
  assert.deepEqual(Object.keys(record).sort(), [
    'errorAt', 'errorCategory', 'errorPlatform', 'errorSurface',
  ]);
  assert.equal(record.errorPlatform, 'openai');
  assert.equal(record.errorSurface, '聊天紀錄');
  assert.equal(JSON.stringify(record).includes('usage ledger is required'), false);
  host.close();
});

function actualDay(actualCalls, {
  tokens = 100, microUsd = 1000, actualTokens = 0, actualMicroUsd = 0,
} = {}) {
  return {
    models: {
      'openai/gpt-4o-mini': {
        provider: 'openai',
        model: 'gpt-4o-mini',
        calls: 1,
        estimate: { inputTokens: tokens, outputTokens: 0, totalTokens: tokens, microUsd },
        actual: {
          inputTokens: actualTokens, outputTokens: 0, totalTokens: actualTokens,
          microUsd: actualMicroUsd, calls: actualCalls,
        },
        counted: { totalTokens: tokens, microUsd },
      },
    },
    free: { calls: 0, tokens: 0, models: {} },
  };
}

test('third-round fix 1: zero actualCalls renders the no-actual-report note', async (t) => {
  const { host } = makeCloudHost(t);
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  await host.updateSettings({
    provider: 'openai', model: 'gpt-4o-mini', budget: budgetPayload(),
  }, { now: t0 });
  host.state.usage = { days: { '2026-01-01': actualDay(0) } };
  const state = host.snapshot();
  assert.equal(state.budget.today.actualCalls, 0);
  assert.equal(state.budget.month.actualCalls, 0);
  const { script } = uiScript();
  const page = await runPageScript(script, state);
  page.page.renderState(state, { sync: true });
  const summary = page.document.getElementById('usage-summary').textContent;
  assert.match(summary, /今日計入煞車用量/);
  assert.match(summary, /（尚無實際回報）/);
  host.close();
});

test('third-round fix 1: one actualCalls renders the actual number without the no-report note', async (t) => {
  const { host } = makeCloudHost(t);
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  await host.updateSettings({
    provider: 'openai', model: 'gpt-4o-mini', budget: budgetPayload(),
  }, { now: t0 });
  host.state.usage = {
    days: {
      '2026-01-01': actualDay(1, { actualTokens: 123, actualMicroUsd: 456789 }),
    },
  };
  const state = host.snapshot();
  assert.equal(state.budget.today.actualCalls, 1);
  assert.equal(state.budget.month.actualCalls, 1);
  const { script } = uiScript();
  const page = await runPageScript(script, state);
  page.page.renderState(state, { sync: true });
  const summary = page.document.getElementById('usage-summary').textContent;
  assert.match(summary, /實際 123 Token／依定價估算 US\$0\.4568/);
  assert.equal(summary.includes('（尚無實際回報）'), false);
  host.close();
});

test('third-round fix 1: actualCalls aggregates today and month across days and months', async (t) => {
  const { host } = makeCloudHost(t, { now: () => new Date('2026-02-02T12:00:00.000Z') });
  const t0 = new Date('2026-02-02T12:00:00.000Z');
  await host.updateSettings({
    provider: 'openai', model: 'gpt-4o-mini', budget: budgetPayload(),
  }, { now: t0 });
  host.state.usage = {
    days: {
      '2026-01-31': actualDay(2),
      '2026-02-01': actualDay(1),
      '2026-02-02': actualDay(3),
    },
  };
  const state = host.snapshot();
  assert.equal(state.budget.todayKey, '2026-02-02');
  assert.equal(state.budget.monthKey, '2026-02');
  assert.equal(state.budget.today.actualCalls, 3);
  assert.equal(state.budget.month.actualCalls, 4);
  assert.equal(Number.isInteger(state.budget.today.actualCalls), true);
  assert.equal(Number.isInteger(state.budget.month.actualCalls), true);
  const { script } = uiScript();
  const page = await runPageScript(script, state);
  page.page.renderState(state, { sync: true });
  const summary = page.document.getElementById('usage-summary').textContent;
  assert.equal(summary.includes('（尚無實際回報）'), false);
  host.close();
});

test('third-round fix 2: enabled cloud brake at 100% renders the sleep label', async (t) => {
  const { host } = makeCloudHost(t);
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  await host.updateSettings({
    provider: 'openai', model: 'gpt-4o-mini', budget: budgetPayload(),
  }, { now: t0 });
  seedLedger(host, { tokens: 1000 });
  const state = host.snapshot();
  assert.equal(state.budget.enabled, true);
  assert.equal(state.budget.brakeApplies, true);
  assert.equal(state.budget.level, 'sleep');
  const { script } = uiScript();
  const page = await runPageScript(script, state);
  page.page.renderState(state, { sync: true });
  const limits = page.document.getElementById('usage-limits').children.map((child) => child.textContent).join('\n');
  assert.ok(limits.includes('已達 100%：睡眠'), limits);
  assert.equal(limits.includes('煞車停用'), false);
  assert.equal(limits.includes('本機免費，不計入煞車'), false);
  host.close();
});

test('third-round fix 2: disabled brake never renders the sleep label', async (t) => {
  const { host } = makeCloudHost(t);
  const t0 = new Date('2026-01-01T12:00:00.000Z');
  await host.updateSettings({
    provider: 'openai', model: 'gpt-4o-mini', budget: budgetPayload(),
  }, { now: t0 });
  seedLedger(host, { tokens: 1000 });
  await host.updateSettings({
    budget: { enabled: false, confirmRisk: true },
  }, { now: t0 });
  const state = host.snapshot();
  assert.equal(state.budget.enabled, false);
  assert.equal(state.budget.level, 'normal');
  const { script } = uiScript();
  const page = await runPageScript(script, state);
  page.page.renderState(state, { sync: true });
  const level = page.document.getElementById('usage-level').textContent;
  const limits = page.document.getElementById('usage-limits').children.map((child) => child.textContent).join('\n');
  assert.ok(level.includes('煞車停用'), level);
  assert.ok(limits.includes('煞車停用'), limits);
  assert.equal(limits.includes('睡眠'), false);
  assert.equal(limits.includes('已達 100%'), false);
  host.close();
});

test('third-round fix 2: local free mode never renders the sleep label', async (t) => {
  const { host } = makeHost(t);
  seedLedger(host, { tokens: 200000 });
  const state = host.snapshot();
  assert.equal(state.budget.enabled, true);
  assert.equal(state.budget.brakeApplies, false);
  assert.equal(state.budget.level, 'normal');
  const { script } = uiScript();
  const page = await runPageScript(script, state);
  page.page.renderState(state, { sync: true });
  const level = page.document.getElementById('usage-level').textContent;
  const limits = page.document.getElementById('usage-limits').children.map((child) => child.textContent).join('\n');
  assert.ok(level.includes('本機免費，不計入煞車'), level);
  assert.ok(limits.includes('本機免費，不計入煞車'), limits);
  assert.equal(limits.includes('睡眠'), false);
  assert.equal(limits.includes('已達 100%'), false);
  host.close();
});
