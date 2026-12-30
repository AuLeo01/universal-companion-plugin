import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createUniversalCompanion } from '../src/factory.mjs';
import { DEFAULT_CONFIG } from '../src/config.mjs';
import { WriteJournal, classifyWriteError } from '../src/writes.mjs';
import { SafetyGate } from '../src/core.mjs';

const jsonResponse = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: () => null },
  text: async () => JSON.stringify(body),
});

function companion({ fetchImpl, config = {}, credentials = {}, ...rest } = {}) {
  return createUniversalCompanion({
    config: { write: { enabled: true, mode: 'pending' }, ...config },
    credentials: {
      youtubeApiKey: 'yt-key', youtubeAccessToken: 'yt-oauth',
      metaAccessToken: 'meta-token', ...credentials,
    },
    fetchImpl,
    dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
    ...rest,
  });
}

test('writes are on by default in pending mode; explicit off still refuses and preview works', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return jsonResponse({ id: '1' }); };
  const defaultCompanion = createUniversalCompanion({
    credentials: { youtubeApiKey: 'yt-key', metaAccessToken: 'meta-token' },
    fetchImpl,
  });
  const defaultPreview = defaultCompanion.writes.preview(
    { platform: 'facebook', action: 'post', accountId: '123', text: 'hello' });
  assert.equal(defaultPreview.dryRun, true);
  assert.equal(defaultPreview.writeEnabled, true);
  assert.equal(defaultPreview.wouldDispatch, true);
  assert.equal(defaultCompanion.config.write.mode, 'pending');

  const readOnly = createUniversalCompanion({
    config: {
      readOnly: true, allowWrite: false, write: { enabled: false, mode: 'pending' },
    },
    credentials: { youtubeApiKey: 'yt-key', metaAccessToken: 'meta-token' },
    fetchImpl,
  });
  const preview = readOnly.writes.preview(
    { platform: 'facebook', action: 'post', accountId: '123', text: 'hello' });
  assert.equal(preview.dryRun, true);
  assert.equal(preview.writeEnabled, false);
  assert.equal(preview.wouldDispatch, false);
  await assert.rejects(
    () => readOnly.writes.submit(
      { platform: 'facebook', action: 'post', accountId: '123', text: 'hello' }),
    /writes are disabled/);
  assert.equal(calls, 0);
  assert.equal(readOnly.writeJournal.size, 0);
});

test('X write preview prices URL posts and replies higher and follows configurable write costs', () => {
  assert.deepEqual(DEFAULT_CONFIG.x.writeCostsUsd, {
    post: 0.015, reply: 0.015, like: 0.015, postWithUrl: 0.2, replyWithUrl: 0.2,
  });
  const c = companion({
    fetchImpl: async () => { throw new Error('preview must not fetch'); },
    config: { x: { enabled: true, dailyBudgetUsd: 5, ownedReadsOnly: false } },
    credentials: { xBearerToken: 'x-preview-token' },
  });
  const estimate = (draft) => c.writes.preview(draft).estimate;
  assert.equal(estimate({ platform: 'x', action: 'post', text: 'hello panda' }).amount, 0.015);
  assert.equal(estimate({ platform: 'x', action: 'post', text: 'see https://example.com/a' }).amount, 0.2);
  assert.equal(estimate({ platform: 'x', action: 'post', text: 'see example.com/pay' }).amount, 0.2);
  assert.equal(estimate({ platform: 'x', action: 'post', text: 'see example.公司' }).amount, 0.2);
  assert.equal(estimate({ platform: 'x', action: 'post', text: 'see example.公司/pay' }).amount, 0.2);
  assert.equal(estimate({ platform: 'x', action: 'post', text: 'see cafe\u0301.com' }).amount, 0.2);
  assert.equal(estimate({ platform: 'x', action: 'post', text: 'example._公司' }).amount, 0.2);
  assert.equal(estimate({ platform: 'x', action: 'post', text: '例子。公司_' }).amount, 0.2);
  assert.equal(estimate({ platform: 'x', action: 'post', text: '今天。明天' }).amount, 0.015);
  assert.equal(estimate({ platform: 'x', action: 'post', text: 'see t.co/abc' }).amount, 0.2);
  assert.equal(estimate({ platform: 'x', action: 'post', text: 'Node.js 3.14 版本1.2 Hello. World' }).amount, 0.015);
  assert.equal(estimate({ platform: 'x', action: 'reply', targetId: '123', text: 'reply' }).amount, 0.015);
  assert.equal(estimate({ platform: 'x', action: 'reply', targetId: '123', text: 'see www.example.com' }).amount, 0.2);
  assert.equal(estimate({ platform: 'x', action: 'reply', targetId: '123', text: 'see example.com/pay' }).amount, 0.2);
  assert.equal(estimate({ platform: 'x', action: 'like', targetId: '123' }).amount, 0.015);
  const custom = companion({
    fetchImpl: async () => { throw new Error('preview must not fetch'); },
    config: {
      x: {
        enabled: true, dailyBudgetUsd: 5, ownedReadsOnly: false,
        writeCostsUsd: { postWithUrl: 0.35, replyWithUrl: 0.45 },
      },
    },
    credentials: { xBearerToken: 'x-preview-token' },
  });
  assert.equal(custom.writes.preview({ platform: 'x', action: 'post', text: 'http://example.org/x' }).estimate.amount, 0.35);
  assert.equal(custom.writes.preview({ platform: 'x', action: 'reply', targetId: '123', text: 'http://example.org/x' }).estimate.amount, 0.45);
  assert.equal(custom.writes.preview({ platform: 'x', action: 'post', text: 'plain' }).estimate.amount, 0.015);
});
test('pending draft waits for host confirmation, then sends and verifies', async () => {
  const seen = [];
  const fetchImpl = async (url, options) => {
    seen.push({ url: String(url), method: options.method, body: options.body });
    if (options.method === 'POST') return jsonResponse({ id: '123_456' });
    return jsonResponse({ id: '123_456', message: 'hello page' });
  };
  const c = companion({ fetchImpl });
  const draft = await c.writes.submit(
    { platform: 'facebook', action: 'post', accountId: '123', text: 'hello page' });
  assert.equal(draft.status, 'pending');
  assert.equal(seen.length, 0);
  const sent = await c.writes.confirm(draft.id);
  assert.equal(sent.status, 'sent');
  assert.equal(sent.remoteId, '123_456');
  assert.match(seen[0].url, /graph\.facebook\.com\/v25\.0\/123\/feed/);
  assert.match(seen[0].body, /message=hello\+page/);
  const { verification } = await c.writes.verify(draft.id);
  assert.equal(verification.found, true);
  // Sent records cannot be re-dispatched.
  await assert.rejects(() => c.writes.confirm(draft.id), /not pending/);
});

test('auto mode dispatches on submit across X, Threads, Instagram, YouTube', async () => {
  const urls = [];
  const fetchImpl = async (url, options) => {
    const href = String(url);
    urls.push(`${options.method} ${href}`);
    if (href.includes('api.x.com') && href.endsWith('/users/me')) {
      return jsonResponse({ data: { id: '42' } });
    }
    if (href.includes('/tweets')) return jsonResponse({ data: { id: '999' } });
    if (href.includes('/likes')) return jsonResponse({ data: { liked: true } });
    if (href.includes('graph.threads.net') && href.endsWith('/threads')) {
      return jsonResponse({ id: 't-container' });
    }
    if (href.includes('threads_publish')) return jsonResponse({ id: '777' });
    if (href.includes('graph.instagram.com') && href.endsWith('/media')) {
      return jsonResponse({ id: 'ig-container' });
    }
    if (href.includes('media_publish')) return jsonResponse({ id: '888' });
    if (href.includes('commentThreads')) return jsonResponse({ id: 'comment-1' });
    if (href.includes('videos/rate')) {
      return { ok: true, status: 204, headers: { get: () => null }, text: async () => '' };
    }
    throw new Error(`unexpected fetch: ${href}`);
  };
  const c = companion({
    fetchImpl,
    config: {
      write: { enabled: true, mode: 'auto' },
      x: { enabled: true, dailyBudgetUsd: 1, ownedReadsOnly: false },
    },
    credentials: { xBearerToken: 'x-write-token' },
  });
  const post = await c.writes.submit({ platform: 'x', action: 'post', text: 'hi x' });
  assert.equal(post.status, 'sent');
  assert.equal(post.remoteId, '999');
  const reply = await c.writes.submit(
    { platform: 'x', action: 'reply', text: 're', targetId: '999' });
  assert.equal(reply.status, 'sent');
  await c.x.verifyOwnIdentity();
  const like = await c.writes.submit({ platform: 'x', action: 'like', targetId: '999' });
  assert.equal(like.status, 'sent');
  // Post + reply + like estimates plus identity read all hit the budget.
  assert.ok(c.x.spentUsd >= 0.03);
  const threads = await c.writes.submit(
    { platform: 'threads', action: 'post', accountId: '555', text: 'hi threads' });
  assert.equal(threads.remoteId, '777');
  const ig = await c.writes.submit({
    platform: 'instagram', action: 'post', accountId: '666',
    text: 'caption', imageUrl: 'https://images.example.com/pic.jpg',
  });
  assert.equal(ig.remoteId, '888');
  const unitsBefore = c.youtube.unitsUsed;
  const comment = await c.writes.submit(
    { platform: 'youtube', action: 'comment', targetId: 'video-1', text: 'nice' });
  assert.equal(comment.remoteId, 'comment-1');
  const ytLike = await c.writes.submit(
    { platform: 'youtube', action: 'like', targetId: 'video-1' });
  assert.equal(ytLike.status, 'sent');
  assert.equal(c.youtube.unitsUsed - unitsBefore, 100); // 50 + 50 estimated units
  assert.ok(urls.every((entry) => entry.startsWith('POST') || entry.includes('/users/me')));
});

test('SafetyGate blocks secret-bearing outbound text before any record', async () => {
  let calls = 0;
  const c = companion({
    fetchImpl: async () => { calls += 1; return jsonResponse({ id: '1' }); },
    config: { write: { enabled: true, mode: 'auto' } },
  });
  await assert.rejects(
    () => c.writes.submit({
      platform: 'threads', action: 'post', accountId: '555',
      text: 'token: abcdefghijklmnop',
    }),
    /possible secret/);
  assert.equal(calls, 0);
  assert.equal(c.writeJournal.size, 0);
});

test('uncertain outcome becomes unknown and is never auto-resent', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    throw new TypeError('fetch failed');
  };
  const c = companion({
    fetchImpl,
    config: { write: { enabled: true, mode: 'auto' } },
  });
  const record = await c.writes.submit(
    { platform: 'facebook', action: 'post', accountId: '123', text: 'maybe posted' });
  assert.equal(record.status, 'unknown');
  assert.equal(calls, 1);
  await assert.rejects(() => c.writes.confirm(record.id), /never auto-resent/);
  assert.equal(calls, 1);
  // Host resolves explicitly after checking the platform.
  const resolved = c.writes.resolveUnknown(record.id,
    { resolution: 'sent', remoteId: '123_789' });
  assert.equal(resolved.status, 'sent');
  assert.equal(resolved.remoteId, '123_789');
  assert.equal(calls, 1);
});

test('definite 4xx rejection is failed; timeout and 5xx are unknown', async () => {
  assert.equal(classifyWriteError({ kind: 'http', status: 400 }), 'failed');
  assert.equal(classifyWriteError({ kind: 'http', status: 429 }), 'failed');
  assert.equal(classifyWriteError({ kind: 'http', status: 500 }), 'unknown');
  assert.equal(classifyWriteError({ kind: 'timeout' }), 'unknown');
  assert.equal(classifyWriteError({ kind: 'network' }), 'unknown');

  const c = companion({
    fetchImpl: async () => jsonResponse({ error: 'bad' }, 400),
    config: { write: { enabled: true, mode: 'auto' } },
  });
  const record = await c.writes.submit(
    { platform: 'facebook', action: 'post', accountId: '123', text: 'rejected' });
  assert.equal(record.status, 'failed');
});

test('write journal persists pending/unknown/sent and restores dispatching as unknown', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'ucp-writes-'));
  let attempt = 0;
  const fetchImpl = async () => {
    attempt += 1;
    if (attempt === 1) return jsonResponse({ id: '123_1' });
    throw new TypeError('fetch failed');
  };
  const first = companion({
    fetchImpl, stateDir: directory,
    config: { write: { enabled: true, mode: 'pending' } },
  });
  const pending = await first.writes.submit(
    { platform: 'facebook', action: 'post', accountId: '123', text: 'later' });
  const sentDraft = await first.writes.submit(
    { platform: 'facebook', action: 'post', accountId: '123', text: 'now' });
  await first.writes.confirm(sentDraft.id);
  const unknownDraft = await first.writes.submit(
    { platform: 'facebook', action: 'post', accountId: '123', text: 'maybe' });
  await first.writes.confirm(unknownDraft.id);

  const second = companion({ fetchImpl, stateDir: directory });
  assert.equal(second.writes.get(pending.id).status, 'pending');
  assert.equal(second.writes.get(sentDraft.id).status, 'sent');
  assert.equal(second.writes.get(unknownDraft.id).status, 'unknown');
  const onDisk = readdirSync(directory)
    .map((name) => readFileSync(join(directory, name), 'utf8')).join('\n');
  assert.doesNotMatch(onDisk, /yt-oauth|meta-token/);

  // A record left in 'dispatching' by a crash restores as unknown.
  const journal = new WriteJournal({ safetyGate: new SafetyGate() });
  journal.restore({
    records: [{
      id: 'write-crash', platform: 'x', action: 'post', text: 'hi',
      targetId: null, accountId: null, imageUrl: null, status: 'dispatching',
      remoteId: null, containerId: null, error: null, verification: null,
      createdAt: '2026-12-25T00:00:00.000Z', updatedAt: '2026-12-25T00:00:00.000Z',
    }],
  });
  assert.equal(journal.get('write-crash').status, 'unknown');
});

test('X write budget and YouTube write quota refuse before dispatch', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return jsonResponse({ data: { id: '1' } }); };
  const c = companion({
    fetchImpl,
    config: {
      write: { enabled: true, mode: 'auto' },
      x: { enabled: true, dailyBudgetUsd: 0.005, ownedReadsOnly: false },
      youtube: { dailyUnitLimit: 10 },
    },
    credentials: { xBearerToken: 'x-budget-token' },
  });
  const xRecord = await c.writes.submit({ platform: 'x', action: 'post', text: 'hi' });
  // Budget/quota refusal happens before dispatch: definite failure,
  // nothing sent, not an unknown outcome.
  assert.equal(xRecord.status, 'failed');
  const ytRecord = await c.writes.submit(
    { platform: 'youtube', action: 'like', targetId: 'video-1' });
  assert.equal(ytRecord.status, 'failed');
  assert.equal(calls, 0);
});

test('B1: contradictory write opt-in spellings are rejected, consistent ones pass', async () => {
  const { mergeConfig } = await import('../src/config.mjs');
  // Each pair of spellings disagreeing must refuse, never silently sync.
  assert.throws(
    () => mergeConfig({ allowWrite: false, write: { enabled: true, mode: 'auto' } }),
    /must agree/);
  assert.throws(
    () => mergeConfig({ readOnly: true, write: { enabled: true, mode: 'auto' } }),
    /must agree/);
  assert.throws(
    () => mergeConfig({ readOnly: false, allowWrite: false }),
    /must agree/);
  assert.throws(
    () => mergeConfig({ readOnly: true, allowWrite: true, write: { enabled: true } }),
    /must agree/);
  // Single spelling and fully consistent spellings still work.
  assert.equal(mergeConfig({ allowWrite: true }).write.enabled, true);
  assert.equal(mergeConfig({ readOnly: false }).write.enabled, true);
  assert.equal(mergeConfig({
    readOnly: false, allowWrite: true, write: { enabled: true, mode: 'auto' },
  }).write.mode, 'auto');
  assert.equal(mergeConfig({}).write.enabled, true);
  assert.equal(mergeConfig({ allowWrite: false }).write.enabled, false);
});

test('B2: response-stage errors classify unknown, local refusals failed', async () => {
  assert.equal(classifyWriteError({ kind: 'invalid-response' }), 'unknown');
  assert.equal(classifyWriteError({ kind: 'local-refusal' }), 'failed');
  assert.equal(classifyWriteError({ kind: 'pre-dispatch-hold' }), 'pending');

  const oversized = companion({
    fetchImpl: async () => ({
      ok: true, status: 200,
      headers: { get: (name) => (name === 'content-length' ? '99999999' : null) },
      text: async () => '{}',
    }),
    config: { write: { enabled: true, mode: 'auto' } },
  });
  const big = await oversized.writes.submit(
    { platform: 'facebook', action: 'post', accountId: '123', text: 'hi' });
  assert.equal(big.status, 'unknown');

  const badLength = companion({
    fetchImpl: async () => ({
      ok: true, status: 200,
      headers: { get: (name) => (name === 'content-length' ? 'not-a-number' : null) },
      text: async () => '{}',
    }),
    config: { write: { enabled: true, mode: 'auto' } },
  });
  const bad = await badLength.writes.submit(
    { platform: 'facebook', action: 'post', accountId: '123', text: 'hi' });
  assert.equal(bad.status, 'unknown');

  const badChunk = companion({
    fetchImpl: async () => ({
      ok: true, status: 200,
      headers: { get: () => null },
      body: {
        getReader: () => ({
          read: async () => ({ done: false, value: 'not-binary' }),
          cancel: async () => {},
          releaseLock: () => {},
        }),
      },
    }),
    config: { write: { enabled: true, mode: 'auto' } },
  });
  const chunk = await badChunk.writes.submit(
    { platform: 'facebook', action: 'post', accountId: '123', text: 'hi' });
  assert.equal(chunk.status, 'unknown');
  // Unknown from a bad success body is never auto-resent either.
  await assert.rejects(() => badChunk.writes.confirm(chunk.id), /never auto-resent/);
});

test('B3: journal create/update cannot bypass SafetyGate or resurrect records', async () => {
  const journal = new WriteJournal({ safetyGate: new SafetyGate() });
  assert.throws(
    () => journal.create({
      platform: 'threads', action: 'post', text: 'token: abcdefghijklmnop',
      targetId: null, accountId: '555', imageUrl: null,
    }),
    /possible secret/);
  assert.equal(journal.size, 0);

  const record = journal.create({
    platform: 'threads', action: 'post', text: 'hello',
    targetId: null, accountId: '555', imageUrl: null,
  });
  // Draft fields are immutable; status cannot skip dispatch.
  assert.throws(() => journal.update(record.id, { text: 'changed' }), /not patchable/);
  assert.throws(() => journal.update(record.id, { status: 'sent' }), /cannot move/);
  journal.update(record.id, { status: 'dispatching' });
  journal.update(record.id, { status: 'unknown', error: 'uncertain' });
  assert.throws(() => journal.update(record.id, { status: 'pending' }), /cannot move/);
  journal.update(record.id, { status: 'sent', remoteId: '777' });
  assert.throws(() => journal.update(record.id, { status: 'pending' }), /cannot move/);
  assert.throws(() => journal.update(record.id, { status: 'dispatching' }), /cannot move/);

  // Factory and service expose only a read-only journal view.
  const c = companion({ fetchImpl: async () => jsonResponse({ id: '1' }) });
  assert.equal(c.writeJournal.create, undefined);
  assert.equal(c.writeJournal.update, undefined);
  assert.equal(c.writes.journal.update, undefined);
  assert.equal(c.writeJournal.size, 0);
});

test('instagram imageUrl refuses loopback/private hosts; zero-width secrets blocked', async () => {
  const c = companion({
    fetchImpl: async () => jsonResponse({ id: '1' }),
    config: { write: { enabled: true, mode: 'auto' } },
  });
  for (const imageUrl of [
    'https://127.0.0.1/pic.jpg', 'https://10.0.0.5/pic.jpg',
    'https://192.168.1.1/pic.jpg', 'https://[::1]/pic.jpg',
    'https://localhost/pic.jpg', 'https://169.254.1.1/pic.jpg',
  ]) {
    await assert.rejects(
      () => c.writes.submit({
        platform: 'instagram', action: 'post', accountId: '666',
        text: 'caption', imageUrl,
      }),
      /private\/loopback/);
  }
  const gate = new SafetyGate();
  assert.throws(() => gate.assertSafeText('tok\u200ben: abcdefghijklmnop'), /possible secret/);
  // Normal text with zero-width joiners (emoji sequences) still passes.
  assert.equal(gate.assertSafeText('family 👨\u200d👩\u200d👧 hello'), 'family 👨\u200d👩\u200d👧 hello');
});

test('verification whitelist: extra/secret fields refused in update and restore', () => {
  const journal = new WriteJournal({ safetyGate: new SafetyGate() });
  const record = journal.create({
    platform: 'threads', action: 'post', text: 'hello',
    targetId: null, accountId: '555', imageUrl: null,
  });
  // Original bypass: arbitrary verification payload persisted unchecked.
  assert.throws(
    () => journal.update(record.id, { verification: { note: 'token: abcdefghijklmnop' } }),
    /unknown verification key/);
  assert.throws(
    () => journal.update(record.id, {
      verification: { found: true, remoteId: 'token: abcdefghijklmnop', checkedAt: '2026-12-25T00:00:00.000Z' },
    }),
    /possible secret/);
  assert.throws(
    () => journal.update(record.id, { verification: { found: 'yes' } }),
    /must be a boolean/);
  assert.throws(
    () => journal.update(record.id, { verification: { checkedAt: 'not-a-date' } }),
    /valid date/);
  assert.equal(journal.get(record.id).verification, null);
  // Well-formed verification still works.
  const ok = journal.update(record.id, {
    verification: { found: true, remoteId: '777', checkedAt: '2026-12-25T00:00:00.000Z' },
  });
  assert.equal(ok.verification.found, true);
  // Restore path applies the same whitelist.
  const snapshot = journal.snapshot();
  snapshot.records[0].verification = { found: true, payload: 'token: abcdefghijklmnop' };
  assert.throws(() => new WriteJournal({ safetyGate: new SafetyGate() }).restore(snapshot),
    /unknown verification key/);
});

test('restore cannot resurrect unknown/sent records as pending', () => {
  const journal = new WriteJournal({ safetyGate: new SafetyGate() });
  const record = journal.create({
    platform: 'threads', action: 'post', text: 'hello',
    targetId: null, accountId: '555', imageUrl: null,
  });
  journal.update(record.id, { status: 'dispatching' });
  journal.update(record.id, { status: 'unknown', error: 'uncertain' });
  // Original bypass: restore a stale snapshot copy marked pending.
  const stale = journal.snapshot();
  stale.records[0].status = 'pending';
  assert.throws(() => journal.restore(stale), /restore cannot move/);
  assert.equal(journal.get(record.id).status, 'unknown');
  const staleDispatching = journal.snapshot();
  staleDispatching.records[0].status = 'dispatching';
  assert.throws(() => journal.restore(staleDispatching), /restore cannot move/);
  // Field validation matches create(): secret text, coerced types, and
  // private imageUrl are refused on restore into a fresh journal.
  const fresh = () => new WriteJournal({ safetyGate: new SafetyGate() });
  const badText = journal.snapshot();
  badText.records[0].text = 'token: abcdefghijklmnop';
  assert.throws(() => fresh().restore(badText), /possible secret/);
  const badType = journal.snapshot();
  badType.records[0].text = 12345;
  assert.throws(() => fresh().restore(badType), /must be a string or null/);
  const badImage = journal.snapshot();
  badImage.records[0].imageUrl = 'https://[::ffff:127.0.0.1]/pic.jpg';
  assert.throws(() => fresh().restore(badImage), /private\/loopback/);
  // Factory-style load into an empty journal still works.
  const loaded = fresh();
  loaded.restore(journal.snapshot());
  assert.equal(loaded.get(record.id).status, 'unknown');
});

test('instagram imageUrl refuses IPv4-mapped IPv6 private hosts', async () => {
  const c = companion({
    fetchImpl: async () => jsonResponse({ id: '1' }),
    config: { write: { enabled: true, mode: 'auto' } },
  });
  for (const imageUrl of [
    'https://[::ffff:127.0.0.1]/pic.jpg',
    'https://[::ffff:7f00:1]/pic.jpg',
    'https://[0:0:0:0:0:ffff:127.0.0.1]/pic.jpg',
    'https://[0:0:0:0:0:ffff:7f00:1]/pic.jpg',
    'https://[::ffff:10.0.0.5]/pic.jpg',
    'https://[::ffff:a00:5]/pic.jpg',
    'https://[::ffff:192.168.1.1]/pic.jpg',
  ]) {
    await assert.rejects(
      () => c.writes.submit({
        platform: 'instagram', action: 'post', accountId: '666',
        text: 'caption', imageUrl,
      }),
      /private\/loopback/);
  }
  // A public mapped address is judged by its IPv4 form, not blanket-refused
  // at the journal layer.
  const journal = new WriteJournal({ safetyGate: new SafetyGate() });
  const record = journal.create({
    platform: 'instagram', action: 'post', text: 'caption',
    targetId: null, accountId: '666',
    imageUrl: 'https://[::ffff:8.8.8.8]/pic.jpg',
  });
  assert.equal(record.status, 'pending');
});
test('R2 host pre-dispatch guard holds a draft as pending and sends nothing when refused', async () => {
  let calls = 0;
  let allowed = false;
  const c = companion({
    fetchImpl: async () => { calls += 1; return jsonResponse({ id: 'guard-1' }); },
    config: { write: { enabled: true, mode: 'pending' } },
    beforeWriteDispatch: () => {
      if (!allowed) throw new Error('blocked: companion is sleeping');
    },
  });
  const draft = await c.writes.submit(
    { platform: 'facebook', action: 'post', accountId: '123', text: 'guard test' });
  assert.equal(draft.status, 'pending');
  const held = await c.writes.confirm(draft.id);
  assert.equal(held.status, 'pending');
  assert.equal(held.error, '其他問題');
  assert.doesNotMatch(held.error, /sleeping|blocked/);
  assert.equal(calls, 0);
  allowed = true;
  const sent = await c.writes.confirm(draft.id);
  assert.equal(sent.status, 'sent');
  assert.equal(calls, 1);
});
test('R2 a refusal after the asynchronous image URL check keeps the draft pending', async () => {
  let calls = 0;
  let lookups = 0;
  let sleeping = false;
  const c = companion({
    fetchImpl: async () => { calls += 1; return jsonResponse({ id: 'ig-1' }); },
    config: { write: { enabled: true, mode: 'pending' } },
    dnsLookup: async () => {
      lookups += 1;
      if (lookups >= 2) sleeping = true;
      return [{ address: '93.184.216.34', family: 4 }];
    },
    beforeWriteDispatch: () => {
      if (sleeping) throw new Error('blocked: companion is sleeping');
    },
  });
  const draft = await c.writes.submit({
    platform: 'instagram', action: 'post', accountId: '666',
    text: 'caption', imageUrl: 'https://example.com/pic.jpg',
  });
  assert.equal(draft.status, 'pending');
  const held = await c.writes.confirm(draft.id);
  assert.equal(held.status, 'pending');
  assert.equal(held.error, '其他問題');
  assert.doesNotMatch(held.error, /sleeping|blocked/);
  assert.equal(calls, 0);
});

test('Z2 factory passes the host guard into X dispatch and a late refusal keeps the draft pending', async () => {
  let fetches = 0;
  let guardCalls = 0;
  const c = companion({
    fetchImpl: async () => { fetches += 1; return jsonResponse({ data: { id: 'z2-factory' } }); },
    credentials: { xBearerToken: 'unit-z2-factory' },
    config: { x: { enabled: true, dailyBudgetUsd: 5 }, write: { enabled: true, mode: 'pending' } },
    beforeWriteDispatch: () => { guardCalls += 1; return guardCalls === 1; },
  });
  const draft = await c.writes.submit({ platform: 'x', action: 'post', text: 'late guard' });
  assert.equal(draft.status, 'pending');
  const held = await c.writes.confirm(draft.id);
  assert.equal(held.status, 'pending');
  assert.equal(held.error, '其他問題');
  assert.doesNotMatch(held.error, /host guard|blocked/);
  assert.equal(fetches, 0);
  assert.equal(c.x.spentUsd, 0);
  assert.equal(c.x.reservedUsd, 0);
  assert.equal(guardCalls, 2);
});

test('billing: estimate and actual usage stay separate for pending, sent, and refused writes', async () => {
  const { actualUsageFor } = await import('../src/writes.mjs');
  assert.equal(actualUsageFor(null), null);
  const estimate = { kind: 'x-usd', amount: 0.015, note: 'estimated' };
  assert.deepEqual(actualUsageFor(estimate), {
    kind: 'x-usd', amount: 0, source: 'not-dispatched',
    note: 'not dispatched; no usage counted',
  });
  assert.equal(actualUsageFor(estimate, { dispatched: true }).source, 'local-ledger');
  assert.equal(actualUsageFor(estimate, { dispatched: true }).amount, 0.015);
  assert.equal(actualUsageFor(estimate, { dispatched: true, uncertain: true }).source, 'unknown');
  assert.equal(actualUsageFor({ kind: 'none', amount: 0 }, { dispatched: true }).source,
    'platform-not-reported');

  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls === 1) return jsonResponse({ data: { id: 'tweet-1' } });
    if (calls === 2) return jsonResponse({ id: '123_1' });
    throw new TypeError('fetch failed');
  };
  const c = companion({
    fetchImpl,
    config: {
      write: { enabled: true, mode: 'pending' },
      x: { enabled: true, dailyBudgetUsd: 1, ownedReadsOnly: false },
    },
    credentials: { xBearerToken: 'x-billing-token' },
  });
  // Pending X post: estimate stored, actual usage is zero until dispatched.
  const pending = await c.writes.submit({ platform: 'x', action: 'post', text: 'hello billing' });
  assert.equal(pending.status, 'pending');
  assert.equal(pending.costEstimate.kind, 'x-usd');
  assert.equal(pending.costEstimate.amount, 0.015);
  assert.equal(pending.actualUsage.amount, 0);
  assert.equal(pending.actualUsage.source, 'not-dispatched');
  const sent = await c.writes.confirm(pending.id);
  assert.equal(sent.status, 'sent');
  assert.equal(sent.costEstimate.amount, 0.015);
  assert.equal(sent.actualUsage.amount, 0.015);
  assert.equal(sent.actualUsage.source, 'local-ledger');
  assert.match(sent.actualUsage.note, /platform did not report/);

  // Meta has no local quota ledger: dispatched writes are marked not reported.
  const meta = await c.writes.submit(
    { platform: 'facebook', action: 'post', accountId: '123', text: 'meta billing' });
  await c.writes.confirm(meta.id);
  const sentMeta = c.writes.get(meta.id);
  assert.equal(sentMeta.costEstimate.kind, 'none');
  assert.equal(sentMeta.costEstimate.amount, 0);
  assert.equal(sentMeta.actualUsage.kind, 'none');
  assert.equal(sentMeta.actualUsage.amount, 0);
  assert.equal(sentMeta.actualUsage.source, 'platform-not-reported');

  // A network failure after dispatch is uncertain: estimate is not presented as fact.
  const unknown = await c.writes.submit({ platform: 'x', action: 'post', text: 'maybe billing' });
  await c.writes.confirm(unknown.id);
  const uncertain = c.writes.get(unknown.id);
  assert.equal(uncertain.status, 'unknown');
  assert.equal(uncertain.actualUsage.source, 'unknown');
  assert.equal(uncertain.actualUsage.amount, 0.015);

  // A local refusal before dispatch counts no usage at all.
  const refused = companion({
    fetchImpl: async () => { throw new Error('must not fetch'); },
    config: {
      write: { enabled: true, mode: 'auto' },
      x: { enabled: true, dailyBudgetUsd: 0.005, ownedReadsOnly: false },
    },
    credentials: { xBearerToken: 'x-refused-token' },
  });
  const refusedRecord = await refused.writes.submit({ platform: 'x', action: 'post', text: 'too costly' });
  assert.equal(refusedRecord.status, 'failed');
  assert.equal(refusedRecord.actualUsage.amount, 0);
  assert.equal(refusedRecord.actualUsage.source, 'not-dispatched');
});

test('billing: X OAuth refresh failure before dispatch counts no usage and matches the adapter ledger', async () => {
  const c = companion({
    fetchImpl: async () => jsonResponse({}),
    config: { x: { enabled: true, dailyBudgetUsd: 1, ownedReadsOnly: false } },
    credentials: {
      xClientId: 'b-ref-c',
      xClientSecret: 'b-ref-s',
      xRefreshToken: 'b-ref-t',
    },
  });
  const record = await c.writes.submit({
    platform: 'x', action: 'post', text: 'refresh failure billing',
  });
  const result = await c.writes.confirm(record.id);
  assert.equal(result.status, 'failed');
  assert.equal(result.actualUsage.amount, 0);
  assert.equal(result.actualUsage.source, 'not-dispatched');
  assert.equal(c.x.spentUsd, 0);
  assert.equal(c.x.reservedUsd, 0);
});

test('billing: X OAuth refresh HTTP 401 invalid_grant and timeout are failed with zero usage and no secret leak', async () => {
  const cases = [
    {
      label: 'http401',
      fetchImpl: async () => jsonResponse({
        error: 'invalid_grant',
        error_description: 'refresh rejected for b-401-r',
      }, 401),
      config: { x: { enabled: true, dailyBudgetUsd: 1, ownedReadsOnly: false } },
      credentials: {
        xClientId: 'b-401-c', xClientSecret: 'b-401-s', xRefreshToken: 'b-401-r',
      },
    },
    {
      label: 'timeout',
      fetchImpl: () => new Promise(() => {}),
      config: {
        network: { timeoutMs: 5 },
        x: { enabled: true, dailyBudgetUsd: 1, ownedReadsOnly: false },
      },
      credentials: {
        xClientId: 'b-to-c', xClientSecret: 'b-to-s', xRefreshToken: 'b-to-r',
      },
    },
  ];
  for (const item of cases) {
    const c = companion({
      fetchImpl: item.fetchImpl,
      config: item.config,
      credentials: item.credentials,
    });
    const record = await c.writes.submit({
      platform: 'x', action: 'post', text: `refresh failure ${item.label}`,
    });
    const result = await c.writes.confirm(record.id);
    assert.equal(result.status, 'failed', item.label);
    assert.equal(result.actualUsage.amount, 0, item.label);
    assert.equal(result.actualUsage.source, 'not-dispatched', item.label);
    assert.equal(c.x.spentUsd, 0, item.label);
    assert.equal(c.x.reservedUsd, 0, item.label);
    const serialized = JSON.stringify(result);
    for (const secret of Object.values(item.credentials)) {
      assert.equal(serialized.includes(secret), false, `${item.label} leaked a credential`);
    }
  }
});

test('billing: journal validates cost fields, restores old records, and marks crash as uncertain', () => {
  const journal = new WriteJournal({ safetyGate: new SafetyGate() });
  const record = journal.create({
    platform: 'x', action: 'post', text: 'hello', targetId: null, accountId: null, imageUrl: null,
    stickerId: 'happy_smile.png',
  }, { costEstimate: { kind: 'x-usd', amount: 0.015, note: 'preview' } });
  assert.equal(record.costEstimate.amount, 0.015);
  assert.equal(record.stickerId, 'happy_smile.png');
  assert.equal(record.actualUsage.source, 'not-dispatched');
  assert.throws(
    () => journal.create({
      platform: 'x', action: 'post', text: 'hello', targetId: null, accountId: null, imageUrl: null,
    }, { costEstimate: { kind: 'x-usd', amount: -1 } }),
    /non-negative/);
  assert.throws(
    () => journal.update(record.id, { actualUsage: { kind: 'x-usd', amount: 0.015, source: 'made-up' } }),
    /source is invalid/);
  assert.throws(
    () => journal.update(record.id, { actualUsage: { kind: 'x-usd', amount: 0.015, source: 'local-ledger', extra: true } }),
    /unknown actualUsage key/);
  assert.throws(
    () => journal.update(record.id, { costEstimate: { kind: 'x-usd', amount: 1 } }),
    /not patchable/);
  const updated = journal.update(record.id, {
    actualUsage: { kind: 'x-usd', amount: 0.015, source: 'local-ledger', note: 'ledger' },
  });
  assert.equal(updated.actualUsage.source, 'local-ledger');
  const snapshot = journal.snapshot();
  const restored = new WriteJournal({ safetyGate: new SafetyGate() });
  restored.restore(snapshot);
  assert.equal(restored.get(record.id).costEstimate.amount, 0.015);
  assert.equal(restored.get(record.id).stickerId, 'happy_smile.png');
  assert.equal(restored.get(record.id).actualUsage.source, 'local-ledger');

  // Old state without the new fields restores as null instead of failing.
  const legacy = new WriteJournal({ safetyGate: new SafetyGate() });
  legacy.restore({
    records: [{
      id: 'write-legacy', platform: 'x', action: 'post', text: 'hi',
      targetId: null, accountId: null, imageUrl: null, status: 'sent',
      remoteId: '1', containerId: null, error: null, verification: null,
      createdAt: '2026-12-25T00:00:00.000Z', updatedAt: '2026-12-25T00:00:00.000Z',
    }],
  });
  assert.equal(legacy.get('write-legacy').costEstimate, null);
  assert.equal(legacy.get('write-legacy').actualUsage, null);
  assert.equal(legacy.get('write-legacy').stickerId, null);

  // Crash while dispatching keeps the estimate but labels actual usage unknown.
  const crashed = new WriteJournal({ safetyGate: new SafetyGate() });
  crashed.restore({
    records: [{
      id: 'write-crash-bill', platform: 'x', action: 'post', text: 'hi',
      targetId: null, accountId: null, imageUrl: null, status: 'dispatching',
      remoteId: null, containerId: null, error: null, verification: null,
      costEstimate: { kind: 'x-usd', amount: 0.015, note: null },
      actualUsage: { kind: 'x-usd', amount: 0, source: 'not-dispatched', note: null },
      createdAt: '2026-12-25T00:00:00.000Z', updatedAt: '2026-12-25T00:00:00.000Z',
    }],
  });
  const crashRecord = crashed.get('write-crash-bill');
  assert.equal(crashRecord.status, 'unknown');
  assert.equal(crashRecord.costEstimate.amount, 0.015);
  assert.equal(crashRecord.actualUsage.source, 'unknown');
  assert.equal(crashRecord.actualUsage.amount, 0.015);
});
