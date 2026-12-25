export const DEFAULT_CONFIG = Object.freeze({
  readOnly: true,
  allowWrite: false,
  telemetry: false,
  schedule: Object.freeze({
    windows: Object.freeze([Object.freeze({ start: '20:00', end: '22:00' })]),
    skipChance: 0.2,
  }),
  network: Object.freeze({ timeoutMs: 10_000, maxResponseBytes: 1_048_576 }),
  youtube: Object.freeze({
    enabled: true,
    dailyUnitLimit: 10_000,
    dailySearchLimit: 100,
    downloadOtherCaptions: false,
  }),
  x: Object.freeze({ enabled: false, dailyBudgetUsd: 0, ownedReadsOnly: true, ownUserId: null }),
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
    ['readOnly', 'allowWrite', 'telemetry', 'schedule', 'network', 'youtube', 'x', 'meta', 'model'],
    'config');
  if (config.readOnly !== true) throw new Error('MVP boundary: readOnly must remain true');
  if (config.allowWrite !== false) throw new Error('MVP boundary: allowWrite must remain false');
  if (config.telemetry !== false) throw new Error('MVP boundary: telemetry must remain false');

  const scheduleInput = requireObject(config.schedule, 'schedule');
  rejectUnknownKeys(scheduleInput, ['windows', 'skipChance'], 'schedule');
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
    throw new Error('MVP boundary: downloading other users captions is unsupported');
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
  rejectUnknownKeys(xInput, ['enabled', 'dailyBudgetUsd', 'ownedReadsOnly', 'ownUserId'], 'x');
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
  const x = {
    enabled: xEnabled,
    dailyBudgetUsd,
    ownedReadsOnly: requireBoolean(xInput.ownedReadsOnly, 'x.ownedReadsOnly'),
    ownUserId,
  };

  const metaInput = requireObject(config.meta, 'meta');
  rejectUnknownKeys(metaInput,
    ['facebookPage', 'instagramProfessional', 'threads', 'personalAccounts', 'graphVersion'], 'meta');
  if (metaInput.personalAccounts !== false) {
    throw new Error('MVP boundary: Meta personal accounts are unsupported');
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
    readOnly: true,
    allowWrite: false,
    telemetry: false,
    schedule: { windows, skipChance },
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
  const merged = {
    ...DEFAULT_CONFIG,
    ...overrides,
    schedule: { ...DEFAULT_CONFIG.schedule, ...section('schedule') },
    network: { ...DEFAULT_CONFIG.network, ...section('network') },
    youtube: { ...DEFAULT_CONFIG.youtube, ...section('youtube') },
    x: { ...DEFAULT_CONFIG.x, ...section('x') },
    meta: { ...DEFAULT_CONFIG.meta, ...section('meta') },
    model: { ...DEFAULT_CONFIG.model, ...section('model') },
  };
  return validateConfig(merged);
}
