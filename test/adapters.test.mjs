import test from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MetaAdapter, PLATFORM_PAYLOAD_WHITELIST, XAdapter, YouTubeAdapter,
  assertPlatformPayload, clearXOAuthSessionsForTests,
  xOAuthSessionEntryCountForTests, xTextContainsUrl,
} from '../src/adapters.mjs';
import { X_URL_TLDS, X_URL_EXTRA_TLDS } from '../src/x-url-tlds.mjs';
import {
  assertAllowedUrl, extractPlatformError, fetchJson, redactSecrets, TransportError,
} from '../src/allowlist.mjs';
import {
  SELF_TEST_COST_NOTES, SELF_TEST_PLATFORMS, SELF_TEST_X_COST_USD,
  classifySelfTestError, selfTestPlatform,
} from '../src/self-test.mjs';
import { FileQuotaStore } from '../src/state.mjs';
import { createModelProvider } from '../src/models.mjs';
import { DEFAULT_CONFIG, mergeConfig, validateConfig } from '../src/config.mjs';
import { SafetyGate } from '../src/core.mjs';
import { ERROR_REMINDER, classifySafeError, formatErrorText } from '../src/safe-errors.mjs';
import { createUniversalCompanion } from '../src/factory.mjs';

const gate = () => new SafetyGate();
const transport = (kind, status, platformError) => new TransportError('request failed', {
  kind, status, platformError,
});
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
    config: {
      x: { enabled: false },
      readOnly: true,
      allowWrite: false,
      write: { enabled: false, mode: 'pending' },
    },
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
  // Writes are on by default with the pending mode, and the three
  // spellings must agree.
  assert.equal(DEFAULT_CONFIG.readOnly, false);
  assert.equal(DEFAULT_CONFIG.allowWrite, true);
  assert.equal(DEFAULT_CONFIG.write.enabled, true);
  assert.equal(DEFAULT_CONFIG.write.mode, 'pending');
  assert.equal(mergeConfig({}).write.enabled, true);
  assert.equal(mergeConfig({ write: { enabled: true } }).readOnly, false);
  assert.equal(mergeConfig({ allowWrite: true }).write.enabled, true);
  // Explicitly switching writes off still validates.
  const off = mergeConfig({ allowWrite: false });
  assert.equal(off.readOnly, true);
  assert.equal(off.write.enabled, false);
  assert.equal(validateConfig(off).write.enabled, false);
  // Contradictory spellings are refused.
  assert.throws(() => validateConfig({ ...DEFAULT_CONFIG, allowWrite: false }), /allowWrite/);
  assert.throws(() => validateConfig({ ...DEFAULT_CONFIG, readOnly: true }), /readOnly must be the inverse/);
  assert.throws(() => validateConfig({
    ...DEFAULT_CONFIG, readOnly: false, allowWrite: true,
    write: { enabled: false, mode: 'pending' },
  }), /allowWrite/);
  assert.throws(() => mergeConfig({ network: { timeoutMs: 0 } }), /timeoutMs/);
});

test('L4 X write costs must be at least 0.001 in core config validation', () => {
  for (const key of ['post', 'reply', 'like', 'postWithUrl', 'replyWithUrl']) {
    for (const bad of [0, -0.01, 0.0005, 1000.01]) {
      const config = {
        ...DEFAULT_CONFIG,
        x: { ...DEFAULT_CONFIG.x, writeCostsUsd: { ...DEFAULT_CONFIG.x.writeCostsUsd, [key]: bad } },
      };
      assert.throws(() => validateConfig(config), new RegExp(`x\\.writeCostsUsd\\.${key}`));
    }
    const lowest = {
      ...DEFAULT_CONFIG,
      x: { ...DEFAULT_CONFIG.x, writeCostsUsd: { ...DEFAULT_CONFIG.x.writeCostsUsd, [key]: 0.001 } },
    };
    assert.equal(validateConfig(lowest).x.writeCostsUsd[key], 0.001);
  }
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
function jsonResponse(body, status = 200) {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => (name.toLowerCase() === 'content-length' ? String(Buffer.byteLength(text)) : null) },
    async text() { return text; },
  };
}
test('stage-2 official token hosts are allowlisted and other hosts stay blocked', () => {
  assert.equal(assertAllowedUrl('https://oauth2.googleapis.com/token').hostname, 'oauth2.googleapis.com');
  assert.equal(assertAllowedUrl('https://api.x.com/2/oauth2/token').hostname, 'api.x.com');
  assert.equal(assertAllowedUrl('https://graph.instagram.com/refresh_access_token').hostname, 'graph.instagram.com');
  assert.equal(assertAllowedUrl('https://graph.threads.net/refresh_access_token').hostname, 'graph.threads.net');
  assert.throws(() => assertAllowedUrl('https://oauth2.googleapis.com.evil.example/token'), /not allowlisted/);
  assert.throws(() => assertAllowedUrl('http://oauth2.googleapis.com/token'), /not allowlisted/);
});
test('YouTube OAuth refreshes in memory and reads channel, subscriptions, activities, and caption-limited context', async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    calls.push({
      url: String(url), host: parsed.hostname, path: parsed.pathname, query: parsed.searchParams,
      method: options.method ?? 'GET', headers: options.headers ?? {}, body: options.body ?? null,
    });
    if (parsed.hostname === 'oauth2.googleapis.com') {
      return jsonResponse({ access_token: 'unit-yt-access', expires_in: 3600 });
    }
    if (parsed.pathname.endsWith('/channels')) return jsonResponse({ items: [{ id: 'UC-unit-one' }] });
    if (parsed.pathname.endsWith('/subscriptions')) return jsonResponse({ items: [{ id: 'sub-1' }] });
    if (parsed.pathname.endsWith('/activities')) return jsonResponse({ items: [{ snippet: { title: '新影片' } }] });
    if (parsed.pathname.endsWith('/videos')) {
      return jsonResponse({ items: [{ id: 'vid-1', snippet: { title: '標題', description: '簡介' } }] });
    }
    if (parsed.pathname.endsWith('/commentThreads')) {
      return jsonResponse({ items: [{ id: 'c-1', snippet: { topLevelComment: { snippet: { textDisplay: '留言' } } } }] });
    }
    throw new Error(`unexpected URL ${url}`);
  };
  const now = () => new Date('2026-12-27T02:00:00.000Z');
  const youtube = new YouTubeAdapter({
    clientId: 'unit-client-one', clientSecret: 'unit-secret-one', refreshToken: 'unit-refresh',
    fetchImpl, config: mergeConfig({ youtube: { dailyUnitLimit: 100, dailySearchLimit: 10 } }),
    safetyGate: gate(), now,
  });
  assert.match(JSON.stringify(await youtube.getMyChannel()), /UC-unit-one/);
  assert.match(JSON.stringify(await youtube.listSubscriptions(25)), /sub-1/);
  assert.match(JSON.stringify(await youtube.getSubscriptionVideos(10)), /新影片/);
  const context = await youtube.readVideoContext('vid-1', 10);
  assert.equal(context.captionsObtained, false);
  assert.equal(context.limitedReason, 'captions-unavailable');
  assert.match(context.notice, /字幕未取得/);
  assert.equal(context.video.items[0].snippet.title, '標題');
  assert.equal(context.comments.items[0].id, 'c-1');
  assert.throws(() => youtube.downloadCaptions(), /does not download captions/);
  const tokenCalls = calls.filter((call) => call.host === 'oauth2.googleapis.com');
  assert.equal(tokenCalls.length, 1);
  assert.equal(tokenCalls[0].method, 'POST');
  assert.match(tokenCalls[0].body, /grant_type=refresh_token/);
  assert.match(tokenCalls[0].body, /refresh_token=unit-refresh/);
  for (const call of calls.filter((entry) => entry.host === 'www.googleapis.com')) {
    assert.equal(call.headers.authorization, 'Bearer unit-yt-access');
    assert.equal(call.query.get('key'), null);
  }
  const activities = calls.find((call) => call.path.endsWith('/activities'));
  assert.equal(activities.query.get('home'), 'true');
  assert.equal(activities.query.get('mine'), null);
  assert.doesNotMatch(JSON.stringify(youtube), /unit-refresh/);
  assert.doesNotMatch(inspect(youtube), /unit-yt-access/);
});
test('X OAuth refreshes once and reads following, tracked timeline, and keyword search within the budget', async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    calls.push({
      url: String(url), host: parsed.hostname, path: parsed.pathname, query: parsed.searchParams,
      method: options.method ?? 'GET', headers: options.headers ?? {}, body: options.body ?? null,
    });
    if (parsed.pathname === '/2/oauth2/token') {
      return jsonResponse({
        access_token: 'u-acc-a', expires_in: 7200, refresh_token: 'u-ref-a',
      });
    }
    if (parsed.pathname.endsWith('/following')) return jsonResponse({ data: [{ id: '9001', username: 'tracked' }] });
    if (parsed.pathname.endsWith('/tweets') && parsed.pathname.includes('/users/')) {
      return jsonResponse({ data: [{ id: '55', text: '追蹤帳號貼文' }] });
    }
    if (parsed.pathname === '/2/tweets/search/recent') {
      return jsonResponse({ data: [{ id: '66', text: '關鍵字貼文' }] });
    }
    throw new Error(`unexpected URL ${url}`);
  };
  const now = () => new Date('2026-12-27T02:00:00.000Z');
  const config = mergeConfig({
    x: { enabled: true, dailyBudgetUsd: 5, ownedReadsOnly: true, ownUserId: null },
  });
  let rotated = null;
  const x = new XAdapter({
    clientId: 'u-client-1', clientSecret: 'u-sec-1', refreshToken: 'u-ref-0',
    onRefreshToken: (token) => { rotated = token; },
    fetchImpl, config, safetyGate: gate(), now,
  });
  const following = await x.getFollowing('123', 10);
  const timeline = await x.getUserTimeline('456', 10);
  const search = await x.searchRecent('panda', 10);
  assert.equal(following.data[0].id, '9001');
  assert.equal(timeline.data[0].id, '55');
  assert.equal(search.data[0].id, '66');
  assert.ok(Math.abs(x.spentUsd - 0.2) < 1e-9);
  const tokenCalls = calls.filter((call) => call.path === '/2/oauth2/token');
  assert.equal(tokenCalls.length, 1);
  assert.equal(rotated, 'u-ref-a');
  assert.equal(calls[0].host, 'api.x.com');
  assert.equal(tokenCalls[0].method, 'POST');
  assert.match(tokenCalls[0].headers.authorization, /^Basic /);
  assert.match(tokenCalls[0].body, /grant_type=refresh_token/);
  for (const call of calls.filter((entry) => entry.path !== '/2/oauth2/token')) {
    assert.equal(call.headers.authorization, 'Bearer u-acc-a');
  }
  assert.equal(calls.find((call) => call.path.endsWith('/following')).query.get('max_results'), '10');
  assert.equal(calls.find((call) => call.path === '/2/tweets/search/recent').query.get('query'), 'panda');
  assert.doesNotMatch(JSON.stringify(x), /u-ref-/);
  assert.doesNotMatch(inspect(x), /u-acc-/);
  const disabled = new XAdapter({
    bearerToken: 'u-bear-1', fetchImpl: okFetch, config: mergeConfig(), safetyGate: gate(),
  });
  await assert.rejects(() => disabled.searchRecent('panda', 10), /disabled by default/);
});
test('X OAuth refresh is single-flight per credential and keeps rotated refresh tokens in memory', async () => {
  let nowMs = new Date('2026-12-27T02:00:00.000Z').getTime();
  const tokenCalls = [];
  const reads = [];
  let releaseFirst;
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (parsed.pathname === '/2/oauth2/token') {
      tokenCalls.push({ body: String(options.body ?? ''), headers: options.headers ?? {} });
      if (tokenCalls.length === 1) {
        await new Promise((resolve) => { releaseFirst = resolve; });
        return jsonResponse({
          access_token: 'u-acc-1', expires_in: 7200, refresh_token: 'u-ref-r1',
        });
      }
      return jsonResponse({
        access_token: 'u-acc-2', expires_in: 7200, refresh_token: 'u-ref-r2',
      });
    }
    reads.push({ path: parsed.pathname, auth: options.headers?.authorization });
    return jsonResponse({ data: [{ id: '9001' }] });
  };
  const rotated = [];
  const x = new XAdapter({
    clientId: 'u-client-1', clientSecret: 'u-sec-1', refreshToken: 'u-ref-i',
    onRefreshToken: (token) => rotated.push(token),
    fetchImpl, config: mergeConfig({ x: { enabled: true, dailyBudgetUsd: 5 } }),
    safetyGate: gate(), now: () => new Date(nowMs),
  });
  const first = x.getFollowing('123', 10);
  const second = x.searchRecent('panda', 10);
  for (let i = 0; i < 20 && typeof releaseFirst !== 'function'; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assert.equal(tokenCalls.length, 1);
  assert.equal(typeof releaseFirst, 'function');
  releaseFirst();
  await Promise.all([first, second]);
  assert.equal(tokenCalls.length, 1);
  assert.deepEqual(rotated, ['u-ref-r1']);
  assert.deepEqual(reads.map((entry) => entry.auth), [
    'Bearer u-acc-1', 'Bearer u-acc-1',
  ]);
  nowMs += 8_000_000;
  await x.getFollowing('123', 10);
  assert.equal(tokenCalls.length, 2);
  assert.match(tokenCalls[1].body, /refresh_token=u-ref-r1/);
  assert.deepEqual(rotated, ['u-ref-r1', 'u-ref-r2']);
  assert.equal(reads[2].auth, 'Bearer u-acc-2');
  assert.doesNotMatch(JSON.stringify(x), /u-ref-/);
  assert.doesNotMatch(JSON.stringify(x), /u-acc-/);
});
test('X write estimates charge URL posts and replies at the higher rate and stay configurable', async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method, body: options.body });
    return jsonResponse({ data: { id: '77' } });
  };
  const x = new XAdapter({
    bearerToken: 'unit-x-write', fetchImpl,
    config: mergeConfig({ x: { enabled: true, dailyBudgetUsd: 5 } }),
    safetyGate: new SafetyGate({ allowWrite: true }),
  });
  await x.postTweet('panda hello');
  assert.ok(Math.abs(x.spentUsd - 0.015) < 1e-9);
  await x.postTweet('panda https://example.com/a');
  assert.ok(Math.abs(x.spentUsd - 0.215) < 1e-9);
  await x.replyTweet('reply hello', '123');
  assert.ok(Math.abs(x.spentUsd - 0.230) < 1e-9);
  await x.replyTweet('reply www.example.com', '123');
  assert.ok(Math.abs(x.spentUsd - 0.430) < 1e-9);
  assert.equal(calls.length, 4);
  assert.match(calls[1].body, /https:\/\/example\.com/);
  const custom = new XAdapter({
    bearerToken: 'u-write-1', fetchImpl,
    config: mergeConfig({ x: { enabled: true, dailyBudgetUsd: 5, writeCostsUsd: { postWithUrl: 0.5 } } }),
    safetyGate: new SafetyGate({ allowWrite: true }),
  });
  await custom.postTweet('see http://example.org/x');
  assert.ok(Math.abs(custom.spentUsd - 0.5) < 1e-9);
  assert.equal(DEFAULT_CONFIG.x.writeCostsUsd.post, 0.015);
  assert.equal(DEFAULT_CONFIG.x.writeCostsUsd.postWithUrl, 0.2);
});
test('YouTube listComments bounds maxResults to the official 1-100 range', async () => {
  const queries = [];
  const fetchImpl = async (url) => {
    const parsed = new URL(String(url));
    queries.push(parsed.searchParams.get('maxResults'));
    return jsonResponse({ items: [] });
  };
  const youtube = new YouTubeAdapter({
    apiKey: 'youtube-test-key', fetchImpl, config: mergeConfig(), safetyGate: gate(),
  });
  await youtube.listComments('video-1');
  await youtube.listComments('video-1', 1000);
  await youtube.listComments('video-1', 0);
  assert.deepEqual(queries, ['20', '100', '1']);
});
test('Meta uses per-surface tokens, reads page posts, IG media, Threads posts, and refreshes long-lived tokens', async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    calls.push({
      url: String(url), host: parsed.hostname, path: parsed.pathname, query: parsed.searchParams,
      method: options.method ?? 'GET', headers: options.headers ?? {},
    });
    if (parsed.pathname === '/refresh_access_token') {
      const grant = parsed.searchParams.get('grant_type');
      if (grant === 'ig_refresh_token') return jsonResponse({ access_token: 'unit-ig-new', expires_in: 5184000 });
      if (grant === 'th_refresh_token') return jsonResponse({ access_token: 'unit-th-new', expires_in: 5184000 });
    }
    if (parsed.host === 'graph.facebook.com') return jsonResponse({ data: [{ id: 'p-1', message: '粉專貼文' }] });
    if (parsed.host === 'graph.instagram.com') return jsonResponse({ data: [{ id: 'i-1', caption: 'IG 貼文' }] });
    if (parsed.host === 'graph.threads.net') return jsonResponse({ data: [{ id: 't-1', text: 'Threads 貼文' }] });
    throw new Error(`unexpected URL ${url}`);
  };
  const config = mergeConfig();
  const onlyFacebook = new MetaAdapter({
    facebookPageToken: 'unit-fb-token', fetchImpl, config, safetyGate: gate(),
  });
  const posts = await onlyFacebook.getFacebookPagePosts('12345', 10);
  assert.equal(posts.data[0].id, 'p-1');
  await assert.rejects(() => onlyFacebook.getInstagramMedia('23456', 10), /no instagramProfessional credential/);
  assert.equal(calls[0].headers.authorization, 'Bearer unit-fb-token');
  assert.match(calls[0].url, /graph\.facebook\.com\/v25\.0\/12345\/posts/);
  assert.equal(calls[0].query.get('limit'), '10');
  const meta = new MetaAdapter({
    facebookPageToken: 'unit-fb-token', instagramAccessToken: 'unit-ig-token', threadsAccessToken: 'unit-th-token',
    fetchImpl, config, safetyGate: gate(),
  });
  assert.equal((await meta.getInstagramMedia('23456', 10)).data[0].id, 'i-1');
  assert.equal((await meta.getThreadsPosts('34567', 10)).data[0].id, 't-1');
  const igRefresh = await meta.refreshInstagramToken();
  assert.equal(igRefresh.refreshed, true);
  assert.equal(igRefresh.expiresIn, 5184000);
  const threadRefresh = await meta.refreshThreadsToken();
  assert.equal(threadRefresh.refreshed, true);
  await meta.getInstagramMedia('23456', 10);
  await meta.getThreadsPosts('34567', 10);
  const igCalls = calls.filter((call) => call.host === 'graph.instagram.com' && call.path.includes('/media'));
  assert.equal(igCalls.at(-1).headers.authorization, 'Bearer unit-ig-new');
  const thCalls = calls.filter((call) => call.host === 'graph.threads.net' && call.path.includes('/threads'));
  assert.equal(thCalls.at(-1).headers.authorization, 'Bearer unit-th-new');
  assert.equal(calls.find((call) => call.query.get('grant_type') === 'ig_refresh_token').query.get('access_token'), 'unit-ig-token');
  assert.equal(calls.find((call) => call.query.get('grant_type') === 'th_refresh_token').query.get('access_token'), 'unit-th-token');
  assert.throws(() => meta.getPersonalThreadsProfile(), /personal timelines are not supported/);
  assert.throws(() => meta.getPersonalFacebookTimeline(), /outside this plugin boundary/);
  assert.throws(() => meta.getPersonalInstagramAccount(), /Business or Creator/);
  assert.doesNotMatch(JSON.stringify(meta), /unit-ig-token|unit-th-token|unit-fb-token/);
  assert.doesNotMatch(inspect(meta), /unit-ig-token|unit-th-token|unit-fb-token/);
});
test('R1 X bare domains count as URLs for costs and a $0.10 budget refuses them before dispatch', async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method, body: options.body });
    return jsonResponse({ data: { id: 'r1-post' } });
  };
  const x = new XAdapter({
    bearerToken: 'unit-r1-bearer', fetchImpl,
    config: mergeConfig({ x: { enabled: true, dailyBudgetUsd: 5 } }),
    safetyGate: new SafetyGate({ allowWrite: true }),
  });
  await x.postTweet('panda example.com/pay');
  assert.ok(Math.abs(x.spentUsd - 0.2) < 1e-9);
  await x.replyTweet('reply to t.co/abc', '123');
  assert.ok(Math.abs(x.spentUsd - 0.4) < 1e-9);
  await x.postTweet('Node.js 3.14 版本1.2 Hello. World');
  assert.ok(Math.abs(x.spentUsd - 0.415) < 1e-9);
  assert.equal(calls.length, 3);
  let tightCalls = 0;
  const tight = new XAdapter({
    bearerToken: 'unit-r1-tight', fetchImpl: async () => { tightCalls += 1; return jsonResponse({ data: { id: 'no' } }); },
    config: mergeConfig({ x: { enabled: true, dailyBudgetUsd: 0.1 } }),
    safetyGate: new SafetyGate({ allowWrite: true }),
  });
  await assert.rejects(() => tight.postTweet('see example.com/pay'), /daily budget would be exceeded/);
  assert.equal(tightCalls, 0);
});
test('N1 X OAuth refresh is process-wide single-flight across adapters and follows rotated token aliases', async () => {
  const tokenCalls = [];
  const reads = [];
  let release;
  const gatePromise = new Promise((resolve) => { release = resolve; });
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (parsed.pathname === '/2/oauth2/token') {
      tokenCalls.push({ body: String(options.body ?? '') });
      if (tokenCalls.length === 1) return gatePromise;
      return jsonResponse({ access_token: 'n1-acc', expires_in: 7200, refresh_token: 'n1-ref-new' });
    }
    reads.push(options.headers?.authorization ?? null);
    return jsonResponse({ data: [{ id: 'n1-read' }] });
  };
  const config = mergeConfig({ x: { enabled: true, dailyBudgetUsd: 5 } });
  const rotated = [];
  const x1 = new XAdapter({
    clientId: 'n1-client-a', clientSecret: 'n1-secret-a', refreshToken: 'n1-ref-a',
    onRefreshToken: (token) => rotated.push(token),
    fetchImpl, config, safetyGate: gate(), now: () => new Date('2026-12-27T02:00:00.000Z'),
  });
  const first = x1.getFollowing('123', 10);
  for (let i = 0; i < 20 && tokenCalls.length === 0; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const x2 = new XAdapter({
    clientId: 'n1-client-a', clientSecret: 'n1-secret-a', refreshToken: 'n1-ref-a',
    fetchImpl, config, safetyGate: gate(), now: () => new Date('2026-12-27T02:00:00.000Z'),
  });
  const second = x2.searchRecent('panda', 10);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(tokenCalls.length, 1);
  release(jsonResponse({ access_token: 'n1-acc', expires_in: 7200, refresh_token: 'n1-ref-new' }));
  await Promise.all([first, second]);
  assert.equal(tokenCalls.length, 1);
  assert.deepEqual(rotated, ['n1-ref-new']);
  assert.deepEqual(reads, ['Bearer n1-acc', 'Bearer n1-acc']);
  const x3 = new XAdapter({
    clientId: 'n1-client-a', clientSecret: 'n1-secret-a', refreshToken: 'n1-ref-a',
    fetchImpl, config, safetyGate: gate(), now: () => new Date('2026-12-27T02:00:00.000Z'),
  });
  await x3.getFollowing('123', 10);
  const x4 = new XAdapter({
    clientId: 'n1-client-a', clientSecret: 'n1-secret-a', refreshToken: 'n1-ref-new',
    fetchImpl, config, safetyGate: gate(), now: () => new Date('2026-12-27T02:00:00.000Z'),
  });
  await x4.getFollowing('123', 10);
  assert.equal(tokenCalls.length, 1);
  assert.deepEqual(reads.slice(-2), ['Bearer n1-acc', 'Bearer n1-acc']);
});
test('N1 X refresh persistence failure surfaces a clear error and keeps the rotated token in process memory', async () => {
  const tokenCalls = [];
  const reads = [];
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (parsed.pathname === '/2/oauth2/token') {
      tokenCalls.push(String(options.body ?? ''));
      return jsonResponse({ access_token: 'n1b-acc', expires_in: 7200, refresh_token: 'n1b-ref-new' });
    }
    reads.push(options.headers?.authorization ?? null);
    return jsonResponse({ data: [{ id: 'n1b-read' }] });
  };
  const config = mergeConfig({ x: { enabled: true, dailyBudgetUsd: 5 } });
  const x = new XAdapter({
    clientId: 'n1-client-b', clientSecret: 'n1-secret-b', refreshToken: 'n1-ref-b',
    onRefreshToken: async () => { throw new Error('disk full'); },
    fetchImpl, config, safetyGate: gate(), now: () => new Date('2026-12-27T02:00:00.000Z'),
  });
  await assert.rejects(() => x.getFollowing('123', 10), /persistence failed: disk full/);
  assert.equal(tokenCalls.length, 1);
  assert.deepEqual(reads, []);
  // Without a persistence callback, later calls must say the rotated token is
  // still not persisted instead of silently reusing the access token.
  const next = new XAdapter({
    clientId: 'n1-client-b', clientSecret: 'n1-secret-b', refreshToken: 'n1b-ref-new',
    fetchImpl, config, safetyGate: gate(), now: () => new Date('2026-12-27T02:00:00.000Z'),
  });
  await assert.rejects(() => next.getFollowing('123', 10), /persistence is pending: disk full/);
  assert.equal(tokenCalls.length, 1);
  assert.deepEqual(reads, []);
  // A host that can persist now retries the callback before reusing the token.
  const persisted = [];
  const retrying = new XAdapter({
    clientId: 'n1-client-b', clientSecret: 'n1-secret-b', refreshToken: 'n1b-ref-new',
    onRefreshToken: async (token) => { persisted.push(token); },
    fetchImpl, config, safetyGate: gate(), now: () => new Date('2026-12-27T02:00:00.000Z'),
  });
  await retrying.getFollowing('123', 10);
  assert.equal(tokenCalls.length, 1);
  assert.deepEqual(persisted, ['n1b-ref-new']);
  assert.deepEqual(reads, ['Bearer n1b-acc']);
  // Once persisted, a new adapter with the same rotated token proceeds.
  const after = new XAdapter({
    clientId: 'n1-client-b', clientSecret: 'n1-secret-b', refreshToken: 'n1b-ref-new',
    fetchImpl, config, safetyGate: gate(), now: () => new Date('2026-12-27T02:00:00.000Z'),
  });
  await after.getFollowing('123', 10);
  assert.equal(tokenCalls.length, 1);
  assert.deepEqual(reads, ['Bearer n1b-acc', 'Bearer n1b-acc']);
});

test('Z1 embedded IANA TLD list covers zip, mov, and technology without false positives', async () => {
  assert.equal(X_URL_TLDS.length, 1435);
  assert.equal(new Set(X_URL_TLDS).size, 1435);
  assert.ok(X_URL_TLDS.every((tld) => /^[a-z0-9-]+$/.test(tld)));
  for (const tld of ['zip', 'mov', 'technology', 'com', 'ai']) {
    assert.ok(X_URL_TLDS.includes(tld), tld);
  }
  for (const text of [
    'see example.zip', 'see example.mov', 'see example.technology',
    'example.com/pay', 't.co/abc',
  ]) {
    assert.equal(xTextContainsUrl(text), true, text);
  }
  for (const text of [
    'Node.js 3.14 版本1.2 Hello. World', 'Node.js', '3.14', '版本1.2', 'Hello. World',
  ]) {
    assert.equal(xTextContainsUrl(text), false, text);
  }
  // Conservative tradeoff: a dotted word whose suffix is a real TLD is
  // treated as a domain, even when the author meant ordinary prose.
  assert.equal(xTextContainsUrl('Hello.World'), true);

  let calls = 0;
  const tight = new XAdapter({
    bearerToken: 'unit-z1-tight',
    fetchImpl: async () => { calls += 1; return jsonResponse({ data: { id: 'no' } }); },
    config: mergeConfig({ x: { enabled: true, dailyBudgetUsd: 0.1 } }),
    safetyGate: new SafetyGate({ allowWrite: true }),
  });
  for (const text of ['see example.zip', 'see example.mov', 'see example.technology']) {
    await assert.rejects(() => tight.postTweet(text), /daily budget would be exceeded/);
  }
  assert.equal(calls, 0);
  assert.equal(tight.spentUsd, 0);

  const exact = new XAdapter({
    bearerToken: 'unit-z1-exact',
    fetchImpl: async () => { calls += 1; return jsonResponse({ data: { id: 'ok' } }); },
    config: mergeConfig({ x: { enabled: true, dailyBudgetUsd: 0.2 } }),
    safetyGate: new SafetyGate({ allowWrite: true }),
  });
  await exact.postTweet('see example.zip');
  assert.ok(Math.abs(exact.spentUsd - 0.2) < 1e-9);
  await assert.rejects(() => exact.postTweet('see example.mov'), /daily budget would be exceeded/);
  assert.equal(calls, 1);
});

test('Z1 Unicode IDN TLDs count as URLs for cost and a $0.10 budget refuses them', async () => {
  const idnTexts = [
    'see example.公司', 'see example.台灣', 'see example.中國', 'see example.香港',
    'see example.新加坡', 'see example.みんな', 'example.公司/pay',
    'example。公司', 'example．公司', 'example｡公司', 'example﹒公司',
    '看 example.公司 的付款頁',
  ];
  for (const text of idnTexts) assert.equal(xTextContainsUrl(text), true, text);
  for (const text of [
    '今天。明天', '今天，明天。', '今天。Hello', '版本1.2', '3.14', 'Node.js', 'Hello. World',
  ]) {
    assert.equal(xTextContainsUrl(text), false, text);
  }
  assert.equal(xTextContainsUrl('Hello.World'), true);

  let calls = 0;
  const tight = new XAdapter({
    bearerToken: 'z1-idn-tight',
    fetchImpl: async () => { calls += 1; return jsonResponse({ data: { id: 'no' } }); },
    config: mergeConfig({ x: { enabled: true, dailyBudgetUsd: 0.1 } }),
    safetyGate: new SafetyGate({ allowWrite: true }),
  });
  for (const text of idnTexts.slice(0, 7)) {
    await assert.rejects(() => tight.postTweet(text), /daily budget would be exceeded/);
  }
  assert.equal(calls, 0);
  assert.equal(tight.spentUsd, 0);

  const exact = new XAdapter({
    bearerToken: 'z1-idn-exact',
    fetchImpl: async () => { calls += 1; return jsonResponse({ data: { id: 'ok' } }); },
    config: mergeConfig({ x: { enabled: true, dailyBudgetUsd: 0.2 } }),
    safetyGate: new SafetyGate({ allowWrite: true }),
  });
  await exact.postTweet('see example.公司');
  assert.ok(Math.abs(exact.spentUsd - 0.2) < 1e-9);
  await assert.rejects(() => exact.postTweet('see example.台灣'), /daily budget would be exceeded/);
  assert.equal(calls, 1);
});

test('Z1 combining marks and conservative label characters count as URLs', async () => {
  const combiningAndEdgeTexts = [
    'see cafe\u0301.com', 'see e\u0301.公司', 'see a\u0301.台灣', 'e\u0301.公司/pay',
    'e\u0301。公司', 'see foo_bar.com', '-example.com', 'example.com-', 'example.com_',
    'example_.com', 'example-.com', 'example.-com', 'example._com', '_example.com',
    'example.com-foo', 'example.com_foo', 'ｅｘａｍｐｌｅ．ｃｏｍ', '看example.公司',
  ];
  for (const text of combiningAndEdgeTexts) {
    assert.equal(xTextContainsUrl(text), true, text);
  }
  for (const text of [
    '今天。明天', '今天。Hello', '版本1.2', '3.14', 'Node.js', 'Hello. World', 'foo_bar',
  ]) {
    assert.equal(xTextContainsUrl(text), false, text);
  }
  assert.equal(xTextContainsUrl('Hello.World'), true);

  let calls = 0;
  const tight = new XAdapter({
    bearerToken: 'z1-mark-tight',
    fetchImpl: async () => { calls += 1; return jsonResponse({ data: { id: 'no' } }); },
    config: mergeConfig({ x: { enabled: true, dailyBudgetUsd: 0.1 } }),
    safetyGate: new SafetyGate({ allowWrite: true }),
  });
  for (const text of [
    'see cafe\u0301.com', 'see e\u0301.公司', 'see a\u0301.台灣', 'e\u0301.公司/pay',
  ]) {
    await assert.rejects(() => tight.postTweet(text), /daily budget would be exceeded/);
  }
  assert.equal(calls, 0);
  assert.equal(tight.spentUsd, 0);

  const exact = new XAdapter({
    bearerToken: 'z1-mark-exact',
    fetchImpl: async () => { calls += 1; return jsonResponse({ data: { id: 'ok' } }); },
    config: mergeConfig({ x: { enabled: true, dailyBudgetUsd: 0.2 } }),
    safetyGate: new SafetyGate({ allowWrite: true }),
  });
  await exact.postTweet('see cafe\u0301.com');
  assert.ok(Math.abs(exact.spentUsd - 0.2) < 1e-9);
  await assert.rejects(() => exact.postTweet('see e\u0301.公司'), /daily budget would be exceeded/);
  assert.equal(calls, 1);
});

test('Z1 IDN TLD edges, fullwidth punctuation, and xn-- TLDs count as URLs', async () => {
  const edgeTexts = [
    'example._公司', 'example.-公司', 'example._台灣', 'example.-台灣',
    'example._公司/pay', 'example.-公司/pay', 'example。_公司', 'example。_公司」',
    'example。_公司,', 'example.公司_', 'example.公司-', 'example.公司\u0301',
    '例子。公司_', '例子。公司-', '例子。公司\u0301', '例子。_公司', '例子。_台灣',
    '例子。_公司/pay', '例子。公司_/pay', '「例子。公司_」', '例子。公司。',
    '例子。公司」', '例子。公司，', '例子。公司！',
    'ｅｘａｍｐｌｅ．_ｃｏｍ', '看example._公司 的付款頁', 'example.公司。',
    'example.公司!', 'example.公司?', 'example.公司,', 'example.公司」',
    'example.公司．', 'example.公司｡',
    'example.未知頂域', 'example.xn--not-in-iana', 'ｅｘａｍｐｌｅ．未知頂域',
  ];
  for (const text of edgeTexts) {
    assert.equal(xTextContainsUrl(text), true, text);
  }
  for (const text of [
    '今天。明天', '今天。Hello', '今天，明天。', '版本1.2', '3.14', 'Node.js',
    'Hello. World', 'foo_bar',
  ]) {
    assert.equal(xTextContainsUrl(text), false, text);
  }
  assert.equal(xTextContainsUrl('Hello.World'), true);

  let calls = 0;
  const tight = new XAdapter({
    bearerToken: 'z1-edge-tight',
    fetchImpl: async () => { calls += 1; return jsonResponse({ data: { id: 'no' } }); },
    config: mergeConfig({ x: { enabled: true, dailyBudgetUsd: 0.1 } }),
    safetyGate: new SafetyGate({ allowWrite: true }),
  });
  for (const text of [
    'example._公司', 'example.-公司', 'example._台灣', 'example.-台灣',
    'example._公司/pay', 'example.-公司/pay', 'example。_公司',
    '例子。公司_', '例子。公司-', '例子。公司\u0301',
  ]) {
    await assert.rejects(() => tight.postTweet(text), /daily budget would be exceeded/);
  }
  assert.equal(calls, 0);
  assert.equal(tight.spentUsd, 0);

  const exact = new XAdapter({
    bearerToken: 'z1-edge-exact',
    fetchImpl: async () => { calls += 1; return jsonResponse({ data: { id: 'ok' } }); },
    config: mergeConfig({ x: { enabled: true, dailyBudgetUsd: 0.2 } }),
    safetyGate: new SafetyGate({ allowWrite: true }),
  });
  await exact.postTweet('example._公司');
  assert.ok(Math.abs(exact.spentUsd - 0.2) < 1e-9);
  await assert.rejects(() => exact.postTweet('example.-公司'), /daily budget would be exceeded/);
  assert.equal(calls, 1);
});

test('Z1 valid TLD prefixes, long domains, and supplemental TLDs count as URLs', async () => {
  assert.equal(X_URL_EXTRA_TLDS.length, 141);
  assert.equal(new Set(X_URL_EXTRA_TLDS).size, 141);
  assert.ok(X_URL_EXTRA_TLDS.every((tld) => /^[a-z0-9-]+$/.test(tld)));
  for (const tld of ['onion', 'an', 'tp', 'um', 'bl']) {
    assert.ok(X_URL_EXTRA_TLDS.includes(tld), tld);
  }
  const longDomain = `${'a.'.repeat(126)}com`;
  assert.equal(longDomain.length, 255);
  const veryLongDomain = `${'a.'.repeat(2000)}com`;
  const prefixAndLongTexts = [
    'example.com.zzzz', 'example.com。zzzz', 'sub.example.com.zzzz',
    'example.com.zzzz/pay', 'sub.example.com。zzzz/pay',
    longDomain, veryLongDomain,
    'example.onion', 'example.an', 'example.tp', 'example.um', 'example.bl',
    'example.abarth', 'example.xn--55qx5d_zzzz',
    '看example.com.zzzz 的付款頁', '「sub.example.com。zzzz」',
  ];
  for (const text of prefixAndLongTexts) {
    assert.equal(xTextContainsUrl(text), true, text);
  }
  for (const text of [
    '今天。明天', '今天。Hello', '今天，明天。', '版本1.2', '3.14', 'Node.js',
    'Hello. World', 'foo_bar',
  ]) {
    assert.equal(xTextContainsUrl(text), false, text);
  }
  assert.equal(xTextContainsUrl('Hello.World'), true);
  // Documented conservative false positives: hyphen/underscore segments and
  // fullwidth-dot numeric sentences are treated as domains on purpose.
  for (const text of [
    'Node.js-com', 'Hello.bar-baz', 'example.foo-bar', 'example.co-m',
    '版本1。中文', '第1。章', '2026。年', 'example.com-zzzz',
  ]) {
    assert.equal(xTextContainsUrl(text), true, text);
  }

  let calls = 0;
  const tight = new XAdapter({
    bearerToken: 'z1-prefix-tight',
    fetchImpl: async () => { calls += 1; return jsonResponse({ data: { id: 'no' } }); },
    config: mergeConfig({ x: { enabled: true, dailyBudgetUsd: 0.1 } }),
    safetyGate: new SafetyGate({ allowWrite: true }),
  });
  for (const text of [
    'example.com.zzzz', 'example.com。zzzz', 'sub.example.com.zzzz',
    'example.com.zzzz/pay', longDomain, 'example.onion', 'example.an',
    'example.tp', 'example.um', 'example.xn--55qx5d_zzzz',
  ]) {
    await assert.rejects(() => tight.postTweet(text), /daily budget would be exceeded/);
  }
  assert.equal(calls, 0);
  assert.equal(tight.spentUsd, 0);

  const exact = new XAdapter({
    bearerToken: 'z1-prefix-exact',
    fetchImpl: async () => { calls += 1; return jsonResponse({ data: { id: 'ok' } }); },
    config: mergeConfig({ x: { enabled: true, dailyBudgetUsd: 0.2 } }),
    safetyGate: new SafetyGate({ allowWrite: true }),
  });
  await exact.postTweet('example.com.zzzz');
  assert.ok(Math.abs(exact.spentUsd - 0.2) < 1e-9);
  await assert.rejects(() => exact.postTweet(longDomain), /daily budget would be exceeded/);
  assert.equal(calls, 1);
});

test('Z2 adapters refuse writes before HTTP when the host guard says no, without spending quota', async () => {
  let fetches = 0;
  let guardCalls = 0;
  const x = new XAdapter({
    bearerToken: 'unit-z2-x',
    fetchImpl: async () => { fetches += 1; return jsonResponse({ data: { id: 'z2' } }); },
    config: mergeConfig({ x: { enabled: true, dailyBudgetUsd: 5 } }),
    safetyGate: new SafetyGate({ allowWrite: true }),
    writeGuard: () => { guardCalls += 1; return false; },
  });
  await assert.rejects(
    () => x.postTweet('guard test'),
    (error) => error.kind === 'pre-dispatch-hold' && /host guard/.test(error.message));
  assert.equal(fetches, 0);
  assert.equal(guardCalls, 1);
  assert.equal(x.spentUsd, 0);
  assert.equal(x.reservedUsd, 0);

  // OAuth refresh happens before the guard; the guard still runs before the
  // tweet request leaves the process and the reservation is cancelled.
  let tokenCalls = 0;
  let tweets = 0;
  let oauthGuards = 0;
  const oauthFetch = async (url) => {
    const parsed = new URL(String(url));
    if (parsed.pathname === '/2/oauth2/token') {
      tokenCalls += 1;
      return jsonResponse({
        access_token: 'unit-z2-acc', expires_in: 7200, refresh_token: 'unit-z2-ref-2',
      });
    }
    tweets += 1;
    return jsonResponse({ data: { id: 'z2-oauth' } });
  };
  const oauth = new XAdapter({
    clientId: 'z2-guard-client', clientSecret: 'z2-guard-secret', refreshToken: 'z2-guard-ref',
    fetchImpl: oauthFetch,
    config: mergeConfig({ x: { enabled: true, dailyBudgetUsd: 5 } }),
    safetyGate: new SafetyGate({ allowWrite: true }),
    writeGuard: () => { oauthGuards += 1; return false; },
    now: () => new Date('2026-12-27T02:00:00.000Z'),
  });
  await assert.rejects(() => oauth.postTweet('guard after refresh'), /host guard/);
  assert.equal(tokenCalls, 1);
  assert.equal(tweets, 0);
  assert.equal(oauthGuards, 1);
  assert.equal(oauth.spentUsd, 0);
  assert.equal(oauth.reservedUsd, 0);

  let ytFetches = 0;
  const youtube = new YouTubeAdapter({
    apiKey: 'unit-z2-yt-key', accessToken: 'unit-z2-yt',
    fetchImpl: async () => { ytFetches += 1; return jsonResponse({ id: 'comment-1' }); },
    config: mergeConfig({ youtube: { dailyUnitLimit: 100 } }),
    safetyGate: new SafetyGate({ allowWrite: true }),
    writeGuard: () => false,
  });
  await assert.rejects(() => youtube.commentOnVideo('vid-1', 'guard comment'), /host guard/);
  assert.equal(ytFetches, 0);
  assert.equal(youtube.unitsUsed, 0);

  let metaFetches = 0;
  const meta = new MetaAdapter({
    accessToken: 'unit-z2-meta',
    fetchImpl: async () => { metaFetches += 1; return jsonResponse({ id: 'meta-1' }); },
    config: mergeConfig(),
    safetyGate: new SafetyGate({ allowWrite: true }),
    writeGuard: () => false,
  });
  await assert.rejects(() => meta.postFacebookPage('12345', 'guard meta'), /host guard/);
  assert.equal(metaFetches, 0);
});

test('Z3 X OAuth budget fingerprint stays stable across token rotation and restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ucp-z3-'));
  clearXOAuthSessionsForTests();
  try {
    const now = () => new Date('2026-12-27T02:00:00.000Z');
    let tokenCalls = 0;
    let tweets = 0;
    const fetchImpl = async (url) => {
      const parsed = new URL(String(url));
      if (parsed.pathname === '/2/oauth2/token') {
        tokenCalls += 1;
        return jsonResponse({
          access_token: `z3-acc-${tokenCalls}`, expires_in: 7200,
          refresh_token: `z3-ref-${tokenCalls + 1}`,
        });
      }
      tweets += 1;
      return jsonResponse({ data: { id: `z3-tweet-${tweets}` } });
    };
    const config = mergeConfig({ x: { enabled: true, dailyBudgetUsd: 0.2 } });
    const safetyGate = new SafetyGate({ allowWrite: true });
    const x1 = new XAdapter({
      clientId: 'z3-client-a', clientSecret: 'z3-secret-a', refreshToken: 'z3-ref-1',
      fetchImpl, config, safetyGate, now,
      quotaStore: new FileQuotaStore({ directory: dir, now }),
    });
    await x1.postTweet('see example.zip');
    assert.ok(Math.abs(x1.spentUsd - 0.2) < 1e-9);
    assert.equal(tokenCalls, 1);
    assert.equal(tweets, 1);

    // Rotated refresh token plus a fresh adapter/FileQuotaStore instance
    // (host restart) must keep the same daily ledger and budget.
    const x2 = new XAdapter({
      clientId: 'z3-client-a', clientSecret: 'z3-secret-a', refreshToken: 'z3-ref-2',
      fetchImpl, config, safetyGate, now,
      quotaStore: new FileQuotaStore({ directory: dir, now }),
    });
    await assert.rejects(() => x2.postTweet('see example.mov'), /daily budget would be exceeded/);
    assert.equal(tweets, 1);
    assert.ok(Math.abs(x2.spentUsd - 0.2) < 1e-9);

    // Even with no process-wide OAuth session left, the stable client
    // fingerprint still maps to the same persisted budget.
    clearXOAuthSessionsForTests();
    const x3 = new XAdapter({
      clientId: 'z3-client-a', clientSecret: 'z3-secret-a', refreshToken: 'z3-ref-2',
      fetchImpl, config, safetyGate, now,
      quotaStore: new FileQuotaStore({ directory: dir, now }),
    });
    await assert.rejects(() => x3.postTweet('see example.technology'), /daily budget would be exceeded/);
    assert.equal(tweets, 1);
    assert.ok(Math.abs(x3.spentUsd - 0.2) < 1e-9);
  } finally {
    clearXOAuthSessionsForTests();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('L2 in-flight refresh sessions are protected from LRU eviction until refresh finishes', async () => {
  clearXOAuthSessionsForTests();
  try {
    let release;
    const pendingToken = new Promise((resolve) => { release = resolve; });
    let tokenCalls = 0;
    let reads = 0;
    const fetchImpl = async (url) => {
      const parsed = new URL(String(url));
      if (parsed.pathname === '/2/oauth2/token') {
        tokenCalls += 1;
        if (tokenCalls === 1) return pendingToken;
        return jsonResponse({
          access_token: 'l2p-acc', expires_in: 7200, refresh_token: 'l2p-ref-rotated',
        });
      }
      reads += 1;
      return jsonResponse({ data: [] });
    };
    const config = mergeConfig({ x: { enabled: true, dailyBudgetUsd: 5 } });
    const now = () => new Date('2026-12-27T02:00:00.000Z');
    const active = new XAdapter({
      clientId: 'l2p-client', clientSecret: 'l2p-secret', refreshToken: 'l2p-ref',
      fetchImpl, config, safetyGate: gate(), now,
    });
    const pending = active.getFollowing('123', 10);
    for (let i = 0; i < 20 && tokenCalls === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    assert.equal(tokenCalls, 1);
    for (let i = 0; i < 32; i += 1) {
      new XAdapter({
        clientId: `l2p-other-${i}`, clientSecret: `l2p-secret-${i}`, refreshToken: `l2p-ref-${i}`,
        fetchImpl, config, safetyGate: gate(), now,
      });
    }
    // The in-flight session is skipped, so an older unprotected session is
    // evicted instead and the protected entry survives.
    assert.equal(xOAuthSessionEntryCountForTests(), 32);
    release(jsonResponse({
      access_token: 'l2p-acc', expires_in: 7200, refresh_token: 'l2p-ref-rotated',
    }));
    await pending;
    assert.equal(reads, 1);
    assert.equal(xOAuthSessionEntryCountForTests(), 32);
    // A new adapter with the rotated token reuses the surviving session and
    // does not spend the single-use refresh token again.
    const again = new XAdapter({
      clientId: 'l2p-client', clientSecret: 'l2p-secret', refreshToken: 'l2p-ref-rotated',
      fetchImpl, config, safetyGate: gate(), now,
    });
    await again.getFollowing('123', 10);
    assert.equal(tokenCalls, 1);
    assert.equal(reads, 2);
  } finally {
    clearXOAuthSessionsForTests();
  }
});

test('L2 sessions awaiting token persistence are protected from LRU eviction until persisted', async () => {
  clearXOAuthSessionsForTests();
  try {
    let tokenCalls = 0;
    const fetchImpl = async (url) => {
      const parsed = new URL(String(url));
      if (parsed.pathname === '/2/oauth2/token') {
        tokenCalls += 1;
        return jsonResponse({
          access_token: 'l2e-acc', expires_in: 7200, refresh_token: 'l2e-ref-rotated',
        });
      }
      return jsonResponse({ data: [] });
    };
    const config = mergeConfig({ x: { enabled: true, dailyBudgetUsd: 5 } });
    const now = () => new Date('2026-12-27T02:00:00.000Z');
    const failing = new XAdapter({
      clientId: 'l2e-client', clientSecret: 'l2e-secret', refreshToken: 'l2e-ref',
      onRefreshToken: async () => { throw new Error('disk full'); },
      fetchImpl, config, safetyGate: gate(), now,
    });
    await assert.rejects(() => failing.getFollowing('123', 10), /persistence failed: disk full/);
    assert.equal(tokenCalls, 1);
    for (let i = 0; i < 32; i += 1) {
      new XAdapter({
        clientId: `l2e-other-${i}`, clientSecret: `l2e-secret-${i}`, refreshToken: `l2e-ref-${i}`,
        fetchImpl, config, safetyGate: gate(), now,
      });
    }
    assert.equal(xOAuthSessionEntryCountForTests(), 32);
    const persisted = [];
    const retrying = new XAdapter({
      clientId: 'l2e-client', clientSecret: 'l2e-secret', refreshToken: 'l2e-ref-rotated',
      onRefreshToken: async (token) => { persisted.push(token); },
      fetchImpl, config, safetyGate: gate(), now,
    });
    await retrying.getFollowing('123', 10);
    assert.equal(tokenCalls, 1);
    assert.deepEqual(persisted, ['l2e-ref-rotated']);
    assert.equal(xOAuthSessionEntryCountForTests(), 32);
  } finally {
    clearXOAuthSessionsForTests();
  }
});

test('L2 when every session has a refresh in flight the map may exceed 32 temporarily and shrinks after', async () => {
  clearXOAuthSessionsForTests();
  try {
    const resolvers = [];
    let tokenCalls = 0;
    const fetchImpl = async (url) => {
      const parsed = new URL(String(url));
      if (parsed.pathname === '/2/oauth2/token') {
        tokenCalls += 1;
        return new Promise((resolve) => { resolvers.push(resolve); });
      }
      return jsonResponse({ data: [] });
    };
    const config = mergeConfig({ x: { enabled: true, dailyBudgetUsd: 5 } });
    const now = () => new Date('2026-12-27T02:00:00.000Z');
    const pending = [];
    for (let i = 0; i < 33; i += 1) {
      const adapter = new XAdapter({
        clientId: `l2all-${i}`, clientSecret: `l2all-secret-${i}`, refreshToken: `l2all-ref-${i}`,
        fetchImpl, config, safetyGate: gate(), now,
      });
      pending.push(adapter.getFollowing('123', 10));
      for (let tick = 0; tick < 20 && tokenCalls !== i + 1; tick += 1) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      assert.equal(tokenCalls, i + 1);
    }
    assert.equal(xOAuthSessionEntryCountForTests(), 33);
    for (let i = 0; i < 33; i += 1) {
      resolvers[i](jsonResponse({
        access_token: `l2all-acc-${i}`, expires_in: 7200, refresh_token: `l2all-rot-${i}`,
      }));
    }
    await Promise.all(pending);
    assert.equal(xOAuthSessionEntryCountForTests(), 32);
  } finally {
    clearXOAuthSessionsForTests();
  }
});

test('L2 X OAuth sessions and rotated-token aliases are bounded', async () => {
  clearXOAuthSessionsForTests();
  try {
    let token = 'l2-ref-0';
    let tokenCalls = 0;
    const fetchImpl = async (url) => {
      const parsed = new URL(String(url));
      if (parsed.pathname === '/2/oauth2/token') {
        tokenCalls += 1;
        return jsonResponse({
          access_token: `l2-acc-${tokenCalls}`, expires_in: 0,
          refresh_token: `l2-ref-${tokenCalls}`,
        });
      }
      return jsonResponse({ data: [] });
    };
    const config = mergeConfig({ x: { enabled: true, dailyBudgetUsd: 5 } });
    const now = () => new Date('2026-12-27T02:00:00.000Z');
    for (let i = 0; i < 12; i += 1) {
      const adapter = new XAdapter({
        clientId: 'l2-client', clientSecret: 'l2-secret', refreshToken: token,
        fetchImpl, config, safetyGate: gate(), now,
      });
      await adapter.getFollowing('123', 10);
      token = `l2-ref-${tokenCalls}`;
    }
    assert.equal(tokenCalls, 12);
    const aliasEntries = xOAuthSessionEntryCountForTests();
    assert.ok(aliasEntries > 0 && aliasEntries <= 8, `alias entries: ${aliasEntries}`);

    clearXOAuthSessionsForTests();
    for (let i = 0; i < 40; i += 1) {
      new XAdapter({
        clientId: `l2-client-${i}`, clientSecret: `l2-secret-${i}`, refreshToken: `l2-ref-${i}`,
        fetchImpl, config, safetyGate: gate(), now,
      });
    }
    assert.equal(xOAuthSessionEntryCountForTests(), 32);
  } finally {
    clearXOAuthSessionsForTests();
  }
});


test('platform error extraction keeps only safe fields and redacts credentials', async () => {
  const extracted = extractPlatformError({
    error: {
      code: 190,
      message: 'Invalid token Bearer abcdefghijklmnop?access_token=secret-value',
      type: 'OAuthException',
      title: 'Auth',
      extra: 'must not be kept',
      nested: { secret: 'must not be kept either' },
    },
  }, 401);
  assert.equal(extracted.status, 401);
  assert.equal(extracted.code, '190');
  assert.equal(extracted.reason, 'OAuthException');
  assert.equal(extracted.title, 'Auth');
  assert.match(extracted.message, /Bearer \[redacted\]/);
  assert.match(extracted.message, /access_token=\[redacted\]/);
  assert.doesNotMatch(JSON.stringify(extracted), /abcdefghijklmnop|secret-value|must not be kept/);
  assert.equal(extractPlatformError({ nothing: true }, 500), null);
  assert.equal(extractPlatformError(null, 500), null);

  // fetchJson attaches the safe platform error to TransportError.
  let caught = null;
  try {
    await fetchJson('https://api.x.com/2/users/me', {
      fetchImpl: async () => ({
        ok: false, status: 401, headers: { get: () => null },
        text: async () => JSON.stringify({
          error: { code: 89, message: 'Invalid token Bearer hidden-token-value' },
        }),
      }),
    });
  } catch (error) { caught = error; }
  assert.ok(caught instanceof TransportError);
  assert.equal(caught.kind, 'http');
  assert.equal(caught.status, 401);
  assert.equal(caught.platformError.code, '89');
  assert.match(caught.platformError.message, /Bearer \[redacted\]/);
  assert.doesNotMatch(String(caught.platformError.message), /hidden-token-value/);

  // A non-JSON or oversized error body never replaces the HTTP failure.
  caught = null;
  try {
    await fetchJson('https://api.x.com/2/users/me', {
      fetchImpl: async () => ({
        ok: false, status: 502, headers: { get: () => null },
        text: async () => 'not json at all',
      }),
    });
  } catch (error) { caught = error; }
  assert.equal(caught.kind, 'http');
  assert.equal(caught.status, 502);
  assert.equal(caught.platformError, null);
  caught = null;
  try {
    await fetchJson('https://api.x.com/2/users/me', {
      fetchImpl: async () => ({
        ok: false, status: 500, headers: { get: () => null },
        text: async () => JSON.stringify({ error: { message: 'x'.repeat(20_000) } }),
      }),
    });
  } catch (error) { caught = error; }
  assert.equal(caught.kind, 'http');
  assert.equal(caught.status, 500);
  assert.equal(caught.platformError, null);
});

test('self-test classifies credential, quota, permission, network, and config failures in plain language', async () => {
  assert.deepEqual(SELF_TEST_PLATFORMS, ['youtube', 'x', 'meta']);
  assert.equal(SELF_TEST_X_COST_USD, 0.01);
  assert.match(SELF_TEST_COST_NOTES.x, /US\$0\.010/);
  assert.match(SELF_TEST_COST_NOTES.youtube, /不發文/);
  assert.match(SELF_TEST_COST_NOTES.meta, /不發文/);
  await assert.rejects(() => selfTestPlatform('tiktok', {}), /unsupported self-test platform/);

  assert.equal(classifySelfTestError(transport('http', 401, { code: '190', message: 'invalid token' })),
    'credentials');
  assert.equal(classifySelfTestError(transport('http', 400, { code: '190', message: 'unexpected' })),
    'credentials');
  assert.equal(classifySelfTestError(new Error('blocked: verified X identity does not match config.x.ownUserId')),
    'config');
  assert.equal(classifySelfTestError(new Error('blocked: X identity verification returned no valid user ID')),
    'config');
  assert.equal(classifySelfTestError(transport('http', 429, { reason: 'rateLimitExceeded' })),
    'quota');
  assert.equal(classifySelfTestError(transport('http', 403, { message: 'permission denied' })),
    'permission');
  assert.equal(classifySelfTestError(transport('timeout', null, null)), 'network');
  assert.equal(classifySelfTestError(transport('network', null, null)), 'network');
  assert.equal(classifySelfTestError(transport('local-refusal', null, null)), 'config');
  assert.equal(classifySelfTestError(new TypeError('x is required')), 'config');
  assert.equal(classifySelfTestError(transport('http', 500, null)), 'other');

  // YouTube success is read-only and reports the channel.
  let youtubeWrites = 0;
  const youtubeOk = await selfTestPlatform('youtube', {
    companion: {
      youtube: {
        getMyChannel: async () => ({ items: [{ snippet: { title: 'Panda Channel' } }] }),
        postComment: async () => { youtubeWrites += 1; },
        likeVideo: async () => { youtubeWrites += 1; },
      },
    },
  });
  assert.equal(youtubeOk.ok, true);
  assert.equal(youtubeOk.category, 'ok');
  assert.match(youtubeOk.message, /Panda Channel/);
  assert.match(youtubeOk.costNote, /不發文/);
  assert.equal(youtubeWrites, 0);

  // Each failure category gets a different plain-language title.
  const youtubeCreds = await selfTestPlatform('youtube', {
    companion: {
      youtube: {
        getMyChannel: async () => {
          throw transport('http', 401, { code: '401', message: 'Invalid API key Bearer secret-abc' });
        },
      },
    },
  });
  assert.equal(youtubeCreds.category, 'credentials');
  assert.equal(youtubeCreds.title, '憑據錯誤');
  assert.match(youtubeCreds.message, /憑據錯誤/);
  assert.match(youtubeCreds.message, /請重新產生/);
  assert.equal(youtubeCreds.reminder, ERROR_REMINDER);
  assert.equal('detail' in youtubeCreds, false);
  assert.doesNotMatch(JSON.stringify(youtubeCreds), /secret-abc|Invalid API key/);

  const youtubeQuota = await selfTestPlatform('youtube', {
    companion: { youtube: { getMyChannel: async () => { throw transport('http', 429, { reason: 'quotaExceeded' }); } } },
  });
  assert.equal(youtubeQuota.category, 'quota');
  assert.equal(youtubeQuota.title, '額度用完');
  assert.match(youtubeQuota.message, /額度/);

  const youtubePermission = await selfTestPlatform('youtube', {
    companion: { youtube: { getMyChannel: async () => { throw transport('http', 403, { message: 'forbidden' }); } } },
  });
  assert.equal(youtubePermission.category, 'permission');
  assert.equal(youtubePermission.title, '權限不足');

  const youtubeNetwork = await selfTestPlatform('youtube', {
    companion: { youtube: { getMyChannel: async () => { throw transport('timeout', null, null); } } },
  });
  assert.equal(youtubeNetwork.category, 'network');
  assert.equal(youtubeNetwork.title, '網路問題');

  const youtubeConfig = await selfTestPlatform('youtube', { companion: {} });
  assert.equal(youtubeConfig.category, 'config');
  assert.equal(youtubeConfig.title, '其他問題');
  assert.match(youtubeConfig.message, /尚未設定|設定不完整/);
  assert.match(youtubeConfig.message, /請/);
  assert.equal(youtubeConfig.reminder, ERROR_REMINDER);
});

test('self-test redacts configured credentials and key-name secret variants without over-redacting ordinary errors', async () => {
  const variants = [
    ['refresh_token=refsec1', 'refsec1'],
    ['{"refresh_token":"refsec2"}', 'refsec2'],
    ['{\\"refresh_token\\":\\"escsec3\\"}', 'escsec3'],
    ['id_token=idsec3', 'idsec3'],
    ['password=pass4', 'pass4'],
    ['client_secret=csec5', 'csec5'],
    ['client_secret%3Denc6', 'enc6'],
    ['https://example.invalid/?access_token=url7', 'url7'],
    ['x-api-key: xhdr8', 'xhdr8'],
    ['x-goog-api-key: xgoog9', 'xgoog9'],
    ['proxy-x-api-key: proxsec10', 'proxsec10'],
  ];
  for (const [message, secret] of variants) {
    const masked = redactSecrets(message);
    assert.match(masked, /\[redacted\]/, message);
    assert.equal(masked.includes(secret), false, message);
    const result = await selfTestPlatform('youtube', {
      companion: { youtube: {
        hasOAuth: true,
        getMyChannel: async () => {
          throw transport('http', 401, { code: '401', message });
        },
      } },
    });
    assert.equal(JSON.stringify(result).includes(secret), false, message);
    assert.equal(JSON.stringify(result).includes(message), false, message);
    assert.equal(result.reminder, ERROR_REMINDER, message);
  }

  const encodedSecret = 'u token/bad';
  assert.match(redactSecrets('Invalid API key u%20token%2Fbad', [encodedSecret]), /\[redacted\]/);
  const encoded = await selfTestPlatform('youtube', {
    companion: { youtube: {
      hasOAuth: true,
      getMyChannel: async () => {
        throw transport('http', 401, { code: '401', message: 'Invalid API key u%20token%2Fbad' });
      },
    } },
    credentialFlags: { youtubeApiKey: encodedSecret },
  });
  assert.doesNotMatch(JSON.stringify(encoded), /u%20token%2Fbad|Invalid API key/);
  assert.equal(encoded.reminder, ERROR_REMINDER);

  const ordinary = await selfTestPlatform('youtube', {
    companion: { youtube: {
      hasOAuth: true,
      getMyChannel: async () => {
        throw transport('http', 401, { code: '401', message: 'Invalid API key' });
      },
    } },
  });
  assert.equal(redactSecrets('Invalid API key'), 'Invalid API key');
  assert.doesNotMatch(JSON.stringify(ordinary), /Invalid API key/);
  assert.match(ordinary.message, /憑據錯誤/);
  assert.equal(ordinary.reminder, ERROR_REMINDER);

  const unrelated = await selfTestPlatform('youtube', {
    companion: { youtube: {
      hasOAuth: true,
      getMyChannel: async () => {
        throw transport('http', 401, { code: '401', message: 'request id x-request-id: keep-me' });
      },
    } },
  });
  assert.equal(redactSecrets('request id x-request-id: keep-me'), 'request id x-request-id: keep-me');
  assert.doesNotMatch(JSON.stringify(unrelated), /x-request-id|keep-me/);
  assert.equal(unrelated.reminder, ERROR_REMINDER);

  const pathText = String.raw`path C:\"folder\" and C:\'file\'`;
  assert.ok(redactSecrets(pathText).includes(pathText));
  const pathResult = await selfTestPlatform('youtube', {
    companion: { youtube: {
      hasOAuth: true,
      getMyChannel: async () => {
        throw transport('http', 401, { code: '401', message: pathText });
      },
    } },
  });
  assert.doesNotMatch(JSON.stringify(pathResult), /path C:|folder|file/);
  assert.equal(pathResult.reminder, ERROR_REMINDER);

  for (const secret of ['q"tail9', 'b\\tail8']) {
    for (const message of [
      JSON.stringify({ refresh_token: secret }),
      JSON.stringify(JSON.stringify({ refresh_token: secret })).slice(1, -1),
    ]) {
      const masked = redactSecrets(message, [secret]);
      assert.match(masked, /\[redacted\]/);
      assert.equal(masked.includes('tail'), false, message);
      const escaped = await selfTestPlatform('youtube', {
        companion: { youtube: {
          hasOAuth: true,
          getMyChannel: async () => {
            throw transport('http', 401, { code: '401', message });
          },
        } },
        credentialFlags: { youtubeApiKey: secret },
      });
      assert.equal(JSON.stringify(escaped).includes('tail'), false, message);
      assert.equal(escaped.reminder, ERROR_REMINDER, message);
    }
  }
});

test('redactSecrets masks escaped JSON and quoted key values with commas, brackets, and escaped quotes', async () => {
  const cases = [
    [String.raw`{\"refresh_token\":\"abc,def\"}`, 'abc,def'],
    [String.raw`{\"refresh_token\":\"abc}def\"}`, 'abc}def'],
    [String.raw`{\"refresh_token\":\"abc]def\"}`, 'abc]def'],
    [String.raw`{\"refresh_token\":\"abc'def\"}`, "abc'def"],
    [String.raw`{"refresh_token":"abc,def"}`, 'abc,def'],
    [String.raw`{"refresh_token":"abc\"def"}`, String.raw`abc\"def`],
    [String.raw`refresh_token='abc\'def'`, String.raw`abc\'def`],
    [String.raw`password=abc,def`, 'abc,def'],
    [String.raw`password=(abc,def)`, 'abc,def'],
  ];
  for (const [message, leaked] of cases) {
    const direct = redactSecrets(message);
    assert.match(direct, /\[redacted\]/, message);
    assert.equal(direct.includes(leaked), false, message);
    const result = await selfTestPlatform('youtube', {
      companion: { youtube: {
        hasOAuth: true,
        getMyChannel: async () => {
          throw transport('http', 401, { code: '401', message });
        },
      } },
    });
    assert.doesNotMatch(JSON.stringify(result), new RegExp(leaked.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), message);
    assert.equal(result.reminder, ERROR_REMINDER, message);
  }
  const doubleEscapedCases = [
    [String.raw`{\"refresh_token\":\"abc\\\",def\"}`, ',def'],
    [String.raw`{\"refresh_token\":\"abc\\\"}def\"}`, 'def'],
    [String.raw`{\"refresh_token\":\"abc\\\"]def\"}`, 'def'],
  ];
  for (const [message, leaked] of doubleEscapedCases) {
    const direct = redactSecrets(message);
    assert.equal(direct, String.raw`{\"refresh_token\":\"[redacted]\"}`, message);
    assert.equal(direct.includes(leaked), false, message);
    assert.equal(direct.includes('def'), false, message);
    const result = await selfTestPlatform('youtube', {
      companion: { youtube: {
        hasOAuth: true,
        getMyChannel: async () => {
          throw transport('http', 401, { code: '401', message });
        },
      } },
    });
    assert.equal(JSON.stringify(result).includes('def'), false, message);
    assert.equal(result.reminder, ERROR_REMINDER, message);
  }
  const withUser = redactSecrets(String.raw`{\"refresh_token\":\"abc,def\",\"user\":\"bob\"}`);
  assert.match(withUser, /\[redacted\]/);
  assert.equal(withUser.includes('def'), false);
  assert.ok(withUser.includes(String.raw`\"user\":\"bob\"`));

  const quotedSecret = 'abc",def';
  const quotedMessage = JSON.stringify(JSON.stringify({ refresh_token: quotedSecret })).slice(1, -1);
  const quotedResult = await selfTestPlatform('youtube', {
    companion: { youtube: {
      hasOAuth: true,
      getMyChannel: async () => {
        throw transport('http', 401, { code: '401', message: quotedMessage });
      },
    } },
    credentialFlags: { youtubeApiKey: quotedSecret },
  });
  assert.equal(JSON.stringify(quotedResult).includes('def'), false);
  assert.equal(quotedResult.reminder, ERROR_REMINDER);
  assert.equal(redactSecrets('Invalid API key'), 'Invalid API key');
  const pathText = String.raw`path C:\"folder\" and C:\'file\'`;
  assert.ok(redactSecrets(pathText).includes(pathText));
  // The previous round's escaped-JSON rule remains as a fallback: a value
  // ending in a literal backslash is still masked without leaking its tail.
  for (const message of [
    String.raw`{\"refresh_token\":\"abc\\\"}`,
    String.raw`{\"refresh_token\":\"abc\\\\\"}`,
  ]) {
    const masked = redactSecrets(message);
    assert.match(masked, /\[redacted\]/, message);
    assert.equal(masked.includes('abc'), false, message);
  }
});

test('YouTube API-key-only self-test probes one public read, charges one unit, and never posts', async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    calls.push({ path: parsed.pathname, method: options.method || 'GET', query: parsed.searchParams });
    return jsonResponse({ items: [{ snippet: { title: 'Public Panda' } }] });
  };
  const youtube = new YouTubeAdapter({
    apiKey: 'u-yt-only-key', fetchImpl, config: mergeConfig(), safetyGate: gate(),
  });
  assert.equal(youtube.hasOAuth, false);
  const result = await selfTestPlatform('youtube', {
    companion: { youtube },
    credentialFlags: { youtubeApiKey: 'u-yt-only-key' },
  });
  assert.equal(result.ok, true);
  assert.match(result.message, /API key/);
  assert.match(result.message, /公開影片/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'GET');
  assert.match(calls[0].path, /\/videos$/);
  assert.equal(calls[0].query.get('chart'), 'mostPopular');
  assert.equal(calls[0].query.get('key'), 'u-yt-only-key');
  assert.equal(youtube.unitsUsed, 1);
  assert.doesNotMatch(JSON.stringify(result), /u-yt-only-key/);

  const badKey = 'u-yt-bad-400';
  const badYoutube = new YouTubeAdapter({
    apiKey: badKey,
    fetchImpl: async () => jsonResponse({
      error: {
        code: 400,
        message: `API key not valid: ${badKey}`,
        errors: [{ reason: 'keyInvalid', message: `API key not valid: ${badKey}` }],
      },
    }, 400),
    config: mergeConfig(),
    safetyGate: gate(),
  });
  const bad = await selfTestPlatform('youtube', {
    companion: { youtube: badYoutube },
    credentialFlags: { youtubeApiKey: badKey },
  });
  assert.equal(bad.category, 'credentials');
  assert.equal('detail' in bad, false);
  assert.doesNotMatch(JSON.stringify(bad), new RegExp(badKey));
  assert.equal(bad.reminder, ERROR_REMINDER);
  assert.match(bad.message, /請重新產生/);
});

test('YouTube OAuth token failure charges no quota units', async () => {
  const youtube = new YouTubeAdapter({
    clientId: 'yt-cfg-c', clientSecret: 'yt-cfg-s', refreshToken: 'yt-cfg-r',
    fetchImpl: async () => jsonResponse({}),
    config: mergeConfig(),
    safetyGate: gate(),
  });
  await assert.rejects(() => youtube.getMyChannel(), /no access token/);
  assert.equal(youtube.unitsUsed, 0);
  await assert.rejects(() => youtube.checkPublicRead(), /no access token/);
  assert.equal(youtube.unitsUsed, 0);
});

test('X OAuth refresh errors before dispatch release the reservation and leave usage at zero', async () => {
  const cases = [
    { fetchImpl: async () => jsonResponse({}), expected: /no access token/ },
    {
      fetchImpl: async () => jsonResponse({ error: 'invalid_grant' }, 401),
      expected: /HTTP 401/,
    },
    { fetchImpl: () => new Promise(() => {}), timeoutMs: 5, expected: /timed out/ },
  ];
  for (const [index, item] of cases.entries()) {
    const x = new XAdapter({
      clientId: `x-gen-c${index}`,
      clientSecret: `x-gen-s${index}`,
      refreshToken: `x-gen-r${index}`,
      fetchImpl: item.fetchImpl,
      config: mergeConfig({
        ...(item.timeoutMs ? { network: { timeoutMs: item.timeoutMs } } : {}),
        x: { enabled: true, dailyBudgetUsd: 1, ownedReadsOnly: false },
      }),
      safetyGate: gate(),
    });
    let caught = null;
    try {
      await x.verifyOwnIdentity();
    } catch (error) {
      caught = error;
    }
    assert.match(String(caught?.message), item.expected);
    assert.equal(caught?.notDispatched, true);
    assert.equal(x.spentUsd, 0);
    assert.equal(x.reservedUsd, 0);
  }
});

test('self-test X only verifies identity, states its US$0.010 cap, and never posts', async () => {
  let verifyCalls = 0;
  let writeCalls = 0;
  const adapter = {
    verifyOwnIdentity: async () => { verifyCalls += 1; return '42'; },
    createPost: async () => { writeCalls += 1; },
    replyToPost: async () => { writeCalls += 1; },
    likePost: async () => { writeCalls += 1; },
  };
  const ok = await selfTestPlatform('x', {
    companion: { x: adapter },
    settings: { platforms: { xDailyBudgetUsd: 0.05 } },
    credentialFlags: { xBearerToken: true },
  });
  assert.equal(ok.ok, true);
  assert.match(ok.message, /US\$0\.010/);
  assert.match(ok.message, /不發文/);
  assert.match(ok.costNote, /US\$0\.010/);
  assert.equal(verifyCalls, 1);
  assert.equal(writeCalls, 0);

  const noBudget = await selfTestPlatform('x', {
    companion: {},
    settings: { platforms: { xDailyBudgetUsd: 0 } },
    credentialFlags: { xBearerToken: true },
  });
  assert.equal(noBudget.category, 'config');
  assert.match(noBudget.message, /US\$0\.010/);
  assert.match(noBudget.prefix, /每日預算需大於 0 才能自檢/);
  assert.match(noBudget.prefix, /US\$0\.010/);
  assert.equal(noBudget.reminder, ERROR_REMINDER);

  const noCredential = await selfTestPlatform('x', {
    companion: {},
    settings: { platforms: { xDailyBudgetUsd: 1 } },
    credentialFlags: {},
  });
  assert.equal(noCredential.category, 'config');
  assert.match(noCredential.message, /尚未設定憑據/);

  const quota = await selfTestPlatform('x', {
    companion: { x: { verifyOwnIdentity: async () => {
      throw transport('local-refusal', null, null);
    } } },
    settings: { platforms: { xDailyBudgetUsd: 0.001 } },
  });
  assert.equal(quota.category, 'config');
});

test('self-test Meta reads only configured surfaces and reports the first failure', async () => {
  const calls = [];
  const adapter = {
    getFacebookPage: async (id) => { calls.push(['facebook', id]); return { id }; },
    getInstagramProfessionalAccount: async (id) => { calls.push(['instagram', id]); return { id }; },
    getThreadsProfile: async (id) => { calls.push(['threads', id]); return { id }; },
  };
  const ok = await selfTestPlatform('meta', {
    companion: { meta: adapter },
    settings: { platforms: {
      facebookPageId: 'fb-1', instagramAccountId: 'ig-1', threadsAccountId: null,
    } },
  });
  assert.equal(ok.ok, true);
  assert.deepEqual(calls, [['facebook', 'fb-1'], ['instagram', 'ig-1']]);
  assert.match(ok.message, /Facebook 粉專/);
  assert.match(ok.message, /Instagram 專業帳號/);
  assert.match(ok.costNote, /不發文/);

  const noIds = await selfTestPlatform('meta', {
    companion: { meta: adapter },
    settings: { platforms: {} },
  });
  assert.equal(noIds.category, 'config');
  assert.match(noIds.message, /尚未填帳號 ID/);

  const failed = await selfTestPlatform('meta', {
    companion: { meta: {
      getFacebookPage: async () => { throw transport('http', 403, { message: 'permission denied' }); },
      getInstagramProfessionalAccount: async () => ({ id: 'ig' }),
    } },
    settings: { platforms: { facebookPageId: 'fb-1', instagramAccountId: 'ig-1' } },
  });
  assert.equal(failed.category, 'permission');
  assert.match(failed.message, /Facebook 粉專.*權限不足/);
});
test('fixed error reminder matches the exact required literal string', () => {
  const expected = '⚠️該訊息可能有你的密鑰，如果你要截圖或分享，請先確認會自行遮住以及勿公開散布，另外我是不會記住這訊息，已遺忘。';
  assert.equal(ERROR_REMINDER, expected);
  assert.equal(ERROR_REMINDER.startsWith('\u26A0\uFE0F'), true);
  assert.equal(ERROR_REMINDER.endsWith('已遺忘。'), true);
  assert.equal(formatErrorText('quota').endsWith(expected), true);
});

test('platform payload whitelist accepts every allowed shape and rejects unreviewed fields', () => {
  assert.equal(assertPlatformPayload('youtube', 'token-refresh', {
    grant_type: 'refresh_token', client_id: 'id', client_secret: 'sec', refresh_token: 'ref',
  }).grant_type, 'refresh_token');
  assert.equal(assertPlatformPayload('youtube', 'comment-query', { part: 'snippet' }).part, 'snippet');
  assert.equal(assertPlatformPayload('youtube', 'rate-query', { id: 'v1', rating: 'like' }).rating, 'like');
  assert.equal(assertPlatformPayload('youtube', 'comment', {
    snippet: { videoId: 'v1', topLevelComment: { snippet: { textOriginal: 'hi' } } },
  }).snippet.videoId, 'v1');
  assert.equal(assertPlatformPayload('youtube', 'reply', {
    snippet: { parentId: 'c1', textOriginal: 'reply' },
  }).snippet.parentId, 'c1');
  assert.equal(assertPlatformPayload('x', 'token-refresh', {
    grant_type: 'refresh_token', refresh_token: 'ref',
  }).grant_type, 'refresh_token');
  assert.equal(assertPlatformPayload('x', 'post', { text: 'hello' }).text, 'hello');
  assert.equal(assertPlatformPayload('x', 'reply', {
    text: 'reply', reply: { in_reply_to_tweet_id: '123' },
  }).reply.in_reply_to_tweet_id, '123');
  assert.equal(assertPlatformPayload('x', 'like', { tweet_id: '123' }).tweet_id, '123');
  assert.equal(assertPlatformPayload('meta', 'facebook-post', { message: 'hi' }).message, 'hi');
  assert.equal(assertPlatformPayload('meta', 'instagram-media', {
    image_url: 'https://example.com/a.jpg', caption: 'cap',
  }).caption, 'cap');
  assert.equal(assertPlatformPayload('meta', 'publish', { creation_id: 'c1' }).creation_id, 'c1');
  assert.equal(assertPlatformPayload('meta', 'threads-post', {
    media_type: 'TEXT', text: 'hi',
  }).text, 'hi');

  assert.deepEqual(Object.keys(PLATFORM_PAYLOAD_WHITELIST), ['youtube', 'x', 'meta']);
  assert.throws(() => assertPlatformPayload('x', 'post', { text: 'hi', extra: 'no' }),
    /not allowed/);
  assert.throws(() => assertPlatformPayload('youtube', 'comment', {
    snippet: { videoId: 'v1', extra: true, topLevelComment: { snippet: { textOriginal: 'hi' } } },
  }), /not allowed/);
  assert.throws(() => assertPlatformPayload('x', 'reply', {
    text: 'hi', reply: { in_reply_to_tweet_id: '123', extra: 'no' },
  }), /not allowed/);
  assert.throws(() => assertPlatformPayload('x', 'unknown', { text: 'hi' }), /unsupported platform payload action/);
  assert.throws(() => assertPlatformPayload('mastodon', 'post', { text: 'hi' }), /unsupported platform payload/);
  assert.throws(() => assertPlatformPayload('x', 'post', 'not an object'), /must be a plain object/);
});

test('B2 platform payload whitelist blocks prototype, accessor, symbol, and non-enumerable bypasses and returns a clean copy', () => {
  const original = { text: 'hi' };
  const copy = assertPlatformPayload('x', 'post', original);
  assert.deepEqual(copy, { text: 'hi' });
  assert.notEqual(copy, original);
  original.text = 'changed';
  assert.equal(copy.text, 'hi');
  assert.equal(JSON.stringify(copy), JSON.stringify({ text: 'hi' }));

  const nestedOriginal = {
    snippet: { videoId: 'v1', topLevelComment: { snippet: { textOriginal: 'hi' } } },
  };
  const nestedCopy = assertPlatformPayload('youtube', 'comment', nestedOriginal);
  nestedOriginal.snippet.videoId = 'changed';
  assert.equal(nestedCopy.snippet.videoId, 'v1');
  assert.deepEqual(Object.keys(nestedCopy), ['snippet']);
  assert.deepEqual(Object.keys(nestedCopy.snippet), ['videoId', 'topLevelComment']);

  const nullProto = Object.create(null);
  nullProto.text = 'hi';
  assert.equal(assertPlatformPayload('x', 'post', nullProto).text, 'hi');
  assert.equal(assertPlatformPayload('x', 'post', { text: 'hi' }).text, 'hi');
  assert.equal(assertPlatformPayload('meta', 'facebook-post', { message: 'hi' }).message, 'hi');
  assert.equal(assertPlatformPayload('meta', 'token-refresh', {
    grant_type: 'ig_refresh_token', access_token: 'tok',
  }).access_token, 'tok');
  assert.throws(() => assertPlatformPayload('meta', 'token-refresh', {
    grant_type: 'ig_refresh_token', access_token: 'tok', extra: 'no',
  }), /not allowed/);

  class Payload { constructor() { this.text = 'hi'; } }
  assert.throws(() => assertPlatformPayload('x', 'post', new Payload()), /must be a plain object/);
  assert.throws(() => assertPlatformPayload('x', 'post', new Map()), /must be a plain object/);
  assert.throws(() => assertPlatformPayload('x', 'post', new Date()), /must be a plain object/);
  assert.throws(() => assertPlatformPayload('x', 'post', Object.assign(Object.create({ extra: true }), { text: 'hi' })),
    /must be a plain object/);
  assert.throws(() => assertPlatformPayload('x', 'post', Object.assign(
    Object.create({ toJSON() { return { text: 'x' }; } }), { text: 'hi' },
  )), /must be a plain object/);

  const hiddenToJSON = { text: 'hi' };
  Object.defineProperty(hiddenToJSON, 'toJSON', { value: () => ({ text: 'x' }), enumerable: false });
  assert.throws(() => assertPlatformPayload('x', 'post', hiddenToJSON), /not allowed/);

  const getter = {};
  Object.defineProperty(getter, 'text', { enumerable: true, get() { return 'hi'; } });
  assert.throws(() => assertPlatformPayload('x', 'post', getter), /data property/);

  const withSymbol = { text: 'hi' };
  withSymbol[Symbol('extra')] = 'x';
  assert.throws(() => assertPlatformPayload('x', 'post', withSymbol), /symbol/);

  const hiddenField = { text: 'hi' };
  Object.defineProperty(hiddenField, 'text', { value: 'hi', enumerable: false });
  assert.throws(() => assertPlatformPayload('x', 'post', hiddenField), /enumerable/);

  assert.throws(() => assertPlatformPayload('x', 'post', { text: { nested: 'no' } }), /scalar/);
});

test('B2 Meta token refresh sends only whitelisted parameters and wraps failures in the shared safe error format', async () => {
  const urls = [];
  const successFetch = async (url) => {
    urls.push(new URL(String(url)));
    return jsonResponse({ access_token: 'unit-refreshed', expires_in: 3600 });
  };
  const successMeta = new MetaAdapter({
    instagramAccessToken: 'unit-ig-token', threadsAccessToken: 'unit-th-token',
    fetchImpl: successFetch, config: mergeConfig(), safetyGate: gate(),
  });
  await successMeta.refreshInstagramToken();
  await successMeta.refreshThreadsToken();
  assert.deepEqual([...urls[0].searchParams.keys()].sort(), ['access_token', 'grant_type']);
  assert.deepEqual([...urls[1].searchParams.keys()].sort(), ['access_token', 'grant_type']);
  assert.equal(urls[0].searchParams.get('grant_type'), 'ig_refresh_token');
  assert.equal(urls[1].searchParams.get('grant_type'), 'th_refresh_token');

  const rawPlatformValue = 'meta-refresh-raw-value';
  const failingFetch = async () => jsonResponse({
    error: { message: `invalid_grant ${rawPlatformValue}`, type: 'OAuthException', code: 190 },
  }, 401);
  const failingMeta = new MetaAdapter({
    instagramAccessToken: 'unit-ig-token', fetchImpl: failingFetch,
    config: mergeConfig(), safetyGate: gate(),
  });
  let httpError;
  await assert.rejects(() => failingMeta.refreshInstagramToken(), (error) => {
    httpError = error;
    return true;
  });
  assert.equal(httpError.kind, 'http');
  assert.equal(httpError.status, 401);
  assert.equal(httpError.platformError, undefined);
  assert.equal(httpError.safe.category, 'credentials');
  assert.equal(httpError.safe.platform, 'meta');
  assert.equal(httpError.message, httpError.safe.display);
  assert.equal(JSON.stringify(httpError.message).includes(rawPlatformValue), false);
  assert.equal(String(httpError).includes(rawPlatformValue), false);

  const timeoutFetch = () => new Promise(() => {});
  const timeoutMeta = new MetaAdapter({
    threadsAccessToken: 'unit-th-token', fetchImpl: timeoutFetch,
    config: mergeConfig({ network: { timeoutMs: 5 } }), safetyGate: gate(),
  });
  let timeoutError;
  await assert.rejects(() => timeoutMeta.refreshThreadsToken(), (error) => {
    timeoutError = error;
    return true;
  });
  assert.equal(timeoutError.kind, 'timeout');
  assert.equal(timeoutError.platformError, undefined);
  assert.equal(timeoutError.safe.category, 'network');
  assert.equal(timeoutError.safe.platform, 'meta');
  assert.equal(timeoutError.message, timeoutError.safe.display);
});


test('B2 clean whitelist copies keep hidden toJSON proxies from leaking fields into serialized request bodies', async () => {
  const target = { text: 'hi', extra: 'leak' };
  const proxy = new Proxy(target, {
    ownKeys() { return ['text']; },
    getOwnPropertyDescriptor(object, key) {
      if (key === 'text') {
        return { value: object.text, writable: true, enumerable: true, configurable: true };
      }
      return undefined;
    },
    get(object, key, receiver) {
      if (key === 'toJSON') return () => ({ text: 'hi', extra: 'leak' });
      return Reflect.get(object, key, receiver);
    },
  });
  const clean = assertPlatformPayload('x', 'post', proxy);
  assert.deepEqual(clean, { text: 'hi' });
  assert.equal(JSON.stringify(proxy).includes('leak'), true);
  assert.equal(JSON.stringify(clean).includes('leak'), false);

  const bodies = [];
  const fetchImpl = async (url, options = {}) => {
    bodies.push(String(options.body ?? ''));
    return jsonResponse({ data: { id: '77' } });
  };
  const x = new XAdapter({
    bearerToken: 'unit-x-clean', fetchImpl,
    config: mergeConfig({ x: { enabled: true, dailyBudgetUsd: 5 } }),
    safetyGate: new SafetyGate({ allowWrite: true }),
  });
  await x.postTweet('panda hello');
  assert.equal(bodies.some((body) => body.includes('leak')), false);
  assert.deepEqual(Object.keys(JSON.parse(bodies[0])), ['text']);
});

test('B2 Meta refresh failures keep their safe category when classified again', async () => {
  const invalidGrantFetch = async () => jsonResponse({
    error: { message: 'invalid_grant', type: 'OAuthException' },
  }, 400);
  const failingMeta = new MetaAdapter({
    instagramAccessToken: 'unit-ig-token', fetchImpl: invalidGrantFetch,
    config: mergeConfig(), safetyGate: gate(),
  });
  let httpError;
  await assert.rejects(() => failingMeta.refreshInstagramToken(), (error) => {
    httpError = error;
    return true;
  });
  assert.equal(httpError.safe.category, 'credentials');
  assert.equal(classifySafeError(httpError), 'credentials');

  const timeoutMeta = new MetaAdapter({
    threadsAccessToken: 'unit-th-token', fetchImpl: () => new Promise(() => {}),
    config: mergeConfig({ network: { timeoutMs: 5 } }), safetyGate: gate(),
  });
  let timeoutError;
  await assert.rejects(() => timeoutMeta.refreshThreadsToken(), (error) => {
    timeoutError = error;
    return true;
  });
  assert.equal(timeoutError.safe.category, 'network');
  assert.equal(classifySafeError(timeoutError), 'network');
});
