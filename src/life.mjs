import { MoodState, SafetyGate, Schedule, ShareDesire, validateSourceUrl } from './core.mjs';
import { ERROR_LABELS, ERROR_SURFACES, createErrorRecord, normalizeErrorCategoryLabel } from './safe-errors.mjs';
import { assessUserWellbeing } from './wellbeing.mjs';
import {
  addLocalDays, getZonedParts, isMinuteInRange, localDateKey as zonedLocalDateKey,
  minuteOfDay, requireTimeZone, zonedTimeToDate,
} from './time.mjs';

// Life-loop core: pure logic only (no node:http, node:fs, node:os, no
// network requests, no screen). The host calls these functions on a timer,
// performs fetches and rendering, and reports results back as facts. Every
// decision here returns a reason code and data; the host records it and
// feeds outcomes back so memory, taste, and mood stay current.
//
// Scope: wake windows, content decisions (record/share/post/silence),
// taste profile, share threshold and cooldowns, windowsill footprint by
// day, proactive contact policy, typed memory with retention and recall
// switches, self-scheduled local appointments, push settings, and
// snapshot/restore for continuity across restarts.

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WAKE_HISTORY_RETENTION_DAYS = 14;

const LIFE_PLATFORMS = Object.freeze(['youtube', 'x', 'facebook', 'instagram', 'threads']);
const LIFE_SOURCE_PLATFORMS = Object.freeze([...LIFE_PLATFORMS, 'local']);

export const PROACTIVE_FREQUENCY_LEVELS = Object.freeze({
  restraint: Object.freeze({
    label: '節制', dailyLimit: 1, minIntervalMs: 12 * HOUR_MS, cooldownMs: 24 * HOUR_MS,
  }),
  standard: Object.freeze({
    label: '標準', dailyLimit: 3, minIntervalMs: 4 * HOUR_MS, cooldownMs: 6 * HOUR_MS,
  }),
  active: Object.freeze({
    label: '積極', dailyLimit: 6, minIntervalMs: 90 * MINUTE_MS, cooldownMs: 2 * HOUR_MS,
  }),
});

export const PROACTIVE_TRIGGERS = Object.freeze([
  'share-threshold', 'long-silence', 'appointment-due', 'wake-check-in',
]);

export const PROACTIVE_DEFAULTS = Object.freeze({
  defaultLevel: 'restraint',
  levels: PROACTIVE_FREQUENCY_LEVELS,
  quietHours: Object.freeze({ start: '22:30', end: '07:30' }),
  ignoreAfterMs: 24 * HOUR_MS,
  ignoreBackoffMultiplier: 2,
  ignoreMaxMultiplier: 4,
  longSilenceMs: 24 * HOUR_MS,
  alwaysOn: true,
  hasOffSwitch: false,
  localChatPrimary: true,
  pushSummaryOnly: true,
});

export const SHARE_POLICY = Object.freeze({
  scoreMin: 0,
  scoreMax: 100,
  threshold: 60,
  recordThreshold: 30,
  topicCooldownMs: 7 * DAY_MS,
});

export const WAKE_POLICY = Object.freeze({
  windows: Object.freeze([
    Object.freeze({ start: '09:00', end: '11:30' }),
    Object.freeze({ start: '19:00', end: '22:00' }),
  ]),
  maxWakesPerWindow: 1,
  maxWakesPerDay: 2,
  avoidTopOfHourMinutes: 10,
  skipChance: 0.2,
  wakeActions: Object.freeze(['browse', 'organize']),
  bedtimeAction: 'diary',
});

export const FETCH_LIMITS = Object.freeze({
  youtube: Object.freeze({
    searchKeywordsMax: 2,
    resultsPerKeyword: 10,
    subscriptionVideosMax: 10,
    commentsPerVideoMax: 3,
    maxVideosWithComments: 3,
    dailyUnitLimit: 10_000,
    dailySearchLimit: 100,
  }),
  x: Object.freeze({
    trackedAccountsMax: 10,
    keywordItemsMax: 10,
    defaultEnabled: false,
    defaultDailyBudgetUsd: 0,
  }),
  meta: Object.freeze({ perPlatformMax: 10, personalAccounts: false }),
  perPlatformPerWakeMax: 30,
});

export const WRITE_LIMITS = Object.freeze({
  defaultMode: 'pending',
  modes: Object.freeze(['pending', 'auto']),
  dailyPlatformPostLimit: 2,
  dailyTotalPostLimit: 3,
});

export const MEMORY_POLICY = Object.freeze({
  types: Object.freeze({
    shortTerm: Object.freeze({ retentionDays: 14, maxRecall: 5 }),
    longTerm: Object.freeze({ retentionDays: null, maxEntries: 200, maxRecall: 8 }),
    diary: Object.freeze({ retentionDays: 90, maxRecall: 3 }),
  }),
  // Recall weight = max(minWeight, 0.5 ** (ageDays / halfLifeDays)).
  // Pinned entries always weigh pinWeight and are never pruned or evicted.
  decay: Object.freeze({ halfLifeDays: 30, minWeight: 0.05, pinWeight: 1 }),
  recallEnabledByDefault: Object.freeze({ shortTerm: true, longTerm: true, diary: true }),
});

export const APPOINTMENT_POLICY = Object.freeze({
  maxPending: 3,
  minIntervalMs: 30 * MINUTE_MS,
  activities: Object.freeze(['browse', 'organize', 'diary', 'chat']),
  platformPosting: false,
});

export const PUSH_POLICY = Object.freeze({
  defaultChannel: 'local-page',
  channels: Object.freeze(['local-page', 'browser-notification']),
  browserNotificationDefault: false,
  emailImplemented: false,
  webhookImplemented: false,
  externalDeliveryEnabled: false,
});

export const TASTE_POLICY = Object.freeze({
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
  responseMoodDelta: Object.freeze({ like: 0.2, dislike: -0.2, ignore: -0.05 }),
  responseTopicDelta: Object.freeze({ like: 1, dislike: -1, ignore: -0.2 }),
});
const TASTE_POLICY_KEYS = Object.freeze(Object.keys(TASTE_POLICY));

function normalizeTastePolicy(input = null) {
  if (input === null || input === undefined) return TASTE_POLICY;
  if (!isPlainObject(input)) throw new TypeError('taste policy must be an object');
  for (const key of Object.keys(input)) {
    if (!TASTE_POLICY_KEYS.includes(key)) throw new TypeError(`unknown taste policy key: ${key}`);
  }
  const number = (key, min, max, { integer = false } = {}) => {
    const value = input[key] ?? TASTE_POLICY[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
      throw new TypeError(`taste policy ${key} must be ${min} to ${max}`);
    }
    if (integer && !Number.isInteger(value)) {
      throw new TypeError(`taste policy ${key} must be an integer`);
    }
    return value;
  };
  const delta = (key, min, max) => {
    const raw = input[key] ?? {};
    if (!isPlainObject(raw)) throw new TypeError(`taste policy ${key} must be an object`);
    for (const name of Object.keys(raw)) {
      if (!['like', 'dislike', 'ignore'].includes(name)) {
        throw new TypeError(`unknown taste policy ${key} key: ${name}`);
      }
    }
    const result = {};
    for (const name of ['like', 'dislike', 'ignore']) {
      const value = raw[name] ?? TASTE_POLICY[key][name];
      if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
        throw new TypeError(`taste policy ${key}.${name} must be ${min} to ${max}`);
      }
      result[name] = value;
    }
    return Object.freeze(result);
  };
  const topicScoreMin = number('topicScoreMin', -100, 0);
  const topicScoreMax = number('topicScoreMax', 0, 100);
  if (topicScoreMin > topicScoreMax) {
    throw new TypeError('taste policy topicScoreMin must not exceed topicScoreMax');
  }
  return Object.freeze({
    baseScore: number('baseScore', 0, 100),
    likedKeywordBonus: number('likedKeywordBonus', 0, 100),
    likedKeywordMaxMatches: number('likedKeywordMaxMatches', 1, 20, { integer: true }),
    likedAccountBonus: number('likedAccountBonus', 0, 100),
    topicScoreStep: number('topicScoreStep', 0, 100),
    topicScoreMin,
    topicScoreMax,
    shareDesireBonusMax: number('shareDesireBonusMax', 0, 100),
    moodBonusMax: number('moodBonusMax', 0, 100),
    freshnessBonusMax: number('freshnessBonusMax', 0, 100),
    freshnessHalfLifeDays: number('freshnessHalfLifeDays', 0.01, 365),
    responseMoodDelta: delta('responseMoodDelta', -1, 1),
    responseTopicDelta: delta('responseTopicDelta', -10, 10),
  });
}

export const LIFE_DEFAULTS = Object.freeze({
  proactive: PROACTIVE_DEFAULTS,
  share: SHARE_POLICY,
  wake: WAKE_POLICY,
  fetch: FETCH_LIMITS,
  writes: WRITE_LIMITS,
  memory: MEMORY_POLICY,
  appointments: APPOINTMENT_POLICY,
  push: PUSH_POLICY,
  taste: TASTE_POLICY,
});

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function requireText(value, name) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${name} must be a non-empty string`);
  }
  return value.trim();
}

function requireFiniteNumber(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
  return value;
}

function requireValidDate(value, name) {
  const date = value instanceof Date ? value : new Date(value);
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new TypeError(`${name} must be a valid date`);
  }
  return date;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function parseTimeToMinutes(value, name) {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    throw new TypeError(`${name} must use HH:MM`);
  }
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

function normalizeQuietHours(input) {
  if (!isPlainObject(input)) throw new TypeError('quietHours must be an object');
  const startMinute = parseTimeToMinutes(input.start, 'quietHours.start');
  const endMinute = parseTimeToMinutes(input.end, 'quietHours.end');
  if (startMinute === endMinute) throw new TypeError('quietHours start and end must differ');
  return Object.freeze({ start: input.start, end: input.end, startMinute, endMinute });
}

function localDateKey(date, timeZone = null) {
  return zonedLocalDateKey(date, timeZone);
}

function normalizeTitle(title) {
  return String(title).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function normalizeList(value, name, gate) {
  if (value === null || value === undefined) return Object.freeze([]);
  let items;
  if (typeof value === 'string') {
    items = value.split(/[,，、\n]/);
  } else if (Array.isArray(value)) {
    items = value;
  } else {
    throw new TypeError(`${name} must be an array or a comma-separated string`);
  }
  const seen = new Set();
  const list = [];
  for (const raw of items) {
    if (typeof raw !== 'string') throw new TypeError(`${name} entries must be strings`);
    const text = raw.trim();
    if (text === '') continue;
    if (text.length > 100) throw new TypeError(`${name} entry is too long`);
    gate.assertSafeText(text);
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(text);
  }
  return Object.freeze(list);
}

function normalizeLifeSource(source, gate, now) {
  if (!isPlainObject(source)) throw new TypeError('source is required');
  const platform = requireText(source.platform, 'source.platform').toLowerCase();
  if (!LIFE_SOURCE_PLATFORMS.includes(platform)) {
    throw new TypeError(`unsupported source.platform: ${platform}`);
  }
  const id = requireText(String(source.id ?? ''), 'source.id');
  gate.assertSafeText(id);
  let url = null;
  if (platform === 'local') {
    if (source.url !== undefined && source.url !== null && source.url !== '') {
      throw new TypeError('local source must not include a url');
    }
  } else {
    url = validateSourceUrl(platform, source.url ?? null);
    if (url) gate.assertSafeText(url);
  }
  let observedAt;
  if (source.observedAt === undefined || source.observedAt === null) {
    observedAt = now;
  } else {
    observedAt = requireValidDate(source.observedAt, 'source.observedAt');
  }
  if (observedAt.getTime() < Date.UTC(2000, 0, 1)) {
    throw new TypeError('source.observedAt is implausibly old');
  }
  if (observedAt.getTime() > now.getTime() + 5 * 60 * 1000) {
    throw new TypeError('source.observedAt must not be in the future');
  }
  return Object.freeze({ platform, id, url, observedAt: observedAt.toISOString() });
}

function copySource(source) {
  return source ? { ...source } : null;
}

/**
 * LifeSchedule extends the core Schedule with wake-window planning:
 * random wake times inside each window, never within ten minutes of the
 * top of the hour, one wake per window, two per day, and the usual skip
 * chance. Inherited isAwake()/shouldWake() behavior is unchanged.
 */
export class LifeSchedule extends Schedule {
  #maxWakesPerWindow;
  #maxWakesPerDay;
  #avoidTopOfHourMinutes;
  #quietHours;
  #quietStartMinute;
  #quietEndMinute;

  constructor({
    windows = WAKE_POLICY.windows,
    skipChance = WAKE_POLICY.skipChance,
    maxWakesPerWindow = WAKE_POLICY.maxWakesPerWindow,
    maxWakesPerDay = WAKE_POLICY.maxWakesPerDay,
    avoidTopOfHourMinutes = WAKE_POLICY.avoidTopOfHourMinutes,
    timezone = null,
    quietHours = null,
  } = {}) {
    super({ windows, skipChance, timezone });
    this.#maxWakesPerWindow = requireFiniteNumber(maxWakesPerWindow, 'maxWakesPerWindow');
    this.#maxWakesPerDay = requireFiniteNumber(maxWakesPerDay, 'maxWakesPerDay');
    this.#avoidTopOfHourMinutes = requireFiniteNumber(avoidTopOfHourMinutes, 'avoidTopOfHourMinutes');
    if (!Number.isInteger(this.#maxWakesPerWindow) || this.#maxWakesPerWindow < 1) {
      throw new TypeError('maxWakesPerWindow must be a positive integer');
    }
    if (!Number.isInteger(this.#maxWakesPerDay) || this.#maxWakesPerDay < 1) {
      throw new TypeError('maxWakesPerDay must be a positive integer');
    }
    if (!Number.isInteger(this.#avoidTopOfHourMinutes)
        || this.#avoidTopOfHourMinutes < 0 || this.#avoidTopOfHourMinutes > 25) {
      throw new TypeError('avoidTopOfHourMinutes must be an integer between 0 and 25');
    }
    if (quietHours === null || quietHours === undefined) {
      this.#quietHours = null;
      this.#quietStartMinute = null;
      this.#quietEndMinute = null;
    } else {
      const normalized = normalizeQuietHours(quietHours);
      this.#quietHours = Object.freeze({ start: normalized.start, end: normalized.end });
      this.#quietStartMinute = normalized.startMinute;
      this.#quietEndMinute = normalized.endMinute;
    }
  }

  get maxWakesPerWindow() { return this.#maxWakesPerWindow; }
  get maxWakesPerDay() { return this.#maxWakesPerDay; }
  get avoidTopOfHourMinutes() { return this.#avoidTopOfHourMinutes; }
  get quietHours() { return this.#quietHours; }

  #isQuietMinute(minute) {
    if (this.#quietHours === null) return false;
    return isMinuteInRange(minute, this.#quietStartMinute, this.#quietEndMinute);
  }

  #windowBounds(date) {
    const timeZone = this.timezone;
    const minute = minuteOfDay(date, timeZone);
    for (let index = 0; index < this.windows.length; index += 1) {
      const { startMinute, endMinute } = this.windows[index];
      const inside = isMinuteInRange(minute, startMinute, endMinute);
      if (!inside) continue;
      const startDay = startMinute > endMinute && minute < endMinute
        ? addLocalDays(date, -1, timeZone)
        : date;
      const startParts = getZonedParts(startDay, timeZone);
      const start = zonedTimeToDate({
        year: startParts.year,
        month: startParts.month,
        day: startParts.day,
        hour: Math.floor(startMinute / 60),
        minute: startMinute % 60,
        second: 0,
      }, timeZone);
      const endDay = endMinute > startMinute ? start : addLocalDays(start, 1, timeZone);
      const endParts = getZonedParts(endDay, timeZone);
      const end = zonedTimeToDate({
        year: endParts.year,
        month: endParts.month,
        day: endParts.day,
        hour: Math.floor(endMinute / 60),
        minute: endMinute % 60,
        second: 0,
      }, timeZone);
      return { index, start, end };
    }
    return null;
  }

  windowIndexFor(date = new Date()) {
    const checked = requireValidDate(date, 'date');
    return this.#windowBounds(checked)?.index ?? null;
  }

  isQuietTime(date = new Date()) {
    const checked = requireValidDate(date, 'date');
    if (this.#quietHours === null) return false;
    return this.#isQuietMinute(minuteOfDay(checked, this.timezone));
  }

  windowKey(date = new Date(), { ignoreQuietHours = false } = {}) {
    const checked = requireValidDate(date, 'date');
    const bounds = this.#windowBounds(checked);
    if (!bounds) return null;
    if (!ignoreQuietHours && this.#isQuietMinute(minuteOfDay(checked, this.timezone))) return null;
    const day = localDateKey(bounds.start, this.timezone);
    return `${day}@${this.windows[bounds.index].start}`;
  }

  #minuteAllowed(minuteOfHour) {
    return minuteOfHour >= this.#avoidTopOfHourMinutes
      && minuteOfHour < 60 - this.#avoidTopOfHourMinutes;
  }

  /**
   * Pick a random wake time inside the window containing `date`, not
   * before `date`, avoiding the ten minutes around the top of each hour.
   * Returns a Date at minute precision, or null outside every window.
   */
  pickWakeTime(date = new Date(), random = Math.random) {
    const checked = requireValidDate(date, 'date');
    if (typeof random !== 'function') throw new TypeError('random must be a function');
    const bounds = this.#windowBounds(checked);
    if (!bounds) return null;
    const allowed = [];
    for (let time = bounds.start.getTime(); time < bounds.end.getTime(); time += MINUTE_MS) {
      if (time < checked.getTime()) continue;
      const candidate = new Date(time);
      const parts = getZonedParts(candidate, this.timezone);
      if (this.#isQuietMinute(parts.hour * 60 + parts.minute)) continue;
      if (this.#minuteAllowed(parts.minute)) allowed.push(candidate);
    }
    if (allowed.length === 0) return null;
    const value = requireFiniteNumber(random(), 'random()');
    if (value < 0 || value >= 1) throw new TypeError('random() must return a value in [0, 1)');
    return allowed[Math.floor(value * allowed.length)];
  }

  /**
   * Evaluate whether to wake at `date`. Quota-exhausted sleep never wakes
   * and never posts; ordinary sleep, outside-window, window/daily caps,
   * top-of-hour avoidance, and the skip chance are reported as reasons.
   */
  evaluateWake(date = new Date(), {
    random = Math.random,
    sleeping = false,
    quotaExhausted = false,
    wakesInWindow = 0,
    wakesToday = 0,
  } = {}) {
    const checked = requireValidDate(date, 'date');
    if (typeof random !== 'function') throw new TypeError('random must be a function');
    if (quotaExhausted === true) {
      return Object.freeze({
        wake: false, reason: 'quota-exhausted-sleeping', mayPost: false, windowKey: null,
      });
    }
    if (sleeping === true) {
      return Object.freeze({
        wake: false, reason: 'sleeping', mayPost: false, windowKey: null,
      });
    }
    const bounds = this.#windowBounds(checked);
    if (!bounds) {
      return Object.freeze({
        wake: false, reason: 'outside-window', mayPost: true, windowKey: null,
      });
    }
    if (this.#isQuietMinute(minuteOfDay(checked, this.timezone))) {
      return Object.freeze({
        wake: false, reason: 'quiet-hours', mayPost: true, windowKey: null,
      });
    }
    const windowKey = `${localDateKey(bounds.start, this.timezone)}@${this.windows[bounds.index].start}`;
    if (wakesInWindow >= this.#maxWakesPerWindow) {
      return Object.freeze({
        wake: false, reason: 'window-limit', mayPost: true, windowKey,
      });
    }
    if (wakesToday >= this.#maxWakesPerDay) {
      return Object.freeze({
        wake: false, reason: 'daily-limit', mayPost: true, windowKey,
      });
    }
    if (!this.#minuteAllowed(getZonedParts(checked, this.timezone).minute)) {
      return Object.freeze({
        wake: false, reason: 'top-of-hour', mayPost: true, windowKey,
      });
    }
    const value = requireFiniteNumber(random(), 'random()');
    if (value < 0 || value >= 1) throw new TypeError('random() must return a value in [0, 1)');
    if (value < this.skipChance) {
      return Object.freeze({
        wake: false, reason: 'skipped', mayPost: true, windowKey,
      });
    }
    return Object.freeze({
      wake: true, reason: 'wake', mayPost: true, windowKey,
    });
  }
}

function normalizeAccount(value) {
  return String(value ?? '').trim().replace(/^@/, '').toLowerCase();
}

function itemAccount(item) {
  const raw = item.account ?? item.author ?? item.channelTitle ?? item.channel ?? '';
  return normalizeAccount(raw);
}

/**
 * User-editable taste profile: liked/disliked topic keywords and account
 * names, plus accumulated topic scores from responses to proactive shares.
 */
export class TasteProfile {
  #gate;
  #policy;
  #likedKeywords;
  #dislikedKeywords;
  #likedAccounts;
  #dislikedAccounts;
  #topicScores;

  constructor({
    likedKeywords = [], dislikedKeywords = [], likedAccounts = [], dislikedAccounts = [],
    topicScores = {}, safetyGate = new SafetyGate(), policy = null,
  } = {}) {
    if (!(safetyGate instanceof SafetyGate)) throw new TypeError('safetyGate is required');
    this.#gate = safetyGate;
    this.#policy = normalizeTastePolicy(policy);
    this.#likedKeywords = normalizeList(likedKeywords, 'likedKeywords', safetyGate);
    this.#dislikedKeywords = normalizeList(dislikedKeywords, 'dislikedKeywords', safetyGate);
    this.#likedAccounts = normalizeList(likedAccounts, 'likedAccounts', safetyGate);
    this.#dislikedAccounts = normalizeList(dislikedAccounts, 'dislikedAccounts', safetyGate);
    this.#topicScores = new Map();
    if (!isPlainObject(topicScores)) throw new TypeError('topicScores must be an object');
    for (const [key, value] of Object.entries(topicScores)) {
      this.#topicScores.set(key, requireFiniteNumber(value, 'topicScores value'));
    }
  }

  get policy() { return this.#policy; }

  get settings() {
    return Object.freeze({
      likedKeywords: this.#likedKeywords,
      dislikedKeywords: this.#dislikedKeywords,
      likedAccounts: this.#likedAccounts,
      dislikedAccounts: this.#dislikedAccounts,
    });
  }

  get topicScores() {
    return Object.freeze(Object.fromEntries(this.#topicScores));
  }

  update({ likedKeywords, dislikedKeywords, likedAccounts, dislikedAccounts, policy } = {}) {
    if (policy !== undefined) this.#policy = normalizeTastePolicy(policy);
    if (likedKeywords !== undefined) {
      this.#likedKeywords = normalizeList(likedKeywords, 'likedKeywords', this.#gate);
    }
    if (dislikedKeywords !== undefined) {
      this.#dislikedKeywords = normalizeList(dislikedKeywords, 'dislikedKeywords', this.#gate);
    }
    if (likedAccounts !== undefined) {
      this.#likedAccounts = normalizeList(likedAccounts, 'likedAccounts', this.#gate);
    }
    if (dislikedAccounts !== undefined) {
      this.#dislikedAccounts = normalizeList(dislikedAccounts, 'dislikedAccounts', this.#gate);
    }
    return this.settings;
  }

  #matches(item) {
    const comments = Array.isArray(item.comments) ? item.comments.join('\n') : '';
    const haystack = `${item.title ?? ''}\n${item.description ?? ''}\n${item.body ?? ''}\n${comments}`
      .toLowerCase();
    const account = itemAccount(item);
    const likedKeywords = this.#likedKeywords.filter((keyword) =>
      haystack.includes(keyword.toLowerCase()));
    const dislikedKeywords = this.#dislikedKeywords.filter((keyword) =>
      haystack.includes(keyword.toLowerCase()));
    const likedAccounts = account === '' ? []
      : this.#likedAccounts.filter((entry) => normalizeAccount(entry) === account);
    const dislikedAccounts = account === '' ? []
      : this.#dislikedAccounts.filter((entry) => normalizeAccount(entry) === account);
    return Object.freeze({
      likedKeywords: Object.freeze(likedKeywords),
      dislikedKeywords: Object.freeze(dislikedKeywords),
      likedAccounts: Object.freeze(likedAccounts),
      dislikedAccounts: Object.freeze(dislikedAccounts),
      account,
    });
  }

  /**
   * Score an item from 0 to 100 using taste only. Items matching a
   * disliked keyword or account are filtered; when liked keywords or
   * accounts are configured, an item matching none is filtered as a
   * taste mismatch.
   */
  scoreItem(item) {
    const matches = this.#matches(item);
    if (matches.dislikedKeywords.length > 0 || matches.dislikedAccounts.length > 0) {
      return Object.freeze({
        filtered: true, reason: 'disliked', score: 0, matches,
        matchedTopics: Object.freeze([]),
      });
    }
    const hasLikedConfig = this.#likedKeywords.length > 0 || this.#likedAccounts.length > 0;
    if (hasLikedConfig && matches.likedKeywords.length === 0 && matches.likedAccounts.length === 0) {
      return Object.freeze({
        filtered: true, reason: 'taste-mismatch', score: 0, matches,
        matchedTopics: Object.freeze([]),
      });
    }
    let score = this.#policy.baseScore;
    score += Math.min(matches.likedKeywords.length, this.#policy.likedKeywordMaxMatches)
      * this.#policy.likedKeywordBonus;
    if (matches.likedAccounts.length > 0) score += this.#policy.likedAccountBonus;
    const topics = [];
    let topicTotal = 0;
    for (const keyword of matches.likedKeywords) {
      const key = keyword.toLowerCase();
      topics.push(key);
      topicTotal += this.#topicScores.get(key) ?? 0;
    }
    for (const account of matches.likedAccounts) {
      const key = `account:${normalizeAccount(account)}`;
      topics.push(key);
      topicTotal += this.#topicScores.get(key) ?? 0;
    }
    score += clamp(topicTotal * this.#policy.topicScoreStep,
      this.#policy.topicScoreMin, this.#policy.topicScoreMax);
    return Object.freeze({
      filtered: false,
      score: clamp(Math.round(score), SHARE_POLICY.scoreMin, SHARE_POLICY.scoreMax),
      matches,
      matchedTopics: Object.freeze([...new Set(topics)]),
    });
  }

  /**
   * Apply a response (like/dislike/ignore) to an item the companion
   * shared proactively. Adjusts accumulated topic scores and returns the
   * mood delta for the caller to apply.
   */
  recordResponse({ response, item } = {}) {
    if (!['like', 'dislike', 'ignore'].includes(response)) {
      throw new TypeError("response must be 'like', 'dislike', or 'ignore'");
    }
    if (!isPlainObject(item)) throw new TypeError('item is required');
    const matches = this.#matches(item);
    const delta = this.#policy.responseTopicDelta[response];
    const keys = [];
    for (const keyword of matches.likedKeywords) keys.push(keyword.toLowerCase());
    for (const account of matches.likedAccounts) keys.push(`account:${normalizeAccount(account)}`);
    for (const keyword of matches.dislikedKeywords) keys.push(keyword.toLowerCase());
    for (const key of new Set(keys)) {
      const next = clamp((this.#topicScores.get(key) ?? 0) + delta, -10, 10);
      if (next === 0) this.#topicScores.delete(key);
      else this.#topicScores.set(key, next);
    }
    return Object.freeze({
      response,
      moodDelta: this.#policy.responseMoodDelta[response],
      topicDelta: delta,
      updatedTopics: Object.freeze([...new Set(keys)]),
    });
  }

  snapshot() {
    return {
      settings: {
        likedKeywords: [...this.#likedKeywords],
        dislikedKeywords: [...this.#dislikedKeywords],
        likedAccounts: [...this.#likedAccounts],
        dislikedAccounts: [...this.#dislikedAccounts],
      },
      topicScores: Object.fromEntries(this.#topicScores),
    };
  }

  restore(state) {
    if (!isPlainObject(state) || !isPlainObject(state.settings)) {
      throw new TypeError('taste state must be an object with settings');
    }
    const settings = state.settings;
    const keys = ['likedKeywords', 'dislikedKeywords', 'likedAccounts', 'dislikedAccounts'];
    for (const key of Object.keys(settings)) {
      if (!keys.includes(key)) throw new TypeError(`unknown taste settings key: ${key}`);
    }
    const likedKeywords = normalizeList(settings.likedKeywords, 'likedKeywords', this.#gate);
    const dislikedKeywords = normalizeList(settings.dislikedKeywords, 'dislikedKeywords', this.#gate);
    const likedAccounts = normalizeList(settings.likedAccounts, 'likedAccounts', this.#gate);
    const dislikedAccounts = normalizeList(settings.dislikedAccounts, 'dislikedAccounts', this.#gate);
    const topicScores = state.topicScores ?? {};
    if (!isPlainObject(topicScores)) throw new TypeError('taste topicScores must be an object');
    const restored = new Map();
    for (const [key, value] of Object.entries(topicScores)) {
      this.#gate.assertSafeText(key);
      restored.set(key, requireFiniteNumber(value, 'taste topicScores value'));
    }
    this.#likedKeywords = likedKeywords;
    this.#dislikedKeywords = dislikedKeywords;
    this.#likedAccounts = likedAccounts;
    this.#dislikedAccounts = dislikedAccounts;
    this.#topicScores = restored;
  }
}

const MEMORY_TYPES = Object.freeze(Object.keys(MEMORY_POLICY.types));

function normalizeMemoryPolicy(input = null) {
  if (input === null || input === undefined) return MEMORY_POLICY;
  if (!isPlainObject(input)) throw new TypeError('memory policy must be an object');
  const inputTypes = isPlainObject(input.types) ? input.types : {};
  for (const key of Object.keys(inputTypes)) {
    if (!MEMORY_TYPES.includes(key)) throw new TypeError(`unknown memory policy type: ${key}`);
  }
  for (const key of Object.keys(input)) {
    if (!['types', 'decay'].includes(key)) throw new TypeError(`unknown memory policy key: ${key}`);
  }
  const types = {};
  for (const type of MEMORY_TYPES) {
    const base = MEMORY_POLICY.types[type];
    const custom = isPlainObject(inputTypes[type]) ? inputTypes[type] : {};
    const retentionDays = custom.retentionDays === undefined ? base.retentionDays : custom.retentionDays;
    if (type === 'longTerm') {
      if (retentionDays !== null) throw new TypeError('longTerm retentionDays must be null');
    } else if (retentionDays !== null
        && (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 3650)) {
      throw new TypeError(`${type} retentionDays must be an integer between 1 and 3650`);
    }
    const maxRecall = custom.maxRecall === undefined ? base.maxRecall : custom.maxRecall;
    if (!Number.isInteger(maxRecall) || maxRecall < 1 || maxRecall > 50) {
      throw new TypeError(`${type} maxRecall must be an integer between 1 and 50`);
    }
    const next = { retentionDays, maxRecall };
    if (base.maxEntries !== undefined || custom.maxEntries !== undefined) {
      const maxEntries = custom.maxEntries === undefined ? base.maxEntries : custom.maxEntries;
      if (!Number.isInteger(maxEntries) || maxEntries < 1 || maxEntries > 10_000) {
        throw new TypeError('longTerm maxEntries must be an integer between 1 and 10000');
      }
      next.maxEntries = maxEntries;
    }
    types[type] = Object.freeze(next);
  }
  if (input.decay !== undefined && !isPlainObject(input.decay)) {
    throw new TypeError('memory decay must be an object');
  }
  const inputDecay = isPlainObject(input.decay) ? input.decay : {};
  for (const key of Object.keys(inputDecay)) {
    if (!['halfLifeDays', 'minWeight', 'pinWeight'].includes(key)) {
      throw new TypeError(`unknown memory decay key: ${key}`);
    }
  }
  const halfLifeDays = inputDecay.halfLifeDays ?? MEMORY_POLICY.decay.halfLifeDays;
  if (!Number.isFinite(halfLifeDays) || halfLifeDays <= 0 || halfLifeDays > 3650) {
    throw new TypeError('memory decay halfLifeDays must be a positive number up to 3650');
  }
  const minWeight = inputDecay.minWeight ?? MEMORY_POLICY.decay.minWeight;
  if (!Number.isFinite(minWeight) || minWeight <= 0 || minWeight > 1) {
    throw new TypeError('memory decay minWeight must be greater than 0 and at most 1');
  }
  const pinWeight = inputDecay.pinWeight ?? MEMORY_POLICY.decay.pinWeight;
  if (!Number.isFinite(pinWeight) || pinWeight <= 0 || pinWeight > 1) {
    throw new TypeError('memory decay pinWeight must be greater than 0 and at most 1');
  }
  if (minWeight > pinWeight) {
    throw new TypeError('memory decay minWeight must not exceed pinWeight');
  }
  return Object.freeze({
    types: Object.freeze(types),
    decay: Object.freeze({ halfLifeDays, minWeight, pinWeight }),
    recallEnabledByDefault: MEMORY_POLICY.recallEnabledByDefault,
  });
}
function normalizeImportedDecayPolicy(input) {
  if (!isPlainObject(input)) throw new TypeError('memory decayPolicy must be an object');
  const keys = Object.keys(input);
  const required = ['halfLifeDays', 'minWeight', 'pinWeight'];
  if (keys.length !== required.length || required.some((key) => !keys.includes(key))) {
    throw new TypeError('memory decayPolicy must contain exactly halfLifeDays, minWeight and pinWeight');
  }
  const halfLifeDays = requireFiniteNumber(input.halfLifeDays, 'decayPolicy halfLifeDays');
  if (halfLifeDays <= 0 || halfLifeDays > 3650) {
    throw new TypeError('memory decay halfLifeDays must be a positive number up to 3650');
  }
  const minWeight = requireFiniteNumber(input.minWeight, 'decayPolicy minWeight');
  if (minWeight <= 0 || minWeight > 1) {
    throw new TypeError('memory decay minWeight must be greater than 0 and at most 1');
  }
  const pinWeight = requireFiniteNumber(input.pinWeight, 'decayPolicy pinWeight');
  if (pinWeight <= 0 || pinWeight > 1) {
    throw new TypeError('memory decay pinWeight must be greater than 0 and at most 1');
  }
  if (minWeight > pinWeight) {
    throw new TypeError('memory decay minWeight must not exceed pinWeight');
  }
  return Object.freeze({ halfLifeDays, minWeight, pinWeight });
}

/**
 * Typed life memory: short-term events (14 days), long-term preferences
 * (no expiry, oldest evicted past 200), and diary entries (90 days).
 * Each type has its own recall switch (all on by default) and its own
 * per-recall limit; recall only returns the requested, enabled slices.
 */
export class LifeMemory {
  #gate;
  #now;
  #onChange;
  #policy;
  #nextId = 1;
  #recallEnabled = { ...MEMORY_POLICY.recallEnabledByDefault };
  #entries = { shortTerm: [], longTerm: [], diary: [] };

  constructor({
    safetyGate = new SafetyGate(), now = () => new Date(), onChange = null, policy = null,
  } = {}) {
    if (!(safetyGate instanceof SafetyGate)) throw new TypeError('safetyGate is required');
    if (typeof now !== 'function') throw new TypeError('now must be a function');
    if (onChange !== null && typeof onChange !== 'function') throw new TypeError('onChange must be a function');
    this.#gate = safetyGate;
    this.#now = now;
    this.#onChange = onChange;
    this.#policy = normalizeMemoryPolicy(policy);
  }

  get policy() { return this.#policy; }

  #requireType(type) {
    if (!MEMORY_TYPES.includes(type)) {
      throw new TypeError(`memory type must be one of: ${MEMORY_TYPES.join(', ')}`);
    }
    return type;
  }

  #checkedNow(at) {
    return at === null || at === undefined
      ? requireValidDate(this.#now(), 'now')
      : requireValidDate(at, 'at');
  }

  #pruneAt(now) {
    let removed = 0;
    for (const type of MEMORY_TYPES) {
      const kept = this.#entries[type].filter((entry) =>
        entry.pinned === true
        || entry.expiresAt === null
        || new Date(entry.expiresAt).getTime() > now.getTime());
      removed += this.#entries[type].length - kept.length;
      this.#entries[type] = kept;
    }
    if (removed > 0) this.#onChange?.();
    return removed;
  }

  prune(at = null) {
    return this.#pruneAt(this.#checkedNow(at));
  }

  add({ type, text, source, at = null } = {}) {
    this.#requireType(type);
    const now = this.#checkedNow(at);
    const safeText = this.#gate.assertSafeText(requireText(text, 'text'));
    const normalizedSource = normalizeLifeSource(source, this.#gate, now);
    this.#pruneAt(now);
    const policy = this.#policy.types[type];
    const expiresAt = policy.retentionDays === null
      ? null
      : new Date(now.getTime() + policy.retentionDays * DAY_MS).toISOString();
    const entry = Object.freeze({
      id: `life-mem-${this.#nextId}`,
      type,
      text: safeText,
      source: normalizedSource,
      createdAt: now.toISOString(),
      expiresAt,
      pinned: false,
    });
    this.#nextId += 1;
    this.#entries[type].push(entry);
    this.#trimType(type, policy);
    this.#onChange?.();
    return entry;
  }

  #trimType(type, policy = this.#policy.types[type]) {
    if (policy.maxEntries === undefined) return;
    while (this.#entries[type].length > policy.maxEntries) {
      const index = this.#entries[type].findIndex((entry) => entry.pinned !== true);
      if (index === -1) break;
      this.#entries[type].splice(index, 1);
    }
  }

  #findById(type, id) {
    this.#requireType(type);
    if (typeof id !== 'string' || id === '') throw new TypeError('memory id must be a non-empty string');
    const index = this.#entries[type].findIndex((entry) => entry.id === id);
    if (index === -1) throw new TypeError(`unknown memory id: ${id}`);
    return index;
  }

  setPinned(type, id, pinned = true) {
    if (typeof pinned !== 'boolean') throw new TypeError('pinned must be a boolean');
    const index = this.#findById(type, id);
    const current = this.#entries[type][index];
    const next = Object.freeze({ ...current, pinned });
    this.#entries[type][index] = next;
    this.#onChange?.();
    return Object.freeze({ ...next, source: { ...next.source } });
  }

  pin(type, id) { return this.setPinned(type, id, true); }

  unpin(type, id) { return this.setPinned(type, id, false); }

  decayWeight(entry, at = null) {
    if (!entry || typeof entry !== 'object') throw new TypeError('memory entry is required');
    const now = this.#checkedNow(at);
    if (entry.pinned === true) return this.#policy.decay.pinWeight;
    const created = requireValidDate(entry.createdAt, 'memory createdAt');
    const ageDays = Math.max(0, (now.getTime() - created.getTime()) / DAY_MS);
    const decayed = 0.5 ** (ageDays / this.#policy.decay.halfLifeDays);
    return Math.max(this.#policy.decay.minWeight, decayed);
  }

  setRecallEnabled(type, enabled) {
    this.#requireType(type);
    if (typeof enabled !== 'boolean') throw new TypeError('enabled must be a boolean');
    this.#recallEnabled[type] = enabled;
    this.#onChange?.();
    return this.recallEnabled(type);
  }

  recallEnabled(type) {
    this.#requireType(type);
    return this.#recallEnabled[type];
  }

  size(type = null) {
    if (type === null) {
      return MEMORY_TYPES.reduce((total, name) => total + this.#entries[name].length, 0);
    }
    this.#requireType(type);
    return this.#entries[type].length;
  }

  /** Return every stored entry of one type, oldest first, after pruning. */
  list(type, at = null) {
    this.#requireType(type);
    const now = this.#checkedNow(at);
    this.#pruneAt(now);
    return Object.freeze(this.#entries[type].map((entry) =>
      Object.freeze({ ...entry, source: { ...entry.source } })));
  }

  hasMemoryText(type, text) {
    this.#requireType(type);
    return this.#entries[type].some((entry) => entry.text === text);
  }

  findEntry(type, text) {
    this.#requireType(type);
    return this.#entries[type].find((entry) => entry.text === text) ?? null;
  }

  /**
   * Recall only the requested types (or every enabled type when omitted),
   * capped per type: short-term 5, long-term 8, diary 3. Switched-off
   * types return an empty list. Entries are ordered by decay weight, then
   * newest first; pinned entries keep full weight.
   */
  recall({ types = null, at = null } = {}) {
    const now = this.#checkedNow(at);
    this.#pruneAt(now);
    let requested;
    if (types === null) {
      requested = MEMORY_TYPES.filter((type) => this.#recallEnabled[type]);
    } else {
      if (!Array.isArray(types)) throw new TypeError('types must be an array or null');
      requested = [...new Set(types.map((type) => this.#requireType(type)))];
    }
    const result = {};
    for (const type of requested) {
      if (!this.#recallEnabled[type]) {
        result[type] = Object.freeze([]);
        continue;
      }
      const limit = this.#policy.types[type].maxRecall;
      const ranked = this.#entries[type]
        .map((entry, index) => ({ entry, index, weight: this.decayWeight(entry, now) }))
        .sort((a, b) => b.weight - a.weight
          || b.entry.createdAt.localeCompare(a.entry.createdAt)
          || b.index - a.index)
        .slice(0, limit)
        .map(({ entry }) => Object.freeze({ ...entry, source: { ...entry.source } }));
      result[type] = Object.freeze(ranked);
    }
    return Object.freeze(result);
  }

  snapshot() {
    const copy = (list) => list.map((entry) => ({ ...entry, source: { ...entry.source } }));
    return {
      nextId: this.#nextId,
      recallEnabled: { ...this.#recallEnabled },
      entries: {
        shortTerm: copy(this.#entries.shortTerm),
        longTerm: copy(this.#entries.longTerm),
        diary: copy(this.#entries.diary),
      },
    };
  }

  exportData(at = null) {
    const now = this.#checkedNow(at);
    this.#pruneAt(now);
    return {
      format: 'universal-companion-memory',
      version: 1,
      exportedAt: now.toISOString(),
      decayPolicy: { ...this.#policy.decay },
      nextId: this.#nextId,
      recallEnabled: { ...this.#recallEnabled },
      entries: {
        shortTerm: this.#entries.shortTerm.map((entry) => ({ ...entry, source: { ...entry.source } })),
        longTerm: this.#entries.longTerm.map((entry) => ({ ...entry, source: { ...entry.source } })),
        diary: this.#entries.diary.map((entry) => ({ ...entry, source: { ...entry.source } })),
      },
    };
  }

  exportMemory({ format = 'json', at = null } = {}) {
    const data = this.exportData(at);
    if (format === 'json') return JSON.stringify(data, null, 2);
    if (format !== 'markdown') throw new TypeError("format must be 'json' or 'markdown'");
    const labels = { shortTerm: '短期記憶', longTerm: '長期記憶', diary: '日記' };
    const lines = [
      '# 記憶匯出',
      '',
      `匯出時間：${data.exportedAt}`,
      `衰減設定：半衰期 ${data.decayPolicy.halfLifeDays} 天、最低權重 ${data.decayPolicy.minWeight}、釘選權重 ${data.decayPolicy.pinWeight}`,
      '',
    ];
    for (const type of MEMORY_TYPES) {
      const entries = data.entries[type];
      lines.push(`## ${labels[type]}（${entries.length} 筆）`, '');
      if (entries.length === 0) lines.push('（目前沒有紀錄）', '');
      for (const entry of entries) {
        const pin = entry.pinned ? '（已釘選）' : '';
        const expiry = entry.expiresAt ? `，到期 ${entry.expiresAt}` : '';
        lines.push(`- ${entry.createdAt}${pin}${expiry}：${entry.text}`);
      }
      if (entries.length > 0) lines.push('');
    }
    lines.push('## 可還原資料（匯入時使用）', '', '```json', JSON.stringify(data, null, 2), '```', '');
    return lines.join('\n');
  }

  importMemory(input, at = null) {
    let data = input;
    if (typeof input === 'string') {
      const fence = /```json\s*([\s\S]*?)```/u.exec(input);
      const raw = fence ? fence[1] : input;
      try {
        data = JSON.parse(raw);
      } catch {
        throw new TypeError('memory import must be valid JSON or Markdown containing a JSON block');
      }
    }
    if (!isPlainObject(data)) throw new TypeError('memory import must be an object');
    if (data.format !== undefined || data.version !== undefined) {
      if (data.format !== 'universal-companion-memory') throw new TypeError('unsupported memory export format');
      if (data.version !== 1) throw new TypeError('unsupported memory export version');
    }
    const allowed = ['format', 'version', 'exportedAt', 'decayPolicy', 'nextId', 'recallEnabled', 'entries'];
    for (const key of Object.keys(data)) {
      if (!allowed.includes(key)) throw new TypeError(`unknown memory export key: ${key}`);
    }
    const decay = data.decayPolicy === undefined
      ? this.#policy.decay
      : normalizeImportedDecayPolicy(data.decayPolicy);
    const temp = new LifeMemory({
      safetyGate: this.#gate,
      now: this.#now,
      policy: { types: this.#policy.types, decay },
    });
    temp.restore(
      { nextId: data.nextId, recallEnabled: data.recallEnabled, entries: data.entries },
      { rejectCrisis: true },
    );
    this.restore(temp.snapshot());
    this.#policy = temp.policy;
    if (at !== null) this.#pruneAt(this.#checkedNow(at));
    this.#onChange?.();
    const total = MEMORY_TYPES.reduce((sum, type) => sum + this.#entries[type].length, 0);
    return Object.freeze({ imported: total, snapshot: this.snapshot() });
  }

  restore(state, { rejectCrisis = false } = {}) {
    if (typeof rejectCrisis !== 'boolean') throw new TypeError('rejectCrisis must be a boolean');
    if (!isPlainObject(state) || !isPlainObject(state.entries)) {
      throw new TypeError('life memory state must be an object with entries');
    }
    const keys = ['nextId', 'recallEnabled', 'entries'];
    for (const key of Object.keys(state)) {
      if (!keys.includes(key)) throw new TypeError(`unknown life memory state key: ${key}`);
    }
    const recallEnabled = state.recallEnabled ?? { ...MEMORY_POLICY.recallEnabledByDefault };
    if (!isPlainObject(recallEnabled)) throw new TypeError('life memory recallEnabled must be an object');
    for (const key of Object.keys(recallEnabled)) {
      if (!MEMORY_TYPES.includes(key)) throw new TypeError(`unknown memory type in recallEnabled: ${key}`);
      if (typeof recallEnabled[key] !== 'boolean') {
        throw new TypeError('life memory recallEnabled values must be booleans');
      }
    }
    const restored = { shortTerm: [], longTerm: [], diary: [] };
    for (const key of Object.keys(state.entries)) {
      if (!MEMORY_TYPES.includes(key)) throw new TypeError(`unknown memory type: ${key}`);
    }
    const seenIds = new Set();
    let maxId = 0;
    let total = 0;
    let droppedCrisis = 0;
    for (const type of MEMORY_TYPES) {
      const list = state.entries[type];
      if (!Array.isArray(list)) throw new TypeError(`life memory entries.${type} must be an array`);
      total += list.length;
      if (total > 100_000) throw new TypeError('life memory state has too many entries');
      restored[type] = [];
      for (const raw of list) {
        if (!isPlainObject(raw)) throw new TypeError('life memory entry must be an object');
        const entryKeys = ['id', 'type', 'text', 'source', 'createdAt', 'expiresAt', 'pinned'];
        for (const key of Object.keys(raw)) {
          if (!entryKeys.includes(key)) throw new TypeError(`unknown life memory entry key: ${key}`);
        }
        const match = /^life-mem-([1-9]\d*)$/.exec(raw.id ?? '');
        if (!match || seenIds.has(raw.id)) throw new TypeError('life memory entry id is invalid or duplicated');
        seenIds.add(raw.id);
        maxId = Math.max(maxId, Number(match[1]));
        if (raw.type !== type) throw new TypeError('life memory entry type does not match its bucket');
        const createdAt = requireValidDate(raw.createdAt, 'life memory createdAt');
        const source = normalizeLifeSource(raw.source, this.#gate, createdAt);
        const text = this.#gate.assertSafeText(requireText(raw.text, 'text'));
        const policy = this.#policy.types[type];
        if (raw.pinned !== undefined && typeof raw.pinned !== 'boolean') {
          throw new TypeError('life memory entry pinned must be a boolean');
        }
        let expiresAt = null;
        if (policy.retentionDays === null) {
          if (raw.expiresAt !== null && raw.expiresAt !== undefined) {
            throw new TypeError('long-term memory must not have expiresAt');
          }
        } else {
          expiresAt = requireValidDate(raw.expiresAt, 'life memory expiresAt').toISOString();
        }
        const entry = Object.freeze({
          id: raw.id, type, text, source, createdAt: createdAt.toISOString(), expiresAt,
          pinned: raw.pinned === true,
        });
        if (assessUserWellbeing(text).level === 'crisis') {
          if (rejectCrisis) throw new TypeError('life memory text must not contain crisis wording');
          droppedCrisis += 1;
          continue;
        }
        restored[type].push(entry);
      }
    }
    const nextId = state.nextId;
    if (!Number.isInteger(nextId) || nextId <= maxId) {
      throw new TypeError('life memory state nextId must exceed every entry id');
    }
    this.#entries = restored;
    this.#nextId = nextId;
    this.#recallEnabled = {
      ...MEMORY_POLICY.recallEnabledByDefault,
      ...recallEnabled,
    };
    return Object.freeze({ droppedCrisis });
  }
}

function copyFootprintEntry(entry) {
  if (!entry) return null;
  const copy = {
    ...entry,
    ...(entry.source ? { source: { ...entry.source } } : {}),
    ...(Array.isArray(entry.topics) ? { topics: [...entry.topics] } : {}),
  };
  // Older callers still read `readError` / `readErrorAt` / `readErrorSurface`.
  // Keep those readable without adding them to the serialized four columns.
  if (typeof copy.errorCategory === 'string') {
    for (const [alias, key] of [
      ['readError', 'errorCategory'],
      ['readErrorAt', 'errorAt'],
      ['readErrorSurface', 'errorSurface'],
    ]) {
      Object.defineProperty(copy, alias, {
        enumerable: false,
        get() { return this[key]; },
      });
    }
  }
  return Object.freeze(copy);
}

/**
 * Windowsill footprint, reviewed by day: content seen, appointments
 * (scheduled/done/skipped), things the companion wanted to say but had
 * not reached the share threshold, and the diary summary. Every entry
 * carries a source that can be checked.
 */
export class WindowsillBook {
  #gate;
  #now;
  #onChange;
  #timezone;
  #nextId = 1;
  #days = new Map();

  constructor({
    safetyGate = new SafetyGate(), now = () => new Date(), onChange = null, timezone = null,
  } = {}) {
    if (!(safetyGate instanceof SafetyGate)) throw new TypeError('safetyGate is required');
    if (typeof now !== 'function') throw new TypeError('now must be a function');
    if (onChange !== null && typeof onChange !== 'function') throw new TypeError('onChange must be a function');
    this.#gate = safetyGate;
    this.#now = now;
    this.#onChange = onChange;
    this.#timezone = timezone === null || timezone === undefined ? null : requireTimeZone(timezone);
  }

  #checkedNow(at) {
    return at === null || at === undefined
      ? requireValidDate(this.#now(), 'now')
      : requireValidDate(at, 'at');
  }

  #dayKey(at) {
    return localDateKey(requireValidDate(at, 'at'), this.#timezone);
  }

  #bucket(at) {
    const key = this.#dayKey(at);
    if (!this.#days.has(key)) {
      this.#days.set(key, { seen: [], appointments: [], thoughts: [], diary: null });
    }
    return this.#days.get(key);
  }

  #newId() {
    const id = `life-${this.#nextId}`;
    this.#nextId += 1;
    return id;
  }

  recordSeen({
    at = null, platform, title, url = null, whyShare, source,
    limited = false, limitedReason = null, score = null, topics = [], readError = null,
  } = {}) {
    const now = this.#checkedNow(at);
    const normalizedPlatform = requireText(platform, 'platform').toLowerCase();
    if (!LIFE_PLATFORMS.includes(normalizedPlatform)) {
      throw new TypeError(`unsupported platform: ${normalizedPlatform}`);
    }
    const safeTitle = this.#gate.assertSafeText(requireText(title, 'title'));
    const safeUrl = validateSourceUrl(normalizedPlatform, url ?? null);
    const safeWhy = this.#gate.assertSafeText(requireText(whyShare, 'whyShare'));
    const normalizedSource = normalizeLifeSource(source, this.#gate, now);
    if (typeof limited !== 'boolean') throw new TypeError('limited must be a boolean');
    let safeLimitedReason = null;
    if (limitedReason !== null && limitedReason !== undefined) {
      safeLimitedReason = this.#gate.assertSafeText(requireText(limitedReason, 'limitedReason'));
    }
    if (score !== null && score !== undefined) requireFiniteNumber(score, 'score');
    if (!Array.isArray(topics)) throw new TypeError('topics must be an array');
    const safeTopics = Object.freeze(topics.map((topic) =>
      this.#gate.assertSafeText(requireText(topic, 'topic'))));
    const safeReadError = normalizeErrorCategoryLabel(readError);
    const readErrorRecord = safeReadError === null ? null : createErrorRecord({
      category: safeReadError,
      at: now,
      platform: normalizedPlatform,
      surface: ERROR_SURFACES.windowsill,
    });
    const entry = Object.freeze({
      id: this.#newId(),
      at: now.toISOString(),
      platform: normalizedPlatform,
      title: safeTitle,
      url: safeUrl,
      whyShare: safeWhy,
      source: normalizedSource,
      limited,
      limitedReason: safeLimitedReason,
      score: score ?? null,
      topics: safeTopics,
      ...(readErrorRecord ?? {}),
    });
    this.#bucket(now).seen.push(entry);
    this.#onChange?.();
    return copyFootprintEntry(entry);
  }

  addThought({ at = null, text, url = null, source, score = null, topic = null } = {}) {
    const now = this.#checkedNow(at);
    const safeText = this.#gate.assertSafeText(requireText(text, 'text'));
    const normalizedSource = normalizeLifeSource(source, this.#gate, now);
    const safeUrl = normalizedSource.platform === 'local'
      ? null : validateSourceUrl(normalizedSource.platform, url ?? null);
    if (score !== null && score !== undefined) requireFiniteNumber(score, 'score');
    let safeTopic = null;
    if (topic !== null && topic !== undefined) {
      safeTopic = this.#gate.assertSafeText(requireText(topic, 'topic'));
    }
    const entry = Object.freeze({
      id: this.#newId(),
      at: now.toISOString(),
      text: safeText,
      url: safeUrl,
      source: normalizedSource,
      score: score ?? null,
      topic: safeTopic,
    });
    this.#bucket(now).thoughts.push(entry);
    this.#onChange?.();
    return copyFootprintEntry(entry);
  }

  addAppointment({
    at, activity, note = null, createdAt = null, source = null,
  } = {}) {
    const scheduledAt = requireValidDate(at, 'at');
    const created = this.#checkedNow(createdAt);
    const safeActivity = requireText(activity, 'activity');
    if (!APPOINTMENT_POLICY.activities.includes(safeActivity)) {
      throw new TypeError(`appointment activity must be one of: ${APPOINTMENT_POLICY.activities.join(', ')}`);
    }
    let safeNote = null;
    if (note !== null && note !== undefined) {
      safeNote = this.#gate.assertSafeText(requireText(note, 'note'));
    }
    const id = this.#newId();
    const normalizedSource = normalizeLifeSource(
      source ?? { platform: 'local', id: `appointment:${id}`, observedAt: created },
      this.#gate, created,
    );
    const entry = Object.freeze({
      id,
      at: scheduledAt.toISOString(),
      activity: safeActivity,
      note: safeNote,
      status: 'pending',
      source: normalizedSource,
      createdAt: created.toISOString(),
      resolvedAt: null,
    });
    this.#bucket(scheduledAt).appointments.push(entry);
    this.#onChange?.();
    return copyFootprintEntry(entry);
  }

  resolveAppointment(id, status, { at = null } = {}) {
    if (!['done', 'skipped'].includes(status)) {
      throw new TypeError("appointment status must be 'done' or 'skipped'");
    }
    const resolvedAt = this.#checkedNow(at);
    for (const day of this.#days.values()) {
      const index = day.appointments.findIndex((entry) => entry.id === id);
      if (index === -1) continue;
      const current = day.appointments[index];
      if (current.status !== 'pending') {
        throw new Error(`blocked: appointment ${id} is already ${current.status}`);
      }
      const updated = Object.freeze({
        ...current,
        status,
        resolvedAt: resolvedAt.toISOString(),
      });
      day.appointments[index] = updated;
      this.#onChange?.();
      return copyFootprintEntry(updated);
    }
    throw new TypeError(`unknown appointment: ${id}`);
  }

  appointments(status = null) {
    const list = [];
    for (const day of this.#days.values()) {
      for (const entry of day.appointments) {
        if (status === null || entry.status === status) list.push(copyFootprintEntry(entry));
      }
    }
    list.sort((a, b) => a.at.localeCompare(b.at));
    return Object.freeze(list);
  }

  recordDiary({ at = null, text, source } = {}) {
    const now = this.#checkedNow(at);
    const safeText = this.#gate.assertSafeText(requireText(text, 'text'));
    const normalizedSource = normalizeLifeSource(source, this.#gate, now);
    const entry = Object.freeze({
      at: now.toISOString(),
      text: safeText,
      source: normalizedSource,
    });
    this.#bucket(now).diary = entry;
    this.#onChange?.();
    return copyFootprintEntry(entry);
  }

  #dayKeyFromInput(value) {
    if (value instanceof Date) return localDateKey(requireValidDate(value, 'date'), this.#timezone);
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const [year, month, day] = value.split('-').map(Number);
      const date = new Date(Date.UTC(year, month - 1, day));
      if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1
          || date.getUTCDate() !== day) {
        throw new TypeError('day key must be a real calendar date');
      }
      return value;
    }
    throw new TypeError('day must be a Date or YYYY-MM-DD');
  }

  day(value = null) {
    const key = value === null
      ? localDateKey(this.#checkedNow(null), this.#timezone)
      : this.#dayKeyFromInput(value);
    const bucket = this.#days.get(key);
    if (!bucket) {
      return Object.freeze({
        date: key,
        seen: Object.freeze([]),
        appointments: Object.freeze([]),
        thoughts: Object.freeze([]),
        diary: null,
      });
    }
    return Object.freeze({
      date: key,
      seen: Object.freeze(bucket.seen.map(copyFootprintEntry)),
      appointments: Object.freeze(bucket.appointments.map(copyFootprintEntry)),
      thoughts: Object.freeze(bucket.thoughts.map(copyFootprintEntry)),
      diary: copyFootprintEntry(bucket.diary),
    });
  }

  days() {
    return Object.freeze([...this.#days.keys()].sort());
  }

  snapshot() {
    const days = {};
    for (const key of [...this.#days.keys()].sort()) {
      const bucket = this.#days.get(key);
      days[key] = {
        seen: bucket.seen.map(copyFootprintEntry),
        appointments: bucket.appointments.map(copyFootprintEntry),
        thoughts: bucket.thoughts.map(copyFootprintEntry),
        diary: copyFootprintEntry(bucket.diary),
      };
    }
    return { nextId: this.#nextId, days };
  }

  restore(state) {
    if (!isPlainObject(state) || !isPlainObject(state.days)) {
      throw new TypeError('windowsill state must be an object with days');
    }
    for (const key of Object.keys(state)) {
      if (!['nextId', 'days'].includes(key)) {
        throw new TypeError(`unknown windowsill state key: ${key}`);
      }
    }
    const seenIds = new Set();
    let maxId = 0;
    let total = 0;
    const checkId = (id) => {
      const match = /^life-([1-9]\d*)$/.exec(id ?? '');
      if (!match || seenIds.has(id)) throw new TypeError('windowsill entry id is invalid or duplicated');
      seenIds.add(id);
      maxId = Math.max(maxId, Number(match[1]));
    };
    const restored = new Map();
    for (const [key, rawDay] of Object.entries(state.days)) {
      this.#dayKeyFromInput(key);
      if (!isPlainObject(rawDay)) throw new TypeError('windowsill day must be an object');
      for (const field of Object.keys(rawDay)) {
        if (!['seen', 'appointments', 'thoughts', 'diary'].includes(field)) {
          throw new TypeError(`unknown windowsill day field: ${field}`);
        }
      }
      for (const field of ['seen', 'appointments', 'thoughts']) {
        if (!Array.isArray(rawDay[field])) throw new TypeError(`windowsill day ${field} must be an array`);
      }
      total += rawDay.seen.length + rawDay.appointments.length + rawDay.thoughts.length;
      if (total > 100_000) throw new TypeError('windowsill state has too many entries');
      const seen = rawDay.seen.map((raw) => {
        if (!isPlainObject(raw)) throw new TypeError('windowsill seen entry must be an object');
        checkId(raw.id);
        const at = requireValidDate(raw.at, 'seen.at');
        const platform = requireText(raw.platform, 'seen.platform').toLowerCase();
        if (!LIFE_PLATFORMS.includes(platform)) throw new TypeError('windowsill seen platform is invalid');
        if (typeof raw.limited !== 'boolean') throw new TypeError('windowsill seen limited must be a boolean');
        const topics = raw.topics ?? [];
        if (!Array.isArray(topics)) throw new TypeError('windowsill seen topics must be an array');
        const readError = normalizeErrorCategoryLabel(raw.errorCategory ?? raw.readError);
        const readErrorRecord = readError === null ? null : createErrorRecord({
          category: readError,
          at: raw.errorAt ?? raw.readErrorAt ?? at,
          platform: raw.errorPlatform ?? raw.readErrorPlatform ?? platform,
          surface: raw.errorSurface ?? raw.readErrorSurface ?? ERROR_SURFACES.windowsill,
        });
        return Object.freeze({
          id: raw.id,
          at: at.toISOString(),
          platform,
          title: this.#gate.assertSafeText(requireText(raw.title, 'seen.title')),
          url: validateSourceUrl(platform, raw.url ?? null),
          whyShare: this.#gate.assertSafeText(requireText(raw.whyShare, 'seen.whyShare')),
          source: normalizeLifeSource(raw.source, this.#gate, at),
          limited: raw.limited,
          limitedReason: raw.limitedReason === null || raw.limitedReason === undefined
            ? null : this.#gate.assertSafeText(requireText(raw.limitedReason, 'limitedReason')),
          score: raw.score === null || raw.score === undefined
            ? null : requireFiniteNumber(raw.score, 'seen.score'),
          topics: Object.freeze(topics.map((topic) =>
            this.#gate.assertSafeText(requireText(topic, 'topic')))),
          ...(readErrorRecord ?? {}),
        });
      });
      const thoughts = rawDay.thoughts.map((raw) => {
        if (!isPlainObject(raw)) throw new TypeError('windowsill thought entry must be an object');
        checkId(raw.id);
        const at = requireValidDate(raw.at, 'thought.at');
        const source = normalizeLifeSource(raw.source, this.#gate, at);
        return Object.freeze({
          id: raw.id,
          at: at.toISOString(),
          text: this.#gate.assertSafeText(requireText(raw.text, 'thought.text')),
          url: source.platform === 'local' ? null : validateSourceUrl(source.platform, raw.url ?? null),
          source,
          score: raw.score === null || raw.score === undefined
            ? null : requireFiniteNumber(raw.score, 'thought.score'),
          topic: raw.topic === null || raw.topic === undefined
            ? null : this.#gate.assertSafeText(requireText(raw.topic, 'thought.topic')),
        });
      });
      const appointments = rawDay.appointments.map((raw) => {
        if (!isPlainObject(raw)) throw new TypeError('windowsill appointment entry must be an object');
        checkId(raw.id);
        const at = requireValidDate(raw.at, 'appointment.at');
        const createdAt = requireValidDate(raw.createdAt, 'appointment.createdAt');
        const activity = requireText(raw.activity, 'appointment.activity');
        if (!APPOINTMENT_POLICY.activities.includes(activity)) {
          throw new TypeError('windowsill appointment activity is invalid');
        }
        if (!['pending', 'done', 'skipped'].includes(raw.status)) {
          throw new TypeError('windowsill appointment status is invalid');
        }
        const resolvedAt = raw.resolvedAt === null || raw.resolvedAt === undefined
          ? null : requireValidDate(raw.resolvedAt, 'appointment.resolvedAt').toISOString();
        if (raw.status === 'pending' && resolvedAt !== null) {
          throw new TypeError('pending appointment must not have resolvedAt');
        }
        if (raw.status !== 'pending' && resolvedAt === null) {
          throw new TypeError('resolved appointment needs resolvedAt');
        }
        return Object.freeze({
          id: raw.id,
          at: at.toISOString(),
          activity,
          note: raw.note === null || raw.note === undefined
            ? null : this.#gate.assertSafeText(requireText(raw.note, 'appointment.note')),
          status: raw.status,
          source: normalizeLifeSource(raw.source, this.#gate, createdAt),
          createdAt: createdAt.toISOString(),
          resolvedAt,
        });
      });
      let diary = null;
      if (rawDay.diary !== null && rawDay.diary !== undefined) {
        if (!isPlainObject(rawDay.diary)) throw new TypeError('windowsill diary must be an object or null');
        const at = requireValidDate(rawDay.diary.at, 'diary.at');
        diary = Object.freeze({
          at: at.toISOString(),
          text: this.#gate.assertSafeText(requireText(rawDay.diary.text, 'diary.text')),
          source: normalizeLifeSource(rawDay.diary.source, this.#gate, at),
        });
      }
      restored.set(key, { seen, appointments, thoughts, diary });
    }
    const nextId = state.nextId;
    if (!Number.isInteger(nextId) || nextId <= maxId) {
      throw new TypeError('windowsill state nextId must exceed every entry id');
    }
    this.#days = restored;
    this.#nextId = nextId;
  }
}

function isQuietHours(date, quietHours = PROACTIVE_DEFAULTS.quietHours, timeZone = null) {
  const minute = minuteOfDay(date, timeZone);
  const start = parseTimeToMinutes(quietHours.start, 'quietHours.start');
  const end = parseTimeToMinutes(quietHours.end, 'quietHours.end');
  return isMinuteInRange(minute, start, end);
}

function normalizeProactiveOptions(input = null) {
  if (input === null || input === undefined) {
    return Object.freeze({
      quietHours: PROACTIVE_DEFAULTS.quietHours,
      dailyLimit: null,
      minIntervalMs: null,
      cooldownMs: null,
      longSilenceMs: PROACTIVE_DEFAULTS.longSilenceMs,
      ignoreAfterMs: PROACTIVE_DEFAULTS.ignoreAfterMs,
    });
  }
  if (!isPlainObject(input)) throw new TypeError('proactive policy must be an object');
  const quiet = input.quietHours ?? PROACTIVE_DEFAULTS.quietHours;
  if (!isPlainObject(quiet)) throw new TypeError('proactive quietHours must be an object');
  parseTimeToMinutes(quiet.start, 'quietHours.start');
  parseTimeToMinutes(quiet.end, 'quietHours.end');
  const nullableLimit = (value, name, min, max) => {
    if (value === null || value === undefined) return null;
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new TypeError(`${name} must be an integer between ${min} and ${max} or null`);
    }
    return value;
  };
  const nullableMs = (value, name) => {
    if (value === null || value === undefined) return null;
    const number = requireFiniteNumber(value, name);
    if (number < 0) throw new TypeError(`${name} must not be negative`);
    return number;
  };
  const positiveMs = (value, name, fallback) => {
    if (value === undefined || value === null) return fallback;
    const number = requireFiniteNumber(value, name);
    if (number <= 0) throw new TypeError(`${name} must be positive`);
    return number;
  };
  return Object.freeze({
    quietHours: Object.freeze({ start: quiet.start, end: quiet.end }),
    dailyLimit: nullableLimit(input.dailyLimit, 'dailyLimit', 1, 50),
    minIntervalMs: nullableMs(input.minIntervalMs, 'minIntervalMs'),
    cooldownMs: nullableMs(input.cooldownMs, 'cooldownMs'),
    longSilenceMs: positiveMs(input.longSilenceMs, 'longSilenceMs', PROACTIVE_DEFAULTS.longSilenceMs),
    ignoreAfterMs: positiveMs(input.ignoreAfterMs, 'ignoreAfterMs', PROACTIVE_DEFAULTS.ignoreAfterMs),
  });
}

/**
 * Proactive contact policy: triggers are share threshold, long silence,
 * appointment due, and a wake check-in. Frequency is adjustable (restraint
 * is the lowest, default; standard; active) but there is no off switch.
 * Quiet hours block proactive messages and pushes, never replies to the
 * user. A proactive message unanswered for 24 hours counts as ignored and
 * doubles the next minimum interval, up to four times, until the user
 * responds.
 */
export class ProactivePolicy {
  #now;
  #onChange;
  #frequency;
  #state;
  #policy;
  #timezone;

  constructor({
    frequency = PROACTIVE_DEFAULTS.defaultLevel, now = () => new Date(), onChange = null,
    policy = null, timezone = null,
  } = {}) {
    if (typeof now !== 'function') throw new TypeError('now must be a function');
    if (onChange !== null && typeof onChange !== 'function') throw new TypeError('onChange must be a function');
    this.#now = now;
    this.#onChange = onChange;
    this.#policy = normalizeProactiveOptions(policy);
    this.#frequency = this.#validateFrequency(frequency);
    this.#timezone = timezone === null || timezone === undefined ? null : requireTimeZone(timezone);
    const startedAt = requireValidDate(now(), 'now').toISOString();
    this.#state = {
      startedAt,
      unansweredContactTimes: [],
      ignoredStreak: 0,
      lastContactAt: null,
      lastResponseAt: null,
      lastUserAt: null,
      dailyCounts: {},
    };
  }

  #validateFrequency(level) {
    if (level === 'off' || level === false || level === null) {
      throw new TypeError('proactive contact has no off switch; choose restraint, standard, or active');
    }
    if (!Object.hasOwn(PROACTIVE_FREQUENCY_LEVELS, level)) {
      throw new TypeError(`frequency must be one of: ${Object.keys(PROACTIVE_FREQUENCY_LEVELS).join(', ')}`);
    }
    return level;
  }

  get frequency() { return this.#frequency; }
  get level() { return PROACTIVE_FREQUENCY_LEVELS[this.#frequency]; }
  get policy() {
    const level = this.level;
    return Object.freeze({
      frequency: this.#frequency,
      level: level.label,
      quietHours: this.#policy.quietHours,
      dailyLimit: this.#policy.dailyLimit ?? level.dailyLimit,
      minIntervalMs: this.#policy.minIntervalMs ?? level.minIntervalMs,
      cooldownMs: this.#policy.cooldownMs ?? level.cooldownMs,
      longSilenceMs: this.#policy.longSilenceMs,
      ignoreAfterMs: this.#policy.ignoreAfterMs,
      multiplier: this.multiplier,
      timezone: this.#timezone,
    });
  }
  get multiplier() {
    return Math.min(PROACTIVE_DEFAULTS.ignoreMaxMultiplier,
      PROACTIVE_DEFAULTS.ignoreBackoffMultiplier ** this.#state.ignoredStreak);
  }
  get ignoredStreak() { return this.#state.ignoredStreak; }
  get lastContactAt() { return this.#state.lastContactAt; }
  get lastUserAt() { return this.#state.lastUserAt; }

  setFrequency(level) {
    this.#frequency = this.#validateFrequency(level);
    this.#onChange?.();
    return this.#frequency;
  }

  #checkedNow(at) {
    return at === null || at === undefined
      ? requireValidDate(this.#now(), 'now')
      : requireValidDate(at, 'at');
  }

  // Count proactive contacts left unanswered for 24 hours as ignored.
  #processIgnored(now) {
    let changed = false;
    const queue = this.#state.unansweredContactTimes;
    while (queue.length > 0 && now.getTime() - new Date(queue[0]).getTime() >= this.#policy.ignoreAfterMs) {
      queue.shift();
      const maxStreak = Math.round(
        Math.log(PROACTIVE_DEFAULTS.ignoreMaxMultiplier)
        / Math.log(PROACTIVE_DEFAULTS.ignoreBackoffMultiplier),
      );
      this.#state.ignoredStreak = Math.min(maxStreak, this.#state.ignoredStreak + 1);
      changed = true;
    }
    if (changed) this.#onChange?.();
    return changed;
  }

  noteUserInteraction(at = null) {
    const now = this.#checkedNow(at);
    const iso = now.toISOString();
    this.#state.lastUserAt = iso;
    this.#state.lastResponseAt = iso;
    this.#state.unansweredContactTimes = [];
    this.#state.ignoredStreak = 0;
    this.#onChange?.();
    return Object.freeze({ at: iso });
  }

  noteUserResponse(at = null) {
    return this.noteUserInteraction(at);
  }

  evaluate({ trigger, at = null, isReply = false } = {}) {
    if (!PROACTIVE_TRIGGERS.includes(trigger)) {
      throw new TypeError(`trigger must be one of: ${PROACTIVE_TRIGGERS.join(', ')}`);
    }
    if (typeof isReply !== 'boolean') throw new TypeError('isReply must be a boolean');
    const now = this.#checkedNow(at);
    const effective = this.policy;
    if (isReply) {
      return Object.freeze({
        allowed: true, reason: 'reply-always-allowed', trigger, frequency: this.#frequency,
        channel: 'local-chat',
      });
    }
    this.#processIgnored(now);
    const base = {
      trigger, frequency: this.#frequency, level: effective.level,
      dailyLimit: effective.dailyLimit, multiplier: this.multiplier,
    };
    if (isQuietHours(now, effective.quietHours, this.#timezone)) {
      return Object.freeze({ ...base, allowed: false, reason: 'quiet-hours' });
    }
    if (trigger === 'long-silence') {
      const lastUser = this.#state.lastUserAt ?? this.#state.startedAt;
      if (now.getTime() - new Date(lastUser).getTime() < effective.longSilenceMs) {
        return Object.freeze({ ...base, allowed: false, reason: 'not-long-silence' });
      }
    }
    if (this.#state.lastContactAt !== null) {
      const elapsed = now.getTime() - new Date(this.#state.lastContactAt).getTime();
      const effectiveMinInterval = effective.minIntervalMs * this.multiplier;
      if (elapsed < effectiveMinInterval) {
        return Object.freeze({
          ...base, allowed: false, reason: 'min-interval', effectiveMinIntervalMs: effectiveMinInterval,
        });
      }
      if (elapsed < effective.cooldownMs) {
        return Object.freeze({ ...base, allowed: false, reason: 'cooldown' });
      }
    }
    const dateKey = localDateKey(now, this.#timezone);
    const count = this.#state.dailyCounts[dateKey] ?? 0;
    if (count >= effective.dailyLimit) {
      return Object.freeze({ ...base, allowed: false, reason: 'daily-limit', dailyCount: count });
    }
    return Object.freeze({ ...base, allowed: true, reason: 'allowed', dailyCount: count });
  }

  recordContact({ trigger, at = null } = {}) {
    if (!PROACTIVE_TRIGGERS.includes(trigger)) {
      throw new TypeError(`trigger must be one of: ${PROACTIVE_TRIGGERS.join(', ')}`);
    }
    const now = this.#checkedNow(at);
    this.#processIgnored(now);
    const iso = now.toISOString();
    this.#state.unansweredContactTimes.push(iso);
    if (this.#state.unansweredContactTimes.length > 100) {
      this.#state.unansweredContactTimes.shift();
    }
    this.#state.lastContactAt = iso;
    const dateKey = localDateKey(now, this.#timezone);
    this.#state.dailyCounts[dateKey] = (this.#state.dailyCounts[dateKey] ?? 0) + 1;
    this.#onChange?.();
    return Object.freeze({
      at: iso, trigger, frequency: this.#frequency, ignoredStreak: this.#state.ignoredStreak,
    });
  }

  snapshot() {
    return {
      frequency: this.#frequency,
      state: {
        startedAt: this.#state.startedAt,
        unansweredContactTimes: [...this.#state.unansweredContactTimes],
        ignoredStreak: this.#state.ignoredStreak,
        lastContactAt: this.#state.lastContactAt,
        lastResponseAt: this.#state.lastResponseAt,
        lastUserAt: this.#state.lastUserAt,
        dailyCounts: { ...this.#state.dailyCounts },
      },
    };
  }

  restore(snapshot) {
    if (!isPlainObject(snapshot) || !isPlainObject(snapshot.state)) {
      throw new TypeError('proactive state must be an object with state');
    }
    for (const key of Object.keys(snapshot)) {
      if (!['frequency', 'state'].includes(key)) throw new TypeError(`unknown proactive state key: ${key}`);
    }
    const frequency = this.#validateFrequency(snapshot.frequency);
    const state = snapshot.state;
    const keys = ['startedAt', 'unansweredContactTimes', 'ignoredStreak',
      'lastContactAt', 'lastResponseAt', 'lastUserAt', 'dailyCounts'];
    for (const key of Object.keys(state)) {
      if (!keys.includes(key)) throw new TypeError(`unknown proactive state field: ${key}`);
    }
    const startedAt = requireValidDate(state.startedAt, 'proactive.startedAt').toISOString();
    if (!Array.isArray(state.unansweredContactTimes) || state.unansweredContactTimes.length > 100) {
      throw new TypeError('proactive unansweredContactTimes must be an array');
    }
    const queue = state.unansweredContactTimes.map((value) =>
      requireValidDate(value, 'proactive unansweredContactTimes entry').toISOString());
    if (!Number.isInteger(state.ignoredStreak) || state.ignoredStreak < 0 || state.ignoredStreak > 2) {
      throw new TypeError('proactive ignoredStreak must be an integer between 0 and 2');
    }
    const nullableDate = (value, name) =>
      (value === null || value === undefined ? null : requireValidDate(value, name).toISOString());
    const lastContactAt = nullableDate(state.lastContactAt, 'proactive.lastContactAt');
    const lastResponseAt = nullableDate(state.lastResponseAt, 'proactive.lastResponseAt');
    const lastUserAt = nullableDate(state.lastUserAt, 'proactive.lastUserAt');
    const dailyCounts = state.dailyCounts ?? {};
    if (!isPlainObject(dailyCounts)) throw new TypeError('proactive dailyCounts must be an object');
    const counts = {};
    for (const [key, value] of Object.entries(dailyCounts)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) throw new TypeError('proactive dailyCounts key must be a date');
      if (!Number.isInteger(value) || value < 0) {
        throw new TypeError('proactive dailyCounts values must be non-negative integers');
      }
      counts[key] = value;
    }
    this.#frequency = frequency;
    this.#state = {
      startedAt, unansweredContactTimes: queue, ignoredStreak: state.ignoredStreak,
      lastContactAt, lastResponseAt, lastUserAt, dailyCounts: counts,
    };
  }
}

/**
 * Push settings. The default is local-page only (shown inside the local
 * host page). Browser system notifications stay off until the user
 * explicitly confirms. Email and webhook fields exist for configuration
 * only and are marked unimplemented; enabling them is refused, and the
 * core never sends external messages or widens the allowlist.
 */
export function defaultPushSettings() {
  return Object.freeze({
    channel: PUSH_POLICY.defaultChannel,
    browserNotification: false,
    email: Object.freeze({ enabled: false, address: null, implemented: false }),
    webhook: Object.freeze({ enabled: false, url: null, implemented: false }),
  });
}

function validateEmailAddress(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || value.trim().length > 320
      || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) {
    throw new TypeError('push email address must be a plain email address or null');
  }
  return value.trim();
}

function validateWebhookUrl(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || value.trim().length > 2_048) {
    throw new TypeError('push webhook url must be a string or null');
  }
  let parsed;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new TypeError('push webhook url must be a valid URL');
  }
  if (parsed.protocol !== 'https:') throw new TypeError('push webhook url must use https');
  if (parsed.username || parsed.password) throw new TypeError('push webhook url must not contain userinfo');
  return parsed.toString();
}

export function validatePushSettings(input = defaultPushSettings()) {
  if (!isPlainObject(input)) throw new TypeError('push settings must be an object');
  for (const key of Object.keys(input)) {
    if (!['channel', 'browserNotification', 'email', 'webhook'].includes(key)) {
      throw new TypeError(`unknown push settings key: ${key}`);
    }
  }
  const channel = input.channel ?? PUSH_POLICY.defaultChannel;
  if (!PUSH_POLICY.channels.includes(channel)) {
    throw new TypeError(`push channel must be one of: ${PUSH_POLICY.channels.join(', ')}`);
  }
  const browserNotification = input.browserNotification ?? PUSH_POLICY.browserNotificationDefault;
  if (typeof browserNotification !== 'boolean') {
    throw new TypeError('push browserNotification must be a boolean');
  }
  if (channel === 'browser-notification' && browserNotification !== true) {
    throw new Error('browser-notification channel requires browser notifications to be enabled explicitly');
  }
  const emailInput = input.email ?? {};
  if (!isPlainObject(emailInput)) throw new TypeError('push email must be an object');
  for (const key of Object.keys(emailInput)) {
    if (!['enabled', 'address', 'implemented'].includes(key)) {
      throw new TypeError(`unknown push email key: ${key}`);
    }
  }
  if (emailInput.enabled === true) {
    throw new Error('blocked: email delivery is not implemented; only the setting field is kept');
  }
  if (emailInput.enabled !== undefined && emailInput.enabled !== false) {
    throw new TypeError('push email enabled must be false');
  }
  if (emailInput.implemented === true) throw new TypeError('push email implemented must stay false');
  const webhookInput = input.webhook ?? {};
  if (!isPlainObject(webhookInput)) throw new TypeError('push webhook must be an object');
  for (const key of Object.keys(webhookInput)) {
    if (!['enabled', 'url', 'implemented'].includes(key)) {
      throw new TypeError(`unknown push webhook key: ${key}`);
    }
  }
  if (webhookInput.enabled === true) {
    throw new Error('blocked: webhook delivery is not implemented; only the setting field is kept');
  }
  if (webhookInput.enabled !== undefined && webhookInput.enabled !== false) {
    throw new TypeError('push webhook enabled must be false');
  }
  if (webhookInput.implemented === true) throw new TypeError('push webhook implemented must stay false');
  return Object.freeze({
    channel,
    browserNotification,
    email: Object.freeze({
      enabled: false,
      address: validateEmailAddress(emailInput.address ?? null),
      implemented: PUSH_POLICY.emailImplemented,
    }),
    webhook: Object.freeze({
      enabled: false,
      url: validateWebhookUrl(webhookInput.url ?? null),
      implemented: PUSH_POLICY.webhookImplemented,
    }),
  });
}

export function updatePushSettings(current = defaultPushSettings(), patch = {}) {
  const base = validatePushSettings(current);
  if (!isPlainObject(patch)) throw new TypeError('push settings patch must be an object');
  for (const key of Object.keys(patch)) {
    if (!['channel', 'browserNotification', 'userConfirmed', 'email', 'webhook'].includes(key)) {
      throw new TypeError(`unknown push settings patch key: ${key}`);
    }
  }
  if (patch.userConfirmed !== undefined && typeof patch.userConfirmed !== 'boolean') {
    throw new TypeError('userConfirmed must be a boolean');
  }
  const browserNotification = patch.browserNotification ?? base.browserNotification;
  if (typeof browserNotification !== 'boolean') {
    throw new TypeError('push browserNotification must be a boolean');
  }
  if (patch.browserNotification === true && patch.userConfirmed !== true) {
    throw new Error('blocked: browser system notifications require the user to enable them explicitly');
  }
  let channel = patch.channel ?? base.channel;
  if (patch.channel === undefined && browserNotification === false && channel === 'browser-notification') {
    channel = 'local-page';
  }
  if (channel === 'browser-notification' && browserNotification !== true) {
    throw new Error('browser-notification channel requires browser notifications to be enabled explicitly');
  }
  const next = {
    channel,
    browserNotification,
    email: base.email,
    webhook: base.webhook,
  };
  if (patch.email !== undefined) {
    if (!isPlainObject(patch.email)) throw new TypeError('push email patch must be an object');
    next.email = { ...base.email, ...patch.email };
  }
  if (patch.webhook !== undefined) {
    if (!isPlainObject(patch.webhook)) throw new TypeError('push webhook patch must be an object');
    next.webhook = { ...base.webhook, ...patch.webhook };
  }
  return validatePushSettings(next);
}

/**
 * Fetch plan for one wake: the core sets the limits and refusals, the
 * host performs the actual reads. X stays off unless enabled with a
 * positive daily budget; Meta personal accounts are unsupported; YouTube
 * captions that cannot be read fall back to title/description/comments
 * and must be marked as limited.
 */
function fetchLimitValue(value, fallback, name) {
  if (value === undefined || value === null) return fallback;
  const number = requireFiniteNumber(value, name);
  if (number < 0) throw new TypeError(`${name} must not be negative`);
  return number;
}

export function buildFetchPlan({ platform, config = {}, limits = null } = {}) {
  const name = requireText(platform, 'platform').toLowerCase();
  if (!LIFE_PLATFORMS.includes(name)) throw new TypeError(`unsupported platform: ${name}`);
  if (!isPlainObject(config)) throw new TypeError('config must be an object');
  if (limits !== null && limits !== undefined && !isPlainObject(limits)) {
    throw new TypeError('limits must be an object');
  }
  const custom = isPlainObject(limits?.[name]) ? limits[name] : {};
  const perWakeMax = fetchLimitValue(limits?.perPlatformPerWakeMax, FETCH_LIMITS.perPlatformPerWakeMax,
    'perPlatformPerWakeMax');
  if (name === 'youtube') {
    const youtube = isPlainObject(config.youtube) ? config.youtube : {};
    return Object.freeze({
      platform: 'youtube',
      allowed: youtube.enabled !== false,
      reason: youtube.enabled === false ? 'youtube-disabled' : 'allowed',
      limits: Object.freeze({
        searchKeywordsMax: fetchLimitValue(custom.searchKeywordsMax,
          FETCH_LIMITS.youtube.searchKeywordsMax, 'youtube.searchKeywordsMax'),
        resultsPerKeyword: fetchLimitValue(custom.resultsPerKeyword,
          FETCH_LIMITS.youtube.resultsPerKeyword, 'youtube.resultsPerKeyword'),
        subscriptionVideosMax: fetchLimitValue(custom.subscriptionVideosMax,
          FETCH_LIMITS.youtube.subscriptionVideosMax, 'youtube.subscriptionVideosMax'),
        commentsPerVideoMax: fetchLimitValue(custom.commentsPerVideoMax,
          FETCH_LIMITS.youtube.commentsPerVideoMax, 'youtube.commentsPerVideoMax'),
        maxVideosWithComments: fetchLimitValue(custom.maxVideosWithComments,
          FETCH_LIMITS.youtube.maxVideosWithComments, 'youtube.maxVideosWithComments'),
        perWakeMax,
        dailyUnitLimit: youtube.dailyUnitLimit
          ?? fetchLimitValue(custom.dailyUnitLimit, FETCH_LIMITS.youtube.dailyUnitLimit, 'youtube.dailyUnitLimit'),
        dailySearchLimit: youtube.dailySearchLimit
          ?? fetchLimitValue(custom.dailySearchLimit, FETCH_LIMITS.youtube.dailySearchLimit,
            'youtube.dailySearchLimit'),
      }),
      notes: Object.freeze(['字幕拿不到時只讀標題、簡介與留言並標示，不臆測內容']),
    });
  }
  if (name === 'x') {
    const x = isPlainObject(config.x) ? config.x : {};
    const budget = typeof x.dailyBudgetUsd === 'number' ? x.dailyBudgetUsd : 0;
    const enabled = x.enabled === true && budget > 0;
    let reason = 'allowed';
    if (x.enabled !== true) reason = 'x-disabled';
    else if (!(budget > 0)) reason = 'x-budget-missing';
    return Object.freeze({
      platform: 'x',
      allowed: enabled,
      reason,
      limits: Object.freeze({
        trackedAccountsMax: fetchLimitValue(custom.trackedAccountsMax,
          FETCH_LIMITS.x.trackedAccountsMax, 'x.trackedAccountsMax'),
        keywordItemsMax: fetchLimitValue(custom.keywordItemsMax,
          FETCH_LIMITS.x.keywordItemsMax, 'x.keywordItemsMax'),
        perWakeMax,
        dailyBudgetUsd: budget,
      }),
      notes: Object.freeze(['X 為付費平台，預設關閉；填了正數每日費用上限才啟用']),
    });
  }
  const meta = isPlainObject(config.meta) ? config.meta : {};
  const surfaceKey = { facebook: 'facebookPage', instagram: 'instagramProfessional', threads: 'threads' }[name];
  const allowed = meta[surfaceKey] !== false;
  return Object.freeze({
    platform: name,
    allowed,
    reason: allowed ? 'allowed' : 'meta-surface-disabled',
    limits: Object.freeze({
      perPlatformMax: fetchLimitValue(custom.perPlatformMax,
        FETCH_LIMITS.meta.perPlatformMax, `${name}.perPlatformMax`),
      perWakeMax,
    }),
    notes: Object.freeze(['只讀管理或授權的粉專、IG 商業帳號與 Threads；個人帳號不支援']),
  });
}

function normalizeSharePolicy(input = null) {
  if (input === null || input === undefined) return SHARE_POLICY;
  if (!isPlainObject(input)) throw new TypeError('share policy must be an object');
  const threshold = input.threshold ?? SHARE_POLICY.threshold;
  const recordThreshold = input.recordThreshold ?? SHARE_POLICY.recordThreshold;
  const topicCooldownMs = input.topicCooldownMs ?? SHARE_POLICY.topicCooldownMs;
  for (const [value, name] of [[threshold, 'threshold'], [recordThreshold, 'recordThreshold']]) {
    if (!Number.isInteger(value) || value < 0 || value > 100) {
      throw new TypeError(`${name} must be an integer between 0 and 100`);
    }
  }
  if (recordThreshold > threshold) {
    throw new TypeError('recordThreshold must not exceed threshold');
  }
  const cooldown = requireFiniteNumber(topicCooldownMs, 'topicCooldownMs');
  if (cooldown < 0) throw new TypeError('topicCooldownMs must not be negative');
  return Object.freeze({
    scoreMin: SHARE_POLICY.scoreMin,
    scoreMax: SHARE_POLICY.scoreMax,
    threshold,
    recordThreshold,
    topicCooldownMs: cooldown,
  });
}

function normalizeWriteLimits(input = null) {
  if (input === null || input === undefined) return WRITE_LIMITS;
  if (!isPlainObject(input)) throw new TypeError('write limits must be an object');
  const platform = input.dailyPlatformPostLimit ?? WRITE_LIMITS.dailyPlatformPostLimit;
  const total = input.dailyTotalPostLimit ?? WRITE_LIMITS.dailyTotalPostLimit;
  if (!Number.isInteger(platform) || platform < 0 || platform > 50) {
    throw new TypeError('dailyPlatformPostLimit must be an integer between 0 and 50');
  }
  if (!Number.isInteger(total) || total < 0 || total > 100) {
    throw new TypeError('dailyTotalPostLimit must be an integer between 0 and 100');
  }
  return Object.freeze({
    defaultMode: WRITE_LIMITS.defaultMode,
    modes: WRITE_LIMITS.modes,
    dailyPlatformPostLimit: platform,
    dailyTotalPostLimit: total,
  });
}

function normalizeFetchLoopLimits(input = null) {
  if (input === null || input === undefined) {
    return Object.freeze({ perPlatformPerWakeMax: FETCH_LIMITS.perPlatformPerWakeMax });
  }
  if (!isPlainObject(input)) throw new TypeError('fetch limits must be an object');
  const value = input.perPlatformPerWakeMax ?? FETCH_LIMITS.perPlatformPerWakeMax;
  if (!Number.isInteger(value) || value < 1 || value > 200) {
    throw new TypeError('perPlatformPerWakeMax must be an integer between 1 and 200');
  }
  return Object.freeze({ perPlatformPerWakeMax: value });
}

function normalizeAppointmentPolicy(input = null) {
  if (input === null || input === undefined) return APPOINTMENT_POLICY;
  if (!isPlainObject(input)) throw new TypeError('appointment policy must be an object');
  const maxPending = input.maxPending ?? APPOINTMENT_POLICY.maxPending;
  const minIntervalMs = input.minIntervalMs ?? APPOINTMENT_POLICY.minIntervalMs;
  if (!Number.isInteger(maxPending) || maxPending < 1 || maxPending > 20) {
    throw new TypeError('appointment maxPending must be an integer between 1 and 20');
  }
  const gap = requireFiniteNumber(minIntervalMs, 'minIntervalMs');
  if (gap < 0) throw new TypeError('appointment minIntervalMs must not be negative');
  return Object.freeze({
    maxPending,
    minIntervalMs: gap,
    activities: APPOINTMENT_POLICY.activities,
    platformPosting: false,
  });
}

function sanitizeDetails(details, gate) {
  if (!isPlainObject(details)) return Object.freeze({});
  const safe = {};
  for (const key of ['title', 'activity', 'note']) {
    const value = details[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string') throw new TypeError(`details.${key} must be a string`);
    const trimmed = value.trim();
    if (trimmed === '') continue;
    safe[key] = gate.assertSafeText(trimmed);
  }
  return Object.freeze(safe);
}

function proactiveLocalMessage(trigger, details) {
  if (trigger === 'share-threshold') {
    return details.title
      ? `想跟你分享一則內容：${details.title}`
      : '想跟你分享一則剛剛看到的內容。';
  }
  if (trigger === 'long-silence') return '好一陣子沒聊天了，想問問你今天過得怎麼樣。';
  if (trigger === 'appointment-due') {
    return details.activity
      ? `之前排的「${details.activity}」時間到了，要一起做嗎？`
      : '之前排好的事情時間到了。';
  }
  return '我醒來看一下今天的內容，順便跟你打聲招呼。';
}

function proactivePushSummary(trigger, details) {
  if (trigger === 'share-threshold') {
    return details.title ? `分享一則內容：${details.title}` : '想分享一則內容';
  }
  if (trigger === 'long-silence') return '好一陣子沒聊天了，想問問你近況';
  if (trigger === 'appointment-due') {
    return details.activity ? `預約時間到了：${details.activity}` : '預約時間到了';
  }
  return '醒來打聲招呼';
}

/**
 * LifeLoop wires the life-loop pieces into one stateful pure-logic core.
 * The host calls wake() on a timer, fetches content itself, passes items
 * to browse()/decideContent(), relays share decisions to chat and pushes,
 * reports user responses back, and persists snapshot() across restarts.
 * Nothing here performs I/O; every decision carries a reason code.
 */
export class LifeLoop {
  #gate;
  #now;
  #random;
  #onChange;
  #schedule;
  #taste;
  #memory;
  #windowsill;
  #proactive;
  #mood;
  #shareDesire;
  #pushSettings;
  #writeMode;
  #sharePolicy;
  #tastePolicy;
  #writeLimits;
  #fetchLimits;
  #appointmentPolicy;
  #timezone;
  #wakeLog = {};
  #wakePlans = {};
  #seen = new Set();
  #shared = new Set();
  #interacted = new Set();
  #topicSharedAt = new Map();
  #postCounts = {};
  #sleeping = { sleeping: false, quotaExhausted: false };

  constructor({
    safetyGate = new SafetyGate(),
    now = () => new Date(),
    random = Math.random,
    mood = null,
    shareDesire = null,
    schedule = null,
    taste = null,
    memory = null,
    windowsill = null,
    proactive = null,
    pushSettings = null,
    writeMode = WRITE_LIMITS.defaultMode,
    sharePolicy = null,
    writeLimits = null,
    fetchLimits = null,
    appointmentPolicy = null,
    memoryPolicy = null,
    proactivePolicy = null,
    wakePolicy = null,
    tastePolicy = null,
    timezone = null,
    onChange = null,
  } = {}) {
    if (!(safetyGate instanceof SafetyGate)) throw new TypeError('safetyGate is required');
    if (typeof now !== 'function') throw new TypeError('now must be a function');
    if (typeof random !== 'function') throw new TypeError('random must be a function');
    if (onChange !== null && typeof onChange !== 'function') throw new TypeError('onChange must be a function');
    this.#gate = safetyGate;
    this.#now = now;
    this.#random = random;
    this.#onChange = onChange;
    const started = requireValidDate(now(), 'now');
    if (mood !== null && !(mood instanceof MoodState)) throw new TypeError('mood must be a MoodState');
    if (shareDesire !== null && !(shareDesire instanceof ShareDesire)) {
      throw new TypeError('shareDesire must be a ShareDesire');
    }
    if (schedule !== null && !(schedule instanceof LifeSchedule)) {
      throw new TypeError('schedule must be a LifeSchedule');
    }
    if (taste !== null && !(taste instanceof TasteProfile)) throw new TypeError('taste must be a TasteProfile');
    if (memory !== null && !(memory instanceof LifeMemory)) throw new TypeError('memory must be a LifeMemory');
    if (windowsill !== null && !(windowsill instanceof WindowsillBook)) {
      throw new TypeError('windowsill must be a WindowsillBook');
    }
    if (proactive !== null && !(proactive instanceof ProactivePolicy)) {
      throw new TypeError('proactive must be a ProactivePolicy');
    }
    this.#mood = mood ?? new MoodState({ now: started.getTime(), onChange });
    this.#shareDesire = shareDesire ?? new ShareDesire({ threshold: 1, cooldownMs: 0, onChange });
    this.#sharePolicy = normalizeSharePolicy(sharePolicy);
    this.#writeLimits = normalizeWriteLimits(writeLimits);
    this.#fetchLimits = normalizeFetchLoopLimits(fetchLimits);
    this.#appointmentPolicy = normalizeAppointmentPolicy(appointmentPolicy);
    const resolvedTimezone = timezone === null || timezone === undefined
      ? (schedule?.timezone ?? null)
      : requireTimeZone(timezone);
    this.#timezone = resolvedTimezone;
    const resolvedQuietHours = proactive !== null
      ? proactive.policy.quietHours
      : normalizeProactiveOptions(proactivePolicy).quietHours;
    if (schedule === null) {
      this.#schedule = new LifeSchedule({
        ...(wakePolicy ?? {}), timezone: resolvedTimezone, quietHours: resolvedQuietHours,
      });
    } else if (schedule.quietHours !== null) {
      this.#schedule = schedule;
    } else {
      // Deep-night priority is a core rule, not a host-side afterthought.
      // Rebuild an external schedule that did not carry quiet hours so the
      // wake window is clipped or cancelled consistently everywhere.
      this.#schedule = new LifeSchedule({
        windows: schedule.windows.map(({ start, end }) => ({ start, end })),
        skipChance: schedule.skipChance,
        maxWakesPerWindow: schedule.maxWakesPerWindow,
        maxWakesPerDay: schedule.maxWakesPerDay,
        avoidTopOfHourMinutes: schedule.avoidTopOfHourMinutes,
        timezone: schedule.timezone,
        quietHours: resolvedQuietHours,
      });
    }
    this.#tastePolicy = normalizeTastePolicy(
      tastePolicy ?? (taste instanceof TasteProfile ? taste.policy : null));
    if (taste !== null && tastePolicy !== null && tastePolicy !== undefined) {
      taste.update({ policy: this.#tastePolicy });
    }
    this.#taste = taste ?? new TasteProfile({ safetyGate, policy: this.#tastePolicy });
    this.#memory = memory ?? new LifeMemory({ safetyGate, now, onChange, policy: memoryPolicy });
    this.#windowsill = windowsill ?? new WindowsillBook({
      safetyGate, now, onChange, timezone: resolvedTimezone,
    });
    this.#proactive = proactive ?? new ProactivePolicy({
      now, onChange, policy: proactivePolicy, timezone: resolvedTimezone,
    });
    this.#pushSettings = validatePushSettings(pushSettings ?? defaultPushSettings());
    this.#setWriteMode(writeMode);
  }

  #setWriteMode(mode) {
    if (!WRITE_LIMITS.modes.includes(mode)) {
      throw new TypeError(`writeMode must be one of: ${WRITE_LIMITS.modes.join(', ')}`);
    }
    this.#writeMode = mode;
  }

  get schedule() { return this.#schedule; }
  get taste() { return this.#taste; }
  get tastePolicy() { return this.#tastePolicy; }
  get memory() { return this.#memory; }
  get windowsill() { return this.#windowsill; }
  get proactive() { return this.#proactive; }
  get mood() { return this.#mood; }
  get shareDesire() { return this.#shareDesire; }
  get pushSettings() { return this.#pushSettings; }
  get writeMode() { return this.#writeMode; }
  get timezone() { return this.#timezone; }
  get sleeping() { return Object.freeze({ ...this.#sleeping }); }
  get policy() {
    const schedule = this.#schedule;
    return Object.freeze({
      timezone: this.#timezone,
      share: this.#sharePolicy,
      wake: Object.freeze({
        windows: Object.freeze(schedule.windows.map(({ start, end }) => Object.freeze({ start, end }))),
        skipChance: schedule.skipChance,
        maxWakesPerWindow: schedule.maxWakesPerWindow,
        maxWakesPerDay: schedule.maxWakesPerDay,
        avoidTopOfHourMinutes: schedule.avoidTopOfHourMinutes,
        quietHours: schedule.quietHours,
        timezone: schedule.timezone,
        wakeActions: WAKE_POLICY.wakeActions,
        bedtimeAction: WAKE_POLICY.bedtimeAction,
      }),
      writes: this.#writeLimits,
      fetch: this.#fetchLimits,
      appointments: this.#appointmentPolicy,
      memory: this.#memory.policy,
      proactive: this.#proactive.policy,
      taste: this.#tastePolicy,
    });
  }

  #notify() {
    this.#onChange?.();
  }

  #checkedNow(at) {
    return at === null || at === undefined
      ? requireValidDate(this.#now(), 'now')
      : requireValidDate(at, 'at');
  }

  setWriteMode(mode) {
    this.#setWriteMode(mode);
    this.#notify();
    return this.#writeMode;
  }

  updatePushSettings(patch) {
    this.#pushSettings = updatePushSettings(this.#pushSettings, patch);
    this.#notify();
    return this.#pushSettings;
  }

  // ---- wake / sleep -----------------------------------------------------

  setSleepState({ sleeping, quotaExhausted = false } = {}) {
    if (typeof sleeping !== 'boolean') throw new TypeError('sleeping must be a boolean');
    if (typeof quotaExhausted !== 'boolean') throw new TypeError('quotaExhausted must be a boolean');
    if (quotaExhausted && !sleeping) throw new TypeError('quotaExhausted requires sleeping');
    this.#sleeping = { sleeping, quotaExhausted };
    this.#notify();
    return Object.freeze({ ...this.#sleeping });
  }

  // Wake logs and per-window plans are only useful for recent policy
  // decisions; keep 14 local calendar days (today plus the previous 13) and
  // drop older keys so long-running state files cannot grow forever.
  #pruneWakeHistory(now, { notify = true } = {}) {
    const cutoff = addLocalDays(now, -(WAKE_HISTORY_RETENTION_DAYS - 1), this.#timezone);
    const cutoffKey = localDateKey(cutoff, this.#timezone);
    let changed = false;
    for (const key of Object.keys(this.#wakeLog)) {
      if (key < cutoffKey) {
        delete this.#wakeLog[key];
        changed = true;
      }
    }
    for (const key of Object.keys(this.#wakePlans)) {
      if (key.slice(0, 10) < cutoffKey) {
        delete this.#wakePlans[key];
        changed = true;
      }
    }
    if (changed && notify) this.#notify();
    return changed;
  }

  #quietOverlaps(from, to) {
    if (this.#schedule.quietHours === null) return false;
    const fromMs = from.getTime();
    const toMs = to.getTime();
    if (toMs < fromMs) return false;
    if (this.#schedule.isQuietTime(from)) return true;
    if (toMs - fromMs >= DAY_MS) return true;
    let time = Math.ceil(fromMs / MINUTE_MS) * MINUTE_MS;
    for (; time <= toMs; time += MINUTE_MS) {
      if (this.#schedule.isQuietTime(new Date(time))) return true;
    }
    return false;
  }

  #markWakePlanForReschedule(windowKey, now) {
    const plan = this.#wakePlans[windowKey];
    // With no plan yet, leave the window untouched so quiet hours ending
    // goes through the normal plan creation (including its skip roll).
    if (plan === undefined) return;
    if (plan.skipped || plan.reschedule) return;
    const wakeAt = plan.wakeAt === null ? null : new Date(plan.wakeAt);
    const stale = wakeAt === null
      || !Number.isFinite(wakeAt.getTime())
      || wakeAt.getTime() <= now.getTime()
      || this.#schedule.isQuietTime(wakeAt);
    if (!stale) return;
    this.#wakePlans[windowKey] = { skipped: false, wakeAt: null, reschedule: true };
    this.#notify();
  }

  #scheduleWakeAfterQuiet(windowKey, now, rng, { wakesInWindow, wakesToday }) {
    // Quiet hours interrupted this window. Pick a strictly future time in
    // the remaining part of the same window instead of waking immediately
    // when quiet hours end, and skip the window only if no time remains.
    if (wakesInWindow >= this.#schedule.maxWakesPerWindow
        || wakesToday >= this.#schedule.maxWakesPerDay) {
      this.#wakePlans[windowKey] = { skipped: true, wakeAt: null, reschedule: false };
      this.#notify();
      return null;
    }
    const picked = this.#schedule.pickWakeTime(new Date(now.getTime() + MINUTE_MS), rng);
    if (picked === null) {
      this.#wakePlans[windowKey] = { skipped: true, wakeAt: null, reschedule: false };
      this.#notify();
      return null;
    }
    const wakeAt = picked.toISOString();
    this.#wakePlans[windowKey] = { skipped: false, wakeAt, reschedule: false };
    this.#notify();
    return wakeAt;
  }

  #wakesInWindow(windowKey) {
    if (windowKey === null) return 0;
    let count = 0;
    for (const entry of Object.values(this.#wakeLog)) {
      const value = entry.windows?.[windowKey];
      if (Number.isInteger(value)) count += value;
    }
    return count;
  }

  #recordWake(dayLog, dateKey, windowKey) {
    dayLog.total += 1;
    this.#wakeLog[dateKey] = dayLog;
    if (windowKey === null) return;
    // A window can span midnight, so its count always belongs to the bucket
    // keyed by the window's start date rather than the current calendar day.
    const nextWindowCount = this.#wakesInWindow(windowKey) + 1;
    const bucketKey = windowKey.slice(0, 10);
    const bucket = bucketKey === dateKey
      ? dayLog
      : (this.#wakeLog[bucketKey] ?? { total: 0, windows: {} });
    for (const [key, entry] of Object.entries(this.#wakeLog)) {
      if (key !== bucketKey && Object.hasOwn(entry.windows, windowKey)) {
        delete entry.windows[windowKey];
      }
    }
    bucket.windows[windowKey] = nextWindowCount;
    if (bucketKey !== dateKey) this.#wakeLog[bucketKey] = bucket;
  }

  wake({ at = null, random = null, sleeping = null, quotaExhausted = null } = {}) {
    const now = this.#checkedNow(at);
    this.#pruneWakeHistory(now);
    if (quotaExhausted === true) this.#sleeping = { sleeping: true, quotaExhausted: true };
    else if (sleeping === true) this.#sleeping = { sleeping: true, quotaExhausted: false };
    else if (sleeping === false) this.#sleeping = { sleeping: false, quotaExhausted: false };
    if (sleeping !== null && typeof sleeping !== 'boolean') {
      throw new TypeError('sleeping must be a boolean or null');
    }
    if (quotaExhausted !== null && typeof quotaExhausted !== 'boolean') {
      throw new TypeError('quotaExhausted must be a boolean or null');
    }
    const rng = random ?? this.#random;
    if (typeof rng !== 'function') throw new TypeError('random must be a function');
    const dateKey = localDateKey(now, this.#timezone);
    const dayLog = this.#wakeLog[dateKey] ?? { total: 0, windows: {} };
    const windowKey = this.#schedule.windowKey(now);
    const quietWindowKey = windowKey === null && this.#schedule.isQuietTime(now)
      ? this.#schedule.windowKey(now, { ignoreQuietHours: true })
      : null;
    const wakesInWindow = this.#wakesInWindow(windowKey);
    const evaluateOptions = {
      // Skip chance is decided once per window in the wake plan, so the
      // evaluation at the planned time must never roll a skip itself.
      random: () => 0.999999,
      sleeping: this.#sleeping.sleeping,
      quotaExhausted: this.#sleeping.quotaExhausted,
      wakesInWindow,
      wakesToday: dayLog.total,
    };
    if (this.#sleeping.quotaExhausted || this.#sleeping.sleeping || windowKey === null) {
      if (!this.#sleeping.quotaExhausted && !this.#sleeping.sleeping && quietWindowKey !== null) {
        this.#markWakePlanForReschedule(quietWindowKey, now);
      }
      const decision = this.#schedule.evaluateWake(now, evaluateOptions);
      return Object.freeze({ ...decision, woke: false, actions: Object.freeze([]) });
    }
    // One plan per window: decide once whether the whole window is skipped,
    // otherwise pick the first wake time (and later wake times) inside it.
    let plan = this.#wakePlans[windowKey];
    if (plan === undefined) {
      const skipRoll = requireFiniteNumber(rng(), 'random()');
      if (skipRoll < 0 || skipRoll >= 1) throw new TypeError('random() must return a value in [0, 1)');
      if (skipRoll < this.#schedule.skipChance) {
        plan = { skipped: true, wakeAt: null, reschedule: false };
      } else {
        const picked = this.#schedule.pickWakeTime(now, rng);
        plan = { skipped: false, wakeAt: picked ? picked.toISOString() : null, reschedule: false };
      }
      this.#wakePlans[windowKey] = plan;
      this.#notify();
    }
    if (plan.skipped) {
      return Object.freeze({
        wake: false,
        reason: 'skipped-window',
        mayPost: true,
        windowKey,
        woke: false,
        actions: Object.freeze([]),
      });
    }
    if (plan.reschedule) {
      const wakeAt = this.#scheduleWakeAfterQuiet(
        windowKey, now, rng, { wakesInWindow, wakesToday: dayLog.total },
      );
      if (wakeAt === null) {
        return Object.freeze({
          wake: false,
          reason: 'skipped-window',
          mayPost: true,
          windowKey,
          woke: false,
          actions: Object.freeze([]),
        });
      }
      return Object.freeze({
        wake: false,
        reason: 'scheduled',
        mayPost: true,
        windowKey,
        wakeAt,
        woke: false,
        actions: Object.freeze([]),
      });
    }
    if (plan.wakeAt !== null && now.getTime() < new Date(plan.wakeAt).getTime()) {
      return Object.freeze({
        wake: false,
        reason: 'scheduled',
        mayPost: true,
        windowKey,
        wakeAt: plan.wakeAt,
        woke: false,
        actions: Object.freeze([]),
      });
    }
    if (plan.wakeAt !== null && this.#quietOverlaps(new Date(plan.wakeAt), now)) {
      this.#wakePlans[windowKey] = { skipped: false, wakeAt: null, reschedule: true };
      this.#notify();
      const wakeAt = this.#scheduleWakeAfterQuiet(
        windowKey, now, rng, { wakesInWindow, wakesToday: dayLog.total },
      );
      if (wakeAt === null) {
        return Object.freeze({
          wake: false,
          reason: 'skipped-window',
          mayPost: true,
          windowKey,
          woke: false,
          actions: Object.freeze([]),
        });
      }
      return Object.freeze({
        wake: false,
        reason: 'scheduled',
        mayPost: true,
        windowKey,
        wakeAt,
        woke: false,
        actions: Object.freeze([]),
      });
    }
    const decision = this.#schedule.evaluateWake(now, evaluateOptions);
    if (!decision.wake) {
      return Object.freeze({ ...decision, woke: false, actions: Object.freeze([]) });
    }
    this.#recordWake(dayLog, dateKey, windowKey);
    let nextWakeAt = null;
    if (dayLog.total < this.#schedule.maxWakesPerDay
        && wakesInWindow + 1 < this.#schedule.maxWakesPerWindow) {
      const nextPicked = this.#schedule.pickWakeTime(new Date(now.getTime() + MINUTE_MS), rng);
      nextWakeAt = nextPicked ? nextPicked.toISOString() : null;
    }
    this.#wakePlans[windowKey] = { skipped: false, wakeAt: nextWakeAt, reschedule: false };
    this.#notify();
    return Object.freeze({
      ...decision,
      woke: true,
      actions: WAKE_POLICY.wakeActions,
      wakeAt: nextWakeAt,
      mayPost: this.#sleeping.quotaExhausted ? false : true,
    });
  }

  bedtime({ at = null, quotaExhausted = false } = {}) {
    const now = this.#checkedNow(at);
    if (typeof quotaExhausted !== 'boolean') throw new TypeError('quotaExhausted must be a boolean');
    this.#sleeping = { sleeping: true, quotaExhausted };
    this.#notify();
    return Object.freeze({
      action: WAKE_POLICY.bedtimeAction,
      reason: quotaExhausted ? 'quota-exhausted-bedtime' : 'bedtime',
      at: now.toISOString(),
      mayPost: false,
    });
  }

  // ---- content decisions ------------------------------------------------

  #keysFor(item) {
    const idKey = `${item.platform}:${item.id}`;
    const normalized = normalizeTitle(item.title);
    return { idKey, titleKey: normalized === '' ? null : `title:${normalized}` };
  }

  #markSeen(item) {
    const keys = this.#keysFor(item);
    this.#seen.add(keys.idKey);
    if (keys.titleKey !== null) this.#seen.add(keys.titleKey);
  }

  #markShared(item) {
    const keys = this.#keysFor(item);
    this.#shared.add(keys.idKey);
    if (keys.titleKey !== null) this.#shared.add(keys.titleKey);
  }

  #safeOptionalText(value, name) {
    if (value === null || value === undefined) return '';
    if (typeof value !== 'string') throw new TypeError(`${name} must be a string`);
    const trimmed = value.trim();
    return trimmed === '' ? '' : this.#gate.assertSafeText(trimmed);
  }

  #normalizeItem(raw, now) {
    if (!isPlainObject(raw)) throw new TypeError('item must be an object');
    const platform = requireText(raw.platform, 'item.platform').toLowerCase();
    if (!LIFE_PLATFORMS.includes(platform)) {
      throw new TypeError(`unsupported platform: ${platform}`);
    }
    const id = requireText(String(raw.id ?? ''), 'item.id');
    this.#gate.assertSafeText(id);
    const title = this.#gate.assertSafeText(requireText(raw.title, 'item.title'));
    const description = this.#safeOptionalText(raw.description ?? raw.summary, 'item.description');
    const body = this.#safeOptionalText(raw.body ?? raw.content, 'item.body');
    let comments = [];
    if (raw.comments !== undefined && raw.comments !== null) {
      if (!Array.isArray(raw.comments)) throw new TypeError('item.comments must be an array');
      if (raw.comments.length > 50) throw new TypeError('item.comments has too many entries');
      comments = raw.comments.map((comment) => {
        if (typeof comment !== 'string') throw new TypeError('item.comments entries must be strings');
        const trimmed = comment.trim();
        return trimmed === '' ? '' : this.#gate.assertSafeText(trimmed.slice(0, 500));
      }).filter((comment) => comment !== '');
    }
    const url = validateSourceUrl(platform, raw.url ?? null);
    let publishedAt = null;
    if (raw.publishedAt !== null && raw.publishedAt !== undefined) {
      publishedAt = requireValidDate(raw.publishedAt, 'item.publishedAt').toISOString();
    }
    let account = null;
    const rawAccount = raw.account ?? raw.author ?? raw.channelTitle ?? raw.channel ?? null;
    if (rawAccount !== null && rawAccount !== undefined) {
      if (typeof rawAccount !== 'string') throw new TypeError('item.account must be a string');
      const trimmed = rawAccount.trim();
      account = trimmed === '' ? null : this.#gate.assertSafeText(trimmed);
    }
    let captionsObtained = null;
    if (raw.captionsObtained !== null && raw.captionsObtained !== undefined) {
      if (typeof raw.captionsObtained !== 'boolean') {
        throw new TypeError('item.captionsObtained must be a boolean or null');
      }
      captionsObtained = raw.captionsObtained;
    }
    let readError = null;
    const rawReadError = raw.errorCategory ?? raw.readError;
    if (rawReadError !== null && rawReadError !== undefined) {
      readError = this.#gate.assertSafeText(requireText(rawReadError, 'item.readError'));
    }
    let limitedReason = null;
    if (raw.limitedReason !== null && raw.limitedReason !== undefined) {
      limitedReason = this.#gate.assertSafeText(requireText(raw.limitedReason, 'item.limitedReason'));
    }
    let topics = [];
    if (raw.topics !== undefined && raw.topics !== null) {
      if (!Array.isArray(raw.topics)) throw new TypeError('item.topics must be an array');
      topics = raw.topics.map((topic) => this.#gate.assertSafeText(requireText(topic, 'item.topics')));
    }
    const source = normalizeLifeSource({ platform, id, url, observedAt: now }, this.#gate, now);
    return Object.freeze({
      id,
      platform,
      title,
      description,
      body,
      comments: Object.freeze(comments),
      url,
      publishedAt,
      account,
      captionsObtained,
      readError,
      limitedReason,
      tracked: raw.tracked === true || raw.userTracked === true,
      search: raw.search === true || raw.fromSearch === true,
      interacted: raw.interacted === true,
      topics: Object.freeze(topics),
      source,
    });
  }

  #silenceDecision(item, reason, extra = {}) {
    return Object.freeze({
      action: 'silence',
      reason,
      score: extra.score ?? null,
      platform: item.platform,
      id: item.id,
      title: item.title,
      url: item.url,
      ...extra,
    });
  }

  #recordDecision(item, {
    score, reason, whyShare, topics, limited, limitedReason, notice, now, postBlocked = null,
  }) {
    this.#markSeen(item);
    const seenEntry = this.#windowsill.recordSeen({
      at: now,
      platform: item.platform,
      title: item.title,
      url: item.url,
      whyShare,
      source: item.source,
      limited,
      limitedReason,
      score,
      topics,
    });
    const thoughtEntry = this.#windowsill.addThought({
      at: now,
      text: item.title,
      url: item.url,
      source: item.source,
      score,
      topic: topics[0] ?? null,
    });
    this.#shareDesire.observe(0.1);
    this.#notify();
    return Object.freeze({
      action: 'record',
      reason,
      score,
      platform: item.platform,
      id: item.id,
      title: item.title,
      url: item.url,
      whyShare,
      topics: Object.freeze([...topics]),
      limited,
      limitedReason,
      notice,
      postBlocked,
      footprintId: seenEntry.id,
      thoughtId: thoughtEntry.id,
    });
  }

  #whyShare(item, tasteResult, score, limited, limitedReason) {
    const parts = [];
    const { likedKeywords, likedAccounts } = tasteResult.matches;
    if (likedKeywords.length > 0) parts.push(`符合喜歡的關鍵字：${likedKeywords.join('、')}`);
    if (likedAccounts.length > 0) {
      parts.push(`追蹤帳號：${item.account ?? likedAccounts.join('、')}`);
    }
    if (parts.length === 0) parts.push('口味分數達到門檻');
    parts.push(`分享分數 ${score}`);
    if (limited) {
      const commentsFailed = typeof limitedReason === 'string'
        && limitedReason.includes('comments-read-failed');
      const captionsMissing = limitedReason === 'captions-unavailable'
        || (typeof limitedReason === 'string' && limitedReason.includes('captions-unavailable'));
      if (commentsFailed && captionsMissing) {
        parts.push('字幕未取得、留言讀取失敗，只依標題與簡介判斷');
      } else if (commentsFailed) {
        parts.push('留言讀取失敗，未取得留言；不臆測留言內容');
      } else if (captionsMissing) {
        parts.push('字幕未取得，只依標題、簡介與留言判斷');
      } else {
        parts.push('只取得部分內容');
      }
    }
    return parts.join('；');
  }

  #checkPost(platform, now) {
    if (this.#sleeping.quotaExhausted) return { allowed: false, reason: 'quota-exhausted-sleeping' };
    if (this.#sleeping.sleeping) return { allowed: false, reason: 'sleeping' };
    const day = this.#postCounts[localDateKey(now, this.#timezone)] ?? { total: 0, platforms: {} };
    if (day.total >= this.#writeLimits.dailyTotalPostLimit) {
      return { allowed: false, reason: 'daily-total-post-limit' };
    }
    if ((day.platforms[platform] ?? 0) >= this.#writeLimits.dailyPlatformPostLimit) {
      return { allowed: false, reason: 'daily-platform-post-limit' };
    }
    return { allowed: true, reason: 'allowed' };
  }

  #incrementPost(platform, now) {
    const dateKey = localDateKey(now, this.#timezone);
    const day = this.#postCounts[dateKey] ?? { total: 0, platforms: {} };
    day.total += 1;
    day.platforms[platform] = (day.platforms[platform] ?? 0) + 1;
    this.#postCounts[dateKey] = day;
  }

  /**
   * Decide what to do with one fetched item: record (below share
   * threshold, or sharing blocked), share (proactive chat message),
   * post (external write when postIntent and daily caps allow), or
   * silence. Silent reasons include read failure, already seen/shared,
   * taste filter, low score, and same-topic cooldown.
   */
  decideContent(raw, { at = null, postIntent = false } = {}) {
    const now = this.#checkedNow(at);
    if (typeof postIntent !== 'boolean') throw new TypeError('postIntent must be a boolean');
    const sharePolicy = this.#sharePolicy;
    const item = this.#normalizeItem(raw, now);
    if (item.readError !== null) {
      return this.#silenceDecision(item, 'read-failed', {
        score: null,
        limited: true,
        limitedReason: 'read-failed',
        notice: ERROR_LABELS.platformReadFailed,
        readFailed: true,
      });
    }
    const keys = this.#keysFor(item);
    if (this.#shared.has(keys.idKey) || (keys.titleKey !== null && this.#shared.has(keys.titleKey))) {
      return this.#silenceDecision(item, 'already-shared');
    }
    if (this.#seen.has(keys.idKey) || (keys.titleKey !== null && this.#seen.has(keys.titleKey))) {
      return this.#silenceDecision(item, 'already-seen');
    }
    if (item.interacted || this.#interacted.has(keys.idKey)
        || (keys.titleKey !== null && this.#interacted.has(keys.titleKey))) {
      this.#markSeen(item);
      this.#notify();
      return this.#silenceDecision(item, 'already-interacted');
    }
    const tasteResult = this.#taste.scoreItem(item);
    if (tasteResult.filtered) {
      this.#markSeen(item);
      this.#notify();
      return this.#silenceDecision(item, tasteResult.reason, { score: 0 });
    }
    let limited = false;
    let limitedReason = item.limitedReason;
    let notice = null;
    if (item.captionsObtained === false) {
      limited = true;
      limitedReason = limitedReason ?? 'captions-unavailable';
      notice = typeof limitedReason === 'string' && limitedReason.includes('comments-read-failed')
        ? '字幕未取得、留言讀取失敗，只依標題與簡介標示，不臆測內容'
        : '字幕未取得，只讀標題、簡介與留言並標示，不臆測影片內容';
    } else if (limitedReason !== null) {
      limited = true;
      notice = typeof limitedReason === 'string' && limitedReason.includes('comments-read-failed')
        ? '留言讀取失敗，已標示，不臆測留言內容'
        : '此內容只取得部分資訊，已標示';
    }
    const desireRatio = clamp(this.#shareDesire.score / this.#shareDesire.threshold, 0, 1);
    const desireBonus = Math.round(desireRatio * this.#tastePolicy.shareDesireBonusMax);
    const moodBonus = Math.round(clamp(this.#mood.value, -1, 1) * this.#tastePolicy.moodBonusMax);
    let freshnessBonus = 0;
    if (item.publishedAt !== null) {
      const ageDays = Math.max(0, (now.getTime() - new Date(item.publishedAt).getTime()) / DAY_MS);
      freshnessBonus = Math.round(
        this.#tastePolicy.freshnessBonusMax * 0.5 ** (ageDays / this.#tastePolicy.freshnessHalfLifeDays),
      );
    }
    const score = clamp(
      tasteResult.score + desireBonus + moodBonus + freshnessBonus,
      sharePolicy.scoreMin,
      sharePolicy.scoreMax,
    );
    const topics = [...new Set([
      ...tasteResult.matchedTopics,
      ...item.topics.map((topic) => topic.toLowerCase()),
    ])];
    const whyShare = this.#whyShare(item, tasteResult, score, limited, limitedReason);
    if (score < sharePolicy.recordThreshold) {
      this.#markSeen(item);
      this.#notify();
      return this.#silenceDecision(item, 'below-record-threshold', { score });
    }
    if (score < sharePolicy.threshold) {
      return this.#recordDecision(item, {
        score, reason: 'below-share-threshold', whyShare, topics, limited, limitedReason, notice, now,
      });
    }
    if (this.#sleeping.quotaExhausted) {
      return this.#recordDecision(item, {
        score,
        reason: 'quota-exhausted-sleeping',
        whyShare, topics, limited, limitedReason, notice, now,
        postBlocked: 'quota-exhausted-sleeping',
      });
    }
    const nowMs = now.getTime();
    for (const topic of topics) {
      const last = this.#topicSharedAt.get(topic);
      if (last !== undefined && nowMs - last < sharePolicy.topicCooldownMs) {
        return this.#recordDecision(item, {
          score,
          reason: 'topic-cooldown',
          whyShare, topics, limited, limitedReason, notice, now,
          postBlocked: postIntent ? 'topic-cooldown' : null,
        });
      }
    }
    let postBlocked = null;
    if (postIntent) {
      const postCheck = this.#checkPost(item.platform, now);
      if (postCheck.allowed) {
        this.#incrementPost(item.platform, now);
        this.#markSeen(item);
        for (const topic of topics) this.#topicSharedAt.set(topic, nowMs);
        const seenEntry = this.#windowsill.recordSeen({
          at: now,
          platform: item.platform,
          title: item.title,
          url: item.url,
          whyShare,
          source: item.source,
          limited,
          limitedReason,
          score,
          topics,
        });
        this.#notify();
        return Object.freeze({
          action: 'post',
          reason: 'post-budget-available',
          score,
          platform: item.platform,
          id: item.id,
          title: item.title,
          url: item.url,
          whyShare,
          topics: Object.freeze(topics),
          limited,
          limitedReason,
          notice,
          footprintId: seenEntry.id,
          post: Object.freeze({
            platform: item.platform,
            mode: this.#writeMode,
            title: item.title,
            url: item.url,
            source: item.source,
            requiresWritePreconditions: true,
          }),
        });
      }
      postBlocked = postCheck.reason;
    }
    const contact = this.#proactive.evaluate({ trigger: 'share-threshold', at: now });
    if (!contact.allowed) {
      return this.#recordDecision(item, {
        score,
        reason: `share-blocked-${contact.reason}`,
        whyShare, topics, limited, limitedReason, notice, now, postBlocked,
      });
    }
    this.#markSeen(item);
    this.#markShared(item);
    for (const topic of topics) this.#topicSharedAt.set(topic, nowMs);
    const seenEntry = this.#windowsill.recordSeen({
      at: now,
      platform: item.platform,
      title: item.title,
      url: item.url,
      whyShare,
      source: item.source,
      limited,
      limitedReason,
      score,
      topics,
    });
    this.#proactive.recordContact({ trigger: 'share-threshold', at: now });
    if (this.#shareDesire.canShare(nowMs)) this.#shareDesire.markShared(nowMs);
    const localChatMessage = `${item.title}${item.url ? ` ${item.url}` : ''}\n${whyShare}`;
    const shareText = `分享：${item.title}${item.url ? ` ${item.url}` : ''}`;
    this.#memory.add({ type: 'shortTerm', text: shareText, source: item.source, at: now });
    this.writeDiary({ text: `分享了一則${item.platform}內容：${item.title}`, source: item.source, at: now });
    this.#notify();
    return Object.freeze({
      action: 'share',
      reason: 'share-threshold-met',
      score,
      platform: item.platform,
      id: item.id,
      title: item.title,
      url: item.url,
      whyShare,
      topics: Object.freeze(topics),
      limited,
      limitedReason,
      notice,
      postBlocked,
      footprintId: seenEntry.id,
      share: Object.freeze({
        platform: item.platform,
        title: item.title,
        url: item.url,
        whyShare,
        limited,
        limitedReason,
        notice,
        topics: Object.freeze(topics),
        source: item.source,
        localChatMessage: this.#gate.assertSafeText(localChatMessage),
      }),
      push: Object.freeze({
        summary: `分享一則${item.platform}內容：${item.title}`,
        channel: this.#pushSettings.channel,
      }),
    });
  }

  /**
   * Process one batch of fetched items from a wake. At most 30 items per
   * platform are considered per wake; the rest are reported as
   * per-wake-limit silences.
   */
  browse(items, { at = null, postIntent = false } = {}) {
    if (!Array.isArray(items)) throw new TypeError('items must be an array');
    const now = this.#checkedNow(at);
    if (typeof postIntent !== 'boolean') throw new TypeError('postIntent must be a boolean');
    const counts = {};
    const decisions = [];
    for (const raw of items) {
      const platform = isPlainObject(raw) && typeof raw.platform === 'string'
        ? raw.platform.toLowerCase() : null;
      if (platform === null || !LIFE_PLATFORMS.includes(platform)) {
        decisions.push(Object.freeze({
          action: 'silence', reason: 'unsupported-platform', platform,
          id: isPlainObject(raw) ? raw.id ?? null : null,
        }));
        continue;
      }
      const seenCount = counts[platform] ?? 0;
      if (seenCount >= this.#fetchLimits.perPlatformPerWakeMax) {
        decisions.push(Object.freeze({
          action: 'silence', reason: 'per-wake-limit', platform,
          id: isPlainObject(raw) ? raw.id ?? null : null,
        }));
        continue;
      }
      counts[platform] = seenCount + 1;
      decisions.push(this.decideContent(raw, { at: now, postIntent }));
    }
    return Object.freeze({
      at: now.toISOString(),
      counts: Object.freeze({ ...counts }),
      decisions: Object.freeze(decisions),
    });
  }

  // ---- user responses ---------------------------------------------------

  #safeTasteItem(item) {
    if (!isPlainObject(item)) throw new TypeError('item must be an object');
    let comments = [];
    if (item.comments !== undefined && item.comments !== null) {
      if (!Array.isArray(item.comments)) throw new TypeError('item.comments must be an array');
      comments = item.comments.slice(0, 50).map((comment) => {
        if (typeof comment !== 'string') throw new TypeError('item.comments entries must be strings');
        return this.#safeOptionalText(comment, 'item.comments');
      }).filter((comment) => comment !== '');
    }
    return {
      title: this.#safeOptionalText(item.title, 'item.title'),
      description: this.#safeOptionalText(item.description ?? item.summary, 'item.description'),
      body: this.#safeOptionalText(item.body ?? item.content, 'item.body'),
      comments,
      account: this.#safeOptionalText(
        item.account ?? item.author ?? item.channelTitle ?? item.channel, 'item.account',
      ),
    };
  }

  noteUserResponse({ response, item = null, at = null } = {}) {
    if (!['like', 'dislike', 'ignore'].includes(response)) {
      throw new TypeError("response must be 'like', 'dislike', or 'ignore'");
    }
    const now = this.#checkedNow(at);
    let tasteResult;
    let safeItem = null;
    if (item !== null && item !== undefined) {
      safeItem = this.#safeTasteItem(item);
      tasteResult = this.#taste.recordResponse({ response, item: safeItem });
    } else {
      tasteResult = Object.freeze({
        response,
        moodDelta: this.#tastePolicy.responseMoodDelta[response],
        topicDelta: this.#tastePolicy.responseTopicDelta[response],
        updatedTopics: Object.freeze([]),
      });
    }
    this.#mood.update(tasteResult.moodDelta, now.getTime());
    this.#proactive.noteUserInteraction(now);
    if (safeItem !== null && safeItem.title !== '' && (response === 'like' || response === 'dislike')) {
      this.rememberPreference({ text: safeItem.title, kind: response, at: now });
    }
    if (isPlainObject(item)) {
      if (typeof item.platform === 'string' && typeof item.id === 'string') {
        const platform = item.platform.toLowerCase();
        if (LIFE_PLATFORMS.includes(platform)) this.#interacted.add(`${platform}:${item.id}`);
      }
      if (safeItem.title !== '') {
        const normalized = normalizeTitle(safeItem.title);
        if (normalized !== '') this.#interacted.add(`title:${normalized}`);
      }
    }
    this.#notify();
    return Object.freeze({
      response,
      mood: this.#mood.value,
      moodLabel: this.#mood.label(),
      updatedTopics: tasteResult.updatedTopics,
      topicDelta: tasteResult.topicDelta,
    });
  }

  noteUserInteraction({ at = null } = {}) {
    const now = this.#checkedNow(at);
    const result = this.#proactive.noteUserInteraction(now);
    this.#notify();
    return result;
  }

  markInteracted({ platform, id, title = null, at = null } = {}) {
    this.#checkedNow(at);
    const name = requireText(platform, 'platform').toLowerCase();
    if (!LIFE_PLATFORMS.includes(name)) throw new TypeError(`unsupported platform: ${name}`);
    const itemId = requireText(String(id ?? ''), 'id');
    this.#gate.assertSafeText(itemId);
    this.#interacted.add(`${name}:${itemId}`);
    if (title !== null && title !== undefined) {
      const safeTitle = this.#gate.assertSafeText(requireText(title, 'title'));
      const normalized = normalizeTitle(safeTitle);
      if (normalized !== '') this.#interacted.add(`title:${normalized}`);
    }
    this.#notify();
    return this.#interacted.size;
  }

  // ---- proactive contact ------------------------------------------------

  proactiveContact({ trigger, at = null, isReply = false, details = {} } = {}) {
    if (!PROACTIVE_TRIGGERS.includes(trigger)) {
      throw new TypeError(`trigger must be one of: ${PROACTIVE_TRIGGERS.join(', ')}`);
    }
    if (typeof isReply !== 'boolean') throw new TypeError('isReply must be a boolean');
    const now = this.#checkedNow(at);
    const safeDetails = sanitizeDetails(details, this.#gate);
    if (isReply) {
      return Object.freeze({
        allowed: true,
        reason: 'reply-always-allowed',
        trigger,
        frequency: this.#proactive.frequency,
        channel: 'local-chat',
        localMessage: null,
        push: null,
        contact: null,
      });
    }
    const decision = this.#proactive.evaluate({ trigger, at: now });
    if (!decision.allowed) {
      return Object.freeze({ ...decision, localMessage: null, push: null, contact: null });
    }
    const contact = this.#proactive.recordContact({ trigger, at: now });
    this.#notify();
    return Object.freeze({
      ...decision,
      channel: 'local-chat',
      localMessage: this.#gate.assertSafeText(proactiveLocalMessage(trigger, safeDetails)),
      push: Object.freeze({
        summary: this.#gate.assertSafeText(proactivePushSummary(trigger, safeDetails)),
        channel: this.#pushSettings.channel,
        browserNotification: this.#pushSettings.browserNotification,
      }),
      contact,
    });
  }

  // ---- self-scheduled appointments --------------------------------------

  scheduleAppointment({
    at, activity, note = null, now = null,
  } = {}) {
    const current = this.#checkedNow(now);
    const scheduledAt = requireValidDate(at, 'at');
    if (scheduledAt.getTime() <= current.getTime()) {
      throw new Error('appointment must be in the future');
    }
    const name = requireText(activity, 'activity');
    if (!this.#appointmentPolicy.activities.includes(name)) {
      throw new TypeError(
        `appointment activity must be one of: ${this.#appointmentPolicy.activities.join(', ')}; platform posting is not allowed`,
      );
    }
    const pending = this.#windowsill.appointments('pending');
    if (pending.length >= this.#appointmentPolicy.maxPending) {
      throw new Error(`blocked: at most ${this.#appointmentPolicy.maxPending} pending appointments`);
    }
    for (const existing of pending) {
      const gap = Math.abs(new Date(existing.at).getTime() - scheduledAt.getTime());
      if (gap < this.#appointmentPolicy.minIntervalMs) {
        const minutes = Math.round(this.#appointmentPolicy.minIntervalMs / MINUTE_MS);
        throw new Error(`blocked: appointments must be at least ${minutes} minutes apart`);
      }
    }
    const entry = this.#windowsill.addAppointment({
      at: scheduledAt, activity: name, note, createdAt: current,
    });
    this.#notify();
    return entry;
  }

  dueAppointments(at = null) {
    const now = this.#checkedNow(at);
    const due = this.#windowsill.appointments('pending')
      .filter((entry) => new Date(entry.at).getTime() <= now.getTime());
    return Object.freeze(due);
  }

  resolveAppointment(id, status, { at = null } = {}) {
    const now = this.#checkedNow(at);
    const entry = this.#windowsill.resolveAppointment(id, status, { at: now });
    this.#notify();
    return entry;
  }

  // ---- memory / diary ---------------------------------------------------

  writeDiary({ text, source = null, at = null } = {}) {
    const now = this.#checkedNow(at);
    const dateKey = localDateKey(now, this.#timezone);
    const resolvedSource = source ?? { platform: 'local', id: `diary:${dateKey}`, observedAt: now };
    const memoryEntry = this.#memory.add({ type: 'diary', text, source: resolvedSource, at: now });
    const footprint = this.#windowsill.recordDiary({ at: now, text, source: resolvedSource });
    this.#notify();
    return Object.freeze({ memory: memoryEntry, footprint });
  }

  remember({ type, text, source, at = null } = {}) {
    return this.#memory.add({ type, text, source, at });
  }

  recall({ types = null, at = null } = {}) {
    return this.#memory.recall({ types, at });
  }

  setRecallEnabled(type, enabled) {
    return this.#memory.setRecallEnabled(type, enabled);
  }
  pinMemory(type, id, pinned = true) {
    const entry = this.#memory.setPinned(type, id, pinned);
    this.#notify();
    return entry;
  }
  exportMemory({ format = 'json', at = null } = {}) {
    return this.#memory.exportMemory({ format, at });
  }
  importMemory(input, at = null) {
    const result = this.#memory.importMemory(input, at);
    this.#notify();
    return result;
  }

  /**
   * Rule-based long-term preference memory (no model call). Text is stored
   * with a 喜歡：/不喜歡： prefix when kind is given, de-duplicated, and
   * bounded by the long-term memory policy.
   */
  rememberPreference({ text, kind = null, source = null, at = null } = {}) {
    if (kind !== null && !['like', 'dislike'].includes(kind)) {
      throw new TypeError("kind must be 'like', 'dislike', or null");
    }
    const now = this.#checkedNow(at);
    const safeText = this.#gate.assertSafeText(requireText(text, 'text')).slice(0, 180);
    const prefix = kind === 'like' ? '喜歡：' : kind === 'dislike' ? '不喜歡：' : '';
    const entryText = `${prefix}${safeText}`;
    const existing = this.#memory.findEntry('longTerm', entryText);
    if (existing !== null) return Object.freeze({ entry: existing, added: false });
    const resolvedSource = source ?? { platform: 'local', id: `preference:${now.toISOString()}`, observedAt: now };
    const entry = this.#memory.add({ type: 'longTerm', text: entryText, source: resolvedSource, at: now });
    this.#notify();
    return Object.freeze({ entry, added: true });
  }

  /**
   * Scan short-term memories and diary entries for simple self-reported
   * preferences ("我喜歡…", "我不喜歡…", "我討厭…", "我最愛…") and store
   * them as long-term preference entries. Deterministic, capped per call.
   */
  summarizePreferences({ at = null, maxNew = 5 } = {}) {
    const now = this.#checkedNow(at);
    if (!Number.isInteger(maxNew) || maxNew < 1 || maxNew > 50) {
      throw new TypeError('maxNew must be an integer between 1 and 50');
    }
    const candidates = [...this.#memory.list('shortTerm', now), ...this.#memory.list('diary', now)];
    const entries = [];
    const seen = new Set();
    for (const candidate of candidates) {
      const dislike = /(?:我)?(?:不喜歡|討厭|最不喜歡)([^。！？!?\n，,；;]{1,30})/.exec(candidate.text);
      let kind = null;
      let phrase = null;
      if (dislike) {
        kind = 'dislike';
        phrase = dislike[1];
      } else {
        const like = /(?:我)?(?:很喜歡|喜歡|最愛)([^。！？!?\n，,；;]{1,30})/.exec(candidate.text);
        if (like) {
          kind = 'like';
          phrase = like[1];
        }
      }
      if (kind === null) continue;
      const clean = phrase.trim().replace(/[。！？!?]+$/u, '').trim();
      if (clean === '') continue;
      const prefixed = `${kind === 'like' ? '喜歡：' : '不喜歡：'}${clean}`;
      if (seen.has(prefixed) || this.#memory.hasMemoryText('longTerm', prefixed)) continue;
      seen.add(prefixed);
      const result = this.rememberPreference({ text: clean, kind, at: now });
      if (result.added) {
        entries.push(result.entry);
        if (entries.length >= maxNew) break;
      }
    }
    return Object.freeze({ added: entries.length, entries: Object.freeze(entries) });
  }

  /**
   * Record the outcome of a platform post. Pending drafts and sent posts
   * are remembered and written to the diary; unknown/failed outcomes are
   * never recorded as a success.
   */
  recordPostOutcome({ platform, title, url = null, status, remoteId = null, at = null } = {}) {
    const now = this.#checkedNow(at);
    const name = requireText(platform, 'platform').toLowerCase();
    if (!LIFE_PLATFORMS.includes(name)) throw new TypeError(`unsupported platform: ${name}`);
    if (!['pending', 'sent', 'unknown', 'failed'].includes(status)) {
      throw new TypeError("status must be 'pending', 'sent', 'unknown', or 'failed'");
    }
    if (status === 'unknown' || status === 'failed') {
      return Object.freeze({ recorded: false, status });
    }
    const safeTitle = this.#gate.assertSafeText(requireText(title, 'title')).slice(0, 180);
    const label = status === 'sent' ? '已送出' : '待確認';
    const idSuffix = typeof remoteId === 'string' && remoteId.trim() !== ''
      ? this.#gate.assertSafeText(remoteId.trim().slice(0, 100))
      : now.toISOString();
    const suffix = typeof url === 'string' && url.trim() !== '' ? ` ${url.trim()}` : '';
    const memoryEntry = this.#memory.add({
      type: 'shortTerm',
      text: `發文（${label}）：${safeTitle}${suffix}`,
      source: { platform: 'local', id: `post:${name}:${idSuffix}`, observedAt: now },
      at: now,
    });
    const diary = this.writeDiary({
      text: `在 ${name} 發文（${label}）：${safeTitle}`,
      source: { platform: 'local', id: `diary:post:${name}:${now.toISOString()}`, observedAt: now },
      at: now,
    });
    this.#notify();
    return Object.freeze({ recorded: true, status, memory: memoryEntry, diary });
  }

  /**
   * Wake-time organize action: summarize preferences, prune memory, and
   * schedule a 21:00 diary appointment when there are no pending
   * appointments, no diary entry yet today, and it is before 20:00.
   */
  organize({ at = null } = {}) {
    const now = this.#checkedNow(at);
    const preferences = this.summarizePreferences({ at: now, maxNew: 5 });
    const pruned = this.#memory.prune(now);
    const today = this.#windowsill.day(now);
    let scheduledAppointment = null;
    const pending = this.#windowsill.appointments('pending');
    if (pending.length === 0 && today.diary === null && minuteOfDay(now, this.#timezone) < 20 * 60) {
      const parts = getZonedParts(now, this.#timezone);
      const target = zonedTimeToDate({
        year: parts.year,
        month: parts.month,
        day: parts.day,
        hour: 21,
        minute: 0,
        second: 0,
      }, this.#timezone);
      if (target.getTime() > now.getTime()) {
        try {
          scheduledAppointment = this.scheduleAppointment({
            at: target, activity: 'diary', note: '睡前日記', now,
          });
        } catch {
          scheduledAppointment = null;
        }
      }
    }
    const parts = [`歸納偏好 ${preferences.added} 則`, `清理記憶 ${pruned} 則`];
    if (scheduledAppointment !== null) parts.push('已排睡前日記');
    const summary = `整理：${parts.join('、')}`;
    const memoryEntry = this.#memory.add({
      type: 'shortTerm',
      text: summary,
      source: { platform: 'local', id: `organize:${now.toISOString()}`, observedAt: now },
      at: now,
    });
    this.#notify();
    return Object.freeze({
      at: now.toISOString(),
      preferences,
      pruned,
      scheduledAppointment,
      summary,
      memory: memoryEntry,
    });
  }

  todayFootprint(at = null) {
    return this.#windowsill.day(this.#checkedNow(at));
  }

  // ---- persistence ------------------------------------------------------

  snapshot() {
    this.#pruneWakeHistory(this.#checkedNow(null), { notify: false });
    return {
      version: 1,
      mood: this.#mood.snapshot(),
      shareDesire: this.#shareDesire.snapshot(),
      taste: this.#taste.snapshot(),
      memory: this.#memory.snapshot(),
      windowsill: this.#windowsill.snapshot(),
      proactive: this.#proactive.snapshot(),
      pushSettings: this.#pushSettings,
      writeMode: this.#writeMode,
      wakeLog: Object.fromEntries(Object.entries(this.#wakeLog)
        .map(([key, value]) => [key, { total: value.total, windows: { ...value.windows } }])),
      wakePlans: Object.fromEntries(Object.entries(this.#wakePlans)
        .map(([key, value]) => [key, {
          skipped: value.skipped,
          wakeAt: value.wakeAt,
          reschedule: value.reschedule === true,
        }])),
      seen: [...this.#seen],
      shared: [...this.#shared],
      interacted: [...this.#interacted],
      topicSharedAt: Object.fromEntries(this.#topicSharedAt),
      postCounts: Object.fromEntries(Object.entries(this.#postCounts)
        .map(([key, value]) => [key, { total: value.total, platforms: { ...value.platforms } }])),
      sleeping: { ...this.#sleeping },
    };
  }

  restore(state) {
    if (!isPlainObject(state)) throw new TypeError('life loop state must be an object');
    const allowedKeys = ['version', 'mood', 'shareDesire', 'taste', 'memory', 'windowsill', 'proactive',
      'pushSettings', 'writeMode', 'wakeLog', 'seen', 'shared', 'interacted', 'topicSharedAt',
      'postCounts', 'sleeping', 'wakePlans'];
    for (const key of Object.keys(state)) {
      if (!allowedKeys.includes(key)) throw new TypeError(`unknown life loop state key: ${key}`);
    }
    if (state.version !== 1) throw new TypeError('life loop state version must be 1');
    if (!WRITE_LIMITS.modes.includes(state.writeMode)) {
      throw new TypeError(`writeMode must be one of: ${WRITE_LIMITS.modes.join(', ')}`);
    }
    const pushSettings = validatePushSettings(state.pushSettings ?? defaultPushSettings());
    const readKeyList = (list, name) => {
      if (!Array.isArray(list) || list.length > 100_000) {
        throw new TypeError(`${name} must be an array`);
      }
      return new Set(list.map((value) => {
        const text = requireText(value, `${name} entry`);
        if (text.length > 512) throw new TypeError(`${name} entry is too long`);
        return this.#gate.assertSafeText(text);
      }));
    };
    const seen = readKeyList(state.seen, 'life loop seen');
    const shared = readKeyList(state.shared, 'life loop shared');
    const interacted = readKeyList(state.interacted, 'life loop interacted');
    const topicSharedAt = new Map();
    if (!isPlainObject(state.topicSharedAt)) throw new TypeError('topicSharedAt must be an object');
    for (const [key, value] of Object.entries(state.topicSharedAt)) {
      this.#gate.assertSafeText(requireText(key, 'topicSharedAt key'));
      const ms = requireFiniteNumber(value, 'topicSharedAt value');
      if (ms < 0) throw new TypeError('topicSharedAt values must be non-negative');
      topicSharedAt.set(key, ms);
    }
    const wakeLog = {};
    if (!isPlainObject(state.wakeLog)) throw new TypeError('wakeLog must be an object');
    for (const [key, value] of Object.entries(state.wakeLog)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) throw new TypeError('wakeLog keys must be dates');
      if (!isPlainObject(value) || !Number.isInteger(value.total) || value.total < 0
          || !isPlainObject(value.windows)) {
        throw new TypeError('wakeLog entries must carry total and windows');
      }
      const windows = {};
      for (const [windowKey, count] of Object.entries(value.windows)) {
        this.#gate.assertSafeText(requireText(windowKey, 'wakeLog window key'));
        if (!Number.isInteger(count) || count < 0) {
          throw new TypeError('wakeLog window counts must be non-negative integers');
        }
        windows[windowKey] = count;
      }
      wakeLog[key] = { total: value.total, windows };
    }
    const wakePlans = {};
    if (state.wakePlans !== undefined) {
      if (!isPlainObject(state.wakePlans)) throw new TypeError('wakePlans must be an object');
      for (const [key, value] of Object.entries(state.wakePlans)) {
        this.#gate.assertSafeText(requireText(key, 'wakePlans key'));
        if (!/^\d{4}-\d{2}-\d{2}@\d{2}:\d{2}$/.test(key)) {
          throw new TypeError('wakePlans keys must be window keys');
        }
        if (!isPlainObject(value) || typeof value.skipped !== 'boolean'
            || !(value.wakeAt === null || typeof value.wakeAt === 'string')
            || (value.reschedule !== undefined && typeof value.reschedule !== 'boolean')) {
          throw new TypeError('wakePlans entries must carry skipped and wakeAt');
        }
        const wakeAt = value.wakeAt === null ? null : requireValidDate(value.wakeAt, 'wakePlans.wakeAt').toISOString();
        if (value.skipped && wakeAt !== null) {
          throw new TypeError('skipped wakePlans must not carry wakeAt');
        }
        const reschedule = value.reschedule === true;
        if (reschedule && (value.skipped || wakeAt !== null)) {
          throw new TypeError('rescheduled wakePlans must not be skipped or carry wakeAt');
        }
        wakePlans[key] = { skipped: value.skipped, wakeAt, reschedule };
      }
    }
    const postCounts = {};
    if (!isPlainObject(state.postCounts)) throw new TypeError('postCounts must be an object');
    for (const [key, value] of Object.entries(state.postCounts)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) throw new TypeError('postCounts keys must be dates');
      if (!isPlainObject(value) || !Number.isInteger(value.total) || value.total < 0
          || !isPlainObject(value.platforms)) {
        throw new TypeError('postCounts entries must carry total and platforms');
      }
      const platforms = {};
      for (const [platform, count] of Object.entries(value.platforms)) {
        if (!LIFE_PLATFORMS.includes(platform)) {
          throw new TypeError(`postCounts has unsupported platform: ${platform}`);
        }
        if (!Number.isInteger(count) || count < 0) {
          throw new TypeError('postCounts platform counts must be non-negative integers');
        }
        platforms[platform] = count;
      }
      postCounts[key] = { total: value.total, platforms };
    }
    if (!isPlainObject(state.sleeping)
        || typeof state.sleeping.sleeping !== 'boolean'
        || typeof state.sleeping.quotaExhausted !== 'boolean'
        || (state.sleeping.quotaExhausted && !state.sleeping.sleeping)) {
      throw new TypeError('sleeping state must carry boolean sleeping and quotaExhausted');
    }
    const dropped = { count: 0 };
    const failed = [];
    const restoreWithCount = (name, component, part) => {
      let before;
      try {
        before = component.snapshot();
      } catch {
        failed.push(name);
        return;
      }
      try {
        const result = component.restore(part);
        if (name === 'memory' && result && Number.isInteger(result.droppedCrisis)) {
          dropped.count += result.droppedCrisis;
        }
      } catch {
        failed.push(name);
        try {
          component.restore(before);
        } catch {
          // Keep the component's fresh defaults if its previous snapshot is unusable.
        }
      }
    };
    restoreWithCount('mood', this.#mood, state.mood);
    restoreWithCount('shareDesire', this.#shareDesire, state.shareDesire);
    restoreWithCount('taste', this.#taste, state.taste);
    restoreWithCount('memory', this.#memory, state.memory);
    restoreWithCount('windowsill', this.#windowsill, state.windowsill);
    restoreWithCount('proactive', this.#proactive, state.proactive);
    this.#pushSettings = pushSettings;
    this.#setWriteMode(state.writeMode);
    this.#wakeLog = wakeLog;
    this.#wakePlans = wakePlans;
    this.#seen = seen;
    this.#shared = shared;
    this.#interacted = interacted;
    this.#topicSharedAt = topicSharedAt;
    this.#postCounts = postCounts;
    this.#sleeping = { ...state.sleeping };
    this.#pruneWakeHistory(this.#checkedNow(null), { notify: false });
    this.#notify();
    return Object.freeze({
      droppedCrisis: dropped.count,
      failed: Object.freeze(failed),
    });
  }
}
