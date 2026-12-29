// Shared user-facing error language for self-tests, the local host UI, and
// local records. Platform or model error bodies are never shown or persisted;
// callers only keep four fields: category, time, platform, and surface.
export const ERROR_REMINDER = '⚠️該訊息可能有你的密鑰，如果你要截圖或分享，請先確認會自行遮住以及勿公開散布，另外我是不會記住這訊息，已遺忘。';

// The four local-record columns. No entry may add a raw error body.
export const ERROR_CODE_FIELDS = Object.freeze([
  'errorCategory', 'errorAt', 'errorPlatform', 'errorSurface',
]);

// Platform names are a closed set; an unknown or injected value is never
// copied into a record or a notice.
export const ERROR_PLATFORMS = Object.freeze([
  'local', 'openai', 'anthropic', 'gemini', 'model', 'x', 'youtube', 'meta',
  'facebook', 'instagram', 'threads',
]);
const ERROR_PLATFORM_SET = new Set(ERROR_PLATFORMS);

// Fixed labels used by shared UI/state code instead of duplicating error
// wording at each call site.
export const ERROR_LABELS = Object.freeze({
  readFailure: '平台讀取失敗',
  syncFailure: '平台同步失敗',
  modelNotReady: '模型還沒準備好',
  timezoneUnavailable: '抓不到系統時區，請從下拉清單選擇，不會自行猜。',
  browserNotificationBlocked: '瀏覽器沒有允許通知，瀏覽器通知保持關閉（仍可在本機網頁看摘要）。',
  platformReadFailed: '平台讀取失敗，未取得內容；不臆測內容',
  syncFolderOneDrive: '警告：安裝資料夾位於 OneDrive 同步範圍，.env 金鑰與狀態檔可能會被同步上雲。',
  syncFolderICloud: '警告：安裝資料夾位於 iCloud 同步範圍，.env 金鑰與狀態檔可能會被同步上 iCloud。',
  secretScanFoundPrefix: '本機 secret 掃描發現',
  secretScanFoundSuffix: '處疑似金鑰或密碼（只列位置與類型，不輸出值）：',
  secretScanCleanup: '請移除或輪替這些憑據；不要把它們貼到訊息、截圖或版本紀錄。',
  installerSettingsNotSaved: '未能寫入安裝時設定；稍後仍可在設定畫面修改。',
  installerPersonaNotSaved: 'persona 未儲存：官方 validator 檢查未通過。可稍後重新執行安裝器再設定。',
});

const CODE_DEFINITIONS = Object.freeze([
  Object.freeze({
    code: 'ok',
    category: 'ok',
    title: '連線成功',
    advice: '',
  }),
  Object.freeze({
    code: 'credentials',
    category: 'credentials',
    title: '憑據錯誤',
    advice: '請重新產生 API key／OAuth 授權或存取權杖。',
  }),
  Object.freeze({
    code: 'permission',
    category: 'permission',
    title: '權限不足',
    advice: '請確認憑據有讀取該帳號或內容的權限。',
  }),
  Object.freeze({
    code: 'quota',
    category: 'quota',
    title: '額度用完',
    advice: '請等額度重置、調高每日預算或稍後再試。',
  }),
  Object.freeze({
    code: 'network',
    category: 'network',
    title: '網路問題',
    advice: '請檢查網路或防火牆後再試。',
  }),
  Object.freeze({
    code: 'config',
    category: 'config',
    title: '其他問題',
    advice: '請補上缺少的憑據、OAuth 授權、帳號 ID 或設定欄位。',
  }),
  Object.freeze({
    code: 'other',
    category: 'other',
    title: '其他問題',
    advice: '請稍後再試；若持續失敗，請確認平台設定與憑據狀態。',
  }),
]);

function fixedText(definition) {
  return definition.advice
    ? `${definition.title}：${definition.advice}`
    : definition.title;
}

// Single registry for error codes, fixed text, category, and record fields.
// The documentation inventory is generated from this object (1:1).
export const ERROR_CODES = Object.freeze(Object.fromEntries(CODE_DEFINITIONS.map((definition) => {
  const text = fixedText(definition);
  return [definition.code, Object.freeze({
    code: definition.code,
    category: definition.category,
    title: definition.title,
    advice: definition.advice,
    text,
    message: text,
    fields: ERROR_CODE_FIELDS,
  })];
})));

// Fixed local prefixes used by chat/wake notices. Callers pass a key, never a
// raw platform or model error string.
export const ERROR_PREFIXES = Object.freeze({
  chatSensitive: '這句話裡有像密碼或金鑰的內容，我不會送出',
  modelNotReady: '模型還沒準備好',
  modelBlocked: '模型回覆含有敏感內容，已阻擋',
  modelUnavailable: '模型目前無法使用，角色先去睡覺了',
  wakeNoModel: '尚未設定可用的模型，無法叫醒',
  wakeProbeFailed: '模型還是連不上，角色繼續睡',
});

export const ERROR_CATEGORY_TITLES = Object.freeze(Object.fromEntries(
  Object.values(ERROR_CODES).map((entry) => [entry.code, entry.title]),
));
export const ERROR_CATEGORY_ADVICE = Object.freeze(Object.fromEntries(
  Object.values(ERROR_CODES).map((entry) => [entry.code, entry.advice]),
));
// Screen names used in the fourth local-record column (發生畫面). These are
// plain labels rather than internal route names so a record stays readable on
// its own and can be shown without a translation table.
export const ERROR_SURFACES = Object.freeze({
  selfTest: '自檢',
  windowsill: '窗台',
  settings: '設定',
  chat: '聊天',
  wake: '叫醒',
  chatRecord: '聊天紀錄',
});
const SAFE_ERROR_TITLE_SET = new Set([
  ERROR_CODES.credentials.title,
  ERROR_CODES.permission.title,
  ERROR_CODES.quota.title,
  ERROR_CODES.network.title,
  ERROR_CODES.other.title,
]);
const SAFE_ERROR_TITLE_TO_KEY = new Map([
  [ERROR_CODES.credentials.title, 'credentials'],
  [ERROR_CODES.permission.title, 'permission'],
  [ERROR_CODES.quota.title, 'quota'],
  [ERROR_CODES.network.title, 'network'],
  [ERROR_CODES.other.title, 'other'],
]);
const SAFE_ERROR_SURFACE_VALUES = new Set(Object.values(ERROR_SURFACES));
const SAFE_ERROR_SURFACE_BY_KEY = new Map([
  ...Object.entries(ERROR_SURFACES),
  ['state', ERROR_SURFACES.settings],
  ['other', ERROR_SURFACES.settings],
]);

const SAFE_ERROR_PREFIXES = new Set([
  ...Object.values(ERROR_PREFIXES),
  'YouTube 憑據錯誤或已失效',
  'YouTube 今日額度已用完',
  'YouTube 權限不足',
  'YouTube 連不上',
  'YouTube 設定不完整',
  'YouTube 自檢失敗',
  'YouTube 尚未設定可用憑據',
  'X 憑據錯誤或已失效',
  'X 額度用完或每日預算不足',
  'X 權限不足',
  'X 連不上',
  'X 設定不完整',
  'X 自檢失敗',
  'X 尚未設定憑據',
  'X 尚未啟用',
  'X 每日預算需大於 0 才能自檢（只讀取 users/me，費用上限 US$0.010）',
  'Meta 尚未設定可用憑據',
  'Meta 尚未填帳號 ID',
  'Meta 連不上',
  ...[
    'Facebook 粉專',
    'Instagram 專業帳號',
    'Threads 帳號',
  ].flatMap((label) => [
    '憑據錯誤或已失效',
    '額度用完或受到速率限制',
    '權限不足',
    '設定不完整',
    '自檢失敗',
  ].map((suffix) => `${label} ${suffix}`)),
]);

export function isRegisteredErrorCode(value) {
  return typeof value === 'string' && Object.hasOwn(ERROR_CODES, value);
}

export function errorCategoryTitle(category) {
  if (typeof category === 'string') {
    if (Object.hasOwn(ERROR_CODES, category)) return ERROR_CODES[category].title;
    const mapped = SAFE_ERROR_TITLE_TO_KEY.get(category);
    if (mapped) return ERROR_CODES[mapped].title;
  }
  return ERROR_CODES.other.title;
}

export function errorCategoryAdvice(category) {
  if (typeof category === 'string') {
    if (Object.hasOwn(ERROR_CODES, category)) return ERROR_CODES[category].advice;
    const mapped = SAFE_ERROR_TITLE_TO_KEY.get(category);
    if (mapped) return ERROR_CODES[mapped].advice;
  }
  return ERROR_CODES.other.advice;
}

export function isSafeErrorCategory(value) {
  return typeof value === 'string'
    && Object.hasOwn(ERROR_CODES, value)
    && value !== 'ok';
}
export function normalizeErrorCategoryKey(value) {
  if (typeof value !== 'string') return 'other';
  if (isSafeErrorCategory(value)) return value;
  if (value === 'ok') return 'other';
  return SAFE_ERROR_TITLE_TO_KEY.get(value) ?? 'other';
}

export function classifySafeError(error) {
  if (isSafeErrorCategory(error?.safe?.category)) return error.safe.category;
  const status = Number.isInteger(error?.status) ? error.status : null;
  const pe = error?.platformError && typeof error.platformError === 'object'
    ? error.platformError : {};
  const tokens = [pe.code, pe.reason, pe.type, pe.title, pe.message, error?.message]
    .filter((value) => value !== null && value !== undefined)
    .map((value) => String(value).toLowerCase());
  const haystack = tokens.join(' ');
  const has = (pattern) => pattern.test(haystack);
  const kind = error?.kind;
  if (kind === 'timeout' || kind === 'network'
      || has(/timed? ?out|network error|fetch failed|econn|enotfound|eai_again|socket/)) {
    return 'network';
  }
  if (kind === 'local-refusal') {
    if (has(/budget|daily limit|quota|limit|額度|預算/)) return 'quota';
    return 'config';
  }
  if (status === 401 || status === 402) {
    return status === 402 ? 'quota' : 'credentials';
  }
  if (status === 429 || has(/quotaexceeded|ratelimitexceeded|dailylimitexceeded|usagelimitexceeded|insufficient_quota|resource_exhausted|quota|rate limit|too many requests/)) {
    return 'quota';
  }
  if (String(pe.code ?? '') === '190'
      || has(/invalid_grant|invalid_token|unauthorized_client|invalid_client|expired token|token.*(?:invalid|expired)|code 190|\(190\)|error 190/)) {
    return 'credentials';
  }
  if (status === 403) return 'permission';
  if (status === 400 && has(/credential|token|oauth|grant|auth|key/)) return 'credentials';
  if (kind === 'http') return 'other';
  if (kind === 'invalid-response') return 'other';
  if (error instanceof TypeError
      || has(/required|not configured|missing|disabled|invalid .*id|unsupported|identity does not match|ownuserid|no valid user id/)) {
    return 'config';
  }
  return 'other';
}

// Accepts only a registered category/code string. Raw Error objects are not a
// valid input: callers classify first and pass the result here.
export function safeErrorInfo(category, options = {}) {
  if (!isSafeErrorCategory(category)) {
    throw new TypeError('safeErrorInfo requires a registered error code string');
  }
  const { platform = null } = readPlainOptions(
    options,
    new Set(['platform']),
    'safeErrorInfo',
  );
  const entry = ERROR_CODES[category];
  return Object.freeze({
    code: entry.code,
    category: entry.category,
    title: entry.title,
    advice: entry.advice,
    message: entry.text,
    display: formatErrorText(category),
    reminder: ERROR_REMINDER,
    platform: platform === null || platform === undefined
      ? null
      : normalizeErrorPlatform(platform, 'local'),
  });
}

// The one display format for an error shown to the user: plain-language
// category, next-step advice, and the fixed reminder. Callers may prepend a
// short local explanation, but never platform or model error text.
export function formatErrorText(value, options = {}) {
  if (typeof value !== 'string') {
    throw new TypeError('formatErrorText requires a registered error code or category label');
  }
  if (value === 'ok' || value === ERROR_CODES.ok.title) {
    throw new TypeError('formatErrorText does not format success; use the success text directly');
  }
  const opts = readPlainOptions(
    options,
    new Set(['prefix', 'reminder']),
    'formatErrorText',
  );
  const { prefix = null, reminder = true } = opts;
  if (typeof reminder !== 'boolean') {
    throw new TypeError('formatErrorText reminder must be a boolean');
  }
  let resolvedPrefix = null;
  if (prefix !== null && prefix !== undefined) {
    if (typeof prefix !== 'string') {
      throw new TypeError('formatErrorText prefix must be fixed local text');
    }
    if (Object.hasOwn(ERROR_PREFIXES, prefix)) {
      resolvedPrefix = ERROR_PREFIXES[prefix];
    } else if (SAFE_ERROR_PREFIXES.has(prefix.trim())) {
      resolvedPrefix = prefix.trim();
    } else {
      throw new TypeError('formatErrorText prefix must be a registered or allowlisted local prefix');
    }
  }
  const key = Object.hasOwn(ERROR_CODES, value)
    ? value
    : normalizeErrorCategoryKey(value);
  if (key === 'ok') {
    throw new TypeError('formatErrorText does not format success');
  }
  const entry = ERROR_CODES[key] ?? ERROR_CODES.other;
  const body = entry.text;
  const lead = resolvedPrefix !== null && resolvedPrefix !== '' ? `${resolvedPrefix}：` : '';
  const text = `${lead}${body}`;
  return reminder ? `${text}\n${ERROR_REMINDER}` : text;
}

export function normalizeErrorSurface(value, fallback = ERROR_SURFACES.settings) {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (SAFE_ERROR_SURFACE_VALUES.has(trimmed)) return trimmed;
    if (SAFE_ERROR_SURFACE_BY_KEY.has(trimmed)) return SAFE_ERROR_SURFACE_BY_KEY.get(trimmed);
  }
  return fallback;
}

function normalizeErrorTime(value, fallback = null) {
  const candidate = value ?? fallback;
  if (candidate === null || candidate === undefined || candidate === '') return null;
  const date = candidate instanceof Date ? candidate : new Date(candidate);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function normalizeErrorPlatform(value, fallback = 'local') {
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (ERROR_PLATFORM_SET.has(normalized)) return normalized;
  }
  return ERROR_PLATFORM_SET.has(fallback) ? fallback : 'local';
}

function readPlainOptions(options, allowedKeys, label) {
  if (options === undefined) return {};
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError(`${label} options must be a plain object`);
  }
  // Proxy traps can throw arbitrary original messages. Treat any trap failure
  // as an invalid options object and never forward the trapped text.
  let prototype;
  let keys;
  try {
    prototype = Object.getPrototypeOf(options);
  } catch {
    throw new TypeError(`${label} options must be a plain object`);
  }
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${label} options must be a plain object`);
  }
  try {
    keys = Reflect.ownKeys(options);
  } catch {
    throw new TypeError(`${label} options must be a plain object`);
  }
  const result = {};
  for (const key of keys) {
    if (typeof key !== 'string') {
      throw new TypeError(`${label} options must not use symbol keys`);
    }
    let descriptor;
    try {
      descriptor = Object.getOwnPropertyDescriptor(options, key);
    } catch {
      throw new TypeError(`${label} options must use enumerable data properties`);
    }
    if (!descriptor || descriptor.enumerable !== true
        || descriptor.get !== undefined || descriptor.set !== undefined
        || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(`${label} options must use enumerable data properties`);
    }
    if (!allowedKeys.has(key)) {
      throw new TypeError(`${label} does not accept option: ${key}`);
    }
    if (descriptor.value instanceof Error) {
      throw new TypeError(`${label} does not accept raw Error values`);
    }
    result[key] = descriptor.value;
  }
  return result;
}

// Local records keep exactly four error columns: category, time, platform and
// the screen where it happened. The original error body is never an input.
export function createErrorRecord(options = {}) {
  const {
    category, at = null, platform = null, surface = null,
  } = readPlainOptions(
    options,
    new Set(['category', 'at', 'platform', 'surface']),
    'createErrorRecord',
  );
  return Object.freeze({
    errorCategory: errorCategoryTitle(normalizeErrorCategoryKey(category)),
    errorAt: normalizeErrorTime(at),
    errorPlatform: normalizeErrorPlatform(platform),
    errorSurface: normalizeErrorSurface(surface),
  });
}

export function normalizeErrorRecord(value, defaults = {}) {
  if (value === null || value === undefined) return null;
  const source = typeof value === 'string' ? { errorCategory: value } : value;
  if (typeof source !== 'object') return null;
  return createErrorRecord({
    category: source.errorCategory ?? source.category ?? source.error ?? source.readError
      ?? defaults.category ?? defaults.errorCategory,
    at: source.errorAt ?? source.at ?? source.time ?? source.errorTime
      ?? defaults.at ?? defaults.errorAt,
    platform: source.errorPlatform ?? source.platform ?? defaults.platform ?? defaults.errorPlatform,
    surface: source.errorSurface ?? source.surface ?? defaults.surface ?? defaults.errorSurface,
  });
}

const FORBIDDEN_EXIT_OPTION_KEYS = new Set([
  'error', 'err', 'exception', 'cause', 'message', 'stack', 'response',
  'platformError', 'rawError', 'originalError', 'body', 'details',
]);
const ALLOWED_EXIT_OPTION_KEYS = new Set(['prefixKey', 'platform', 'surface', 'at']);

// The single error-exit helper. Its first argument must be a registered code
// string; options only accept fixed local metadata. Raw Error objects,
// err.message, err.stack and platform responses are rejected.
export function errorExit(code, options = {}) {
  if (!isSafeErrorCategory(code)) {
    throw new TypeError('errorExit requires a registered non-success error code string');
  }
  const allowed = new Set([...ALLOWED_EXIT_OPTION_KEYS]);
  const validated = readPlainOptions(options, allowed, 'errorExit');
  for (const key of FORBIDDEN_EXIT_OPTION_KEYS) {
    if (Object.hasOwn(validated, key)) {
      throw new TypeError(`errorExit does not accept option: ${key}`);
    }
  }
  const {
    prefixKey = null, platform = null, surface = null, at = null,
  } = validated;
  let normalizedSurface = null;
  if (surface !== null && surface !== undefined) {
    if (typeof surface !== 'string') {
      throw new TypeError('errorExit surface must be one of the six registered screen labels');
    }
    const trimmedSurface = surface.trim();
    const surfaceKeys = new Set(Object.keys(ERROR_SURFACES));
    if (!SAFE_ERROR_SURFACE_VALUES.has(trimmedSurface)
        && !surfaceKeys.has(trimmedSurface)) {
      throw new TypeError('errorExit surface must be one of the six registered screen labels');
    }
    normalizedSurface = trimmedSurface;
  }
  let normalizedAt = null;
  if (at !== null && at !== undefined && at !== '') {
    if (typeof at !== 'string' && !(at instanceof Date)) {
      throw new TypeError('errorExit at must be a valid Date or ISO time string');
    }
    const parsedAt = at instanceof Date ? at : new Date(at);
    if (Number.isNaN(parsedAt.getTime())) {
      throw new TypeError('errorExit at must be a valid Date or ISO time string');
    }
    normalizedAt = at;
  }
  let prefixText = null;
  if (prefixKey !== null && prefixKey !== undefined) {
    if (typeof prefixKey !== 'string' || !Object.hasOwn(ERROR_PREFIXES, prefixKey)) {
      throw new TypeError('errorExit prefixKey must be a registered prefix key');
    }
    prefixText = ERROR_PREFIXES[prefixKey];
  }
  let normalizedPlatform = null;
  if (platform !== null && platform !== undefined) {
    if (typeof platform !== 'string'
        || !ERROR_PLATFORM_SET.has(platform.trim().toLowerCase())) {
      throw new TypeError('errorExit platform must be an allowlisted platform name');
    }
    normalizedPlatform = platform.trim().toLowerCase();
  }
  const entry = ERROR_CODES[code];
  const record = createErrorRecord({
    category: code, at: normalizedAt, platform: normalizedPlatform, surface: normalizedSurface,
  });
  return Object.freeze({
    code,
    noticeCode: code,
    noticeKind: 'error',
    noticeCategory: entry.category,
    noticeTitle: entry.title,
    noticeAdvice: entry.advice,
    noticeReminder: ERROR_REMINDER,
    noticePrefix: prefixText,
    notice: formatErrorText(code, { prefix: prefixText }),
    ...record,
  });
}

// Shared notice payload for chat/wake/API error responses. Info notices are
// deliberately a separate shape: they carry no category, advice or reminder.
export function errorNotice(code, options = {}) {
  return errorExit(code, options);
}

// Local records only keep a safe category label. Older free-form error text
// (including any platform body) is collapsed to 其他問題 on read/update.
export function normalizeErrorCategoryLabel(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new TypeError('error must be a string or null');
  if (Object.hasOwn(ERROR_CODES, value)) {
    return value === 'ok' ? ERROR_CODES.other.title : ERROR_CODES[value].title;
  }
  if (SAFE_ERROR_TITLE_SET.has(value)) return value;
  return ERROR_CODES.other.title;
}
