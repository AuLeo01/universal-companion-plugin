// Life events: language-neutral `life-event/1` records of what Duoer
// experienced, how she felt about it, and what is still unfinished.
// Summaries only — never platform full text, chat transcripts, crisis
// wording, private messages, or credentials.

import { randomUUID } from 'node:crypto';

export const LIFE_EVENT_SCHEMA = 'life-event/1';
export const LIFE_EVENT_KINDS = Object.freeze([
  'content_seen', 'chat', 'diary', 'share', 'appointment', 'system',
]);
export const LIFE_EVENT_PLATFORMS = Object.freeze(['youtube', 'x', 'meta', 'local', 'trial']);
export const LIFE_EVENT_STANCES = Object.freeze([
  'curious', 'happy', 'moved', 'worried', 'bored', 'neutral',
]);
export const LIFE_EVENT_THREAD_STATES = Object.freeze(['open', 'resolved', 'dropped']);
export const LIFE_EVENT_VISIBILITIES = Object.freeze(['private', 'shareable']);
export const TRIAL_EVENT_CAP = 750;
export const MODEL_EVENT_CAP = 1000;

const FIELDS = new Set([
  'schema', 'id', 'profile_id', 'occurred_at', 'kind', 'source', 'summary',
  'appraisal', 'mood_delta', 'open_thread', 'thread_state', 'visibility',
]);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}
function text(value, name, max) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${name} must be non-empty text`);
  }
  const trimmed = value.trim();
  if ([...trimmed].length > max) throw new TypeError(`${name} is too long`);
  return trimmed;
}
function iso(value, name) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new TypeError(`${name} must be a valid time`);
  return date.toISOString();
}

export function validateLifeEvent(raw, { strictNested = false } = {}) {
  if (!isPlainObject(raw)) throw new TypeError('life event must be an object');
  for (const key of Object.keys(raw)) {
    if (!FIELDS.has(key)) throw new TypeError(`unknown life event field: ${key}`);
  }
  if (raw.schema !== LIFE_EVENT_SCHEMA) throw new TypeError('life event schema must be life-event/1');
  if (!LIFE_EVENT_KINDS.includes(raw.kind)) throw new TypeError('life event kind is invalid');
  if (strictNested && isPlainObject(raw.source)) {
    for (const key of Object.keys(raw.source)) if (!['platform', 'ref'].includes(key)) throw new TypeError(`unknown life event source field: ${key}`);
  }
  if (strictNested && isPlainObject(raw.appraisal)) {
    for (const key of Object.keys(raw.appraisal)) if (!['stance', 'reason'].includes(key)) throw new TypeError(`unknown life event appraisal field: ${key}`);
  }
  if (!isPlainObject(raw.source) || !LIFE_EVENT_PLATFORMS.includes(raw.source.platform)) {
    throw new TypeError('life event source.platform is invalid');
  }
  const ref = raw.source.ref ?? null;
  if (ref !== null && (typeof ref !== 'string' || ref.trim() === '' || ref.length > 200)) {
    throw new TypeError('life event source.ref is invalid');
  }
  if (!isPlainObject(raw.appraisal) || !LIFE_EVENT_STANCES.includes(raw.appraisal.stance)) {
    throw new TypeError('life event appraisal.stance is invalid');
  }
  if (typeof raw.mood_delta !== 'number' || !Number.isFinite(raw.mood_delta)
      || raw.mood_delta < -0.3 || raw.mood_delta > 0.3) {
    throw new TypeError('life event mood_delta must be between -0.3 and 0.3');
  }
  const openThread = raw.open_thread ?? null;
  if (!LIFE_EVENT_THREAD_STATES.includes(raw.thread_state)) {
    throw new TypeError('life event thread_state is invalid');
  }
  if (openThread === null && raw.thread_state !== 'resolved') {
    throw new TypeError('life event without open_thread must be resolved');
  }
  if (!LIFE_EVENT_VISIBILITIES.includes(raw.visibility)) {
    throw new TypeError('life event visibility is invalid');
  }
  return Object.freeze({
    schema: LIFE_EVENT_SCHEMA,
    id: text(raw.id, 'life event id', 100),
    profile_id: text(raw.profile_id, 'life event profile_id', 100),
    occurred_at: iso(raw.occurred_at, 'life event occurred_at'),
    kind: raw.kind,
    source: Object.freeze({ platform: raw.source.platform, ref }),
    summary: text(raw.summary, 'life event summary', 120),
    appraisal: Object.freeze({
      stance: raw.appraisal.stance,
      reason: text(raw.appraisal.reason, 'life event appraisal.reason', 80),
    }),
    mood_delta: raw.mood_delta,
    open_thread: openThread === null ? null : text(openThread, 'life event open_thread', 80),
    thread_state: raw.thread_state,
    visibility: raw.visibility,
  });
}

// Reading stored events is forgiving about unknown fields (future schema
// additions) but still drops anything that fails validation.
export function normalizeStoredLifeEvents(raw, profileId) {
  if (!Array.isArray(raw)) return [];
  const events = [];
  for (const entry of raw) {
    if (!isPlainObject(entry)) continue;
    const picked = {};
    for (const key of FIELDS) if (key in entry) picked[key] = entry[key];
    try {
      const event = validateLifeEvent(picked);
      if (profileId == null || event.profile_id === profileId) events.push(event);
    } catch { /* drop malformed stored event */ }
  }
  return events;
}

export function defaultAppraisal(hasModel) {
  return hasModel
    ? { stance: 'neutral', reason: '先記下來，慢慢想。' }
    : { stance: 'neutral', reason: '還沒接模型，先記下來。' };
}

export class LifeEventBook {
  #events;
  #profileId;
  #capExpanded;

  constructor({ profileId, events = [], capExpanded = false } = {}) {
    if (typeof profileId !== 'string' || profileId.trim() === '') {
      throw new TypeError('profileId is required');
    }
    this.#profileId = profileId;
    this.#events = normalizeStoredLifeEvents(events, profileId);
    this.#capExpanded = capExpanded === true;
  }

  get profileId() { return this.#profileId; }
  get capExpanded() { return this.#capExpanded; }
  get size() { return this.#events.length; }
  cap(hasModel) {
    return (hasModel || this.#capExpanded) ? MODEL_EVENT_CAP : TRIAL_EVENT_CAP;
  }

  // Connecting a real model permanently expands the cap; going back to
  // trial never shrinks it or deletes existing events.
  noteModelConnected() { this.#capExpanded = true; }

  add(input, { hasModel = false, now = new Date() } = {}) {
    if (isPlainObject(input?.source)) {
      for (const key of Object.keys(input.source)) if (!['platform', 'ref'].includes(key)) throw new TypeError(`unknown life event source field: ${key}`);
    }
    if (isPlainObject(input?.appraisal)) {
      for (const key of Object.keys(input.appraisal)) if (!['stance', 'reason'].includes(key)) throw new TypeError(`unknown life event appraisal field: ${key}`);
    }
    if (input?.id !== undefined && this.#events.some((event) => event.id === input.id)) {
      throw new TypeError('duplicate life event id');
    }
    if (hasModel) this.noteModelConnected();
    const occurredAt = iso(input?.occurred_at ?? now, 'life event occurred_at');
    const platform = input?.source?.platform ?? 'local';
    const ref = input?.source?.ref ?? null;
    if (ref !== null) {
      const existing = this.#events.find(
        (event) => event.kind === input?.kind && event.source.platform === platform && event.source.ref === ref,
      );
      if (existing) {
        const updated = validateLifeEvent({ ...existing, occurred_at: occurredAt });
        this.#events = this.#events.map((event) => (event.id === existing.id ? updated : event));
        return updated;
      }
    }
    const event = validateLifeEvent({
      schema: LIFE_EVENT_SCHEMA,
      id: input?.id ?? `evt-${randomUUID()}`,
      profile_id: this.#profileId,
      occurred_at: occurredAt,
      kind: input?.kind,
      source: { platform, ref },
      summary: input?.summary,
      appraisal: input?.appraisal ?? defaultAppraisal(hasModel),
      mood_delta: input?.mood_delta ?? 0,
      open_thread: input?.open_thread ?? null,
      thread_state: input?.open_thread ? (input?.thread_state ?? 'open') : 'resolved',
      visibility: input?.visibility ?? 'private',
    });
    this.#events.push(event);
    this.#trim(hasModel);
    return event;
  }

  #trim(hasModel) {
    const cap = this.cap(hasModel);
    while (this.#events.length > cap) {
      let index = -1;
      for (let i = 0; i < this.#events.length; i += 1) {
        if (this.#events[i].thread_state === 'open') continue;
        if (index === -1 || this.#events[i].occurred_at < this.#events[index].occurred_at) index = i;
      }
      if (index === -1) break; // open threads are never deleted for the cap
      this.#events.splice(index, 1);
    }
  }

  recent(limit = 5) {
    return [...this.#events]
      .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))
      .slice(0, limit);
  }

  openThreads(limit = 3) {
    return this.#events
      .filter((event) => event.thread_state === 'open' && event.open_thread)
      .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at))
      .slice(0, limit);
  }

  // Fill in appraisal fields after the fact (for example once a content
  // score is known). Identity, source, and visibility never change here.
  updateAppraisal(kind, platform, ref, patch) {
    if (ref === null || ref === undefined) return null;
    const event = this.#events.find(
      (entry) => entry.kind === kind && entry.source.platform === platform && entry.source.ref === ref,
    );
    if (!event || !patch) return null;
    const updated = validateLifeEvent({
      ...event,
      appraisal: patch.appraisal ?? event.appraisal,
      mood_delta: patch.mood_delta ?? event.mood_delta,
      open_thread: patch.open_thread ?? event.open_thread,
      thread_state: (patch.open_thread ?? event.open_thread)
        ? (event.open_thread ? event.thread_state : 'open')
        : 'resolved',
    });
    this.#events = this.#events.map((entry) => (entry.id === event.id ? updated : entry));
    return updated;
  }

  setThreadState(id, state) {
    if (!['resolved', 'dropped'].includes(state)) {
      throw new TypeError('thread state must be resolved or dropped');
    }
    const event = this.#events.find((entry) => entry.id === id);
    if (!event) return null;
    const updated = validateLifeEvent({ ...event, thread_state: state });
    this.#events = this.#events.map((entry) => (entry.id === id ? updated : entry));
    return updated;
  }

  snapshot() {
    return {
      events: this.#events.map((event) => ({
        ...event, source: { ...event.source }, appraisal: { ...event.appraisal },
      })),
      capExpanded: this.#capExpanded,
    };
  }
}
