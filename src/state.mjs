import { createHash, randomUUID } from 'node:crypto';
import {
  chmodSync, closeSync, existsSync, fsyncSync, linkSync, lstatSync, mkdirSync,
  openSync, readFileSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { Schedule } from './core.mjs';
import { addLocalDays, getZonedParts, minuteOfDay, zonedTimeToDate } from './time.mjs';

// Core state integration: on-disk state, cross-process quota ledgers, and a
// schedule host. The core factory depends on this module directly so the core
// entry's import graph does not pass through the compatibility `host.mjs`
// re-export or any host-only module. Everything here is synchronous on purpose: state and
// quota files are small, and a synchronous critical section keeps the
// adapters' existing spend/reserve semantics intact across processes.
// Credentials are never written to disk; quota ledgers are keyed only by
// SHA-256 credential fingerprints computed by the adapters.


// Pre-dispatch quota refusal: nothing was sent, so write callers classify
// this as a definite 'failed', never 'unknown'.
function localRefusal(message) {
  const error = new Error(message);
  error.kind = 'local-refusal';
  return error;
}

export const STATE_SCHEMA_VERSION = 1;
export const QUOTA_SCHEMA_VERSION = 1;
const MAX_STATE_BYTES = 64 * 1024 * 1024;
const RESERVATION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export class StateCorruptionError extends Error {
  constructor(message, path) {
    super(message);
    this.name = 'StateCorruptionError';
    this.path = path;
  }
}

function requireDirectory(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError('state directory must be a non-empty string');
  }
  return resolve(value);
}

function ensurePrivateDirectory(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stat = lstatSync(directory);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new Error(`blocked: state directory is not a real directory: ${directory}`);
  }
  // Tighten permissions even if the directory already existed wider.
  try { chmodSync(directory, 0o700); } catch { /* best effort on exotic filesystems */ }
}

function checksumOf(payload) {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function encodeEnvelope(kind, schemaVersion, payload, now) {
  return JSON.stringify({
    kind,
    schemaVersion,
    savedAt: now.toISOString(),
    checksum: checksumOf(payload),
    payload,
  }, null, 2) + '\n';
}

function decodeEnvelope(text, { kind, schemaVersion, path }) {
  let envelope;
  try {
    envelope = JSON.parse(text);
  } catch {
    throw new StateCorruptionError(`state file is not valid JSON: ${path}`, path);
  }
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)
      || envelope.kind !== kind
      || !Object.hasOwn(envelope, 'payload')
      // Payload must be a plain object: null/number/string/array payloads
      // are corruption, never "no state" (load() reserves null for ENOENT).
      || !envelope.payload || typeof envelope.payload !== 'object'
      || Array.isArray(envelope.payload)
      || typeof envelope.checksum !== 'string') {
    throw new StateCorruptionError(`state file envelope is malformed: ${path}`, path);
  }
  if (envelope.schemaVersion !== schemaVersion) {
    throw new StateCorruptionError(
      `unsupported state schema version ${envelope.schemaVersion} (expected ${schemaVersion}): ${path}`,
      path,
    );
  }
  if (checksumOf(envelope.payload) !== envelope.checksum) {
    throw new StateCorruptionError(`state file checksum mismatch: ${path}`, path);
  }
  return envelope.payload;
}

function fsyncDirectory(directory) {
  // Windows cannot fsync a directory handle (EPERM); NTFS journals the
  // metadata change instead, so the rename durability step is POSIX-only.
  if (process.platform === 'win32') return;
  const dirFd = openSync(directory, 'r');
  try { fsyncSync(dirFd); } finally { closeSync(dirFd); }
}

// Atomic replace: write a private temp file in the same directory, fsync it,
// rename over the target, then fsync the directory so the rename itself is
// durable. A crash leaves either the old or the new file, never a torn one.
function atomicWriteFile(path, contents) {
  const directory = resolve(path, '..');
  const temporary = join(directory, `.tmp-${process.pid}-${randomUUID()}`);
  const fd = openSync(temporary, 'wx', 0o600);
  try {
    writeFileSync(fd, contents);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  try {
    renameSync(temporary, path);
  } catch (error) {
    try { unlinkSync(temporary); } catch { /* already gone */ }
    throw error;
  }
  try { chmodSync(path, 0o600); } catch { /* best effort */ }
  fsyncDirectory(directory);
}

function readStateFile(path, options) {
  let stat;
  try {
    stat = lstatSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new StateCorruptionError(`state path is not a regular file: ${path}`, path);
  }
  if (stat.size > MAX_STATE_BYTES) {
    throw new StateCorruptionError(`state file exceeds size limit: ${path}`, path);
  }
  return decodeEnvelope(readFileSync(path, 'utf8'), { ...options, path });
}

/**
 * Companion state persistence: memory, diaries, mood, and share desire in a
 * single checksummed JSON envelope (`state.json`). Corrupt files are
 * detected and refused, never silently overwritten; quarantine is explicit.
 */
export class StateStore {
  #directory;
  #now;
  constructor({ directory, now = () => new Date() } = {}) {
    this.#directory = requireDirectory(directory);
    if (typeof now !== 'function') throw new TypeError('now must be a function');
    this.#now = now;
    ensurePrivateDirectory(this.#directory);
  }

  get directory() { return this.#directory; }
  get statePath() { return join(this.#directory, 'state.json'); }

  // Returns the stored payload, or null when no state exists yet.
  // onCorrupt: 'throw' (default) refuses to load; 'quarantine' moves the
  // corrupt file aside with a timestamped suffix and returns null.
  load({ onCorrupt = 'throw' } = {}) {
    if (!['throw', 'quarantine'].includes(onCorrupt)) {
      throw new TypeError("onCorrupt must be 'throw' or 'quarantine'");
    }
    try {
      return readStateFile(this.statePath, {
        kind: 'companion-state', schemaVersion: STATE_SCHEMA_VERSION,
      });
    } catch (error) {
      if (error instanceof StateCorruptionError && onCorrupt === 'quarantine') {
        this.quarantine();
        return null;
      }
      throw error;
    }
  }

  save(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new TypeError('state payload must be an object');
    }
    // Refuse to overwrite a corrupt existing file: the host must quarantine
    // or repair it explicitly so data loss is never silent.
    readStateFile(this.statePath, {
      kind: 'companion-state', schemaVersion: STATE_SCHEMA_VERSION,
    });
    const now = this.#now();
    if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
      throw new TypeError('now must return a valid Date');
    }
    atomicWriteFile(this.statePath,
      encodeEnvelope('companion-state', STATE_SCHEMA_VERSION, payload, now));
  }

  quarantine() {
    if (!existsSync(this.statePath)) return null;
    const stamp = this.#now().toISOString().replace(/[:.]/g, '-');
    // Random suffix: two quarantines in the same millisecond must not collide.
    const target = join(this.#directory,
      `state.json.corrupt-${stamp}-${randomUUID().slice(0, 8)}`);
    renameSync(this.statePath, target);
    // Same durability standard as atomic writes: fsync the directory so
    // the quarantine rename itself survives a crash.
    fsyncDirectory(this.#directory);
    return target;
  }
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function requirePositiveFiniteMs(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new TypeError(`${name} must be a finite positive number of milliseconds`);
  }
  return value;
}

function lockFileToken(lockPath) {
  try {
    const parsed = JSON.parse(readFileSync(lockPath, 'utf8'));
    return typeof parsed?.token === 'string' ? parsed.token : null;
  } catch {
    return null;
  }
}

// Advisory cross-process lock via O_EXCL lock file. The lock file carries
// pid, creation time, and a random ownership token; release unlinks only
// when the token still matches, so a holder whose lock was broken as stale
// cannot delete a successor's lock. A lock older than staleMs is treated as
// abandoned (holder crashed) and broken by atomically renaming it aside and
// re-verifying inode + mtime, so a fresh lock swapped in during the break
// is restored instead of deleted. Acquisition is bounded by timeoutMs.
//
// The callback MUST be synchronous and its critical section MUST finish
// well within staleMs: a synchronous section cannot heartbeat, so a holder
// running past staleMs may have its lock broken and lose mutual exclusion.
export function withFileLock(lockPath, fn, { timeoutMs = 5_000, staleMs = 30_000, now = () => Date.now() } = {}) {
  if (typeof lockPath !== 'string' || lockPath === '') {
    throw new TypeError('lockPath must be a non-empty string');
  }
  if (typeof fn !== 'function') throw new TypeError('lock callback must be a function');
  requirePositiveFiniteMs(timeoutMs, 'timeoutMs');
  requirePositiveFiniteMs(staleMs, 'staleMs');
  if (typeof now !== 'function') throw new TypeError('now must be a function');
  const checkedNow = () => {
    const value = now();
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new TypeError('now must return a finite number');
    }
    return value;
  };
  const deadline = checkedNow() + timeoutMs;
  const token = randomUUID();
  let fd = null;
  for (;;) {
    try {
      fd = openSync(lockPath, 'wx', 0o600);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let observed = null;
      try { observed = lstatSync(lockPath); } catch { /* vanished; retry */ }
      if (observed && checkedNow() - observed.mtimeMs > staleMs) {
        // Break the stale lock by claiming it with an atomic rename, then
        // verify the claimed file is the exact one observed as stale
        // (same inode and mtime). If a fresh lock was swapped in between
        // observation and rename, put it back instead of deleting it.
        const claimed = `${lockPath}.stale-${process.pid}-${randomUUID()}`;
        try {
          renameSync(lockPath, claimed);
        } catch {
          continue; // Another process broke or released it first.
        }
        let claimedStat = null;
        try { claimedStat = lstatSync(claimed); } catch { /* already gone */ }
        const isObservedStale = claimedStat
          && claimedStat.ino === observed.ino
          && claimedStat.mtimeMs === observed.mtimeMs;
        if (isObservedStale) {
          try { unlinkSync(claimed); } catch { /* already gone */ }
        } else if (claimedStat) {
          // We claimed someone else's fresh lock: restore it if the path
          // is still free; if a third lock already took the path, leave
          // the claimed file aside rather than deleting a live lock. Its
          // holder's token-checked release simply will not match.
          try {
            // linkSync fails with EEXIST if a third lock took the path,
            // unlike rename which would silently overwrite it.
            linkSync(claimed, lockPath);
            unlinkSync(claimed);
          } catch { /* path retaken; leave claimed file for inspection */ }
        }
        continue;
      }
      if (checkedNow() >= deadline) throw new Error(`blocked: timed out acquiring lock ${lockPath}`);
      sleepSync(5);
    }
  }
  try {
    writeFileSync(fd, JSON.stringify({
      pid: process.pid, token, createdAt: new Date(checkedNow()).toISOString(),
    }));
    fsyncSync(fd);
    const result = fn();
    if (result && typeof result.then === 'function') {
      throw new TypeError('lock callback must be synchronous; async callbacks are not supported');
    }
    return result;
  } finally {
    closeSync(fd);
    // Release only our own lock: if it was broken as stale and a successor
    // now holds the path, its token differs and must not be unlinked.
    if (lockFileToken(lockPath) === token) {
      try { unlinkSync(lockPath); } catch { /* already removed */ }
    }
  }
}

function emptyQuotaPayload() {
  return { youtube: {}, x: {} };
}

function requireFingerprint(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) {
    throw new TypeError('quota key must be a SHA-256 credential fingerprint');
  }
  return value;
}

function requireDateKey(value) {
  // Real calendar dates only: a format-valid but impossible date such as
  // '9999-99-99' or '2026-02-30' would sort after every real ledger date
  // and reset counters, so it is rejected before any disk access.
  if (!isValidDateKey(value)) {
    throw new TypeError('quota dateKey must be a real calendar date in YYYY-MM-DD form');
  }
  return value;
}

function requireNonNegativeInteger(value, name) {
  if (!Number.isInteger(value) || value < 0) {
    throw new TypeError(`${name} must be a non-negative integer`);
  }
  return value;
}

function isPlainRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isValidDateKey(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  // setUTCFullYear, not Date.UTC: Date.UTC maps years 0-99 onto 1900-1999,
  // which would reject real dates such as '0099-01-01'.
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

// Full structural validation of the on-disk quota payload. The checksum
// only proves the file was written by someone who knew the format; a
// hand-edited or buggy-writer payload with negative or malformed numbers
// must never reach budget arithmetic (a negative spentMicroUsd would mint
// budget). Anything malformed is StateCorruptionError, never a bare
// TypeError from dereferencing a wrong shape.
function validateQuotaPayload(payload, path) {
  const corrupt = (detail) => new StateCorruptionError(
    `quota payload is malformed (${detail}): ${path}`, path);
  if (!isPlainRecord(payload) || !isPlainRecord(payload.youtube) || !isPlainRecord(payload.x)) {
    throw corrupt('youtube/x must be objects');
  }
  const isCount = (value) => Number.isInteger(value) && value >= 0;
  for (const [fingerprint, ledger] of Object.entries(payload.youtube)) {
    if (!/^[0-9a-f]{64}$/.test(fingerprint)) throw corrupt('youtube key is not a fingerprint');
    if (!isPlainRecord(ledger) || !isValidDateKey(ledger.dateKey)
        || !isCount(ledger.unitsUsed) || !isCount(ledger.searchCallsUsed)) {
      throw corrupt('youtube ledger shape');
    }
  }
  for (const [fingerprint, ledger] of Object.entries(payload.x)) {
    if (!/^[0-9a-f]{64}$/.test(fingerprint)) throw corrupt('x key is not a fingerprint');
    if (!isPlainRecord(ledger) || !isPlainRecord(ledger.days)
        || !isPlainRecord(ledger.reservations)) {
      throw corrupt('x ledger shape');
    }
    // latestDateKey is the persisted monotonic-date guard. It may be
    // absent in files written before it existed (derived on load) or
    // null for a ledger that has never seen a date; anything else must
    // be a real calendar date.
    if (Object.hasOwn(ledger, 'latestDateKey')
        && ledger.latestDateKey !== null
        && !isValidDateKey(ledger.latestDateKey)) {
      throw corrupt('x latestDateKey shape');
    }
    for (const [dateKey, day] of Object.entries(ledger.days)) {
      if (!isValidDateKey(dateKey) || !isPlainRecord(day) || !isCount(day.spentMicroUsd)) {
        throw corrupt('x day shape');
      }
    }
    for (const reservation of Object.values(ledger.reservations)) {
      if (!isPlainRecord(reservation) || !isValidDateKey(reservation.dateKey)
          || !isCount(reservation.costMicroUsd)
          || typeof reservation.createdAtMs !== 'number'
          || !Number.isFinite(reservation.createdAtMs) || reservation.createdAtMs < 0) {
        throw corrupt('x reservation shape');
      }
    }
  }
  return payload;
}

/**
 * Cross-process quota ledgers in `quota.json`, guarded by `quota.lock`.
 * Every operation is a locked read-modify-write with atomic replace, so
 * several host processes share one YouTube counter set and one X budget.
 * Keys are credential fingerprints only; credentials never reach disk.
 * Implements the six-method custom quotaStore interface used by the
 * adapters: youtubeSpend, youtubeSnapshot, xReserve, xSettle, xCancel, and
 * xSnapshot, plus quarantine(). xCancel releases an unsettled reservation
 * without charging the day; adapters use it only when a host write guard
 * refuses dispatch after reservation but before any HTTP request is sent.
 */
export class FileQuotaStore {
  #directory;
  #now;
  #lockOptions;
  constructor({ directory, now = () => new Date(), lockTimeoutMs = 5_000, lockStaleMs = 30_000 } = {}) {
    this.#directory = requireDirectory(directory);
    if (typeof now !== 'function') throw new TypeError('now must be a function');
    this.#now = now;
    requirePositiveFiniteMs(lockTimeoutMs, 'lockTimeoutMs');
    requirePositiveFiniteMs(lockStaleMs, 'lockStaleMs');
    this.#lockOptions = { timeoutMs: lockTimeoutMs, staleMs: lockStaleMs };
    ensurePrivateDirectory(this.#directory);
  }

  get directory() { return this.#directory; }
  get quotaPath() { return join(this.#directory, 'quota.json'); }
  get lockPath() { return join(this.#directory, 'quota.lock'); }

  #transact(mutator) {
    return withFileLock(this.lockPath, () => {
      const payload = validateQuotaPayload(readStateFile(this.quotaPath, {
        kind: 'quota-ledgers', schemaVersion: QUOTA_SCHEMA_VERSION,
      }) ?? emptyQuotaPayload(), this.quotaPath);
      const result = mutator(payload);
      atomicWriteFile(this.quotaPath,
        encodeEnvelope('quota-ledgers', QUOTA_SCHEMA_VERSION, payload, this.#now()));
      return result;
    }, this.#lockOptions);
  }

  // Date handling is monotonic: only a strictly newer dateKey resets the
  // counters. A regressed dateKey (clock rollback, stale process) must
  // never destructively reset a newer ledger back to zero.
  #youtubeLedger(payload, fingerprint, dateKey, { forSpend = false } = {}) {
    let ledger = Object.hasOwn(payload.youtube, fingerprint)
      ? payload.youtube[fingerprint] : undefined;
    if (!ledger || dateKey > ledger.dateKey) {
      ledger = { dateKey, unitsUsed: 0, searchCallsUsed: 0 };
      payload.youtube[fingerprint] = ledger;
      return ledger;
    }
    if (dateKey < ledger.dateKey && forSpend) {
      // Conservative: refuse to spend against a regressed date instead of
      // guessing which day the platform will bill.
      throw localRefusal(
        `blocked: YouTube quota date regression (${dateKey} < ${ledger.dateKey})`);
    }
    // Snapshot with a regressed date returns the existing (newer) ledger
    // unchanged: read-only queries never reset counters.
    return ledger;
  }

  // Explicit recovery, mirroring StateStore.quarantine(): rename a
  // corrupt quota.json aside for inspection; nothing is deleted
  // automatically. Held under the quota lock so no concurrent transact
  // can recreate the file mid-rename. After quarantine the next quota
  // operation starts from an empty ledger, so counters restart — that
  // reset is the host's explicit decision, never a silent fallback.
  // Returns the quarantine path, or null when no quota file exists.
  quarantine() {
    return withFileLock(this.lockPath, () => {
      if (!existsSync(this.quotaPath)) return null;
      const now = this.#now();
      if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
        throw new TypeError('now must return a valid Date');
      }
      const stamp = now.toISOString().replace(/[:.]/g, '-');
      const target = join(this.#directory,
        `quota.json.corrupt-${stamp}-${randomUUID().slice(0, 8)}`);
      renameSync(this.quotaPath, target);
      fsyncDirectory(this.#directory);
      return target;
    }, this.#lockOptions);
  }

  youtubeSnapshot(fingerprint, dateKey) {
    requireFingerprint(fingerprint);
    requireDateKey(dateKey);
    return this.#transact((payload) => ({ ...this.#youtubeLedger(payload, fingerprint, dateKey) }));
  }

  youtubeSpend(fingerprint, dateKey, { units = 0, searchCalls = 0, dailyUnitLimit, dailySearchLimit } = {}) {
    requireFingerprint(fingerprint);
    requireDateKey(dateKey);
    requireNonNegativeInteger(units, 'units');
    requireNonNegativeInteger(searchCalls, 'searchCalls');
    requireNonNegativeInteger(dailyUnitLimit, 'dailyUnitLimit');
    requireNonNegativeInteger(dailySearchLimit, 'dailySearchLimit');
    return this.#transact((payload) => {
      const ledger = this.#youtubeLedger(payload, fingerprint, dateKey, { forSpend: true });
      if (ledger.unitsUsed + units > dailyUnitLimit) {
        throw localRefusal('blocked: YouTube daily unit limit');
      }
      if (ledger.searchCallsUsed + searchCalls > dailySearchLimit) {
        throw localRefusal('blocked: YouTube daily search limit');
      }
      ledger.unitsUsed += units;
      ledger.searchCallsUsed += searchCalls;
      return { ...ledger };
    });
  }

  #xLedger(payload, fingerprint) {
    let ledger = Object.hasOwn(payload.x, fingerprint)
      ? payload.x[fingerprint] : undefined;
    if (!ledger) {
      ledger = { days: {}, reservations: {}, latestDateKey: null };
      payload.x[fingerprint] = ledger;
      return ledger;
    }
    // Existing ledgers were shape-validated by validateQuotaPayload.
    // Normalize latestDateKey to the newest date the ledger has ever
    // seen: the stored value, every day key, and every reservation day.
    // Files written before latestDateKey existed derive it here and gain
    // the field on the next write (every operation is a transact). The
    // stored value survives day pruning, so a regressed clock can never
    // reopen a fresh budget for an older date — same monotonic rule as
    // the in-process adapter ledger.
    let latest = ledger.latestDateKey ?? null;
    for (const key of Object.keys(ledger.days)) {
      if (latest === null || key > latest) latest = key;
    }
    for (const reservation of Object.values(ledger.reservations)) {
      if (latest === null || reservation.dateKey > latest) latest = reservation.dateKey;
    }
    ledger.latestDateKey = latest;
    return ledger;
  }

  // Reservations abandoned for over a week (holder died after dispatch)
  // settle as spent on their own day, never released back to the budget.
  #settleAbandoned(ledger, nowMs) {
    for (const [id, reservation] of Object.entries(ledger.reservations)) {
      if (nowMs - reservation.createdAtMs > RESERVATION_MAX_AGE_MS) {
        const day = (Object.hasOwn(ledger.days, reservation.dateKey)
          ? ledger.days[reservation.dateKey] : undefined) ?? { spentMicroUsd: 0 };
        day.spentMicroUsd += reservation.costMicroUsd;
        ledger.days[reservation.dateKey] = day;
        delete ledger.reservations[id];
      }
    }
  }

  #xDayView(ledger, dateKey) {
    const spentMicroUsd = (Object.hasOwn(ledger.days, dateKey)
      ? ledger.days[dateKey]?.spentMicroUsd : undefined) ?? 0;
    let reservedMicroUsd = 0;
    for (const reservation of Object.values(ledger.reservations)) {
      if (reservation.dateKey === dateKey) reservedMicroUsd += reservation.costMicroUsd;
    }
    return { spentMicroUsd, reservedMicroUsd };
  }

  #pruneXDays(ledger, todayKey) {
    const reservedDays = new Set(
      Object.values(ledger.reservations).map((reservation) => reservation.dateKey));
    for (const key of Object.keys(ledger.days)) {
      if (key < todayKey && !reservedDays.has(key)) delete ledger.days[key];
    }
  }

  xSnapshot(fingerprint, dateKey) {
    requireFingerprint(fingerprint);
    requireDateKey(dateKey);
    return this.#transact((payload) => {
      const ledger = this.#xLedger(payload, fingerprint);
      this.#settleAbandoned(ledger, this.#now().getTime());
      const latest = ledger.latestDateKey;
      if (latest !== null && dateKey < latest) {
        // Regressed date: return the existing (newer) day's view and
        // prune nothing, mirroring the in-process snapshot semantics.
        return this.#xDayView(ledger, latest);
      }
      ledger.latestDateKey = dateKey;
      this.#pruneXDays(ledger, dateKey);
      return this.#xDayView(ledger, dateKey);
    });
  }

  // Returns an opaque reservation id. Settlement lands on the reservation's
  // own UTC day and counts the estimate as spent even on error/timeout,
  // matching the in-process ledger semantics.
  xReserve(fingerprint, dateKey, { costMicroUsd, budgetMicroUsd } = {}) {
    requireFingerprint(fingerprint);
    requireDateKey(dateKey);
    requireNonNegativeInteger(costMicroUsd, 'costMicroUsd');
    requireNonNegativeInteger(budgetMicroUsd, 'budgetMicroUsd');
    return this.#transact((payload) => {
      const ledger = this.#xLedger(payload, fingerprint);
      const nowMs = this.#now().getTime();
      this.#settleAbandoned(ledger, nowMs);
      const latest = ledger.latestDateKey;
      if (latest !== null && dateKey < latest) {
        // Conservative, like YouTube: refuse to reserve against a
        // regressed date instead of reopening that day's budget.
        throw localRefusal(
          `blocked: X quota date regression (${dateKey} < ${latest})`);
      }
      ledger.latestDateKey = dateKey;
      this.#pruneXDays(ledger, dateKey);
      const view = this.#xDayView(ledger, dateKey);
      if (view.spentMicroUsd + view.reservedMicroUsd + costMicroUsd > budgetMicroUsd) {
        throw localRefusal('blocked: X daily budget would be exceeded');
      }
      const id = randomUUID();
      ledger.reservations[id] = { dateKey, costMicroUsd, createdAtMs: nowMs };
      return id;
    });
  }

  xSettle(fingerprint, reservationId) {
    requireFingerprint(fingerprint);
    if (typeof reservationId !== 'string' || reservationId === '') {
      throw new TypeError('reservationId is required');
    }
    return this.#transact((payload) => {
      const ledger = this.#xLedger(payload, fingerprint);
      // Own-property lookup only: '__proto__', 'constructor', 'toString'
      // etc. resolve through the prototype chain and must never be
      // mistaken for a real reservation (settling one would corrupt the
      // ledger). Non-own ids are simply unknown reservations.
      if (!Object.hasOwn(ledger.reservations, reservationId)) return false;
      const reservation = ledger.reservations[reservationId];
      const day = (Object.hasOwn(ledger.days, reservation.dateKey)
        ? ledger.days[reservation.dateKey] : undefined) ?? { spentMicroUsd: 0 };
      day.spentMicroUsd += reservation.costMicroUsd;
      ledger.days[reservation.dateKey] = day;
      delete ledger.reservations[reservationId];
      return true;
    });
  }

  // Release a reservation without charging the day. Used only when a host
  // write guard refuses dispatch after reservation but before any request
  // was sent.
  xCancel(fingerprint, reservationId) {
    requireFingerprint(fingerprint);
    if (typeof reservationId !== 'string' || reservationId === '') {
      throw new TypeError('reservationId is required');
    }
    return this.#transact((payload) => {
      const ledger = this.#xLedger(payload, fingerprint);
      if (!Object.hasOwn(ledger.reservations, reservationId)) return false;
      delete ledger.reservations[reservationId];
      return true;
    });
  }
}

/**
 * Schedule host: wakes the companion inside configured schedule windows and
 * invokes a host-supplied read-only callback (discovery + diary flow). It
 * performs no platform writes itself. Clock and timers are injectable.
 */
export class SchedulerHost {
  #schedule;
  #onWake;
  #onError;
  #now;
  #random;
  #setTimer;
  #clearTimer;
  #pollMs;
  #timer = null;
  #running = false;
  #inFlight = false;
  #lastWindowKey = null;

  constructor({
    schedule,
    onWake,
    onError = null,
    now = () => new Date(),
    random = Math.random,
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = (handle) => clearTimeout(handle),
    pollMs = 30_000,
  } = {}) {
    if (!(schedule instanceof Schedule)) throw new TypeError('schedule is required');
    if (typeof onWake !== 'function') throw new TypeError('onWake callback is required');
    if (onError !== null && typeof onError !== 'function') throw new TypeError('onError must be a function');
    if (typeof now !== 'function' || typeof random !== 'function'
        || typeof setTimer !== 'function' || typeof clearTimer !== 'function') {
      throw new TypeError('now, random, setTimer, and clearTimer must be functions');
    }
    if (!Number.isFinite(pollMs) || pollMs < 1_000 || pollMs > 3_600_000) {
      throw new TypeError('pollMs must be between 1000 and 3600000');
    }
    this.#schedule = schedule;
    this.#onWake = onWake;
    this.#onError = onError;
    this.#now = now;
    this.#random = random;
    this.#setTimer = setTimer;
    this.#clearTimer = clearTimer;
    this.#pollMs = pollMs;
  }

  get running() { return this.#running; }

  #checkedNow() {
    const value = this.#now();
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
      throw new TypeError('now must return a valid Date');
    }
    return value;
  }

  // Identifies the current window occurrence so one window wakes at most
  // once, even though the host polls repeatedly inside it.
  #windowKey(date) {
    const timeZone = this.#schedule.timezone;
    const minute = minuteOfDay(date, timeZone);
    for (const { start, startMinute, endMinute } of this.#schedule.windows) {
      const inside = startMinute < endMinute
        ? minute >= startMinute && minute < endMinute
        : minute >= startMinute || minute < endMinute;
      if (!inside) continue;
      // Overnight window after midnight belongs to yesterday's occurrence.
      const day = startMinute > endMinute && minute < endMinute
        ? addLocalDays(date, -1, timeZone)
        : date;
      const parts = getZonedParts(day, timeZone);
      return `${parts.year}-${parts.month}-${parts.day}@${start}`;
    }
    return null;
  }

  nextWindowStart(from = this.#checkedNow()) {
    const timeZone = this.#schedule.timezone;
    let best = null;
    for (const { startMinute } of this.#schedule.windows) {
      for (const dayOffset of [0, 1]) {
        const day = addLocalDays(from, dayOffset, timeZone);
        const parts = getZonedParts(day, timeZone);
        const candidate = zonedTimeToDate({
          year: parts.year,
          month: parts.month,
          day: parts.day,
          hour: Math.floor(startMinute / 60),
          minute: startMinute % 60,
          second: 0,
        }, timeZone);
        if (candidate > from && (best === null || candidate < best)) best = candidate;
      }
    }
    return best;
  }

  // One scheduling decision. Returns true when the callback was invoked.
  // Callback errors go to onError (or reject when no handler is set) and
  // never stop the host loop; overlapping wakes are skipped.
  async tick() {
    const date = this.#checkedNow();
    const key = this.#windowKey(date);
    if (key === null || key === this.#lastWindowKey) return false;
    // A wake still in flight from an earlier window must not consume this
    // window: leave the key unconsumed so a later poll in the same window
    // can still wake once the previous callback finishes.
    if (this.#inFlight) return false;
    this.#lastWindowKey = key;
    if (!this.#schedule.shouldWake(date, this.#random)) return false;
    this.#inFlight = true;
    try {
      await this.#onWake({ at: date, windowKey: key });
      return true;
    } catch (error) {
      if (this.#onError) {
        this.#onError(error);
        return true;
      }
      throw error;
    } finally {
      this.#inFlight = false;
    }
  }

  start() {
    if (this.#running) return this;
    this.#running = true;
    const loop = () => {
      if (!this.#running) return;
      const date = this.#checkedNow();
      const nextStart = this.nextWindowStart(date);
      const untilStart = nextStart ? nextStart.getTime() - date.getTime() : this.#pollMs;
      const delay = Math.max(1_000, Math.min(this.#pollMs, untilStart));
      this.#timer = this.#setTimer(() => {
        Promise.resolve(this.tick()).catch((error) => this.#onError?.(error));
        loop();
      }, delay);
      // Do not keep a host process alive solely for the schedule.
      this.#timer?.unref?.();
    };
    loop();
    return this;
  }

  stop() {
    this.#running = false;
    if (this.#timer !== null) {
      this.#clearTimer(this.#timer);
      this.#timer = null;
    }
    return this;
  }
}
