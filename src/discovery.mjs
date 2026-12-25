import { MoodState, SafetyGate, ShareDesire, validateSourceUrl } from './core.mjs';

// Discovery pipeline: read-only fetch (injected sources) -> taste scoring
// -> dedupe -> share-desire threshold. Pure logic with injected sources,
// so it is fully testable without network or credentials. Sources are
// async functions returning candidate items; in production the host wires
// them to the read adapters (YouTube search, X mentions, Meta reads).
//
// Item shape: { platform, id, title, text?, url?, observedAt?, popularity? }
// Scoring: persona interest topic/keyword matches (weighted), recency
// decay, and a small mood adjustment. Avoid-topics from the persona are
// hard-filtered. Seen items (by platform+id and by normalized title) are
// deduped across runs and persisted through snapshot/restore.

const PLATFORMS = new Set(['youtube', 'x', 'facebook', 'instagram', 'threads']);
const MAX_SEEN = 100_000;

function normalizeTitle(title) {
  return title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function requireFinite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
  return value;
}

export class DiscoveryPipeline {
  #sources;
  #interests;
  #avoidTopics;
  #minScore;
  #shareWeight;
  #shareDesire;
  #mood;
  #gate;
  #now;
  #onChange;
  #seen = new Set();

  constructor({
    sources = [],
    persona = null,
    interests = null,
    avoidTopics = null,
    minScore = 0.5,
    shareWeight = 0.25,
    shareDesire = null,
    mood = null,
    safetyGate = new SafetyGate(),
    now = () => new Date(),
    onChange = null,
  } = {}) {
    if (!Array.isArray(sources) || sources.some((source) => typeof source !== 'function')) {
      throw new TypeError('sources must be an array of async functions');
    }
    if (!(safetyGate instanceof SafetyGate)) throw new TypeError('safetyGate is required');
    if (shareDesire !== null && !(shareDesire instanceof ShareDesire)) {
      throw new TypeError('shareDesire must be a ShareDesire');
    }
    if (mood !== null && !(mood instanceof MoodState)) throw new TypeError('mood must be a MoodState');
    if (typeof now !== 'function') throw new TypeError('now must be a function');
    if (onChange !== null && typeof onChange !== 'function') {
      throw new TypeError('onChange must be a function');
    }
    this.#sources = Object.freeze([...sources]);
    const rawInterests = interests ?? persona?.interests ?? [];
    if (!Array.isArray(rawInterests)) throw new TypeError('interests must be an array');
    this.#interests = Object.freeze(rawInterests.map((entry) => {
      const normalized = typeof entry === 'string' ? { topic: entry } : entry;
      if (!normalized || typeof normalized.topic !== 'string' || normalized.topic.trim() === '') {
        throw new TypeError('each interest requires a topic');
      }
      const weight = normalized.weight ?? 1;
      requireFinite(weight, 'interest.weight');
      const keywords = normalized.keywords ?? [];
      if (!Array.isArray(keywords)) throw new TypeError('interest.keywords must be an array');
      return Object.freeze({
        topic: safetyGate.assertSafeText(normalized.topic.trim()),
        weight,
        keywords: Object.freeze(keywords.map((keyword) =>
          safetyGate.assertSafeText(String(keyword).trim()))),
      });
    }));
    const rawAvoid = avoidTopics ?? persona?.boundaries?.avoidTopics ?? [];
    if (!Array.isArray(rawAvoid)) throw new TypeError('avoidTopics must be an array');
    this.#avoidTopics = Object.freeze(rawAvoid.map((topic) =>
      safetyGate.assertSafeText(String(topic).trim()).toLowerCase()));
    this.#minScore = requireFinite(minScore, 'minScore');
    this.#shareWeight = requireFinite(shareWeight, 'shareWeight');
    if (this.#shareWeight < 0) throw new TypeError('shareWeight must be non-negative');
    this.#shareDesire = shareDesire;
    this.#mood = mood;
    this.#gate = safetyGate;
    this.#now = now;
    this.#onChange = onChange;
  }

  get minScore() { return this.#minScore; }
  get seenCount() { return this.#seen.size; }

  #validateItem(raw, now) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new TypeError('discovery item must be an object');
    }
    const platform = String(raw.platform ?? '').trim().toLowerCase();
    if (!PLATFORMS.has(platform)) throw new TypeError(`unsupported discovery platform: ${platform}`);
    const id = String(raw.id ?? '').trim();
    if (id === '') throw new TypeError('discovery item id is required');
    this.#gate.assertSafeText(id);
    if (typeof raw.title !== 'string' || raw.title.trim() === '') {
      throw new TypeError('discovery item title is required');
    }
    const title = this.#gate.assertSafeText(raw.title.trim());
    const text = raw.text === undefined || raw.text === null
      ? '' : this.#gate.assertSafeText(String(raw.text).trim());
    const url = validateSourceUrl(platform, raw.url ?? null);
    let observedAt = now;
    if (raw.observedAt !== undefined && raw.observedAt !== null) {
      observedAt = new Date(raw.observedAt);
      if (Number.isNaN(observedAt.getTime())) {
        throw new TypeError('discovery item observedAt must be a valid date');
      }
    }
    const popularity = raw.popularity === undefined || raw.popularity === null
      ? 0 : requireFinite(raw.popularity, 'discovery item popularity');
    return Object.freeze({
      platform, id, title, text, url,
      observedAt: observedAt.toISOString(), popularity,
    });
  }

  // Deterministic taste score for one validated item. Exported through
  // scoreItem() so hosts and tests can inspect ranking without a run.
  scoreItem(item, now = this.#now()) {
    const haystack = `${item.title}\n${item.text}`.toLowerCase();
    let score = 0;
    const matchedTopics = [];
    for (const interest of this.#interests) {
      const terms = [interest.topic, ...interest.keywords];
      if (terms.some((term) => term !== '' && haystack.includes(term.toLowerCase()))) {
        score += interest.weight;
        matchedTopics.push(interest.topic);
      }
    }
    // Recency: full weight within a day, halving roughly every 3 days.
    const ageMs = Math.max(0, now.getTime() - new Date(item.observedAt).getTime());
    const recency = 0.5 ** (ageMs / (3 * 24 * 60 * 60 * 1000));
    score *= 0.5 + 0.5 * recency;
    if (item.popularity > 0) score += Math.min(0.5, Math.log10(1 + item.popularity) / 10);
    // Mood nudges enthusiasm, never overrides taste: at most +/-10%.
    if (this.#mood) score *= 1 + 0.1 * this.#mood.value;
    return Object.freeze({ score, matchedTopics: Object.freeze(matchedTopics) });
  }

  /**
   * One discovery pass. Fetches every source, validates, hard-filters
   * avoid-topics, dedupes within the batch and against seen history,
   * scores, and keeps items at or above minScore. Kept items are marked
   * seen (so they are not re-surfaced next run) and each one feeds the
   * share-desire accumulator; `shouldShare` reports whether the
   * threshold/cooldown gate is now open. The pipeline itself never posts:
   * the host decides whether to draft a share from the top candidate.
   */
  async run() {
    const now = this.#now();
    if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
      throw new TypeError('now must return a valid Date');
    }
    // One failing source must not sink the whole pass; its error is
    // reported in the result. Only when every source fails does run()
    // reject, since there is nothing to score.
    const settled = await Promise.allSettled(this.#sources.map((source) => source()));
    const sourceErrors = settled
      .filter((entry) => entry.status === 'rejected')
      .map((entry) => String(entry.reason?.message ?? entry.reason).slice(0, 200));
    if (settled.length > 0 && sourceErrors.length === settled.length) {
      throw new Error(`all discovery sources failed: ${sourceErrors.join('; ')}`);
    }
    const batches = settled
      .filter((entry) => entry.status === 'fulfilled')
      .map((entry) => entry.value);
    const batchKeys = new Set();
    const batchTitles = new Set();
    const candidates = [];
    let fetched = 0;
    let duplicates = 0;
    let avoided = 0;
    for (const batch of batches) {
      if (!Array.isArray(batch)) throw new TypeError('discovery source must return an array');
      for (const raw of batch) {
        fetched += 1;
        const item = this.#validateItem(raw, now);
        const haystack = `${item.title}\n${item.text}`.toLowerCase();
        if (this.#avoidTopics.some((topic) => topic !== '' && haystack.includes(topic))) {
          avoided += 1;
          continue;
        }
        const key = `${item.platform}:${item.id}`;
        const titleKey = normalizeTitle(item.title);
        if (this.#seen.has(key) || batchKeys.has(key)
            || (titleKey !== '' && (this.#seen.has(`title:${titleKey}`) || batchTitles.has(titleKey)))) {
          duplicates += 1;
          continue;
        }
        batchKeys.add(key);
        if (titleKey !== '') batchTitles.add(titleKey);
        const { score, matchedTopics } = this.scoreItem(item, now);
        if (score < this.#minScore) continue;
        candidates.push(Object.freeze({ item, score, matchedTopics }));
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    for (const { item } of candidates) {
      this.#seen.add(`${item.platform}:${item.id}`);
      const titleKey = normalizeTitle(item.title);
      if (titleKey !== '') this.#seen.add(`title:${titleKey}`);
      this.#shareDesire?.observe(this.#shareWeight);
    }
    if (candidates.length > 0) this.#onChange?.();
    return Object.freeze({
      candidates: Object.freeze(candidates),
      fetched,
      duplicates,
      avoided,
      sourceErrors: Object.freeze(sourceErrors),
      shouldShare: this.#shareDesire ? this.#shareDesire.canShare(now.getTime()) : false,
      shareScore: this.#shareDesire ? this.#shareDesire.score : null,
    });
  }

  snapshot() {
    return { seen: [...this.#seen] };
  }

  restore(state) {
    if (!state || typeof state !== 'object' || Array.isArray(state)
        || !Array.isArray(state.seen) || state.seen.length > MAX_SEEN) {
      throw new TypeError('discovery state must be an object with a seen array');
    }
    const seen = new Set();
    for (const key of state.seen) {
      if (typeof key !== 'string' || key === '' || key.length > 512) {
        throw new TypeError('discovery seen key is invalid');
      }
      this.#gate.assertSafeText(key);
      seen.add(key);
    }
    this.#seen = seen;
  }
}
