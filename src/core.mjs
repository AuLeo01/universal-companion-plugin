import { minuteOfDay, requireTimeZone } from './time.mjs';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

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
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new TypeError(`${name} must be a valid Date`);
  }
  return value;
}

const SOURCE_HOSTS = Object.freeze({
  youtube: new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be']),
  x: new Set(['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com']),
  facebook: new Set(['facebook.com', 'www.facebook.com']),
  instagram: new Set(['instagram.com', 'www.instagram.com']),
  threads: new Set(['threads.net', 'www.threads.net', 'threads.com', 'www.threads.com']),
});

// Compared after removing '-' and '_' and lower-casing, so api_key, apiKey,
// x-api-key, and X-Amz-Signature style names are all caught.
const CREDENTIAL_QUERY_KEYS = new Set([
  'key', 'apikey', 'xapikey', 'accesstoken', 'refreshtoken', 'idtoken',
  'oauthtoken', 'authtoken', 'bearertoken', 'token', 'clientsecret',
  'apisecret', 'appsecret', 'password', 'passwd', 'pwd', 'secret',
  'signature', 'xamzsignature', 'xgoogsignature', 'sig', 'auth',
  'authorization', 'session', 'sessionid', 'cookie', 'cookie2', 'privatekey',
  'bearer', 'credential', 'credentials', 'code', 'awssecretaccesskey',
]);

function repeatedlyDecode(value) {
  let decoded = String(value);
  for (let i = 0; i < 5; i += 1) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      break;
    }
  }
  return decoded;
}

// Normalizes access_token[], %2561ccess_token (double-encoded), access.token,
// and x-api-key style names to one comparable form.
function normalizeCredentialName(value) {
  return repeatedlyDecode(value).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isCredentialName(value) {
  const normalized = normalizeCredentialName(value).replace(/\d+$/, '');
  if (CREDENTIAL_QUERY_KEYS.has(normalized)) return true;
  for (const core of CREDENTIAL_QUERY_KEYS) {
    if (core.length >= 5 && normalized.length > core.length
        && (normalized.endsWith(core) || normalized.startsWith(core))) {
      return true;
    }
  }
  return false;
}

export function validateSourceUrl(platform, value) {
  if (value === null || value === undefined || value === '') return null;
  let url;
  try {
    url = new URL(String(value));
  } catch {
    throw new TypeError('source.url must be a valid URL');
  }
  if (url.protocol !== 'https:') throw new TypeError('source.url must use https');
  if (url.username || url.password) throw new TypeError('source.url must not contain userinfo');
  if (url.port) throw new TypeError('source.url must not use a non-standard port');
  if (url.hash) throw new TypeError('source.url must not contain a fragment');
  const hosts = SOURCE_HOSTS[platform];
  if (!hosts) throw new TypeError(`unsupported source.platform: ${platform}`);
  if (!hosts.has(url.hostname.toLowerCase())) {
    throw new TypeError(`source.url host does not match platform ${platform}`);
  }
  for (const key of url.searchParams.keys()) {
    if (isCredentialName(key)) {
      throw new TypeError('source.url must not contain credential query parameters');
    }
  }
  for (const segment of url.pathname.split('/')) {
    if (!segment) continue;
    const decoded = repeatedlyDecode(segment);
    if (isCredentialName(decoded)
        || /(?:^|[^a-z0-9])(?:api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|oauth[_-]?token|client[_-]?secret|private[_-]?key|password|secret|token|auth|session|cookie|credential)(?:[^a-z0-9]|$)/i.test(decoded)) {
      throw new TypeError('source.url must not contain credential path segments');
    }
  }
  return url.toString();
}

function requireSource(source, gate, now = new Date()) {
  requireValidDate(now, 'now');
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    throw new TypeError('source is required');
  }
  const platform = requireText(source.platform, 'source.platform').toLowerCase();
  if (!Object.hasOwn(SOURCE_HOSTS, platform)) {
    throw new TypeError(`unsupported source.platform: ${platform}`);
  }
  const id = requireText(String(source.id ?? ''), 'source.id');
  gate.assertSafeText(id);
  const url = validateSourceUrl(platform, source.url ?? null);
  if (url) gate.assertSafeText(repeatedlyDecode(url));
  let observedAt;
  if (source.observedAt === undefined || source.observedAt === null) {
    observedAt = now;
  } else {
    observedAt = new Date(source.observedAt);
    if (Number.isNaN(observedAt.getTime())) throw new TypeError('source.observedAt must be a valid date');
  }
  if (observedAt.getTime() < Date.UTC(2000, 0, 1)) throw new TypeError('source.observedAt is implausibly old');
  if (observedAt.getTime() > now.getTime() + 5 * 60 * 1000) {
    throw new TypeError('source.observedAt must not be in the future');
  }
  return Object.freeze({ platform, id, url, observedAt: observedAt.toISOString() });
}

export class Schedule {
  #windows;
  #skipChance;
  #timezone;
  constructor({ windows = [{ start: '20:00', end: '22:00' }], skipChance = 0.2, timezone = null } = {}) {
    if (!Array.isArray(windows) || windows.length === 0 || windows.length > 24) {
      throw new TypeError('windows must contain between 1 and 24 windows');
    }
    this.#windows = Object.freeze(windows.map((window) => {
      if (!window || typeof window !== 'object' || Array.isArray(window)) {
        throw new TypeError('schedule window must be an object');
      }
      const { start, end } = window;
      const parse = (value, name) => {
        if (typeof value !== 'string') throw new TypeError(`invalid time: ${name}`);
        const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
        if (!match) throw new TypeError(`invalid time: ${value}`);
        return Number(match[1]) * 60 + Number(match[2]);
      };
      const startMinute = parse(start, 'start');
      const endMinute = parse(end, 'end');
      if (startMinute === endMinute) throw new TypeError('schedule window cannot be empty');
      return Object.freeze({ start, end, startMinute, endMinute });
    }));
    const chance = requireFiniteNumber(skipChance, 'skipChance');
    if (chance < 0 || chance > 1) throw new TypeError('skipChance must be between 0 and 1');
    this.#skipChance = chance;
    this.#timezone = timezone === null || timezone === undefined ? null : requireTimeZone(timezone);
  }

  get windows() { return this.#windows; }
  get skipChance() { return this.#skipChance; }
  get timezone() { return this.#timezone; }

  isAwake(date = new Date()) {
    requireValidDate(date, 'date');
    const minute = minuteOfDay(date, this.#timezone);
    return this.#windows.some(({ startMinute, endMinute }) =>
      startMinute < endMinute
        ? minute >= startMinute && minute < endMinute
        : minute >= startMinute || minute < endMinute);
  }

  shouldWake(date = new Date(), random = Math.random) {
    if (typeof random !== 'function') throw new TypeError('random must be a function');
    const value = requireFiniteNumber(random(), 'random()');
    if (value < 0 || value >= 1) throw new TypeError('random() must return a value in [0, 1)');
    return this.isAwake(date) && value >= this.#skipChance;
  }
}

export class MemoryStore {
  #items = [];
  #nextId = 1;
  #gate;
  #now;
  #onChange;
  constructor({ safetyGate = new SafetyGate(), now = () => new Date(), onChange = null } = {}) {
    if (!(safetyGate instanceof SafetyGate)) throw new TypeError('safetyGate is required');
    if (typeof now !== 'function') throw new TypeError('now must be a function');
    if (onChange !== null && typeof onChange !== 'function') throw new TypeError('onChange must be a function');
    this.#gate = safetyGate;
    this.#now = now;
    this.#onChange = onChange;
  }
  add({ text, source, visibility = 'private', kind = 'observed' } = {}) {
    if (!['private', 'public'].includes(visibility)) throw new TypeError('invalid visibility');
    const now = requireValidDate(this.#now(), 'now');
    const item = Object.freeze({
      id: `mem-${this.#nextId}`,
      text: this.#gate.assertSafeText(requireText(text, 'text')),
      source: requireSource(source, this.#gate, now),
      visibility,
      kind: this.#gate.assertSafeText(requireText(kind, 'kind')),
      createdAt: now.toISOString(),
    });
    this.#nextId += 1;
    this.#items.push(item);
    this.#onChange?.();
    return item;
  }
  snapshot() {
    return {
      nextId: this.#nextId,
      items: this.#items.map((item) => ({ ...item, source: { ...item.source } })),
    };
  }
  restore(state) {
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      throw new TypeError('memory state must be an object');
    }
    if (!Array.isArray(state.items) || state.items.length > 100_000) {
      throw new TypeError('memory state items must be an array');
    }
    const seen = new Set();
    let maxId = 0;
    const items = state.items.map((raw) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new TypeError('memory item must be an object');
      const match = /^mem-([1-9]\d*)$/.exec(raw.id ?? '');
      if (!match || seen.has(raw.id)) throw new TypeError('memory item id is invalid or duplicated');
      seen.add(raw.id);
      maxId = Math.max(maxId, Number(match[1]));
      if (!['private', 'public'].includes(raw.visibility)) throw new TypeError('invalid visibility');
      const createdAt = new Date(raw.createdAt);
      if (Number.isNaN(createdAt.getTime())) throw new TypeError('memory item createdAt must be a valid date');
      // Re-validate through the gate and source rules; the item's own
      // creation time is the reference clock so old entries stay loadable.
      return Object.freeze({
        id: raw.id,
        text: this.#gate.assertSafeText(requireText(raw.text, 'text')),
        source: requireSource(raw.source, this.#gate, createdAt),
        visibility: raw.visibility,
        kind: this.#gate.assertSafeText(requireText(raw.kind, 'kind')),
        createdAt: createdAt.toISOString(),
      });
    });
    const nextId = state.nextId;
    if (!Number.isInteger(nextId) || nextId <= maxId) {
      throw new TypeError('memory state nextId must exceed every item id');
    }
    this.#items = items;
    this.#nextId = nextId;
  }
  recall({ keyword = '', visibility = null, limit = 10 } = {}) {
    if (visibility !== null && !['private', 'public'].includes(visibility)) throw new TypeError('invalid visibility');
    if (typeof keyword !== 'string') throw new TypeError('keyword must be a string');
    const needle = keyword.toLowerCase();
    const count = clamp(Math.trunc(requireFiniteNumber(limit, 'limit')), 1, 100);
    return this.#items
      .filter((item) => !visibility || item.visibility === visibility)
      .filter((item) => !needle || item.text.toLowerCase().includes(needle))
      .slice(-count)
      .reverse();
  }
  get size() { return this.#items.length; }
}

export class DiaryBook {
  #entries = { public: [], private: [] };
  #gate;
  #now;
  #onChange;
  constructor({ safetyGate = new SafetyGate(), now = () => new Date(), onChange = null } = {}) {
    if (!(safetyGate instanceof SafetyGate)) throw new TypeError('safetyGate is required');
    if (typeof now !== 'function') throw new TypeError('now must be a function');
    if (onChange !== null && typeof onChange !== 'function') throw new TypeError('onChange must be a function');
    this.#gate = safetyGate;
    this.#now = now;
    this.#onChange = onChange;
  }
  append(visibility, { text, source } = {}) {
    if (!Object.hasOwn(this.#entries, visibility)) throw new TypeError('invalid diary visibility');
    const now = requireValidDate(this.#now(), 'now');
    const entry = Object.freeze({
      text: this.#gate.assertSafeText(requireText(text, 'text')),
      source: requireSource(source, this.#gate, now),
      createdAt: now.toISOString(),
    });
    this.#entries[visibility].push(entry);
    this.#onChange?.();
    return entry;
  }
  snapshot() {
    const copy = (list) => list.map((entry) => ({ ...entry, source: { ...entry.source } }));
    return { public: copy(this.#entries.public), private: copy(this.#entries.private) };
  }
  restore(state) {
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      throw new TypeError('diary state must be an object');
    }
    const restored = { public: [], private: [] };
    for (const visibility of ['public', 'private']) {
      const list = state[visibility];
      if (!Array.isArray(list) || list.length > 100_000) {
        throw new TypeError(`diary state ${visibility} must be an array`);
      }
      restored[visibility] = list.map((raw) => {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new TypeError('diary entry must be an object');
        const createdAt = new Date(raw.createdAt);
        if (Number.isNaN(createdAt.getTime())) throw new TypeError('diary entry createdAt must be a valid date');
        return Object.freeze({
          text: this.#gate.assertSafeText(requireText(raw.text, 'text')),
          source: requireSource(raw.source, this.#gate, createdAt),
          createdAt: createdAt.toISOString(),
        });
      });
    }
    this.#entries = restored;
  }
  render(visibility) {
    if (!Object.hasOwn(this.#entries, visibility)) throw new TypeError('invalid diary visibility');
    const rendered = this.#entries[visibility]
      .map((entry) => `- ${entry.text} [${entry.source.platform}:${entry.source.id}]`)
      .join('\n');
    return rendered === '' ? '' : this.#gate.assertSafeText(rendered);
  }
}

export class MoodState {
  #value;
  #halfLifeHours;
  #updatedAt;
  #onChange;
  constructor({ value = 0, halfLifeHours = 16, now = Date.now(), onChange = null } = {}) {
    if (onChange !== null && typeof onChange !== 'function') throw new TypeError('onChange must be a function');
    this.#value = clamp(requireFiniteNumber(value, 'value'), -1, 1);
    this.#halfLifeHours = clamp(requireFiniteNumber(halfLifeHours, 'halfLifeHours'), 1, 48);
    this.#updatedAt = requireFiniteNumber(now, 'now');
    this.#onChange = onChange;
  }
  get value() { return this.#value; }
  get halfLifeHours() { return this.#halfLifeHours; }
  get updatedAt() { return this.#updatedAt; }
  update(delta, now = Date.now()) {
    const at = requireFiniteNumber(now, 'now');
    const elapsedHours = Math.max(0, at - this.#updatedAt) / 3_600_000;
    const decayed = this.#value * 0.5 ** (elapsedHours / this.#halfLifeHours);
    this.#value = clamp(decayed + requireFiniteNumber(delta, 'delta'), -1, 1);
    this.#updatedAt = Math.max(this.#updatedAt, at);
    this.#onChange?.();
    return this.#value;
  }
  snapshot() {
    return { value: this.#value, halfLifeHours: this.#halfLifeHours, updatedAt: this.#updatedAt };
  }
  restore(state) {
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      throw new TypeError('mood state must be an object');
    }
    const value = requireFiniteNumber(state.value, 'mood.value');
    if (value < -1 || value > 1) throw new TypeError('mood.value must be between -1 and 1');
    const halfLifeHours = requireFiniteNumber(state.halfLifeHours, 'mood.halfLifeHours');
    if (halfLifeHours < 1 || halfLifeHours > 48) throw new TypeError('mood.halfLifeHours must be between 1 and 48');
    this.#value = value;
    this.#halfLifeHours = halfLifeHours;
    this.#updatedAt = requireFiniteNumber(state.updatedAt, 'mood.updatedAt');
  }
  label() {
    if (this.#value >= 0.6) return 'eager';
    if (this.#value >= 0.2) return 'easy';
    if (this.#value > -0.2) return 'steady';
    if (this.#value > -0.6) return 'lazy';
    return 'quiet';
  }
}

export class ShareDesire {
  #threshold;
  #cooldownMs;
  #score = 0;
  #lastSharedAt = 0;
  #onChange;
  constructor({ threshold = 1, cooldownMs = 6 * 60 * 1000, onChange = null } = {}) {
    if (onChange !== null && typeof onChange !== 'function') throw new TypeError('onChange must be a function');
    this.#threshold = Math.max(0.01, requireFiniteNumber(threshold, 'threshold'));
    this.#cooldownMs = Math.max(0, requireFiniteNumber(cooldownMs, 'cooldownMs'));
    this.#onChange = onChange;
  }
  get threshold() { return this.#threshold; }
  get cooldownMs() { return this.#cooldownMs; }
  get score() { return this.#score; }
  get lastSharedAt() { return this.#lastSharedAt; }
  observe(weight = 0.25) {
    this.#score = clamp(this.#score + requireFiniteNumber(weight, 'weight'), 0, this.#threshold * 2);
    this.#onChange?.();
    return this.#score;
  }
  snapshot() {
    return {
      threshold: this.#threshold, cooldownMs: this.#cooldownMs,
      score: this.#score, lastSharedAt: this.#lastSharedAt,
    };
  }
  restore(state) {
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      throw new TypeError('share desire state must be an object');
    }
    const threshold = requireFiniteNumber(state.threshold, 'shareDesire.threshold');
    const cooldownMs = requireFiniteNumber(state.cooldownMs, 'shareDesire.cooldownMs');
    const score = requireFiniteNumber(state.score, 'shareDesire.score');
    const lastSharedAt = requireFiniteNumber(state.lastSharedAt, 'shareDesire.lastSharedAt');
    if (threshold < 0.01 || cooldownMs < 0 || score < 0 || score > threshold * 2 || lastSharedAt < 0) {
      throw new TypeError('share desire state values are out of range');
    }
    this.#threshold = threshold;
    this.#cooldownMs = cooldownMs;
    this.#score = score;
    this.#lastSharedAt = lastSharedAt;
  }
  canShare(now = Date.now()) {
    return this.#score >= this.#threshold
      && requireFiniteNumber(now, 'now') - this.#lastSharedAt >= this.#cooldownMs;
  }
  markShared(now = Date.now()) {
    const at = requireFiniteNumber(now, 'now');
    if (!this.canShare(at)) return false;
    this.#score = 0;
    this.#lastSharedAt = at;
    this.#onChange?.();
    return true;
  }
}

const SECRET_PATTERNS = [
  /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/,
  /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}/i,
  /\b(?:authorization|x-api-key|cookie|set-cookie)\s*:\s*\S+/i,
  /\b(?:sk-ant-[A-Za-z0-9_-]{16,}|sk-(?:proj-)?[A-Za-z0-9_-]{16,}|sk_(?:live|test)_[A-Za-z0-9]{16,}|rk_(?:live|test)_[A-Za-z0-9]{16,})\b/,
  /\bAIza[0-9A-Za-z_-]{20,}\b/,
  /\bya29\.[0-9A-Za-z_-]{20,}\b/,
  /\bGOCSPX-[0-9A-Za-z_-]{16,}\b/,
  /\bEAA[0-9A-Za-z]{20,}\b/,
  /\bAAAA[0-9A-Za-z%_-]{20,}\b/,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[0-9A-Za-z]{20,}\b/,
  /\bgithub_pat_[0-9A-Za-z_]{20,}\b/,
  /\bglpat-[0-9A-Za-z_-]{16,}\b/,
  /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/,
  /\bnpm_[0-9A-Za-z]{20,}\b/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\beyJ[0-9A-Za-z_-]{10,}\.[0-9A-Za-z_-]{10,}\.[0-9A-Za-z_-]{10,}\b/,
  /hooks\.slack\.com\/services\/[A-Za-z0-9/]+/i,
  // Assignments such as YOUTUBE_API_KEY=..., "access_token": "...", or
  // META_ACCESS_TOKEN=... The name may carry prefixes and quoted keys.
  /(?:^|[\s"'{[,;])(?:[A-Za-z0-9_-]*(?:api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|oauth[_-]?token|client[_-]?secret|private[_-]?key|password|passwd|pwd|secret|token|cookie2?|session|authorization))["']?\s*[:=]\s*["']?\S+/i,
  // Credential parameters in a URL query or fragment.
  /[?&#](?:[A-Za-z0-9]+[_-])*(?:api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|oauth[_-]?token|client[_-]?secret|private[_-]?key|password|passwd|pwd|secret|signature|token|auth|session|cookie2?|credential|key)(?:[_-][A-Za-z0-9]+)*(?:\[\])?=[^&\s]+/i,
  /\/(?:api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|oauth[_-]?token|client[_-]?secret|private[_-]?key|password|secret|token|credential)\/[^/\s]+/i,
  /\b(?:api[_-]?key|access[_-]?token|password|secret|token)\s+is\s+["']?[A-Za-z0-9._~+/=-]{12,}/i,
  /\bhttps?:\/\/[^/\s:@]+:[^/\s@]+@/i,
  /\bfile:\/\//i,
  /[A-Za-z]:\\(?:Users|Documents and Settings)\\[^\\\s]+/i,
  /\\\\[^\\\s]+\\[^\\\s]+/,
  /\/(?:home|Users|root|private|var\/folders)\/[^/\s]+/i,
  /(?:^|[\s"'(])~\/[^\s"')]+/,
];


// Pre-dispatch refusal: nothing was sent, so write callers classify this
// as a definite 'failed', never 'unknown'.
function localRefusal(message) {
  const error = new Error(message);
  error.kind = 'local-refusal';
  return error;
}

export class SafetyGate {
  #allowWrite;
  constructor({ allowWrite = false } = {}) {
    this.#allowWrite = allowWrite === true;
  }
  get allowWrite() { return this.#allowWrite; }
  assertSafeText(text) {
    if (typeof text !== 'string') throw new TypeError('text must be a string');
    // Also test the repeatedly percent-decoded form so double-encoded
    // credential parameters cannot slip past the patterns.
    const decoded = repeatedlyDecode(text);
    // Zero-width/format characters can split a secret keyword past the
    // patterns (e.g. "tok\u200ben: ..."); test a stripped form too. The
    // original text is returned unchanged when it passes.
    const stripped = text.replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, '');
    const strippedDecoded = repeatedlyDecode(stripped);
    if (SECRET_PATTERNS.some((pattern) => pattern.test(text) || pattern.test(decoded)
        || pattern.test(stripped) || pattern.test(strippedDecoded))) {
      throw localRefusal('blocked: possible secret or local path in outbound text');
    }
    return text;
  }
  authorize({ action, approval = null } = {}) {
    const normalized = requireText(action, 'action').toLowerCase();
    if (normalized === 'read') return true;
    // The host's write opt-in (config write.enabled) is the authorization.
    // Once enabled there is no per-action approval wall: the host chooses
    // pending-draft confirmation or auto dispatch in config.write.mode.
    // A caller-supplied approval object can never substitute for opt-in.
    if (!this.#allowWrite) {
      throw localRefusal('blocked: writes are disabled (host write opt-in required)');
    }
    if (approval !== null && approval !== undefined) {
      const approvedAction = typeof approval?.action === 'string'
        ? approval.action.trim().toLowerCase() : null;
      if (approval.explicit !== true || approvedAction !== normalized) {
        throw localRefusal('blocked: supplied approval does not match the action');
      }
    }
    return true;
  }
  prepareOutbound({ text, action = 'share', approval = null } = {}) {
    const safeText = this.assertSafeText(requireText(text, 'text'));
    this.authorize({ action, approval });
    return Object.freeze({ text: safeText, action: requireText(action, 'action').toLowerCase() });
  }
}

export function prepareOutboundShare({ safetyGate, shareDesire, text, action = 'share', approval = null, now = Date.now() } = {}) {
  if (!(safetyGate instanceof SafetyGate)) throw new TypeError('safetyGate is required');
  if (!(shareDesire instanceof ShareDesire)) throw new TypeError('shareDesire is required');
  const prepared = safetyGate.prepareOutbound({ text, action, approval });
  if (!shareDesire.markShared(now)) throw new Error('blocked: share threshold or cooldown not met');
  return prepared;
}
