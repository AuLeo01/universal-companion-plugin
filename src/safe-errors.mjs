// Shared user-facing error language for self-tests, the local host UI, and
// local records. Platform or model error bodies are never shown or persisted;
// callers only keep four fields: category, time, platform, and surface.
export const ERROR_REMINDER = '⚠️該訊息可能有你的密鑰，如果你要截圖或分享，請先確認會自行遮住以及勿公開散布，另外我是不會記住這訊息，已遺忘。';

export const ERROR_CATEGORY_TITLES = Object.freeze({
  ok: '連線成功',
  credentials: '憑據錯誤',
  permission: '權限不足',
  quota: '額度用完',
  network: '網路問題',
  config: '其他問題',
  other: '其他問題',
});

export const ERROR_CATEGORY_ADVICE = Object.freeze({
  ok: '',
  credentials: '請重新產生 API key／OAuth 授權或存取權杖。',
  permission: '請確認憑據有讀取該帳號或內容的權限。',
  quota: '請等額度重置、調高每日預算或稍後再試。',
  network: '請檢查網路或防火牆後再試。',
  config: '請補上缺少的憑據、OAuth 授權、帳號 ID 或設定欄位。',
  other: '請稍後再試；若持續失敗，請確認平台設定與憑據狀態。',
});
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
  ERROR_CATEGORY_TITLES.credentials,
  ERROR_CATEGORY_TITLES.permission,
  ERROR_CATEGORY_TITLES.quota,
  ERROR_CATEGORY_TITLES.network,
  ERROR_CATEGORY_TITLES.other,
]);
const SAFE_ERROR_TITLE_TO_KEY = new Map([
  [ERROR_CATEGORY_TITLES.credentials, 'credentials'],
  [ERROR_CATEGORY_TITLES.permission, 'permission'],
  [ERROR_CATEGORY_TITLES.quota, 'quota'],
  [ERROR_CATEGORY_TITLES.network, 'network'],
  [ERROR_CATEGORY_TITLES.other, 'other'],
]);
const SAFE_ERROR_SURFACE_VALUES = new Set(Object.values(ERROR_SURFACES));
const SAFE_ERROR_SURFACE_BY_KEY = new Map([
  ...Object.entries(ERROR_SURFACES),
  ['state', ERROR_SURFACES.settings],
  ['other', ERROR_SURFACES.settings],
]);
export function errorCategoryTitle(category) {
  return ERROR_CATEGORY_TITLES[category] ?? ERROR_CATEGORY_TITLES.other;
}

export function errorCategoryAdvice(category) {
  return ERROR_CATEGORY_ADVICE[category] ?? ERROR_CATEGORY_ADVICE.other;
}

export function isSafeErrorCategory(value) {
  return typeof value === 'string'
    && Object.hasOwn(ERROR_CATEGORY_TITLES, value)
    && value !== 'ok';
}
export function normalizeErrorCategoryKey(value) {
  if (typeof value !== 'string') return 'other';
  if (isSafeErrorCategory(value)) return value;
  if (value === 'ok') return 'other';
  return SAFE_ERROR_TITLE_TO_KEY.get(value) ?? 'other';
}

export function classifySafeError(error) {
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

export function safeErrorInfo(error, { platform = null } = {}) {
  const category = classifySafeError(error);
  const title = errorCategoryTitle(category);
  const advice = errorCategoryAdvice(category);
  return Object.freeze({
    category,
    title,
    advice,
    message: `${title}：${advice}`,
    display: formatErrorText(category),
    reminder: ERROR_REMINDER,
    platform: platform ?? null,
  });
}

// The one display format for an error shown to the user: plain-language
// category, next-step advice, and the fixed reminder. Callers may prepend a
// short local explanation, but never platform or model error text.
export function formatErrorText(value, { prefix = null, reminder = true } = {}) {
  const category = normalizeErrorCategoryKey(value);
  const body = `${errorCategoryTitle(category)}：${errorCategoryAdvice(category)}`;
  const lead = typeof prefix === 'string' && prefix.trim() !== '' ? `${prefix.trim()}：` : '';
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

function normalizeErrorPlatform(value, fallback = 'local') {
  if (typeof value === 'string' && value.trim() !== '') return value.trim();
  return fallback;
}

// Local records keep exactly four error columns: category, time, platform and
// the screen where it happened. The original error body is never an input.
export function createErrorRecord({
  category, at = null, platform = null, surface = null,
} = {}) {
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

// Shared notice payload for chat/wake/API error responses. Info notices are
// deliberately a separate shape: they carry no category, advice or reminder.
export function errorNotice(value, {
  prefix = null, platform = null, surface = null, at = null,
} = {}) {
  const category = value instanceof Error ? classifySafeError(value) : normalizeErrorCategoryKey(value);
  const record = createErrorRecord({ category, at, platform, surface });
  return Object.freeze({
    noticeKind: 'error',
    noticeCategory: category,
    noticeTitle: errorCategoryTitle(category),
    noticeAdvice: errorCategoryAdvice(category),
    noticeReminder: ERROR_REMINDER,
    noticePrefix: typeof prefix === 'string' && prefix.trim() !== '' ? prefix.trim() : null,
    notice: formatErrorText(category, { prefix }),
    ...record,
  });
}

// Local records only keep a safe category label. Older free-form error text
// (including any platform body) is collapsed to 其他問題 on read/update.
export function normalizeErrorCategoryLabel(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new TypeError('error must be a string or null');
  if (Object.hasOwn(ERROR_CATEGORY_TITLES, value)) {
    return value === 'ok' ? ERROR_CATEGORY_TITLES.other : ERROR_CATEGORY_TITLES[value];
  }
  if (SAFE_ERROR_TITLE_SET.has(value)) return value;
  return ERROR_CATEGORY_TITLES.other;
}
