import test from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { MetaAdapter, XAdapter, YouTubeAdapter } from '../src/adapters.mjs';
import { assertAllowedUrl, fetchJson } from '../src/allowlist.mjs';
import { createModelProvider } from '../src/models.mjs';
import { DEFAULT_CONFIG, mergeConfig, validateConfig } from '../src/config.mjs';
import { SafetyGate } from '../src/core.mjs';
import { createUniversalCompanion } from '../src/factory.mjs';

const gate = () => new SafetyGate();
const okFetch = async (url, options) => ({
  ok: true,
  status: 200,
  headers: { get: () => null },
  text: async () => JSON.stringify({ url: String(url), method: options.method }),
});

test('allowlist rejects non-official, insecure, userinfo, and non-standard ports', () => {
  assert.equal(assertAllowedUrl('https://api.x.com/2/users/me').hostname, 'api.x.com');
  assert.throws(() => assertAllowedUrl('https://example.com'), /not allowlisted/);
  assert.throws(() => assertAllowedUrl('http://api.x.com/2/users/me'), /not allowlisted/);
  assert.throws(() => assertAllowedUrl('https://user:pass@api.x.com/2/users/me'), /userinfo/);
  assert.throws(() => assertAllowedUrl('https://api.x.com:8443/2/users/me'), /non-standard ports/);
});

test('fetchJson enforces timeout and response size', async () => {
  await assert.rejects(
    () => fetchJson('https://api.x.com/2/users/me', {
      fetchImpl: () => new Promise(() => {}), timeoutMs: 5,
    }),
    /timed out/,
  );
  await assert.rejects(
    () => fetchJson('https://api.x.com/2/users/me', {
      fetchImpl: async () => ({
        ok: true, status: 200, headers: { get: () => null },
        text: async () => JSON.stringify({ value: 'x'.repeat(100) }),
      }),
      maxResponseBytes: 10,
    }),
    /maximum size/,
  );
});

test('YouTube adapter separates search quota, resets by Pacific date, and refuses other captions', async () => {
  let now = new Date('2026-12-25T07:59:00Z'); // 2026-12-24 23:59 Pacific
  const config = mergeConfig({ youtube: { dailyUnitLimit: 1, dailySearchLimit: 1 } });
  const youtube = new YouTubeAdapter({
    apiKey: 'youtube-main-test-key', fetchImpl: okFetch, config, safetyGate: gate(), now: () => now,
  });
  await youtube.searchVideos('factory automation');
  assert.equal(youtube.searchCallsUsed, 1);
  assert.equal(youtube.unitsUsed, 0);
  await assert.rejects(() => youtube.searchVideos('again'), /daily search limit/);
  await youtube.getVideos(['video-1']);
  assert.equal(youtube.unitsUsed, 1);
  await assert.rejects(() => youtube.listComments('video-1'), /daily unit limit/);
  now = new Date('2026-12-25T08:01:00Z'); // next Pacific date
  assert.equal(youtube.searchCallsUsed, 0);
  assert.equal(youtube.unitsUsed, 0);
  assert.throws(() => youtube.downloadCaptions(), /does not download captions/);
  assert.doesNotMatch(JSON.stringify(youtube), /youtube-main-test-key/);
  assert.doesNotMatch(inspect(youtube), /youtube-main-test-key/);
});

test('X adapter reserves budget concurrently and binds owned pricing to verified identity', async () => {
  const disabledConfig = mergeConfig();
  const disabled = new XAdapter({
    bearerToken: 'x-disabled-token', fetchImpl: okFetch, config: disabledConfig, safetyGate: gate(),
  });
  await assert.rejects(() => disabled.getOwnMentions('123'), /disabled by default/);

  let release;
  const fetchImpl = async (url) => {
    if (String(url).endsWith('/users/me')) {
      return {
        ok: true, status: 200, headers: { get: () => null },
        text: async () => JSON.stringify({ data: { id: '123' } }),
      };
    }
    return new Promise((resolve) => {
      release = () => resolve({
        ok: true, status: 200, headers: { get: () => null }, text: async () => '{}',
      });
    });
  };
  // Identity verification costs 0.01; five owned reads cost 0.005.
  const config = mergeConfig({ x: { enabled: true, dailyBudgetUsd: 0.015, ownUserId: '123' } });
  const enabled = new XAdapter({
    bearerToken: 'x-verified-token', fetchImpl, config, safetyGate: gate(),
  });
  await assert.rejects(() => enabled.getOwnMentions('123', 5), /verifyOwnIdentity/);
  assert.equal(await enabled.verifyOwnIdentity(), '123');
  const first = enabled.getOwnMentions('123', 5);
  assert.equal(enabled.reservedUsd, 0.005);
  await assert.rejects(() => enabled.getOwnPosts('123', 1), /budget would be exceeded/);
  release();
  await first;
  assert.equal(enabled.spentUsd, 0.015);
  assert.equal(enabled.reservedUsd, 0);
  await assert.rejects(() => enabled.getOwnPosts('999', 1), /ownedReadsOnly/);
  assert.doesNotMatch(JSON.stringify(enabled), /x-verified-token/);

  const conservativeConfig = mergeConfig({
    x: { enabled: true, dailyBudgetUsd: 0.005, ownedReadsOnly: false, ownUserId: null },
  });
  const conservative = new XAdapter({
    bearerToken: 'x-conservative-token', fetchImpl: okFetch, config: conservativeConfig, safetyGate: gate(),
  });
  await conservative.getOwnPosts('999', 1);
  assert.equal(conservative.spentUsd, 0.005);
});

test('Meta adapter validates graph version, encodes path segments, and enforces surfaces', async () => {
  const config = mergeConfig();
  const meta = new MetaAdapter({
    accessToken: 'test-token', fetchImpl: okFetch, config, safetyGate: gate(),
  });
  assert.match((await meta.getFacebookPage('1234567890')).url, /graph\.facebook\.com\/v25\.0\/1234567890/);
  assert.match((await meta.getInstagramProfessionalAccount('2345678901')).url, /graph\.instagram\.com/);
  assert.match((await meta.getThreadsProfile('3456789012')).url, /graph\.threads\.net/);
  await assert.rejects(() => meta.getFacebookPage('../me'), /invalid pageId/);
  await assert.rejects(() => meta.getFacebookPage('page/1'), /invalid pageId/);
  await assert.rejects(() => meta.getFacebookPage('page-1'), /invalid pageId/);
  assert.throws(() => mergeConfig({ meta: { graphVersion: 'v25.0/../me' } }), /graphVersion/);
  assert.throws(() => meta.getPersonalFacebookTimeline(), /outside this plugin boundary/);
  assert.throws(() => meta.getPersonalInstagramAccount(), /Business or Creator/);
  assert.doesNotMatch(JSON.stringify(meta), /test-token/);
});

test('model provider enforces provider/host pairing and local endpoint authorization', () => {
  const cloud = (provider, model, extra = {}) => createModelProvider({
    apiKey: 'test-model-key',
    config: mergeConfig({ model: { provider, model, ...extra } }),
    safetyGate: gate(),
  });
  assert.match(cloud('openai', 'gpt-test').buildRequest('hi').url, /api\.openai\.com/);
  assert.match(cloud('anthropic', 'claude-test').buildRequest('hi').url, /api\.anthropic\.com/);
  assert.match(cloud('gemini', 'gemini-test').buildRequest('hi').url,
    /generativelanguage\.googleapis\.com/);
  const local = createModelProvider({
    config: mergeConfig({ model: { provider: 'local', model: 'local-test' } }),
    safetyGate: gate(),
  });
  assert.match(local.buildRequest('hi').url, /127\.0\.0\.1/);
  assert.throws(() => cloud('openai', 'gpt-test', { baseUrl: 'https://api.anthropic.com/v1' }),
    /provider\/host mismatch/);
  assert.throws(() => createModelProvider({
    config: mergeConfig({
      model: { provider: 'local', model: 'local-test', baseUrl: 'http://127.0.0.1:9999/v1' },
    }),
    safetyGate: gate(),
  }), /explicit allowCustomLocalEndpoint/);
  assert.throws(() => createModelProvider({
    apiKey: 'cloud-key',
    config: mergeConfig({ model: { provider: 'local', model: 'local-test' } }),
    safetyGate: gate(),
  }), /cloud credentials/);
  const provider = cloud('openai', 'gpt-test');
  assert.doesNotMatch(JSON.stringify(provider), /test-model-key/);
  assert.doesNotMatch(inspect(provider), /test-model-key/);
});

test('config, safety gate, adapters, memory, diary, and outbound share are chained by factory', async () => {
  const companion = createUniversalCompanion({
    config: { x: { enabled: false } },
    credentials: { youtubeApiKey: 'yt-key', metaAccessToken: 'meta-token' },
    fetchImpl: okFetch,
  });
  assert.equal(companion.x, null);
  assert.ok(companion.youtube);
  assert.ok(companion.meta);
  companion.memory.add({
    text: 'Found a useful video',
    source: { platform: 'youtube', id: 'video-1', url: 'https://www.youtube.com/watch?v=video-1' },
  });
  assert.throws(() => companion.memory.add({
    text: 'token: abcdefghijklmnop',
    source: { platform: 'youtube', id: 'video-2' },
  }), /possible secret/);
  companion.shareDesire.observe(1);
  assert.throws(() => companion.prepareOutboundShare({ text: 'hello' }), /writes are disabled/);
});

test('default config preserves safety boundaries', () => {
  const snapshot = validateConfig(DEFAULT_CONFIG);
  assert.deepEqual(snapshot, DEFAULT_CONFIG);
  assert.notEqual(snapshot, DEFAULT_CONFIG);
  assert.equal(Object.isFrozen(snapshot), true);
  assert.equal(Object.isFrozen(snapshot.x), true);
  assert.equal(Object.isFrozen(snapshot.schedule.windows), true);
  assert.throws(() => validateConfig({ ...DEFAULT_CONFIG, allowWrite: true }), /allowWrite/);
  // Write opt-in must agree across readOnly/allowWrite/write.enabled.
  assert.equal(mergeConfig({ write: { enabled: true } }).readOnly, false);
  assert.equal(mergeConfig({ allowWrite: true }).write.enabled, true);
  assert.throws(() => validateConfig({
    ...DEFAULT_CONFIG, readOnly: false, allowWrite: true,
    write: { enabled: false, mode: 'pending' },
  }), /allowWrite/);
  assert.throws(() => mergeConfig({ network: { timeoutMs: 0 } }), /timeoutMs/);
});

test('in-process YouTube quota date regression never resets and spend is refused', async () => {
  let now = new Date('2026-12-26T20:00:00Z'); // 2026-12-26 Pacific
  const config = mergeConfig({ youtube: { dailyUnitLimit: 10, dailySearchLimit: 2 } });
  const youtube = new YouTubeAdapter({
    apiKey: 'youtube-rollback-test-key', fetchImpl: okFetch, config,
    safetyGate: gate(), now: () => now,
  });
  await youtube.searchVideos('cats');
  await youtube.getVideos(['video-1']);
  assert.equal(youtube.searchCallsUsed, 1);
  assert.equal(youtube.unitsUsed, 1);
  // Clock rollback: getters return the existing (newer) ledger unchanged.
  now = new Date('2026-12-25T20:00:00Z'); // 2026-12-25 Pacific
  assert.equal(youtube.searchCallsUsed, 1);
  assert.equal(youtube.unitsUsed, 1);
  // Spending against the regressed date is refused, counters untouched.
  await assert.rejects(() => youtube.searchVideos('dogs'), /date regression/);
  await assert.rejects(() => youtube.getVideos(['video-2']), /date regression/);
  assert.equal(youtube.searchCallsUsed, 1);
  assert.equal(youtube.unitsUsed, 1);
  // A strictly newer date still resets.
  now = new Date('2026-12-27T20:00:00Z');
  assert.equal(youtube.searchCallsUsed, 0);
  assert.equal(youtube.unitsUsed, 0);
});

test('in-process X quota date regression never reopens an older budget', async () => {
  let now = new Date('2026-12-26T12:00:00Z');
  const config = mergeConfig({ x: { enabled: true, dailyBudgetUsd: 0.01, ownedReadsOnly: false } });
  const x = new XAdapter({
    bearerToken: 'x-rollback-test-token', fetchImpl: okFetch, config,
    safetyGate: gate(), now: () => now,
  });
  await x.getOwnPosts('123', 1);
  assert.equal(x.spentUsd, 0.005);
  // Clock rollback: getters return the newer day, reserve is refused.
  now = new Date('2026-12-25T12:00:00Z');
  assert.equal(x.spentUsd, 0.005);
  await assert.rejects(() => x.getOwnPosts('123', 1), /date regression/);
  assert.equal(x.spentUsd, 0.005);
  // A strictly newer date starts a fresh budget.
  now = new Date('2026-12-27T12:00:00Z');
  assert.equal(x.spentUsd, 0);
  await x.getOwnPosts('123', 1);
  assert.equal(x.spentUsd, 0.005);
});
