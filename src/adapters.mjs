import { createHash } from 'node:crypto';
import { domainToASCII } from 'node:url';
import { assertPublicImageUrl, fetchJsonWithMethod } from './allowlist.mjs';
import { CircuitBreaker } from './circuit.mjs';
import { validateConfig } from './config.mjs';
import { SafetyGate } from './core.mjs';
import { classifySafeError, safeErrorInfo } from './safe-errors.mjs';
import { X_URL_TLDS, X_URL_EXTRA_TLDS } from './x-url-tlds.mjs';

// Pre-dispatch refusal: nothing was sent, so write callers classify this
// as a definite 'failed', never 'unknown'.
function localRefusal(message) {
  const error = new Error(message);
  error.kind = 'local-refusal';
  return error;
}

// A host write guard can refuse after an asynchronous authorization step
// (for example, while a token refresh was in flight). Nothing has been sent,
// but the draft must stay pending rather than become a definite failure.
function preDispatchHold(message) {
  const error = new Error(message);
  error.kind = 'pre-dispatch-hold';
  return error;
}

function requireWriteGuard(guard) {
  if (guard === null || guard === undefined) return null;
  if (typeof guard !== 'function') throw new TypeError('writeGuard must be a function');
  return guard;
}

async function runWriteGuard(guard, context) {
  if (!guard) return;
  try {
    const allowed = await guard(context);
    if (allowed === false) {
      throw preDispatchHold('blocked: dispatch refused by host guard');
    }
  } catch (error) {
    if (error?.kind === 'pre-dispatch-hold') throw error;
    const message = String(error?.message ?? 'blocked: dispatch refused by host guard')
      .slice(0, 500);
    throw preDispatchHold(message);
  }
}

function required(value, name, { allowWhitespace = false } = {}) {
  if (typeof value !== 'string' || value.trim() === '') throw new TypeError(`${name} is required`);
  const trimmed = value.trim();
  if (!allowWhitespace && /\s/.test(trimmed)) throw new TypeError(`${name} must not contain whitespace`);
  return trimmed;
}

function requireGate(gate) {
  if (!(gate instanceof SafetyGate)) throw new TypeError('safetyGate is required');
  return gate;
}

function requireConfig(config) {
  if (!config) throw new TypeError('config is required');
  return validateConfig(config);
}

function requireBreaker(breaker) {
  if (breaker === null || breaker === undefined) return null;
  if (!(breaker instanceof CircuitBreaker)) throw new TypeError('circuitBreaker must be a CircuitBreaker');
  return breaker;
}

// Run one platform request under its circuit breaker: refuse while open
// (before any quota is spent), count risk-signal failures (429/403/5xx),
// close on success. Non-HTTP errors release a half-open probe slot without
// counting, so quota/config errors never wedge or trip the breaker.
async function guarded(breaker, operation) {
  breaker?.assertAvailable();
  try {
    const result = await operation();
    breaker?.recordSuccess();
    return result;
  } catch (error) {
    breaker?.recordFailure(error?.status ?? null, { retryAfterMs: error?.retryAfterMs ?? null });
    throw error;
  }
}

function requireWriteText(gate, value, name, maxLength) {
  const text = required(value, name, { allowWhitespace: true });
  if (text.length > maxLength) throw new TypeError(`${name} exceeds ${maxLength} characters`);
  return gate.assertSafeText(text);
}

// Outgoing platform payload/query field whitelist. Every write body and
// OAuth refresh body is checked before it leaves the process, so a future
// caller cannot add an unreviewed field to a platform request. Read query
// keys are fixed by the adapter methods themselves.
export const PLATFORM_PAYLOAD_WHITELIST = Object.freeze({
  youtube: Object.freeze({
    'token-refresh': Object.freeze({
      grant_type: null, client_id: null, client_secret: null, refresh_token: null,
    }),
    'comment-query': Object.freeze({ part: null }),
    'rate-query': Object.freeze({ id: null, rating: null }),
    comment: Object.freeze({
      snippet: Object.freeze({
        videoId: null,
        topLevelComment: Object.freeze({ snippet: Object.freeze({ textOriginal: null }) }),
      }),
    }),
    reply: Object.freeze({
      snippet: Object.freeze({ parentId: null, textOriginal: null }),
    }),
  }),
  x: Object.freeze({
    'token-refresh': Object.freeze({ grant_type: null, refresh_token: null }),
    post: Object.freeze({ text: null }),
    reply: Object.freeze({
      text: null,
      reply: Object.freeze({ in_reply_to_tweet_id: null }),
    }),
    like: Object.freeze({ tweet_id: null }),
  }),
  meta: Object.freeze({
    'token-refresh': Object.freeze({ grant_type: null, access_token: null }),
    'facebook-post': Object.freeze({ message: null }),
    'instagram-media': Object.freeze({ image_url: null, caption: null }),
    publish: Object.freeze({ creation_id: null }),
    'threads-post': Object.freeze({ media_type: null, text: null }),
  }),
});
function assertWhitelistedFields(value, allowed, name, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${name} payload must be a plain object`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${name} payload must be a plain object`);
  }
  const clean = {};
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') {
      throw new TypeError(`${name} payload must not contain symbol keys`);
    }
    if (key === 'toJSON' || !Object.hasOwn(allowed, key)) {
      throw new TypeError(`${name} payload field is not allowed: ${path}${key}`);
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable) {
      throw new TypeError(`${name} payload field must be enumerable: ${path}${key}`);
    }
    if (descriptor.get || descriptor.set || !('value' in descriptor)) {
      throw new TypeError(`${name} payload field must be a data property: ${path}${key}`);
    }
    const nested = allowed[key];
    const field = descriptor.value;
    if (nested && typeof nested === 'object') {
      clean[key] = assertWhitelistedFields(field, nested, name, `${path}${key}.`);
      continue;
    }
    if (field !== null && field !== undefined && typeof field === 'object') {
      throw new TypeError(`${name} payload field must be a scalar: ${path}${key}`);
    }
    if (typeof field === 'function' || typeof field === 'symbol' || typeof field === 'bigint') {
      throw new TypeError(`${name} payload field must be a scalar: ${path}${key}`);
    }
    clean[key] = field;
  }
  return clean;
}
export function assertPlatformPayload(platform, action, payload) {
  const platformFields = Object.hasOwn(PLATFORM_PAYLOAD_WHITELIST, platform)
    ? PLATFORM_PAYLOAD_WHITELIST[platform] : null;
  if (!platformFields) throw new TypeError(`unsupported platform payload: ${platform}`);
  const allowed = Object.hasOwn(platformFields, action) ? platformFields[action] : null;
  if (!allowed) throw new TypeError(`unsupported platform payload action: ${platform}.${action}`);
  return assertWhitelistedFields(payload, allowed, `${platform}.${action}`, '');
}

function safeMetaRefreshFailure(error) {
  const info = safeErrorInfo(classifySafeError(error), { platform: 'meta' });
  const wrapped = new Error(info.display);
  if (error?.kind !== undefined) wrapped.kind = error.kind;
  if (error?.status !== undefined) wrapped.status = error.status;
  if (error?.retryAfterMs !== undefined) wrapped.retryAfterMs = error.retryAfterMs;
  wrapped.safe = info;
  return wrapped;
}

function requireFetch(fetchImpl) {
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch implementation is required');
  return fetchImpl;
}

function requireNow(now) {
  if (typeof now !== 'function') throw new TypeError('now must be a function');
  return () => {
    const value = now();
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
      throw new TypeError('now must return a valid Date');
    }
    return value;
  };
}

function boundedCount(value, fallback, max) {
  if (typeof value !== 'number' && value !== undefined && value !== null) {
    throw new TypeError('maxResults must be a finite number');
  }
  const number = Number(value ?? fallback);
  if (!Number.isFinite(number)) throw new TypeError('maxResults must be a finite number');
  return Math.min(max, Math.max(1, Math.trunc(number)));
}

function pacificDateKey(date) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
}

function utcDateKey(date) {
  return date.toISOString().slice(0, 10);
}

function redactedJson(kind) {
  return Object.freeze({ kind, credentials: '[redacted]' });
}

function credentialFingerprint(kind, credential) {
  return createHash('sha256').update(kind).update('\0').update(credential).digest('hex');
}

// Quota ledgers are shared process-wide per credential, so constructing a
// second adapter (or a second companion) with the same key/token cannot
// reset the daily counters. A host running several processes passes a
// FileQuotaStore as quotaStore so the same ledgers span processes; only
// SHA-256 credential fingerprints are used as ledger keys either way.
const youtubeQuotaByCredential = new Map();
const xQuotaByCredential = new Map();
// Process-wide X OAuth sessions keyed by a credential fingerprint. A reload
// can build a new adapter while an old refresh is still in flight; both
// adapters must share one refresh promise and the rotated refresh token so
// the single-use token is never spent twice. Rotated-token aliases are
// bounded: each session keeps only a few recent aliases and the map itself
// is LRU-bounded, so client secrets and tokens cannot accumulate forever.
const X_OAUTH_SESSION_MAX_ENTRIES = 32;
const X_OAUTH_SESSION_MAX_ALIASES = 8;
const xOAuthSessions = new Map();
function xOAuthSessionKey(clientId, clientSecret, refreshToken) {
  return credentialFingerprint('x-oauth', `${clientId}\0${clientSecret}\0${refreshToken}`);
}
function dropXOAuthSessionEntry(key, session) {
  if (xOAuthSessions.get(key) === session) xOAuthSessions.delete(key);
  session.keys.delete(key);
}
function trimXOAuthSessionAliases(session) {
  while (session.keys.size > X_OAUTH_SESSION_MAX_ALIASES) {
    let oldestKey = null;
    for (const key of session.keys) {
      if (key !== session.currentKey) {
        oldestKey = key;
        break;
      }
    }
    if (oldestKey === null) break;
    dropXOAuthSessionEntry(oldestKey, session);
  }
}
function xOAuthSessionHasPendingWork(session) {
  return Boolean(session.refreshInFlight || session.pendingPersistToken || session.persistenceError);
}
function evictXOAuthSessions(keepSession = null) {
  while (xOAuthSessions.size > X_OAUTH_SESSION_MAX_ENTRIES) {
    // Never evict a session with a refresh in flight or an unpersisted rotated
    // token: dropping it would let a new adapter spend the single-use token
    // twice. If every entry is protected the map may temporarily exceed the
    // cap; eviction runs again when work finishes.
    let victimKey = null;
    let victimSession = null;
    for (const [key, session] of xOAuthSessions) {
      if (session !== keepSession && !xOAuthSessionHasPendingWork(session)) {
        victimKey = key;
        victimSession = session;
        break;
      }
    }
    if (victimKey === null) break;
    dropXOAuthSessionEntry(victimKey, victimSession);
  }
}
function xOAuthSessionFor(clientId, clientSecret, refreshToken) {
  const key = xOAuthSessionKey(clientId, clientSecret, refreshToken);
  const existing = xOAuthSessions.get(key);
  if (existing) {
    // Refresh insertion order so eviction is least-recently-used.
    xOAuthSessions.delete(key);
    xOAuthSessions.set(key, existing);
    return existing;
  }
  const session = {
    clientId, clientSecret, refreshToken,
    accessToken: null,
    tokenExpiresAt: 0,
    refreshInFlight: null,
    keys: new Set([key]),
    currentKey: key,
    pendingPersistToken: null,
    persistenceError: null,
  };
  xOAuthSessions.set(key, session);
  // Never evict the session that is about to be used: when every older entry
  // is protected the map may exceed the cap until their work completes.
  evictXOAuthSessions(session);
  return session;
}
export function clearXOAuthSessionsForTests() {
  xOAuthSessions.clear();
}
export function xOAuthSessionEntryCountForTests() {
  return xOAuthSessions.size;
}

// Official quota-table estimates for write calls, in units. These are
// documented estimates, not measured against a real account; every write
// is charged to the same daily ledger as reads before dispatch.
export const YOUTUBE_WRITE_UNIT_COST = Object.freeze({ comment: 50, reply: 50, like: 50 });

export class YouTubeAdapter {
  #apiKey;
  #accessToken;
  #oauth;
  #tokenExpiresAt = 0;
  #breaker;
  #fetchImpl;
  #config;
  #gate;
  #now;
  #ledger;
  #quotaStore;
  #fingerprint;
  #writeGuard;

  constructor({
    apiKey = null, accessToken = null, clientId = null, clientSecret = null, refreshToken = null,
    fetchImpl = globalThis.fetch, config, safetyGate, now = () => new Date(), quotaStore = null,
    circuitBreaker = null, writeGuard = null,
  } = {}) {
    this.#config = requireConfig(config);
    if (!this.#config.youtube.enabled) throw localRefusal('blocked: YouTube adapter is disabled by config');
    this.#gate = requireGate(safetyGate);
    this.#apiKey = apiKey ? required(apiKey, 'apiKey') : null;
    this.#oauth = clientId && clientSecret && refreshToken
      ? { clientId: required(clientId, 'clientId'), clientSecret: required(clientSecret, 'clientSecret'), refreshToken: required(refreshToken, 'refreshToken') }
      : null;
    if (!this.#apiKey && !this.#oauth) throw new TypeError('apiKey is required');
    // Writes need an OAuth access token for the channel; the API key alone
    // is read-only. Optional until a read/write that needs OAuth is attempted.
    this.#accessToken = accessToken ? required(accessToken, 'accessToken') : null;
    this.#breaker = requireBreaker(circuitBreaker);
    this.#fetchImpl = requireFetch(fetchImpl);
    this.#now = requireNow(now);
    this.#writeGuard = requireWriteGuard(writeGuard);
    if (quotaStore !== null
        && (typeof quotaStore.youtubeSpend !== 'function'
          || typeof quotaStore.youtubeSnapshot !== 'function')) {
      throw new TypeError('quotaStore must provide youtubeSpend and youtubeSnapshot');
    }
    this.#quotaStore = quotaStore;
    this.#fingerprint = credentialFingerprint('youtube', this.#apiKey ?? this.#oauth.refreshToken);
    if (!youtubeQuotaByCredential.has(this.#fingerprint)) {
      youtubeQuotaByCredential.set(this.#fingerprint, {
        dateKey: pacificDateKey(this.#now()), unitsUsed: 0, searchCallsUsed: 0,
      });
    }
    this.#ledger = youtubeQuotaByCredential.get(this.#fingerprint);
    this.#resetIfNeeded();
  }

  get unitsUsed() {
    if (this.#quotaStore) {
      return this.#quotaStore.youtubeSnapshot(this.#fingerprint, pacificDateKey(this.#now())).unitsUsed;
    }
    this.#resetIfNeeded(); return this.#ledger.unitsUsed;
  }
  get searchCallsUsed() {
    if (this.#quotaStore) {
      return this.#quotaStore.youtubeSnapshot(this.#fingerprint, pacificDateKey(this.#now())).searchCallsUsed;
    }
    this.#resetIfNeeded(); return this.#ledger.searchCallsUsed;
  }
  get dailyUnitLimit() { return this.#config.youtube.dailyUnitLimit; }
  get dailySearchLimit() { return this.#config.youtube.dailySearchLimit; }
  get hasOAuth() { return Boolean(this.#oauth || this.#accessToken); }

  // Monotonic, matching FileQuotaStore: only a strictly newer Pacific
  // date resets the counters. A regressed date (clock rollback, stale
  // process) never resets a newer ledger: getters return the existing
  // ledger unchanged and spends against the regressed date are refused.
  #resetIfNeeded({ forSpend = false } = {}) {
    const key = pacificDateKey(this.#now());
    if (key > this.#ledger.dateKey) {
      this.#ledger.dateKey = key;
      this.#ledger.unitsUsed = 0;
      this.#ledger.searchCallsUsed = 0;
    } else if (key < this.#ledger.dateKey && forSpend) {
      throw localRefusal(
        `blocked: YouTube quota date regression (${key} < ${this.#ledger.dateKey})`);
    }
  }

  #spend({ units = 0, searchCalls = 0 } = {}) {
    if (this.#quotaStore) {
      this.#quotaStore.youtubeSpend(this.#fingerprint, pacificDateKey(this.#now()), {
        units,
        searchCalls,
        dailyUnitLimit: this.#config.youtube.dailyUnitLimit,
        dailySearchLimit: this.#config.youtube.dailySearchLimit,
      });
      return;
    }
    this.#resetIfNeeded({ forSpend: true });
    if (this.#ledger.unitsUsed + units > this.#config.youtube.dailyUnitLimit) {
      throw localRefusal('blocked: YouTube daily unit limit');
    }
    if (this.#ledger.searchCallsUsed + searchCalls > this.#config.youtube.dailySearchLimit) {
      throw localRefusal('blocked: YouTube daily search limit');
    }
    this.#ledger.unitsUsed += units;
    this.#ledger.searchCallsUsed += searchCalls;
  }

  // Exchange the stored refresh token at Google's official OAuth token
  // endpoint. The refreshed access token stays in memory only (never in
  // state or logs); if no refresh credentials exist the pasted access token
  // is used as-is and an expired one fails with a clear 401 from Google.
  async #ensureAccessToken() {
    if (this.#accessToken && (!this.#tokenExpiresAt || this.#now().getTime() < this.#tokenExpiresAt - 60_000)) {
      return this.#accessToken;
    }
    if (!this.#oauth) {
      if (this.#accessToken) return this.#accessToken;
      throw new TypeError('accessToken or OAuth refresh credentials are required for this YouTube call');
    }
    const tokenParams = {
      grant_type: 'refresh_token',
      client_id: this.#oauth.clientId,
      client_secret: this.#oauth.clientSecret,
      refresh_token: this.#oauth.refreshToken,
    };
    const cleanTokenParams = assertPlatformPayload('youtube', 'token-refresh', tokenParams);
    const body = new URLSearchParams(cleanTokenParams).toString();
    const response = await fetchJsonWithMethod('https://oauth2.googleapis.com/token', {
      fetchImpl: this.#fetchImpl,
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
      timeoutMs: this.#config.network.timeoutMs,
      maxResponseBytes: this.#config.network.maxResponseBytes,
    });
    const token = response?.access_token;
    if (typeof token !== 'string' || token.trim() === '') {
      throw new Error('blocked: YouTube token refresh returned no access token');
    }
    this.#accessToken = token;
    const expiresIn = Number(response?.expires_in);
    this.#tokenExpiresAt = Number.isFinite(expiresIn) && expiresIn > 0
      ? this.#now().getTime() + expiresIn * 1000 : 0;
    return this.#accessToken;
  }

  async #get(path, params, quota, { oauth = false } = {}) {
    this.#gate.authorize({ action: 'read' });
    return guarded(this.#breaker, async () => {
      const url = new URL(`https://www.googleapis.com/youtube/v3/${path}`);
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
      const headers = {};
      const useOauth = oauth || (!this.#apiKey && (this.#oauth || this.#accessToken));
      if (useOauth) {
        const token = await this.#ensureAccessToken();
        headers.authorization = `Bearer ${token}`;
      } else {
        if (!this.#apiKey) throw new TypeError('apiKey is required for public YouTube reads');
        url.searchParams.set('key', this.#apiKey);
      }
      // Charge quota only after credentials were resolved, immediately before
      // the HTTP read is dispatched. A local config/OAuth failure costs nothing.
      this.#spend(quota);
      return fetchJsonWithMethod(url, {
        fetchImpl: this.#fetchImpl,
        headers,
        timeoutMs: this.#config.network.timeoutMs,
        maxResponseBytes: this.#config.network.maxResponseBytes,
      });
    });
  }

  #assertWriteEnabled(action) {
    if (!this.#config.write.enabled) {
      throw localRefusal('blocked: writes are disabled (host write opt-in required)');
    }
    this.#gate.authorize({ action });
    if (!this.#accessToken && !this.#oauth) {
      throw localRefusal('accessToken (OAuth) is required for YouTube writes');
    }
  }

  async #write(path, params, body, units) {
    const queryAction = (path === 'comments' || path === 'commentThreads') ? 'comment-query' : (path === 'videos/rate' ? 'rate-query' : null);
    if (!queryAction) throw new TypeError(`unsupported YouTube write path: ${path}`);
    const cleanParams = assertPlatformPayload('youtube', queryAction, params);
    return guarded(this.#breaker, async () => {
      const url = new URL(`https://www.googleapis.com/youtube/v3/${path}`);
      for (const [key, value] of Object.entries(cleanParams)) url.searchParams.set(key, String(value));
      const token = await this.#ensureAccessToken();
      await runWriteGuard(this.#writeGuard, { platform: 'youtube' });
      // Charge quota only after the host guard allowed the actual dispatch.
      this.#spend({ units });
      return fetchJsonWithMethod(url, {
        fetchImpl: this.#fetchImpl,
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        timeoutMs: this.#config.network.timeoutMs,
        maxResponseBytes: this.#config.network.maxResponseBytes,
      });
    });
  }

  async commentOnVideo(videoId, text) {
    this.#assertWriteEnabled('comment');
    const id = required(videoId, 'videoId');
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new TypeError(`invalid videoId: ${id}`);
    const safeText = requireWriteText(this.#gate, text, 'text', 10_000);
    const payload = {
      snippet: { videoId: id, topLevelComment: { snippet: { textOriginal: safeText } } },
    };
    const cleanPayload = assertPlatformPayload('youtube', 'comment', payload);
    const response = await this.#write('commentThreads', { part: 'snippet' }, cleanPayload,
      YOUTUBE_WRITE_UNIT_COST.comment);
    return Object.freeze({ remoteId: response?.id ?? null, response });
  }

  async replyToComment(parentId, text) {
    this.#assertWriteEnabled('comment');
    const id = required(parentId, 'parentId');
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new TypeError(`invalid parentId: ${id}`);
    const safeText = requireWriteText(this.#gate, text, 'text', 10_000);
    const payload = { snippet: { parentId: id, textOriginal: safeText } };
    const cleanPayload = assertPlatformPayload('youtube', 'reply', payload);
    const response = await this.#write('comments', { part: 'snippet' }, cleanPayload,
      YOUTUBE_WRITE_UNIT_COST.reply);
    return Object.freeze({ remoteId: response?.id ?? null, response });
  }

  async likeVideo(videoId) {
    this.#assertWriteEnabled('like');
    const id = required(videoId, 'videoId');
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new TypeError(`invalid videoId: ${id}`);
    const response = await this.#write('videos/rate', { id, rating: 'like' },
      undefined, YOUTUBE_WRITE_UNIT_COST.like);
    return Object.freeze({ remoteId: id, response });
  }

  // Read-back verification: confirm a comment exists after posting.
  async verifyComment(commentId) {
    const id = required(commentId, 'commentId');
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new TypeError(`invalid commentId: ${id}`);
    const response = await this.#get('comments', { part: 'snippet', id }, { units: 1 });
    const found = Array.isArray(response?.items) && response.items.length > 0;
    return Object.freeze({ found, remoteId: id, response });
  }

  async verifyVideoRating(videoId) {
    const id = required(videoId, 'videoId');
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new TypeError(`invalid videoId: ${id}`);
    const response = await this.#get('videos/getRating', { id }, { units: 1 }, { oauth: true });
    const rating = response?.items?.[0]?.rating ?? null;
    return Object.freeze({ found: rating === 'like', remoteId: id, rating, response });
  }

  async searchVideos(query, maxResults = 10) {
    const safeQuery = this.#gate.assertSafeText(required(query, 'query', { allowWhitespace: true }));
    return this.#get('search', {
      part: 'snippet', type: 'video', q: safeQuery, maxResults: boundedCount(maxResults, 10, 50),
    }, { searchCalls: 1 });
  }

  async getVideos(ids) {
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 50) {
      throw new TypeError('ids must contain between 1 and 50 video IDs');
    }
    const safeIds = ids.map((id) => {
      const value = required(String(id ?? ''), 'videoId');
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(value)) throw new TypeError(`invalid videoId: ${value}`);
      return value;
    });
    return this.#get('videos', { part: 'snippet,statistics', id: safeIds.join(',') }, { units: 1 });
  }

  async listComments(videoId, maxResults = 20) {
    const value = required(videoId, 'videoId');
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(value)) throw new TypeError(`invalid videoId: ${value}`);
    return this.#get('commentThreads', {
      part: 'snippet', videoId: value, maxResults: boundedCount(maxResults, 20, 100),
    }, { units: 1 });
  }

  // Public read probe used by the API-key-only connection self-test. One
  // videos.list unit; never posts and does not require OAuth.
  async checkPublicRead() {
    return this.#get('videos', { part: 'snippet', chart: 'mostPopular', maxResults: 1 }, { units: 1 });
  }

  // OAuth reads: the authenticated user's channel and subscriptions, and
  // recent uploads from subscribed channels via the official activities
  // feed (home=true). All stay within the same daily unit/search ledger.
  async getMyChannel() {
    return this.#get('channels', { part: 'snippet,contentDetails', mine: 'true' }, { units: 1 }, { oauth: true });
  }

  async listSubscriptions(maxResults = 25) {
    return this.#get('subscriptions', {
      part: 'snippet', mine: 'true', maxResults: boundedCount(maxResults, 25, 50),
    }, { units: 1 }, { oauth: true });
  }

  async getSubscriptionVideos(maxResults = 10) {
    return this.#get('activities', {
      part: 'snippet,contentDetails', home: 'true', maxResults: boundedCount(maxResults, 10, 50),
    }, { units: 1 }, { oauth: true });
  }

  // Captions for other people's videos are not downloadable through the
  // official API. This helper returns title/description (videos.list) plus
  // public comments and marks the result as caption-limited so callers do
  // not imply they read the video body.
  async readVideoContext(videoId, maxComments = 10) {
    const id = required(videoId, 'videoId');
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new TypeError(`invalid videoId: ${id}`);
    const video = await this.getVideos([id]);
    const comments = await this.listComments(id, maxComments);
    return Object.freeze({
      video,
      comments,
      captionsObtained: false,
      limitedReason: 'captions-unavailable',
      notice: '字幕未取得，只讀標題、簡介與留言並標示，不臆測影片內容',
    });
  }

  downloadCaptions() {
    throw new Error('unsupported: this plugin does not download captions for videos the user cannot edit');
  }

  toJSON() { return redactedJson('YouTubeAdapter'); }
  [Symbol.for('nodejs.util.inspect.custom')]() { return 'YouTubeAdapter { credentials: [redacted] }'; }
}

export const X_READ_COST_USD = Object.freeze({ owned: 0.001, post: 0.005, user: 0.01, dm: 0.01 });
// Default estimated write costs (USD) from X's published pay-per-use
// pricing (checked 2026-12-27): a post or reply costs $0.015, a post or
// reply containing a URL costs $0.200, and a like costs $0.015. Estimates
// only, not measured against a real account; hosts override via
// config.x.writeCostsUsd.
export const X_WRITE_COST_USD = Object.freeze({
  post: 0.015,
  reply: 0.015,
  like: 0.015,
  postWithUrl: 0.2,
  replyWithUrl: 0.2,
});
// Conservative URL detection for X cost estimation. X auto-links bare
// domains such as example.com/path, so treating them as ordinary text would
// let a post cost $0.200 while the budget only reserves $0.015. The complete
// IANA delegated TLD list is embedded in src/x-url-tlds.mjs (no runtime
// network request), so suffixes such as .zip, .mov, and .technology are
// recognized too; X_URL_EXTRA_TLDS adds .onion and the legacy/special-use
// suffixes twitter-text still recognizes. Non-TLD suffixes such as "js" and
// numeric dotted values like 3.14 are not domains, so "Node.js" and
// "版本1.2" stay ordinary text.
const X_URL_TLD_SET = new Set(X_URL_TLDS);
const X_URL_EXTRA_TLD_SET = new Set(X_URL_EXTRA_TLDS);
// Labels may be Unicode (IDN), including combining marks (NFD forms such as
// cafe\u0301.com), underscores, and hyphens at either edge. Dots include the
// ASCII dot and the fullwidth / ideographic variants X normalizes when it
// auto-links a URL. Lookarounds only block ASCII alphanumerics so domains
// next to hyphens or underscores are still counted. Each label is checked
// both as matched and with edge punctuation/marks/underscores/hyphens
// trimmed before IDNA, so forms such as example._公司 or 例子。公司_ still
// resolve to their TLD. IDN TLDs normalize to xn-- labels; any xn-- final
// label counts when the candidate has an ASCII label or explicit ASCII
// context, while pure non-ASCII fullwidth-dot sentences such as 今天。明天
// still require an IANA-listed TLD to avoid false positives. Any dot-separated
// prefix that ends in a valid TLD counts, because twitter-text extracts
// "example.com" from "example.com.zzzz" (the trailing non-TLD label must not
// hide the earlier valid domain). Long candidates are scanned label by label
// without a 253-character skip, so a 255-character dotted host such as
// a.a...com still counts; avoiding whole-string IDNA on huge candidates keeps
// the scan linear (twitter-text's URL limit is 4096). This is deliberately
// more conservative than strict DNS because underestimating a URL post
// ($0.200 vs $0.015) would bypass the daily budget.
const X_DOMAIN_LABEL = '[\\p{L}\\p{N}\\p{M}_-]{1,63}';
const X_BARE_DOMAIN_PATTERN = new RegExp(
  `(?<![A-Za-z0-9])(?:${X_DOMAIN_LABEL}[.。．｡﹒])+${X_DOMAIN_LABEL}(?![A-Za-z0-9])`,
  'gu',
);
const X_ASCII_DOT_UNICODE_LABEL = /\.(?![\x00-\x7F])[\p{L}\p{M}]/u;
const X_FULLWIDTH_DOT_AFTER_ASCII_LABEL = new RegExp(
  '[A-Za-z0-9][\\p{L}\\p{N}\\p{M}_-]*[。．｡﹒](?![\\x00-\\x7F])[\\p{L}\\p{M}]', 'u');
function xTrimLabelEdges(label) {
  return label.replace(/^[_\-\p{M}\s\p{P}]+|[_\-\p{M}\s\p{P}]+$/gu, '');
}
function xLabelToAscii(label) {
  const trimmed = xTrimLabelEdges(label);
  if (trimmed.length === 0) return '';
  if (/^[\x00-\x7F]+$/.test(trimmed)) return trimmed.toLowerCase();
  let ascii = '';
  try { ascii = domainToASCII(trimmed).toLowerCase(); } catch { return ''; }
  if (ascii.length === 0 || ascii.length > 63 || ascii.includes('.')) return '';
  return ascii;
}
function xLabelPartHasTld(part, allowPunycode) {
  if (part.length === 0) return false;
  if (X_URL_TLD_SET.has(part) || X_URL_EXTRA_TLD_SET.has(part)) return true;
  return allowPunycode && /^xn--[a-z0-9-]+$/i.test(part);
}
function xLabelSegmentHasTld(segment, allowPunycode) {
  if (segment.length === 0) return false;
  if (xLabelPartHasTld(segment, allowPunycode)) return true;
  if (/[^\x00-\x7F]/.test(segment)) {
    const ascii = xLabelToAscii(segment);
    if (ascii !== '' && xLabelPartHasTld(ascii, allowPunycode)) return true;
  }
  return false;
}
function xLabelHasTld(label, asciiLabel, allowPunycode = false) {
  const trimmed = xTrimLabelEdges(label);
  if (trimmed.length === 0) return false;
  const sources = new Set([trimmed.toLowerCase()]);
  if (asciiLabel !== '') sources.add(asciiLabel);
  for (const source of sources) {
    if (xLabelPartHasTld(source, allowPunycode)) return true;
    // Split on underscore first so a punycode TLD such as xn--55qx5d is not
    // torn apart by the hyphen split below; then split remaining fragments on
    // hyphens to stay conservative for forms such as Node.js-com.
    for (const underscorePart of source.split('_')) {
      if (underscorePart !== source && xLabelSegmentHasTld(underscorePart, allowPunycode)) return true;
      for (const hyphenPart of underscorePart.split('-')) {
        if (hyphenPart !== underscorePart
            && xLabelSegmentHasTld(hyphenPart, allowPunycode)) return true;
      }
    }
  }
  return false;
}
function xCandidateHasTld(raw) {
  const normalized = raw.replace(/[。．｡﹒]/g, '.');
  const trimmed = normalized.split('.').map(xTrimLabelEdges).join('.');
  const variants = trimmed === normalized ? [normalized] : [normalized, trimmed];
  const rawHasAscii = /[A-Za-z0-9]/.test(raw) || raw.includes('.');
  for (const variant of variants) {
    const labels = variant.split('.');
    if (labels.length < 2) continue;
    let hasPlainAsciiLabel = false;
    for (let i = 0; i < labels.length; i += 1) {
      const label = labels[i];
      if (label.length === 0 || label.length > 63) break;
      const asciiLabel = xLabelToAscii(label);
      if (asciiLabel !== '' && /^[a-z0-9-]+$/.test(asciiLabel)
          && !asciiLabel.startsWith('xn--')) {
        hasPlainAsciiLabel = true;
      }
      if (i >= 1 && xLabelHasTld(label, asciiLabel, rawHasAscii || hasPlainAsciiLabel)) {
        return true;
      }
    }
  }
  return false;
}
export function xTextContainsUrl(text) {
  if (typeof text !== 'string') return false;
  if (/(?:https?:\/\/|ftp:\/\/|\bwww\.)/i.test(text)) return true;
  for (const match of text.matchAll(X_BARE_DOMAIN_PATTERN)) {
    const raw = match[0];
    if (xCandidateHasTld(raw)) return true;
    // Conservative fallback: any dot followed by a non-ASCII letter or
    // combining mark, or an ASCII label followed by a fullwidth dot and a
    // non-ASCII letter or combining mark, counts as a domain even when the
    // TLD is not in the embedded IANA snapshot.
    if (X_ASCII_DOT_UNICODE_LABEL.test(raw)) return true;
    if (X_FULLWIDTH_DOT_AFTER_ASCII_LABEL.test(raw)) return true;
  }
  return false;
}
export function xWriteCostKey(action, text = '') {
  if ((action === 'post' || action === 'reply') && xTextContainsUrl(text)) {
    return `${action}WithUrl`;
  }
  return action;
}
const X_READ_COST_MICRO_USD = Object.freeze({ owned: 1_000, post: 5_000, user: 10_000, dm: 10_000 });
export class XAdapter {
  #bearerToken;
  #oauth;
  #onRefreshToken;
  #breaker;
  #fetchImpl;
  #config;
  #gate;
  #now;
  #ledger;
  #quotaStore;
  #fingerprint = null;
  #verifiedOwnUserId = null;
  #identityMismatch = false;
  #writeGuard;

  constructor({
    bearerToken = null, clientId = null, clientSecret = null, refreshToken = null,
    fetchImpl = globalThis.fetch, config, safetyGate, now = () => new Date(), quotaStore = null,
    circuitBreaker = null, onRefreshToken = null, writeGuard = null,
  } = {}) {
    this.#config = requireConfig(config);
    this.#gate = requireGate(safetyGate);
    this.#breaker = requireBreaker(circuitBreaker);
    this.#bearerToken = bearerToken ? required(bearerToken, 'bearerToken') : null;
    if (clientId && clientSecret && refreshToken) {
      const oauthInput = {
        clientId: required(clientId, 'clientId'),
        clientSecret: required(clientSecret, 'clientSecret'),
        refreshToken: required(refreshToken, 'refreshToken'),
      };
      this.#oauth = xOAuthSessionFor(
        oauthInput.clientId, oauthInput.clientSecret, oauthInput.refreshToken);
    } else {
      this.#oauth = null;
    }
    if (onRefreshToken !== null && typeof onRefreshToken !== 'function') {
      throw new TypeError('onRefreshToken must be a function');
    }
    this.#onRefreshToken = onRefreshToken;
    this.#writeGuard = requireWriteGuard(writeGuard);
    if (this.#config.x.enabled && !this.#bearerToken && !this.#oauth) {
      throw new TypeError('bearerToken is required when X is enabled');
    }
    this.#fetchImpl = requireFetch(fetchImpl);
    this.#now = requireNow(now);
    if (quotaStore !== null
        && (typeof quotaStore.xReserve !== 'function'
          || typeof quotaStore.xSettle !== 'function'
          || typeof quotaStore.xCancel !== 'function'
          || typeof quotaStore.xSnapshot !== 'function')) {
      throw new TypeError('quotaStore must provide xReserve, xSettle, xCancel, and xSnapshot');
    }
    this.#quotaStore = quotaStore;
    if (this.#bearerToken || this.#oauth) {
      // OAuth budget identity is keyed to the OAuth client (app), not the
      // single-use refresh token: rotating the token or restarting with the
      // new token must not reset the day's spend/budget ledger. A bearer
      // token keeps its own credential fingerprint.
      this.#fingerprint = this.#bearerToken
        ? credentialFingerprint('x', this.#bearerToken)
        : credentialFingerprint('x-oauth-quota', this.#oauth.clientId);
      if (!xQuotaByCredential.has(this.#fingerprint)) {
        xQuotaByCredential.set(this.#fingerprint, { days: new Map(), latestDateKey: null });
      }
      this.#ledger = xQuotaByCredential.get(this.#fingerprint);
    } else {
      this.#ledger = { days: new Map(), latestDateKey: null };
    }
  }

  get enabled() { return this.#config.x.enabled; }
  get dailyBudgetUsd() { return this.#config.x.dailyBudgetUsd; }
  get verifiedOwnUserId() { return this.#verifiedOwnUserId; }
  get spentUsd() {
    if (this.#quotaStore && this.#fingerprint) {
      return this.#quotaStore.xSnapshot(this.#fingerprint, utcDateKey(this.#now())).spentMicroUsd / 1_000_000;
    }
    return this.#today().spentMicroUsd / 1_000_000;
  }
  get reservedUsd() {
    if (this.#quotaStore && this.#fingerprint) {
      return this.#quotaStore.xSnapshot(this.#fingerprint, utcDateKey(this.#now())).reservedMicroUsd / 1_000_000;
    }
    return this.#today().reservedMicroUsd / 1_000_000;
  }

  #day(dateKey) {
    if (!this.#ledger.days.has(dateKey)) {
      this.#ledger.days.set(dateKey, { spentMicroUsd: 0, reservedMicroUsd: 0 });
    }
    return this.#ledger.days.get(dateKey);
  }

  // Monotonic like the YouTube ledger: the newest UTC date ever seen is
  // remembered (even after its day is pruned), so a regressed clock can
  // never reopen a fresh budget for an older date.
  #latestDateKey() {
    let latest = this.#ledger.latestDateKey;
    for (const key of this.#ledger.days.keys()) {
      if (latest === null || key > latest) latest = key;
    }
    return latest;
  }

  #today() {
    const dateKey = utcDateKey(this.#now());
    const latest = this.#latestDateKey();
    if (latest !== null && dateKey < latest) {
      // Snapshot semantics: getters return the existing (newer) ledger
      // unchanged; a regressed date creates no day and prunes nothing.
      return this.#day(latest);
    }
    this.#ledger.latestDateKey = dateKey;
    // Prune settled past days. A day with an outstanding reservation is
    // kept until that reservation settles, even across UTC midnight.
    for (const [key, day] of this.#ledger.days) {
      if (key < dateKey && day.reservedMicroUsd === 0) this.#ledger.days.delete(key);
    }
    return this.#day(dateKey);
  }

  #assertEnabled() {
    if (!this.#config.x.enabled) throw localRefusal('blocked: X adapter is disabled by default');
    if (!this.#bearerToken && !this.#oauth) throw new TypeError('bearerToken is required when X is enabled');
    if (this.#config.x.dailyBudgetUsd <= 0) throw localRefusal('blocked: X daily budget must be explicitly set');
  }

  // Refresh the user access token through X's official OAuth 2.0 token
  // endpoint (POST /2/oauth2/token, confidential client, HTTP Basic).
  // Refresh tokens are single-use: each response can carry a new
  // refresh_token, which replaces the old one in memory and is handed to
  // the host's persistence callback. Concurrent requests share one
  // process-wide session and in-flight refresh per credential, so a reload
  // that builds a new adapter cannot spend the same token twice. Tokens are
  // never logged or included in errors/state.
  async #authorization() {
    if (!this.#oauth) return this.#bearerToken;
    const session = this.#oauth;
    if (session.refreshInFlight) return session.refreshInFlight;
    if (session.persistenceError) {
      if (!this.#onRefreshToken) {
        throw new Error(
          `blocked: X refresh token persistence is pending: ${session.persistenceError}`);
      }
      // Retry the host persistence callback before reusing the access
      // token, so a failed rotation is never silently forgotten.
      await this.#persistRotatedToken(session);
    }
    if (session.accessToken && session.tokenExpiresAt
        && this.#now().getTime() < session.tokenExpiresAt - 60_000) {
      return session.accessToken;
    }
    const inFlight = this.#refreshAccessToken(session);
    session.refreshInFlight = inFlight;
    try {
      return await inFlight;
    } finally {
      if (session.refreshInFlight === inFlight) session.refreshInFlight = null;
      evictXOAuthSessions();
    }
  }

  async #persistRotatedToken(session) {
    if (!session.pendingPersistToken) return;
    try {
      await this.#onRefreshToken(session.pendingPersistToken);
      session.pendingPersistToken = null;
      session.persistenceError = null;
      evictXOAuthSessions();
    } catch (error) {
      const detail = String(error?.message ?? 'unknown error').slice(0, 200);
      session.persistenceError = detail;
      throw new Error(
        `blocked: X refresh token rotated but host persistence failed: ${detail}`);
    }
  }

  async #refreshAccessToken(session) {
    const basic = Buffer.from(`${session.clientId}:${session.clientSecret}`).toString('base64');
    const cleanRefreshParams = assertPlatformPayload('x', 'token-refresh', {
      grant_type: 'refresh_token', refresh_token: session.refreshToken,
    });
    const response = await fetchJsonWithMethod('https://api.x.com/2/oauth2/token', {
      fetchImpl: this.#fetchImpl,
      method: 'POST',
      headers: {
        authorization: `Basic ${basic}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(cleanRefreshParams).toString(),
      timeoutMs: this.#config.network.timeoutMs,
      maxResponseBytes: this.#config.network.maxResponseBytes,
    });
    const token = response?.access_token;
    if (typeof token !== 'string' || token.trim() === '') {
      throw new Error('blocked: X token refresh returned no access token');
    }
    session.accessToken = token;
    const expiresIn = Number(response?.expires_in);
    session.tokenExpiresAt = Number.isFinite(expiresIn) && expiresIn > 0
      ? this.#now().getTime() + expiresIn * 1000 : 0;
    const rotated = response?.refresh_token;
    if (typeof rotated === 'string' && rotated.trim() !== '') {
      session.refreshToken = rotated;
      // Map the rotated token to the same session, keeping the previous
      // alias while within the bounded alias limit so a stale adapter does
      // not start a second refresh with the single-use token.
      const newKey = xOAuthSessionKey(session.clientId, session.clientSecret, rotated);
      session.currentKey = newKey;
      session.keys.add(newKey);
      xOAuthSessions.delete(newKey);
      xOAuthSessions.set(newKey, session);
      trimXOAuthSessionAliases(session);
      evictXOAuthSessions();
      if (this.#onRefreshToken) {
        session.pendingPersistToken = rotated;
        session.persistenceError = null;
        await this.#persistRotatedToken(session);
      }
    }
    return session.accessToken;
  }

  #reserve(estimatedCostMicroUsd) {
    this.#assertEnabled();
    const dateKey = utcDateKey(this.#now());
    if (this.#quotaStore) {
      const reservationId = this.#quotaStore.xReserve(this.#fingerprint, dateKey, {
        costMicroUsd: estimatedCostMicroUsd,
        budgetMicroUsd: Math.floor(this.#config.x.dailyBudgetUsd * 1_000_000),
      });
      let settled = false;
      return {
        settle: () => {
          if (settled) return;
          settled = true;
          this.#quotaStore.xSettle(this.#fingerprint, reservationId);
        },
        cancel: () => {
          if (settled) return;
          settled = true;
          this.#quotaStore.xCancel(this.#fingerprint, reservationId);
        },
      };
    }
    const latest = this.#latestDateKey();
    if (latest !== null && dateKey < latest) {
      throw localRefusal(
        `blocked: X quota date regression (${dateKey} < ${latest})`);
    }
    this.#ledger.latestDateKey = dateKey;
    const day = this.#day(dateKey);
    const budgetMicroUsd = Math.floor(this.#config.x.dailyBudgetUsd * 1_000_000);
    if (day.spentMicroUsd + day.reservedMicroUsd + estimatedCostMicroUsd > budgetMicroUsd) {
      throw localRefusal('blocked: X daily budget would be exceeded');
    }
    day.reservedMicroUsd += estimatedCostMicroUsd;
    let settled = false;
    return {
      // Settlement always lands on the reservation's own UTC day, never on
      // whatever day happens to be current when the request finishes.
      settle: () => {
        if (settled) return;
        settled = true;
        day.reservedMicroUsd = Math.max(0, day.reservedMicroUsd - estimatedCostMicroUsd);
        // Count the estimate as spent even on error or timeout: the
        // platform may have billed a dispatched request, and releasing the
        // reservation would let retries exceed the daily budget.
        day.spentMicroUsd += estimatedCostMicroUsd;
      },
      cancel: () => {
        if (settled) return;
        settled = true;
        day.reservedMicroUsd = Math.max(0, day.reservedMicroUsd - estimatedCostMicroUsd);
      },
    };
  }

  async #request(method, path, estimatedCostMicroUsd, body = undefined, { write = false } = {}) {
    return guarded(this.#breaker, async () => {
      const reservation = this.#reserve(estimatedCostMicroUsd);
      let dispatched = false;
      try {
        // Keep the app-only bearer path synchronous up to dispatch so a
        // caller can observe the request start immediately (and tests can
        // release a deliberately delayed fetch); OAuth refresh stays async.
        const authorization = this.#oauth ? await this.#authorization() : this.#bearerToken;
        // Re-check the host guard after any OAuth refresh await, immediately
        // before the write request actually leaves the process.
        if (write) await runWriteGuard(this.#writeGuard, { platform: 'x', method, path });
        dispatched = true;
        return await fetchJsonWithMethod(`https://api.x.com/2/${path}`, {
          fetchImpl: this.#fetchImpl,
          method,
          headers: {
            authorization: `Bearer ${authorization}`,
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          timeoutMs: this.#config.network.timeoutMs,
          maxResponseBytes: this.#config.network.maxResponseBytes,
        });
      } catch (error) {
        // Nothing reached the X endpoint before `dispatched` is set: local
        // failures, host holds, and OAuth refresh failures (including HTTP
        // 401 invalid_grant or a timeout on the token endpoint) must release
        // the reservation. Mark the error so the write service records the
        // outcome as failed / not-dispatched with zero actual usage instead
        // of charging the local ledger for a write that never left the host.
        if (!dispatched) {
          reservation.cancel();
          if (error && typeof error === 'object') {
            try { error.notDispatched = true; } catch { /* keep original error if frozen */ }
          }
        }
        throw error;
      } finally {
        reservation.settle();
      }
    });
  }

  async #get(path, estimatedCostMicroUsd) {
    this.#gate.authorize({ action: 'read' });
    return this.#request('GET', path, estimatedCostMicroUsd);
  }

  #assertWriteEnabled(action) {
    this.#assertEnabled();
    if (!this.#config.write.enabled) {
      throw localRefusal('blocked: writes are disabled (host write opt-in required)');
    }
    this.#gate.authorize({ action });
  }

  #writeCostMicroUsd(action, text = '') {
    const key = xWriteCostKey(action, text);
    return Math.round(this.#config.x.writeCostsUsd[key] * 1_000_000);
  }

  async postTweet(text) {
    this.#assertWriteEnabled('post');
    const safeText = requireWriteText(this.#gate, text, 'text', 280);
    const payload = assertPlatformPayload('x', 'post', { text: safeText });
    const response = await this.#request('POST', 'tweets',
      this.#writeCostMicroUsd('post', safeText), payload, { write: true });
    return Object.freeze({ remoteId: response?.data?.id ?? null, response });
  }

  async replyTweet(text, inReplyToTweetId) {
    this.#assertWriteEnabled('reply');
    const safeText = requireWriteText(this.#gate, text, 'text', 280);
    const target = required(String(inReplyToTweetId ?? ''), 'inReplyToTweetId');
    if (!/^[0-9]{1,30}$/.test(target)) throw new TypeError('inReplyToTweetId must be numeric');
    const payload = assertPlatformPayload('x', 'reply', { text: safeText, reply: { in_reply_to_tweet_id: target } });
    const response = await this.#request('POST', 'tweets',
      this.#writeCostMicroUsd('reply', safeText), payload, { write: true });
    return Object.freeze({ remoteId: response?.data?.id ?? null, response });
  }

  async likeTweet(tweetId) {
    this.#assertWriteEnabled('like');
    const target = required(String(tweetId ?? ''), 'tweetId');
    if (!/^[0-9]{1,30}$/.test(target)) throw new TypeError('tweetId must be numeric');
    // The likes endpoint is scoped to the acting user; only the
    // API-verified identity is trusted, never a caller-supplied ID.
    if (this.#verifiedOwnUserId === null) {
      throw localRefusal('blocked: likeTweet requires verifyOwnIdentity() first');
    }
    const payload = assertPlatformPayload('x', 'like', { tweet_id: target });
    const response = await this.#request('POST',
      `users/${encodeURIComponent(this.#verifiedOwnUserId)}/likes`,
      this.#writeCostMicroUsd('like'), payload, { write: true });
    return Object.freeze({ remoteId: target, response });
  }

  // Read-back verification for a posted/replied tweet (priced as a post read).
  async verifyTweet(tweetId) {
    const target = required(String(tweetId ?? ''), 'tweetId');
    if (!/^[0-9]{1,30}$/.test(target)) throw new TypeError('tweetId must be numeric');
    this.#assertEnabled();
    const response = await this.#get(`tweets/${encodeURIComponent(target)}`,
      X_READ_COST_MICRO_USD.post);
    return Object.freeze({
      found: response?.data?.id === target, remoteId: target, response,
    });
  }

  /**
   * Verify the token owner's identity through the official API. Owned-read
   * pricing and ownedReadsOnly enforcement trust only this verified ID,
   * never the self-asserted config.x.ownUserId.
   */
  async verifyOwnIdentity() {
    this.#assertEnabled();
    const result = await this.#get('users/me', X_READ_COST_MICRO_USD.user);
    const id = result?.data?.id;
    if (typeof id !== 'string' || !/^[0-9]{1,30}$/.test(id)) {
      throw new Error('blocked: X identity verification returned no valid user ID');
    }
    const configured = this.#config.x.ownUserId;
    if (configured !== null && configured !== id) {
      this.#identityMismatch = true;
      this.#verifiedOwnUserId = null;
      throw new Error('blocked: verified X identity does not match config.x.ownUserId');
    }
    this.#identityMismatch = false;
    this.#verifiedOwnUserId = id;
    return id;
  }

  #readCostMicroUsd(userId) {
    if (this.#identityMismatch) {
      throw new Error('blocked: verified X identity does not match config.x.ownUserId');
    }
    const isVerifiedOwn = this.#verifiedOwnUserId !== null && this.#verifiedOwnUserId === userId;
    if (this.#config.x.ownedReadsOnly && !isVerifiedOwn) {
      throw new Error('blocked: ownedReadsOnly requires verifyOwnIdentity() to confirm the requested user is the token owner');
    }
    return isVerifiedOwn ? X_READ_COST_MICRO_USD.owned : X_READ_COST_MICRO_USD.post;
  }

  async getOwnMentions(userId, maxResults = 10) {
    const id = required(String(userId ?? ''), 'userId');
    if (!/^[0-9]{1,30}$/.test(id)) throw new TypeError('userId must be numeric');
    const count = boundedCount(maxResults, 10, 100);
    this.#assertEnabled();
    return this.#get(`users/${encodeURIComponent(id)}/mentions?max_results=${count}`,
      this.#readCostMicroUsd(id) * count);
  }

  async getOwnPosts(userId, maxResults = 10) {
    const id = required(String(userId ?? ''), 'userId');
    if (!/^[0-9]{1,30}$/.test(id)) throw new TypeError('userId must be numeric');
    const count = boundedCount(maxResults, 10, 100);
    this.#assertEnabled();
    return this.#get(`users/${encodeURIComponent(id)}/tweets?max_results=${count}`,
      this.#readCostMicroUsd(id) * count);
  }

  // Stage-2 reads for tracked accounts and recent keyword search. These
  // read other users' public content, so they intentionally do not use the
  // ownedReadsOnly guard; they still require X to be enabled with a
  // positive daily budget and are charged to that budget.
  async getFollowing(userId, maxResults = 10) {
    const id = required(String(userId ?? ''), 'userId');
    if (!/^[0-9]{1,30}$/.test(id)) throw new TypeError('userId must be numeric');
    const count = boundedCount(maxResults, 10, 100);
    this.#assertEnabled();
    return this.#get(`users/${encodeURIComponent(id)}/following?max_results=${count}&user.fields=username,name`,
      X_READ_COST_MICRO_USD.user * count);
  }

  async getUserTimeline(userId, maxResults = 10) {
    const id = required(String(userId ?? ''), 'userId');
    if (!/^[0-9]{1,30}$/.test(id)) throw new TypeError('userId must be numeric');
    const count = boundedCount(maxResults, 10, 100);
    this.#assertEnabled();
    return this.#get(`users/${encodeURIComponent(id)}/tweets?max_results=${count}&tweet.fields=created_at,author_id,public_metrics`,
      X_READ_COST_MICRO_USD.post * count);
  }

  async searchRecent(query, maxResults = 10) {
    const safeQuery = this.#gate.assertSafeText(required(query, 'query', { allowWhitespace: true }));
    const count = boundedCount(maxResults, 10, 100);
    this.#assertEnabled();
    return this.#get(`tweets/search/recent?query=${encodeURIComponent(safeQuery)}&max_results=${count}&tweet.fields=created_at,author_id,public_metrics`,
      X_READ_COST_MICRO_USD.post * count);
  }

  toJSON() { return redactedJson('XAdapter'); }
  [Symbol.for('nodejs.util.inspect.custom')]() { return 'XAdapter { credentials: [redacted] }'; }
}

const META_HOSTS = Object.freeze({
  facebookPage: 'graph.facebook.com',
  instagramProfessional: 'graph.instagram.com',
  threads: 'graph.threads.net',
});

// Real Facebook Page, Instagram professional-account, and Threads IDs are
// numeric. Requiring digits excludes 'me', dot segments, and reserved
// endpoint names such as oauth/search/debug_token by construction.
function metaPathSegment(value, name) {
  const segment = required(String(value ?? ''), name);
  if (!/^[0-9]{1,32}$/.test(segment)) throw new TypeError(`invalid ${name}`);
  return segment;
}

export class MetaAdapter {
  #accessToken;
  #surfaceTokens;
  #breaker;
  #fetchImpl;
  #config;
  #gate;
  #dnsLookup;
  #writeGuard;

  constructor({
    accessToken = null, facebookPageToken = null, instagramAccessToken = null, threadsAccessToken = null,
    fetchImpl = globalThis.fetch, config, safetyGate, circuitBreaker = null, dnsLookup = null,
    writeGuard = null,
  } = {}) {
    this.#config = requireConfig(config);
    this.#gate = requireGate(safetyGate);
    this.#breaker = requireBreaker(circuitBreaker);
    this.#accessToken = accessToken ? required(accessToken, 'accessToken') : null;
    this.#surfaceTokens = {
      facebookPage: facebookPageToken ? required(facebookPageToken, 'facebookPageToken') : null,
      instagramProfessional: instagramAccessToken ? required(instagramAccessToken, 'instagramAccessToken') : null,
      threads: threadsAccessToken ? required(threadsAccessToken, 'threadsAccessToken') : null,
    };
    if (!this.#accessToken && !this.#surfaceTokens.facebookPage
        && !this.#surfaceTokens.instagramProfessional && !this.#surfaceTokens.threads) {
      throw new TypeError('accessToken is required');
    }
    this.#fetchImpl = requireFetch(fetchImpl);
    if (dnsLookup !== null && typeof dnsLookup !== 'function') {
      throw new TypeError('dnsLookup must be a function');
    }
    this.#dnsLookup = dnsLookup;
    this.#writeGuard = requireWriteGuard(writeGuard);
  }

  get graphVersion() { return this.#config.meta.graphVersion; }

  #surfaceHost(surface) {
    const host = Object.hasOwn(META_HOSTS, surface) ? META_HOSTS[surface] : undefined;
    if (!host) throw new TypeError(`unsupported Meta surface: ${surface}`);
    if (!this.#config.meta[surface]) throw localRefusal(`blocked: Meta surface disabled by config: ${surface}`);
    return host;
  }

  #tokenFor(surface) {
    const token = this.#surfaceTokens[surface] ?? this.#accessToken;
    if (!token) throw localRefusal(`blocked: no ${surface} credential configured`);
    return token;
  }

  async #get(surface, pathSegment, fields, params = {}) {
    const host = this.#surfaceHost(surface);
    this.#gate.authorize({ action: 'read' });
    const version = this.#config.meta.graphVersion;
    const url = new URL(`https://${host}/${encodeURIComponent(version)}/${pathSegment}`);
    url.searchParams.set('fields', fields);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
    return guarded(this.#breaker, () => fetchJsonWithMethod(url, {
      fetchImpl: this.#fetchImpl,
      headers: { authorization: `Bearer ${this.#tokenFor(surface)}` },
      timeoutMs: this.#config.network.timeoutMs,
      maxResponseBytes: this.#config.network.maxResponseBytes,
    }));
  }

  #assertWriteEnabled(surface) {
    this.#surfaceHost(surface);
    if (!this.#config.write.enabled) {
      throw localRefusal('blocked: writes are disabled (host write opt-in required)');
    }
    this.#gate.authorize({ action: 'post' });
  }

  async #post(surface, pathSegment, params) {
    const host = this.#surfaceHost(surface);
    const version = this.#config.meta.graphVersion;
    let payloadAction = null;
    if (/\/feed$/.test(pathSegment)) payloadAction = 'facebook-post';
    else if (/\/media$/.test(pathSegment)) payloadAction = 'instagram-media';
    else if (/\/(?:media_publish|threads_publish)$/.test(pathSegment)) payloadAction = 'publish';
    else if (/\/threads$/.test(pathSegment)) payloadAction = 'threads-post';
    if (!payloadAction) throw new TypeError(`unsupported Meta write path: ${pathSegment}`);
    const cleanParams = assertPlatformPayload('meta', payloadAction, params);
    const url = new URL(`https://${host}/${encodeURIComponent(version)}/${pathSegment}`);
    return guarded(this.#breaker, async () => {
      const token = this.#tokenFor(surface);
      await runWriteGuard(this.#writeGuard, { platform: 'meta', surface });
      return fetchJsonWithMethod(url, {
        fetchImpl: this.#fetchImpl,
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams(cleanParams).toString(),
        timeoutMs: this.#config.network.timeoutMs,
        maxResponseBytes: this.#config.network.maxResponseBytes,
      });
    });
  }

  async postFacebookPage(pageId, message) {
    this.#assertWriteEnabled('facebookPage');
    const id = metaPathSegment(pageId, 'pageId');
    const safeText = requireWriteText(this.#gate, message, 'message', 63_206);
    const response = await this.#post('facebookPage', `${id}/feed`, { message: safeText });
    return Object.freeze({ remoteId: response?.id ?? null, response });
  }

  // Instagram professional publishing is two-step: create a media
  // container, then publish it. Text-only posts are not an official
  // Instagram surface, so an image URL is required. If the publish step's
  // outcome is uncertain the error carries the container ID so the write
  // journal can record it under the unknown record.
  async postInstagramProfessional(accountId, { caption, imageUrl } = {}) {
    this.#assertWriteEnabled('instagramProfessional');
    const id = metaPathSegment(accountId, 'accountId');
    const safeCaption = requireWriteText(this.#gate, caption, 'caption', 2_200);
    const mediaUrl = required(imageUrl, 'imageUrl', { allowWhitespace: false });
    this.#gate.assertSafeText(mediaUrl);
    // The platform fetches this URL server-side. Resolve DNS and require every
    // address to be public before creating the media container, then send only
    // the canonical URL this parser validated (never the raw input string).
    const parsedImageUrl = await assertPublicImageUrl(
      mediaUrl, this.#dnsLookup ? { lookup: this.#dnsLookup } : {});
    const canonicalMediaUrl = parsedImageUrl.href;
    const container = await this.#post('instagramProfessional', `${id}/media`,
      { image_url: canonicalMediaUrl, caption: safeCaption });
    const containerId = container?.id ?? null;
    if (!containerId) {
      const error = new Error('request failed: Instagram container creation returned no ID');
      error.kind = 'invalid-response';
      throw error;
    }
    try {
      const response = await this.#post('instagramProfessional', `${id}/media_publish`,
        { creation_id: String(containerId) });
      return Object.freeze({ remoteId: response?.id ?? null, containerId, response });
    } catch (error) {
      error.containerId = containerId;
      error.step = 'publish';
      throw error;
    }
  }

  // Threads publishing is likewise container + publish; text posts are an
  // official Threads surface.
  async postThreads(accountId, text) {
    this.#assertWriteEnabled('threads');
    const id = metaPathSegment(accountId, 'accountId');
    const safeText = requireWriteText(this.#gate, text, 'text', 500);
    const container = await this.#post('threads', `${id}/threads`,
      { media_type: 'TEXT', text: safeText });
    const containerId = container?.id ?? null;
    if (!containerId) {
      const error = new Error('request failed: Threads container creation returned no ID');
      error.kind = 'invalid-response';
      throw error;
    }
    try {
      const response = await this.#post('threads', `${id}/threads_publish`,
        { creation_id: String(containerId) });
      return Object.freeze({ remoteId: response?.id ?? null, containerId, response });
    } catch (error) {
      error.containerId = containerId;
      error.step = 'publish';
      throw error;
    }
  }

  // Read-back verification for a published post. Facebook post IDs are
  // "<pageId>_<postId>"; Instagram/Threads media IDs are numeric.
  async verifyMetaPost(surface, postId) {
    const id = required(String(postId ?? ''), 'postId');
    if (!/^[0-9]{1,32}(_[0-9]{1,32})?$/.test(id)) throw new TypeError(`invalid postId: ${id}`);
    const fields = surface === 'facebookPage' ? 'id,message,created_time' : 'id,permalink';
    const response = await this.#get(surface, id, fields);
    return Object.freeze({ found: response?.id === id, remoteId: id, response });
  }

  async getFacebookPage(pageId) {
    return this.#get('facebookPage', metaPathSegment(pageId, 'pageId'), 'id,name,about');
  }

  async getInstagramProfessionalAccount(accountId) {
    return this.#get('instagramProfessional', metaPathSegment(accountId, 'accountId'), 'id,username,media_count');
  }

  async getThreadsProfile(accountId) {
    return this.#get('threads', metaPathSegment(accountId, 'accountId'), 'id,username');
  }

  // Stage-2 reads: page posts, IG business media, and Threads posts.
  async getFacebookPagePosts(pageId, limit = 10) {
    const id = metaPathSegment(pageId, 'pageId');
    const count = boundedCount(limit, 10, 100);
    return this.#get('facebookPage', `${id}/posts`, 'id,message,created_time,permalink_url', { limit: count });
  }

  async getInstagramMedia(accountId, limit = 10) {
    const id = metaPathSegment(accountId, 'accountId');
    const count = boundedCount(limit, 10, 100);
    return this.#get('instagramProfessional', `${id}/media`,
      'id,caption,media_type,permalink,timestamp', { limit: count });
  }

  async getThreadsPosts(accountId, limit = 10) {
    const id = metaPathSegment(accountId, 'accountId');
    const count = boundedCount(limit, 10, 100);
    return this.#get('threads', `${id}/threads`,
      'id,text,permalink,timestamp,media_type', { limit: count });
  }

  // Official long-lived token refresh endpoints. The token stays in memory
  // only. Instagram tokens need to be at least 24h old before refreshing;
  // Threads tokens likewise. Errors surface through the shared safe-error
  // format so the host can tell the user to paste a fresh token.
  async refreshInstagramToken() {
    this.#surfaceHost('instagramProfessional');
    const token = this.#tokenFor('instagramProfessional');
    this.#gate.authorize({ action: 'read' });
    const params = assertPlatformPayload('meta', 'token-refresh', {
      grant_type: 'ig_refresh_token',
      access_token: token,
    });
    const url = new URL('https://graph.instagram.com/refresh_access_token');
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
    let response;
    try {
      response = await guarded(this.#breaker, () => fetchJsonWithMethod(url, {
        fetchImpl: this.#fetchImpl,
        timeoutMs: this.#config.network.timeoutMs,
        maxResponseBytes: this.#config.network.maxResponseBytes,
      }));
    } catch (error) {
      throw safeMetaRefreshFailure(error);
    }
    if (typeof response?.access_token === 'string' && response.access_token.trim() !== '') {
      this.#surfaceTokens.instagramProfessional = response.access_token;
    }
    return Object.freeze({
      refreshed: Boolean(response?.access_token),
      expiresIn: Number(response?.expires_in) || null,
    });
  }

  async refreshThreadsToken() {
    this.#surfaceHost('threads');
    const token = this.#tokenFor('threads');
    this.#gate.authorize({ action: 'read' });
    const params = assertPlatformPayload('meta', 'token-refresh', {
      grant_type: 'th_refresh_token',
      access_token: token,
    });
    const url = new URL('https://graph.threads.net/refresh_access_token');
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
    let response;
    try {
      response = await guarded(this.#breaker, () => fetchJsonWithMethod(url, {
        fetchImpl: this.#fetchImpl,
        timeoutMs: this.#config.network.timeoutMs,
        maxResponseBytes: this.#config.network.maxResponseBytes,
      }));
    } catch (error) {
      throw safeMetaRefreshFailure(error);
    }
    if (typeof response?.access_token === 'string' && response.access_token.trim() !== '') {
      this.#surfaceTokens.threads = response.access_token;
    }
    return Object.freeze({
      refreshed: Boolean(response?.access_token),
      expiresIn: Number(response?.expires_in) || null,
    });
  }

  getPersonalThreadsProfile() {
    throw new Error('unsupported: only Threads accounts authorized for this app are in scope; personal timelines are not supported');
  }

  getPersonalFacebookTimeline() {
    throw new Error('unsupported: personal Facebook timelines are outside this plugin boundary');
  }

  getPersonalInstagramAccount() {
    throw new Error('unsupported: only Instagram Business or Creator accounts are in scope');
  }

  toJSON() { return redactedJson('MetaAdapter'); }
  [Symbol.for('nodejs.util.inspect.custom')]() { return 'MetaAdapter { credentials: [redacted] }'; }
}
