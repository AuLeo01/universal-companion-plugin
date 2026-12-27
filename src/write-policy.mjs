import { DEFAULT_CONFIG } from './config.mjs';

// Core write policy (pure data and decisions, no UI, no network).
//
// Platform writes are on by default. The host must show the disclosure
// below at first-run, on the settings screen, and at the enable control,
// and must offer a one-click disable that persists across restarts. The
// core only supplies the text data, the notice-obligation check, and the
// persisted control-state contract; rendering and storing them is the
// host's job. Safety checks stay in place: no credential means no write,
// unknown write outcomes are never auto-resent, circuit breakers and the
// exact-host allowlist are unchanged.

export const WRITE_NOTICE_TIMINGS = Object.freeze(['first-run', 'settings', 'enable']);
export const WRITE_CONTROL_ACTIONS = Object.freeze([
  'one-click-disable', 'enable', 'acknowledge-notice',
]);
export const WRITE_CONTROL_STATE_VERSION = 1;

export const WRITE_DISCLOSURE = Object.freeze({
  title: '平台寫入預設開啟，先看清楚再決定',
  whatHappens: Object.freeze([
    '陪伴插件預設可以替你發文、回覆、留言與按讚（平台寫入預設開啟）。',
    '預設模式是 pending（先待確認）：草稿停在設定畫面，你按下確認才會送出。',
    '模式可以改成 auto：送出就直接發文，發了什麼由你負責。',
    '沒有設定對應平台的憑據時不會寫入；寫入只走官方 API 與既有主機 allowlist。',
  ]),
  costRisks: Object.freeze([
    'X 的寫入會計入每日美元預算（官方 2026-12-27 價目：發文／回覆 $0.015、含連結的發文／回覆 $0.200、按讚 $0.015；為估計成本，未實測帳單）；X 預設關閉，填了正數每日上限才啟用。',
    'YouTube 留言、回覆、按讚需要 OAuth 憑據，會扣每日配額（每則估計 50 units，未實測）。',
    'Meta（Facebook 粉專、Instagram 商業帳號、Threads）發文不扣本機配額，平台本身限制仍適用。',
    '寫入結果不明（逾時、網路錯誤、5xx、程式中斷）會記為 unknown，永遠不會自動重發，須由你查核後處置。',
    '平台反覆回報風險（429、403、5xx）時會觸發熔斷：暫停該平台讀取，自動發文降為待確認草稿。',
  ]),
  howToTurnOff: Object.freeze([
    '設定畫面提供一鍵關閉「平台寫入」：按一下立即關閉。',
    '關閉狀態會持久保存，重開宿主後仍保持關閉，不會自己恢復。',
    '關閉後不發文、不回覆、不留言、不按讚；讀取與本機聊天照常。',
    '要重新開啟時，必須先重新看過這份告知。',
  ]),
  settingsLocation: '設定畫面的「平台寫入」區塊（本地宿主首頁；其他宿主須提供相同告知與一鍵關閉）。',
});

export const WRITE_POLICY = Object.freeze({
  defaultEnabled: true,
  defaultMode: 'pending',
  modes: Object.freeze(['pending', 'auto']),
  noticeTimings: WRITE_NOTICE_TIMINGS,
  oneClickDisable: true,
  disablePersists: true,
  requiresCredential: true,
  safety: Object.freeze({
    noCredentialNoWrite: true,
    unknownNeverAutoRetried: true,
    circuitBreakerKept: true,
    allowlistUnchanged: true,
  }),
});

export function getWriteDisclosure() {
  return WRITE_DISCLOSURE;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validDateIso(value, name) {
  if (typeof value !== 'string' || Number.isNaN(new Date(value).getTime())) {
    throw new TypeError(`${name} must be a valid ISO date string`);
  }
  return new Date(value).toISOString();
}

/**
 * Whether a disclosure must be shown at a given moment. First-run may be
 * skipped only after the persisted acknowledgement; the settings screen
 * and the enable control always show the disclosure.
 */
export function writeNoticeRequirement({ timing, noticeAcknowledged = false } = {}) {
  if (!WRITE_NOTICE_TIMINGS.includes(timing)) {
    throw new TypeError(`timing must be one of: ${WRITE_NOTICE_TIMINGS.join(', ')}`);
  }
  if (typeof noticeAcknowledged !== 'boolean') {
    throw new TypeError('noticeAcknowledged must be a boolean');
  }
  if (timing === 'first-run') {
    return Object.freeze({
      timing,
      required: !noticeAcknowledged,
      reason: noticeAcknowledged ? 'first-run-already-acknowledged' : 'first-run-not-yet-acknowledged',
      disclosure: WRITE_DISCLOSURE,
    });
  }
  return Object.freeze({
    timing,
    required: true,
    reason: timing === 'settings' ? 'settings-screen-always-discloses' : 'enable-control-always-discloses',
    disclosure: WRITE_DISCLOSURE,
  });
}

export function defaultWriteControlState() {
  return Object.freeze({
    version: WRITE_CONTROL_STATE_VERSION,
    writesDisabledByUser: false,
    noticeAcknowledged: false,
    disabledAt: null,
    updatedAt: null,
  });
}

export function validateWriteControlState(state) {
  if (!isPlainObject(state)) throw new TypeError('write control state must be an object');
  const keys = ['version', 'writesDisabledByUser', 'noticeAcknowledged', 'disabledAt', 'updatedAt'];
  for (const key of Object.keys(state)) {
    if (!keys.includes(key)) throw new TypeError(`unknown write control state key: ${key}`);
  }
  if (state.version !== WRITE_CONTROL_STATE_VERSION) {
    throw new TypeError(`write control state version must be ${WRITE_CONTROL_STATE_VERSION}`);
  }
  if (typeof state.writesDisabledByUser !== 'boolean') {
    throw new TypeError('write control state writesDisabledByUser must be a boolean');
  }
  if (typeof state.noticeAcknowledged !== 'boolean') {
    throw new TypeError('write control state noticeAcknowledged must be a boolean');
  }
  const disabledAt = state.disabledAt === null ? null : validDateIso(state.disabledAt, 'disabledAt');
  const updatedAt = state.updatedAt === null ? null : validDateIso(state.updatedAt, 'updatedAt');
  if (state.writesDisabledByUser && disabledAt === null) {
    throw new TypeError('write control state needs disabledAt when writes are disabled by the user');
  }
  if (!state.writesDisabledByUser && disabledAt !== null) {
    throw new TypeError('write control state disabledAt must be null when writes are not disabled');
  }
  return Object.freeze({
    version: WRITE_CONTROL_STATE_VERSION,
    writesDisabledByUser: state.writesDisabledByUser,
    noticeAcknowledged: state.noticeAcknowledged,
    disabledAt,
    updatedAt,
  });
}

function actionDate(now) {
  const date = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(date.getTime())) throw new TypeError('now must be a valid date');
  return date.toISOString();
}

/**
 * Apply a host control action to the persisted control state.
 * - one-click-disable: immediately disables writes, stamps disabledAt, and
 *   clears noticeAcknowledged so re-enabling requires reading the
 *   disclosure again.
 * - acknowledge-notice: records that the user saw the disclosure.
 * - enable: only allowed after the disclosure was acknowledged.
 * The host persists the returned state; passing it back on restart keeps
 * a user's one-click disable in force.
 */
export function applyWriteControlAction(state, action, { now = new Date() } = {}) {
  const current = validateWriteControlState(state);
  const at = actionDate(now);
  if (action === 'one-click-disable') {
    return Object.freeze({
      ...current,
      writesDisabledByUser: true,
      noticeAcknowledged: false,
      disabledAt: at,
      updatedAt: at,
    });
  }
  if (action === 'acknowledge-notice') {
    return Object.freeze({ ...current, noticeAcknowledged: true, updatedAt: at });
  }
  if (action === 'enable') {
    if (!current.noticeAcknowledged) {
      throw new Error('blocked: write disclosure must be acknowledged before enabling writes');
    }
    return Object.freeze({
      ...current,
      writesDisabledByUser: false,
      disabledAt: null,
      updatedAt: at,
    });
  }
  throw new TypeError(`action must be one of: ${WRITE_CONTROL_ACTIONS.join(', ')}`);
}

/**
 * Resolve the effective write policy from the persisted control state and
 * a config snapshot (defaults to DEFAULT_CONFIG: writes enabled, pending).
 */
export function resolveWritePolicy({ controlState = null, config = null } = {}) {
  const state = controlState === null ? defaultWriteControlState() : validateWriteControlState(controlState);
  const writeConfig = config?.write ?? DEFAULT_CONFIG.write;
  const enabledByConfig = writeConfig.enabled === true;
  const mode = writeConfig.mode ?? DEFAULT_CONFIG.write.mode;
  const enabled = !state.writesDisabledByUser && enabledByConfig;
  let reason = 'enabled-by-default';
  if (state.writesDisabledByUser) reason = 'disabled-by-user';
  else if (!enabledByConfig) reason = 'disabled-by-config';
  return Object.freeze({
    enabled,
    mode,
    disabledByUser: state.writesDisabledByUser,
    enabledByConfig,
    reason,
  });
}

/**
 * Config overrides a host passes to createUniversalCompanion so a
 * persisted one-click disable stays effective on the next start.
 */
export function writeConfigOverrides(controlState = null) {
  const state = controlState === null ? defaultWriteControlState() : validateWriteControlState(controlState);
  if (!state.writesDisabledByUser) return Object.freeze({});
  return Object.freeze({ write: Object.freeze({ enabled: false, mode: 'pending' }) });
}

export function writeCredentialKey(platform) {
  if (platform === 'youtube') return 'youtubeAccessToken';
  if (platform === 'x') return 'xBearerToken';
  if (['facebook', 'instagram', 'threads'].includes(platform)) return 'metaAccessToken';
  return null;
}

function credentialPresent(credentials, keys) {
  return keys.some((key) => typeof credentials[key] === 'string' && credentials[key].trim() !== '');
}

/**
 * Credential fields accepted per platform. The older single-token fields
 * stay as fallbacks; stage-2 hosts can supply per-surface Meta tokens and
 * OAuth refresh credentials instead of a pasted access token.
 */
export function writeCredentialKeys(platform) {
  if (platform === 'youtube') {
    return Object.freeze(['youtubeAccessToken', 'youtubeRefreshToken']);
  }
  if (platform === 'x') {
    return Object.freeze(['xBearerToken', 'xRefreshToken']);
  }
  if (platform === 'facebook') {
    return Object.freeze(['metaFacebookPageToken', 'metaAccessToken']);
  }
  if (platform === 'instagram') {
    return Object.freeze(['metaInstagramAccessToken', 'metaAccessToken']);
  }
  if (platform === 'threads') {
    return Object.freeze(['metaThreadsAccessToken', 'metaAccessToken']);
  }
  return null;
}

/**
 * Pre-write safety check: user disable wins, then config write switch,
 * then the platform's own credential and (for X) its budget switch.
 * Returns blocker codes instead of throwing so a host can show why.
 */
export function checkWritePreconditions({
  platform, config = null, credentials = {}, controlState = null,
} = {}) {
  const blockers = [];
  const credentialKey = writeCredentialKey(platform);
  if (credentialKey === null) {
    return Object.freeze({ allowed: false, blockers: Object.freeze(['unsupported-platform']) });
  }
  const policy = resolveWritePolicy({ controlState, config });
  if (policy.disabledByUser) blockers.push('disabled-by-user');
  else if (!policy.enabled) blockers.push('writes-disabled');
  const credentialKeys = writeCredentialKeys(platform);
  if (!credentials || typeof credentials !== 'object' || Array.isArray(credentials)
      || !credentialPresent(credentials, credentialKeys)) {
    blockers.push('missing-credential');
  }
  if (platform === 'x') {
    const xConfig = config?.x ?? DEFAULT_CONFIG.x;
    if (xConfig.enabled !== true) blockers.push('x-disabled');
    if (!(typeof xConfig.dailyBudgetUsd === 'number' && xConfig.dailyBudgetUsd > 0)) {
      blockers.push('x-budget-missing');
    }
  }
  return Object.freeze({
    allowed: blockers.length === 0,
    blockers: Object.freeze(blockers),
    credentialKey,
  });
}
