// Local companion host: loopback-only HTTP server, a self-contained
// settings/chat page, local state persistence, model chat, graceful sleep on
// quota/connection failures, the stage-2 life loop (timed wakes, platform
// reads through the core adapters, windowsill footprint, bedtime diary,
// appointments, proactive contact and summary pushes), and platform writes
// governed by the core write policy (default on in pending mode, disclosure
// shown at first run/settings/enable, one-click disable, per-platform
// credential checks). External email/webhook delivery stays unimplemented.

import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import {
  chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync,
  closeSync, fsyncSync, openSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { createUniversalCompanion } from './factory.mjs';
import { X_WRITE_COST_USD } from './adapters.mjs';
import { SELF_TEST_PLATFORMS, selfTestPlatform } from './self-test.mjs';
import {
  ERROR_LABELS, ERROR_SURFACES, classifySafeError, createErrorRecord, errorCategoryAdvice, errorCategoryTitle,
  errorNotice, formatErrorText, normalizeErrorCategoryKey, normalizeErrorCategoryLabel,
  normalizeErrorRecord, normalizeErrorSurface, safeErrorInfo,
} from './safe-errors.mjs';
import { StateStore } from './state.mjs';
import { isLoopbackHostname } from './allowlist.mjs';
import { renderLocalHostHtml } from './local-host-ui.mjs';
import { classifyModelFailure, extractModelUsage, parseBaseUrl } from './models.mjs';
import { LifeLoop, buildFetchPlan } from './life.mjs';
import {
  detectSystemTimeZone, isMinuteInRange, listTimeZones, localDateKey, minuteOfDay,
  normalizeTimeZone, timeToMinutes,
} from './time.mjs';
import {
  formatQuietHoursRange, parseQuietHoursReply, parseQuietHoursRequest,
  quietHoursClarificationMessage, quietHoursKeptMessage,
  quietHoursPendingClarificationMessage, quietHoursUpdatedMessage,
} from './quiet-hours.mjs';
import {
  WRITE_DISCLOSURE, WRITE_CONTROL_ACTIONS, applyWriteControlAction, checkWritePreconditions,
  defaultWriteControlState, resolveWritePolicy, validateWriteControlState, writeNoticeRequirement,
} from './write-policy.mjs';
import { validateHostPersona } from './host/persona.mjs';
import {
  AI_IDENTITY_REMINDER_INTERVAL_MS, AI_IDENTITY_REMINDER_MESSAGE_INTERVAL,
  AI_IDENTITY_REMINDER_OFF_CONSEQUENCE, AI_IDENTITY_REMINDER_TEXT, DEFAULT_WELLBEING_REGION,
  WELLBEING_LEVELS, assessUserWellbeing, formatCrisisSupport, formatElevatedSupport, getWellbeingResources,
  isExclusivePromise, isIdentityQuestion, normalizeWellbeingRegion, wellbeingLocaleForRegion,
} from './wellbeing.mjs';
import {
  DAILY_REQUEST_LINES, DEFAULT_SLEEP_FAREWELL, REQUEST_CHANCE, REQUEST_COOLDOWN_MS,
  REQUEST_IGNORE_AFTER_MS, SLEEP_REQUEST_LINES, RequestTracker, isRefusalText,
} from './host/requests.mjs';
import {
  BUDGET_COMPACT, BUDGET_DEFAULTS, BUDGET_DISABLE_RISK_NOTICE, BUDGET_LIMIT_KEYS, BUDGET_PRICING_KEYS, BUDGET_RETENTION_DAYS,
  defaultBudgetSettings, estimateTokens, evaluateBudget, normalizeBudgetSettings,
  normalizeUsageLedger, pruneUsageLedger, recordModelUsage, usageSummary, validateBudgetSettings,
} from './host/budget.mjs';
import { DEFAULT_MODEL_PRICES, gateMoneyCall } from './host/pricing.mjs';
import { LifeEventBook, normalizeStoredLifeEvents } from './life-events.mjs';
import {
  appraisalFromScore, extractLifeEventMeta, lifeEventPromptHint, ruleAppraisal,
} from './life-event-producer.mjs';
import {
  acceptNextStepInvite, completeNextStep, declineNextStepInvite, defaultNextStepState,
  dismissNextStep, guidanceCategoryForTier, nextStepPresentation, normalizeNextStepState,
  pickTrialLine,
} from './host/trial.mjs';
import {
  appendWithdrawalRecord, applyWithdrawalMessage, defaultWithdrawalState, hasWithdrawalRecord,
  normalizeWithdrawalState, pickWithdrawalLine, WITHDRAWAL_LINES, withdrawalRecordIdentity,
} from './host/withdrawal.mjs';
import {
  DREAM_POLICY, NICKNAME_POLICY, REPLY_REVIEW_POLICY, STICKER_POLICY, buildDreamSummary,
  emotionLabel, isStickerExtension, nicknameReviewMessage, normalizeEmotionTag, normalizeNickname,
  parseNicknameCommand, parseStickerFileName, stickerSafetyText,
} from './expression.mjs';

function decimalToNano(value) {
  // Expand exponent notation (e.g. 1e-7) before exact decimal conversion.
  const text = Number(value).toFixed(12).replace(/0+$/, '').replace(/\.$/, '');
  const [i, f = ''] = text.split('.');
  return (BigInt(i || '0') * 1000000000n + BigInt((f + '000000000').slice(0, 9))).toString();
}
// P1.5 UI wiring: manual price/FX from budget settings feed the gate.
export function pricingGateInputs(budget, provider, model) {
  const catalog = [...DEFAULT_MODEL_PRICES];
  if (budget?.manualPriceInputUsdPer1m !== null && budget?.manualPriceInputUsdPer1m !== undefined
      && budget?.manualPriceOutputUsdPer1m !== null && budget?.manualPriceOutputUsdPer1m !== undefined
      && provider && model) {
    catalog.push({
      price_id: `custom:${provider}:${model}`, provider, model_pattern: model, match_type: 'exact',
      api_region: null, service_tier: null, unit: 'per_1m_tokens', currency: 'USD',
      input_nano_per_1m: decimalToNano(budget.manualPriceInputUsdPer1m),
      output_nano_per_1m: decimalToNano(budget.manualPriceOutputUsdPer1m),
      cache_read_nano_per_1m: null, cache_write_nano_per_1m: null, cache_null_means: 'included',
      effective_from: '2026-01-01T00:00:00.000Z', effective_to: null,
      source_url: null, source_checked_at: null, status: 'custom',
    });
  }
  const fxRates = [];
  const display = budget?.budgetCurrency ?? budget?.displayCurrency ?? 'USD';
  if (typeof budget?.manualFxRate === 'number' && budget.manualFxRate > 0 && display !== 'USD') {
    fxRates.push({
      fx_rate_id: `manual:USD:${display}`, base: 'USD', quote: display,
      rate_nano: decimalToNano(budget.manualFxRate), rate_date: 'manual',
      source: 'manual', source_url: null,
      fetched_at: new Date().toISOString(), status: 'manual',
    });
  }
  return { catalog, fxRates };
}
const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const HOST_STATE_SCHEMA = 1;
const MAX_MESSAGES = 200;
const MAX_DIARY = 300;
const MAX_NOTES = 300;
const MAX_WELLBEING_EVENTS = 50;
const MAX_BODY_BYTES = 64 * 1024;
// Memory import/export round-trips and base64 sticker uploads (2 MB file)
// legitimately exceed the default body cap; only those routes get more room.
const MAX_IMPORT_BODY_BYTES = 8 * 1024 * 1024;
const PROVIDERS = Object.freeze(['local', 'openai', 'anthropic', 'gemini']);
const DEFAULT_MODELS = Object.freeze({
  local: 'llama3.2',
  openai: 'gpt-4o-mini',
  anthropic: 'claude-3-5-haiku-latest',
  gemini: 'gemini-1.5-flash',
});
const CREDENTIAL_NAMES = Object.freeze([
  ['YOUTUBE_API_KEY', 'youtubeApiKey'],
  ['YOUTUBE_ACCESS_TOKEN', 'youtubeAccessToken'],
  ['YOUTUBE_CLIENT_ID', 'youtubeClientId'],
  ['YOUTUBE_CLIENT_SECRET', 'youtubeClientSecret'],
  ['YOUTUBE_REFRESH_TOKEN', 'youtubeRefreshToken'],
  ['X_BEARER_TOKEN', 'xBearerToken'],
  ['X_CLIENT_ID', 'xClientId'],
  ['X_CLIENT_SECRET', 'xClientSecret'],
  ['X_REFRESH_TOKEN', 'xRefreshToken'],
  ['META_ACCESS_TOKEN', 'metaAccessToken'],
  ['META_FACEBOOK_PAGE_TOKEN', 'metaFacebookPageToken'],
  ['META_INSTAGRAM_ACCESS_TOKEN', 'metaInstagramAccessToken'],
  ['META_THREADS_ACCESS_TOKEN', 'metaThreadsAccessToken'],
]);
const BUDGET_ENV_NAME = 'X_DAILY_BUDGET_USD';
const X_WRITE_COST_KEYS = Object.freeze(['post', 'reply', 'like', 'postWithUrl', 'replyWithUrl']);
const PLATFORM_DEFAULTS = Object.freeze({
  xDailyBudgetUsd: 0,
  xWriteCostsUsd: X_WRITE_COST_USD,
  youtubeKeywords: [],
  xTrackedAccounts: [],
  xKeywords: [],
  facebookPageId: null,
  instagramAccountId: null,
  threadsAccountId: null,
});
const TASTE_DEFAULTS = Object.freeze({
  likedKeywords: [], dislikedKeywords: [], likedAccounts: [], dislikedAccounts: [],
});
const PUSH_DEFAULTS = Object.freeze({
  browserNotification: false, emailAddress: null, webhookUrl: null,
});
const WELLBEING_DEFAULTS = Object.freeze({
  region: DEFAULT_WELLBEING_REGION,
  identityReminder: true,
});
const NICKNAME_DEFAULTS = Object.freeze({
  value: null,
  reviewEnabled: true,
  lastReviewAt: null,
  reviewIntervalDays: NICKNAME_POLICY.reviewIntervalDays,
});
const REPLY_REVIEW_DEFAULTS = Object.freeze({
  enabled: REPLY_REVIEW_POLICY.defaultEnabled,
  timeoutMinutes: REPLY_REVIEW_POLICY.defaultTimeoutMinutes,
});
const SETTINGS_PAYLOAD_KEYS = Object.freeze([
  'provider', 'model', 'baseUrl', 'allowCustomLocalEndpoint', 'timezone', 'timezoneSource',
  'requests', 'writeMode', 'proactiveFrequency', 'life', 'taste', 'push', 'platforms',
  'credentials', 'modelApiKey', 'wellbeing', 'budget', 'nickname', 'replyReview',
]);
const PROACTIVE_FREQUENCIES = Object.freeze(['restraint', 'standard', 'active']);
const LIFE_SETTINGS_DEFAULTS = Object.freeze({
  proactive: {
    quietStart: '22:30',
    quietEnd: '07:30',
    dailyLimit: null,
    minIntervalMinutes: null,
    cooldownMinutes: null,
    longSilenceHours: 24,
    ignoreAfterHours: 24,
  },
  share: { threshold: 60, recordThreshold: 30, topicCooldownDays: 7 },
  wake: {
    windows: [{ start: '09:00', end: '11:30' }, { start: '19:00', end: '22:00' }],
    maxWakesPerWindow: 1,
    maxWakesPerDay: 2,
    avoidTopOfHourMinutes: 10,
    skipChance: 0.2,
  },
  fetch: {
    perPlatformPerWakeMax: 30,
    youtube: {
      searchKeywordsMax: 2,
      resultsPerKeyword: 10,
      subscriptionVideosMax: 10,
      commentsPerVideoMax: 3,
      maxVideosWithComments: 3,
      dailyUnitLimit: 10000,
      dailySearchLimit: 100,
    },
    x: { trackedAccountsMax: 10, keywordItemsMax: 10 },
    meta: { perPlatformMax: 10 },
  },
  memory: {
    shortTermRetentionDays: 14,
    shortTermMaxRecall: 5,
    longTermMaxEntries: 200,
    longTermMaxRecall: 8,
    diaryRetentionDays: 90,
    diaryMaxRecall: 3,
    decayHalfLifeDays: 30,
    decayMinWeight: 0.05,
    pinWeight: 1,
  },
  appointments: { maxPending: 3, minIntervalMinutes: 30 },
  writes: { dailyPlatformPostLimit: 2, dailyTotalPostLimit: 3 },
  taste: {
    baseScore: 30,
    likedKeywordBonus: 15,
    likedKeywordMaxMatches: 3,
    likedAccountBonus: 20,
    topicScoreStep: 10,
    topicScoreMin: -25,
    topicScoreMax: 25,
    shareDesireBonusMax: 15,
    moodBonusMax: 5,
    freshnessBonusMax: 10,
    freshnessHalfLifeDays: 3,
    responseMoodLike: 0.2,
    responseMoodDislike: -0.2,
    responseMoodIgnore: -0.05,
    responseTopicLike: 1,
    responseTopicDislike: -1,
    responseTopicIgnore: -0.2,
  },
  recall: { shortTerm: true, longTerm: true, diary: true },
});
const LIFE_SECTION_KEYS = Object.freeze({
  proactive: Object.keys(LIFE_SETTINGS_DEFAULTS.proactive),
  share: Object.keys(LIFE_SETTINGS_DEFAULTS.share),
  wake: Object.keys(LIFE_SETTINGS_DEFAULTS.wake),
  memory: Object.keys(LIFE_SETTINGS_DEFAULTS.memory),
  appointments: Object.keys(LIFE_SETTINGS_DEFAULTS.appointments),
  writes: Object.keys(LIFE_SETTINGS_DEFAULTS.writes),
  taste: Object.keys(LIFE_SETTINGS_DEFAULTS.taste),
  recall: Object.keys(LIFE_SETTINGS_DEFAULTS.recall),
});
function defaultLifeSettings() {
  return JSON.parse(JSON.stringify(LIFE_SETTINGS_DEFAULTS));
}
function lifeInt(value, name, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new TypeError(`${name} 必須是 ${min} 到 ${max} 的整數`);
  }
  return value;
}
function lifeNumber(value, name, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new TypeError(`${name} 必須是 ${min} 到 ${max} 的數字`);
  }
  return value;
}
function lifePositiveNumber(value, name, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > max) {
    throw new TypeError(`${name} 必須是大於 0 且不超過 ${max} 的數字`);
  }
  return value;
}
function lifeTime(value, name) {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw new TypeError(`${name} 必須是 HH:MM 格式`);
  }
  return value;
}
function normalizeLifeSettings(raw, base = defaultLifeSettings()) {
  const result = JSON.parse(JSON.stringify(base));
  if (raw === undefined || raw === null) return result;
  if (!isPlainObject(raw)) throw new TypeError('生活設定格式不正確');
  for (const key of Object.keys(raw)) {
    if (key !== 'fetch' && !Object.hasOwn(LIFE_SECTION_KEYS, key)) {
      throw new TypeError(`不支援的生活設定：${key}`);
    }
  }
  for (const [section, keys] of Object.entries(LIFE_SECTION_KEYS)) {
    if (raw[section] === undefined) continue;
    if (!isPlainObject(raw[section])) throw new TypeError(`生活設定 ${section} 格式不正確`);
    for (const key of Object.keys(raw[section])) {
      if (!keys.includes(key)) throw new TypeError(`不支援的生活設定：${section}.${key}`);
      result[section][key] = raw[section][key];
    }
  }
  if (raw.fetch !== undefined) {
    if (!isPlainObject(raw.fetch)) throw new TypeError('生活設定 fetch 格式不正確');
    for (const key of Object.keys(raw.fetch)) {
      if (!['perPlatformPerWakeMax', 'youtube', 'x', 'meta'].includes(key)) {
        throw new TypeError(`不支援的生活設定：fetch.${key}`);
      }
      if (key === 'perPlatformPerWakeMax') {
        result.fetch.perPlatformPerWakeMax = raw.fetch[key];
        continue;
      }
      if (!isPlainObject(raw.fetch[key])) throw new TypeError(`生活設定 fetch.${key} 格式不正確`);
      for (const sub of Object.keys(raw.fetch[key])) {
        if (!Object.hasOwn(result.fetch[key], sub)) {
          throw new TypeError(`不支援的生活設定：fetch.${key}.${sub}`);
        }
        result.fetch[key][sub] = raw.fetch[key][sub];
      }
    }
  }
  return validateLifeSettings(result);
}
function normalizeLifeSettingsForLoad(raw, base = defaultLifeSettings(), onWarning = null) {
  const warn = () => {
    if (typeof onWarning === 'function') onWarning();
  };
  const fallback = () => JSON.parse(JSON.stringify(base));
  if (raw === undefined || raw === null) return fallback();
  if (!isPlainObject(raw)) {
    warn();
    return fallback();
  }
  const result = fallback();
  for (const key of Object.keys(raw)) {
    if (key === 'fetch' || key === 'memory') continue;
    if (!Object.hasOwn(LIFE_SECTION_KEYS, key)) {
      warn();
      continue;
    }
    if (raw[key] === undefined) continue;
    try {
      const candidate = normalizeLifeSettings({ [key]: raw[key] }, base);
      result[key] = candidate[key];
    } catch {
      warn();
    }
  }
  if (raw.memory !== undefined) {
    if (!isPlainObject(raw.memory)) {
      warn();
    } else {
      const memory = { ...result.memory };
      const decayKeys = ['decayHalfLifeDays', 'decayMinWeight', 'pinWeight'];
      for (const key of Object.keys(raw.memory)) {
        if (!LIFE_SECTION_KEYS.memory.includes(key)) {
          warn();
          continue;
        }
        if (decayKeys.includes(key)) continue;
        try {
          const candidate = normalizeLifeSettings({ memory: { ...memory, [key]: raw.memory[key] } }, base);
          memory[key] = candidate.memory[key];
        } catch {
          warn();
        }
      }
      const halfLifeDays = raw.memory.decayHalfLifeDays;
      if (halfLifeDays !== undefined) {
        if (typeof halfLifeDays === 'number' && Number.isFinite(halfLifeDays)
            && halfLifeDays > 0 && halfLifeDays <= 3650) {
          memory.decayHalfLifeDays = halfLifeDays;
        } else {
          warn();
        }
      }
      const minWeight = raw.memory.decayMinWeight;
      if (minWeight !== undefined) {
        if (typeof minWeight === 'number' && Number.isFinite(minWeight)
            && minWeight > 0 && minWeight <= 1) {
          memory.decayMinWeight = minWeight;
        } else {
          warn();
        }
      }
      const pinWeight = raw.memory.pinWeight;
      if (pinWeight !== undefined) {
        if (typeof pinWeight === 'number' && Number.isFinite(pinWeight)
            && pinWeight > 0 && pinWeight <= 1) {
          memory.pinWeight = pinWeight;
        } else {
          warn();
        }
      }
      if (memory.decayMinWeight > memory.pinWeight) {
        memory.decayMinWeight = memory.pinWeight;
        warn();
      }
      result.memory = memory;
    }
  }
  if (raw.fetch !== undefined) {
    try {
      const candidate = normalizeLifeSettings({ fetch: raw.fetch }, base);
      result.fetch = candidate.fetch;
    } catch {
      warn();
    }
  }
  try {
    return validateLifeSettings(result);
  } catch {
    warn();
    return fallback();
  }
}
function validateLifeSettings(settings) {
  const p = settings.proactive;
  lifeTime(p.quietStart, '安靜時段開始');
  lifeTime(p.quietEnd, '安靜時段結束');
  if (p.quietStart === p.quietEnd) throw new TypeError('安靜時段開始與結束不能相同');
  if (p.dailyLimit !== null) lifeInt(p.dailyLimit, '主動聯繫每日上限', 1, 50);
  if (p.minIntervalMinutes !== null) lifeNumber(p.minIntervalMinutes, '主動聯繫最短間隔（分鐘）', 0, 10080);
  if (p.cooldownMinutes !== null) lifeNumber(p.cooldownMinutes, '主動聯繫冷卻（分鐘）', 0, 10080);
  lifeNumber(p.longSilenceHours, '久未互動小時數', 1, 720);
  lifeNumber(p.ignoreAfterHours, '未回覆視為忽略小時數', 1, 720);
  const s = settings.share;
  lifeInt(s.threshold, '分享門檻', 0, 100);
  lifeInt(s.recordThreshold, '記錄門檻', 0, 100);
  if (s.recordThreshold > s.threshold) throw new TypeError('記錄門檻不能高於分享門檻');
  lifeNumber(s.topicCooldownDays, '同主題冷卻天數', 0, 365);
  const w = settings.wake;
  if (!Array.isArray(w.windows) || w.windows.length < 1 || w.windows.length > 24) {
    throw new TypeError('清醒時間窗必須是 1 到 24 個時段');
  }
  w.windows = w.windows.map((window, index) => {
    if (!isPlainObject(window)) throw new TypeError(`第 ${index + 1} 個清醒時間窗格式不正確`);
    for (const key of Object.keys(window)) {
      if (!['start', 'end'].includes(key)) throw new TypeError(`不支援的清醒時間窗欄位：${key}`);
    }
    const start = lifeTime(window.start, `第 ${index + 1} 個清醒時間窗開始`);
    const end = lifeTime(window.end, `第 ${index + 1} 個清醒時間窗結束`);
    if (start === end) throw new TypeError('清醒時間窗的開始與結束不能相同');
    return { start, end };
  });
  lifeInt(w.maxWakesPerWindow, '每個時間窗最多醒來次數', 1, 20);
  lifeInt(w.maxWakesPerDay, '每日最多醒來次數', 1, 50);
  lifeInt(w.avoidTopOfHourMinutes, '避開整點分鐘數', 0, 25);
  lifeNumber(w.skipChance, '整窗跳過機率', 0, 1);
  const f = settings.fetch;
  lifeInt(f.perPlatformPerWakeMax, '每次醒來每平台最多處理則數', 1, 200);
  lifeInt(f.youtube.searchKeywordsMax, 'YouTube 搜尋關鍵字上限', 0, 20);
  lifeInt(f.youtube.resultsPerKeyword, 'YouTube 每個關鍵字結果數', 1, 50);
  lifeInt(f.youtube.subscriptionVideosMax, 'YouTube 訂閱影片上限', 0, 50);
  lifeInt(f.youtube.commentsPerVideoMax, '每支影片留言上限', 0, 20);
  lifeInt(f.youtube.maxVideosWithComments, '每輪讀留言的影片上限', 0, 20);
  lifeInt(f.youtube.dailyUnitLimit, 'YouTube 每日配額單位上限', 1, 10000);
  lifeInt(f.youtube.dailySearchLimit, 'YouTube 每日搜尋上限', 1, 100);
  lifeInt(f.x.trackedAccountsMax, 'X 追蹤帳號上限', 0, 100);
  lifeInt(f.x.keywordItemsMax, 'X 關鍵字上限', 0, 100);
  lifeInt(f.meta.perPlatformMax, 'Meta 每平台上限', 0, 100);
  const m = settings.memory;
  lifeInt(m.shortTermRetentionDays, '短期記憶保留天數', 1, 3650);
  lifeInt(m.shortTermMaxRecall, '短期記憶召回上限', 1, 50);
  lifeInt(m.longTermMaxEntries, '長期記憶最多筆數', 1, 10000);
  lifeInt(m.longTermMaxRecall, '長期記憶召回上限', 1, 50);
  lifeInt(m.diaryRetentionDays, '日記保留天數', 1, 3650);
  lifeInt(m.diaryMaxRecall, '日記召回上限', 1, 50);
  lifePositiveNumber(m.decayHalfLifeDays, '記憶衰減半衰期（天）', 3650);
  lifePositiveNumber(m.decayMinWeight, '記憶最低權重', 1);
  lifePositiveNumber(m.pinWeight, '釘選記憶權重', 1);
  if (m.decayMinWeight > m.pinWeight) throw new TypeError('記憶最低權重不能高於釘選記憶權重');
  lifeInt(settings.appointments.maxPending, '待完成預約上限', 1, 20);
  lifeNumber(settings.appointments.minIntervalMinutes, '預約最短間隔（分鐘）', 0, 1440);
  lifeInt(settings.writes.dailyPlatformPostLimit, '每平台每日發文上限', 0, 50);
  lifeInt(settings.writes.dailyTotalPostLimit, '每日總發文上限', 0, 100);
  const t = settings.taste;
  lifeInt(t.baseScore, '口味基本分', 0, 100);
  lifeInt(t.likedKeywordBonus, '喜歡關鍵字加分', 0, 100);
  lifeInt(t.likedKeywordMaxMatches, '喜歡關鍵字最多計次', 1, 20);
  lifeInt(t.likedAccountBonus, '喜歡帳號加分', 0, 100);
  lifeInt(t.topicScoreStep, '主題分數倍率', 0, 100);
  lifeInt(t.topicScoreMin, '主題分數下限', -100, 0);
  lifeInt(t.topicScoreMax, '主題分數上限', 0, 100);
  if (t.topicScoreMin > t.topicScoreMax) throw new TypeError('主題分數下限不能高於上限');
  lifeInt(t.shareDesireBonusMax, '分享慾望最高加分', 0, 100);
  lifeInt(t.moodBonusMax, '心情最高加分', 0, 100);
  lifeInt(t.freshnessBonusMax, '新鮮度最高加分', 0, 100);
  lifeNumber(t.freshnessHalfLifeDays, '新鮮度半衰期（天）', 0.01, 365);
  lifeNumber(t.responseMoodLike, '喜歡時心情變化', -1, 1);
  lifeNumber(t.responseMoodDislike, '不喜歡時心情變化', -1, 1);
  lifeNumber(t.responseMoodIgnore, '忽略時心情變化', -1, 1);
  lifeNumber(t.responseTopicLike, '喜歡時主題分數變化', -10, 10);
  lifeNumber(t.responseTopicDislike, '不喜歡時主題分數變化', -10, 10);
  lifeNumber(t.responseTopicIgnore, '忽略時主題分數變化', -10, 10);
  for (const type of ['shortTerm', 'longTerm', 'diary']) {
    if (typeof settings.recall[type] !== 'boolean') throw new TypeError('記憶召回開關必須是布林值');
  }
  return settings;
}
const ENV_NAMES = new Set([
  ...CREDENTIAL_NAMES.map(([name]) => name),
  BUDGET_ENV_NAME,
  'MODEL_API_KEY', 'MODEL_PROVIDER', 'MODEL_NAME', 'MODEL_BASE_URL',
]);
const WAKE_GREETING = '我醒來囉，剛剛睡了一覺，現在沒事了。你還好嗎？';
const WAKE_PROBE_PROMPT = '請只回覆：我在。';
const PROACTIVE_FALLBACK = Object.freeze({
  reconnect: '好久沒看到你了，最近還好嗎？',
  share: '突然想到你，來跟你說聲嗨。',
});

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

const META_SUBPLATFORMS = ['facebook', 'instagram', 'threads'];
function safeLifeEventRef(rawId) {
  const rawRef = typeof rawId === 'string' ? rawId.trim() : '';
  return rawRef && !/[?#\s]/.test(rawRef) && !rawRef.includes('://') ? rawRef.slice(0, 200) : null;
}
function lifeEventSource(platform, rawId) {
  if (META_SUBPLATFORMS.includes(platform)) {
    const ref = safeLifeEventRef(rawId);
    return { platform: 'meta', ref: ref ? `${platform}:${ref}`.slice(0, 200) : null };
  }
  return {
    platform: ['youtube', 'x', 'meta'].includes(platform) ? platform : 'local',
    ref: safeLifeEventRef(rawId),
  };
}
function toDate(value, name) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new TypeError(`${name} must be a valid date`);
  return date;
}

function parseEnvValue(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed === 'string') return parsed;
  } catch {
    // Fall through to quote stripping.
  }
  return raw.replace(/^['"]|['"]$/g, '');
}

/**
 * Read only the known names from a local .env. Values stay in memory and
 * are never logged, returned to the browser, or written into state.json.
 */
export function readLocalEnvironment(path) {
  if (!existsSync(path)) return { values: {}, count: 0 };
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return { values: {}, count: 0 };
  }
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = /^([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/.exec(trimmed);
    if (!match) continue;
    const [, name, raw] = match;
    if (!ENV_NAMES.has(name)) continue;
    const value = parseEnvValue(raw);
    if (value !== '') values[name] = value;
  }
  return { values, count: Object.keys(values).length };
}

/**
 * Atomically update one or more known .env fields in a single read-modify-write
 * while preserving unrelated lines. The file is kept private (0600) on POSIX.
 * Values are never printed.
 */
export function writeLocalEnvironmentValues(path, entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new TypeError('at least one .env field is required');
  }
  const values = new Map();
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length !== 2) {
      throw new TypeError('.env entries must be [name, value] pairs');
    }
    const [name, value] = entry;
    if (!ENV_NAMES.has(name)) throw new TypeError(`unsupported .env field: ${name}`);
    if (typeof value !== 'string' || value.trim() === '') throw new TypeError('value is required');
    values.set(name, value);
  }
  const directory = dirname(path);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  let lines = [];
  if (existsSync(path)) {
    // Never fall back to an empty file when an existing .env cannot be read:
    // that would silently overwrite unrelated fields during a partial update.
    lines = readFileSync(path, 'utf8').replace(/\r\n/g, '\n').split('\n');
  }
  const replaced = new Set();
  const next = lines.map((line) => {
    const match = /^\s*([A-Z][A-Z0-9_]*)\s*=/.exec(line);
    if (match && values.has(match[1])) {
      replaced.add(match[1]);
      return `${match[1]}=${JSON.stringify(values.get(match[1]))}`;
    }
    return line;
  });
  for (const [name, value] of values) {
    if (replaced.has(name)) continue;
    if (next.length > 0 && next[next.length - 1] !== '') next.push('');
    next.push(`${name}=${JSON.stringify(value)}`);
  }
  const text = `${next.join('\n').replace(/\n*$/, '')}\n`;
  const temp = `${path}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  writeFileSync(temp, text, { mode: 0o600 });
  try { chmodSync(temp, 0o600); } catch { /* Windows best effort */ }
  renameSync(temp, path);
  try { chmodSync(path, 0o600); } catch { /* Windows best effort */ }
}
export function writeLocalEnvironmentValue(path, name, value) {
  writeLocalEnvironmentValues(path, [[name, value]]);
}
// Serialize same-process .env read-modify-write calls so a token refresh and
// a settings save cannot overwrite each other's fields. The queue keeps
// running after a failed write; each caller still receives its own error.
let localEnvironmentWriteQueue = Promise.resolve();
export function writeLocalEnvironmentValuesQueued(path, entries) {
  const run = localEnvironmentWriteQueue.then(() => writeLocalEnvironmentValues(path, entries));
  localEnvironmentWriteQueue = run.catch(() => {});
  return run;
}

function loadPersonaInput({ root, personaPath = null, examplePersonaPath = null }) {
  const localPath = personaPath ?? join(root, 'persona.local.json');
  const examplePath = examplePersonaPath ?? join(root, 'docs', 'persona', 'example.json');
  const candidates = [];
  if (existsSync(localPath)) candidates.push({ path: localPath, label: '你的 persona.local.json', local: true });
  if (existsSync(examplePath)) candidates.push({ path: examplePath, label: '官方範例 docs/persona/example.json', local: false });
  if (candidates.length === 0) return { persona: null, label: '未設定', warning: null };
  const warnings = [];
  for (const candidate of candidates) {
    try {
      const raw = JSON.parse(readFileSync(candidate.path, 'utf8'));
      const persona = validateHostPersona(raw);
      return {
        persona,
        label: candidate.label,
        warning: warnings.length > 0 ? warnings.join(' ') : null,
      };
    } catch {
      warnings.push(`${candidate.local ? 'persona.local.json' : '範例人設'} 無法使用，已忽略（檔案格式或欄位不正確）。`);
    }
  }
  return { persona: null, label: '讀取失敗', warning: warnings.join(' ') || '人設檔無法使用。' };
}

export function defaultStateDir({
  platform = process.platform, env = process.env, home = homedir(),
} = {}) {
  if (env.UCP_STATE_DIR) return resolve(env.UCP_STATE_DIR);
  if (platform === 'win32') {
    return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'UniversalCompanion');
  }
  if (platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'UniversalCompanion');
  }
  return join(env.XDG_DATA_HOME || join(home, '.local', 'share'), 'universal-companion');
}

function defaultHostState() {
  return {
    schema: HOST_STATE_SCHEMA,
    settings: {
      provider: 'local',
      model: DEFAULT_MODELS.local,
      baseUrl: null,
      allowCustomLocalEndpoint: false,
      timezone: null,
      timezoneSource: null,
      requests: { sleep: { enabled: true }, daily: { enabled: true } },
      writeMode: 'pending',
      proactiveFrequency: 'restraint',
      nickname: { ...NICKNAME_DEFAULTS },
      replyReview: { ...REPLY_REVIEW_DEFAULTS },
      taste: { ...TASTE_DEFAULTS },
      push: { ...PUSH_DEFAULTS },
      wellbeing: { ...WELLBEING_DEFAULTS },
      platforms: {
        ...PLATFORM_DEFAULTS,
        xWriteCostsUsd: { ...X_WRITE_COST_USD },
      },
      life: defaultLifeSettings(),
      budget: defaultBudgetSettings(),
    },
    usage: { days: {} },
    messages: [],
    diary: [],
    notes: [],
    dream: null,
    wellbeingEvents: [],
    sleep: {
      sleeping: false, since: null, reason: null, farewell: null, requestLine: null, lastProbeAt: null,
    },
    requests: null,
    proactive: { lastUserAt: null, lastProactiveAt: null, lastReason: null },
    lastShare: null,
    lifeEvents: { events: [], capExpanded: false },
    nextStep: { model: defaultNextStepState(), world: defaultNextStepState() },
    withdrawal: defaultWithdrawalState(),
    writeControl: defaultWriteControlState(),
    lifeLoop: null,
    lastPush: null,
    pendingMeta: {},
    pendingQuietHours: null,
    identityReminder: {
      firstLaunchShown: false, active: false, reason: null, lastShownAt: null,
      chatsSinceShown: 0, dismissedAt: null,
    },
    stats: { chats: 0, modelFailures: 0, sleeps: 0, wakes: 0, wakesLife: 0 },
    nextMessageId: 1,
  };
}
function cleanStringList(value, name, maxItems = 50) {
  if (!Array.isArray(value)) throw new TypeError(`${name} 必須是清單`);
  const cleaned = [];
  for (const entry of value) {
    if (typeof entry !== 'string') throw new TypeError(`${name} 的每一項都必須是文字`);
    const trimmed = entry.trim();
    if (trimmed === '') continue;
    if (trimmed.length > 120) throw new TypeError(`${name} 的項目太長`);
    if (!cleaned.includes(trimmed)) cleaned.push(trimmed);
    if (cleaned.length > maxItems) throw new TypeError(`${name} 最多 ${maxItems} 項`);
  }
  return cleaned;
}
function normalizeTaste(raw) {
  const base = { ...TASTE_DEFAULTS };
  if (!isPlainObject(raw)) return base;
  for (const key of Object.keys(TASTE_DEFAULTS)) {
    if (Array.isArray(raw[key])) {
      base[key] = raw[key].filter((entry) => typeof entry === 'string' && entry.trim() !== '')
        .map((entry) => entry.trim()).slice(0, 50);
    }
  }
  return base;
}
function normalizePush(raw) {
  const base = { ...PUSH_DEFAULTS };
  if (!isPlainObject(raw)) return base;
  base.browserNotification = raw.browserNotification === true;
  base.emailAddress = typeof raw.emailAddress === 'string' && raw.emailAddress.trim() !== ''
    ? raw.emailAddress.trim() : null;
  base.webhookUrl = typeof raw.webhookUrl === 'string' && raw.webhookUrl.trim() !== ''
    ? raw.webhookUrl.trim() : null;
  return base;
}
function normalizeNicknameSettings(raw) {
  const base = { ...NICKNAME_DEFAULTS };
  if (!isPlainObject(raw)) return base;
  const value = normalizeNickname(raw.value);
  base.value = value;
  base.reviewEnabled = raw.reviewEnabled !== false;
  base.lastReviewAt = safeIso(raw.lastReviewAt);
  if (Number.isInteger(raw.reviewIntervalDays)
      && raw.reviewIntervalDays >= NICKNAME_POLICY.reviewIntervalMinDays
      && raw.reviewIntervalDays <= NICKNAME_POLICY.reviewIntervalMaxDays) {
    base.reviewIntervalDays = raw.reviewIntervalDays;
  }
  return base;
}
function normalizeReplyReviewSettings(raw) {
  const base = { ...REPLY_REVIEW_DEFAULTS };
  if (!isPlainObject(raw)) return base;
  base.enabled = raw.enabled !== false;
  if (Number.isInteger(raw.timeoutMinutes)
      && raw.timeoutMinutes >= REPLY_REVIEW_POLICY.timeoutMinMinutes
      && raw.timeoutMinutes <= REPLY_REVIEW_POLICY.timeoutMaxMinutes) {
    base.timeoutMinutes = raw.timeoutMinutes;
  }
  return base;
}
function normalizePlatforms(raw, environment) {
  const base = { ...PLATFORM_DEFAULTS, xWriteCostsUsd: { ...X_WRITE_COST_USD } };
  const envBudget = Number(environment?.[BUDGET_ENV_NAME]);
  const envUsable = Number.isFinite(envBudget) && envBudget > 0;
  if (!isPlainObject(raw)) {
    if (envUsable) base.xDailyBudgetUsd = envBudget;
    return base;
  }
  if (typeof raw.xDailyBudgetUsd === 'number' && Number.isFinite(raw.xDailyBudgetUsd)
      && raw.xDailyBudgetUsd > 0) {
    base.xDailyBudgetUsd = raw.xDailyBudgetUsd;
  } else if (envUsable) {
    base.xDailyBudgetUsd = envBudget;
  }
  for (const key of ['youtubeKeywords', 'xTrackedAccounts', 'xKeywords']) {
    if (Array.isArray(raw[key])) {
      base[key] = raw[key].filter((entry) => typeof entry === 'string' && entry.trim() !== '')
        .map((entry) => entry.trim()).slice(0, 20);
    }
  }
  for (const key of ['facebookPageId', 'instagramAccountId', 'threadsAccountId']) {
    if (typeof raw[key] === 'string' && /^[0-9]{1,30}$/.test(raw[key])) base[key] = raw[key];
  }
  if (isPlainObject(raw.xWriteCostsUsd)) {
    for (const key of X_WRITE_COST_KEYS) {
      const value = raw.xWriteCostsUsd[key];
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0.001 && value <= 1000) {
        base.xWriteCostsUsd[key] = value;
      }
    }
  }
  return base;
}

function safeIso(value) {
  if (value === null || value === undefined) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
function normalizeProfileId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(value)) {
    throw new TypeError('profile id 必須是 1 到 32 位英數字、底線或連字號');
  }
  return value;
}

function normalizeHostState(raw, environment, defaults = {}) {
  const base = defaultHostState();
  const baseLife = defaultLifeSettings();
  if (isPlainObject(defaults.quietHours)
      && typeof defaults.quietHours.start === 'string'
      && typeof defaults.quietHours.end === 'string'
      && /^([01]\d|2[0-3]):[0-5]\d$/.test(defaults.quietHours.start)
      && /^([01]\d|2[0-3]):[0-5]\d$/.test(defaults.quietHours.end)
      && defaults.quietHours.start !== defaults.quietHours.end) {
    baseLife.proactive.quietStart = defaults.quietHours.start;
    baseLife.proactive.quietEnd = defaults.quietHours.end;
  }
  if (!isPlainObject(raw)) {
    base.settings.platforms = normalizePlatforms(null, environment);
    base.settings.life = baseLife;
    if (defaults.timezone) {
      base.settings.timezone = defaults.timezone;
      base.settings.timezoneSource = defaults.timezoneSource ?? 'detected';
    }
    return base;
  }
  if (raw.schema !== undefined && raw.schema !== HOST_STATE_SCHEMA) {
    throw new TypeError(`unsupported local host state schema: ${raw.schema}`);
  }
  const rawSettings = isPlainObject(raw.settings) ? raw.settings : {};
  const envProvider = environment.MODEL_PROVIDER && PROVIDERS.includes(environment.MODEL_PROVIDER)
    ? environment.MODEL_PROVIDER : null;
  const provider = PROVIDERS.includes(rawSettings.provider)
    ? rawSettings.provider : (envProvider ?? base.settings.provider);
  const model = typeof rawSettings.model === 'string' && rawSettings.model.trim() !== ''
    ? rawSettings.model.trim()
    : (environment.MODEL_NAME || DEFAULT_MODELS[provider]);
  const baseUrl = typeof rawSettings.baseUrl === 'string' && rawSettings.baseUrl.trim() !== ''
    ? rawSettings.baseUrl.trim()
    : (environment.MODEL_BASE_URL || null);
  const rawRequests = isPlainObject(rawSettings.requests) ? rawSettings.requests : {};
  const requests = {
    sleep: { enabled: rawRequests.sleep?.enabled !== false },
    daily: { enabled: rawRequests.daily?.enabled !== false },
  };
  const storedTimeZone = normalizeTimeZone(rawSettings.timezone);
  const fallbackTimeZone = normalizeTimeZone(defaults.timezone);
  const timezone = storedTimeZone ?? fallbackTimeZone;
  const storedSource = ['detected', 'user', 'browser', 'installer'].includes(rawSettings.timezoneSource)
    ? rawSettings.timezoneSource : null;
  const timezoneSource = timezone === null ? null
    : (storedTimeZone ? (storedSource ?? 'user') : (defaults.timezoneSource ?? 'detected'));
  base.settings = {
    provider,
    model,
    baseUrl,
    allowCustomLocalEndpoint: rawSettings.allowCustomLocalEndpoint === true,
    timezone,
    timezoneSource,
    requests,
    writeMode: rawSettings.writeMode === 'auto' ? 'auto' : 'pending',
    proactiveFrequency: PROACTIVE_FREQUENCIES.includes(rawSettings.proactiveFrequency)
      ? rawSettings.proactiveFrequency : 'restraint',
    nickname: normalizeNicknameSettings(rawSettings.nickname),
    replyReview: normalizeReplyReviewSettings(rawSettings.replyReview),
    taste: normalizeTaste(rawSettings.taste),
    push: normalizePush(rawSettings.push),
    wellbeing: (() => {
      const rawWellbeing = isPlainObject(rawSettings.wellbeing) ? rawSettings.wellbeing : {};
      return {
        region: normalizeWellbeingRegion(rawWellbeing.region) ?? WELLBEING_DEFAULTS.region,
        identityReminder: rawWellbeing.identityReminder !== false,
      };
    })(),
    platforms: normalizePlatforms(rawSettings.platforms, environment),
    budget: normalizeBudgetSettings(rawSettings.budget),
  };
  try {
    base.settings.life = normalizeLifeSettingsForLoad(rawSettings.life, baseLife, defaults.onLoadWarning);
  } catch {
    base.settings.life = baseLife;
    if (typeof defaults.onLoadWarning === 'function') defaults.onLoadWarning();
  }
  const safeStoredText = (text) => {
    if (text.startsWith(`${ERROR_LABELS.syncFailure}：`)) return `${ERROR_LABELS.syncFailure}（${errorCategoryTitle('other')}）。`;
    if (text.startsWith(`${ERROR_LABELS.readFailure}：`)) return `${ERROR_LABELS.readFailure}（${errorCategoryTitle('other')}）。`;
    if (text.startsWith(`${ERROR_LABELS.modelNotReady}：`)) {
      return `${ERROR_LABELS.modelNotReady}：${errorCategoryTitle('other')}：${errorCategoryAdvice('other')}`;
    }
    return text;
  };
  const errorMessageKinds = new Set(['setup', 'blocked']);
  const storedErrorRecord = (value, defaults) => normalizeErrorRecord(value, defaults);
  if (Array.isArray(raw.messages)) {
    base.messages = raw.messages.filter((message) => isPlainObject(message)
      && ['user', 'companion', 'system'].includes(message.role)
      && typeof message.text === 'string'
      && message.kind !== 'wellbeing-crisis-user').slice(-MAX_MESSAGES).map((message) => {
      const at = safeIso(message.at) ?? new Date(0).toISOString();
      const kind = typeof message.kind === 'string' ? message.kind : null;
      const hasErrorColumns = ['errorCategory', 'errorAt', 'errorPlatform', 'errorSurface']
        .some((key) => typeof message[key] === 'string' && message[key] !== '');
      let text = message.text;
      let errorRecord = null;
      if (hasErrorColumns) {
        errorRecord = storedErrorRecord(message, {
          at,
          platform: 'local',
          surface: ERROR_SURFACES.chatRecord,
        });
        text = '';
      } else if (errorMessageKinds.has(kind)) {
        errorRecord = createErrorRecord({
          category: text.startsWith('模型還沒準備好') ? 'config' : 'other',
          at,
          platform: 'local',
          surface: ERROR_SURFACES.chatRecord,
        });
        text = '';
      } else if (message.role === 'system') {
        // Only system notices are normalized; a user's own message must stay
        // exactly as typed even if it begins with a legacy error prefix.
        text = safeStoredText(text);
      }
      return {
        id: typeof message.id === 'string' ? message.id : `msg-${Math.random().toString(36).slice(2)}`,
        role: message.role,
        text,
        kind,
        at,
        ...(errorRecord ?? {}),
      };
    });
  }
  if (Array.isArray(raw.wellbeingEvents)) {
    base.wellbeingEvents = raw.wellbeingEvents.filter((event) => isPlainObject(event)
      && WELLBEING_LEVELS.includes(event.level)).slice(-MAX_WELLBEING_EVENTS).map((event) => ({
      level: event.level,
      at: safeIso(event.at) ?? new Date(0).toISOString(),
    }));
  }
  if (Array.isArray(raw.diary)) {
    base.diary = raw.diary.filter((entry) => isPlainObject(entry)).slice(-MAX_DIARY).map((entry) => {
      const text = typeof entry.text === 'string' ? entry.text : '';
      const hasErrorColumns = ['errorCategory', 'errorAt', 'errorPlatform', 'errorSurface']
        .some((key) => typeof entry[key] === 'string' && entry[key] !== '');
      const legacyFailure = /^(平台發文結果不明|平台發文失敗|平台同步失敗)/.test(text);
      if (hasErrorColumns || legacyFailure) {
        const legacyTitle = ['憑據錯誤', '權限不足', '額度用完', '網路問題', '其他問題']
          .find((title) => text.includes(title));
        const platformMatch = /^平台同步失敗（([^，）]+)[，）]/.exec(text);
        const record = normalizeErrorRecord(entry, {
          category: legacyTitle ?? 'other',
          at: safeIso(entry.errorAt ?? entry.at) ?? new Date(0).toISOString(),
          platform: platformMatch?.[1] ?? 'local',
          surface: ERROR_SURFACES.windowsill,
        });
        return { ...record };
      }
      if (typeof entry.text !== 'string') return null;
      return {
        at: safeIso(entry.at) ?? new Date(0).toISOString(),
        kind: typeof entry.kind === 'string' ? entry.kind : 'note',
        text: safeStoredText(entry.text),
      };
    }).filter(Boolean);
  }
  if (Array.isArray(raw.notes)) {
    base.notes = raw.notes.filter((entry) => isPlainObject(entry)
      && typeof entry.text === 'string' && entry.text.trim() !== '')
      .slice(-MAX_NOTES).map((entry) => ({
        at: safeIso(entry.at) ?? new Date(0).toISOString(),
        text: entry.text.trim().slice(0, 2000),
        kind: 'note',
      }));
  }
  if (isPlainObject(raw.dream) && typeof raw.dream.text === 'string') {
    base.dream = {
      at: safeIso(raw.dream.at),
      text: raw.dream.text,
      sourceDates: Array.isArray(raw.dream.sourceDates)
        ? raw.dream.sourceDates.filter((date) => typeof date === 'string').slice(0, 90) : [],
      sourceCount: Number.isInteger(raw.dream.sourceCount) && raw.dream.sourceCount >= 0
        ? raw.dream.sourceCount : 0,
      localOnly: true,
    };
  }
  if (isPlainObject(raw.sleep)) {
    base.sleep = {
      sleeping: raw.sleep.sleeping === true,
      since: safeIso(raw.sleep.since),
      reason: typeof raw.sleep.reason === 'string' ? raw.sleep.reason : null,
      farewell: typeof raw.sleep.farewell === 'string' ? raw.sleep.farewell : null,
      requestLine: typeof raw.sleep.requestLine === 'string' ? raw.sleep.requestLine : null,
      lastProbeAt: safeIso(raw.sleep.lastProbeAt),
    };
  }
  if (isPlainObject(raw.proactive)) {
    base.proactive = {
      lastUserAt: safeIso(raw.proactive.lastUserAt),
      lastProactiveAt: safeIso(raw.proactive.lastProactiveAt),
      lastReason: typeof raw.proactive.lastReason === 'string' ? raw.proactive.lastReason : null,
    };
  }
  if (isPlainObject(raw.lastShare)) {
    base.lastShare = {
      platform: typeof raw.lastShare.platform === 'string' ? raw.lastShare.platform : null,
      id: typeof raw.lastShare.id === 'string' ? raw.lastShare.id : null,
      title: typeof raw.lastShare.title === 'string' ? raw.lastShare.title : null,
      url: typeof raw.lastShare.url === 'string' ? raw.lastShare.url : null,
      at: safeIso(raw.lastShare.at),
    };
  }
  if (isPlainObject(raw.stats)) {
    for (const key of ['chats', 'modelFailures', 'sleeps', 'wakes', 'wakesLife']) {
      if (Number.isInteger(raw.stats[key]) && raw.stats[key] >= 0) base.stats[key] = raw.stats[key];
    }
  }
  if (Number.isInteger(raw.nextMessageId) && raw.nextMessageId > 0) {
    base.nextMessageId = raw.nextMessageId;
  }
  if (isPlainObject(raw.writeControl)) {
    try {
      base.writeControl = validateWriteControlState(raw.writeControl);
    } catch {
      base.writeControl = defaultWriteControlState();
    }
  }
  if (isPlainObject(raw.lifeLoop)) {
    const lifeLoop = { ...raw.lifeLoop };
    if (isPlainObject(lifeLoop.windowsill) && isPlainObject(lifeLoop.windowsill.days)) {
      const days = {};
      for (const [date, day] of Object.entries(lifeLoop.windowsill.days)) {
        if (!isPlainObject(day) || !Array.isArray(day.seen)) {
          days[date] = day;
          continue;
        }
        days[date] = {
          ...day,
          seen: day.seen.map((entry) => {
            if (!isPlainObject(entry)
                || (typeof entry.errorCategory !== 'string' && typeof entry.readError !== 'string')) {
              return entry;
            }
            const category = normalizeErrorCategoryLabel(entry.errorCategory ?? entry.readError);
            const at = safeIso(entry.errorAt ?? entry.readErrorAt ?? entry.at) ?? new Date(0).toISOString();
            const record = createErrorRecord({
              category,
              at,
              platform: entry.errorPlatform ?? entry.platform,
              surface: entry.errorSurface ?? entry.readErrorSurface ?? ERROR_SURFACES.windowsill,
            });
            const rest = { ...entry };
            delete rest.readError;
            delete rest.readErrorAt;
            delete rest.readErrorSurface;
            delete rest.readErrorPlatform;
            return { ...rest, ...record };
          }),
        };
      }
      lifeLoop.windowsill = { ...lifeLoop.windowsill, days };
    }
    base.lifeLoop = lifeLoop;
  }
  if (isPlainObject(raw.lastPush)) {
    base.lastPush = {
      at: safeIso(raw.lastPush.at),
      summary: typeof raw.lastPush.summary === 'string' ? raw.lastPush.summary : '',
      channel: raw.lastPush.channel === 'browser-notification' ? 'browser-notification' : 'local-page',
      browserNotification: raw.lastPush.browserNotification === true,
      kind: typeof raw.lastPush.kind === 'string' ? raw.lastPush.kind : null,
    };
  }
  if (isPlainObject(raw.pendingMeta)) {
    for (const [id, meta] of Object.entries(raw.pendingMeta)) {
      if (!/^write-[0-9a-f-]{1,64}$/i.test(id) || !isPlainObject(meta)) continue;
      base.pendingMeta[id] = {
        title: typeof meta.title === 'string' ? meta.title : null,
        url: typeof meta.url === 'string' ? meta.url : null,
        whyShare: typeof meta.whyShare === 'string' ? meta.whyShare : null,
        platform: typeof meta.platform === 'string' ? meta.platform : null,
        reviewRequired: meta.reviewRequired === true,
        ...(typeof meta.stickerId === 'string' ? { stickerId: meta.stickerId } : {}),
      };
    }
  }
  // A quiet-hours candidate applies only to the immediate next sentence, so
  // it never survives a restart; ignore any stored value.
  base.pendingQuietHours = null;
  if (isPlainObject(raw.identityReminder)) {
    base.identityReminder = {
      firstLaunchShown: raw.identityReminder.firstLaunchShown === true,
      active: raw.identityReminder.active === true,
      reason: typeof raw.identityReminder.reason === 'string' ? raw.identityReminder.reason : null,
      lastShownAt: safeIso(raw.identityReminder.lastShownAt),
      chatsSinceShown: Number.isInteger(raw.identityReminder.chatsSinceShown)
        && raw.identityReminder.chatsSinceShown >= 0
        ? raw.identityReminder.chatsSinceShown : 0,
      dismissedAt: safeIso(raw.identityReminder.dismissedAt),
    };
  }
  if (isPlainObject(raw.lifeEvents)) {
    base.lifeEvents = {
      events: normalizeStoredLifeEvents(raw.lifeEvents.events, null)
        .map((event) => ({ ...event, source: { ...event.source }, appraisal: { ...event.appraisal } })),
      capExpanded: raw.lifeEvents.capExpanded === true,
    };
  }
  base.withdrawal = normalizeWithdrawalState(raw.withdrawal);
  if (isPlainObject(raw.nextStep)) {
    base.nextStep = {
      model: normalizeNextStepState(raw.nextStep.model),
      world: normalizeNextStepState(raw.nextStep.world),
    };
  }
  base.requests = raw.requests ?? null;
  base.usage = normalizeUsageLedger(raw.usage);
  return base;
}

function extractModelText(provider, response) {
  const textFromParts = (parts) => {
    if (!Array.isArray(parts)) return '';
    return parts.map((part) => (typeof part === 'string' ? part : part?.text ?? '')).join('');
  };
  if (provider === 'openai') {
    if (typeof response?.output_text === 'string' && response.output_text.trim() !== '') {
      return response.output_text;
    }
    if (Array.isArray(response?.output)) {
      const text = response.output.flatMap((item) => {
        if (typeof item?.text === 'string') return [item.text];
        if (Array.isArray(item?.content)) return item.content.map((part) => part?.text ?? '');
        return [];
      }).join('');
      if (text.trim() !== '') return text;
    }
  }
  if (provider === 'anthropic') {
    const text = textFromParts(response?.content);
    if (text.trim() !== '') return text;
  }
  if (provider === 'gemini') {
    const text = textFromParts(response?.candidates?.[0]?.content?.parts);
    if (text.trim() !== '') return text;
  }
  if (provider === 'local') {
    const content = response?.choices?.[0]?.message?.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      const text = textFromParts(content);
      if (text.trim() !== '') return text;
    }
    if (typeof response?.choices?.[0]?.text === 'string') return response.choices[0].text;
    if (typeof response?.message?.content === 'string') return response.message.content;
  }
  if (typeof response?.choices?.[0]?.message?.content === 'string') {
    return response.choices[0].message.content;
  }
  if (typeof response?.output_text === 'string') return response.output_text;
  return '';
}

export class LocalCompanionHost {
  #now;
  #random;
  #fetchImpl;
  #stateStore;
  #timer = null;
  #timers;
  #initialized = false;
  #autoWakeOnChat;
  #wakeProbeMinIntervalMs;
  #proactiveIntervalMs;
  #allowTickNow;
  #reconnectAfterMs;
  #reconnectCooldownMs;
  #proactiveMinGapMs;
  #shareSilenceMs;
  #proactiveInFlight = null;
  #lifeInFlight = null;
  #profileWorkInFlight = 0;
  #lifeEvents = null;
  #lifeLoop;
  #baseStateDir;
  #profileId = 'default';
  #stickerDir;
  #profileOptions;
  #stateDir;
  #envPath;
  #envPathProvided;
  #personaInfo;
  #environment;
  #root;
  #recordPresentAtOpen;
  #recordIdentityAtOpen;
  #recordBroken = false;

  constructor({
    root = projectRoot,
    stateDir = defaultStateDir(),
    profileId = 'default',
    envPath = null,
    personaPath = null,
    examplePersonaPath = null,
    environment = null,
    now = () => new Date(),
    random = Math.random,
    fetchImpl = globalThis.fetch,
    timezone = undefined,
    detectTimeZone = detectSystemTimeZone,
    token = null,
    proactiveIntervalMs = 60_000,
    reconnectAfterMs = 24 * 60 * 60 * 1000,
    reconnectCooldownMs = 24 * 60 * 60 * 1000,
    proactiveMinGapMs = 6 * 60 * 60 * 1000,
    shareSilenceMs = 30 * 60 * 1000,
    wakeProbeMinIntervalMs = 60_000,
    requestChance = REQUEST_CHANCE,
    requestCooldownMs = REQUEST_COOLDOWN_MS,
    requestIgnoreAfterMs = REQUEST_IGNORE_AFTER_MS,
    autoWakeOnChat = false,
    allowTickNow = true,
    timers = {},
  } = {}) {
    if (typeof now !== 'function') throw new TypeError('now must be a function');
    if (typeof random !== 'function') throw new TypeError('random must be a function');
    if (typeof fetchImpl !== 'function') throw new TypeError('fetchImpl must be a function');
    if (typeof detectTimeZone !== 'function') throw new TypeError('detectTimeZone must be a function');
    this.#now = now;
    this.#root = resolve(root);
    this.#recordPresentAtOpen = hasWithdrawalRecord(this.#root);
    this.#recordIdentityAtOpen = withdrawalRecordIdentity(this.#root);
    this.#random = random;
    this.#fetchImpl = fetchImpl;
    const normalizedProfile = normalizeProfileId(profileId);
    this.#baseStateDir = resolve(stateDir);
    this.#profileId = normalizedProfile;
    this.#stateDir = normalizedProfile === 'default'
      ? this.#baseStateDir
      : join(this.#baseStateDir, 'profiles', normalizedProfile);
    this.#stickerDir = join(this.#stateDir, 'stickers');
    this.#profileOptions = {
      root, envPath, personaPath, examplePersonaPath, environment: environment ? { ...environment } : null,
      now, random, fetchImpl, timezone, detectTimeZone, proactiveIntervalMs, reconnectAfterMs,
      reconnectCooldownMs, proactiveMinGapMs, shareSilenceMs, wakeProbeMinIntervalMs,
      requestChance, requestCooldownMs, requestIgnoreAfterMs, autoWakeOnChat, allowTickNow, timers,
    };
    this.#envPath = envPath ?? join(root, '.env');
    this.#envPathProvided = envPath !== null;
    this.#environment = environment
      ? { ...environment }
      : readLocalEnvironment(this.#envPath).values;
    this.#personaInfo = loadPersonaInput({ root, personaPath, examplePersonaPath });
    this.token = token ?? randomBytes(24).toString('hex');
    this.#autoWakeOnChat = autoWakeOnChat;
    this.#wakeProbeMinIntervalMs = Math.max(0, wakeProbeMinIntervalMs);
    this.#proactiveIntervalMs = Math.max(0, proactiveIntervalMs);
    // Direct construction keeps the test hook that lets tickLife simulate a
    // different clock. The HTTP server disables it and ignores body.now.
    this.#allowTickNow = allowTickNow !== false;
    this.#reconnectAfterMs = reconnectAfterMs;
    this.#reconnectCooldownMs = reconnectCooldownMs;
    this.#proactiveMinGapMs = proactiveMinGapMs;
    this.#shareSilenceMs = shareSilenceMs;
    this.#timers = {
      setInterval: timers.setInterval ?? setInterval,
      clearInterval: timers.clearInterval ?? clearInterval,
    };

    const hostStateDir = join(this.#stateDir, 'host');
    this.#stateStore = new StateStore({ directory: hostStateDir, now });
    let loaded = null;
    try {
      loaded = this.#stateStore.load({ onCorrupt: 'quarantine' });
    } catch {
      loaded = null;
    }
    let seed = null;
    if (!loaded) {
      try {
        const rawSeed = JSON.parse(readFileSync(join(root, 'host-settings.json'), 'utf8'));
        if (isPlainObject(rawSeed)) seed = rawSeed;
      } catch { seed = null; }
    }
    let defaultTimeZone = null;
    let defaultTimeZoneSource = null;
    if (timezone === undefined) {
      const seedTimeZone = normalizeTimeZone(seed?.timezone);
      if (seedTimeZone) {
        defaultTimeZone = seedTimeZone;
        defaultTimeZoneSource = 'installer';
      } else {
        defaultTimeZone = normalizeTimeZone(detectTimeZone());
        defaultTimeZoneSource = defaultTimeZone ? 'detected' : null;
      }
    } else if (timezone !== null) {
      defaultTimeZone = normalizeTimeZone(timezone);
      if (defaultTimeZone === null) throw new TypeError('timezone must be a valid IANA timezone');
      defaultTimeZoneSource = 'user';
    }
    let lifeLoadWarning = false;
    this.state = normalizeHostState(loaded, this.#environment, {
      timezone: defaultTimeZone,
      timezoneSource: defaultTimeZoneSource,
      quietHours: seed?.quietHours,
      onLoadWarning: () => { lifeLoadWarning = true; },
    });
    this.state.settings.requests = {
      sleep: { enabled: this.state.settings.requests?.sleep?.enabled !== false },
      daily: { enabled: this.state.settings.requests?.daily?.enabled !== false },
    };
    if (this.state.withdrawal.recordIdentity
      && this.state.withdrawal.recordIdentity !== this.#recordIdentityAtOpen) {
      this.#recordBroken = true;
    } else if (!this.state.withdrawal.recordIdentity && this.#recordIdentityAtOpen) {
      this.state.withdrawal.recordIdentity = this.#recordIdentityAtOpen;
    }
    if (lifeLoadWarning) {
      this.#appendErrorDiary('other', { surface: ERROR_SURFACES.settings });
    }
    this.#pruneNotes(this.#now());
    this.persona = this.#personaInfo.persona;
    this.warning = this.#personaInfo.warning;
    this.modelError = null;
    this.modelErrorInfo = null;
    this.requestTracker = new RequestTracker({
      state: this.state.requests,
      random: this.#random,
      now: this.#now,
      chance: requestChance,
      cooldownMs: requestCooldownMs,
      ignoreAfterMs: requestIgnoreAfterMs,
      sleepLines: this.persona?.host?.sleepRequestLines?.length
        ? this.persona.host.sleepRequestLines : SLEEP_REQUEST_LINES,
      dailyLines: this.persona?.host?.dailyRequestLines?.length
        ? this.persona.host.dailyRequestLines : DAILY_REQUEST_LINES,
      onChange: () => { if (this.#initialized) this.save(); },
    });
    for (const scene of ['sleep', 'daily']) {
      this.requestTracker.setEnabled(scene, this.state.settings.requests[scene].enabled);
    }
    this.companion = this.#buildCompanion();
    this.#lifeLoop = this.#buildLifeLoop(this.state.lifeLoop);
    let storedLifeEvents = this.state.lifeEvents ?? { events: [], capExpanded: false };
    try {
      const lifeEventsPath = join(this.#stateDir, 'life-events.json');
      if (existsSync(lifeEventsPath)) {
        const parsed = JSON.parse(readFileSync(lifeEventsPath, 'utf8'));
        if (isPlainObject(parsed) && Array.isArray(parsed.events)) {
          // Merge file and state mirror by id so a crash between the two
          // writes never loses events; capExpanded never shrinks back.
          const byId = new Map();
          for (const event of [...(storedLifeEvents.events ?? []), ...parsed.events]) {
            if (isPlainObject(event) && typeof event.id === 'string') byId.set(event.id, event);
          }
          storedLifeEvents = {
            events: [...byId.values()],
            capExpanded: storedLifeEvents.capExpanded === true || parsed.capExpanded === true,
          };
        }
      }
    } catch { /* fall back to the state mirror */ }
    this.#lifeEvents = new LifeEventBook({
      profileId: this.#profileId,
      events: storedLifeEvents.events ?? [],
      capExpanded: storedLifeEvents.capExpanded === true,
    });
    if (this.state.settings.wellbeing.identityReminder
        && !this.state.identityReminder.firstLaunchShown) {
      this.state.identityReminder = {
        ...this.state.identityReminder,
        firstLaunchShown: true,
        active: true,
        reason: 'first-launch',
        lastShownAt: this.#now().toISOString(),
        chatsSinceShown: 0,
        dismissedAt: null,
      };
    }
    this.#initialized = true;
    this.save();
  }

  get envPath() { return this.#envPath; }
  get stateDir() { return this.#stateDir; }
  get baseStateDir() { return this.#baseStateDir; }
  get profileId() { return this.#profileId; }
  #assertShareRecordPresent() {
    const currentIdentity = withdrawalRecordIdentity(this.#root);
    if (this.#recordBroken || !this.#recordPresentAtOpen || !hasWithdrawalRecord(this.#root)
      || currentIdentity !== this.#recordIdentityAtOpen
      || (this.state.withdrawal.recordIdentity && currentIdentity !== this.state.withdrawal.recordIdentity)) {
      throw new Error('blocked: 資料缺失，分享未通過');
    }
  }
  beginProfileWork() {
    this.#profileWorkInFlight += 1;
    let released = false;
    return () => { if (!released) { released = true; this.#profileWorkInFlight -= 1; } };
  }
  async #withProfileWork(fn) {
    const release = this.beginProfileWork();
    try { return await fn(); } finally { release(); }
  }
  #pricingSnapshot(provider, model) {
    const budget = { ...(this.state.settings.budget ?? defaultBudgetSettings()) };
    return { settings: budget, ...pricingGateInputs(budget, provider, model) };
  }

  #platformCredentials() {
    const credentials = {};
    for (const [envName, key] of CREDENTIAL_NAMES) {
      if (this.#environment[envName]) credentials[key] = this.#environment[envName];
    }
    return credentials;
  }

  #modelConfig() {
    const settings = this.state.settings;
    if (!settings.provider) return { provider: null };
    return {
      provider: settings.provider,
      model: settings.model,
      baseUrl: settings.provider === 'local' ? (settings.baseUrl || null) : null,
      allowCustomLocalEndpoint: settings.provider === 'local'
        && Boolean(settings.allowCustomLocalEndpoint),
    };
  }

  #scheduleConfig() {
    const wake = this.state.settings.life.wake;
    return {
      windows: wake.windows.map((window) => ({ start: window.start, end: window.end })),
      skipChance: wake.skipChance,
      timezone: this.state.settings.timezone,
    };
  }

  #lifePolicies() {
    const life = this.state.settings.life;
    const minute = 60 * 1000;
    const hour = 60 * minute;
    const day = 24 * hour;
    return {
      timezone: this.state.settings.timezone,
      sharePolicy: {
        threshold: life.share.threshold,
        recordThreshold: life.share.recordThreshold,
        topicCooldownMs: life.share.topicCooldownDays * day,
      },
      wakePolicy: {
        windows: life.wake.windows.map((window) => ({ start: window.start, end: window.end })),
        skipChance: life.wake.skipChance,
        maxWakesPerWindow: life.wake.maxWakesPerWindow,
        maxWakesPerDay: life.wake.maxWakesPerDay,
        avoidTopOfHourMinutes: life.wake.avoidTopOfHourMinutes,
      },
      fetchLimits: life.fetch,
      appointmentPolicy: {
        maxPending: life.appointments.maxPending,
        minIntervalMs: life.appointments.minIntervalMinutes * minute,
      },
      writeLimits: {
        dailyPlatformPostLimit: life.writes.dailyPlatformPostLimit,
        dailyTotalPostLimit: life.writes.dailyTotalPostLimit,
      },
      tastePolicy: {
        baseScore: life.taste.baseScore,
        likedKeywordBonus: life.taste.likedKeywordBonus,
        likedKeywordMaxMatches: life.taste.likedKeywordMaxMatches,
        likedAccountBonus: life.taste.likedAccountBonus,
        topicScoreStep: life.taste.topicScoreStep,
        topicScoreMin: life.taste.topicScoreMin,
        topicScoreMax: life.taste.topicScoreMax,
        shareDesireBonusMax: life.taste.shareDesireBonusMax,
        moodBonusMax: life.taste.moodBonusMax,
        freshnessBonusMax: life.taste.freshnessBonusMax,
        freshnessHalfLifeDays: life.taste.freshnessHalfLifeDays,
        responseMoodDelta: {
          like: life.taste.responseMoodLike,
          dislike: life.taste.responseMoodDislike,
          ignore: life.taste.responseMoodIgnore,
        },
        responseTopicDelta: {
          like: life.taste.responseTopicLike,
          dislike: life.taste.responseTopicDislike,
          ignore: life.taste.responseTopicIgnore,
        },
      },
      memoryPolicy: {
        types: {
          shortTerm: {
            retentionDays: life.memory.shortTermRetentionDays,
            maxRecall: life.memory.shortTermMaxRecall,
          },
          longTerm: {
            retentionDays: null,
            maxEntries: life.memory.longTermMaxEntries,
            maxRecall: life.memory.longTermMaxRecall,
          },
          diary: {
            retentionDays: life.memory.diaryRetentionDays,
            maxRecall: life.memory.diaryMaxRecall,
          },
        },
        decay: {
          halfLifeDays: life.memory.decayHalfLifeDays,
          minWeight: life.memory.decayMinWeight,
          pinWeight: life.memory.pinWeight,
        },
      },
      proactivePolicy: {
        quietHours: { start: life.proactive.quietStart, end: life.proactive.quietEnd },
        dailyLimit: life.proactive.dailyLimit,
        minIntervalMs: life.proactive.minIntervalMinutes === null
          ? null : life.proactive.minIntervalMinutes * minute,
        cooldownMs: life.proactive.cooldownMinutes === null
          ? null : life.proactive.cooldownMinutes * minute,
        longSilenceMs: life.proactive.longSilenceHours * hour,
        ignoreAfterMs: life.proactive.ignoreAfterHours * hour,
      },
    };
  }

  async #handleXRefreshToken(token) {
    if (typeof token !== 'string' || token.trim() === '') {
      throw new TypeError('X refresh token must be a non-empty string');
    }
    const value = token.trim();
    this.#environment.X_REFRESH_TOKEN = value;
    if (this.#envPath && (this.#envPathProvided || existsSync(this.#envPath))) {
      await writeLocalEnvironmentValuesQueued(this.#envPath, [['X_REFRESH_TOKEN', value]]);
    }
  }

  #writePolicy() {
    return resolveWritePolicy({
      controlState: this.state.writeControl,
      config: { write: { enabled: true, mode: this.state.settings.writeMode } },
    });
  }

  // What the core adapters are allowed to do, derived from local settings and
  // whether the matching credential exists. Platforms without credentials
  // stay disabled, so no adapter is constructed and nothing is written.
  #platformConfig() {
    const credentials = this.#platformCredentials();
    const platforms = this.state.settings.platforms;
    const youtubeEnabled = Boolean(credentials.youtubeApiKey || credentials.youtubeAccessToken
      || (credentials.youtubeClientId && credentials.youtubeClientSecret && credentials.youtubeRefreshToken));
    const xBudget = Number(platforms.xDailyBudgetUsd) || 0;
    const xEnabled = xBudget > 0 && Boolean(credentials.xBearerToken
      || (credentials.xClientId && credentials.xClientSecret && credentials.xRefreshToken));
    const metaToken = (specific) => Boolean(credentials[specific] || credentials.metaAccessToken);
    const youtube = this.state.settings.life.fetch.youtube;
    return {
      youtube: {
        enabled: youtubeEnabled,
        dailyUnitLimit: youtube.dailyUnitLimit,
        dailySearchLimit: youtube.dailySearchLimit,
      },
      x: {
        enabled: xEnabled,
        dailyBudgetUsd: xBudget,
        ownedReadsOnly: false,
        writeCostsUsd: { ...X_WRITE_COST_USD, ...(platforms.xWriteCostsUsd ?? {}) },
      },
      meta: {
        facebookPage: metaToken('metaFacebookPageToken'),
        instagramProfessional: metaToken('metaInstagramAccessToken'),
        threads: metaToken('metaThreadsAccessToken'),
      },
    };
  }

  #buildCompanion() {
    const settings = this.state.settings;
    const credentials = this.#platformCredentials();
    if (settings.provider && settings.provider !== 'local' && this.#environment.MODEL_API_KEY) {
      credentials.modelApiKey = this.#environment.MODEL_API_KEY;
    }
    const policy = this.#writePolicy();
    const common = {
      config: {
        readOnly: !policy.enabled,
        allowWrite: policy.enabled,
        write: { enabled: policy.enabled, mode: settings.writeMode },
        ...this.#platformConfig(),
        schedule: this.#scheduleConfig(),
      },
      credentials,
      fetchImpl: this.#fetchImpl,
      now: this.#now,
      random: this.#random,
      stateDir: join(this.#stateDir, 'core'),
      persona: this.persona,
      onXRefreshToken: (token) => this.#handleXRefreshToken(token),
      beforeWriteDispatch: () => {
        if (normalizeWithdrawalState(this.state.withdrawal).active) {
          throw new Error('blocked: 目前無法送出草稿');
        }
        if (this.state.sleep.sleeping) {
          throw new Error('blocked: 角色正在睡覺，睡眠期間不送出草稿');
        }
      },
    };
    let companion;
    try {
      companion = createUniversalCompanion({ ...common, config: { ...common.config, model: this.#modelConfig() } });
      this.modelError = null;
      this.modelErrorInfo = null;
    } catch (error) {
      if (!settings.provider) throw error;
      const previous = this.modelErrorInfo;
      const nextInfo = safeErrorInfo(classifySafeError(error), { platform: settings.provider ?? 'model' });
      const sameError = previous
        && previous.errorAt
        && previous.category === nextInfo.category
        && previous.display === nextInfo.display
        && previous.platform === nextInfo.platform;
      const info = {
        ...nextInfo,
        errorAt: sameError ? previous.errorAt : this.#now().toISOString(),
      };
      this.modelErrorInfo = info;
      this.modelError = info.display;
      companion = createUniversalCompanion({ ...common, config: { ...common.config, model: { provider: null } } });
    }
    return companion;
  }

  #buildLifeLoop(restoreState = null, preferSettings = false) {
    const settings = this.state.settings;
    const loop = new LifeLoop({
      safetyGate: this.companion.safetyGate,
      now: this.#now,
      random: this.#random,
      writeMode: settings.writeMode,
      ...this.#lifePolicies(),
      onChange: () => { if (this.#initialized) this.save(); },
    });
    let restored = false;
    let restoreResult = null;
    if (restoreState) {
      try {
        restoreResult = loop.restore(restoreState);
        restored = true;
      } catch {
        restored = false;
      }
    }
    if (restoreState && !restored) {
      this.#appendErrorDiary('other', { surface: ERROR_SURFACES.settings });
    }
    if (restoreResult?.failed?.length) {
      this.#appendErrorDiary('other', { surface: ERROR_SURFACES.settings });
    }
    if (restoreResult?.droppedCrisis) {
      this.#appendErrorDiary('other', { surface: ERROR_SURFACES.settings });
    }
    if (restored && !preferSettings && !restoreResult?.failed?.length) {
      // The snapshot is authoritative for the life-loop state; mirror its
      // values back into host settings so both files agree after migration.
      settings.proactiveFrequency = loop.proactive.frequency;
      settings.writeMode = loop.writeMode;
      settings.taste = normalizeTaste(loop.taste.settings);
      const push = loop.pushSettings;
      settings.push = normalizePush({
        browserNotification: push.browserNotification,
        emailAddress: push.email?.address ?? settings.push.emailAddress ?? null,
        webhookUrl: push.webhook?.url ?? settings.push.webhookUrl ?? null,
      });
      settings.life.recall = {
        shortTerm: loop.memory.recallEnabled('shortTerm'),
        longTerm: loop.memory.recallEnabled('longTerm'),
        diary: loop.memory.recallEnabled('diary'),
      };
    }
    loop.proactive.setFrequency(settings.proactiveFrequency);
    loop.setWriteMode(settings.writeMode);
    loop.taste.update(settings.taste);
    const pushPatch = {
      browserNotification: settings.push.browserNotification,
      channel: settings.push.browserNotification ? 'browser-notification' : 'local-page',
      ...(settings.push.browserNotification ? { userConfirmed: true } : {}),
      email: { enabled: false, address: settings.push.emailAddress },
      webhook: { enabled: false, url: settings.push.webhookUrl },
    };
    loop.updatePushSettings(pushPatch);
    for (const type of ['shortTerm', 'longTerm', 'diary']) {
      loop.setRecallEnabled(type, settings.life.recall[type] === true);
    }
    return loop;
  }

  // Rebuild the core companion (after settings, credentials or write-control
  // changes) while keeping the life loop state across the swap.
  #reloadCompanion(lifeSnapshot = null, { preferSettings = false } = {}) {
    const snapshot = lifeSnapshot ?? this.#lifeLoop?.snapshot() ?? this.state.lifeLoop;
    this.companion = this.#buildCompanion();
    this.#lifeLoop = this.#buildLifeLoop(snapshot, preferSettings);
  }

  #appendMessage(role, text, kind = null, {
    at = null, errorRecord = null,
  } = {}) {
    // A proactive or otherwise interleaved companion message breaks the
    // immediate-next-sentence link, so drop any quiet-hours candidate.
    if (role === 'companion' && kind !== 'quiet-hours-proposal') {
      this.#clearQuietHoursCandidate();
    }
    const messageAt = at === null ? this.#now().toISOString() : toDate(at, 'at').toISOString();
    const message = {
      id: `msg-${this.state.nextMessageId}`,
      role,
      text,
      kind,
      at: messageAt,
      ...(errorRecord ?? {}),
    };
    this.state.nextMessageId += 1;
    this.state.messages.push(message);
    if (this.state.messages.length > MAX_MESSAGES) {
      this.state.messages.splice(0, this.state.messages.length - MAX_MESSAGES);
    }
    return message;
  }

  #appendErrorMessage(category, {
    kind = 'setup', at = null, platform = null, surface = ERROR_SURFACES.chatRecord,
  } = {}) {
    const messageAt = at === null ? this.#now() : toDate(at, 'at');
    const errorRecord = createErrorRecord({
      category,
      at: messageAt,
      platform: platform ?? this.state.settings.provider ?? 'local',
      surface,
    });
    return this.#appendMessage('system', '', kind, {
      at: messageAt,
      errorRecord,
    });
  }

  #clearQuietHoursCandidate() {
    this.state.pendingQuietHours = null;
  }
  #identityReminderView() {
    const reminder = this.state.identityReminder;
    const enabled = this.state.settings.wellbeing.identityReminder === true;
    return {
      enabled,
      text: AI_IDENTITY_REMINDER_TEXT,
      consequence: AI_IDENTITY_REMINDER_OFF_CONSEQUENCE,
      active: enabled && reminder.active === true,
      reason: reminder.reason,
      firstLaunchShown: reminder.firstLaunchShown === true,
      lastShownAt: reminder.lastShownAt,
      chatsSinceShown: reminder.chatsSinceShown,
      dismissedAt: reminder.dismissedAt,
      intervalMs: AI_IDENTITY_REMINDER_INTERVAL_MS,
      messageInterval: AI_IDENTITY_REMINDER_MESSAGE_INTERVAL,
    };
  }
  #activateIdentityReminder(reason, at) {
    if (this.state.settings.wellbeing.identityReminder !== true) return false;
    this.state.identityReminder = {
      ...this.state.identityReminder,
      firstLaunchShown: true,
      active: true,
      reason,
      lastShownAt: at.toISOString(),
      chatsSinceShown: 0,
      dismissedAt: null,
    };
    return true;
  }
  #noteIdentityReminder(text, at) {
    if (this.state.settings.wellbeing.identityReminder !== true) return;
    if (isIdentityQuestion(text)) {
      this.#activateIdentityReminder('identity-question', at);
      return;
    }
    if (isExclusivePromise(text)) {
      this.#activateIdentityReminder('exclusive-promise', at);
      return;
    }
    const reminder = this.state.identityReminder;
    if (reminder.active === true) {
      reminder.chatsSinceShown += 1;
      return;
    }
    reminder.chatsSinceShown += 1;
    if (reminder.chatsSinceShown >= AI_IDENTITY_REMINDER_MESSAGE_INTERVAL) {
      this.#activateIdentityReminder('message-count', at);
      return;
    }
    const baseline = reminder.dismissedAt ?? reminder.lastShownAt;
    if (baseline !== null) {
      const elapsed = at.getTime() - Date.parse(baseline);
      if (Number.isFinite(elapsed) && elapsed >= AI_IDENTITY_REMINDER_INTERVAL_MS) {
        this.#activateIdentityReminder('time', at);
      }
    }
  }
  dismissIdentityReminder({ now = this.#now() } = {}) {
    const at = toDate(now, 'now');
    this.state.identityReminder = {
      ...this.state.identityReminder,
      active: false,
      reason: null,
      chatsSinceShown: 0,
      dismissedAt: at.toISOString(),
    };
    this.save();
    return { message: '已收起 AI 身分提醒。', state: this.snapshot() };
  }
  #handleCrisisChat(_text, at, platform) {
    this.#clearQuietHoursCandidate();
    this.requestTracker.clearPending({ now: at });
    if (this.state.sleep.requestLine) this.state.sleep.requestLine = null;
    // Never persist the crisis message itself: only the level and time are
    // recorded, so no local file or snapshot can echo the original wording.
    this.state.wellbeingEvents.push({ level: 'crisis', at: at.toISOString() });
    if (this.state.wellbeingEvents.length > MAX_WELLBEING_EVENTS) {
      this.state.wellbeingEvents.splice(0, this.state.wellbeingEvents.length - MAX_WELLBEING_EVENTS);
    }
    this.state.proactive.lastUserAt = at.toISOString();
    this.state.stats.chats += 1;
    const region = this.state.settings.wellbeing.region;
    const resources = getWellbeingResources(region);
    const locale = wellbeingLocaleForRegion(resources.region);
    const support = formatCrisisSupport(resources.region, locale);
    this.#appendMessage('system', support, 'wellbeing-crisis', { at });
    this.save();
    return {
      crisis: true,
      noticeKind: 'info',
      notice: null,
      wellbeing: {
        level: 'crisis',
        region: resources.region,
        locale,
        label: resources.label,
        resources: resources.lines.map((line) => ({ name: line.name, number: line.number })),
      },
      state: this.snapshot(),
    };
  }

  // Elevated support is fixed local text, never generated by the model. It
  // is attached on every chat branch (SafetyGate block, sleeping, quiet
  // candidate, model setup, model blocked/failure, and normal reply) exactly
  // once so the resources and the wellbeing event do not depend on a model
  // response. Only the level and time are recorded; the original wording is
  // never stored here. Crisis keeps its own early-return path above and does
  // not use this helper. Keep the event trim in sync with the crisis path so
  // the bounded wellbeing history stays consistent across both levels.
  #appendElevatedSupport(at) {
    const resources = getWellbeingResources(this.state.settings.wellbeing.region);
    const locale = wellbeingLocaleForRegion(resources.region);
    const support = formatElevatedSupport(resources.region, locale);
    this.state.wellbeingEvents.push({ level: 'elevated', at: at.toISOString() });
    if (this.state.wellbeingEvents.length > MAX_WELLBEING_EVENTS) {
      this.state.wellbeingEvents.splice(0, this.state.wellbeingEvents.length - MAX_WELLBEING_EVENTS);
    }
    this.#appendMessage('system', support, 'wellbeing-elevated', { at });
    return {
      level: 'elevated',
      region: resources.region,
      locale,
      label: resources.label,
      resources: resources.lines.map((line) => ({ name: line.name, number: line.number })),
    };
  }

  #hasModel() {
    const settings = this.state.settings ?? {};
    if (settings.provider === 'local') return Boolean(settings.baseUrl);
    if (!settings.provider || settings.provider === 'trial') return false;
    return Boolean(this.#environment.MODEL_API_KEY);
  }
  #recordLifeEvent(input, at = this.#now()) {
    try {
      if (!this.#lifeEvents) return null;
      const hasModel = this.#hasModel();
      const produced = input.appraisal ? null : ruleAppraisal(input.kind, { hasModel });
      return this.#lifeEvents.add(
        {
          ...input,
          appraisal: input.appraisal ?? produced?.appraisal,
          mood_delta: input.mood_delta ?? produced?.mood_delta ?? 0,
          open_thread: input.open_thread ?? produced?.open_thread ?? null,
          occurred_at: at,
        },
        { hasModel, now: at },
      );
    } catch { return null; }
  }
  #appraiseContentEvent(decision, { shared = false } = {}) {
    try {
      if (!this.#lifeEvents || !decision) return;
      const produced = appraisalFromScore(decision.score, {
        shared,
      });
      if (!produced) return;
      const source = lifeEventSource(decision.platform, decision.id);
      this.#lifeEvents.updateAppraisal('content_seen', source.platform, source.ref, produced);
    } catch { /* appraisal must never block the life loop */ }
  }
  nextStepView(tier, now = this.#now()) {
    const state = normalizeNextStepState(this.state.nextStep?.[tier]);
    const presentation = nextStepPresentation(state, now);
    return {
      tier, presentation,
      inviteLine: presentation === 'invite'
        ? pickTrialLine(guidanceCategoryForTier(tier), { seed: Math.floor(now.getTime() / (7 * 24 * 60 * 60 * 1000)) }) : null,
      dismissals: state.dismissals,
    };
  }
  dismissNextStepCard(tier, now = this.#now()) {
    if (!['model', 'world'].includes(tier)) throw new TypeError('unknown next-step tier');
    if (this.nextStepView(tier, now).presentation !== 'card') return { nextStep: this.nextStepView(tier, now), state: this.snapshot() };
    this.state.nextStep[tier] = dismissNextStep(this.state.nextStep[tier], now);
    this.save();
    return { nextStep: this.nextStepView(tier, now), state: this.snapshot() };
  }
  answerNextStepInvite(tier, accepted, now = this.#now()) {
    if (!['model', 'world'].includes(tier)) throw new TypeError('unknown next-step tier');
    if (this.nextStepView(tier, now).presentation !== 'invite') return { nextStep: this.nextStepView(tier, now), state: this.snapshot() };
    this.state.nextStep[tier] = accepted === true
      ? acceptNextStepInvite(this.state.nextStep[tier])
      : declineNextStepInvite(this.state.nextStep[tier], now);
    this.save();
    return { nextStep: this.nextStepView(tier, now), state: this.snapshot() };
  }
  completeNextStepCard(tier) {
    if (!['model', 'world'].includes(tier)) throw new TypeError('unknown next-step tier');
    this.state.nextStep[tier] = completeNextStep();
    this.save();
    return { nextStep: this.nextStepView(tier), state: this.snapshot() };
  }
  #appendDiary(kind, text) {
    this.state.diary.push({ at: this.#now().toISOString(), kind, text });
    if (kind === 'life-diary') this.#recordLifeEvent({
      kind: 'diary', source: { platform: 'local', ref: null },
      summary: '寫了一篇日記，把今天收好。',
    });
    if (this.state.diary.length > MAX_DIARY) {
      this.state.diary.splice(0, this.state.diary.length - MAX_DIARY);
    }
  }
  #appendErrorDiary(category, {
    at = null, platform = null, surface = ERROR_SURFACES.windowsill,
  } = {}) {
    const record = createErrorRecord({
      category,
      at: at ?? this.#now(),
      platform: platform ?? 'local',
      surface,
    });
    this.state.diary.push({ ...record });
    if (this.state.diary.length > MAX_DIARY) {
      this.state.diary.splice(0, this.state.diary.length - MAX_DIARY);
    }
  }

  #safeMessage(text, fallback = '操作未完成。') {
    try {
      return this.companion.safetyGate.assertSafeText(String(text).slice(0, 500));
    } catch {
      return fallback;
    }
  }

  errorMessage(error) {
    return safeErrorInfo(classifySafeError(error)).display;
  }

  save() {
    if (!this.#stateStore) return false;
    this.state.requests = this.requestTracker.snapshot();
    try {
      if (this.#lifeLoop) this.state.lifeLoop = this.#lifeLoop.snapshot();
      if (this.#lifeEvents) this.state.lifeEvents = this.#lifeEvents.snapshot();
    } catch { /* keep the last valid life snapshot */ }
    // Keep the candidate in memory for the immediate next sentence only; the
    // state file never persists it.
    this.#stateStore.save({ ...this.state, pendingQuietHours: null });
    try {
      if (this.#lifeEvents) {
        mkdirSync(this.#stateDir, { recursive: true, mode: 0o700 });
        try { chmodSync(this.#stateDir, 0o700); } catch { /* best effort */ }
        const lifeEventsPath = join(this.#stateDir, 'life-events.json');
        const tmpPath = `${lifeEventsPath}.${randomBytes(6).toString('hex')}.tmp`;
        const fd = openSync(tmpPath, 'w', 0o600);
        try {
          writeFileSync(fd, `${JSON.stringify(this.#lifeEvents.snapshot(), null, 2)}\n`, 'utf8');
          fsyncSync(fd);
        } finally { closeSync(fd); }
        renameSync(tmpPath, lifeEventsPath);
        try { chmodSync(lifeEventsPath, 0o600); } catch { /* best effort */ }
      }
    } catch { /* state mirror remains as fallback */ }
    try { this.companion?.saveState?.(); } catch { /* core state is saved on its own mutations */ }
    return true;
  }

  #enterSleep(reason, now) {
    if (this.state.sleep.sleeping) return null;
    // Budget sleep always uses the fixed line verbatim, never a persona
    // override, so the hard brake cannot be disguised or softened.
    const farewell = reason === 'budget'
      ? DEFAULT_SLEEP_FAREWELL
      : this.#safeMessage(
        this.persona?.host?.sleepFarewell || DEFAULT_SLEEP_FAREWELL,
        DEFAULT_SLEEP_FAREWELL,
      );
    this.state.sleep = {
      sleeping: true,
      since: now.toISOString(),
      reason,
      farewell,
      requestLine: null,
      lastProbeAt: null,
    };
    this.#appendMessage('companion', farewell, 'sleep-farewell');
    // Confirmed scope: the sleep-scene request belongs only to quota
    // exhaustion. Unreachable/unavailable model failures still put the
    // companion to sleep with the same farewell, but never ask for a treat.
    const request = reason === 'quota' ? this.requestTracker.maybeTrigger('sleep', { now }) : null;
    if (request) {
      this.state.sleep.requestLine = request.line;
      this.#appendMessage('companion', request.line, 'sleep-request');
    }
    this.#appendDiary('sleep', request ? `${farewell} / ${request.line}` : farewell);
    this.#recordLifeEvent({ kind: 'system', source: { platform: 'local', ref: null }, summary: '去睡覺了。' }, now);
    try {
      if (this.#lifeLoop) {
        this.#lifeLoop.setSleepState({ sleeping: true, quotaExhausted: reason === 'quota' });
      }
    } catch { /* sleep state sync is best effort */ }
    try { if (this.#lifeLoop) this.#writeBedtimeDiary(now, '模型休息前寫下今天'); } catch { /* diary best effort */ }
    try {
      this.state.dream = this.#buildDreamSummary(now);
    } catch { /* dream summary is best effort and never blocks sleep */ }
    this.state.stats.sleeps += 1;
    if (reason !== 'budget') this.state.stats.modelFailures += 1;
    this.save();
    return { farewell, request };
  }

  async #tryWake({ now = this.#now(), force = false } = {}) {
    if (!this.state.sleep.sleeping) return { woke: false, alreadyAwake: true };
    const at = toDate(now, 'now');
    const platform = this.state.settings.provider ?? 'model';
    // Budget state always comes from the host clock, never from a caller's
    // date. Local models are free, so a budget sleep does not block them.
    if (this.#budgetActionLevel().level === 'sleep') {
      if (!this.companion.model) {
        const message = '模型預算已用完，角色還在睡覺；目前也沒有可用的模型。';
        return {
          woke: false, message, noticeKind: 'info', notice: message,
        };
      }
      const message = '模型預算已用完，角色還在睡覺。';
      return {
        woke: false, message, noticeKind: 'info', notice: message,
      };
    }
    if (!this.companion.model) {
      const notice = errorNotice(this.modelErrorInfo?.category ?? 'config', {
        prefixKey: 'wakeNoModel',
        platform,
        surface: ERROR_SURFACES.wake,
        at,
      });
      return { woke: false, message: notice.notice, ...notice };
    }
    if (!force && this.state.sleep.lastProbeAt) {
      const elapsed = at.getTime() - Date.parse(this.state.sleep.lastProbeAt);
      if (elapsed < this.#wakeProbeMinIntervalMs) {
        const message = '角色正在睡覺，現在沒有回覆。';
        return {
          woke: false, message, noticeKind: 'info', notice: message,
        };
      }
    }
    const sleepState = this.state.sleep;
    const sleepSince = sleepState.since;
    const sleepReason = sleepState.reason;
    const probeInterrupted = () => {
      if (!this.state.sleep.sleeping) {
        this.save();
        return { woke: false, alreadyAwake: true };
      }
      if (this.state.sleep !== sleepState || this.state.sleep.since !== sleepSince
          || this.state.sleep.reason !== sleepReason) {
        this.save();
        const message = '睡眠狀態在探測期間已改變，這次不叫醒。';
        return {
          woke: false, message, noticeKind: 'info', notice: message,
        };
      }
      return null;
    };
    const probePricing = this.#pricingSnapshot(this.companion.model.provider, this.companion.model.model);
    const probeGate = gateMoneyCall({
      settings: probePricing.settings,
      provider: this.companion.model.provider,
      model: this.companion.model.model,
      catalog: probePricing.catalog, fxRates: probePricing.fxRates,
    });
    if (!probeGate.allowed) {
      return {
        woke: false, message: probeGate.message, noticeKind: 'info', notice: probeGate.message,
        pricingGate: { reason: probeGate.reason, actions: probeGate.actions },
      };
    }
    this.state.sleep.lastProbeAt = at.toISOString();
    try {
      const probeProvider = this.companion.model.provider;
      const response = await this.companion.model.generate(WAKE_PROBE_PROMPT);
      const probeText = extractModelText(probeProvider, response);
      this.#recordModelUsage({
        provider: probeProvider,
        model: this.companion.model.model,
        prompt: WAKE_PROBE_PROMPT,
        reply: probeText,
        response,
        pricing: probePricing,
      });
      const interrupted = probeInterrupted();
      if (interrupted) return interrupted;
      if (this.#budgetActionLevel().level === 'sleep') {
        // The probe usage was just recorded and may have crossed 100%.
        // Persist before returning so a restart sees the same counted total.
        this.save();
        const message = '模型預算已用完，角色還在睡覺。';
        return {
          woke: false, message, noticeKind: 'info', notice: message,
        };
      }
      const text = probeText.trim();
      if (!text) throw new Error('model probe returned no text');
    } catch (error) {
      const interrupted = probeInterrupted();
      if (interrupted) return interrupted;
      this.save();
      const notice = errorNotice(classifySafeError(error), {
        prefixKey: 'wakeProbeFailed',
        platform,
        surface: ERROR_SURFACES.wake,
        at,
      });
      return { woke: false, message: notice.notice, ...notice };
    }
    this.state.sleep = {
      sleeping: false, since: null, reason: null, farewell: null, requestLine: null, lastProbeAt: null,
    };
    if (this.state.dream?.text) {
      this.#appendMessage('system', this.state.dream.text, 'dream-summary', { at });
    }
    this.#appendMessage('companion', WAKE_GREETING, 'wake-greeting');
    this.#appendDiary('wake', WAKE_GREETING);
    this.#recordLifeEvent({ kind: 'system', source: { platform: 'local', ref: null }, summary: '醒來了。' });
    try { this.#lifeLoop?.setSleepState({ sleeping: false }); } catch { /* best effort */ }
    this.state.stats.wakes += 1;
    this.save();
    const message = '角色醒了。';
    return {
      woke: true, message, noticeKind: 'info', notice: message,
    };
  }

  #buildDreamSummary(now) {
    const retentionDays = this.state.settings.life.memory.diaryRetentionDays;
    const timezone = this.state.settings.timezone ?? null;
    const entries = [];
    for (const entry of this.state.diary) {
      if (!entry || typeof entry.text !== 'string') continue;
      if (entry.errorCategory || ['sleep', 'wake', 'dream-summary'].includes(entry.kind)) continue;
      const at = new Date(entry.at);
      if (Number.isNaN(at.getTime())) continue;
      entries.push({ at, date: localDateKey(at, timezone), text: entry.text });
    }
    for (const note of this.state.notes) {
      if (!note || typeof note.text !== 'string') continue;
      const at = new Date(note.at);
      if (Number.isNaN(at.getTime())) continue;
      entries.push({ at, date: localDateKey(at, timezone), text: note.text });
    }
    const summary = buildDreamSummary({
      entries,
      at: now,
      retentionDays,
      maxSourceEntries: DREAM_POLICY.maxSourceEntries,
      maxSnippetChars: DREAM_POLICY.maxSnippetChars,
    });
    return {
      at: now.toISOString(),
      text: summary.text,
      sourceDates: [...summary.sourceDates],
      sourceCount: summary.sourceCount,
      localOnly: true,
    };
  }

  #personaPrompt() {
    const persona = this.persona;
    if (!persona) {
      return '你是一個陪伴使用者的角色。請用自然、簡短、繁體中文回覆，不要假裝知道沒發生的事。';
    }
    const parts = [`你是「${persona.name}」。`];
    if (persona.personality?.description) parts.push(`個性：${persona.personality.description}`);
    if (persona.personality?.traits?.length) parts.push(`特質：${persona.personality.traits.join('、')}`);
    if (persona.speakingStyle?.tone) parts.push(`說話語氣：${persona.speakingStyle.tone}`);
    if (persona.boundaries?.avoidTopics?.length) parts.push(`避免話題：${persona.boundaries.avoidTopics.join('、')}`);
    if (this.state.settings.nickname?.value) {
      parts.push(`使用者希望你這樣稱呼他：「${this.state.settings.nickname.value}」。`);
    }
    parts.push('你在使用者的電腦上透過本機私人通道聊天。請用自然、簡短、繁體中文回覆，不要說自己是 AI 模型，不要假裝知道沒發生的事，也不要編造事實。');
    return parts.join('\n');
  }

  #recentPrompt({ limit = 12, maxChars = null } = {}) {
    const lines = [];
    for (const message of this.state.messages.slice(-limit)) {
      if (message.role === 'system') continue;
      if (message.kind === 'wellbeing-crisis-user') continue;
      if (message.kind === 'wellbeing-elevated-user') continue;
      try {
        this.companion.safetyGate.assertSafeText(message.text);
      } catch {
        continue;
      }
      const text = maxChars ? message.text.slice(0, maxChars) : message.text;
      lines.push(`${message.role === 'user' ? '使用者' : '角色'}：${text}`);
    }
    return lines.join('\n');
  }

  #recallPrompt({ limit = 10, maxChars = 200 } = {}) {
    try {
      const recalled = this.#lifeLoop.recall();
      const lines = [];
      for (const type of ['shortTerm', 'longTerm', 'diary']) {
        for (const entry of recalled[type] ?? []) {
          if (lines.length >= limit) break;
          try {
            const safe = this.companion.safetyGate.assertSafeText(String(entry.text).slice(0, maxChars));
            if (safe.trim() !== '') lines.push(`- ${safe.trim()}`);
          } catch { /* skip unsafe recalled text */ }
        }
        if (lines.length >= limit) break;
      }
      if (lines.length === 0) return '';
      return `以下是記得的片段（只在相關時使用，不要逐字念出）：\n${lines.join('\n')}`;
    } catch {
      return '';
    }
  }

  #budgetState(at = null) {
    const when = at === null ? this.#now() : toDate(at, 'now');
    return evaluateBudget({
      settings: this.state.settings.budget,
      usage: this.state.usage,
      now: when,
      timezone: this.state.settings.timezone ?? null,
    });
  }
  #isLocalProvider() {
    const provider = this.state.settings.provider ?? this.companion.model?.provider ?? 'local';
    return provider === 'local';
  }
  // The brake only applies to cloud providers. Local calls are free and never
  // count toward the brake, so a cloud-budget sleep or compact state must not
  // block or shrink a local model. Dashboard totals still report cloud usage.
  #budgetActionLevel(at = null) {
    const state = this.#budgetState(at);
    return this.#isLocalProvider() ? { ...state, level: 'normal' } : state;
  }

  #recordModelUsage({
    provider, model, prompt, reply, response, at = null, pricing = null,
  }) {
    try {
      // Accounting always uses the host clock so a caller-supplied date cannot
      // write future ledger entries or shift the day boundary.
      const when = toDate(this.#now(), 'now');
      const dateKey = localDateKey(when, this.state.settings.timezone ?? null);
      recordModelUsage(this.state.usage, {
        dateKey,
        provider,
        model,
        promptTokens: estimateTokens(prompt),
        replyTokens: estimateTokens(reply),
        actualUsage: extractModelUsage(provider, response),
        pricing: pricing ?? this.#pricingSnapshot(provider, model),
        at: when,
      });
      pruneUsageLedger(this.state.usage, dateKey, BUDGET_RETENTION_DAYS);
    } catch {
      // Usage accounting must never block a reply. Record one safe local
      // error record (four fixed columns, no raw error body) and keep going.
      try {
        this.#appendErrorDiary('other', {
          at: this.#now(),
          platform: provider ?? 'model',
          surface: ERROR_SURFACES.chatRecord,
        });
      } catch { /* error record is best effort and must not affect the reply */ }
    }
  }

  async #generateReply({ elevated = false, compact = false, at = null, pricing = null } = {}) {
    if (!this.companion.model) {
      return {
        ok: false,
        setup: true,
        category: this.modelErrorInfo?.category ?? 'config',
        prefixKey: 'modelNotReady',
      };
    }
    const recentOptions = compact
      ? { limit: BUDGET_COMPACT.recentMessages, maxChars: BUDGET_COMPACT.recentMaxChars }
      : {};
    const recallOptions = compact
      ? { limit: BUDGET_COMPACT.recallLines, maxChars: BUDGET_COMPACT.recentMaxChars }
      : {};
    const recall = this.#recallPrompt(recallOptions);
    const supportContext = elevated
      ? '\n\n使用者表達了需要支持的感受，請用自然、簡短、支持但不說教的方式回覆，不要重述或猜測原句。'
      : '';
    const compactContext = compact
      ? '\n\n目前用量進入精簡模式，請用更短的方式回覆（約 60 字內）。'
      : '';
    const prompt = `${this.#personaPrompt()}${recall ? `\n\n${recall}` : ''}\n\n以下是最近的對話：\n${this.#recentPrompt(recentOptions)}${supportContext}${compactContext}\n\n請只輸出你要對使用者說的下一個回覆。${elevated || compact ? '' : lifeEventPromptHint()}`;
    try {
      const requestOptions = compact ? { maxOutputTokens: BUDGET_COMPACT.maxOutputTokens } : {};
      const provider = this.companion.model.provider;
      const response = await this.companion.model.generate(prompt, requestOptions);
      const rawText = extractModelText(provider, response);
      this.#recordModelUsage({
        provider,
        model: this.companion.model.model,
        prompt,
        reply: rawText,
        response,
        at,
        pricing: pricing ?? this.#pricingSnapshot(provider, this.companion.model.model),
      });
      const extracted = extractLifeEventMeta(rawText);
      const text = extracted.text;
      if (!text) throw new Error('model returned no text');
      this.companion.safetyGate.assertSafeText(text);
      let lifeMeta = elevated ? null : extracted.meta;
      if (lifeMeta) {
        // Model-written summaries pass the same gates as any stored text;
        // anything unsafe or crisis-adjacent drops the metadata, not the reply.
        const fields = [lifeMeta.summary, lifeMeta.appraisal.reason, lifeMeta.open_thread]
          .filter(Boolean);
        const unsafe = fields.some((field) => {
          if (assessUserWellbeing(field).level !== 'none') return true;
          try { this.companion.safetyGate.assertSafeText(field); return false; } catch { return true; }
        });
        if (unsafe) lifeMeta = null;
      }
      return { ok: true, text, lifeMeta };
    } catch (error) {
      if (/possible secret|blocked:/.test(String(error?.message ?? '')) && !error?.status) {
        return {
          ok: false,
          blocked: true,
          category: 'other',
          prefixKey: 'modelBlocked',
        };
      }
      return {
        ok: false,
        failure: classifyModelFailure(error),
        category: classifySafeError(error),
        error,
      };
    }
  }

  async #handleQuietHoursChat(text, at) {
    const current = {
      start: this.state.settings.life.proactive.quietStart,
      end: this.state.settings.life.proactive.quietEnd,
    };
    const pending = this.state.pendingQuietHours;
    if (pending) {
      const reply = parseQuietHoursReply(text);
      if (reply === 'agree') {
        const { start, end } = pending;
        await this.updateSettings(
          { life: { proactive: { quietStart: start, quietEnd: end } } },
          { now: at },
        );
        this.state.pendingQuietHours = null;
        const line = quietHoursUpdatedMessage(start, end);
        this.#appendMessage('companion', line, 'quiet-hours-updated');
        return { notice: line };
      }
      // A candidate is only valid for the immediate next sentence. Any other
      // reply drops it; a new fixed pattern below can still write directly.
      this.state.pendingQuietHours = null;
      if (reply === 'deny') {
        const line = quietHoursKeptMessage(current.start, current.end);
        this.#appendMessage('companion', line, 'quiet-hours-kept');
        return { notice: line };
      }
      if (reply === 'clarify') {
        const line = quietHoursPendingClarificationMessage();
        this.#appendMessage('companion', line, 'quiet-hours-clarify');
        return { notice: line };
      }
    }
    const request = parseQuietHoursRequest(text, current);
    if (request.status === 'clear') {
      if (request.start === current.start && request.end === current.end) {
        this.state.pendingQuietHours = null;
        const line = `現在安靜時段已經是${formatQuietHoursRange(current.start, current.end)}，不用改。`;
        this.#appendMessage('companion', line, 'quiet-hours-same');
        return { notice: line };
      }
      await this.updateSettings(
        { life: { proactive: { quietStart: request.start, quietEnd: request.end } } },
        { now: at },
      );
      this.state.pendingQuietHours = null;
      const line = quietHoursUpdatedMessage(request.start, request.end);
      this.#appendMessage('companion', line, 'quiet-hours-updated');
      return { notice: line };
    }
    if (request.status === 'unclear') {
      this.state.pendingQuietHours = null;
      const line = quietHoursClarificationMessage();
      this.#appendMessage('companion', line, 'quiet-hours-clarify');
      return { notice: line };
    }
    return null;
  }

  #handleNicknameChat(text, at) {
    const nickname = this.state.settings.nickname;
    const parsed = parseNicknameCommand(text);
    if (parsed) {
      const previous = nickname.value;
      nickname.value = parsed.value;
      if (previous !== parsed.value) nickname.lastReviewAt = at.toISOString();
      const line = previous === parsed.value
        ? `好，我還是叫你「${parsed.value}」。`
        : `好，之後我就叫你「${parsed.value}」。`;
      this.#appendMessage('companion', line, 'nickname-updated', { at });
      this.save();
      return { notice: line, noticeKind: 'info' };
    }
    if (!nickname.value) return null;
    if (!nickname.lastReviewAt) {
      nickname.lastReviewAt = at.toISOString();
      this.save();
      return null;
    }
    if (!nickname.reviewEnabled) return null;
    const last = Date.parse(nickname.lastReviewAt);
    if (!Number.isFinite(last)) return null;
    if (at.getTime() - last < nickname.reviewIntervalDays * 24 * 60 * 60 * 1000) return null;
    nickname.lastReviewAt = at.toISOString();
    const line = nicknameReviewMessage(nickname.value, nickname.reviewIntervalDays);
    this.#appendMessage('companion', line, 'nickname-review', { at });
    this.save();
    return { notice: line, noticeKind: 'info' };
  }

  async #chatInner(input, { now = this.#now() } = {}) {
    if (typeof input !== 'string' || input.trim() === '') throw new TypeError('訊息不能是空的');
    const text = input.trim();
    if (text.length > 4000) throw new TypeError('訊息太長，請縮短到 4000 字以內');
    const at = toDate(now, 'now');
    const platform = this.state.settings.provider ?? 'local';
    const wellbeing = assessUserWellbeing(
      text,
      wellbeingLocaleForRegion(this.state.settings.wellbeing.region),
    );
    if (wellbeing.level === 'crisis') {
      return this.#handleCrisisChat(text, at, platform);
    }
    const elevated = wellbeing.level === 'elevated';
    const finish = (result, { save = true } = {}) => {
      const support = elevated ? this.#appendElevatedSupport(at) : null;
      if (save || support) this.save();
      return {
        ...result,
        ...(support ? { wellbeing: support } : {}),
        state: this.snapshot(),
      };
    };
    const withdrawal = applyWithdrawalMessage(this.state.withdrawal, text, at);
    this.state.withdrawal = withdrawal.state;
    if (withdrawal.triggered) {
      try {
        if (!appendWithdrawalRecord(this.#root, text, at)) this.#recordBroken = true;
        else { this.state.withdrawal.recordIdentity = withdrawalRecordIdentity(this.#root); this.#recordIdentityAtOpen = this.state.withdrawal.recordIdentity; }
      } catch { this.#recordBroken = true; }
    }
    if (withdrawal.withdrawn) {
      this.#clearQuietHoursCandidate();
      this.#appendMessage('user', '使用者傳來一則訊息', 'chat', { at });
      const lastLine = [...this.state.messages].reverse()
        .find((message) => message.role === 'companion' && WITHDRAWAL_LINES.includes(message.text))?.text ?? null;
      this.#appendMessage('companion',
        pickWithdrawalLine(this.state.stats.chats + withdrawal.state.events.length, lastLine),
        'chat', { at });
      this.state.proactive.lastUserAt = at.toISOString();
      return finish({ notice: null });
    }
    try {
      this.companion.safetyGate.assertSafeText(text);
    } catch {
      // A blocked message is still a reply to any pending candidate; the
      // candidate only survives the immediate next sentence.
      this.#clearQuietHoursCandidate();
      const notice = errorNotice('other', {
        prefixKey: 'chatSensitive',
        platform,
        surface: ERROR_SURFACES.chat,
        at,
      });
      return finish({ ...notice }, { save: false });
    }
    this.#noteIdentityReminder(text, at);
    if (elevated) {
      // The original wording is never stored or sent to the model; only the
      // generic fact that support is needed is kept.
      this.#appendMessage('user', '使用者表達了需要支持的感受', 'wellbeing-elevated-user', { at });
    } else {
      this.#appendMessage('user', text, 'chat');
    }
    this.state.proactive.lastUserAt = at.toISOString();
    this.state.stats.chats += 1;
    this.companion.shareDesire.observe(0.35);
    try {
      const lastShare = this.state.lastShare;
      if (lastShare) {
        const sharedAt = Date.parse(lastShare.at);
        if (!Number.isFinite(sharedAt) || at.getTime() - sharedAt > 24 * 60 * 60 * 1000) {
          this.state.lastShare = null;
        } else {
          let response = null;
          if (/不喜歡|討厭|不愛|不想要|別再|沒興趣/.test(text)) response = 'dislike';
          else if (/喜歡|愛|讚|不錯|好看|有趣|謝謝|謝啦/.test(text)) response = 'like';
          if (response) {
            this.#lifeLoop.noteUserResponse({
              response,
              item: {
                platform: lastShare.platform,
                id: lastShare.id,
                title: lastShare.title,
                url: lastShare.url,
              },
              at,
            });
            try {
              this.#lifeLoop.markInteracted({
                platform: lastShare.platform, id: lastShare.id, title: lastShare.title, at,
              });
            } catch { /* share item may lack a usable id */ }
            this.state.lastShare = null;
          }
        }
      }
    } catch { /* share feedback must never block chat */ }
    try {
      this.#lifeLoop.noteUserInteraction({ at });
      if (!elevated) {
        this.#lifeLoop.remember({
          type: 'shortTerm',
          text: `使用者說：${text.slice(0, 200)}`,
          source: { platform: 'local', id: `chat:${at.toISOString()}`, observedAt: at },
          at,
        });
      }
      this.#lifeLoop.summarizePreferences({ at });
    } catch { /* life-loop bookkeeping must never block chat */ }
    for (const scene of ['sleep', 'daily']) {
      if (this.requestTracker.isPending(scene)) {
        this.requestTracker.recordReply(scene, { refused: isRefusalText(text), now: at });
      }
    }

    let noticePayload = null;
    if (this.state.sleep.sleeping) {
      // Sleeping breaks the immediate-next-sentence link for any candidate.
      this.#clearQuietHoursCandidate();
      const budgetSleep = this.state.sleep.reason === 'budget';
      const sleepNotice = budgetSleep
        ? '模型預算已用完，角色正在睡覺，現在沒有回覆。'
        : '角色正在睡覺，現在沒有回覆。';
      const budgetRecovered = budgetSleep && this.#budgetActionLevel().level !== 'sleep';
      if (this.#autoWakeOnChat || budgetRecovered) {
        const wakeNow = toDate(this.#now(), 'now');
        const last = this.state.sleep.lastProbeAt ? Date.parse(this.state.sleep.lastProbeAt) : 0;
        if (wakeNow.getTime() - last >= this.#wakeProbeMinIntervalMs) {
          const result = await this.#tryWake({ now: wakeNow, force: false });
          if (!result.woke) {
            noticePayload = result.noticeKind
              ? result
              : { noticeKind: 'info', notice: result.message };
          }
        } else {
          noticePayload = { noticeKind: 'info', notice: sleepNotice };
        }
      } else {
        noticePayload = { noticeKind: 'info', notice: sleepNotice };
      }
      if (this.state.sleep.sleeping) {
        return finish({ sleeping: true, ...(noticePayload ?? {}) });
      }
    }

    const quietReply = await this.#handleQuietHoursChat(text, at);
    if (quietReply) {
      return finish({ notice: quietReply.notice, noticeKind: 'info' });
    }
    const nicknameReply = this.#handleNicknameChat(text, at);
    if (nicknameReply) return finish(nicknameReply);

    const budget = this.#budgetActionLevel();
    if (budget.level === 'sleep') {
      this.#enterSleep('budget', toDate(this.#now(), 'now'));
      return finish({
        sleeping: true,
        noticeKind: 'info',
        notice: '模型預算已用完，角色去睡覺了，現在沒有回覆。',
      });
    }
    const chatPricing = this.#pricingSnapshot(
      this.companion.model?.provider ?? this.state.settings.provider,
      this.companion.model?.model);
    const pricingGate = gateMoneyCall({
      settings: chatPricing.settings,
      provider: this.companion.model?.provider ?? this.state.settings.provider,
      model: this.companion.model?.model,
      catalog: chatPricing.catalog, fxRates: chatPricing.fxRates,
    });
    if (!pricingGate.allowed) {
      return finish({
        noticeKind: 'info',
        notice: pricingGate.message,
        pricingGate: { reason: pricingGate.reason, actions: pricingGate.actions },
      });
    }
    const reply = await this.#generateReply({
      elevated,
      compact: budget.level === 'compact',
      at,
      pricing: chatPricing,
    });
    if (reply.ok) {
      this.#appendMessage('companion', reply.text, 'chat');
      if (!elevated) {
        const meta = reply.lifeMeta ?? null;
        this.#recordLifeEvent({
          kind: 'chat', source: { platform: 'local', ref: null },
          summary: meta?.summary ?? '和使用者聊了一輪。',
          ...(meta ? {
            appraisal: meta.appraisal, mood_delta: meta.mood_delta, open_thread: meta.open_thread,
          } : {}),
        }, at);
      }
      const dailyRequest = this.requestTracker.maybeTrigger('daily', { now: at });
      if (dailyRequest) {
        this.#appendMessage('companion', dailyRequest.line, 'daily-request');
      }
      return finish({ ...(noticePayload ?? { notice: null }) });
    }
    if (reply.setup) {
      const notice = errorNotice(reply.category, {
        prefixKey: reply.prefixKey,
        platform,
        surface: ERROR_SURFACES.chat,
        at,
      });
      this.#appendErrorMessage(reply.category, {
        kind: 'setup',
        at,
        platform,
        surface: ERROR_SURFACES.chatRecord,
      });
      return finish({ ...notice });
    }
    if (reply.blocked) {
      const notice = errorNotice(reply.category, {
        prefixKey: reply.prefixKey,
        platform,
        surface: ERROR_SURFACES.chat,
        at,
      });
      this.#appendErrorMessage(reply.category, {
        kind: 'blocked',
        at,
        platform,
        surface: ERROR_SURFACES.chatRecord,
      });
      return finish({ ...notice });
    }
    this.#enterSleep(reply.failure, at);
    const notice = errorNotice(reply.category, {
      prefixKey: 'modelUnavailable',
      platform,
      surface: ERROR_SURFACES.chat,
      at,
    });
    return finish({ sleeping: true, ...notice });
  }

  async #wakeInner({ now = this.#now() } = {}) {
    const result = await this.#tryWake({ now, force: true });
    return { ...result, state: this.snapshot() };
  }

  async #tickProactiveInner(options = {}) {
    // Proactive contact is governed by the core ProactivePolicy inside the
    // life loop; the legacy standalone runner is gone so there is one path.
    return this.tickLife(options);
  }

  // ---- write disclosure and one-click control ---------------------------
  async #controlWritesInner(action, { confirmNotice = false, now = this.#now() } = {}) {
    if (!WRITE_CONTROL_ACTIONS.includes(action)) {
      throw new TypeError(`action must be one of: ${WRITE_CONTROL_ACTIONS.join(', ')}`);
    }
    const at = toDate(now, 'now');
    const previous = { ...this.state.writeControl };
    let next = previous;
    if (action === 'enable') {
      if (confirmNotice !== true) {
        throw new Error('blocked: re-enabling writes requires confirming the disclosure was read');
      }
      if (!next.noticeAcknowledged) next = applyWriteControlAction(next, 'acknowledge-notice', { now: at });
      next = applyWriteControlAction(next, 'enable', { now: at });
    } else {
      next = applyWriteControlAction(next, action, { now: at });
    }
    this.state.writeControl = { ...next };
    try {
      this.#reloadCompanion();
    } catch (error) {
      this.state.writeControl = previous;
      this.#reloadCompanion();
      throw error;
    }
    this.save();
    const messages = {
      'one-click-disable': '平台寫入已關閉，設定已保存；重新啟動後仍會保持關閉。',
      'acknowledge-notice': '已記錄你看過平台寫入告知。',
      enable: '平台寫入已重新開啟，請確認模式與各平台憑據。',
    };
    return { message: messages[action], state: this.snapshot() };
  }

  #draftView(record) {
    const meta = this.state.pendingMeta[record.id] ?? {};
    const stickerId = typeof meta.stickerId === 'string'
      ? meta.stickerId
      : (typeof record.stickerId === 'string' ? record.stickerId : null);
    const review = this.state.settings.replyReview;
    const reviewRequired = typeof meta.reviewRequired === 'boolean'
      ? meta.reviewRequired
      : (['reply', 'comment'].includes(record.action) && review.enabled);
    const createdMs = Date.parse(record.createdAt);
    const timeoutMs = review.timeoutMinutes * 60 * 1000;
    const expired = record.status === 'pending' && reviewRequired && review.enabled
      && Number.isFinite(createdMs) && this.#now().getTime() - createdMs > timeoutMs;
    const category = normalizeErrorCategoryLabel(record.errorCategory ?? record.error);
    const errorRecord = category
      ? normalizeErrorRecord(record, {
        category,
        at: record.errorAt ?? record.updatedAt ?? record.createdAt,
        platform: record.platform,
        surface: ERROR_SURFACES.windowsill,
      })
      : null;
    const view = {
      ...record,
      ...(errorRecord ?? {}),
      title: meta.title ?? null,
      url: meta.url ?? null,
      whyShare: meta.whyShare ?? null,
      ...(stickerId ? { stickerId } : {}),
      reviewRequired,
      expired,
      reviewExpiredAt: expired ? new Date(createdMs + timeoutMs).toISOString() : null,
    };
    if (category) {
      Object.defineProperty(view, 'error', {
        enumerable: false,
        get() { return this.errorCategory; },
      });
    }
    return view;
  }

  async #confirmDraftInner(id, { now = this.#now() } = {}) {
    if (typeof id !== 'string' || id === '') throw new TypeError('draft id is required');
    const at = toDate(now, 'now');
    if (this.state.sleep.sleeping) {
      throw new Error('blocked: 角色正在睡覺，睡眠期間不送出草稿');
    }
    if (normalizeWithdrawalState(this.state.withdrawal).active) {
      throw new Error('blocked: 目前無法送出草稿');
    }
    this.#assertShareRecordPresent();
    const meta = this.state.pendingMeta[id] ?? null;
    const pendingRecord = this.companion.writes.get(id);
    this.#assertStickerForSend(meta?.stickerId ?? pendingRecord?.stickerId ?? null);
    const result = await this.companion.writes.confirm(id);
    const sleepingAfter = this.state.sleep.sleeping === true;
    if (sleepingAfter && result?.status === 'pending') {
      this.save();
      throw new Error('blocked: 角色正在睡覺，睡眠期間不送出草稿');
    }
    delete this.state.pendingMeta[id];
    if (meta && (result?.status === 'pending' || result?.status === 'sent')) {
      try {
        const platform = meta.platform ?? result.platform;
        const title = meta.title
          || (typeof result.text === 'string' && result.text.trim() !== '' ? result.text.trim().slice(0, 120) : '平台貼文');
        this.#lifeLoop.recordPostOutcome({
          platform,
          title,
          url: meta.url ?? null,
          status: result.status,
          remoteId: result.remoteId ?? null,
          at,
        });
      } catch { /* outcome memory must never block draft confirmation */ }
    }
    if (result?.status === 'unknown') {
      this.#appendErrorDiary(result.errorCategory ?? result.error ?? 'other', {
        at,
        platform: meta?.platform ?? result.platform ?? 'local',
        surface: ERROR_SURFACES.windowsill,
      });
    }
    let message = '草稿已送出確認。';
    if (sleepingAfter && result?.status === 'sent') {
      message = '平台已接受送出，但送出期間角色已入睡；貼文已實際送出，不會重送。';
      this.#appendDiary('write', '送出期間角色已入睡，但平台已接受貼文；已標記為已送出，不會重送。');
    }
    this.save();
    return {
      message,
      record: meta?.stickerId && !result?.stickerId
        ? { ...result, stickerId: meta.stickerId }
        : result,
      sleeping: sleepingAfter,
      sentDuringSleep: sleepingAfter && result?.status === 'sent',
      state: this.snapshot(),
    };
  }

  discardDraft(id, { now = this.#now() } = {}) {
    if (typeof id !== 'string' || id === '') throw new TypeError('draft id is required');
    toDate(now, 'now');
    const result = this.companion.writes.discard(id);
    delete this.state.pendingMeta[id];
    this.save();
    return { message: '草稿已取消。', record: result, state: this.snapshot() };
  }

  resolveUnknownDraft(id, { resolution, remoteId = null } = {}) {
    if (typeof id !== 'string' || id === '') throw new TypeError('draft id is required');
    const result = this.companion.writes.resolveUnknown(id, { resolution, remoteId });
    this.save();
    return { message: '已記錄人工核對結果。', record: result, state: this.snapshot() };
  }

  // ---- life loop: fetch, share, post, push ------------------------------
  #recordPush({ at, summary, channel = 'local-page', browserNotification = false, kind = null }) {
    let safeSummary;
    try {
      safeSummary = this.companion.safetyGate.assertSafeText(String(summary).slice(0, 300));
    } catch {
      safeSummary = '有一則新通知。';
    }
    const useBrowser = browserNotification === true && channel === 'browser-notification';
    this.state.lastPush = {
      at: toDate(at, 'at').toISOString(),
      summary: safeSummary,
      channel: useBrowser ? 'browser-notification' : 'local-page',
      browserNotification: useBrowser,
      kind,
    };
    return this.state.lastPush;
  }

  #writeBedtimeDiary(at, note = null) {
    const when = toDate(at, 'at');
    const footprint = this.#lifeLoop.todayFootprint(when);
    const seenCount = footprint.seen?.length ?? 0;
    const thoughtCount = footprint.thoughts?.length ?? 0;
    const appointments = footprint.appointments ?? [];
    const doneCount = appointments.filter((entry) => entry.status === 'done').length;
    const skippedCount = appointments.filter((entry) => entry.status === 'skipped').length;
    const parts = [`今天看到 ${seenCount} 則內容，留下 ${thoughtCount} 句想說的話`];
    if (appointments.length > 0) parts.push(`預約完成 ${doneCount} 件、跳過 ${skippedCount} 件`);
    if (note) parts.push(note);
    const text = `${parts.join('；')}。`;
    this.#lifeLoop.writeDiary({ text, at: when });
    this.#appendDiary('life-diary', text);
    return text;
  }

  #readFailureItem(platform, index, error) {
    const record = createErrorRecord({
      category: classifySafeError(error),
      at: this.#now(),
      platform,
      surface: ERROR_SURFACES.windowsill,
    });
    return {
      platform,
      id: `read-error-${platform}-${index}`,
      title: ERROR_LABELS.readFailure,
      ...record,
    };
  }

  #youtubeItems(response, { tracked = false, search = false } = {}) {
    const items = Array.isArray(response?.items) ? response.items : [];
    const mapped = [];
    for (const entry of items) {
      const videoId = entry?.id?.videoId ?? entry?.contentDetails?.upload?.videoId
        ?? entry?.snippet?.resourceId?.videoId;
      if (typeof videoId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(videoId)) continue;
      const snippet = entry?.snippet ?? {};
      mapped.push({
        platform: 'youtube',
        id: videoId,
        title: typeof snippet.title === 'string' && snippet.title.trim() !== '' ? snippet.title : `YouTube 影片 ${videoId}`,
        description: typeof snippet.description === 'string' ? snippet.description : null,
        url: `https://www.youtube.com/watch?v=${videoId}`,
        publishedAt: snippet.publishedAt ?? null,
        account: snippet.channelTitle ?? snippet.videoOwnerChannelTitle ?? null,
        captionsObtained: false,
        limitedReason: 'captions-unavailable',
        tracked,
        search,
      });
    }
    return mapped;
  }

  #xItems(response, { tracked = false, search = false } = {}) {
    const items = Array.isArray(response?.data) ? response.data : [];
    const mapped = [];
    for (const entry of items) {
      if (typeof entry?.id !== 'string' || entry.id === '') continue;
      mapped.push({
        platform: 'x',
        id: entry.id,
        title: typeof entry.text === 'string' && entry.text.trim() !== ''
          ? entry.text.trim().slice(0, 200) : `X 貼文 ${entry.id}`,
        body: typeof entry.text === 'string' ? entry.text : null,
        url: `https://x.com/i/status/${entry.id}`,
        publishedAt: entry.created_at ?? null,
        account: entry.author_id ?? null,
        tracked,
        search,
      });
    }
    return mapped;
  }

  #youtubeComments(response, max) {
    const threads = Array.isArray(response?.items) ? response.items : [];
    const comments = [];
    for (const thread of threads) {
      if (comments.length >= max) break;
      const snippet = thread?.snippet?.topLevelComment?.snippet;
      const raw = snippet?.textDisplay ?? snippet?.textOriginal;
      if (typeof raw !== 'string' || raw.trim() === '') continue;
      let text;
      try {
        text = this.companion.safetyGate.assertSafeText(raw.trim());
      } catch { continue; }
      if (typeof text !== 'string' || text.trim() === '') continue;
      comments.push(text.trim().slice(0, 500));
    }
    return comments;
  }

  async #attachYoutubeComments(items, limits, sleepingNow = () => this.state.sleep.sleeping === true || normalizeWithdrawalState(this.state.withdrawal).active) {
    if (!this.companion.youtube) return;
    const maxVideos = limits?.maxVideosWithComments ?? 0;
    const perVideo = limits?.commentsPerVideoMax ?? 0;
    if (maxVideos <= 0 || perVideo <= 0) return;
    const seen = new Set();
    let attempted = 0;
    for (const item of items) {
      if (attempted >= maxVideos) break;
      if (item?.platform !== 'youtube' || typeof item.id !== 'string' || seen.has(item.id)) continue;
      seen.add(item.id);
      attempted += 1;
      if (sleepingNow()) return;
      try {
        const response = await this.companion.youtube.listComments(item.id, perVideo);
        if (sleepingNow()) return;
        const comments = this.#youtubeComments(response, perVideo);
        if (comments.length > 0) item.comments = comments;
      } catch (error) {
        if (sleepingNow()) return;
        if (/quota|daily unit limit|daily search limit|429/i.test(String(error?.message ?? ''))) break;
        item.commentReadError = '留言讀取失敗';
        if (!String(item.limitedReason ?? '').includes('comments-read-failed')) {
          item.limitedReason = item.limitedReason
            ? `${item.limitedReason};comments-read-failed` : 'comments-read-failed';
        }
      }
    }
  }

  async #fetchForWake(at, sleepingNow = () => this.state.sleep.sleeping === true || normalizeWithdrawalState(this.state.withdrawal).active) {
    const items = [];
    const config = this.companion.config;
    const settings = this.state.settings.platforms;
    const credentials = this.#platformCredentials();
    const planFor = (platform) => buildFetchPlan({ platform, config, limits: this.state.settings.life.fetch });
    let failures = 0;
    const fail = (platform, error) => { items.push(this.#readFailureItem(platform, failures += 1, error)); };

    const youtubePlan = planFor('youtube');
    if (youtubePlan.allowed && this.companion.youtube) {
      const limits = youtubePlan.limits;
      const youtubeItems = [];
      const keywords = settings.youtubeKeywords.slice(0, limits.searchKeywordsMax);
      for (const keyword of keywords) {
        if (sleepingNow()) return items;
        try {
          const response = await this.companion.youtube.searchVideos(keyword, limits.resultsPerKeyword);
          if (sleepingNow()) return items;
          youtubeItems.push(...this.#youtubeItems(response, { search: true }));
        } catch (error) {
          if (sleepingNow()) return items;
          fail('youtube', error);
        }
      }
      const hasOauth = Boolean(credentials.youtubeAccessToken
        || (credentials.youtubeClientId && credentials.youtubeClientSecret && credentials.youtubeRefreshToken));
      if (hasOauth) {
        if (sleepingNow()) return items;
        try {
          const response = await this.companion.youtube.getSubscriptionVideos(limits.subscriptionVideosMax);
          if (sleepingNow()) return items;
          youtubeItems.push(...this.#youtubeItems(response, { tracked: true }));
        } catch (error) {
          if (sleepingNow()) return items;
          fail('youtube', error);
        }
      }
      if (sleepingNow()) return items;
      await this.#attachYoutubeComments(youtubeItems, limits, sleepingNow);
      if (sleepingNow()) return items;
      items.push(...youtubeItems);
    }

    if (sleepingNow()) return items;
    const xPlan = planFor('x');
    if (xPlan.allowed && this.companion.x) {
      const limits = xPlan.limits;
      for (const account of settings.xTrackedAccounts.slice(0, limits.trackedAccountsMax)) {
        if (sleepingNow()) return items;
        if (!/^[0-9]{1,30}$/.test(account)) {
          fail('x', new Error('追蹤帳號需填數字帳號 ID'));
          continue;
        }
        try {
          const response = await this.companion.x.getUserTimeline(account, 10);
          if (sleepingNow()) return items;
          items.push(...this.#xItems(response, { tracked: true }));
        } catch (error) {
          if (sleepingNow()) return items;
          fail('x', error);
        }
      }
      for (const keyword of settings.xKeywords.slice(0, limits.keywordItemsMax)) {
        if (sleepingNow()) return items;
        try {
          const response = await this.companion.x.searchRecent(keyword, 10);
          if (sleepingNow()) return items;
          items.push(...this.#xItems(response, { search: true }));
        } catch (error) {
          if (sleepingNow()) return items;
          fail('x', error);
        }
      }
    }

    if (sleepingNow()) return items;
    const metaPlan = planFor('facebook');
    if (metaPlan.allowed && this.companion.meta && settings.facebookPageId) {
      if (sleepingNow()) return items;
      try {
        const response = await this.companion.meta.getFacebookPagePosts(settings.facebookPageId, metaPlan.limits.perPlatformMax);
        if (sleepingNow()) return items;
        for (const entry of Array.isArray(response?.data) ? response.data : []) {
          if (typeof entry?.id !== 'string') continue;
          items.push({
            platform: 'facebook',
            id: entry.id,
            title: typeof entry.message === 'string' && entry.message.trim() !== ''
              ? entry.message.trim().slice(0, 200) : `Facebook 貼文 ${entry.id}`,
            body: typeof entry.message === 'string' ? entry.message : null,
            url: entry.permalink_url ?? `https://www.facebook.com/${settings.facebookPageId}/posts/${entry.id}`,
            publishedAt: entry.created_time ?? null,
            account: settings.facebookPageId,
            tracked: true,
          });
        }
      } catch (error) {
        if (sleepingNow()) return items;
        fail('facebook', error);
      }
    }

    if (sleepingNow()) return items;
    const instagramPlan = planFor('instagram');
    if (instagramPlan.allowed && this.companion.meta && settings.instagramAccountId) {
      if (sleepingNow()) return items;
      try {
        const response = await this.companion.meta.getInstagramMedia(settings.instagramAccountId, instagramPlan.limits.perPlatformMax);
        if (sleepingNow()) return items;
        for (const entry of Array.isArray(response?.data) ? response.data : []) {
          if (typeof entry?.id !== 'string') continue;
          items.push({
            platform: 'instagram',
            id: entry.id,
            title: typeof entry.caption === 'string' && entry.caption.trim() !== ''
              ? entry.caption.trim().slice(0, 200) : `Instagram 媒體 ${entry.id}`,
            body: typeof entry.caption === 'string' ? entry.caption : null,
            url: entry.permalink ?? 'https://www.instagram.com/',
            publishedAt: entry.timestamp ?? null,
            account: settings.instagramAccountId,
            tracked: true,
          });
        }
      } catch (error) {
        if (sleepingNow()) return items;
        fail('instagram', error);
      }
    }

    if (sleepingNow()) return items;
    const threadsPlan = planFor('threads');
    if (threadsPlan.allowed && this.companion.meta && settings.threadsAccountId) {
      if (sleepingNow()) return items;
      try {
        const response = await this.companion.meta.getThreadsPosts(settings.threadsAccountId, threadsPlan.limits.perPlatformMax);
        if (sleepingNow()) return items;
        for (const entry of Array.isArray(response?.data) ? response.data : []) {
          if (typeof entry?.id !== 'string') continue;
          items.push({
            platform: 'threads',
            id: entry.id,
            title: typeof entry.text === 'string' && entry.text.trim() !== ''
              ? entry.text.trim().slice(0, 200) : `Threads 貼文 ${entry.id}`,
            body: typeof entry.text === 'string' ? entry.text : null,
            url: entry.permalink ?? 'https://www.threads.net/',
            publishedAt: entry.timestamp ?? null,
            account: settings.threadsAccountId,
            tracked: true,
          });
        }
      } catch (error) {
        if (sleepingNow()) return items;
        fail('threads', error);
      }
    }
    return items;
  }

  async #syncPost(decision, at) {
    if (this.state.sleep.sleeping) {
      this.#appendDiary('write', '角色正在睡覺，未送出平台發文。');
      return { skipped: 'sleeping' };
    }
    const platform = decision.platform;
    if (platform === 'youtube') {
      this.#appendDiary('write', 'YouTube 不自動發文；內容只記在窗台足跡。');
      return { skipped: 'unsupported-platform' };
    }
    const preconditions = checkWritePreconditions({
      platform,
      config: this.companion.config,
      credentials: this.#platformCredentials(),
      controlState: this.state.writeControl,
    });
    if (!preconditions.allowed) {
      this.#appendDiary('write', `平台同步未執行（${preconditions.blockers.join(', ')}）。`);
      return { skipped: preconditions.blockers };
    }
    const limits = { x: 280, threads: 500, instagram: 2200, facebook: 63206 };
    const limit = limits[platform] ?? 500;
    const link = decision.url ? ` ${decision.url}` : '';
    let text = `${decision.title}${link}\n${decision.whyShare}`;
    if (text.length > limit) text = `${text.slice(0, limit - 1)}…`;
    const draft = { platform, action: 'post', text };
    if (platform !== 'x') {
      const accountId = {
        facebook: this.state.settings.platforms.facebookPageId,
        instagram: this.state.settings.platforms.instagramAccountId,
        threads: this.state.settings.platforms.threadsAccountId,
      }[platform];
      if (!accountId) {
        this.#appendDiary('write', `${platform} 同步未執行（missing-account-id）。`);
        return { skipped: 'missing-account-id' };
      }
      draft.accountId = accountId;
    }
    if (platform === 'instagram') {
      this.#appendDiary('write', 'Instagram 發文需要圖片網址，這則內容沒有，已略過。');
      return { skipped: 'missing-image-url' };
    }
    try {
      const record = await this.companion.writes.submit(draft, { mode: this.state.settings.writeMode });
      if (record.status === 'pending') {
        this.state.pendingMeta[record.id] = {
          title: decision.title, url: decision.url ?? null, whyShare: decision.whyShare ?? null, platform,
        };
      }
      if (this.state.sleep.sleeping && record.status === 'pending') {
        this.#appendDiary('write', '角色正在睡覺，未送出平台發文。');
        this.save();
        return { skipped: 'sleeping', record };
      }
      if (this.state.sleep.sleeping && record.status === 'sent') {
        try {
          this.#lifeLoop.recordPostOutcome({
            platform,
            title: decision.title,
            url: decision.url ?? null,
            status: record.status,
            remoteId: record.remoteId ?? null,
            at,
          });
        } catch { /* outcome memory must never block posting */ }
        this.#appendDiary('write', '送出期間角色已入睡，但平台已接受發文；已標記為已送出，不會重送。');
        this.save();
        return { skipped: 'sleeping-after-send', sentDuringSleep: true, record };
      }
      if (record.status === 'pending' || record.status === 'sent') {
        try {
          this.#lifeLoop.recordPostOutcome({
            platform,
            title: decision.title,
            url: decision.url ?? null,
            status: record.status,
            remoteId: record.remoteId ?? null,
            at,
          });
        } catch { /* outcome memory must never block posting */ }
      }
      if (record.status === 'failed') {
        this.#appendErrorDiary(record.errorCategory ?? record.error ?? 'other', {
          at,
          platform,
          surface: ERROR_SURFACES.windowsill,
        });
      }
      if (record.status === 'unknown') {
        this.#appendErrorDiary(record.errorCategory ?? record.error ?? 'other', {
          at,
          platform,
          surface: ERROR_SURFACES.windowsill,
        });
      }
      this.save();
      return { record };
    } catch (error) {
      const category = classifySafeError(error);
      const reason = `平台同步失敗（${platform}，${errorCategoryTitle(category)}）。`;
      this.#appendErrorDiary(category, {
        at,
        platform,
        surface: ERROR_SURFACES.windowsill,
      });
      return { failed: reason };
    }
  }

  async #handleDecision(decision, at) {
    if (this.state.sleep.sleeping) return null;
    if (decision.action === 'share' || decision.action === 'post') this.#assertShareRecordPresent();
    if (decision.action === 'share') {
      const text = decision.share.localChatMessage;
      this.#appendMessage('companion', text, 'life-share');
      this.#recordPush({
        at, summary: decision.push.summary, channel: decision.push.channel,
        browserNotification: this.#lifeLoop.pushSettings.browserNotification, kind: 'share',
      });
      this.#recordLifeEvent({
        kind: 'share',
        source: lifeEventSource(decision.platform, decision.id),
        summary: '把看到的東西分享出去了。',
        visibility: 'shareable',
      }, at);
      this.state.lastShare = {
        platform: decision.platform,
        id: decision.id,
        title: decision.title,
        url: decision.url ?? null,
        at: toDate(at, 'at').toISOString(),
      };
      return;
    }
    if (decision.action === 'post') {
      if (this.state.sleep.sleeping) return null;
      const raw = `${decision.title}${decision.url ? ` ${decision.url}` : ''}\n${decision.whyShare ?? ''}`;
      let text = raw;
      try { text = this.companion.safetyGate.assertSafeText(raw); } catch { /* keep generic */ }
      this.#appendMessage('companion', text, 'life-share');
      this.#recordPush({
        at, summary: `分享一則${decision.platform}內容：${decision.title}`,
        channel: this.#lifeLoop.pushSettings.channel,
        browserNotification: this.#lifeLoop.pushSettings.browserNotification, kind: 'share',
      });
      await this.#syncPost(decision, at);
    }
  }

  async #tickLifeInner({ now = null, random = null } = {}) {
    if (this.#lifeInFlight) return null;
    // `now` is a test-only hook for life-loop scheduling tests. The production
    // HTTP server disables it and ignores body.now; budget decisions below
    // always read the host clock regardless of this scheduling value.
    const tickNow = now === null || now === undefined || !this.#allowTickNow
      ? this.#now() : toDate(now, 'now');
    const run = this.#runTickLife({ now: tickNow, random });
    this.#lifeInFlight = run;
    try {
      return await run;
    } finally {
      if (this.#lifeInFlight === run) this.#lifeInFlight = null;
    }
  }

  async #runTickLife({ now = this.#now(), random = null } = {}) {
    const at = toDate(now, 'now');
    if (normalizeWithdrawalState(this.state.withdrawal).active) {
      return { at: at.toISOString(), woke: false, items: 0, decisions: 0, organized: null, withdrawn: true };
    }
    const summary = { at: at.toISOString(), woke: false, items: 0, decisions: 0, organized: null };
    let recoveredFromBudget = false;
    const sleepingNow = () => this.state.sleep.sleeping === true || normalizeWithdrawalState(this.state.withdrawal).active;
    const syncSleep = () => {
      this.#lifeLoop.setSleepState({
        sleeping: true, quotaExhausted: this.state.sleep.reason === 'quota',
      });
    };
    const haltIfSleeping = () => {
      if (normalizeWithdrawalState(this.state.withdrawal).active) {
        summary.withdrawn = true;
        this.save();
        return true;
      }
      if (!sleepingNow()) return false;
      syncSleep();
      this.save();
      summary.sleeping = true;
      return true;
    };
    const currentAt = () => {
      try {
        const candidate = toDate(this.#now(), 'now');
        return candidate.getTime() > at.getTime() ? candidate : at;
      } catch {
        return at;
      }
    };
    const stopOutsideWindow = (wake, current) => {
      if (this.#lifeLoop.schedule.windowKey(current) === wake.windowKey) return false;
      summary.stopped = 'outside-window';
      this.save();
      return true;
    };
    if (sleepingNow()) {
      const sleepingBudget = this.#budgetActionLevel();
      if (this.state.sleep.reason === 'budget' && sleepingBudget.level !== 'sleep'
          && this.companion.model) {
        const result = await this.#tryWake({ force: true });
        if (!result.woke) {
          syncSleep();
          return { ...summary, sleeping: true };
        }
        summary.woke = true;
        summary.wakeReason = 'budget-recovered';
        recoveredFromBudget = true;
      } else {
        syncSleep();
        return { ...summary, sleeping: true };
      }
    }
    this.#lifeLoop.setSleepState({ sleeping: false });

    // Budget brake: 100% puts the companion to sleep and stops all model,
    // proactive and platform activity; 80% enters compact mode, which pauses
    // proactive contact and platform fetches while chat keeps working.
    const budget = this.#budgetActionLevel();
    if (budget.level === 'sleep') {
      this.#enterSleep('budget', toDate(this.#now(), 'now'));
      summary.budget = 'sleep';
      summary.sleeping = true;
      return summary;
    }
    if (budget.level === 'compact') {
      summary.budget = 'compact';
      this.save();
      return summary;
    }

    // Due appointments run locally only; platform posting is never scheduled.
    for (const appointment of this.#lifeLoop.dueAppointments(at)) {
      if (haltIfSleeping()) return summary;
      try {
        if (appointment.activity === 'diary') {
          this.#writeBedtimeDiary(at, appointment.note ?? '預約的日記時間');
        } else {
          const contact = this.#lifeLoop.proactiveContact({
            trigger: 'appointment-due', at,
            details: { activity: appointment.activity, note: appointment.note ?? '' },
          });
          if (contact.localMessage) {
            this.#appendMessage('companion', contact.localMessage, 'proactive-appointment-due');
            this.#recordPush({
              at, summary: contact.push.summary, channel: contact.push.channel,
              browserNotification: contact.push.browserNotification, kind: 'appointment-due',
            });
          }
          this.#appendDiary('appointment', `完成預約：${appointment.activity}`);
          this.#recordLifeEvent({
            kind: 'appointment', source: { platform: 'local', ref: `appointment:${appointment.id}` },
            summary: '完成了一件自己排好的小事。',
          }, at);
        }
        this.#lifeLoop.resolveAppointment(appointment.id, 'done', { at });
      } catch {
        try { this.#lifeLoop.resolveAppointment(appointment.id, 'skipped', { at }); } catch { /* ignore */ }
      }
    }

    // Long silence: core policy decides whether it is time to reach out.
    if (haltIfSleeping()) return summary;
    const silenceNow = currentAt();
    if (this.state.proactive.lastUserAt) {
      const silence = silenceNow.getTime() - Date.parse(this.state.proactive.lastUserAt);
      const longSilenceMs = this.#lifeLoop.policy.proactive.longSilenceMs;
      if (Number.isFinite(silence) && silence >= longSilenceMs) {
        const contact = this.#lifeLoop.proactiveContact({
          trigger: 'long-silence', at: silenceNow, details: { note: '好久沒看到你了，最近還好嗎？' },
        });
        if (contact.localMessage) {
          this.#appendMessage('companion', contact.localMessage, 'proactive-long-silence');
          this.#recordPush({
            at: silenceNow, summary: contact.push.summary, channel: contact.push.channel,
            browserNotification: contact.push.browserNotification, kind: 'long-silence',
          });
        }
      }
    }

    if (haltIfSleeping()) return summary;
    const wake = this.#lifeLoop.wake({ at, random: random ?? this.#random });
    if (!recoveredFromBudget) {
      summary.woke = wake.woke;
      summary.wakeReason = wake.reason ?? null;
    }
    if (wake.wakeAt !== undefined) summary.wakeAt = wake.wakeAt;
    if (wake.woke) {
      this.state.stats.wakesLife = (this.state.stats.wakesLife ?? 0) + 1;
      if (Array.isArray(wake.actions) && wake.actions.includes('organize')) {
        try {
          const organized = this.#lifeLoop.organize({ at });
          summary.organized = organized.summary;
        } catch { summary.organized = null; }
      }
      const items = await this.#fetchForWake(at, sleepingNow);
      summary.items = items.length;
      // Re-check after the network awaits: sleep may have started, so do not
      // browse, share, post, message or push.
      if (haltIfSleeping()) return summary;
      let current = currentAt();
      if (stopOutsideWindow(wake, current)) return summary;
      const browseAt = current;
      const preBrowseContact = this.#lifeLoop.proactive.evaluate({
        trigger: 'share-threshold', at: browseAt,
      });
      for (const item of items) {
        let title = null;
        const rawTitle = String(item.title ?? '').slice(0, 80);
        if (assessUserWellbeing(rawTitle).level === 'none') {
          try { title = this.companion.safetyGate.assertSafeText(rawTitle); } catch { title = null; }
        }
        this.#recordLifeEvent({
          kind: 'content_seen',
          source: lifeEventSource(item.platform, item.id),
          summary: title ? `看到「${title}」。`.slice(0, 120) : '看到一則新的內容。',
        }, browseAt);
      }
      const result = this.#lifeLoop.browse(items, { at: browseAt, postIntent: wake.mayPost !== false });
      summary.decisions = result.decisions.length;
      for (const decision of result.decisions) {
        if (haltIfSleeping()) return summary;
        current = currentAt();
        if (stopOutsideWindow(wake, current)) return summary;
        const timeAdvanced = current.getTime() > browseAt.getTime();
        if (decision.action === 'post') {
          // browse() evaluates proactive sharing but not quiet hours/cooldown
          // before an automatic post. Recheck them against the current time.
          const allowed = timeAdvanced
            ? this.#lifeLoop.proactive.evaluate({ trigger: 'share-threshold', at: current }).allowed
            : preBrowseContact.allowed;
          if (!allowed) {
            summary.skipped = (summary.skipped ?? 0) + 1;
            continue;
          }
        } else if (decision.action === 'share' && timeAdvanced) {
          // A share decision already passed the core cooldown check at
          // browseAt; moving forward can only relax a cooldown. Quiet hours
          // can newly begin while an earlier await is in flight.
          const contact = this.#lifeLoop.proactive.evaluate({ trigger: 'share-threshold', at: current });
          if (contact.reason === 'quiet-hours') {
            summary.skipped = (summary.skipped ?? 0) + 1;
            continue;
          }
        }
        this.#appraiseContentEvent(decision);
        await this.#handleDecision(decision, current);
        if (decision.action === 'share' || decision.action === 'post') {
          this.#appraiseContentEvent(decision, { shared: true });
        }
        if (haltIfSleeping()) return summary;
      }
      if (haltIfSleeping()) return summary;
      const checkInAt = currentAt();
      if (stopOutsideWindow(wake, checkInAt)) return summary;
      const checkIn = this.#lifeLoop.proactiveContact({
        trigger: 'wake-check-in', at: checkInAt, details: { note: '醒來看看，順便跟你打聲招呼。' },
      });
      if (checkIn.localMessage) {
        this.#appendMessage('companion', checkIn.localMessage, 'proactive-wake-check-in');
        this.#recordPush({
          at: checkInAt, summary: checkIn.push.summary, channel: checkIn.push.channel,
          browserNotification: checkIn.push.browserNotification, kind: 'wake-check-in',
        });
      }
    }

    if (haltIfSleeping()) return summary;
    // Bedtime diary once per quiet-hours night (its own diary source, not a
    // share diary written earlier in the day).
    const bedtimeNow = currentAt();
    const quiet = this.state.settings.life.proactive;
    const timezone = this.state.settings.timezone;
    const quietMinute = minuteOfDay(bedtimeNow, timezone);
    const quietStartMinute = timeToMinutes(quiet.quietStart, 'quietStart');
    const quietEndMinute = timeToMinutes(quiet.quietEnd, 'quietEnd');
    if (isMinuteInRange(quietMinute, quietStartMinute, quietEndMinute)) {
      const today = this.#lifeLoop.todayFootprint(bedtimeNow);
      const dateKey = localDateKey(bedtimeNow, timezone);
      const diarySourceId = today.diary?.source?.id ?? null;
      if (!today.diary || diarySourceId !== `diary:${dateKey}`) {
        this.#writeBedtimeDiary(bedtimeNow);
      }
    }
    this.save();
    return summary;
  }

  async #bedtimeInner({ now = this.#now() } = {}) {
    const at = toDate(now, 'now');
    const result = this.#lifeLoop.bedtime({ at, quotaExhausted: this.state.sleep.reason === 'quota' });
    this.#writeBedtimeDiary(at, '睡前日記');
    this.save();
    return { result, state: this.snapshot() };
  }

  windowsillDay(date = null) {
    const day = this.#lifeLoop.windowsill.day(date);
    const proactive = this.state.settings.life.proactive;
    const timezone = this.state.settings.timezone ?? null;
    const allWrites = this.companion.writes.list()
      .filter((record) => [record.createdAt, record.updatedAt].some((iso) => {
        if (typeof iso !== 'string') return false;
        try {
          return localDateKey(new Date(iso), timezone) === day.date;
        } catch {
          return false;
        }
      }))
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return {
      day,
      days: this.#lifeLoop.windowsill.days(),
      today: this.#lifeLoop.todayFootprint(this.#now()),
      quietHours: {
        start: proactive.quietStart,
        end: proactive.quietEnd,
        timezone,
      },
      writes: allWrites.slice(0, 200).map((record) => this.#draftView(record)),
      writesTotal: allWrites.length,
    };
  }

  async #selfTestInner(platform) {
    if (normalizeWithdrawalState(this.state.withdrawal).active) {
      throw new Error('blocked: 目前無法進行連線自檢');
    }
    const name = String(platform ?? '').trim().toLowerCase();
    if (!SELF_TEST_PLATFORMS.includes(name)) {
      throw new TypeError('不支援的自檢平台');
    }
    const result = await selfTestPlatform(name, {
      companion: this.companion,
      settings: this.state.settings,
      credentialFlags: this.#platformCredentials(),
    });
    return { result, state: this.snapshot() };
  }

  scheduleAppointment({ at, activity, note = null, now = this.#now() } = {}) {
    const entry = this.#lifeLoop.scheduleAppointment({ at, activity, note, now });
    this.save();
    return { message: '已排好本機預約（不排平台發文）。', appointment: entry, state: this.snapshot() };
  }

  setRecallEnabled(type, enabled) {
    const result = this.#lifeLoop.setRecallEnabled(type, enabled);
    this.state.settings.life.recall[type] = result;
    this.save();
    return { message: '記憶召回設定已更新。', recall: result, state: this.snapshot() };
  }

  pinMemory(type, id, pinned = true) {
    if (typeof pinned !== 'boolean') throw new TypeError('pinned must be a boolean');
    const entry = this.#lifeLoop.pinMemory(type, id, pinned);
    this.save();
    return {
      notice: pinned ? '記憶已釘選。' : '記憶已取消釘選。',
      memory: entry,
      state: this.snapshot(),
    };
  }

  exportMemory(format = 'json') {
    const content = this.#lifeLoop.exportMemory({ format, at: this.#now() });
    return { format, content };
  }

  importMemory(content) {
    const result = this.#lifeLoop.importMemory(content, this.#now());
    const decay = this.#lifeLoop.memory.policy.decay;
    this.state.settings.life.memory.decayHalfLifeDays = decay.halfLifeDays;
    this.state.settings.life.memory.decayMinWeight = decay.minWeight;
    this.state.settings.life.memory.pinWeight = decay.pinWeight;
    this.save();
    return { message: `已匯入 ${result.imported} 筆記憶。`, imported: result.imported, state: this.snapshot() };
  }

  #pruneNotes(now) {
    const retentionDays = this.state.settings.life.memory.diaryRetentionDays;
    const cutoff = now.getTime() - retentionDays * 24 * 60 * 60 * 1000;
    const kept = this.state.notes.filter((note) => {
      const at = Date.parse(note.at);
      return Number.isFinite(at) && at >= cutoff && at <= now.getTime();
    });
    if (kept.length !== this.state.notes.length) this.state.notes = kept;
  }

  addNote({ text, now = this.#now() } = {}) {
    if (typeof text !== 'string' || text.trim() === '') throw new TypeError('隨筆不能是空的');
    const trimmed = text.trim();
    if (trimmed.length > 2000) throw new TypeError('隨筆太長，請縮短到 2000 字以內');
    const at = toDate(now, 'now');
    let safe;
    try {
      safe = this.companion.safetyGate.assertSafeText(trimmed);
    } catch {
      throw new Error('blocked: 隨筆內容未通過安全檢查');
    }
    this.#pruneNotes(at);
    const note = { at: at.toISOString(), text: safe, kind: 'note' };
    this.state.notes.push(note);
    if (this.state.notes.length > MAX_NOTES) {
      this.state.notes.splice(0, this.state.notes.length - MAX_NOTES);
    }
    this.save();
    return { message: '隨筆已記下（只存在本機）。', note: { ...note }, state: this.snapshot() };
  }

  listNotes({ now = this.#now() } = {}) {
    this.#pruneNotes(toDate(now, 'now'));
    return this.state.notes.map((note) => ({ ...note }));
  }

  // ---- local sticker catalog -------------------------------------------
  #stickerEntries(dir = this.#stickerDir, prefix = '') {
    if (!existsSync(dir)) return [];
    const entries = [];
    for (const dirent of readdirSync(dir, { withFileTypes: true })) {
      if (dirent.name.startsWith('.')) continue;
      const full = join(dir, dirent.name);
      const relative = prefix ? `${prefix}/${dirent.name}` : dirent.name;
      if (dirent.isDirectory()) {
        entries.push(...this.#stickerEntries(full, relative));
        continue;
      }
      if (!dirent.isFile()) continue;
      const dot = dirent.name.lastIndexOf('.');
      const extension = dot > 0 ? dirent.name.slice(dot).toLowerCase() : '';
      if (!isStickerExtension(extension)) continue;
      const parsed = parseStickerFileName(dirent.name, prefix);
      if (!parsed) continue;
      let size = 0;
      try { size = statSync(full).size; } catch { size = 0; }
      if (size > 2 * 1024 * 1024) continue;
      entries.push({
        id: relative,
        name: parsed.name,
        emotion: parsed.emotion,
        emotionLabel: emotionLabel(parsed.emotion),
        extension: parsed.extension,
        size,
      });
    }
    return entries.sort((a, b) => a.id.localeCompare(b.id)).slice(0, STICKER_POLICY.maxStickers);
  }

  listStickers() {
    return this.#stickerEntries();
  }

  #stickerPath(id) {
    if (typeof id !== 'string' || id.trim() === '' || id.includes('\0')) {
      throw new TypeError('貼圖 id 不正確');
    }
    const relative = id.replace(/\\/gu, '/');
    if (relative.startsWith('/') || relative.split('/').some((part) => part === '..' || part === '')) {
      throw new TypeError('貼圖 id 不正確');
    }
    const full = resolve(this.#stickerDir, relative);
    const root = resolve(this.#stickerDir) + sep;
    if (!full.startsWith(root)) throw new TypeError('貼圖 id 不正確');
    return full;
  }

  #safeStickerName(value, fallback) {
    const source = (typeof value === 'string' && value.trim() !== '') ? value.trim() : fallback;
    const cleaned = source.replace(/[\\/:*?"<>|\u0000-\u001f]/gu, '_').replace(/^\.+/u, '')
      .trim().slice(0, STICKER_POLICY.maxNameLength);
    return cleaned || 'sticker';
  }

  addSticker({
    sourcePath = null, dataBase64 = null, fileName = null, name = null, emotion = null,
  } = {}) {
    if ((sourcePath === null) === (dataBase64 === null)) {
      throw new TypeError('新增貼圖需要 sourcePath 或 dataBase64 其中一種');
    }
    if (this.listStickers().length >= STICKER_POLICY.maxStickers) {
      throw new Error(`貼圖數量已達上限 ${STICKER_POLICY.maxStickers}`);
    }
    let rawName = fileName;
    if (rawName === null && typeof sourcePath === 'string') {
      rawName = sourcePath.split(/[\\/]/u).pop();
    }
    if (typeof rawName !== 'string' || rawName.trim() === '') throw new TypeError('缺少貼圖檔名');
    const parsed = parseStickerFileName(rawName);
    if (!parsed || !isStickerExtension(parsed.extension)) {
      throw new TypeError(`貼圖只接受這些副檔名：${STICKER_POLICY.extensions.join(', ')}`);
    }
    const requestedEmotion = emotion === null ? parsed.emotion : normalizeEmotionTag(emotion);
    if (requestedEmotion === null) throw new TypeError('不支援的貼圖情緒標籤');
    const stickerName = this.#safeStickerName(name, parsed.name);
    const stickerEmotion = requestedEmotion;
    let payload;
    if (sourcePath !== null) {
      if (typeof sourcePath !== 'string' || sourcePath.trim() === '') throw new TypeError('貼圖來源路徑不正確');
      const source = resolve(sourcePath);
      if (!existsSync(source) || !statSync(source).isFile()) throw new TypeError('找不到貼圖來源檔案');
      if (statSync(source).size > 2 * 1024 * 1024) throw new TypeError('貼圖檔案不可超過 2MB');
      payload = readFileSync(source);
    } else {
      if (typeof dataBase64 !== 'string') throw new TypeError('貼圖資料格式不正確');
      payload = Buffer.from(dataBase64, 'base64');
      if (payload.length === 0) throw new TypeError('貼圖資料是空的');
      if (payload.length > 2 * 1024 * 1024) throw new TypeError('貼圖檔案不可超過 2MB');
    }
    mkdirSync(this.#stickerDir, { recursive: true });
    let targetName = `${stickerEmotion}_${stickerName}${parsed.extension}`;
    let counter = 2;
    while (existsSync(join(this.#stickerDir, targetName))) {
      targetName = `${stickerEmotion}_${stickerName}-${counter}${parsed.extension}`;
      counter += 1;
    }
    writeFileSync(join(this.#stickerDir, targetName), payload);
    const sticker = this.listStickers().find((entry) => entry.id === targetName) ?? null;
    return { message: '貼圖已加入本機目錄。', sticker, state: this.snapshot() };
  }

  deleteSticker(id) {
    const full = this.#stickerPath(id);
    if (!existsSync(full) || !statSync(full).isFile()) throw new TypeError('找不到貼圖');
    unlinkSync(full);
    return { message: '貼圖已刪除。', id, state: this.snapshot() };
  }

  checkStickerForPlatform(id) {
    const sticker = this.listStickers().find((entry) => entry.id === id);
    if (!sticker) throw new TypeError('找不到貼圖');
    this.companion.safetyGate.assertSafeText(stickerSafetyText(sticker));
    return { safe: true, sticker };
  }
  #assertStickerForSend(stickerId) {
    if (stickerId === null || stickerId === undefined) return null;
    return this.checkStickerForPlatform(stickerId);
  }


  async chat(...args) { return this.#withProfileWork(() => this.#chatInner(...args)); }
  async wake(...args) { return this.#withProfileWork(() => this.#wakeInner(...args)); }
  async tickProactive(...args) { return this.#withProfileWork(() => this.#tickProactiveInner(...args)); }
  async tickLife(...args) { return this.#withProfileWork(() => this.#tickLifeInner(...args)); }
  async controlWrites(...args) { return this.#withProfileWork(() => this.#controlWritesInner(...args)); }
  async confirmDraft(...args) { return this.#withProfileWork(() => this.#confirmDraftInner(...args)); }
  async selfTest(...args) { return this.#withProfileWork(() => this.#selfTestInner(...args)); }
  async bedtime(...args) { return this.#withProfileWork(() => this.#bedtimeInner(...args)); }
  async submitPlatformDraft(...args) { return this.#withProfileWork(() => this.#submitPlatformDraftInner(...args)); }
  async approveDraft(...args) { return this.#withProfileWork(() => this.#approveDraftInner(...args)); }
  async budgetTokenOnly(...args) { return this.#withProfileWork(() => this.#budgetTokenOnlyInner(...args)); }
  async updateSettings(...args) { return this.#withProfileWork(() => this.#updateSettingsInner(...args)); }

  // ---- multiple profiles ------------------------------------------------
  listProfiles() {
    const profiles = [{ id: 'default', name: '預設', active: this.#profileId === 'default' }];
    const root = join(this.#baseStateDir, 'profiles');
    if (existsSync(root)) {
      let dirents = [];
      try { dirents = readdirSync(root, { withFileTypes: true }); } catch { dirents = []; }
      for (const dirent of dirents) {
        if (!dirent.isDirectory()) continue;
        let id;
        try { id = normalizeProfileId(dirent.name); } catch { continue; }
        if (id === 'default') continue;
        let name = id;
        const metaPath = join(root, id, 'profile.json');
        if (existsSync(metaPath)) {
          try {
            const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
            if (typeof meta.name === 'string' && meta.name.trim() !== '') name = meta.name.trim().slice(0, 60);
          } catch { /* fall back to id */ }
        }
        profiles.push({ id, name, active: this.#profileId === id });
      }
    }
    return profiles;
  }

  createProfile(id, { name = null, now = this.#now() } = {}) {
    const normalized = normalizeProfileId(id);
    if (normalized === 'default') throw new TypeError('預設實例已存在');
    const dir = join(this.#baseStateDir, 'profiles', normalized);
    if (existsSync(join(dir, 'profile.json'))) throw new Error('這個實例已存在');
    mkdirSync(dir, { recursive: true });
    const meta = {
      id: normalized,
      name: (typeof name === 'string' && name.trim() !== '') ? name.trim().slice(0, 60) : normalized,
      createdAt: toDate(now, 'now').toISOString(),
    };
    writeFileSync(join(dir, 'profile.json'), JSON.stringify(meta, null, 2));
    return { message: '已建立新實例。', profile: meta, profiles: this.listProfiles(), state: this.snapshot() };
  }

  switchProfile(id) {
    if (this.#lifeInFlight || this.#profileWorkInFlight > 0) {
      throw new Error('進行中的工作尚未完成（生活閉環正在處理中），請稍後再切換實例，避免進行中的工作寫入另一個實例。');
    }
    const normalized = normalizeProfileId(id);
    if (normalized === this.#profileId) {
      return { message: '已經是這個實例。', profileId: normalized, state: this.snapshot() };
    }
    if (normalized !== 'default') {
      const dir = join(this.#baseStateDir, 'profiles', normalized);
      if (!existsSync(join(dir, 'profile.json'))) throw new TypeError('找不到這個實例');
    }
    const next = new LocalCompanionHost({
      ...this.#profileOptions,
      environment: { ...this.#environment },
      stateDir: this.#baseStateDir,
      profileId: normalized,
      token: this.token,
    });
    this.#root = next.#root;
    this.#recordPresentAtOpen = next.#recordPresentAtOpen;
    this.#recordIdentityAtOpen = next.#recordIdentityAtOpen;
    this.#recordBroken = next.#recordBroken;
    this.#stateStore = next.#stateStore;
    this.#stateDir = next.#stateDir;
    this.#profileId = next.#profileId;
    this.#stickerDir = next.#stickerDir;
    this.#personaInfo = next.#personaInfo;
    this.state = next.state;
    this.companion = next.companion;
    this.#lifeLoop = next.#lifeLoop;
    this.#lifeEvents = next.#lifeEvents;
    this.persona = next.persona;
    this.warning = next.warning;
    this.modelError = next.modelError;
    this.modelErrorInfo = next.modelErrorInfo;
    this.requestTracker = next.requestTracker;
    this.save();
    return { message: `已切換到實例「${normalized}」。`, profileId: normalized, state: this.snapshot() };
  }

  // ---- second-level reply review ---------------------------------------
  async #submitPlatformDraftInner(draft, { mode = null, now = this.#now() } = {}) {
    this.#assertShareRecordPresent();
    if (normalizeWithdrawalState(this.state.withdrawal).active) {
      throw new Error('blocked: 目前無法送出草稿');
    }
    if (!isPlainObject(draft)) throw new TypeError('draft must be an object');
    const at = toDate(now, 'now');
    const reviewRequired = ['reply', 'comment'].includes(draft.action)
      && this.state.settings.replyReview.enabled;
    const effectiveMode = reviewRequired ? 'pending' : (mode ?? this.state.settings.writeMode);
    const stickerId = draft.stickerId ?? null;
    this.#assertStickerForSend(stickerId);
    const record = await this.companion.writes.submit(draft, { mode: effectiveMode });
    if (record.status === 'pending') {
      this.state.pendingMeta[record.id] = {
        title: typeof draft.text === 'string' ? draft.text.slice(0, 120) : null,
        url: null, whyShare: null, platform: record.platform,
        reviewRequired,
        ...(stickerId ? { stickerId } : {}),
      };
    }
    this.save();
    return {
      message: reviewRequired ? '草稿已送二級審核，尚未送出。' : '草稿已建立。',
      record: stickerId !== null && !record.stickerId ? { ...record, stickerId } : record,
      state: this.snapshot(),
    };
  }

  previewDraft(id) {
    if (typeof id !== 'string' || id === '') throw new TypeError('draft id is required');
    const record = this.companion.writes.get(id);
    if (!record) throw new TypeError(`unknown write record: ${id}`);
    const preview = this.companion.writes.preview({
      platform: record.platform,
      action: record.action,
      text: record.text,
      targetId: record.targetId,
      accountId: record.accountId,
      imageUrl: record.imageUrl,
    });
    return { preview, draft: this.#draftView(record), state: this.snapshot() };
  }

  editDraft(id, { text, now = this.#now() } = {}) {
    if (typeof id !== 'string' || id === '') throw new TypeError('draft id is required');
    toDate(now, 'now');
    const result = this.companion.writes.edit(id, { text });
    this.save();
    return { message: '草稿內容已更新，仍待審核。', record: result, state: this.snapshot() };
  }

  async #approveDraftInner(id, { now = this.#now() } = {}) {
    if (typeof id !== 'string' || id === '') throw new TypeError('draft id is required');
    const meta = this.state.pendingMeta[id] ?? null;
    this.#assertStickerForSend(meta?.stickerId);
    const result = await this.confirmDraft(id, { now });
    return { ...result, message: result.message.replace('草稿已送出確認。', '草稿已核准送出。') };
  }

  rejectDraft(id, { now = this.#now() } = {}) {
    if (typeof id !== 'string' || id === '') throw new TypeError('draft id is required');
    const result = this.discardDraft(id, { now });
    return { ...result, message: '草稿已駁回。' };
  }

  async #budgetTokenOnlyInner() {
    const budget = this.state.settings.budget ?? defaultBudgetSettings();
    if (budget.enabled === false || (budget.dailyUsd == null && budget.monthlyUsd == null && budget.dailyMoneyMinor == null && budget.monthlyMoneyMinor == null)) {
      return { message: '目前沒有啟用中的金額上限，不需要改只開 Token 上限。', state: this.snapshot() };
    }
    this.state.settings.budget = validateBudgetSettings({
      ...budget, dailyUsd: null, monthlyUsd: null, dailyMoneyMinor: null, monthlyMoneyMinor: null,
      dailyTokens: budget.dailyTokens ?? BUDGET_DEFAULTS.dailyTokens,
      monthlyTokens: budget.monthlyTokens ?? BUDGET_DEFAULTS.monthlyTokens,
    });
    this.save();
    return { message: '已改只開 Token 上限，金額上限已移除，可以先聊了。', state: this.snapshot() };
  }
  async #updateSettingsInner(payload, { now = this.#now() } = {}) {
    if (!isPlainObject(payload)) throw new TypeError('設定格式不正確');
    const unknownSetting = Object.keys(payload).find((key) => !SETTINGS_PAYLOAD_KEYS.includes(key));
    if (unknownSetting) throw new TypeError(`不支援的設定欄位：${unknownSetting}`);
    const previous = JSON.parse(JSON.stringify(this.state.settings));
    const previousPendingQuietHours = this.state.pendingQuietHours
      ? { ...this.state.pendingQuietHours } : null;
    const previousEnvironment = { ...this.#environment };
    const lifeSnapshot = this.#lifeLoop.snapshot();
    const settings = JSON.parse(JSON.stringify(this.state.settings));
    if (payload.provider !== undefined) {
      if (!PROVIDERS.includes(payload.provider)) throw new TypeError('不支援的模型來源');
      settings.provider = payload.provider;
      if (payload.model === undefined && settings.model === DEFAULT_MODELS[previous.provider]) {
        settings.model = DEFAULT_MODELS[payload.provider];
      }
    }
    if (payload.model !== undefined) {
      if (typeof payload.model !== 'string' || payload.model.trim() === '') {
        throw new TypeError('請填寫模型名稱');
      }
      settings.model = payload.model.trim();
      if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(settings.model) || settings.model.includes('..')) {
        throw new TypeError('模型名稱含有不支援的字元');
      }
    }
    if (payload.allowCustomLocalEndpoint !== undefined) {
      if (typeof payload.allowCustomLocalEndpoint !== 'boolean') throw new TypeError('自訂端點選項格式不正確');
      settings.allowCustomLocalEndpoint = payload.allowCustomLocalEndpoint;
    }
    if (payload.baseUrl !== undefined) {
      if (payload.baseUrl === null || payload.baseUrl === '') settings.baseUrl = null;
      else if (typeof payload.baseUrl !== 'string') throw new TypeError('本機模型網址格式不正確');
      else settings.baseUrl = payload.baseUrl.trim();
    }
    if (payload.timezone !== undefined) {
      if (payload.timezone === null || payload.timezone === '') {
        settings.timezone = null;
        settings.timezoneSource = null;
      } else {
        if (typeof payload.timezone !== 'string') throw new TypeError('時區格式不正確');
        const normalized = normalizeTimeZone(payload.timezone);
        if (normalized === null) throw new TypeError('請從清單選擇有效的 IANA 時區');
        settings.timezone = normalized;
        settings.timezoneSource = payload.timezoneSource === 'browser' ? 'browser' : 'user';
      }
    }
    if (settings.provider !== 'local') settings.baseUrl = null;
    if (settings.provider === 'local' && settings.baseUrl) {
      if (/[\\\u0000-\u0020\u007f]/.test(settings.baseUrl)) {
        throw new TypeError('本機模型網址不能包含反斜線、空白或控制字元');
      }
      let parsed;
      try {
        parsed = parseBaseUrl(settings.baseUrl);
      } catch {
        throw new TypeError('本機模型網址不是有效網址，或含有帳號密碼、查詢參數、# 片段');
      }
      if (!['http:', 'https:'].includes(parsed.protocol) || !isLoopbackHostname(parsed.hostname)) {
        throw new TypeError('本機模型網址必須是這台電腦的 loopback 位址');
      }
      settings.baseUrl = parsed.href;
      const isDefault = parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1'
        && parsed.port === '11434' && parsed.pathname === '/v1';
      if (!isDefault && !settings.allowCustomLocalEndpoint) {
        throw new TypeError('使用非預設本機端點前，請勾選「我了解這是我自己的本機端點」');
      }
    }
    if (payload.requests !== undefined) {
      if (!isPlainObject(payload.requests)) throw new TypeError('撒嬌設定格式不正確');
      for (const scene of ['sleep', 'daily']) {
        if (payload.requests[scene] !== undefined) {
          if (!isPlainObject(payload.requests[scene])
              || typeof payload.requests[scene].enabled !== 'boolean') {
            throw new TypeError('撒嬌開關格式不正確');
          }
          settings.requests[scene].enabled = payload.requests[scene].enabled;
        }
      }
    }
    if (payload.writeMode !== undefined) {
      if (!['pending', 'auto'].includes(payload.writeMode)) {
        throw new TypeError('寫入模式只能是 pending 或 auto');
      }
      settings.writeMode = payload.writeMode;
    }
    if (payload.proactiveFrequency !== undefined) {
      if (!PROACTIVE_FREQUENCIES.includes(payload.proactiveFrequency)) {
        throw new TypeError('主動聯繫頻率只能是節制、標準或積極（永遠開啟，不能關閉）');
      }
      settings.proactiveFrequency = payload.proactiveFrequency;
    }
    if (payload.nickname !== undefined) {
      if (!isPlainObject(payload.nickname)) throw new TypeError('稱呼設定格式不正確');
      const allowedNickname = ['value', 'reviewEnabled', 'reviewIntervalDays'];
      const unknownNickname = Object.keys(payload.nickname)
        .find((key) => !allowedNickname.includes(key));
      if (unknownNickname) throw new TypeError(`不支援的稱呼設定欄位：${unknownNickname}`);
      if (payload.nickname.value !== undefined) {
        if (payload.nickname.value === null || payload.nickname.value === '') {
          settings.nickname.value = null;
        } else {
          const value = normalizeNickname(payload.nickname.value);
          if (value === null) throw new TypeError(`稱呼必須是 1 到 ${NICKNAME_POLICY.maxLength} 個字`);
          if (settings.nickname.value !== value) {
            settings.nickname.lastReviewAt = toDate(now, 'now').toISOString();
          }
          settings.nickname.value = value;
        }
      }
      if (payload.nickname.reviewEnabled !== undefined) {
        if (typeof payload.nickname.reviewEnabled !== 'boolean') {
          throw new TypeError('稱呼回顧提醒開關格式不正確');
        }
        settings.nickname.reviewEnabled = payload.nickname.reviewEnabled;
      }
      if (payload.nickname.reviewIntervalDays !== undefined) {
        if (!Number.isInteger(payload.nickname.reviewIntervalDays)
            || payload.nickname.reviewIntervalDays < NICKNAME_POLICY.reviewIntervalMinDays
            || payload.nickname.reviewIntervalDays > NICKNAME_POLICY.reviewIntervalMaxDays) {
          throw new TypeError(`稱呼回顧間隔必須是 ${NICKNAME_POLICY.reviewIntervalMinDays} 到 ${NICKNAME_POLICY.reviewIntervalMaxDays} 天的整數`);
        }
        settings.nickname.reviewIntervalDays = payload.nickname.reviewIntervalDays;
      }
    }
    if (payload.replyReview !== undefined) {
      if (!isPlainObject(payload.replyReview)) throw new TypeError('二級回覆審核設定格式不正確');
      const allowedReview = ['enabled', 'timeoutMinutes'];
      const unknownReview = Object.keys(payload.replyReview)
        .find((key) => !allowedReview.includes(key));
      if (unknownReview) throw new TypeError(`不支援的二級回覆審核欄位：${unknownReview}`);
      if (payload.replyReview.enabled !== undefined) {
        if (typeof payload.replyReview.enabled !== 'boolean') {
          throw new TypeError('二級回覆審核開關格式不正確');
        }
        settings.replyReview.enabled = payload.replyReview.enabled;
      }
      if (payload.replyReview.timeoutMinutes !== undefined) {
        if (!Number.isInteger(payload.replyReview.timeoutMinutes)
            || payload.replyReview.timeoutMinutes < REPLY_REVIEW_POLICY.timeoutMinMinutes
            || payload.replyReview.timeoutMinutes > REPLY_REVIEW_POLICY.timeoutMaxMinutes) {
          throw new TypeError(`二級回覆審核逾時必須是 ${REPLY_REVIEW_POLICY.timeoutMinMinutes} 到 ${REPLY_REVIEW_POLICY.timeoutMaxMinutes} 分鐘的整數`);
        }
        settings.replyReview.timeoutMinutes = payload.replyReview.timeoutMinutes;
      }
    }
    if (payload.life !== undefined) {
      settings.life = normalizeLifeSettings(payload.life, settings.life);
    }
    const quietChanged = previous.life.proactive.quietStart !== settings.life.proactive.quietStart
      || previous.life.proactive.quietEnd !== settings.life.proactive.quietEnd;
    if (payload.taste !== undefined) {
      if (!isPlainObject(payload.taste)) throw new TypeError('口味設定格式不正確');
      for (const key of Object.keys(TASTE_DEFAULTS)) {
        if (payload.taste[key] !== undefined) {
          settings.taste[key] = cleanStringList(payload.taste[key], `口味設定 ${key}`);
        }
      }
    }
    if (payload.wellbeing !== undefined) {
      if (!isPlainObject(payload.wellbeing)) throw new TypeError('求助與身分提醒設定格式不正確');
      const unknownWellbeing = Object.keys(payload.wellbeing)
        .find((key) => !['region', 'identityReminder'].includes(key));
      if (unknownWellbeing) throw new TypeError(`不支援的求助設定欄位：${unknownWellbeing}`);
      if (payload.wellbeing.region !== undefined) {
        const region = normalizeWellbeingRegion(payload.wellbeing.region);
        if (!region) throw new TypeError('不支援的求助資源地區');
        settings.wellbeing.region = region;
      }
      if (payload.wellbeing.identityReminder !== undefined) {
        if (typeof payload.wellbeing.identityReminder !== 'boolean') {
          throw new TypeError('AI 身分提醒開關格式不正確');
        }
        settings.wellbeing.identityReminder = payload.wellbeing.identityReminder;
      }
    }
    let budgetMessage = null;
    if (payload.budget !== undefined) {
      if (!isPlainObject(payload.budget)) throw new TypeError('預算設定格式不正確');
      const allowedBudgetKeys = ['enabled', ...BUDGET_LIMIT_KEYS, ...BUDGET_PRICING_KEYS, 'confirmRisk'];
      const unknownBudget = Object.keys(payload.budget)
        .find((key) => !allowedBudgetKeys.includes(key));
      if (unknownBudget) throw new TypeError(`不支援的預算設定欄位：${unknownBudget}`);
      if (payload.budget.confirmRisk !== undefined
          && typeof payload.budget.confirmRisk !== 'boolean') {
        throw new TypeError('預算風險確認格式不正確');
      }
      const previousBudget = settings.budget ?? defaultBudgetSettings();
      const nextBudget = {
        enabled: payload.budget.enabled === undefined
          ? previousBudget.enabled : payload.budget.enabled,
        dailyTokens: payload.budget.dailyTokens === undefined
          ? previousBudget.dailyTokens : payload.budget.dailyTokens,
        monthlyTokens: payload.budget.monthlyTokens === undefined
          ? previousBudget.monthlyTokens : payload.budget.monthlyTokens,
        dailyUsd: payload.budget.dailyUsd === undefined
          ? previousBudget.dailyUsd : payload.budget.dailyUsd,
        monthlyUsd: payload.budget.monthlyUsd === undefined
          ? previousBudget.monthlyUsd : payload.budget.monthlyUsd,
        displayCurrency: payload.budget.displayCurrency === undefined
          ? previousBudget.displayCurrency : payload.budget.displayCurrency,
        budgetCurrency: payload.budget.budgetCurrency === undefined
          ? previousBudget.budgetCurrency
          : payload.budget.budgetCurrency,
        dailyMoneyMinor: payload.budget.dailyMoneyMinor === undefined
          ? previousBudget.dailyMoneyMinor : payload.budget.dailyMoneyMinor,
        monthlyMoneyMinor: payload.budget.monthlyMoneyMinor === undefined
          ? previousBudget.monthlyMoneyMinor : payload.budget.monthlyMoneyMinor,
        costBufferBps: payload.budget.costBufferBps === undefined
          ? previousBudget.costBufferBps : payload.budget.costBufferBps,
        manualFxRate: payload.budget.manualFxRate === undefined
          ? previousBudget.manualFxRate : payload.budget.manualFxRate,
        manualPriceInputUsdPer1m: payload.budget.manualPriceInputUsdPer1m === undefined
          ? previousBudget.manualPriceInputUsdPer1m : payload.budget.manualPriceInputUsdPer1m,
        manualPriceOutputUsdPer1m: payload.budget.manualPriceOutputUsdPer1m === undefined
          ? previousBudget.manualPriceOutputUsdPer1m : payload.budget.manualPriceOutputUsdPer1m,
      };
      const validatedBudget = validateBudgetSettings(nextBudget);
      const turningOff = previousBudget.enabled !== false && validatedBudget.enabled === false;
      if (turningOff && payload.budget.confirmRisk !== true) {
        throw new Error('blocked: 關閉預算煞車前，請先勾選了解風險');
      }
      settings.budget = validatedBudget;
      if (turningOff) {
        budgetMessage = `預算煞車已關閉：${BUDGET_DISABLE_RISK_NOTICE}`;
      } else if (previousBudget.enabled === false && validatedBudget.enabled === true) {
        budgetMessage = '預算煞車已開啟。';
      }
    }
    if (payload.push !== undefined) {
      if (!isPlainObject(payload.push)) throw new TypeError('推送設定格式不正確');
      if (payload.push.browserNotification !== undefined) {
        if (typeof payload.push.browserNotification !== 'boolean') throw new TypeError('瀏覽器通知開關格式不正確');
        if (payload.push.browserNotification === true
            && payload.push.userConfirmed !== true && previous.push.browserNotification !== true) {
          throw new Error('blocked: browser system notifications require the user to enable them explicitly');
        }
        settings.push.browserNotification = payload.push.browserNotification;
      }
      if (payload.push.emailAddress !== undefined) {
        if (payload.push.emailAddress === null || payload.push.emailAddress === '') {
          settings.push.emailAddress = null;
        } else if (typeof payload.push.emailAddress !== 'string'
            || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.push.emailAddress.trim())) {
          throw new TypeError('Email 欄位格式不正確（只保留欄位，未實作寄送）');
        } else {
          settings.push.emailAddress = payload.push.emailAddress.trim();
        }
      }
      if (payload.push.webhookUrl !== undefined) {
        if (payload.push.webhookUrl === null || payload.push.webhookUrl === '') {
          settings.push.webhookUrl = null;
        } else if (typeof payload.push.webhookUrl !== 'string') {
          throw new TypeError('Webhook 欄位格式不正確（只保留欄位，未實作外送）');
        } else {
          let parsed;
          try { parsed = new URL(payload.push.webhookUrl.trim()); } catch { throw new TypeError('Webhook 欄位不是有效網址'); }
          if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
            throw new TypeError('Webhook 欄位只接受不含帳密的 https 網址');
          }
          settings.push.webhookUrl = parsed.toString();
        }
      }
      if (payload.push.email?.enabled === true || payload.push.webhook?.enabled === true) {
        throw new Error('blocked: email and webhook delivery are not implemented; only the setting fields are kept');
      }
    }
    if (payload.platforms !== undefined) {
      if (!isPlainObject(payload.platforms)) throw new TypeError('平台設定格式不正確');
      const next = payload.platforms;
      const unknownPlatform = Object.keys(next).filter((key) => !Object.hasOwn(PLATFORM_DEFAULTS, key));
      if (unknownPlatform.length > 0) {
        throw new TypeError(`不支援的平台欄位：${unknownPlatform.join(', ')}`);
      }
      if (next.xDailyBudgetUsd !== undefined) {
        if (typeof next.xDailyBudgetUsd !== 'number' || !Number.isFinite(next.xDailyBudgetUsd)
            || next.xDailyBudgetUsd < 0 || next.xDailyBudgetUsd > 100000) {
          throw new TypeError('X 每日費用上限必須是 0 到 100000 之間的數字');
        }
        settings.platforms.xDailyBudgetUsd = next.xDailyBudgetUsd;
      }
      if (next.xWriteCostsUsd !== undefined) {
        if (!isPlainObject(next.xWriteCostsUsd)) throw new TypeError('X 成本設定格式不正確');
        const unknown = Object.keys(next.xWriteCostsUsd)
          .filter((key) => !X_WRITE_COST_KEYS.includes(key));
        if (unknown.length > 0) throw new TypeError(`不支援的 X 成本欄位：${unknown.join(', ')}`);
        const merged = { ...settings.platforms.xWriteCostsUsd };
        for (const key of X_WRITE_COST_KEYS) {
          if (next.xWriteCostsUsd[key] === undefined) continue;
          const value = next.xWriteCostsUsd[key];
          if (typeof value !== 'number' || !Number.isFinite(value)
              || value < 0.001 || value > 1000) {
            throw new TypeError('X 成本必須是 0.001 到 1000 之間的數字');
          }
          merged[key] = value;
        }
        settings.platforms.xWriteCostsUsd = merged;
      }
      for (const key of ['youtubeKeywords', 'xKeywords']) {
        if (next[key] !== undefined) settings.platforms[key] = cleanStringList(next[key], `平台設定 ${key}`, 20);
      }
      if (next.xTrackedAccounts !== undefined) {
        const accounts = cleanStringList(next.xTrackedAccounts, 'X 追蹤帳號', 20);
        if (accounts.some((account) => !/^[0-9]{1,30}$/.test(account))) {
          throw new TypeError('X 追蹤帳號需填數字帳號 ID（每行一個）');
        }
        settings.platforms.xTrackedAccounts = accounts;
      }
      for (const key of ['facebookPageId', 'instagramAccountId', 'threadsAccountId']) {
        if (next[key] !== undefined) {
          if (next[key] === null || next[key] === '') settings.platforms[key] = null;
          else if (typeof next[key] !== 'string' || !/^[0-9]{1,30}$/.test(next[key].trim())) {
            throw new TypeError('平台帳號 ID 必須是數字');
          } else settings.platforms[key] = next[key].trim();
        }
      }
    }
    const envWrites = [];
    if (payload.credentials !== undefined) {
      if (!isPlainObject(payload.credentials)) throw new TypeError('憑據欄位格式不正確');
      const byKey = new Map(CREDENTIAL_NAMES.map(([envName, key]) => [key, envName]));
      for (const [key, raw] of Object.entries(payload.credentials)) {
        if (!byKey.has(key)) throw new TypeError(`不支援的憑據欄位：${key}`);
        if (raw === null || raw === '') continue;
        if (typeof raw !== 'string' || raw.trim() === '') throw new TypeError('憑據格式不正確');
        const value = raw.trim();
        if (/\s/.test(value)) throw new TypeError('憑據不能包含空白');
        envWrites.push([byKey.get(key), value]);
      }
    }
    let newKey = null;
    if (payload.modelApiKey !== undefined && payload.modelApiKey !== null && payload.modelApiKey !== '') {
      if (typeof payload.modelApiKey !== 'string' || payload.modelApiKey.trim() === '') {
        throw new TypeError('API 金鑰格式不正確');
      }
      newKey = payload.modelApiKey.trim();
      if (/\s/.test(newKey)) throw new TypeError('API 金鑰不能包含空白');
      envWrites.push(['MODEL_API_KEY', newKey]);
    }
    if (payload.platforms?.xDailyBudgetUsd !== undefined) {
      envWrites.push([BUDGET_ENV_NAME, String(settings.platforms.xDailyBudgetUsd)]);
    }
    const modelChanged = previous.provider !== settings.provider
      || previous.model !== settings.model
      || (previous.baseUrl ?? null) !== (settings.baseUrl ?? null)
      || Boolean(previous.allowCustomLocalEndpoint) !== Boolean(settings.allowCustomLocalEndpoint)
      || newKey !== null;
    this.state.settings = settings;
    if (quietChanged) this.state.pendingQuietHours = null;
    let identityMessage = null;
    if (previous.wellbeing.identityReminder !== settings.wellbeing.identityReminder) {
      if (settings.wellbeing.identityReminder) {
        this.#activateIdentityReminder('enabled', toDate(now, 'now'));
        identityMessage = 'AI 身分提醒已開啟。';
      } else {
        this.state.identityReminder = {
          ...this.state.identityReminder,
          active: false,
          reason: 'disabled',
        };
        identityMessage = `AI 身分提醒已關閉：${AI_IDENTITY_REMINDER_OFF_CONSEQUENCE}`;
      }
    }
    for (const [envName, value] of envWrites) this.#environment[envName] = value;
    try {
      this.#reloadCompanion(lifeSnapshot, { preferSettings: true });
      if (this.#envPath && envWrites.length > 0) {
        await writeLocalEnvironmentValuesQueued(this.#envPath, envWrites);
      }
    } catch (error) {
      this.state.settings = previous;
      this.state.pendingQuietHours = previousPendingQuietHours;
      this.#environment = previousEnvironment;
      this.#reloadCompanion(lifeSnapshot);
      throw error;
    }
    for (const scene of ['sleep', 'daily']) {
      this.requestTracker.setEnabled(scene, settings.requests[scene].enabled);
    }
    let wakeMessage = null;
    const budgetRecovered = this.state.sleep.sleeping && this.state.sleep.reason === 'budget'
      && this.companion.model && this.#budgetActionLevel(now).level !== 'sleep';
    if (this.state.sleep.sleeping && this.companion.model && (modelChanged || budgetRecovered)) {
      const result = await this.#tryWake({ now, force: true });
      if (result.woke) {
        wakeMessage = budgetRecovered && this.#budgetState(now).level !== 'sleep'
          ? '預算已恢復，角色醒來了。' : '模型已可用，角色醒來了。';
      }
    }
    this.save();
    const message = [budgetMessage, identityMessage, wakeMessage].filter(Boolean).join(' ')
      || '設定已儲存。';
    return { message, state: this.snapshot() };
  }

  start() {
    if (this.#proactiveIntervalMs <= 0 || this.#timer) return;
    this.#timer = this.#timers.setInterval(() => {
      this.tickLife().catch(() => {});
    }, this.#proactiveIntervalMs);
    if (typeof this.#timer?.unref === 'function') this.#timer.unref();
  }

  close() {
    if (this.#timer) {
      this.#timers.clearInterval(this.#timer);
      this.#timer = null;
    }
    if (this.#initialized) this.save();
  }

  snapshot() {
    const settings = this.state.settings;
    const policy = this.#writePolicy();
    const now = this.#now();
    const credentialFlags = Object.fromEntries(CREDENTIAL_NAMES.map(([envName, key]) => [key, Boolean(this.#environment[envName])]));
    const noticeAcknowledged = this.state.writeControl.noticeAcknowledged === true;
    const records = this.companion.writes.list();
    const draftView = (record) => this.#draftView(record);
    const pushSettings = this.#lifeLoop.pushSettings;
    const budgetSummary = usageSummary({
      settings: settings.budget,
      usage: this.state.usage,
      now,
      timezone: settings.timezone ?? null,
    });
    const brakeApplies = !this.#isLocalProvider();
    if (!brakeApplies) budgetSummary.level = 'normal';
    return {
      persona: this.persona ? {
        name: this.persona.name,
        description: this.persona.personality?.description ?? null,
        timezone: this.persona.schedule?.timezone ?? null,
        activeWindows: this.persona.schedule?.activeWindows ?? [],
      } : null,
      timezone: {
        value: settings.timezone ?? null,
        source: settings.timezoneSource ?? null,
        detected: settings.timezoneSource === 'detected',
        requiresSelection: !settings.timezone,
        options: [...listTimeZones()],
      },
      model: {
        provider: settings.provider,
        model: settings.model,
        baseUrl: settings.provider === 'local' ? settings.baseUrl : null,
        allowCustomLocalEndpoint: Boolean(settings.allowCustomLocalEndpoint),
        hasApiKey: Boolean(this.#environment.MODEL_API_KEY),
        error: this.modelError,
        errorRecord: this.modelErrorInfo
          ? createErrorRecord({
            category: this.modelErrorInfo.category,
            at: this.modelErrorInfo.errorAt ?? now,
            platform: settings.provider ?? 'model',
            surface: ERROR_SURFACES.settings,
          })
          : null,
        writeEnabled: policy.enabled,
        readOnly: !policy.enabled,
      },
      write: {
        disclosure: WRITE_DISCLOSURE,
        policy,
        controlState: { ...this.state.writeControl },
        notice: {
          firstRun: writeNoticeRequirement({ timing: 'first-run', noticeAcknowledged }),
          settings: writeNoticeRequirement({ timing: 'settings', noticeAcknowledged }),
          enable: writeNoticeRequirement({ timing: 'enable', noticeAcknowledged }),
        },
        mode: settings.writeMode,
        pendingDrafts: records.filter((record) => record.status === 'pending').map(draftView),
        unknownDrafts: records.filter((record) => record.status === 'unknown').map(draftView),
        journal: records.slice(-20).map(draftView),
      },
      settings: {
        writeMode: settings.writeMode,
        proactiveFrequency: settings.proactiveFrequency,
        timezone: settings.timezone ?? null,
        timezoneSource: settings.timezoneSource ?? null,
        nickname: { ...settings.nickname },
        replyReview: { ...settings.replyReview },
        taste: { ...settings.taste },
        push: { ...settings.push },
        wellbeing: { ...settings.wellbeing },
        budget: { ...settings.budget },
        life: JSON.parse(JSON.stringify(settings.life)),
        platforms: {
          ...settings.platforms,
          youtubeKeywords: [...settings.platforms.youtubeKeywords],
          xTrackedAccounts: [...settings.platforms.xTrackedAccounts],
          xKeywords: [...settings.platforms.xKeywords],
          xWriteCostsUsd: { ...settings.platforms.xWriteCostsUsd },
        },
      },
      credentials: {
        ...credentialFlags,
        hasYoutube: Boolean(credentialFlags.youtubeApiKey || credentialFlags.youtubeAccessToken
          || (credentialFlags.youtubeClientId && credentialFlags.youtubeClientSecret && credentialFlags.youtubeRefreshToken)),
        hasX: Boolean(credentialFlags.xBearerToken
          || (credentialFlags.xClientId && credentialFlags.xClientSecret && credentialFlags.xRefreshToken)),
        hasFacebook: Boolean(credentialFlags.metaFacebookPageToken || credentialFlags.metaAccessToken),
        hasInstagram: Boolean(credentialFlags.metaInstagramAccessToken || credentialFlags.metaAccessToken),
        hasThreads: Boolean(credentialFlags.metaThreadsAccessToken || credentialFlags.metaAccessToken),
      },
      life: {
        writeMode: settings.writeMode,
        proactiveFrequency: settings.proactiveFrequency,
        timezone: settings.timezone ?? null,
        pendingQuietHours: this.state.pendingQuietHours
          ? { ...this.state.pendingQuietHours } : null,
        proactive: {
          frequency: this.#lifeLoop.proactive.frequency,
          level: this.#lifeLoop.proactive.level,
          ignoredStreak: this.#lifeLoop.proactive.ignoredStreak,
          lastContactAt: this.#lifeLoop.proactive.lastContactAt,
          lastUserAt: this.#lifeLoop.proactive.lastUserAt,
        },
        taste: this.#lifeLoop.taste.settings,
        push: pushSettings,
        pushCapabilities: { localPage: true, browserNotification: true, email: false, webhook: false },
        recallEnabled: {
          shortTerm: this.#lifeLoop.memory.recallEnabled('shortTerm'),
          longTerm: this.#lifeLoop.memory.recallEnabled('longTerm'),
          diary: this.#lifeLoop.memory.recallEnabled('diary'),
        },
        policy: JSON.parse(JSON.stringify(this.#lifeLoop.policy)),
        memoryEntries: {
          shortTerm: this.#lifeLoop.memory.list('shortTerm', now).map((entry) => ({ ...entry })),
          longTerm: this.#lifeLoop.memory.list('longTerm', now).map((entry) => ({ ...entry })),
          diary: this.#lifeLoop.memory.list('diary', now).map((entry) => ({ ...entry })),
        },
        lastShare: this.state.lastShare ? { ...this.state.lastShare } : null,
        sleeping: this.#lifeLoop.sleeping,
      },
      windowsill: {
        today: this.#lifeLoop.todayFootprint(now),
        days: this.#lifeLoop.windowsill.days(),
      },
      lifeEvents: {
        recent: this.#lifeEvents ? this.#lifeEvents.recent(5) : [],
        openThreads: this.#lifeEvents ? this.#lifeEvents.openThreads(3) : [],
        cap: this.#lifeEvents ? this.#lifeEvents.cap(this.#hasModel()) : 750,
      },
      nextStep: {
        model: this.nextStepView('model', now),
        world: this.nextStepView('world', now),
      },
      lastPush: this.state.lastPush ? { ...this.state.lastPush } : null,
      dream: this.state.dream ? { ...this.state.dream, sourceDates: [...this.state.dream.sourceDates] } : null,
      notes: this.state.notes.slice(-50).map((note) => ({ ...note })),
      stickers: this.listStickers(),
      profiles: this.listProfiles(),
      requests: {
        sleep: this.requestTracker.status('sleep'),
        daily: this.requestTracker.status('daily'),
      },
      identityReminder: this.#identityReminderView(),
      sleep: { ...this.state.sleep },
      budget: { ...budgetSummary, brakeApplies },
      messages: this.state.messages.map((message) => ({ ...message })),
      wellbeingEvents: this.state.wellbeingEvents.map((event) => ({ ...event })),
      stats: { ...this.state.stats },
      diaryCount: this.state.diary.length,
      warning: this.warning,
      now: now.toISOString(),
    };
  }
}

function json(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
  });
  res.end(text);
}

async function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const error = new Error('request body is too large');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (total === 0) return {};
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!isPlainObject(value)) throw new Error('body must be an object');
    return value;
  } catch {
    const error = new Error('request body must be valid JSON');
    error.statusCode = 400;
    throw error;
  }
}

function tokenMatches(expected, actual) {
  if (typeof actual !== 'string') return false;
  const left = Buffer.from(expected);
  const right = Buffer.from(actual);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Start the loopback-only HTTP server. It binds 127.0.0.1 only; the page is
 * self-contained and every API call requires the per-run token header.
 */
export async function startLocalHost(options = {}) {
  const host = new LocalCompanionHost({ ...options, allowTickNow: options.allowTickNow === true });
  const port = Number.isInteger(options.port) && options.port >= 0 ? options.port : 0;
  let boundPort = null;
  const server = createServer(async (req, res) => {
    // A fresh nonce per response lets the inline page script and stylesheet
    // run without allowing injected inline script/style through unsafe-inline.
    const nonce = randomBytes(18).toString('base64');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-frame-options', 'DENY');
    res.setHeader('content-security-policy',
      `default-src 'self'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; img-src 'self'; media-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`);
    let releaseProfileWork = null;
    try {
      const remote = req.socket.remoteAddress ?? '';
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote)) {
        json(res, 403, { error: 'loopback only' });
        return;
      }
      const hostHeader = String(req.headers.host ?? '').split(':')[0].toLowerCase();
      if (!['127.0.0.1', 'localhost'].includes(hostHeader)) {
        json(res, 403, { error: 'invalid host' });
        return;
      }
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/') {
        const html = renderLocalHostHtml({ token: host.token, nonce });
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'content-length': Buffer.byteLength(html),
        });
        res.end(html);
        return;
      }
      const assetRoutes = {
        '/assets/host-character-idle.mp4': ['host-character-idle.mp4.b64', 'video/mp4'],
        '/assets/host-character-8bit.webp': ['host-character-8bit.webp', 'image/webp'],
      };
      if (req.method === 'GET' && Object.hasOwn(assetRoutes, url.pathname)) {
        const [fileName, contentType] = assetRoutes[url.pathname];
        const assetPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', fileName);
        let content;
        try { content = fileName.endsWith('.b64') ? Buffer.from(readFileSync(assetPath, 'utf8'), 'base64') : readFileSync(assetPath); } catch { res.writeHead(404); res.end(); return; }
        const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
        if (range && (range[1] !== '' || range[2] !== '')) {
          let start = range[1] === '' ? Math.max(0, content.length - Number(range[2])) : Number(range[1]);
          let end = range[1] === '' ? content.length - 1 : (range[2] === '' ? content.length - 1 : Math.min(Number(range[2]), content.length - 1));
          if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= content.length) {
            res.writeHead(416, { 'content-range': `bytes */${content.length}` }); res.end(); return;
          }
          const chunk = content.subarray(start, end + 1);
          res.writeHead(206, { 'content-type': contentType, 'content-length': chunk.length, 'content-range': `bytes ${start}-${end}/${content.length}`, 'accept-ranges': 'bytes' });
          res.end(chunk); return;
        }
        res.writeHead(200, { 'content-type': contentType, 'content-length': content.length, 'accept-ranges': 'bytes' });
        res.end(content); return;
      }
      if (req.method === 'POST' && url.pathname !== '/api/profiles/switch') {
        releaseProfileWork = host.beginProfileWork();
      }
      if (!url.pathname.startsWith('/api/')) {
        json(res, 404, { error: 'not found' });
        return;
      }
      if (!tokenMatches(host.token, req.headers['x-ucp-token'])) {
        json(res, 403, { error: 'invalid local token' });
        return;
      }
      const origin = req.headers.origin;
      if (origin) {
        const allowed = [`http://127.0.0.1:${boundPort}`, `http://localhost:${boundPort}`];
        if (!allowed.includes(origin)) {
          json(res, 403, { error: 'invalid origin' });
          return;
        }
      }
      if (req.method === 'GET' && url.pathname === '/api/state') {
        json(res, 200, host.snapshot());
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/chat') {
        const body = await readJsonBody(req);
        const result = await host.chat(body.text);
        json(res, 200, { ...result, state: result.state ?? host.snapshot() });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/self-test') {
        const body = await readJsonBody(req);
        json(res, 200, await host.selfTest(body.platform));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/settings') {
        const body = await readJsonBody(req);
        const result = await host.updateSettings(body);
        json(res, 200, result);
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/budget/token-only') {
        json(res, 200, await host.budgetTokenOnly());
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/wake') {
        const result = await host.wake();
        json(res, 200, result);
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/identity-reminder/dismiss') {
        json(res, 200, host.dismissIdentityReminder());
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/windowsill') {
        const date = url.searchParams.get('date');
        json(res, 200, host.windowsillDay(date || null));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/write-control') {
        const body = await readJsonBody(req);
        const result = await host.controlWrites(body.action, { confirmNotice: body.confirmNotice === true });
        json(res, 200, result);
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/drafts/confirm') {
        const body = await readJsonBody(req);
        json(res, 200, await host.confirmDraft(body.id));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/drafts/discard') {
        const body = await readJsonBody(req);
        json(res, 200, host.discardDraft(body.id));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/drafts/resolve-unknown') {
        const body = await readJsonBody(req);
        json(res, 200, host.resolveUnknownDraft(body.id, { resolution: body.resolution, remoteId: body.remoteId ?? null }));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/appointments') {
        const body = await readJsonBody(req);
        json(res, 200, host.scheduleAppointment({ at: body.at, activity: body.activity, note: body.note ?? null }));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/memory-recall') {
        const body = await readJsonBody(req);
        json(res, 200, host.setRecallEnabled(body.type, body.enabled === true));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/bedtime') {
        json(res, 200, await host.bedtime());
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/life/tick') {
        // A client-supplied clock must not move the budget day boundary or
        // wake a sleeping companion; the tick always uses the host clock.
        await readJsonBody(req);
        const summary = await host.tickLife();
        json(res, 200, { message: '生活閉環已檢查。', summary, state: host.snapshot() });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/memory/pin') {
        const body = await readJsonBody(req);
        json(res, 200, host.pinMemory(body.type, body.id, body.pinned));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/memory/export') {
        const format = url.searchParams.get('format') === 'markdown' ? 'markdown' : 'json';
        json(res, 200, host.exportMemory(format));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/memory/import') {
        const body = await readJsonBody(req, MAX_IMPORT_BODY_BYTES);
        json(res, 200, host.importMemory(body.content ?? body));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/notes') {
        json(res, 200, { notes: host.listNotes(), state: host.snapshot() });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/notes') {
        const body = await readJsonBody(req);
        json(res, 200, host.addNote({ text: body.text }));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/stickers') {
        json(res, 200, { stickers: host.listStickers() });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/stickers/add') {
        const body = await readJsonBody(req, MAX_IMPORT_BODY_BYTES);
        json(res, 200, host.addSticker({
          sourcePath: body.sourcePath ?? null,
          dataBase64: body.dataBase64 ?? null,
          fileName: body.fileName ?? null,
          name: body.name ?? null,
          emotion: body.emotion ?? null,
        }));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/stickers/delete') {
        const body = await readJsonBody(req);
        json(res, 200, host.deleteSticker(body.id));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/stickers/check') {
        const body = await readJsonBody(req);
        json(res, 200, host.checkStickerForPlatform(body.id));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/profiles') {
        json(res, 200, { profiles: host.listProfiles(), active: host.profileId });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/profiles/create') {
        const body = await readJsonBody(req);
        json(res, 200, host.createProfile(body.id, { name: body.name ?? null }));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/profiles/switch') {
        const body = await readJsonBody(req);
        json(res, 200, host.switchProfile(body.id));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/drafts/platform') {
        const body = await readJsonBody(req);
        json(res, 200, await host.submitPlatformDraft(body.draft, { mode: body.mode ?? null }));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/drafts/preview') {
        const body = await readJsonBody(req);
        json(res, 200, host.previewDraft(body.id));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/drafts/edit') {
        const body = await readJsonBody(req);
        json(res, 200, host.editDraft(body.id, { text: body.text }));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/drafts/approve') {
        const body = await readJsonBody(req);
        json(res, 200, await host.approveDraft(body.id));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/drafts/reject') {
        const body = await readJsonBody(req);
        json(res, 200, host.rejectDraft(body.id));
        return;
      }
      json(res, 404, { error: 'not found' });
    } catch (error) {
      const status = Number.isInteger(error?.statusCode) ? error.statusCode : 400;
      const info = safeErrorInfo(classifySafeError(error));
      json(res, status, {
        error: info.message,
        errorCategory: info.category,
        errorTitle: info.title,
        errorAdvice: info.advice,
        errorReminder: info.reminder,
      });
    } finally {
      releaseProfileWork?.();
    }
  });
  await new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      boundPort = server.address().port;
      resolvePromise();
    });
  });
  host.start();
  const url = `http://127.0.0.1:${boundPort}/`;
  return {
    host,
    server,
    port: boundPort,
    url,
    async close() {
      try {
        host.close();
      } finally {
        await new Promise((resolvePromise) => {
          server.close(() => resolvePromise());
          server.closeAllConnections?.();
        });
      }
    },
  };
}
