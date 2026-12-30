// Model token/cost budget brake and usage ledger (host-layer pure logic).
// Every threshold, default limit, compact-mode parameter, retention window,
// and price-table entry is defined here so it can be adjusted in one place.
// Local models are free and never count toward the brake; cloud providers
// count provider-reported usage when available and local estimates otherwise.
// Actual totals are conservative: a reported total is never smaller than
// input + output, and tokens that only appear in a total (or exceed the
// input/output breakdown) are priced at the output rate.
import { localDateKey } from '../time.mjs';
import { computeUsageEvent, currencyExponent, DEFAULT_COST_BUFFER_BPS } from './pricing.mjs';

export const BUDGET_THRESHOLDS = Object.freeze({
  compactPercent: 80,
  sleepPercent: 100,
});

export const BUDGET_DEFAULTS = Object.freeze({
  enabled: true,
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
  costBufferBps: DEFAULT_COST_BUFFER_BPS,
});
export const BUDGET_CURRENCIES = Object.freeze(['USD', 'TWD', 'SGD']);
export const BUDGET_PRICING_KEYS = Object.freeze([
  'displayCurrency', 'budgetCurrency', 'manualFxRate',
  'manualPriceInputUsdPer1m', 'manualPriceOutputUsdPer1m',
  'dailyMoneyMinor', 'monthlyMoneyMinor', 'costBufferBps',
]);
export const BUDGET_MONEY_KEYS = Object.freeze(['dailyMoneyMinor', 'monthlyMoneyMinor']);
function moneyMinorMax(currency) { return 100000n * (10n ** BigInt(currencyExponent(currency))); }
function validMoneyMinor(value, currency) {
  return typeof value === 'string' && /^\d+$/.test(value)
    && BigInt(value) > 0n && BigInt(value) <= moneyMinorMax(currency);
}

export const BUDGET_LIMITS = Object.freeze({
  dailyTokens: Object.freeze({ min: 1000, max: 1000000000, kind: 'tokens' }),
  monthlyTokens: Object.freeze({ min: 1000, max: 1000000000, kind: 'tokens' }),
  dailyUsd: Object.freeze({ min: 0.01, max: 100000, kind: 'usd' }),
  monthlyUsd: Object.freeze({ min: 0.01, max: 100000, kind: 'usd' }),
});

export const BUDGET_LIMIT_KEYS = Object.freeze([
  'dailyTokens', 'monthlyTokens', 'dailyUsd', 'monthlyUsd',
]);

// Compact mode (80%): fewer recent lines, fewer recalled memories, shorter
// lines and a smaller output-token cap for the model request.
export const BUDGET_COMPACT = Object.freeze({
  recentMessages: 4,
  recallLines: 3,
  recentMaxChars: 120,
  maxOutputTokens: 200,
});

// Usage history keeps this many local days; older days are pruned.
export const BUDGET_RETENTION_DAYS = 62;

export const BUDGET_DISABLE_RISK_NOTICE = '關閉預算煞車後，模型用量不再受限，額度可能失控並產生服務商費用；請自行留意用量。';
export const BUDGET_FREE_NOTE = '本機模型免費，不計入預算煞車。';

// Prices are estimates in USD per million tokens. Actual billing always comes
// from the provider; unknown cloud models have no price (missing_price), never a generic default.
export const MODEL_PRICES_USD_PER_MILLION = Object.freeze({
  openai: Object.freeze({
    'gpt-4o-mini': Object.freeze({ input: 0.15, output: 0.6 }),
    'gpt-4o': Object.freeze({ input: 2.5, output: 10 }),
  }),
  anthropic: Object.freeze({
    'claude-3-5-haiku': Object.freeze({ input: 0.8, output: 4 }),
    'claude-3-5-sonnet': Object.freeze({ input: 3, output: 15 }),
  }),
  gemini: Object.freeze({
    'gemini-1.5-flash': Object.freeze({ input: 0.075, output: 0.3 }),
    'gemini-1.5-pro': Object.freeze({ input: 1.25, output: 5 }),
  }),
});

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function nonNegativeInt(value) {
  return Number.isInteger(value) && value >= 0 ? value : null;
}

function emptyTokens() {
  return { inputTokens: 0, outputTokens: 0, totalTokens: 0, microUsd: 0 };
}

function emptyEntry(provider, model) {
  return {
    provider,
    model,
    calls: 0,
    estimate: emptyTokens(),
    actual: { ...emptyTokens(), calls: 0 },
    counted: { totalTokens: 0, microUsd: 0 },
    money: emptyMoney(),
  };
}
function emptyMoney() {
  return { byCurrency: {}, missingPriceCalls: 0, legacyMissingPriceCalls: 0, legacyEstimate: false, events: [] };
}
function minorStr(v) { return typeof v === 'string' && /^\d+$/.test(v) ? v : null; }
function addMinor(a, b) { return (BigInt(a ?? '0') + BigInt(b ?? '0')).toString(); }
function normalizeMoney(raw, provider, model, calls, countedMicroUsd) {
  const money = emptyMoney();
  if (isPlainObject(raw)) {
    if (isPlainObject(raw.byCurrency)) {
      for (const [cur, bucket] of Object.entries(raw.byCurrency)) {
        if (!BUDGET_CURRENCIES.includes(cur) || !isPlainObject(bucket)) continue;
        money.byCurrency[cur] = {
          estimateMinor: minorStr(bucket.estimateMinor) ?? '0',
          reportedMinor: minorStr(bucket.reportedMinor) ?? '0',
          countedMinor: minorStr(bucket.countedMinor) ?? '0',
        };
      }
    }
    money.missingPriceCalls = nonNegativeInt(raw.missingPriceCalls) ?? 0;
    money.legacyMissingPriceCalls = nonNegativeInt(raw.legacyMissingPriceCalls) ?? 0;
    money.legacyEstimate = raw.legacyEstimate === true;
    if (Array.isArray(raw.events)) money.events = raw.events.filter(isPlainObject).slice(-1000);
  }
  const hasEvents = money.events.length > 0;
  if (!hasEvents && calls > 0 && money.missingPriceCalls === 0 && money.legacyMissingPriceCalls === 0) {
    if (!priceForModel(provider, model) && countedMicroUsd === 0) {
      // Materialize legacy missing-price calls so a later priced event
      // cannot make the unknown-cost history disappear.
      money.legacyMissingPriceCalls = calls;
      money.missingPriceCalls = calls;
      money.legacyEstimate = true;
    } else if (countedMicroUsd > 0) {
      money.legacyEstimate = true;
      const usd = money.byCurrency.USD ?? { estimateMinor: '0', reportedMinor: '0', countedMinor: '0' };
      if (usd.countedMinor === '0') usd.countedMinor = String(Math.ceil(countedMicroUsd / 10000));
      money.byCurrency.USD = usd;
    }
  }
  if (money.legacyMissingPriceCalls > money.missingPriceCalls) {
    money.missingPriceCalls = money.legacyMissingPriceCalls;
  }
  return money;
}

export function defaultBudgetSettings() {
  return { ...BUDGET_DEFAULTS };
}

export function priceForModel(provider, model) {
  const table = MODEL_PRICES_USD_PER_MILLION[provider];
  if (!table) return null;
  if (Object.hasOwn(table, model)) return table[model];
  const prefixes = Object.keys(table)
    .filter((key) => key !== 'default' && typeof model === 'string' && model.startsWith(key))
    .sort((a, b) => b.length - a.length);
  if (prefixes.length > 0) return table[prefixes[0]];
  return null; // P1.5: unknown models never fall into a generic default price
}

// microUsd is an integer number of millionths of a US dollar. Since prices
// are USD per million tokens, tokens * price already yields micro-dollars.
// When a provider reports only a total, or a total larger than input+output,
// the unexplained tokens are priced at the output rate (never cheaper than
// input for the bundled tables), so cost is an upper estimate rather than an
// underestimate.
export function costMicroUsd(provider, model, inputTokens, outputTokens, reportedTotalTokens = null) {
  const price = priceForModel(provider, model);
  if (!price) return 0;
  const input = nonNegativeInt(inputTokens) ?? 0;
  const output = nonNegativeInt(outputTokens) ?? 0;
  const reportedTotal = nonNegativeInt(reportedTotalTokens);
  const extra = reportedTotal === null ? 0 : Math.max(0, reportedTotal - (input + output));
  return Math.max(0, Math.round(input * price.input + (output + extra) * price.output));
}

export function estimateTokens(text) {
  const value = typeof text === 'string' ? text : '';
  if (value === '') return 0;
  let cjk = 0;
  let other = 0;
  for (const char of value) {
    const code = char.codePointAt(0);
    const isCjk = (code >= 0x3000 && code <= 0x9fff)
      || (code >= 0xf900 && code <= 0xfaff)
      || (code >= 0xff00 && code <= 0xffef)
      || (code >= 0xac00 && code <= 0xd7af);
    if (isCjk) cjk += 1;
    else if (!/\s/.test(char)) other += 1;
  }
  return cjk + Math.ceil(other / 4);
}

export function validateBudgetSettings(settings) {
  if (!isPlainObject(settings)) throw new TypeError('預算設定格式不正確');
  const allowedKeys = ['enabled', ...BUDGET_LIMIT_KEYS, ...BUDGET_PRICING_KEYS];
  const unknown = Object.keys(settings).find((key) => !allowedKeys.includes(key));
  if (unknown) throw new TypeError(`不支援的預算設定欄位：${unknown}`);
  if (typeof settings.enabled !== 'boolean') throw new TypeError('預算煞車開關必須是布林值');
  for (const key of BUDGET_LIMIT_KEYS) {
    const value = settings[key];
    if (value === null || value === undefined) continue;
    const range = BUDGET_LIMITS[key];
    if (range.kind === 'tokens') {
      if (!Number.isInteger(value) || value < range.min || value > range.max) {
        throw new TypeError(`${key} 必須是 ${range.min} 到 ${range.max} 的整數`);
      }
    } else if (typeof value !== 'number' || !Number.isFinite(value)
        || value < range.min || value > range.max) {
      throw new TypeError(`${key} 必須是 ${range.min} 到 ${range.max} 的數字`);
    }
  }
  for (const key of ['displayCurrency', 'budgetCurrency']) {
    if (settings[key] !== undefined && !BUDGET_CURRENCIES.includes(settings[key])) {
      throw new TypeError(`${key} 只支援 USD、TWD、SGD`);
    }
  }
  if (settings.manualFxRate !== null && settings.manualFxRate !== undefined
      && (typeof settings.manualFxRate !== 'number' || !Number.isFinite(settings.manualFxRate)
        || settings.manualFxRate < 0.000000001 || settings.manualFxRate > 10000)) {
    throw new TypeError('manualFxRate 必須是不小於 0.000000001 的數字');
  }
  for (const key of ['manualPriceInputUsdPer1m', 'manualPriceOutputUsdPer1m']) {
    const v = settings[key];
    if (v !== null && v !== undefined
        && (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 100000 || (v > 0 && v < 0.000000001))) {
      throw new TypeError(`${key} 必須是 0 到 100000 的數字`);
    }
  }
  const hasIn = settings.manualPriceInputUsdPer1m !== null && settings.manualPriceInputUsdPer1m !== undefined;
  const hasOut = settings.manualPriceOutputUsdPer1m !== null && settings.manualPriceOutputUsdPer1m !== undefined;
  if (hasIn !== hasOut) throw new TypeError('手動估價的輸入與輸出單價要一起填');
  const budgetCurrency = settings.budgetCurrency ?? 'USD';
  for (const key of BUDGET_MONEY_KEYS) {
    const v = settings[key];
    if (v !== null && v !== undefined && !validMoneyMinor(v, budgetCurrency)) {
      throw new TypeError(`${key} 必須是 ${budgetCurrency} 最小單位的正整數字串，且不超過上限`);
    }
  }
  if (settings.costBufferBps !== null && settings.costBufferBps !== undefined
      && (!Number.isInteger(settings.costBufferBps) || settings.costBufferBps < 0 || settings.costBufferBps > 100000)) {
    throw new TypeError('costBufferBps 必須是 0 到 100000 的整數');
  }
  if (settings.enabled && [...BUDGET_LIMIT_KEYS, ...BUDGET_MONEY_KEYS]
      .every((key) => settings[key] === null || settings[key] === undefined)) {
    throw new TypeError('預算煞車開啟時，至少要設定一個每日或每月上限');
  }
  return {
    enabled: settings.enabled,
    dailyTokens: settings.dailyTokens ?? null,
    monthlyTokens: settings.monthlyTokens ?? null,
    dailyUsd: settings.dailyUsd ?? null,
    monthlyUsd: settings.monthlyUsd ?? null,
    displayCurrency: settings.displayCurrency ?? 'USD',
    budgetCurrency: settings.budgetCurrency ?? 'USD',
    manualFxRate: settings.manualFxRate ?? null,
    manualPriceInputUsdPer1m: settings.manualPriceInputUsdPer1m ?? null,
    manualPriceOutputUsdPer1m: settings.manualPriceOutputUsdPer1m ?? null,
    dailyMoneyMinor: settings.dailyMoneyMinor ?? null,
    monthlyMoneyMinor: settings.monthlyMoneyMinor ?? null,
    costBufferBps: settings.costBufferBps ?? DEFAULT_COST_BUFFER_BPS,
  };
}

export function normalizeBudgetSettings(raw, base = defaultBudgetSettings()) {
  const result = {
    enabled: base.enabled === true,
    dailyTokens: base.dailyTokens ?? null,
    monthlyTokens: base.monthlyTokens ?? null,
    dailyUsd: base.dailyUsd ?? null,
    monthlyUsd: base.monthlyUsd ?? null,
    displayCurrency: BUDGET_CURRENCIES.includes(base.displayCurrency) ? base.displayCurrency : 'USD',
    budgetCurrency: BUDGET_CURRENCIES.includes(base.budgetCurrency) ? base.budgetCurrency : 'USD',
    manualFxRate: base.manualFxRate ?? null,
    manualPriceInputUsdPer1m: base.manualPriceInputUsdPer1m ?? null,
    manualPriceOutputUsdPer1m: base.manualPriceOutputUsdPer1m ?? null,
    dailyMoneyMinor: validMoneyMinor(base.dailyMoneyMinor, BUDGET_CURRENCIES.includes(base.budgetCurrency) ? base.budgetCurrency : 'USD') ? base.dailyMoneyMinor : null,
    monthlyMoneyMinor: validMoneyMinor(base.monthlyMoneyMinor, BUDGET_CURRENCIES.includes(base.budgetCurrency) ? base.budgetCurrency : 'USD') ? base.monthlyMoneyMinor : null,
    costBufferBps: Number.isInteger(base.costBufferBps) && base.costBufferBps >= 0 && base.costBufferBps <= 100000 ? base.costBufferBps : DEFAULT_COST_BUFFER_BPS,
  };
  if (!isPlainObject(raw)) return result;
  if (typeof raw.enabled === 'boolean') result.enabled = raw.enabled;
  for (const key of BUDGET_LIMIT_KEYS) {
    const value = raw[key];
    if (value === null) {
      result[key] = null;
      continue;
    }
    if (value === undefined) continue;
    const range = BUDGET_LIMITS[key];
    const valid = range.kind === 'tokens'
      ? Number.isInteger(value) && value >= range.min && value <= range.max
      : typeof value === 'number' && Number.isFinite(value) && value >= range.min && value <= range.max;
    if (valid) result[key] = value;
  }
  for (const key of ['displayCurrency', 'budgetCurrency']) {
    if (BUDGET_CURRENCIES.includes(raw[key])) result[key] = raw[key];
  }
  if (raw.manualFxRate === null) result.manualFxRate = null;
  else if (typeof raw.manualFxRate === 'number' && Number.isFinite(raw.manualFxRate)
      && raw.manualFxRate >= 0.000000001 && raw.manualFxRate <= 10000) result.manualFxRate = raw.manualFxRate;
  for (const key of ['manualPriceInputUsdPer1m', 'manualPriceOutputUsdPer1m']) {
    if (raw[key] === null) result[key] = null;
    else if (typeof raw[key] === 'number' && Number.isFinite(raw[key])
        && raw[key] >= 0 && raw[key] <= 100000 && !(raw[key] > 0 && raw[key] < 0.000000001)) result[key] = raw[key];
  }
  for (const key of BUDGET_MONEY_KEYS) {
    if (raw[key] === null) result[key] = null;
    else if (validMoneyMinor(raw[key], result.budgetCurrency)) result[key] = raw[key];
    // Invalid/over-cap stored values are dropped, never converted from legacy
    // USD by FX into a setting validate would reject (no settings lock-out).
  }
  if (raw.costBufferBps === null) result.costBufferBps = DEFAULT_COST_BUFFER_BPS;
  else if (Number.isInteger(raw.costBufferBps) && raw.costBufferBps >= 0 && raw.costBufferBps <= 100000) result.costBufferBps = raw.costBufferBps;
  if (result.enabled && [...BUDGET_LIMIT_KEYS, ...BUDGET_MONEY_KEYS].every((key) => result[key] === null)) {
    result.dailyTokens = BUDGET_DEFAULTS.dailyTokens;
    result.monthlyTokens = BUDGET_DEFAULTS.monthlyTokens;
  }
  return result;
}

function normalizeTokens(raw) {
  const source = isPlainObject(raw) ? raw : {};
  return {
    inputTokens: nonNegativeInt(source.inputTokens) ?? 0,
    outputTokens: nonNegativeInt(source.outputTokens) ?? 0,
    totalTokens: nonNegativeInt(source.totalTokens) ?? 0,
    microUsd: nonNegativeInt(source.microUsd) ?? 0,
  };
}

function normalizeEntry(key, raw) {
  const [keyProvider, ...rest] = String(key).split('/');
  const provider = typeof raw?.provider === 'string' && raw.provider !== ''
    ? raw.provider : keyProvider;
  const model = typeof raw?.model === 'string' && raw.model !== ''
    ? raw.model : rest.join('/');
  const estimate = normalizeTokens(raw?.estimate);
  const actualRaw = normalizeTokens(raw?.actual);
  const actual = {
    ...actualRaw,
    calls: nonNegativeInt(raw?.actual?.calls) ?? 0,
  };
  const countedRaw = isPlainObject(raw?.counted) ? raw.counted : {};
  const countedTokens = nonNegativeInt(countedRaw.totalTokens);
  const countedMicro = nonNegativeInt(countedRaw.microUsd);
  const counted = {
    totalTokens: countedTokens !== null
      ? countedTokens : (actual.calls > 0 ? actual.totalTokens : estimate.totalTokens),
    microUsd: countedMicro !== null
      ? countedMicro : (actual.calls > 0 ? actual.microUsd : estimate.microUsd),
  };
  const calls = nonNegativeInt(raw?.calls) ?? 0;
  return {
    provider,
    model,
    calls,
    estimate,
    actual,
    counted,
    money: normalizeMoney(raw?.money, provider, model, calls, counted.microUsd),
  };
}

function emptyFreeTokens(calls = 0) {
  return { calls, inputTokens: 0, outputTokens: 0, totalTokens: 0 };
}

function emptyFreeEntry(model) {
  return {
    model,
    calls: 0,
    estimate: emptyFreeTokens(),
    actual: emptyFreeTokens(),
  };
}

function normalizeFreeTokens(raw, fallbackCalls = 0, legacyTokens = null) {
  const source = isPlainObject(raw) ? raw : {};
  const inputTokens = nonNegativeInt(source.inputTokens) ?? 0;
  const outputTokens = nonNegativeInt(source.outputTokens) ?? 0;
  const reportedTotal = nonNegativeInt(source.totalTokens);
  const fallbackTotal = nonNegativeInt(legacyTokens);
  return {
    calls: nonNegativeInt(source.calls) ?? fallbackCalls,
    inputTokens,
    outputTokens,
    totalTokens: Math.max(reportedTotal ?? fallbackTotal ?? 0, inputTokens + outputTokens),
  };
}

function normalizeFree(raw) {
  const source = isPlainObject(raw) ? raw : {};
  const calls = nonNegativeInt(source.calls) ?? 0;
  const legacyTokens = nonNegativeInt(source.tokens);
  const estimate = normalizeFreeTokens(source.estimate, calls, legacyTokens);
  const actual = normalizeFreeTokens(source.actual, 0);
  const models = {};
  if (isPlainObject(source.models)) {
    for (const [key, entry] of Object.entries(source.models)) {
      if (!isPlainObject(entry)) continue;
      const modelCalls = nonNegativeInt(entry.calls) ?? 0;
      const modelLegacyTokens = nonNegativeInt(entry.tokens);
      models[key] = {
        model: key,
        calls: modelCalls,
        estimate: normalizeFreeTokens(entry.estimate, modelCalls, modelLegacyTokens),
        actual: normalizeFreeTokens(entry.actual, 0),
      };
    }
  }
  return { calls, estimate, actual, models };
}

function emptyFree() {
  return {
    calls: 0,
    estimate: emptyFreeTokens(),
    actual: emptyFreeTokens(),
    models: {},
  };
}

// Parse one provider-reported usage object. Only total still counts as actual
// usage; missing input/output are derived conservatively and a reported total
// is never allowed to fall below input + output.
function normalizeActualUsage(actualUsage) {
  if (!isPlainObject(actualUsage)) return null;
  const input = nonNegativeInt(actualUsage.inputTokens);
  const output = nonNegativeInt(actualUsage.outputTokens);
  const total = nonNegativeInt(actualUsage.totalTokens);
  if (input === null && output === null && total === null) return null;
  let inputTokens = input ?? 0;
  let outputTokens = output ?? 0;
  if (total !== null) {
    if (input === null && output === null) {
      inputTokens = 0;
      outputTokens = total;
    } else if (input === null) {
      inputTokens = Math.max(0, total - outputTokens);
    } else if (output === null) {
      outputTokens = Math.max(0, total - inputTokens);
    }
  }
  const sum = inputTokens + outputTokens;
  return {
    inputTokens,
    outputTokens,
    totalTokens: total === null ? sum : Math.max(total, sum),
  };
}

export function normalizeUsageLedger(raw, maxDays = BUDGET_RETENTION_DAYS) {
  const ledger = { days: {} };
  if (!isPlainObject(raw) || !isPlainObject(raw.days)) return ledger;
  const dateKeys = Object.keys(raw.days)
    .filter((key) => /^\d{4}-\d{2}-\d{2}$/.test(key) && isPlainObject(raw.days[key]))
    .sort()
    .slice(-maxDays);
  for (const dateKey of dateKeys) {
    const day = raw.days[dateKey];
    const models = {};
    if (isPlainObject(day.models)) {
      for (const [key, entry] of Object.entries(day.models)) {
        if (!isPlainObject(entry)) continue;
        models[key] = normalizeEntry(key, entry);
      }
    }
    ledger.days[dateKey] = { models, free: normalizeFree(day.free) };
  }
  return ledger;
}

export function pruneUsageLedger(usage, todayKey, maxDays = BUDGET_RETENTION_DAYS) {
  if (!isPlainObject(usage) || !isPlainObject(usage.days)) return usage;
  const keys = Object.keys(usage.days).filter((key) => /^\d{4}-\d{2}-\d{2}$/.test(key)).sort();
  const base = new Date(`${todayKey}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) return usage;
  const cutoff = new Date(base.getTime() - (maxDays - 1) * 24 * 60 * 60 * 1000)
    .toISOString().slice(0, 10);
  for (const key of keys) {
    if (key < cutoff) delete usage.days[key];
  }
  return usage;
}

/**
 * Record one model call into the ledger. Cloud calls update estimate and
 * actual separately; `counted` uses provider-reported actual tokens when the
 * provider returned usage (including a total-only response), otherwise the
 * local estimate. Local calls only update the free bucket, which keeps its
 * own estimate and actual tokens per model, and never count toward the brake.
 */
export function recordModelUsage(usage, {
  dateKey, provider, model, promptTokens = 0, replyTokens = 0, actualUsage = null,
  pricing = null, at = null,
}) {
  if (!isPlainObject(usage)) throw new TypeError('usage ledger is required');
  if (!isPlainObject(usage.days)) usage.days = {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateKey))) throw new TypeError('dateKey must be YYYY-MM-DD');
  const day = usage.days[dateKey] ?? { models: {}, free: emptyFree() };
  if (!isPlainObject(day.models)) day.models = {};
  day.free = normalizeFree(day.free);
  usage.days[dateKey] = day;
  const input = nonNegativeInt(promptTokens) ?? 0;
  const output = nonNegativeInt(replyTokens) ?? 0;
  const total = input + output;
  const actual = normalizeActualUsage(actualUsage);
  if (provider === 'local') {
    const freeKey = String(model || 'local');
    day.free.calls += 1;
    day.free.estimate.calls += 1;
    day.free.estimate.inputTokens += input;
    day.free.estimate.outputTokens += output;
    day.free.estimate.totalTokens += total;
    const modelFree = day.free.models[freeKey] ?? emptyFreeEntry(freeKey);
    modelFree.calls += 1;
    modelFree.estimate.calls += 1;
    modelFree.estimate.inputTokens += input;
    modelFree.estimate.outputTokens += output;
    modelFree.estimate.totalTokens += total;
    if (actual) {
      day.free.actual.calls += 1;
      day.free.actual.inputTokens += actual.inputTokens;
      day.free.actual.outputTokens += actual.outputTokens;
      day.free.actual.totalTokens += actual.totalTokens;
      modelFree.actual.calls += 1;
      modelFree.actual.inputTokens += actual.inputTokens;
      modelFree.actual.outputTokens += actual.outputTokens;
      modelFree.actual.totalTokens += actual.totalTokens;
    }
    day.free.models[freeKey] = modelFree;
    return { free: true, totalTokens: total, actualTotalTokens: actual?.totalTokens ?? null };
  }
  const key = `${provider}/${model}`;
  const rawEntry = day.models[key];
  const entry = rawEntry ? normalizeEntry(key, rawEntry) : emptyEntry(provider, model);
  entry.provider = provider;
  entry.model = model;
  entry.calls += 1;
  entry.estimate.inputTokens += input;
  entry.estimate.outputTokens += output;
  entry.estimate.totalTokens += total;
  // Pricing snapshot captured at gate time; concurrent settings edits during
  // the model call must not reprice this event.
  const snapSettings = normalizeBudgetSettings(pricing?.settings ?? {});
  const budgetCurrency = snapSettings.budgetCurrency;
  const displayCurrency = snapSettings.displayCurrency;
  const mkEvent = (inTok, outTok, reported) => computeUsageEvent({
    provider, model, at: at ?? new Date(`${dateKey}T00:00:00Z`),
    inputTokens: inTok, outputTokens: outTok,
    catalog: pricing?.catalog, fxRates: pricing?.fxRates ?? [],
    displayCurrency, budgetCurrency,
    costBufferBps: snapSettings.costBufferBps, usageReported: reported,
  });
  const estimateEvent = mkEvent(input, output, false);
  const extra = actual ? Math.max(0, actual.totalTokens - (actual.inputTokens + actual.outputTokens)) : 0;
  const reportedEvent = actual ? mkEvent(actual.inputTokens, actual.outputTokens + extra, true) : null;
  const countedEvent = reportedEvent ?? estimateEvent;
  const microOf = (ev) => ev?.source_cost_nano && ev.source_currency === 'USD'
    ? Number((BigInt(ev.source_cost_nano) + 999n) / 1000n) : 0;
  entry.estimate.microUsd += microOf(estimateEvent);
  if (actual) {
    entry.actual.calls += 1;
    entry.actual.inputTokens += actual.inputTokens;
    entry.actual.outputTokens += actual.outputTokens;
    entry.actual.totalTokens += actual.totalTokens;
    entry.actual.microUsd += microOf(reportedEvent);
    entry.counted.totalTokens += actual.totalTokens;
  } else {
    entry.counted.totalTokens += total;
  }
  entry.counted.microUsd += microOf(countedEvent);
  const bucket = entry.money.byCurrency[budgetCurrency]
    ?? { estimateMinor: '0', reportedMinor: '0', countedMinor: '0' };
  if (estimateEvent.budget_cost_minor !== null) bucket.estimateMinor = addMinor(bucket.estimateMinor, estimateEvent.budget_cost_minor);
  if (reportedEvent?.budget_cost_minor != null) bucket.reportedMinor = addMinor(bucket.reportedMinor, reportedEvent.budget_cost_minor);
  const missing = countedEvent.budget_cost_minor === null;
  if (missing) entry.money.missingPriceCalls += 1;
  else bucket.countedMinor = addMinor(bucket.countedMinor, countedEvent.budget_cost_minor);
  entry.money.byCurrency[budgetCurrency] = bucket;
  entry.money.events = [...entry.money.events, {
    ...countedEvent,
    estimate_cost_minor: estimateEvent.budget_cost_minor,
    reported_cost_minor: reportedEvent?.budget_cost_minor ?? null,
    counted_cost_minor: missing ? null : countedEvent.budget_cost_minor,
    counted_currency: budgetCurrency,
    legacy_estimate: false,
  }].slice(-1000);
  day.models[key] = entry;
  return { free: false, totalTokens: total, countedTokens: actual?.totalTokens ?? total,
    countedCostMinor: missing ? null : countedEvent.budget_cost_minor, countedCurrency: budgetCurrency };
}

function emptyTotals() {
  return {
    tokens: 0,
    microUsd: 0,
    calls: 0,
    estimateTokens: 0,
    estimateMicroUsd: 0,
    actualTokens: 0,
    actualMicroUsd: 0,
    actualCalls: 0,
    freeCalls: 0,
    freeTokens: 0,
    freeActualCalls: 0,
    freeActualTokens: 0,
    moneyByCurrency: {},
    missingPriceCalls: 0,
    legacyMissingPriceCalls: 0,
  };
}
function mergeMoneyTotals(totals, entry) {
  const money = entry.money ?? normalizeMoney(null, entry.provider, entry.model,
    nonNegativeInt(entry.calls) ?? 0, nonNegativeInt(entry.counted?.microUsd) ?? 0);
  totals.missingPriceCalls += money.missingPriceCalls;
  totals.legacyMissingPriceCalls += money.legacyMissingPriceCalls;
  for (const [cur, bucket] of Object.entries(money.byCurrency)) {
    const t = totals.moneyByCurrency[cur]
      ?? { estimateMinor: '0', reportedMinor: '0', countedMinor: '0' };
    t.estimateMinor = addMinor(t.estimateMinor, bucket.estimateMinor);
    t.reportedMinor = addMinor(t.reportedMinor, bucket.reportedMinor);
    t.countedMinor = addMinor(t.countedMinor, bucket.countedMinor);
    totals.moneyByCurrency[cur] = t;
  }
}

function sumDay(day) {
  const totals = emptyTotals();
  if (!isPlainObject(day)) return totals;
  for (const entry of Object.values(day.models ?? {})) {
    if (!isPlainObject(entry)) continue;
    totals.tokens += nonNegativeInt(entry.counted?.totalTokens) ?? 0;
    totals.microUsd += nonNegativeInt(entry.counted?.microUsd) ?? 0;
    totals.calls += nonNegativeInt(entry.calls) ?? 0;
    totals.estimateTokens += nonNegativeInt(entry.estimate?.totalTokens) ?? 0;
    totals.estimateMicroUsd += nonNegativeInt(entry.estimate?.microUsd) ?? 0;
    totals.actualTokens += nonNegativeInt(entry.actual?.totalTokens) ?? 0;
    totals.actualMicroUsd += nonNegativeInt(entry.actual?.microUsd) ?? 0;
    totals.actualCalls += nonNegativeInt(entry.actual?.calls) ?? 0;
    mergeMoneyTotals(totals, entry);
  }
  const free = normalizeFree(day.free);
  totals.freeCalls = free.calls;
  totals.freeTokens = free.estimate.totalTokens;
  totals.freeActualCalls = free.actual.calls;
  totals.freeActualTokens = free.actual.totalTokens;
  return totals;
}

function ratioState(used, limit, thresholds) {
  const compactHit = used * 100 >= limit * thresholds.compactPercent;
  const sleepHit = used * 100 >= limit * thresholds.sleepPercent;
  return {
    used,
    limit,
    ratio: limit > 0 ? used / limit : 0,
    // Floor to one decimal so a value just below a threshold never displays
    // as if it had reached the threshold; hit is still computed exactly.
    percent: limit > 0 ? Math.floor((used * 1000) / limit) / 10 : 0,
    compactHit,
    sleepHit,
    hit: sleepHit ? 'sleep' : (compactHit ? 'compact' : 'normal'),
  };
}

export function evaluateBudget({
  settings, usage, now = new Date(), timezone = null, thresholds = BUDGET_THRESHOLDS,
}) {
  const budget = normalizeBudgetSettings(settings);
  const todayKey = localDateKey(now, timezone);
  const monthKey = todayKey.slice(0, 7);
  const days = isPlainObject(usage?.days) ? usage.days : {};
  const todayTotals = emptyTotals();
  const monthTotals = emptyTotals();
  for (const [dateKey, day] of Object.entries(days)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;
    const totals = sumDay(day);
    const mergeInto = (target) => {
      for (const key of Object.keys(target)) {
        if (key === 'moneyByCurrency') {
          for (const [cur, bucket] of Object.entries(totals.moneyByCurrency)) {
            const t = target.moneyByCurrency[cur]
              ?? { estimateMinor: '0', reportedMinor: '0', countedMinor: '0' };
            t.estimateMinor = addMinor(t.estimateMinor, bucket.estimateMinor);
            t.reportedMinor = addMinor(t.reportedMinor, bucket.reportedMinor);
            t.countedMinor = addMinor(t.countedMinor, bucket.countedMinor);
            target.moneyByCurrency[cur] = t;
          }
        } else target[key] += totals[key];
      }
    };
    if (dateKey === todayKey) mergeInto(todayTotals);
    if (dateKey.slice(0, 7) === monthKey) mergeInto(monthTotals);
  }
  const limits = {
    dailyTokens: budget.dailyTokens,
    monthlyTokens: budget.monthlyTokens,
    dailyUsd: budget.dailyUsd,
    monthlyUsd: budget.monthlyUsd,
  };
  const usages = {
    dailyTokens: todayTotals.tokens,
    monthlyTokens: monthTotals.tokens,
    dailyUsd: todayTotals.microUsd,
    monthlyUsd: monthTotals.microUsd,
  };
  const limitMicro = {
    dailyUsd: budget.dailyUsd === null ? null : Math.round(budget.dailyUsd * 1000000),
    monthlyUsd: budget.monthlyUsd === null ? null : Math.round(budget.monthlyUsd * 1000000),
  };
  const ratios = {};
  const triggered = [];
  let worstPercent = null;
  for (const key of BUDGET_LIMIT_KEYS) {
    if (limits[key] === null || limits[key] === undefined) {
      ratios[key] = null;
      continue;
    }
    const limitValue = key.endsWith('Usd') ? limitMicro[key] : limits[key];
    const state = ratioState(usages[key], limitValue, thresholds);
    ratios[key] = state;
    if (worstPercent === null || state.percent > worstPercent) worstPercent = state.percent;
    if (state.hit !== 'normal') triggered.push({ limit: key, ...state });
  }
  const moneyState = (totals, limitMinor) => {
    const cur = budget.budgetCurrency;
    const bucket = totals.moneyByCurrency[cur];
    const otherCurrencies = Object.entries(totals.moneyByCurrency)
      .filter(([c, b]) => c !== cur && BigInt(b.countedMinor) > 0n).map(([c]) => c);
    const incomplete = totals.missingPriceCalls > 0 || otherCurrencies.length > 0;
    const countedMinor = bucket ? bucket.countedMinor
      : (incomplete ? null : '0');
    let ratio = null;
    if (limitMinor !== null && limitMinor !== undefined) {
      const used = countedMinor === null ? 0 : Number(BigInt(countedMinor));
      const limit = Number(BigInt(limitMinor));
      ratio = { ...ratioState(used, limit, thresholds), usedMinor: countedMinor, limitMinor, currency: cur, incomplete };
      if (incomplete) { ratio.hit = 'sleep'; ratio.sleepHit = true; }
    }
    return {
      currency: cur, displayCurrency: budget.displayCurrency,
      countedMinor, estimateMinor: bucket?.estimateMinor ?? '0',
      reportedMinor: bucket?.reportedMinor ?? '0',
      incomplete, missingPriceCalls: totals.missingPriceCalls,
      legacyMissingPriceCalls: totals.legacyMissingPriceCalls,
      byCurrency: totals.moneyByCurrency, otherCurrencies, ratio,
      note: '估算成本，不是服務商帳單',
    };
  };
  const money = {
    daily: moneyState(todayTotals, budget.dailyMoneyMinor),
    monthly: moneyState(monthTotals, budget.monthlyMoneyMinor),
  };
  ratios.dailyMoney = money.daily.ratio;
  ratios.monthlyMoney = money.monthly.ratio;
  for (const [key, state] of [['dailyMoney', money.daily], ['monthlyMoney', money.monthly]]) {
    if (state.ratio && state.ratio.hit !== 'normal') triggered.push({ limit: key, ...state.ratio });
    if (state.ratio && (worstPercent === null || state.ratio.percent > worstPercent)) worstPercent = state.ratio.percent;
  }
  // Legacy USD limit with unknown-price usage is also incomplete: sleep.
  const legacyIncomplete = (budget.dailyUsd !== null && todayTotals.missingPriceCalls > 0)
    || (budget.monthlyUsd !== null && monthTotals.missingPriceCalls > 0);
  if (legacyIncomplete) triggered.push({ limit: 'legacyUsdMissingPrice', hit: 'sleep', sleepHit: true, incomplete: true });
  let level = 'normal';
  if (budget.enabled) {
    if (triggered.some((item) => item.hit === 'sleep')) level = 'sleep';
    else if (triggered.some((item) => item.hit === 'compact')) level = 'compact';
  }
  return {
    enabled: budget.enabled,
    level,
    thresholds: { ...thresholds },
    todayKey,
    monthKey,
    today: {
      tokens: todayTotals.tokens,
      microUsd: todayTotals.microUsd,
      calls: todayTotals.calls,
      estimateTokens: todayTotals.estimateTokens,
      estimateMicroUsd: todayTotals.estimateMicroUsd,
      actualTokens: todayTotals.actualTokens,
      actualMicroUsd: todayTotals.actualMicroUsd,
      actualCalls: todayTotals.actualCalls,
      freeCalls: todayTotals.freeCalls,
      freeTokens: todayTotals.freeTokens,
      freeActualCalls: todayTotals.freeActualCalls,
      freeActualTokens: todayTotals.freeActualTokens,
    },
    month: {
      tokens: monthTotals.tokens,
      microUsd: monthTotals.microUsd,
      calls: monthTotals.calls,
      estimateTokens: monthTotals.estimateTokens,
      estimateMicroUsd: monthTotals.estimateMicroUsd,
      actualTokens: monthTotals.actualTokens,
      actualMicroUsd: monthTotals.actualMicroUsd,
      actualCalls: monthTotals.actualCalls,
      freeCalls: monthTotals.freeCalls,
      freeTokens: monthTotals.freeTokens,
      freeActualCalls: monthTotals.freeActualCalls,
      freeActualTokens: monthTotals.freeActualTokens,
    },
    limits: { ...limits, dailyMoneyMinor: budget.dailyMoneyMinor, monthlyMoneyMinor: budget.monthlyMoneyMinor, budgetCurrency: budget.budgetCurrency, displayCurrency: budget.displayCurrency },
    money,
    ratios,
    percent: worstPercent,
    triggered,
  };
}

function sumModels(days, filter) {
  const combined = new Map();
  for (const [dateKey, day] of Object.entries(days)) {
    if (!filter(dateKey)) continue;
    if (!isPlainObject(day?.models)) continue;
    for (const [key, entry] of Object.entries(day.models)) {
      const current = combined.get(key) ?? emptyEntry(entry.provider, entry.model);
      current.calls += nonNegativeInt(entry.calls) ?? 0;
      for (const field of ['inputTokens', 'outputTokens', 'totalTokens', 'microUsd']) {
        current.estimate[field] += nonNegativeInt(entry.estimate?.[field]) ?? 0;
        current.actual[field] += nonNegativeInt(entry.actual?.[field]) ?? 0;
      }
      current.actual.calls += nonNegativeInt(entry.actual?.calls) ?? 0;
      current.counted.totalTokens += nonNegativeInt(entry.counted?.totalTokens) ?? 0;
      current.counted.microUsd += nonNegativeInt(entry.counted?.microUsd) ?? 0;
      const m = entry.money ?? normalizeMoney(null, entry.provider, entry.model,
        nonNegativeInt(entry.calls) ?? 0, nonNegativeInt(entry.counted?.microUsd) ?? 0);
      current.money.missingPriceCalls += m.missingPriceCalls;
      current.money.legacyMissingPriceCalls += m.legacyMissingPriceCalls;
      current.money.legacyEstimate = current.money.legacyEstimate || m.legacyEstimate;
      for (const [cur, bucket] of Object.entries(m.byCurrency)) {
        const t = current.money.byCurrency[cur] ?? { estimateMinor: '0', reportedMinor: '0', countedMinor: '0' };
        t.estimateMinor = addMinor(t.estimateMinor, bucket.estimateMinor);
        t.reportedMinor = addMinor(t.reportedMinor, bucket.reportedMinor);
        t.countedMinor = addMinor(t.countedMinor, bucket.countedMinor);
        current.money.byCurrency[cur] = t;
      }
      current.money.events = [...current.money.events, ...m.events].slice(-1000);
      combined.set(key, current);
    }
  }
  return [...combined.entries()]
    .map(([key, entry]) => ({ key, ...entry }))
    .sort((a, b) => b.counted.totalTokens - a.counted.totalTokens || a.key.localeCompare(b.key));
}

function addFreeTokens(target, source) {
  target.calls += nonNegativeInt(source?.calls) ?? 0;
  target.inputTokens += nonNegativeInt(source?.inputTokens) ?? 0;
  target.outputTokens += nonNegativeInt(source?.outputTokens) ?? 0;
  target.totalTokens += nonNegativeInt(source?.totalTokens) ?? 0;
}

function sumFree(days, filter) {
  const models = new Map();
  const totals = emptyFree();
  for (const [dateKey, day] of Object.entries(days)) {
    if (!filter(dateKey)) continue;
    const free = normalizeFree(day?.free);
    totals.calls += free.calls;
    addFreeTokens(totals.estimate, free.estimate);
    addFreeTokens(totals.actual, free.actual);
    for (const [key, entry] of Object.entries(free.models)) {
      const current = models.get(key) ?? emptyFreeEntry(key);
      current.calls += entry.calls;
      addFreeTokens(current.estimate, entry.estimate);
      addFreeTokens(current.actual, entry.actual);
      models.set(key, current);
    }
  }
  return {
    calls: totals.calls,
    estimate: totals.estimate,
    actual: totals.actual,
    models: [...models.values()]
      .sort((a, b) => b.estimate.totalTokens - a.estimate.totalTokens
        || b.actual.totalTokens - a.actual.totalTokens
        || a.model.localeCompare(b.model)),
  };
}

/**
 * Dashboard summary derived directly from the stored ledger, so the numbers
 * shown in the page always match what was recorded. Estimated and actual
 * usage stay separate; the brake uses `counted` (actual when reported).
 */
export function usageSummary({
  settings, usage, now = new Date(), timezone = null, thresholds = BUDGET_THRESHOLDS,
}) {
  const evaluation = evaluateBudget({ settings, usage, now, timezone, thresholds });
  const days = isPlainObject(usage?.days) ? usage.days : {};
  const todayKey = evaluation.todayKey;
  const monthKey = evaluation.monthKey;
  const todayModels = sumModels(days, (key) => key === todayKey);
  const monthModels = sumModels(days, (key) => key.slice(0, 7) === monthKey);
  return {
    ...evaluation,
    timezone: timezone ?? null,
    defaults: defaultBudgetSettings(),
    limitRanges: Object.fromEntries(
      Object.entries(BUDGET_LIMITS).map(([key, value]) => [key, { ...value }]),
    ),
    compact: { ...BUDGET_COMPACT },
    retentionDays: BUDGET_RETENTION_DAYS,
    riskNotice: BUDGET_DISABLE_RISK_NOTICE,
    freeNote: BUDGET_FREE_NOTE,
    models: { today: todayModels, month: monthModels },
    free: {
      today: sumFree(days, (key) => key === todayKey),
      month: sumFree(days, (key) => key.slice(0, 7) === monthKey),
    },
  };
}
