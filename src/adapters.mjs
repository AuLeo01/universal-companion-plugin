import { createHash } from 'node:crypto';
import { fetchJsonWithMethod } from './allowlist.mjs';
import { validateConfig } from './config.mjs';
import { SafetyGate } from './core.mjs';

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

export class YouTubeAdapter {
  #apiKey;
  #fetchImpl;
  #config;
  #gate;
  #now;
  #ledger;
  #quotaStore;
  #fingerprint;

  constructor({ apiKey, fetchImpl = globalThis.fetch, config, safetyGate, now = () => new Date(), quotaStore = null } = {}) {
    this.#config = requireConfig(config);
    if (!this.#config.youtube.enabled) throw new Error('blocked: YouTube adapter is disabled by config');
    this.#gate = requireGate(safetyGate);
    this.#apiKey = required(apiKey, 'apiKey');
    this.#fetchImpl = requireFetch(fetchImpl);
    this.#now = requireNow(now);
    if (quotaStore !== null
        && (typeof quotaStore.youtubeSpend !== 'function'
          || typeof quotaStore.youtubeSnapshot !== 'function')) {
      throw new TypeError('quotaStore must provide youtubeSpend and youtubeSnapshot');
    }
    this.#quotaStore = quotaStore;
    this.#fingerprint = credentialFingerprint('youtube', this.#apiKey);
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
      throw new Error(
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
      throw new Error('blocked: YouTube daily unit limit');
    }
    if (this.#ledger.searchCallsUsed + searchCalls > this.#config.youtube.dailySearchLimit) {
      throw new Error('blocked: YouTube daily search limit');
    }
    this.#ledger.unitsUsed += units;
    this.#ledger.searchCallsUsed += searchCalls;
  }

  async #get(path, params, quota) {
    this.#gate.authorize({ action: 'read' });
    this.#spend(quota);
    const url = new URL(`https://www.googleapis.com/youtube/v3/${path}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
    url.searchParams.set('key', this.#apiKey);
    return fetchJsonWithMethod(url, {
      fetchImpl: this.#fetchImpl,
      timeoutMs: this.#config.network.timeoutMs,
      maxResponseBytes: this.#config.network.maxResponseBytes,
    });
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

  downloadCaptions() {
    throw new Error('unsupported: this read-only MVP does not download captions for videos the user cannot edit');
  }

  toJSON() { return redactedJson('YouTubeAdapter'); }
  [Symbol.for('nodejs.util.inspect.custom')]() { return 'YouTubeAdapter { credentials: [redacted] }'; }
}

export const X_READ_COST_USD = Object.freeze({ owned: 0.001, post: 0.005, user: 0.01, dm: 0.01 });
const X_READ_COST_MICRO_USD = Object.freeze({ owned: 1_000, post: 5_000, user: 10_000, dm: 10_000 });

export class XAdapter {
  #bearerToken;
  #fetchImpl;
  #config;
  #gate;
  #now;
  #ledger;
  #quotaStore;
  #fingerprint = null;
  #verifiedOwnUserId = null;
  #identityMismatch = false;

  constructor({ bearerToken, fetchImpl = globalThis.fetch, config, safetyGate, now = () => new Date(), quotaStore = null } = {}) {
    this.#config = requireConfig(config);
    this.#gate = requireGate(safetyGate);
    this.#bearerToken = bearerToken ? required(bearerToken, 'bearerToken') : null;
    if (this.#config.x.enabled && !this.#bearerToken) {
      throw new TypeError('bearerToken is required when X is enabled');
    }
    this.#fetchImpl = requireFetch(fetchImpl);
    this.#now = requireNow(now);
    if (quotaStore !== null
        && (typeof quotaStore.xReserve !== 'function'
          || typeof quotaStore.xSettle !== 'function'
          || typeof quotaStore.xSnapshot !== 'function')) {
      throw new TypeError('quotaStore must provide xReserve, xSettle, and xSnapshot');
    }
    this.#quotaStore = quotaStore;
    if (this.#bearerToken) {
      this.#fingerprint = credentialFingerprint('x', this.#bearerToken);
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
    if (!this.#config.x.enabled) throw new Error('blocked: X adapter is disabled by default');
    if (!this.#bearerToken) throw new TypeError('bearerToken is required when X is enabled');
    if (this.#config.x.dailyBudgetUsd <= 0) throw new Error('blocked: X daily budget must be explicitly set');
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
      };
    }
    const latest = this.#latestDateKey();
    if (latest !== null && dateKey < latest) {
      throw new Error(
        `blocked: X quota date regression (${dateKey} < ${latest})`);
    }
    this.#ledger.latestDateKey = dateKey;
    const day = this.#day(dateKey);
    const budgetMicroUsd = Math.floor(this.#config.x.dailyBudgetUsd * 1_000_000);
    if (day.spentMicroUsd + day.reservedMicroUsd + estimatedCostMicroUsd > budgetMicroUsd) {
      throw new Error('blocked: X daily budget would be exceeded');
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
    };
  }

  async #get(path, estimatedCostMicroUsd) {
    this.#gate.authorize({ action: 'read' });
    const reservation = this.#reserve(estimatedCostMicroUsd);
    try {
      return await fetchJsonWithMethod(`https://api.x.com/2/${path}`, {
        fetchImpl: this.#fetchImpl,
        headers: { authorization: `Bearer ${this.#bearerToken}` },
        timeoutMs: this.#config.network.timeoutMs,
        maxResponseBytes: this.#config.network.maxResponseBytes,
      });
    } finally {
      reservation.settle();
    }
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
  #fetchImpl;
  #config;
  #gate;

  constructor({ accessToken, fetchImpl = globalThis.fetch, config, safetyGate } = {}) {
    this.#config = requireConfig(config);
    this.#gate = requireGate(safetyGate);
    this.#accessToken = required(accessToken, 'accessToken');
    this.#fetchImpl = requireFetch(fetchImpl);
  }

  get graphVersion() { return this.#config.meta.graphVersion; }

  async #get(surface, pathSegment, fields) {
    const host = Object.hasOwn(META_HOSTS, surface) ? META_HOSTS[surface] : undefined;
    if (!host) throw new TypeError(`unsupported Meta surface: ${surface}`);
    if (!this.#config.meta[surface]) throw new Error(`blocked: Meta surface disabled by config: ${surface}`);
    this.#gate.authorize({ action: 'read' });
    const version = this.#config.meta.graphVersion;
    const url = new URL(`https://${host}/${encodeURIComponent(version)}/${pathSegment}`);
    url.searchParams.set('fields', fields);
    return fetchJsonWithMethod(url, {
      fetchImpl: this.#fetchImpl,
      headers: { authorization: `Bearer ${this.#accessToken}` },
      timeoutMs: this.#config.network.timeoutMs,
      maxResponseBytes: this.#config.network.maxResponseBytes,
    });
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

  getPersonalFacebookTimeline() {
    throw new Error('unsupported: personal Facebook timelines are outside this MVP boundary');
  }

  getPersonalInstagramAccount() {
    throw new Error('unsupported: only Instagram Business or Creator accounts are in scope');
  }

  toJSON() { return redactedJson('MetaAdapter'); }
  [Symbol.for('nodejs.util.inspect.custom')]() { return 'MetaAdapter { credentials: [redacted] }'; }
}
