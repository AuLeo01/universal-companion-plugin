import { randomUUID } from 'node:crypto';
import { YOUTUBE_WRITE_UNIT_COST, xWriteCostKey } from './adapters.mjs';
import { assertPublicImageUrl, canonicalPublicImageUrl } from './allowlist.mjs';
import { CircuitOpenError } from './circuit.mjs';
import { validateConfig } from './config.mjs';
import { SafetyGate } from './core.mjs';
import {
  ERROR_SURFACES, classifySafeError, errorCategoryTitle, normalizeErrorCategoryLabel,
  normalizeErrorSurface,
} from './safe-errors.mjs';

// Platform write orchestration: dry-run preview, pending drafts awaiting
// host confirmation, auto dispatch, and the write journal.
//
// Safety model:
// - Writes exist only under explicit host opt-in (config.write.enabled).
//   Once enabled there is no per-action approval wall; the host picks
//   'pending' (confirm each draft) or 'auto' (dispatch on submit) mode.
// - Every outbound text passes the SafetyGate before a record is created.
// - A record is persisted as 'dispatching' before the request is sent.
//   Definite platform answers settle it: success -> 'sent', 4xx rejection
//   -> 'failed'. Uncertain outcomes (timeout, network error, 5xx, bad
//   response body) -> 'unknown'. Unknown records are NEVER auto-retried:
//   re-sending could duplicate a post the platform actually accepted.
//   Only the host resolves an unknown record, after read-back checks.
// - A record still 'dispatching' at restore time means the process died
//   mid-request; it is restored as 'unknown' for the same reason.
// - While a platform circuit breaker is open, auto submits degrade to
//   pending drafts instead of dispatching into a risk signal.

export const WRITE_ACTIONS = Object.freeze({
  x: Object.freeze(['post', 'reply', 'like']),
  youtube: Object.freeze(['comment', 'reply', 'like']),
  facebook: Object.freeze(['post']),
  instagram: Object.freeze(['post']),
  threads: Object.freeze(['post']),
});

// Platform key -> circuit breaker / adapter key.
const PLATFORM_GROUP = Object.freeze({
  x: 'x', youtube: 'youtube', facebook: 'meta', instagram: 'meta', threads: 'meta',
});

const TEXT_LIMITS = Object.freeze({
  'x:post': 280, 'x:reply': 280,
  'youtube:comment': 10_000, 'youtube:reply': 10_000,
  'facebook:post': 63_206, 'instagram:post': 2_200, 'threads:post': 500,
});

const RECORD_STATUSES = new Set(['pending', 'dispatching', 'sent', 'failed', 'unknown', 'discarded']);
const COST_KINDS = new Set(['x-usd', 'youtube-units', 'none']);
const USAGE_SOURCES = new Set(['not-dispatched', 'local-ledger', 'platform-not-reported', 'unknown']);
const MAX_RECORDS = 100_000;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
// Journal records persist only the canonical four error columns. A
// non-enumerable getter keeps the older `.error` read API working without
// adding a fifth serialized field.
function journalRecordView(record, freeze = true) {
  const view = { ...record };
  if (Object.hasOwn(view, 'errorCategory')) {
    Object.defineProperty(view, 'error', {
      enumerable: false,
      get() { return this.errorCategory; },
    });
  }
  return freeze ? Object.freeze(view) : view;
}

// Keep estimate (what we predicted before sending) and actualUsage (what we
// can say after dispatch) separate. Platforms do not report a per-write bill
// back to this host, so a dispatched X/YouTube write is settled against the
// local ledger and explicitly labelled as such; Meta has no local quota
// ledger. Nothing is dispatched => amount 0, never the estimate.
export function actualUsageFor(estimate, { dispatched = false, uncertain = false } = {}) {
  if (!estimate) return null;
  if (!dispatched) {
    return Object.freeze({
      kind: estimate.kind,
      amount: 0,
      source: 'not-dispatched',
      note: 'not dispatched; no usage counted',
    });
  }
  if (estimate.kind === 'none') {
    return Object.freeze({
      kind: 'none',
      amount: 0,
      source: 'platform-not-reported',
      note: 'platform does not report a per-write cost; no local quota ledger',
    });
  }
  return Object.freeze({
    kind: estimate.kind,
    amount: estimate.amount,
    source: uncertain ? 'unknown' : 'local-ledger',
    note: uncertain
      ? 'outcome unknown; local ledger estimate only, platform did not report actual usage'
      : 'local ledger estimate only; platform did not report actual usage',
  });
}

function optionalId(value, name, pattern) {
  if (value === undefined || value === null) return null;
  const id = String(value).trim();
  if (!pattern.test(id)) throw new TypeError(`invalid ${name}: ${id}`);
  return id;
}

// Classify a dispatch error: 'failed' only when the platform definitely
// rejected the request (HTTP 4xx other than 408/429 ambiguity... 429 is a
// definite "not accepted" answer too). Everything else is 'unknown'.
export function classifyWriteError(error) {
  if (error instanceof CircuitOpenError) return 'circuit-open';
  // Host guard refused after an async authorization step, before any HTTP
  // request was sent: keep the draft pending for a later retry.
  if (error?.kind === 'pre-dispatch-hold') return 'pending';
  // Explicitly marked pre-dispatch refusal (quota, budget, SafetyGate,
  // opt-in): nothing was sent, so the failure is definite.
  // A pre-dispatch authorization failure (for example an X OAuth refresh
  // rejected or timed out before the write request was sent) is likewise a
  // definite failed attempt with zero actual usage.
  if (error?.kind === 'local-refusal' || error?.notDispatched === true) return 'failed';
  const status = error?.status;
  if (error?.kind === 'http' && Number.isInteger(status)
      && status >= 400 && status < 500 && status !== 408) {
    return 'failed';
  }
  if (['timeout', 'network', 'invalid-response'].includes(error?.kind)
      || (error?.kind === 'http' && Number.isInteger(status) && status >= 500)
      || (error?.kind === 'http' && status === 408)) {
    return 'unknown';
  }
  // No transport kind: a local pre-dispatch refusal (quota, budget,
  // validation, missing credential). Nothing was sent, so it is definite.
  return 'failed';
}

export class WriteJournal {
  #records = new Map();
  #gate;
  #now;
  #onChange;

  constructor({ safetyGate = new SafetyGate(), now = () => new Date(), onChange = null } = {}) {
    if (!(safetyGate instanceof SafetyGate)) throw new TypeError('safetyGate is required');
    if (typeof now !== 'function') throw new TypeError('now must be a function');
    if (onChange !== null && typeof onChange !== 'function') {
      throw new TypeError('onChange must be a function');
    }
    this.#gate = safetyGate;
    this.#now = now;
    this.#onChange = onChange;
  }

  #nowIso() {
    const value = this.#now();
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
      throw new TypeError('now must return a valid Date');
    }
    return value.toISOString();
  }

  // Creating a record validates like a draft and runs the SafetyGate, so
  // direct journal use cannot persist secret-bearing text either: secrets
  // are refused before any record (or state file) exists.
  #validateCostEstimate(value) {
    if (value === null || value === undefined) return null;
    if (!isPlainObject(value)) throw new TypeError('costEstimate must be an object or null');
    for (const key of Object.keys(value)) {
      if (!['kind', 'amount', 'note'].includes(key)) {
        throw new TypeError(`unknown costEstimate key: ${key}`);
      }
    }
    if (!COST_KINDS.has(value.kind)) throw new TypeError('costEstimate.kind is invalid');
    if (typeof value.amount !== 'number' || !Number.isFinite(value.amount) || value.amount < 0) {
      throw new TypeError('costEstimate.amount must be a non-negative finite number');
    }
    let note = null;
    if (value.note !== null && value.note !== undefined) {
      if (typeof value.note !== 'string') throw new TypeError('costEstimate.note must be a string or null');
      note = this.#gate.assertSafeText(value.note);
    }
    return Object.freeze({ kind: value.kind, amount: value.amount, note });
  }

  #validateActualUsage(value) {
    if (value === null || value === undefined) return null;
    if (!isPlainObject(value)) throw new TypeError('actualUsage must be an object or null');
    for (const key of Object.keys(value)) {
      if (!['kind', 'amount', 'source', 'note'].includes(key)) {
        throw new TypeError(`unknown actualUsage key: ${key}`);
      }
    }
    if (!COST_KINDS.has(value.kind)) throw new TypeError('actualUsage.kind is invalid');
    if (typeof value.amount !== 'number' || !Number.isFinite(value.amount) || value.amount < 0) {
      throw new TypeError('actualUsage.amount must be a non-negative finite number');
    }
    if (!USAGE_SOURCES.has(value.source)) throw new TypeError('actualUsage.source is invalid');
    let note = null;
    if (value.note !== null && value.note !== undefined) {
      if (typeof value.note !== 'string') throw new TypeError('actualUsage.note must be a string or null');
      note = this.#gate.assertSafeText(value.note);
    }
    return Object.freeze({ kind: value.kind, amount: value.amount, source: value.source, note });
  }

  create(draft, { costEstimate = null } = {}) {
    if (!isPlainObject(draft)) throw new TypeError('draft must be an object');
    for (const key of Object.keys(draft)) {
      if (!['platform', 'action', 'text', 'targetId', 'accountId', 'imageUrl', 'stickerId'].includes(key)) {
        throw new TypeError(`unknown draft key: ${key}`);
      }
    }
    if (!Object.hasOwn(WRITE_ACTIONS, draft.platform)
        || !WRITE_ACTIONS[draft.platform].includes(draft.action)) {
      throw new TypeError('draft platform/action is invalid');
    }
    const safe = (value, name) => {
      if (value === null || value === undefined) return null;
      if (typeof value !== 'string') throw new TypeError(`draft.${name} must be a string or null`);
      return this.#gate.assertSafeText(value);
    };
    const text = safe(draft.text, 'text');
    if (draft.action !== 'like' && (text === null || text.trim() === '')) {
      throw new TypeError('draft.text is required');
    }
    const limit = TEXT_LIMITS[`${draft.platform}:${draft.action}`];
    if (text !== null && limit !== undefined && text.length > limit) {
      throw new TypeError(`draft.text exceeds ${limit} characters`);
    }
    let imageUrl = safe(draft.imageUrl, 'imageUrl');
    if (imageUrl !== null) {
      imageUrl = canonicalPublicImageUrl(imageUrl);
    }
    const stickerId = safe(draft.stickerId, 'stickerId');
    if (stickerId !== null) {
      if (stickerId === '') throw new TypeError('draft.stickerId must not be empty');
      if (stickerId.length > 512) throw new TypeError('draft.stickerId is too long');
    }
    const estimate = this.#validateCostEstimate(costEstimate);
    const at = this.#nowIso();
    const record = {
      id: `write-${randomUUID()}`,
      platform: draft.platform,
      action: draft.action,
      text,
      targetId: safe(draft.targetId, 'targetId'),
      accountId: safe(draft.accountId, 'accountId'),
      imageUrl,
      stickerId,
      status: 'pending',
      remoteId: null,
      containerId: null,
      errorCategory: null,
      errorAt: null,
      errorPlatform: null,
      errorSurface: null,
      verification: null,
      costEstimate: estimate,
      actualUsage: actualUsageFor(estimate),
      createdAt: at,
      updatedAt: at,
    };
    this.#records.set(record.id, record);
    this.#onChange?.();
    return journalRecordView(record);
  }

  get(id) {
    const record = this.#records.get(id);
    return record ? journalRecordView(record) : null;
  }

  list({ status = null } = {}) {
    if (status !== null && !RECORD_STATUSES.has(status)) {
      throw new TypeError(`invalid write record status: ${status}`);
    }
    return [...this.#records.values()]
      .filter((record) => status === null || record.status === status)
      .map(journalRecordView);
  }

  get size() { return this.#records.size; }

  // Verification is a fixed-shape read-back result, never free-form host
  // data: only found/remoteId/checkedAt, typed, every string through the
  // SafetyGate. Extra fields are refused so update()/restore() cannot be
  // used to persist secret-bearing payloads into the journal/state file.
  #validateVerification(value) {
    if (value === null || value === undefined) return null;
    if (!isPlainObject(value)) throw new TypeError('verification must be an object or null');
    for (const key of Object.keys(value)) {
      if (!['found', 'remoteId', 'checkedAt'].includes(key)) {
        throw new TypeError(`unknown verification key: ${key}`);
      }
    }
    const verification = {};
    if ('found' in value) {
      if (typeof value.found !== 'boolean') {
        throw new TypeError('verification.found must be a boolean');
      }
      verification.found = value.found;
    }
    if ('remoteId' in value) {
      if (value.remoteId !== null && typeof value.remoteId !== 'string') {
        throw new TypeError('verification.remoteId must be a string or null');
      }
      verification.remoteId = value.remoteId === null
        ? null : this.#gate.assertSafeText(value.remoteId);
    }
    if ('checkedAt' in value) {
      if (typeof value.checkedAt !== 'string'
          || Number.isNaN(new Date(value.checkedAt).getTime())) {
        throw new TypeError('verification.checkedAt must be a valid date string');
      }
      verification.checkedAt = this.#gate.assertSafeText(value.checkedAt);
    }
    return verification;
  }

  // Mutation used by WriteService; every transition persists. Patchable
  // fields and status transitions are whitelisted so direct journal use
  // cannot rewrite a record back into a dispatchable state: unknown never
  // returns to pending, sent/failed/discarded are terminal. Draft fields
  // (platform/action/text/targets) are immutable after creation.
  update(id, patch) {
    const record = this.#records.get(id);
    if (!record) throw new TypeError(`unknown write record: ${id}`);
    if (!isPlainObject(patch)) throw new TypeError('patch must be an object');
    const allowed = ['status', 'remoteId', 'containerId', 'error', 'errorCategory',
      'errorAt', 'errorPlatform', 'errorSurface', 'verification', 'actualUsage'];
    for (const key of Object.keys(patch)) {
      if (!allowed.includes(key)) throw new TypeError(`write record field is not patchable: ${key}`);
    }
    const transitions = {
      pending: ['pending', 'dispatching', 'failed', 'discarded'],
      dispatching: ['pending', 'sent', 'failed', 'unknown'],
      unknown: ['unknown', 'sent', 'failed', 'discarded'],
      sent: ['sent'],
      failed: ['failed'],
      discarded: ['discarded'],
    };
    const nextStatus = patch.status === undefined ? record.status : patch.status;
    if (!transitions[record.status].includes(nextStatus)) {
      throw new Error(
        `blocked: write record cannot move from ${record.status} to ${nextStatus}`);
    }
    const safeNullable = (value, name) => {
      if (value === null || value === undefined) return null;
      if (typeof value !== 'string') throw new TypeError(`${name} must be a string or null`);
      return this.#gate.assertSafeText(value);
    };
    const updatedAt = this.#nowIso();
    const next = { status: nextStatus };
    for (const key of ['remoteId', 'containerId']) {
      if (key in patch) next[key] = safeNullable(patch[key], key);
    }
    if ('error' in patch || 'errorCategory' in patch) {
      const error = normalizeErrorCategoryLabel(
        'errorCategory' in patch ? patch.errorCategory : patch.error);
      next.errorCategory = error;
      if (error === null) {
        next.errorAt = null;
        next.errorPlatform = null;
        next.errorSurface = null;
      } else {
        const errorAt = patch.errorAt === undefined ? updatedAt : patch.errorAt;
        const parsedErrorAt = new Date(errorAt);
        next.errorAt = Number.isNaN(parsedErrorAt.getTime())
          ? updatedAt : parsedErrorAt.toISOString();
        next.errorPlatform = typeof patch.errorPlatform === 'string' && patch.errorPlatform.trim() !== ''
          ? patch.errorPlatform.trim() : record.platform;
        next.errorSurface = normalizeErrorSurface(
          patch.errorSurface, ERROR_SURFACES.windowsill);
      }
    }
    if ('verification' in patch) {
      next.verification = this.#validateVerification(patch.verification);
    }
    if ('actualUsage' in patch) {
      next.actualUsage = this.#validateActualUsage(patch.actualUsage);
    }
    Object.assign(record, next, { updatedAt });
    this.#onChange?.();
    return journalRecordView(record);
  }

  // Edit the human-visible text of a pending draft. Kept separate from
  // update() so platform/action/text stay immutable through the generic
  // transition path; only pending records can be edited.
  editPending(id, patch) {
    const record = this.#records.get(id);
    if (!record) throw new TypeError(`unknown write record: ${id}`);
    if (!isPlainObject(patch)) throw new TypeError('patch must be an object');
    for (const key of Object.keys(patch)) {
      if (key !== 'text') throw new TypeError(`pending draft field is not editable: ${key}`);
    }
    if (record.status !== 'pending') {
      throw new Error(`blocked: write record is ${record.status}, not pending`);
    }
    if (record.action === 'like') throw new TypeError('like drafts do not carry editable text');
    if (typeof patch.text !== 'string' || patch.text.trim() === '') {
      throw new TypeError('draft.text is required');
    }
    const text = this.#gate.assertSafeText(patch.text);
    const limit = TEXT_LIMITS[`${record.platform}:${record.action}`];
    if (limit !== undefined && text.length > limit) {
      throw new TypeError(`draft.text exceeds ${limit} characters`);
    }
    record.text = text;
    record.updatedAt = this.#nowIso();
    this.#onChange?.();
    return journalRecordView(record);
  }

  snapshot() {
    return {
      records: [...this.#records.values()].map((record) => journalRecordView(record, false)),
    };
  }

  restore(state) {
    if (!isPlainObject(state) || !Array.isArray(state.records)
        || state.records.length > MAX_RECORDS) {
      throw new TypeError('write journal state must be an object with a records array');
    }
    const records = new Map();
    const recordKeys = ['id', 'platform', 'action', 'text', 'targetId', 'accountId',
      'imageUrl', 'stickerId', 'status', 'remoteId', 'containerId', 'error', 'errorCategory',
      'errorAt', 'errorPlatform', 'errorSurface', 'verification', 'costEstimate',
      'actualUsage', 'createdAt', 'updatedAt'];
    for (const raw of state.records) {
      if (!isPlainObject(raw) || typeof raw.id !== 'string' || raw.id === ''
          || records.has(raw.id)) {
        throw new TypeError('write record id is invalid or duplicated');
      }
      for (const key of Object.keys(raw)) {
        if (!recordKeys.includes(key)) throw new TypeError(`unknown write record key: ${key}`);
      }
      if (!Object.hasOwn(WRITE_ACTIONS, raw.platform)
          || !WRITE_ACTIONS[raw.platform].includes(raw.action)) {
        throw new TypeError('write record platform/action is invalid');
      }
      if (!RECORD_STATUSES.has(raw.status)) throw new TypeError('write record status is invalid');
      // Restore must not resurrect a settled/uncertain record into a
      // dispatchable state: if this journal already holds the id as
      // unknown/sent/failed/discarded, an incoming pending/dispatching
      // copy is refused (factory loads into a fresh journal, unaffected).
      const existing = this.#records.get(raw.id);
      if (existing && ['unknown', 'sent', 'failed', 'discarded'].includes(existing.status)
          && ['pending', 'dispatching'].includes(raw.status)) {
        throw new Error(
          `blocked: restore cannot move write record from ${existing.status} to ${raw.status}`);
      }
      // Field validation matches create(): typed strings only (no coercion
      // of numbers/objects into persisted text), SafetyGate on every
      // string, text required/limited per action, public https imageUrl.
      const nullableText = (value, name) => {
        if (value === null || value === undefined) return null;
        if (typeof value !== 'string') throw new TypeError(`write record ${name} must be a string or null`);
        return this.#gate.assertSafeText(value);
      };
      const text = nullableText(raw.text, 'text');
      if (raw.action !== 'like' && (text === null || text.trim() === '')) {
        throw new TypeError('write record text is required');
      }
      const limit = TEXT_LIMITS[`${raw.platform}:${raw.action}`];
      if (text !== null && limit !== undefined && text.length > limit) {
        throw new TypeError(`write record text exceeds ${limit} characters`);
      }
      let imageUrl = nullableText(raw.imageUrl, 'imageUrl');
      if (imageUrl !== null) {
        imageUrl = canonicalPublicImageUrl(imageUrl);
      }
      const stickerId = nullableText(raw.stickerId, 'stickerId');
      if (stickerId !== null) {
        if (stickerId === '') throw new TypeError('write record stickerId must not be empty');
        if (stickerId.length > 512) throw new TypeError('write record stickerId is too long');
      }
      const createdAt = new Date(raw.createdAt);
      const updatedAt = new Date(raw.updatedAt);
      if (typeof raw.createdAt !== 'string' || typeof raw.updatedAt !== 'string'
          || Number.isNaN(createdAt.getTime()) || Number.isNaN(updatedAt.getTime())) {
        throw new TypeError('write record timestamps are invalid');
      }
      const costEstimate = this.#validateCostEstimate(raw.costEstimate ?? null);
      let actualUsage = this.#validateActualUsage(raw.actualUsage ?? null);
      if (raw.status === 'dispatching' && costEstimate) {
        actualUsage = actualUsageFor(costEstimate, { dispatched: true, uncertain: true });
      }
      const error = raw.status === 'dispatching'
        ? errorCategoryTitle('other')
        : normalizeErrorCategoryLabel(raw.errorCategory ?? raw.error);
      const rawErrorAt = raw.errorAt === null || raw.errorAt === undefined
        ? updatedAt : new Date(raw.errorAt);
      records.set(raw.id, {
        id: raw.id,
        platform: raw.platform,
        action: raw.action,
        text,
        targetId: nullableText(raw.targetId, 'targetId'),
        accountId: nullableText(raw.accountId, 'accountId'),
        imageUrl,
        stickerId,
        // Died mid-dispatch: outcome uncertain, never auto-resent.
        status: raw.status === 'dispatching' ? 'unknown' : raw.status,
        remoteId: nullableText(raw.remoteId, 'remoteId'),
        containerId: nullableText(raw.containerId, 'containerId'),
        errorCategory: error,
        errorAt: error === null
          ? null
          : (Number.isNaN(rawErrorAt.getTime()) ? updatedAt.toISOString() : rawErrorAt.toISOString()),
        errorPlatform: error === null
          ? null
          : (typeof raw.errorPlatform === 'string' && raw.errorPlatform.trim() !== ''
            ? raw.errorPlatform.trim() : raw.platform),
        errorSurface: error === null
          ? null
          : normalizeErrorSurface(raw.errorSurface, ERROR_SURFACES.windowsill),
        verification: this.#validateVerification(raw.verification),
        costEstimate,
        actualUsage,
        createdAt: createdAt.toISOString(),
        updatedAt: updatedAt.toISOString(),
      });
    }
    this.#records = records;
  }
}

// Read-only view of a journal for hosts: inspection only. All write
// semantics (submit/confirm/discard/resolve) go through WriteService.
export function writeJournalView(journal) {
  if (!(journal instanceof WriteJournal)) {
    throw new TypeError('journal must be a WriteJournal');
  }
  return Object.freeze({
    get: (id) => journal.get(id),
    list: (options) => journal.list(options),
    snapshot: () => journal.snapshot(),
    get size() { return journal.size; },
  });
}

export class WriteService {
  #config;
  #gate;
  #adapters;
  #breakers;
  #journal;
  #now;
  #dnsLookup;
  #beforeDispatch;

  constructor({
    config, safetyGate, adapters = {}, circuitBreakers = {}, journal = null, now = () => new Date(),
    onChange = null, dnsLookup = null, beforeDispatch = null,
  } = {}) {
    if (!config) throw new TypeError('config is required');
    this.#config = validateConfig(config);
    if (!(safetyGate instanceof SafetyGate)) throw new TypeError('safetyGate is required');
    this.#gate = safetyGate;
    this.#adapters = adapters;
    this.#breakers = circuitBreakers;
    this.#now = now;
    this.#journal = journal ?? new WriteJournal({ safetyGate, now, onChange });
    if (!(this.#journal instanceof WriteJournal)) throw new TypeError('journal must be a WriteJournal');
    if (dnsLookup !== null && typeof dnsLookup !== 'function') {
      throw new TypeError('dnsLookup must be a function');
    }
    this.#dnsLookup = dnsLookup;
    if (beforeDispatch !== null && typeof beforeDispatch !== 'function') {
      throw new TypeError('beforeDispatch must be a function');
    }
    this.#beforeDispatch = beforeDispatch;
  }

  get journal() { return writeJournalView(this.#journal); }
  get enabled() { return this.#config.write.enabled; }
  get mode() { return this.#config.write.mode; }

  // Validate and normalize a draft; SafetyGate runs here so no record or
  // preview ever carries unsafe text.
  #validateDraft(draft) {
    if (!isPlainObject(draft)) throw new TypeError('draft must be an object');
    const platform = String(draft.platform ?? '').trim().toLowerCase();
    if (!Object.hasOwn(WRITE_ACTIONS, platform)) {
      throw new TypeError(`unsupported write platform: ${platform}`);
    }
    const action = String(draft.action ?? '').trim().toLowerCase();
    if (!WRITE_ACTIONS[platform].includes(action)) {
      throw new TypeError(`unsupported write action for ${platform}: ${action}`);
    }
    const needsText = action !== 'like';
    let text = null;
    if (needsText) {
      if (typeof draft.text !== 'string' || draft.text.trim() === '') {
        throw new TypeError('draft.text is required');
      }
      text = draft.text.trim();
      const limit = TEXT_LIMITS[`${platform}:${action}`];
      if (text.length > limit) throw new TypeError(`draft.text exceeds ${limit} characters`);
      this.#gate.assertSafeText(text);
    } else if (draft.text !== undefined && draft.text !== null && draft.text !== '') {
      throw new TypeError(`draft.text is not used for ${platform} like`);
    }
    const numeric = /^[0-9]{1,32}$/;
    const targetId = optionalId(draft.targetId, 'targetId',
      platform === 'youtube' ? /^[A-Za-z0-9_-]{1,128}$/ : numeric);
    const accountId = optionalId(draft.accountId, 'accountId', numeric);
    let imageUrl = null;
    if (draft.imageUrl !== undefined && draft.imageUrl !== null) {
      imageUrl = canonicalPublicImageUrl(String(draft.imageUrl).trim());
      this.#gate.assertSafeText(imageUrl);
    }
    let stickerId = null;
    if (draft.stickerId !== undefined && draft.stickerId !== null) {
      if (typeof draft.stickerId !== 'string') {
        throw new TypeError('draft.stickerId must be a string or null');
      }
      stickerId = this.#gate.assertSafeText(draft.stickerId);
      if (stickerId === '') throw new TypeError('draft.stickerId must not be empty');
      if (stickerId.length > 512) throw new TypeError('draft.stickerId is too long');
    }
    // Per-action required fields, checked before any record exists.
    if (platform === 'x' && action !== 'post' && !targetId) {
      throw new TypeError(`draft.targetId is required for x ${action}`);
    }
    if (platform === 'youtube' && !targetId) {
      throw new TypeError(`draft.targetId is required for youtube ${action}`);
    }
    if (['facebook', 'instagram', 'threads'].includes(platform) && !accountId) {
      throw new TypeError(`draft.accountId is required for ${platform} post`);
    }
    if (platform === 'instagram' && !imageUrl) {
      throw new TypeError('draft.imageUrl is required for instagram post (no text-only surface)');
    }
    return Object.freeze({ platform, action, text, targetId, accountId, imageUrl, stickerId });
  }

  #estimate(draft) {
    if (draft.platform === 'x') {
      const costKey = xWriteCostKey(draft.action, draft.text ?? '');
      return Object.freeze({
        kind: 'x-usd', amount: this.#config.x.writeCostsUsd[costKey],
        note: 'estimated cost charged to the X daily budget; not measured',
      });
    }
    if (draft.platform === 'youtube') {
      return Object.freeze({
        kind: 'youtube-units', amount: YOUTUBE_WRITE_UNIT_COST[draft.action],
        note: 'official quota-table estimate; not measured',
      });
    }
    return Object.freeze({ kind: 'none', amount: 0, note: 'Meta writes have no local quota ledger' });
  }

  #breakerFor(platform) {
    return this.#breakers[PLATFORM_GROUP[platform]] ?? null;
  }

  #adapterFor(platform) {
    const adapter = this.#adapters[PLATFORM_GROUP[platform]] ?? null;
    if (!adapter) throw new Error(`blocked: ${platform} adapter is not configured`);
    return adapter;
  }

  // Dry-run preview: validates and prices the draft, dispatches nothing,
  // creates no journal record. Allowed before opt-in so hosts can show
  // exactly what enabling writes would send. This is synchronous and only
  // runs local format/safety checks (including canonical image URL syntax);
  // the DNS resolution of an image host happens asynchronously in submit()
  // and confirm(), so a preview may still be rejected later. dnsChecked is
  // therefore always false here.
  preview(draft) {
    const validated = this.#validateDraft(draft);
    const breaker = this.#breakerFor(validated.platform);
    return Object.freeze({
      dryRun: true,
      draft: validated,
      estimate: this.#estimate(validated),
      writeEnabled: this.enabled,
      mode: this.mode,
      circuitState: breaker ? breaker.state : null,
      wouldDispatch: this.enabled && (!breaker || breaker.state !== 'open'),
      dnsChecked: false,
    });
  }

  #assertEnabled() {
    if (!this.enabled) {
      throw new Error('blocked: writes are disabled (host write opt-in required)');
    }
  }

  async #assertImageUrl(imageUrl) {
    if (!imageUrl) return;
    await assertPublicImageUrl(imageUrl, this.#dnsLookup ? { lookup: this.#dnsLookup } : {});
  }

  /**
   * Submit a draft. Mode defaults to config.write.mode; a host may pass
   * mode 'pending' or 'auto' per call, or dryRun: true for a preview.
   * Pending returns the journal record awaiting confirm(). Auto dispatches
   * immediately (degrading to pending while the breaker is open).
   */
  async submit(draft, { mode = null, dryRun = false } = {}) {
    if (dryRun) return this.preview(draft);
    this.#assertEnabled();
    const effectiveMode = mode ?? this.mode;
    if (!['pending', 'auto'].includes(effectiveMode)) {
      throw new TypeError("mode must be 'pending' or 'auto'");
    }
    const validated = this.#validateDraft(draft);
    this.#adapterFor(validated.platform);
    await this.#assertImageUrl(validated.imageUrl);
    const record = this.#journal.create(validated, { costEstimate: this.#estimate(validated) });
    if (effectiveMode === 'pending') return record;
    const breaker = this.#breakerFor(validated.platform);
    if (breaker && breaker.state === 'open') {
      return this.#journal.update(record.id, {
        error: errorCategoryTitle('other'),
      });
    }
    return this.#dispatch(record.id);
  }

  // Host confirmation of a pending draft. Unknown/sent/failed records
  // cannot be (re)dispatched through here — that is the no-duplicate rule.
  async confirm(id) {
    this.#assertEnabled();
    const record = this.#journal.get(id);
    if (!record) throw new TypeError(`unknown write record: ${id}`);
    if (record.status === 'unknown') {
      throw new Error('blocked: unknown write outcome must be resolved by the host, never auto-resent');
    }
    if (record.status !== 'pending') {
      throw new Error(`blocked: write record is ${record.status}, not pending`);
    }
    return this.#dispatch(id);
  }

  discard(id) {
    const record = this.#journal.get(id);
    if (!record) throw new TypeError(`unknown write record: ${id}`);
    if (!['pending', 'unknown'].includes(record.status)) {
      throw new Error(`blocked: write record is ${record.status}, cannot discard`);
    }
    return this.#journal.update(id, { status: 'discarded', error: null });
  }

  edit(id, { text } = {}) {
    return this.#journal.editPending(id, { text });
  }

  // Host disposition of an unknown record after manual/read-back checks.
  // This never re-sends; it only records what the host determined.
  resolveUnknown(id, { resolution, remoteId = null } = {}) {
    const record = this.#journal.get(id);
    if (!record) throw new TypeError(`unknown write record: ${id}`);
    if (record.status !== 'unknown') {
      throw new Error(`blocked: write record is ${record.status}, not unknown`);
    }
    if (!['sent', 'failed', 'discarded'].includes(resolution)) {
      throw new TypeError("resolution must be 'sent', 'failed', or 'discarded'");
    }
    const safeRemoteId = remoteId === null ? record.remoteId
      : this.#gate.assertSafeText(String(remoteId).trim());
    return this.#journal.update(id, {
      status: resolution, remoteId: safeRemoteId, error: null,
    });
  }

  async #dispatch(id) {
    const record = this.#journal.get(id);
    const adapter = this.#adapterFor(record.platform);
    // Resolve the image host again immediately before dispatch so a hostname
    // that changed to a private address after submit is refused without ever
    // entering the uncertain 'dispatching' state.
    try {
      await this.#assertImageUrl(record.imageUrl);
    } catch (error) {
      return this.#journal.update(id, {
        status: 'failed',
        error: errorCategoryTitle(classifySafeError(error)),
        actualUsage: actualUsageFor(record.costEstimate),
      });
    }
    // The host can refuse dispatch after the asynchronous image-URL check
    // (for example when the companion fell asleep meanwhile). A refusal is
    // a pre-dispatch hold: the record stays pending and nothing is sent.
    if (this.#beforeDispatch) {
      try {
        const allowed = await this.#beforeDispatch(record);
        if (allowed === false) {
          return this.#journal.update(id, {
            status: 'pending',
            error: errorCategoryTitle('other'),
            actualUsage: actualUsageFor(record.costEstimate),
          });
        }
      } catch (error) {
        return this.#journal.update(id, {
          status: 'pending',
          error: errorCategoryTitle(classifySafeError(error)),
          actualUsage: actualUsageFor(record.costEstimate),
        });
      }
    }
    // Persist 'dispatching' before sending: a crash from here on restores
    // as 'unknown', not as a resendable pending draft.
    this.#journal.update(id, { status: 'dispatching', error: null });
    try {
      const result = await this.#callAdapter(adapter, record);
      return this.#journal.update(id, {
        status: 'sent',
        remoteId: result?.remoteId ?? null,
        containerId: result?.containerId ?? record.containerId,
        error: null,
        actualUsage: actualUsageFor(record.costEstimate, { dispatched: true }),
      });
    } catch (error) {
      const classification = classifyWriteError(error);
      const message = errorCategoryTitle(classifySafeError(error));
      if (classification === 'circuit-open' || classification === 'pending') {
        // Breaker opened between submit and dispatch, or a host guard
        // refused after an async step: hold as pending, nothing was sent.
        return this.#journal.update(id, {
          status: 'pending',
          containerId: error?.containerId ?? record.containerId,
          error: message,
          actualUsage: actualUsageFor(record.costEstimate),
        });
      }
      const dispatched = error?.notDispatched !== true
        && (['http', 'timeout', 'network', 'invalid-response'].includes(error?.kind)
          || classification === 'unknown');
      return this.#journal.update(id, {
        status: classification,
        containerId: error?.containerId ?? record.containerId,
        error: message,
        actualUsage: actualUsageFor(record.costEstimate, {
          dispatched,
          uncertain: classification === 'unknown',
        }),
      });
    }
  }

  #callAdapter(adapter, record) {
    const { platform, action, text, targetId, accountId, imageUrl } = record;
    if (platform === 'x') {
      if (action === 'post') return adapter.postTweet(text);
      if (action === 'reply') return adapter.replyTweet(text, targetId);
      return adapter.likeTweet(targetId);
    }
    if (platform === 'youtube') {
      if (action === 'comment') return adapter.commentOnVideo(targetId, text);
      if (action === 'reply') return adapter.replyToComment(targetId, text);
      return adapter.likeVideo(targetId);
    }
    if (platform === 'facebook') return adapter.postFacebookPage(accountId, text);
    if (platform === 'instagram') {
      return adapter.postInstagramProfessional(accountId, { caption: text, imageUrl });
    }
    return adapter.postThreads(accountId, text);
  }

  /**
   * Read-back verification for a sent (or unknown, when the host supplies
   * a candidate remoteId) record. Verification only records what the
   * platform reports; it never changes status or re-sends by itself.
   */
  async verify(id, { remoteId = null } = {}) {
    const record = this.#journal.get(id);
    if (!record) throw new TypeError(`unknown write record: ${id}`);
    const candidate = remoteId ?? record.remoteId;
    if (!candidate) {
      throw new Error('blocked: no remoteId to verify; supply one for unknown records');
    }
    const adapter = this.#adapterFor(record.platform);
    let result;
    if (record.platform === 'x') {
      result = await adapter.verifyTweet(candidate);
    } else if (record.platform === 'youtube') {
      result = record.action === 'like'
        ? await adapter.verifyVideoRating(candidate)
        : await adapter.verifyComment(candidate);
    } else {
      const surface = { facebook: 'facebookPage', instagram: 'instagramProfessional', threads: 'threads' }[record.platform];
      result = await adapter.verifyMetaPost(surface, candidate);
    }
    const verification = {
      found: result.found === true,
      remoteId: candidate,
      checkedAt: this.#now().toISOString(),
    };
    this.#journal.update(id, { verification });
    return Object.freeze({ record: this.#journal.get(id), verification: Object.freeze(verification) });
  }

  list(options) { return this.#journal.list(options); }
  get(id) { return this.#journal.get(id); }
}
