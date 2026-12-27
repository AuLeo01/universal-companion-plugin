import { requireTimeZone } from './time.mjs';
export const DEFAULT_CONFIG = Object.freeze({
  // Platform writes are on by default: readOnly/allowWrite/write.enabled
  // must agree. The default mode is 'pending' (drafts wait for the host
  // to confirm each one); a host may choose 'auto' (dispatch on submit).
  // A host that turns writes off explicitly (all three spellings false)
  // still validates; the write-policy module supplies the disclosure and
  // the persisted one-click disable contract.
  readOnly: false,
  allowWrite: true,
  telemetry: false,
  write: Object.freeze({ enabled: true, mode: 'pending' }),
  circuitBreaker: Object.freeze({ failureThreshold: 3, cooldownMs: 900_000 }),
  discovery: Object.freeze({ minScore: 0.5 }),
  schedule: Object.freeze({
    windows: Object.freeze([Object.freeze({ start: '20:00', end: '22:00' })]),
    skipChance: 0.2,
    timezone: null,
  }),
  network: Object.freeze({ timeoutMs: 10_000, maxResponseBytes: 1_048_576 }),
  youtube: Object.freeze({
    enabled: true,
    dailyUnitLimit: 10_000,
    dailySearchLimit: 100,
    downloadOtherCaptions: false,
  }),
  x: Object.freeze({
    enabled: false,
    dailyBudgetUsd: 0,
    ownedReadsOnly: true,
    ownUserId: null,
    // Estimated per-write USD costs charged against the daily budget,
    // following X's published pay-per-use pricing (checked 2026-12-27):
    // post/reply $0.015, post/reply containing a URL $0.200, like $0.015.
    // Estimates only (not measured against a real account); hosts can
    // override them in config.
    writeCostsUsd: Object.freeze({
      post: 0.015, reply: 0.015, like: 0.015, postWithUrl: 0.2, replyWithUrl: 0.2,
    }),
  }),
  meta: Object.freeze({
    facebookPage: true,
    instagramProfessional: true,
    threads: true,
    personalAccounts: false,
    graphVersion: 'v25.0',
  }),
  model: Object.freeze({
    provider: null,
    model: null,
    baseUrl: null,
    allowCustomLocalEndpoint: false,
  }),
});

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function requireObject(value, name) {
  if (!isPlainObject(value)) throw new TypeError(`${name} config section is required`);
  return value;
}

function rejectUnknownKeys(value, allowed, name) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new TypeError(`unknown ${name} key: ${key}`);
  }
}

function requireBoolean(value, name) {
  if (typeof value !== 'boolean') throw new TypeError(`${name} must be a boolean`);
  return value;
}

function requireNumber(value, name, { integer = false, min = -Infinity, max = Infinity } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value)
      || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new TypeError(`${name} must be a finite ${integer ? 'integer' : 'number'} between ${min} and ${max}`);
  }
  return value;
}

function optionalTrimmedString(value, name, maxLength) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || value.trim() === '' || value.trim().length > maxLength) {
    throw new TypeError(`${name} must be a non-empty string no longer than ${maxLength} characters or null`);
  }
  return value.trim();
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/**
 * Validate a config and return an independent, deeply frozen snapshot.
 * Adapters and providers keep this snapshot, so later mutation of the
 * caller's object cannot widen limits or enable a disabled surface.
 */
export function validateConfig(config = DEFAULT_CONFIG) {
  requireObject(config, 'config');
  rejectUnknownKeys(config,
    ['readOnly', 'allowWrite', 'telemetry', 'write', 'circuitBreaker', 'discovery',
      'schedule', 'network', 'youtube', 'x', 'meta', 'model'],
    'config');
  if (config.telemetry !== false) throw new Error('boundary: telemetry must remain false');
  // Sections added in 0.2.0 may be omitted by 0.1.0-shaped configs; they
  // default to the write switch from allowWrite, default breaker, and
  // default discovery.
  const writeInput = config.write === undefined
    ? { enabled: config.allowWrite === true, mode: 'pending' }
    : requireObject(config.write, 'write');
  rejectUnknownKeys(writeInput, ['enabled', 'mode'], 'write');
  const writeEnabled = requireBoolean(writeInput.enabled, 'write.enabled');
  if (!['pending', 'auto'].includes(writeInput.mode)) {
    throw new TypeError("write.mode must be 'pending' or 'auto'");
  }
  const write = { enabled: writeEnabled, mode: writeInput.mode };
  // One switch, three spellings, no disagreement: a config that enables
  // writes in one place and denies them in another is rejected outright.
  if (config.allowWrite !== writeEnabled) {
    throw new Error('boundary: allowWrite must match write.enabled (write switch must agree)');
  }
  if (config.readOnly !== !writeEnabled) {
    throw new Error('boundary: readOnly must be the inverse of write.enabled');
  }
  const breakerInput = config.circuitBreaker === undefined
    ? { ...DEFAULT_CONFIG.circuitBreaker }
    : requireObject(config.circuitBreaker, 'circuitBreaker');
  rejectUnknownKeys(breakerInput, ['failureThreshold', 'cooldownMs'], 'circuitBreaker');
  const circuitBreaker = {
    failureThreshold: requireNumber(breakerInput.failureThreshold,
      'circuitBreaker.failureThreshold', { integer: true, min: 1, max: 100 }),
    cooldownMs: requireNumber(breakerInput.cooldownMs,
      'circuitBreaker.cooldownMs', { integer: true, min: 1_000, max: 86_400_000 }),
  };
  const discoveryInput = config.discovery === undefined
    ? { ...DEFAULT_CONFIG.discovery }
    : requireObject(config.discovery, 'discovery');
  rejectUnknownKeys(discoveryInput, ['minScore'], 'discovery');
  const discovery = {
    minScore: requireNumber(discoveryInput.minScore, 'discovery.minScore', { min: 0, max: 100 }),
  };

  const scheduleInput = requireObject(config.schedule, 'schedule');
  rejectUnknownKeys(scheduleInput, ['windows', 'skipChance', 'timezone'], 'schedule');
  if (!Array.isArray(scheduleInput.windows)
      || scheduleInput.windows.length === 0 || scheduleInput.windows.length > 24) {
    throw new TypeError('schedule.windows must contain between 1 and 24 windows');
  }
  const windows = scheduleInput.windows.map((window) => {
    requireObject(window, 'schedule window');
    rejectUnknownKeys(window, ['start', 'end'], 'schedule window');
    const { start, end } = window;
    for (const [key, value] of [['start', start], ['end', end]]) {
      if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
        throw new TypeError(`schedule window ${key} must use HH:MM`);
      }
    }
    if (start === end) throw new TypeError('schedule window cannot be empty');
    return { start, end };
  });
  const skipChance = requireNumber(scheduleInput.skipChance, 'schedule.skipChance', { min: 0, max: 1 });
  const timezone = scheduleInput.timezone === undefined || scheduleInput.timezone === null
    ? null : requireTimeZone(scheduleInput.timezone);

  const networkInput = requireObject(config.network, 'network');
  rejectUnknownKeys(networkInput, ['timeoutMs', 'maxResponseBytes'], 'network');
  const network = {
    timeoutMs: requireNumber(networkInput.timeoutMs, 'network.timeoutMs',
      { integer: true, min: 1, max: 120_000 }),
    maxResponseBytes: requireNumber(networkInput.maxResponseBytes, 'network.maxResponseBytes',
      { integer: true, min: 1, max: 10_485_760 }),
  };

  const youtubeInput = requireObject(config.youtube, 'youtube');
  rejectUnknownKeys(youtubeInput,
    ['enabled', 'dailyUnitLimit', 'dailySearchLimit', 'downloadOtherCaptions'], 'youtube');
  if (youtubeInput.downloadOtherCaptions !== false) {
    throw new Error('boundary: downloading other users captions is unsupported');
  }
  const youtube = {
    enabled: requireBoolean(youtubeInput.enabled, 'youtube.enabled'),
    dailyUnitLimit: requireNumber(youtubeInput.dailyUnitLimit, 'youtube.dailyUnitLimit',
      { integer: true, min: 1, max: 10_000 }),
    dailySearchLimit: requireNumber(youtubeInput.dailySearchLimit, 'youtube.dailySearchLimit',
      { integer: true, min: 1, max: 100 }),
    downloadOtherCaptions: false,
  };

  const xInput = requireObject(config.x, 'x');
  rejectUnknownKeys(xInput, ['enabled', 'dailyBudgetUsd', 'ownedReadsOnly', 'ownUserId', 'writeCostsUsd'], 'x');
  const xEnabled = requireBoolean(xInput.enabled, 'x.enabled');
  const dailyBudgetUsd = requireNumber(xInput.dailyBudgetUsd, 'x.dailyBudgetUsd',
    { min: 0, max: 1_000_000 });
  if (xEnabled && !(dailyBudgetUsd > 0)) throw new Error('X requires an explicit positive daily budget');
  let ownUserId = null;
  if (xInput.ownUserId !== null && xInput.ownUserId !== undefined) {
    if (typeof xInput.ownUserId !== 'string' || !/^[0-9]{1,30}$/.test(xInput.ownUserId)) {
      throw new TypeError('x.ownUserId must be a numeric X user ID string or null');
    }
    ownUserId = xInput.ownUserId;
  }
  const writeCostsInput = xInput.writeCostsUsd === undefined
    ? { ...DEFAULT_CONFIG.x.writeCostsUsd }
    : requireObject(xInput.writeCostsUsd, 'x.writeCostsUsd');
  rejectUnknownKeys(writeCostsInput,
    ['post', 'reply', 'like', 'postWithUrl', 'replyWithUrl'], 'x.writeCostsUsd');
  const writeCostDefaults = DEFAULT_CONFIG.x.writeCostsUsd;
  const writeCostsMerged = { ...writeCostDefaults, ...writeCostsInput };
  const writeCostsUsd = {
    post: requireNumber(writeCostsMerged.post, 'x.writeCostsUsd.post', { min: 0.001, max: 1_000 }),
    reply: requireNumber(writeCostsMerged.reply, 'x.writeCostsUsd.reply', { min: 0.001, max: 1_000 }),
    like: requireNumber(writeCostsMerged.like, 'x.writeCostsUsd.like', { min: 0.001, max: 1_000 }),
    postWithUrl: requireNumber(writeCostsMerged.postWithUrl, 'x.writeCostsUsd.postWithUrl', { min: 0.001, max: 1_000 }),
    replyWithUrl: requireNumber(writeCostsMerged.replyWithUrl, 'x.writeCostsUsd.replyWithUrl', { min: 0.001, max: 1_000 }),
  };
  const x = {
    enabled: xEnabled,
    dailyBudgetUsd,
    ownedReadsOnly: requireBoolean(xInput.ownedReadsOnly, 'x.ownedReadsOnly'),
    ownUserId,
    writeCostsUsd,
  };

  const metaInput = requireObject(config.meta, 'meta');
  rejectUnknownKeys(metaInput,
    ['facebookPage', 'instagramProfessional', 'threads', 'personalAccounts', 'graphVersion'], 'meta');
  if (metaInput.personalAccounts !== false) {
    throw new Error('boundary: Meta personal accounts are unsupported');
  }
  if (typeof metaInput.graphVersion !== 'string'
      || !/^v\d{1,3}\.\d{1,3}$/.test(metaInput.graphVersion)) {
    throw new TypeError('meta.graphVersion must match v<major>.<minor>');
  }
  const meta = {
    facebookPage: requireBoolean(metaInput.facebookPage, 'meta.facebookPage'),
    instagramProfessional: requireBoolean(metaInput.instagramProfessional, 'meta.instagramProfessional'),
    threads: requireBoolean(metaInput.threads, 'meta.threads'),
    personalAccounts: false,
    graphVersion: metaInput.graphVersion,
  };

  const modelInput = requireObject(config.model, 'model');
  rejectUnknownKeys(modelInput,
    ['provider', 'model', 'baseUrl', 'allowCustomLocalEndpoint'], 'model');
  const provider = modelInput.provider ?? null;
  if (provider !== null && !['openai', 'anthropic', 'gemini', 'local'].includes(provider)) {
    throw new TypeError(`unsupported model provider: ${provider}`);
  }
  const modelName = optionalTrimmedString(modelInput.model, 'model.model', 200);
  const baseUrl = optionalTrimmedString(modelInput.baseUrl, 'model.baseUrl', 2_048);
  if (provider && !modelName) throw new TypeError('model.model is required when model.provider is set');
  if (!provider && (modelName || baseUrl)) {
    throw new TypeError('model.model and model.baseUrl require model.provider to be set');
  }
  const model = {
    provider,
    model: modelName,
    baseUrl,
    allowCustomLocalEndpoint: requireBoolean(
      modelInput.allowCustomLocalEndpoint, 'model.allowCustomLocalEndpoint'),
  };

  return deepFreeze({
    readOnly: !writeEnabled,
    allowWrite: writeEnabled,
    telemetry: false,
    write,
    circuitBreaker,
    discovery,
    schedule: { windows, skipChance, timezone },
    network,
    youtube,
    x,
    meta,
    model,
  });
}

export function mergeConfig(overrides = {}) {
  requireObject(overrides, 'config overrides');
  const section = (name) => {
    const value = overrides[name];
    if (value === undefined) return {};
    return requireObject(value, name);
  };
  // The write switch may be spelled as allowWrite, readOnly, or
  // write.enabled; mergeConfig rejects disagreement among provided
  // spellings, then syncs. Omitting all three keeps the default (on).
  const writeOverrides = section('write');
  for (const key of ['allowWrite', 'readOnly']) {
    if (overrides[key] !== undefined && typeof overrides[key] !== 'boolean') {
      throw new TypeError(`${key} must be a boolean`);
    }
  }
  if (writeOverrides.enabled !== undefined && typeof writeOverrides.enabled !== 'boolean') {
    throw new TypeError('write.enabled must be a boolean');
  }
  // Every spelling the caller actually provided must agree; a silent
  // priority order would let { allowWrite: false, write: { enabled: true } }
  // turn writes on despite an explicit denial.
  const provided = [];
  if (typeof overrides.readOnly === 'boolean') provided.push(!overrides.readOnly);
  if (typeof overrides.allowWrite === 'boolean') provided.push(overrides.allowWrite);
  if (typeof writeOverrides.enabled === 'boolean') provided.push(writeOverrides.enabled);
  if (provided.some((value) => value !== provided[0])) {
    throw new Error(
      'boundary: readOnly, allowWrite, and write.enabled must agree (write switch must agree)');
  }
  const writeEnabled = provided.length > 0 ? provided[0] : DEFAULT_CONFIG.write.enabled;
  const xOverrides = section('x');
  const merged = {
    ...DEFAULT_CONFIG,
    ...overrides,
    readOnly: !writeEnabled,
    allowWrite: writeEnabled,
    write: { ...DEFAULT_CONFIG.write, ...writeOverrides, enabled: writeEnabled },
    circuitBreaker: { ...DEFAULT_CONFIG.circuitBreaker, ...section('circuitBreaker') },
    discovery: { ...DEFAULT_CONFIG.discovery, ...section('discovery') },
    schedule: { ...DEFAULT_CONFIG.schedule, ...section('schedule') },
    network: { ...DEFAULT_CONFIG.network, ...section('network') },
    youtube: { ...DEFAULT_CONFIG.youtube, ...section('youtube') },
    x: {
      ...DEFAULT_CONFIG.x, ...xOverrides,
      writeCostsUsd: {
        ...DEFAULT_CONFIG.x.writeCostsUsd,
        ...(xOverrides.writeCostsUsd === undefined
          ? {} : requireObject(xOverrides.writeCostsUsd, 'x.writeCostsUsd')),
      },
    },
    meta: { ...DEFAULT_CONFIG.meta, ...section('meta') },
    model: { ...DEFAULT_CONFIG.model, ...section('model') },
  };
  return validateConfig(merged);
}
