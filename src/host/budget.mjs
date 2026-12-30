// Model token/cost budget brake and usage ledger (host-layer pure logic).
// Every threshold, default limit, compact-mode parameter, retention window,
// and price-table entry is defined here so it can be adjusted in one place.
// Local models are free and never count toward the brake; cloud providers
// count provider-reported usage when available and local estimates otherwise.
// Actual totals are conservative: a reported total is never smaller than
// input + output, and tokens that only appear in a total (or exceed the
// input/output breakdown) are priced at the output rate.
import { localDateKey } from '../time.mjs';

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
});
export const BUDGET_CURRENCIES = Object.freeze(['USD', 'TWD', 'SGD']);
export const BUDGET_PRICING_KEYS = Object.freeze([
  'displayCurrency', 'budgetCurrency', 'manualFxRate',
  'manualPriceInputUsdPer1m', 'manualPriceOutputUsdPer1m',
]);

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
  };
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
  if (settings.enabled && BUDGET_LIMIT_KEYS.every((key) => settings[key] === null || settings[key] === undefined)) {
    throw new TypeError('預算煞車開啟時，至少要設定一個每日或每月上限');
  }
  return {
    enabled: settings.enabled,
    dailyTokens: settings.dailyTokens ?? null,
    monthlyTokens: settings.monthlyTokens ?? null,
    dailyUsd: settings.dailyUsd ?? null,
    monthlyUsd: settings.monthlyUsd ?? null,
    displayCurrency: settings.displayCurrency ?? 'USD',
    budgetCurrency: settings.budgetCurrency ?? settings.displayCurrency ?? 'USD',
    manualFxRate: settings.manualFxRate ?? null,
    manualPriceInputUsdPer1m: settings.manualPriceInputUsdPer1m ?? null,
    manualPriceOutputUsdPer1m: settings.manualPriceOutputUsdPer1m ?? null,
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
  if (result.enabled && BUDGET_LIMIT_KEYS.every((key) => result[key] === null)) {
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
  return {
    provider,
    model,
    calls: nonNegativeInt(raw?.calls) ?? 0,
    estimate,
    actual,
    counted,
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
  const entry = day.models[key] ?? emptyEntry(provider, model);
  entry.provider = provider;
  entry.model = model;
  entry.calls += 1;
  entry.estimate.inputTokens += input;
  entry.estimate.outputTokens += output;
  entry.estimate.totalTokens += total;
  entry.estimate.microUsd += costMicroUsd(provider, model, input, output);
  if (actual) {
    const actualCost = costMicroUsd(
      provider, model, actual.inputTokens, actual.outputTokens, actual.totalTokens,
    );
    entry.actual.calls += 1;
    entry.actual.inputTokens += actual.inputTokens;
    entry.actual.outputTokens += actual.outputTokens;
    entry.actual.totalTokens += actual.totalTokens;
    entry.actual.microUsd += actualCost;
    entry.counted.totalTokens += actual.totalTokens;
    entry.counted.microUsd += actualCost;
  } else {
    entry.counted.totalTokens += total;
    entry.counted.microUsd += costMicroUsd(provider, model, input, output);
  }
  day.models[key] = entry;
  return { free: false, totalTokens: total, countedTokens: actual?.totalTokens ?? total };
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
  };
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
    if (dateKey === todayKey) {
      for (const key of Object.keys(todayTotals)) todayTotals[key] += totals[key];
    }
    if (dateKey.slice(0, 7) === monthKey) {
      for (const key of Object.keys(monthTotals)) monthTotals[key] += totals[key];
    }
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
    limits,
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
