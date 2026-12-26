import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync,
  statSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SafetyGate, Schedule } from '../src/core.mjs';
import {
  FileQuotaStore, SchedulerHost, StateCorruptionError, StateStore, withFileLock,
} from '../src/host.mjs';
import { createUniversalCompanion } from '../src/factory.mjs';
import { XAdapter } from '../src/adapters.mjs';
import { mergeConfig } from '../src/config.mjs';

const source = { platform: 'youtube', id: 'video-1', url: 'https://www.youtube.com/watch?v=video-1' };
const fingerprint = (kind, credential) =>
  createHash('sha256').update(kind).update('\0').update(credential).digest('hex');

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'ucp-host-'));
}

test('state store round-trips with atomic write and private permissions', () => {
  const directory = join(tempDir(), 'state');
  const store = new StateStore({ directory });
  assert.equal(store.load(), null);
  store.save({ memory: { nextId: 1, items: [] } });
  assert.deepEqual(store.load(), { memory: { nextId: 1, items: [] } });
  store.save({ memory: { nextId: 2, items: [] } });
  assert.deepEqual(store.load(), { memory: { nextId: 2, items: [] } });
  // No temp files are left behind after a successful atomic replace.
  assert.deepEqual(readdirSync(directory), ['state.json']);
  if (process.platform !== 'win32') {
    assert.equal(statSync(directory).mode & 0o777, 0o700);
    assert.equal(statSync(store.statePath).mode & 0o777, 0o600);
  }
});

test('corrupt state is detected, refused, and only quarantined explicitly', () => {
  const directory = tempDir();
  const store = new StateStore({ directory });
  store.save({ ok: true });
  const original = readFileSync(store.statePath, 'utf8');
  writeFileSync(store.statePath, original.replace('"ok": true', '"ok": false'));
  assert.throws(() => store.load(), StateCorruptionError);
  assert.throws(() => store.load(), /checksum mismatch/);
  // Saving over a corrupt file is refused instead of silently overwriting.
  assert.throws(() => store.save({ ok: true }), /checksum mismatch/);
  writeFileSync(store.statePath, 'not json at all');
  assert.throws(() => store.load(), /not valid JSON/);
  assert.equal(store.load({ onCorrupt: 'quarantine' }), null);
  assert.equal(existsSync(store.statePath), false);
  assert.ok(readdirSync(directory).some((name) => name.startsWith('state.json.corrupt-')));
  // After quarantine the store is usable again.
  store.save({ ok: true });
  assert.deepEqual(store.load(), { ok: true });
});

test('unsupported schema versions are refused', () => {
  const directory = tempDir();
  const store = new StateStore({ directory });
  store.save({ ok: true });
  const envelope = JSON.parse(readFileSync(store.statePath, 'utf8'));
  envelope.schemaVersion = 999;
  writeFileSync(store.statePath, JSON.stringify(envelope));
  assert.throws(() => store.load(), /unsupported state schema version 999/);
});

test('factory persists memory, diary, mood, and share desire across instances', () => {
  const directory = tempDir();
  const credentials = { youtubeApiKey: 'test-youtube-key', metaAccessToken: 'test-meta-token' };
  const first = createUniversalCompanion({ credentials, stateDir: directory });
  first.memory.add({ text: 'Found a useful video', source, visibility: 'public' });
  first.diary.append('private', { text: 'Private note', source });
  first.mood.update(0.5);
  first.shareDesire.observe(0.75);

  const second = createUniversalCompanion({ credentials, stateDir: directory });
  assert.equal(second.memory.recall({ keyword: 'useful' }).length, 1);
  assert.match(second.diary.render('private'), /Private note/);
  assert.equal(second.mood.value, 0.5);
  assert.equal(second.shareDesire.score, 0.75);
  // IDs keep increasing after restore instead of colliding.
  const added = second.memory.add({ text: 'Another video', source });
  assert.equal(added.id, 'mem-2');
  // Credentials never reach the state directory.
  const onDisk = readdirSync(directory)
    .map((name) => readFileSync(join(directory, name), 'utf8')).join('\n');
  assert.doesNotMatch(onDisk, /test-youtube-key|test-meta-token/);
});

test('factory without stateDir stays in-process', () => {
  const companion = createUniversalCompanion({
    credentials: { youtubeApiKey: 'test-youtube-key', metaAccessToken: 'test-meta-token' },
  });
  assert.equal(companion.stateStore, null);
  assert.equal(companion.quotaStore, null);
  assert.equal(companion.scheduler, null);
  assert.equal(companion.saveState(), false);
});

test('file quota store shares YouTube counters across instances and processes', () => {
  const directory = tempDir();
  const key = fingerprint('youtube', 'shared-key');
  const a = new FileQuotaStore({ directory });
  const b = new FileQuotaStore({ directory });
  const limits = { dailyUnitLimit: 10, dailySearchLimit: 2 };
  a.youtubeSpend(key, '2026-12-25', { units: 3, searchCalls: 1, ...limits });
  assert.equal(b.youtubeSnapshot(key, '2026-12-25').unitsUsed, 3);
  assert.throws(
    () => b.youtubeSpend(key, '2026-12-25', { units: 8, ...limits }),
    /daily unit limit/,
  );
  // A separate process spending against the same directory is accounted.
  // A file URL, not a filesystem path: on Windows a bare "D:\..." import
  // specifier is parsed as the unsupported URL scheme "d:".
  const hostModule = new URL('../src/host.mjs', import.meta.url).href;
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { FileQuotaStore } from ${JSON.stringify(hostModule)};
    const store = new FileQuotaStore({ directory: ${JSON.stringify(directory)} });
    store.youtubeSpend(${JSON.stringify(key)}, '2026-12-25',
      { units: 4, searchCalls: 1, dailyUnitLimit: 10, dailySearchLimit: 2 });
  `]);
  const snapshot = a.youtubeSnapshot(key, '2026-12-25');
  assert.equal(snapshot.unitsUsed, 7);
  assert.equal(snapshot.searchCallsUsed, 2);
  // A new Pacific date resets the counters.
  assert.equal(a.youtubeSnapshot(key, '2026-12-26').unitsUsed, 0);
});

test('file quota store keeps X reservation semantics across instances', () => {
  const directory = tempDir();
  const key = fingerprint('x', 'shared-token');
  const a = new FileQuotaStore({ directory });
  const b = new FileQuotaStore({ directory });
  const reservation = a.xReserve(key, '2026-12-25',
    { costMicroUsd: 5_000, budgetMicroUsd: 12_000 });
  assert.equal(b.xSnapshot(key, '2026-12-25').reservedMicroUsd, 5_000);
  assert.throws(
    () => b.xReserve(key, '2026-12-25', { costMicroUsd: 8_000, budgetMicroUsd: 12_000 }),
    /daily budget would be exceeded/,
  );
  // Settlement from another instance lands on the reservation's own day.
  assert.equal(b.xSettle(key, reservation), true);
  assert.equal(b.xSettle(key, reservation), false);
  const view = a.xSnapshot(key, '2026-12-25');
  assert.equal(view.spentMicroUsd, 5_000);
  assert.equal(view.reservedMicroUsd, 0);
  // The credential itself is never on disk, only its fingerprint.
  const onDisk = readFileSync(join(directory, 'quota.json'), 'utf8');
  assert.doesNotMatch(onDisk, /shared-token/);
  assert.match(onDisk, new RegExp(key));
});

test('file lock times out on a live holder and breaks stale locks', () => {
  const directory = tempDir();
  const lockPath = join(directory, 'quota.lock');
  writeFileSync(lockPath, JSON.stringify({ pid: 999_999 }));
  assert.throws(
    () => withFileLock(lockPath, () => 'never', { timeoutMs: 60, staleMs: 60_000 }),
    /timed out acquiring lock/,
  );
  const past = new Date(Date.now() - 120_000);
  utimesSync(lockPath, past, past);
  assert.equal(
    withFileLock(lockPath, () => 'acquired', { timeoutMs: 1_000, staleMs: 30_000 }),
    'acquired',
  );
  assert.equal(existsSync(lockPath), false);
});

test('adapters enforce budgets through the file quota store', async () => {
  const directory = tempDir();
  const credentials = {
    youtubeApiKey: 'file-quota-youtube-key',
    xBearerToken: 'file-quota-x-token',
    metaAccessToken: 'test-meta-token',
  };
  const fetchImpl = async () => new Response(JSON.stringify({ items: [], data: { id: '42' } }), {
    status: 200, headers: { 'content-type': 'application/json' },
  });
  const config = { x: { enabled: true, dailyBudgetUsd: 0.01, ownedReadsOnly: false } };
  const first = createUniversalCompanion({ credentials, config, fetchImpl, stateDir: directory });
  await first.youtube.searchVideos('cats');
  await first.x.getOwnPosts('42', 1);
  const second = createUniversalCompanion({ credentials, config, fetchImpl, stateDir: directory });
  assert.equal(second.youtube.searchCallsUsed, 1);
  assert.equal(second.x.spentUsd, 0.005);
});

test('scheduler host wakes once per window and respects skip chance', async () => {
  const schedule = new Schedule({ windows: [{ start: '20:00', end: '22:00' }], skipChance: 0.2 });
  const wakes = [];
  let current = new Date(2026, 11, 25, 19, 0);
  const host = new SchedulerHost({
    schedule,
    onWake: async ({ windowKey }) => { wakes.push(windowKey); },
    now: () => current,
    random: () => 0.9,
  });
  assert.equal(await host.tick(), false);
  current = new Date(2026, 11, 25, 20, 5);
  assert.equal(await host.tick(), true);
  assert.equal(await host.tick(), false);
  assert.equal(wakes.length, 1);
  current = new Date(2026, 11, 26, 20, 5);
  assert.equal(await host.tick(), true);
  assert.equal(wakes.length, 2);
  assert.equal(host.nextWindowStart(new Date(2026, 11, 25, 23, 0)).getDate(), 26);

  const skipping = new SchedulerHost({
    schedule,
    onWake: async () => { wakes.push('skipped'); },
    now: () => new Date(2026, 11, 27, 20, 5),
    random: () => 0.1,
  });
  assert.equal(await skipping.tick(), false);
  assert.equal(wakes.length, 2);
});

test('scheduler host start/stop uses injected timers and reports errors', async () => {
  const schedule = new Schedule({ windows: [{ start: '20:00', end: '22:00' }], skipChance: 0 });
  const timers = [];
  const errors = [];
  const host = new SchedulerHost({
    schedule,
    onWake: async () => { throw new Error('discovery failed'); },
    onError: (error) => errors.push(error.message),
    now: () => new Date(2026, 11, 25, 20, 5),
    random: () => 0.9,
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimer: () => {},
    pollMs: 30_000,
  });
  host.start();
  assert.equal(host.running, true);
  assert.equal(timers.length, 1);
  timers[0].fn();
  await new Promise((resolvePromise) => setImmediate(resolvePromise));
  assert.deepEqual(errors, ['discovery failed']);
  host.stop();
  assert.equal(host.running, false);
});

test('state directory permissions are tightened when pre-existing', () => {
  if (process.platform === 'win32') return;
  const directory = join(tempDir(), 'wide');
  new StateStore({ directory });
  chmodSync(directory, 0o755);
  new StateStore({ directory });
  assert.equal(statSync(directory).mode & 0o777, 0o700);
});

function writeEnvelope(path, kind, payload) {
  writeFileSync(path, JSON.stringify({
    kind,
    schemaVersion: 1,
    savedAt: new Date().toISOString(),
    checksum: createHash('sha256').update(JSON.stringify(payload)).digest('hex'),
    payload,
  }));
}

test('youtube quota date regression never resets counters and spend is refused', () => {
  const directory = tempDir();
  const key = fingerprint('youtube', 'rollback-key');
  const store = new FileQuotaStore({ directory });
  const limits = { dailyUnitLimit: 10, dailySearchLimit: 2 };
  store.youtubeSpend(key, '2026-12-26', { units: 7, searchCalls: 2, ...limits });
  // Read-only snapshot with an older date returns the newer ledger intact.
  const snapshot = store.youtubeSnapshot(key, '2026-12-25');
  assert.equal(snapshot.dateKey, '2026-12-26');
  assert.equal(snapshot.unitsUsed, 7);
  assert.equal(snapshot.searchCallsUsed, 2);
  // Spending against the regressed date is refused, ledger untouched.
  assert.throws(
    () => store.youtubeSpend(key, '2026-12-25', { units: 1, ...limits }),
    /date regression/,
  );
  assert.equal(store.youtubeSnapshot(key, '2026-12-26').unitsUsed, 7);
  // A strictly newer date still resets.
  assert.equal(store.youtubeSnapshot(key, '2026-12-27').unitsUsed, 0);
});

test('malformed quota payloads raise StateCorruptionError, never mint budget', () => {
  const key = fingerprint('x', 'tampered-token');
  const cases = [
    { youtube: [], x: {} },
    { youtube: { [key]: { dateKey: '2026-12-25', unitsUsed: -5, searchCallsUsed: 0 } }, x: {} },
    { youtube: { [key]: { dateKey: '25-12-2026', unitsUsed: 0, searchCallsUsed: 0 } }, x: {} },
    { youtube: { [key]: null }, x: {} },
    { youtube: {}, x: { [key]: { days: { '2026-12-25': { spentMicroUsd: -100_000 } }, reservations: {} } } },
    { youtube: {}, x: { [key]: { days: [], reservations: {} } } },
    { youtube: {}, x: { [key]: { days: {}, reservations: { r1: { dateKey: '2026-12-25', costMicroUsd: -1, createdAtMs: 0 } } } } },
    { youtube: {}, x: { [key]: { days: {}, reservations: { r1: { dateKey: '2026-12-25', costMicroUsd: 1, createdAtMs: 'soon' } } } } },
    { youtube: {}, x: { [key]: { days: { '2026-13-40': { spentMicroUsd: 0 } }, reservations: {} } } },
  ];
  for (const payload of cases) {
    const directory = tempDir();
    const store = new FileQuotaStore({ directory });
    writeEnvelope(store.quotaPath, 'quota-ledgers', payload);
    assert.throws(() => store.xSnapshot(key, '2026-12-25'), StateCorruptionError);
    assert.throws(
      () => store.youtubeSnapshot(key, '2026-12-25'), StateCorruptionError);
  }
});

test('envelope payload must be an object; null/number are corruption, not empty state', () => {
  for (const payload of [null, 42, 'state', [1, 2]]) {
    const directory = tempDir();
    const store = new StateStore({ directory });
    writeEnvelope(store.statePath, 'companion-state', payload);
    assert.throws(() => store.load(), StateCorruptionError);
    // Quarantine path still works and only then returns null.
    assert.equal(store.load({ onCorrupt: 'quarantine' }), null);
  }
  const directory = tempDir();
  const quota = new FileQuotaStore({ directory });
  writeEnvelope(quota.quotaPath, 'quota-ledgers', null);
  assert.throws(
    () => quota.youtubeSnapshot(fingerprint('youtube', 'k'), '2026-12-25'),
    StateCorruptionError,
  );
});

test('file lock release only unlinks its own token; stale break restores fresh locks', () => {
  const directory = tempDir();
  const lockPath = join(directory, 'quota.lock');
  // Holder A is broken as stale mid-section and successor B takes the lock;
  // A's release must not delete B's lock.
  withFileLock(lockPath, () => {
    writeFileSync(lockPath, JSON.stringify({ pid: 4242, token: 'successor-token' }));
  });
  assert.equal(existsSync(lockPath), true);
  assert.match(readFileSync(lockPath, 'utf8'), /successor-token/);
  // Normal release removes our own lock.
  const ownPath = join(directory, 'own.lock');
  withFileLock(ownPath, () => assert.equal(existsSync(ownPath), true));
  assert.equal(existsSync(ownPath), false);
});

test('file lock rejects NaN/Infinity timeouts and async callbacks', () => {
  const directory = tempDir();
  const lockPath = join(directory, 'quota.lock');
  assert.throws(() => withFileLock(lockPath, () => {}, { timeoutMs: Number.NaN }), TypeError);
  assert.throws(() => withFileLock(lockPath, () => {}, { staleMs: Number.NaN }), TypeError);
  assert.throws(() => withFileLock(lockPath, () => {}, { timeoutMs: Infinity }), TypeError);
  assert.throws(() => withFileLock(lockPath, () => {}, { staleMs: 0 }), TypeError);
  assert.throws(() => new FileQuotaStore({ directory, lockTimeoutMs: Number.NaN }), TypeError);
  assert.throws(() => new FileQuotaStore({ directory, lockStaleMs: -1 }), TypeError);
  assert.throws(() => withFileLock(lockPath, async () => {}), /must be synchronous/);
  assert.equal(existsSync(lockPath), false);
});

test('scheduler does not consume a window while a previous wake is in flight', async () => {
  const schedule = new Schedule({
    windows: [{ start: '20:00', end: '21:00' }, { start: '21:00', end: '22:00' }],
    skipChance: 0,
  });
  const wakes = [];
  let releaseFirst;
  const firstDone = new Promise((resolvePromise) => { releaseFirst = resolvePromise; });
  let current = new Date(2026, 11, 25, 20, 5);
  const host = new SchedulerHost({
    schedule,
    onWake: async ({ windowKey }) => {
      wakes.push(windowKey);
      if (wakes.length === 1) await firstDone;
    },
    now: () => current,
    random: () => 0.9,
  });
  const firstTick = host.tick();
  // Next window starts while the first wake is still running.
  current = new Date(2026, 11, 25, 21, 5);
  assert.equal(await host.tick(), false);
  releaseFirst();
  assert.equal(await firstTick, true);
  // The 21:00 window was not consumed; a later poll still wakes for it.
  assert.equal(await host.tick(), true);
  assert.equal(wakes.length, 2);
});

test('impossible calendar dateKeys are rejected before any disk write', () => {
  const directory = tempDir();
  const store = new FileQuotaStore({ directory });
  const ytKey = fingerprint('youtube', 'datekey-key');
  const xKey = fingerprint('x', 'datekey-token');
  const limits = { dailyUnitLimit: 10, dailySearchLimit: 2 };
  store.youtubeSpend(ytKey, '2026-12-25', { units: 3, ...limits });
  const before = readFileSync(store.quotaPath, 'utf8');
  for (const bad of ['9999-99-99', '2026-02-30', '2026-13-01', '2026-00-10', '2026-12-32']) {
    assert.throws(() => store.youtubeSpend(ytKey, bad, { units: 1, ...limits }), TypeError);
    assert.throws(() => store.youtubeSnapshot(ytKey, bad), TypeError);
    assert.throws(
      () => store.xReserve(xKey, bad, { costMicroUsd: 1, budgetMicroUsd: 10 }), TypeError);
    assert.throws(() => store.xSnapshot(xKey, bad), TypeError);
  }
  // Rejected inputs never reach disk and never reset the real ledger.
  assert.equal(readFileSync(store.quotaPath, 'utf8'), before);
  assert.equal(store.youtubeSnapshot(ytKey, '2026-12-25').unitsUsed, 3);
  // A real leap day is accepted.
  assert.equal(store.youtubeSnapshot(ytKey, '2028-02-29').unitsUsed, 0);
});

test('xSettle with prototype-chain ids returns false and leaves the ledger intact', () => {
  const directory = tempDir();
  const store = new FileQuotaStore({ directory });
  const key = fingerprint('x', 'proto-token');
  const reservation = store.xReserve(key, '2026-12-25',
    { costMicroUsd: 5_000, budgetMicroUsd: 12_000 });
  for (const bogus of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf']) {
    assert.equal(store.xSettle(key, bogus), false);
  }
  const view = store.xSnapshot(key, '2026-12-25');
  assert.equal(view.spentMicroUsd, 0);
  assert.equal(view.reservedMicroUsd, 5_000);
  // The real reservation still settles normally afterwards.
  assert.equal(store.xSettle(key, reservation), true);
  assert.equal(store.xSnapshot(key, '2026-12-25').spentMicroUsd, 5_000);
});

test('file quota store quarantine explicitly isolates a corrupt quota.json', () => {
  const directory = tempDir();
  const store = new FileQuotaStore({ directory });
  const key = fingerprint('youtube', 'quarantine-key');
  const limits = { dailyUnitLimit: 10, dailySearchLimit: 2 };
  // No file yet: quarantine is a no-op returning null.
  assert.equal(store.quarantine(), null);
  store.youtubeSpend(key, '2026-12-25', { units: 3, ...limits });
  writeFileSync(store.quotaPath, 'corrupted');
  // Corruption is refused, never silently overwritten or auto-deleted.
  assert.throws(() => store.youtubeSnapshot(key, '2026-12-25'), StateCorruptionError);
  assert.equal(existsSync(store.quotaPath), true);
  const target = store.quarantine();
  assert.match(target, /quota\.json\.corrupt-/);
  assert.equal(existsSync(store.quotaPath), false);
  assert.equal(readFileSync(target, 'utf8'), 'corrupted');
  // After explicit quarantine the store starts empty and is usable again.
  assert.equal(store.youtubeSnapshot(key, '2026-12-25').unitsUsed, 0);
  store.youtubeSpend(key, '2026-12-25', { units: 1, ...limits });
  assert.equal(store.youtubeSnapshot(key, '2026-12-25').unitsUsed, 1);
});

test('file x quota date regression never reopens an older budget', () => {
  const directory = tempDir();
  const store = new FileQuotaStore({ directory });
  const key = fingerprint('x', 'file-rollback-token');
  const reservation = store.xReserve(key, '2026-12-26',
    { costMicroUsd: 5_000, budgetMicroUsd: 6_000 });
  assert.equal(store.xSettle(key, reservation), true);
  // Snapshot with a regressed date returns the newer day's view, not zero.
  assert.deepEqual(store.xSnapshot(key, '2026-12-25'),
    { spentMicroUsd: 5_000, reservedMicroUsd: 0 });
  // Reserving against the regressed date is refused, ledger untouched.
  assert.throws(
    () => store.xReserve(key, '2026-12-25',
      { costMicroUsd: 6_000, budgetMicroUsd: 6_000 }),
    /date regression/,
  );
  assert.deepEqual(store.xSnapshot(key, '2026-12-26'),
    { spentMicroUsd: 5_000, reservedMicroUsd: 0 });
  // A strictly newer date still starts a fresh budget.
  const next = store.xReserve(key, '2026-12-27',
    { costMicroUsd: 6_000, budgetMicroUsd: 6_000 });
  assert.equal(store.xSettle(key, next), true);
  assert.equal(store.xSnapshot(key, '2026-12-27').spentMicroUsd, 6_000);
});

test('file x quota regression is still refused after the newer day is pruned', () => {
  const directory = tempDir();
  const store = new FileQuotaStore({ directory });
  const key = fingerprint('x', 'file-prune-token');
  const reservation = store.xReserve(key, '2026-12-26',
    { costMicroUsd: 5_000, budgetMicroUsd: 6_000 });
  store.xSettle(key, reservation);
  // A future snapshot prunes the settled 12-26 day; latestDateKey must
  // persist on disk so the guard survives the prune.
  assert.deepEqual(store.xSnapshot(key, '2026-12-28'),
    { spentMicroUsd: 0, reservedMicroUsd: 0 });
  const payload = JSON.parse(readFileSync(store.quotaPath, 'utf8')).payload;
  assert.equal(payload.x[key].days['2026-12-26'], undefined);
  assert.equal(payload.x[key].latestDateKey, '2026-12-28');
  // Rolling back to the pruned day (or any day before latest) is refused.
  for (const old of ['2026-12-26', '2026-12-27']) {
    assert.throws(
      () => store.xReserve(key, old, { costMicroUsd: 1, budgetMicroUsd: 6_000 }),
      /date regression/,
    );
  }
  assert.deepEqual(store.xSnapshot(key, '2026-12-26'),
    { spentMicroUsd: 0, reservedMicroUsd: 0 });
});

test('x ledger without latestDateKey derives it from days and reservations', () => {
  const directory = tempDir();
  const store = new FileQuotaStore({ directory });
  const key = fingerprint('x', 'legacy-token');
  // File shape written before latestDateKey existed.
  writeEnvelope(store.quotaPath, 'quota-ledgers', {
    youtube: {},
    x: {
      [key]: {
        days: { '2026-12-26': { spentMicroUsd: 5_000 } },
        reservations: {
          r1: { dateKey: '2026-12-27', costMicroUsd: 1_000, createdAtMs: Date.now() },
        },
      },
    },
  });
  // Derived latest is the reservation day; older dates are regressed.
  assert.deepEqual(store.xSnapshot(key, '2026-12-26'),
    { spentMicroUsd: 0, reservedMicroUsd: 1_000 });
  assert.throws(
    () => store.xReserve(key, '2026-12-26',
      { costMicroUsd: 1, budgetMicroUsd: 6_000 }),
    /date regression/,
  );
  // The derived value is persisted on write.
  const payload = JSON.parse(readFileSync(store.quotaPath, 'utf8')).payload;
  assert.equal(payload.x[key].latestDateKey, '2026-12-27');
  // Malformed latestDateKey values are corruption, never a silent reset.
  for (const bad of ['2026-13-01', 'not-a-date', 42, {}]) {
    writeEnvelope(store.quotaPath, 'quota-ledgers', {
      youtube: {},
      x: { [key]: { days: {}, reservations: {}, latestDateKey: bad } },
    });
    assert.throws(() => store.xSnapshot(key, '2026-12-25'), StateCorruptionError);
  }
});

test('x adapter with quotaStore refuses spends after a clock rollback', async () => {
  const directory = tempDir();
  const store = new FileQuotaStore({ directory });
  let now = new Date('2026-12-26T12:00:00Z');
  const config = mergeConfig({ x: { enabled: true, dailyBudgetUsd: 0.01, ownedReadsOnly: false } });
  const okFetch = async (url, options) => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () => JSON.stringify({ url: String(url), method: options.method }),
  });
  const x = new XAdapter({
    bearerToken: 'x-file-rollback-token', fetchImpl: okFetch, config,
    safetyGate: new SafetyGate(), now: () => now, quotaStore: store,
  });
  await x.getOwnPosts('123', 1);
  assert.equal(x.spentUsd, 0.005);
  // Clock rollback: getters return the newer day, reserve is refused.
  now = new Date('2026-12-25T12:00:00Z');
  assert.equal(x.spentUsd, 0.005);
  await assert.rejects(() => x.getOwnPosts('123', 1), /date regression/);
  assert.equal(x.spentUsd, 0.005);
  // A strictly newer date starts a fresh budget again.
  now = new Date('2026-12-27T12:00:00Z');
  assert.equal(x.spentUsd, 0);
  await x.getOwnPosts('123', 1);
  assert.equal(x.spentUsd, 0.005);
});

test('dateKeys with years below 100 are validated as real calendar dates', () => {
  const directory = tempDir();
  const store = new FileQuotaStore({ directory });
  const key = fingerprint('youtube', 'ancient-key');
  // Year 0 is a leap year in the proleptic Gregorian calendar.
  assert.equal(store.youtubeSnapshot(key, '0000-02-29').unitsUsed, 0);
  assert.equal(store.youtubeSnapshot(key, '0099-01-01').dateKey, '0099-01-01');
  // 99 and 1900 are not leap years.
  assert.throws(() => store.youtubeSnapshot(key, '0099-02-29'), TypeError);
  assert.throws(() => store.youtubeSnapshot(key, '1900-02-29'), TypeError);
});
