import test from 'node:test';
import assert from 'node:assert/strict';
import * as packageApi from '../src/index.mjs';
import { MetaAdapter, XAdapter, YouTubeAdapter } from '../src/adapters.mjs';
import { ALLOWED_HOSTS, assertAllowedUrl, fetchJson } from '../src/allowlist.mjs';
import { DEFAULT_CONFIG, mergeConfig, validateConfig } from '../src/config.mjs';
import { MemoryStore, SafetyGate } from '../src/core.mjs';
import { createUniversalCompanion } from '../src/factory.mjs';
import { createModelProvider } from '../src/models.mjs';

const gate = () => new SafetyGate();
const okFetch = async (url, options) => ({
  ok: true,
  status: 200,
  headers: { get: () => null },
  text: async () => JSON.stringify({ url: String(url), method: options.method }),
});
const identityFetch = (id) => async (url) => ({
  ok: true,
  status: 200,
  headers: { get: () => null },
  text: async () => (String(url).endsWith('/users/me')
    ? JSON.stringify({ data: { id } })
    : '{}'),
});

test('X reservation settles on its own UTC day across midnight', async () => {
  let now = new Date('2026-12-25T23:59:59Z');
  const releases = [];
  const slowFetch = () => new Promise((resolve) => {
    releases.push(() => resolve({
      ok: true, status: 200, headers: { get: () => null }, text: async () => '{}',
    }));
  });
  const config = mergeConfig({
    x: { enabled: true, dailyBudgetUsd: 0.005, ownedReadsOnly: false, ownUserId: null },
  });
  const x = new XAdapter({
    bearerToken: 'x-midnight-token', fetchImpl: slowFetch, config, safetyGate: gate(), now: () => now,
  });
  const first = x.getOwnPosts('999', 1);
  assert.equal(x.reservedUsd, 0.005);

  now = new Date('2026-12-26T00:00:01Z');
  assert.equal(x.reservedUsd, 0);
  assert.equal(x.spentUsd, 0);
  const second = x.getOwnPosts('999', 1);
  assert.equal(x.reservedUsd, 0.005);

  // The pre-midnight request finishes now; it must not release or charge
  // the new day's reservation.
  releases[0]();
  await first;
  assert.equal(x.reservedUsd, 0.005);
  assert.equal(x.spentUsd, 0);
  await assert.rejects(() => x.getOwnPosts('999', 1), /budget would be exceeded/);

  releases[1]();
  await second;
  assert.equal(x.reservedUsd, 0);
  assert.equal(x.spentUsd, 0.005);
});

test('X dispatched failures still count against the daily budget', async () => {
  const config = mergeConfig({
    x: { enabled: true, dailyBudgetUsd: 0.005, ownedReadsOnly: false, ownUserId: null },
  });
  const x = new XAdapter({
    bearerToken: 'x-failure-token',
    fetchImpl: async () => ({
      ok: false, status: 500, headers: { get: () => null }, text: async () => '{}',
    }),
    config,
    safetyGate: gate(),
  });
  await assert.rejects(() => x.getOwnPosts('999', 1), /HTTP 500/);
  assert.equal(x.spentUsd, 0.005);
  await assert.rejects(() => x.getOwnPosts('999', 1), /budget would be exceeded/);
});

test('Meta adapter rejects me and dot path segments', async () => {
  const meta = new MetaAdapter({
    accessToken: 'meta-segment-token', fetchImpl: okFetch, config: mergeConfig(), safetyGate: gate(),
  });
  for (const segment of ['me', 'ME', '.', '..', '.me', 'me.', 'a..b', 'oauth', 'search', 'app', 'debug_token']) {
    await assert.rejects(() => meta.getFacebookPage(segment), /invalid pageId/);
    await assert.rejects(() => meta.getInstagramProfessionalAccount(segment), /invalid accountId/);
    await assert.rejects(() => meta.getThreadsProfile(segment), /invalid accountId/);
  }
});

test('safety gate and source validation catch credential variants', () => {
  const safetyGate = gate();
  for (const text of [
    'YOUTUBE_API_KEY=abcdefghijklmnop',
    'META_ACCESS_TOKEN=abcdefghijklmnop',
    '{"access_token": "abcdefghijklmnop"}',
    "'client_secret' = 'abcdefghijklmnop'",
    'x-api-key: abcdefghijklmnop',
    'Authorization: Basic abcdefghijklmnop',
    'sk_live_abcdefghijklmnop1234',
    'xoxb-1234567890-abcdefghij',
    'GOCSPX-abcdefghijklmnop1234',
    'https://www.youtube.com/watch?v=x#access_token=abc123',
    'https://www.youtube.com/watch?v=x&access_token[]=abc123',
    'https://www.youtube.com/watch?v=x&%2561ccess_token=abc123',
    'https://www.youtube.com/access_token/abc123',
    'cookie2=abcdefghijklmnop',
    'the token is abcdefghijklmnop1234',
  ]) {
    assert.throws(() => safetyGate.assertSafeText(text), /possible secret/, text);
  }

  const memory = new MemoryStore();
  for (const url of [
    'https://www.youtube.com/watch?v=x&x-api-key=abc123',
    'https://www.youtube.com/watch?v=x&oauth_token=abc123',
    'https://www.youtube.com/watch?v=x&code=abc123',
    'https://www.youtube.com/watch?v=x#access_token=abc123',
    'https://www.youtube.com/watch?v=x&access_token[]=abc',
    'https://www.youtube.com/watch?v=x&%2561ccess_token=abc',
    'https://www.youtube.com/access_token/abc123',
    'https://www.youtube.com/%2561ccess_token/abc123',
  ]) {
    assert.throws(() => memory.add({
      text: 'note', source: { platform: 'youtube', id: 'x', url },
    }), /credential|fragment/, url);
  }
});

test('config snapshot is frozen and immune to later caller mutation', async () => {
  const mutable = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  mutable.x = { enabled: true, dailyBudgetUsd: 0.005, ownedReadsOnly: false, ownUserId: null };
  const x = new XAdapter({
    bearerToken: 'x-snapshot-token', fetchImpl: okFetch, config: mutable, safetyGate: gate(),
  });
  mutable.x.dailyBudgetUsd = 100;
  mutable.x.enabled = false;
  mutable.network.timeoutMs = 1;
  assert.equal(x.dailyBudgetUsd, 0.005);
  assert.equal(x.enabled, true);
  await x.getOwnPosts('999', 1);
  await assert.rejects(() => x.getOwnPosts('999', 1), /budget would be exceeded/);

  const merged = mergeConfig({ youtube: { dailyUnitLimit: 5 } });
  assert.throws(() => { merged.youtube.dailyUnitLimit = 10_000; }, TypeError);
  assert.throws(() => { merged.schedule.windows.push({ start: '01:00', end: '02:00' }); }, TypeError);
  assert.throws(() => mergeConfig({ network: { timeoutMs: '1000' } }), /timeoutMs/);
  assert.throws(() => validateConfig({ ...DEFAULT_CONFIG, surprise: true }), /unknown config key/);
});

test('public fetchJson is GET-only and the write transport is not exported', async () => {
  assert.equal(packageApi.fetchJsonWithMethod, undefined);
  let called = false;
  const fetchImpl = async () => { called = true; throw new Error('must not be called'); };
  await assert.rejects(
    () => fetchJson('https://api.x.com/2/users/me', { fetchImpl, method: 'POST', body: '{}' }),
    /read-only/,
  );
  await assert.rejects(
    () => fetchJson('https://api.x.com/2/users/me', { fetchImpl, body: '{}' }),
    /read-only/,
  );
  await assert.rejects(
    () => fetchJson('http://127.0.0.1:9999/admin/delete', { fetchImpl, allowLocalhost: true }),
    /read-only/,
  );
  await assert.rejects(
    () => fetchJson('https://graph.facebook.com/v25.0/me', {
      fetchImpl, headers: { 'x-http-method-override': 'POST' },
    }),
    /read-only/,
  );
  assert.equal(called, false);
  assert.equal(Object.isFrozen(ALLOWED_HOSTS), true);
  assert.throws(() => ALLOWED_HOSTS.push('example.com'), TypeError);
  assert.throws(() => assertAllowedUrl('https://example.com'), /not allowlisted/);
});

test('quota ledgers are shared across instances with the same credential', async () => {
  const youtubeConfig = mergeConfig({ youtube: { dailyUnitLimit: 1, dailySearchLimit: 1 } });
  const firstYoutube = new YouTubeAdapter({
    apiKey: 'youtube-shared-key', fetchImpl: okFetch, config: youtubeConfig, safetyGate: gate(),
  });
  const secondYoutube = new YouTubeAdapter({
    apiKey: 'youtube-shared-key', fetchImpl: okFetch, config: youtubeConfig, safetyGate: gate(),
  });
  await firstYoutube.searchVideos('factory');
  await assert.rejects(() => secondYoutube.searchVideos('again'), /daily search limit/);

  const xConfig = mergeConfig({
    x: { enabled: true, dailyBudgetUsd: 0.005, ownedReadsOnly: false, ownUserId: null },
  });
  const firstX = new XAdapter({
    bearerToken: 'x-shared-token', fetchImpl: okFetch, config: xConfig, safetyGate: gate(),
  });
  const secondX = new XAdapter({
    bearerToken: 'x-shared-token', fetchImpl: okFetch, config: xConfig, safetyGate: gate(),
  });
  await firstX.getOwnPosts('999', 1);
  await assert.rejects(() => secondX.getOwnPosts('999', 1), /budget would be exceeded/);
});

test('owned reads trust only the verified X identity', async () => {
  // Config claims the victim is the owner; the token actually belongs to 123.
  const mismatch = new XAdapter({
    bearerToken: 'x-mismatch-token',
    fetchImpl: identityFetch('123'),
    config: mergeConfig({ x: { enabled: true, dailyBudgetUsd: 0.02, ownUserId: '999' } }),
    safetyGate: gate(),
  });
  await assert.rejects(() => mismatch.verifyOwnIdentity(), /does not match/);
  await assert.rejects(() => mismatch.getOwnPosts('999', 1), /does not match/);

  // A matching config claim still gets conservative post pricing until the
  // identity is verified through the API.
  const unverified = new XAdapter({
    bearerToken: 'x-unverified-token',
    fetchImpl: identityFetch('123'),
    config: mergeConfig({
      x: { enabled: true, dailyBudgetUsd: 0.005, ownedReadsOnly: false, ownUserId: '123' },
    }),
    safetyGate: gate(),
  });
  await unverified.getOwnPosts('123', 1);
  assert.equal(unverified.spentUsd, 0.005);
});

test('model base path must match exactly and overrides are rejected', () => {
  const configFor = (baseUrl) => mergeConfig({
    model: { provider: 'openai', model: 'gpt-test', baseUrl },
  });
  for (const baseUrl of [
    'https://api.openai.com/v1evil',
    'https://api.openai.com/v1/admin',
    'https://api.openai.com/v1?next=/admin',
    'https://user:pass@api.openai.com/v1',
  ]) {
    assert.throws(() => createModelProvider({
      apiKey: 'model-key', config: configFor(baseUrl), safetyGate: gate(),
    }), /base path|query|userinfo/, baseUrl);
  }
  assert.throws(() => createModelProvider({
    apiKey: 'model-key',
    config: configFor(null),
    safetyGate: gate(),
    provider: 'local',
    baseUrl: 'http://127.0.0.1:9999/v1',
    allowCustomLocalEndpoint: true,
  }), /unsupported override/);
});

test('IPv6 loopback localhost is recognized', () => {
  assert.equal(
    assertAllowedUrl('http://[::1]:11434/v1', { allowLocalhost: true }).hostname,
    '[::1]',
  );
  const provider = createModelProvider({
    config: mergeConfig({
      model: { provider: 'local', model: 'local-test', baseUrl: 'http://[::1]:11434/v1' },
    }),
    safetyGate: gate(),
  });
  assert.match(provider.buildRequest('hi').url, /\[::1\]:11434\/v1\/chat\/completions/);
  assert.throws(() => createModelProvider({
    config: mergeConfig({
      model: { provider: 'local', model: 'local-test', baseUrl: 'http://[::1]:9999/v1' },
    }),
    safetyGate: gate(),
  }), /explicit allowCustomLocalEndpoint/);
});

test('stream chunks are validated and binary views are accepted', async () => {
  const streamResponse = (chunks) => async () => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    body: {
      getReader: () => {
        let index = 0;
        return {
          read: async () => (index < chunks.length
            ? { done: false, value: chunks[index++] }
            : { done: true, value: undefined }),
          cancel: async () => {},
          releaseLock: () => {},
        };
      },
    },
  });
  await assert.rejects(
    () => fetchJson('https://api.x.com/2/users/me', { fetchImpl: streamResponse(['{"ok":true}']) }),
    /not binary data/,
  );
  await assert.rejects(
    () => fetchJson('https://api.x.com/2/users/me', { fetchImpl: streamResponse([null]) }),
    /not binary data/,
  );
  const bytes = new TextEncoder().encode('{"ok":true}');
  assert.deepEqual(
    await fetchJson('https://api.x.com/2/users/me', {
      fetchImpl: streamResponse([bytes.buffer]),
    }),
    { ok: true },
  );
  assert.deepEqual(
    await fetchJson('https://api.x.com/2/users/me', {
      fetchImpl: streamResponse([new DataView(bytes.buffer)]),
    }),
    { ok: true },
  );
  await assert.rejects(
    () => fetchJson('https://api.x.com/2/users/me', {
      fetchImpl: async () => ({
        ok: true, status: 200,
        headers: { get: () => 'not-a-number' },
        text: async () => '{}',
      }),
    }),
    /content-length is invalid/,
  );
});

test('factory outbound share cannot substitute its safety gate', () => {
  const companion = createUniversalCompanion({
    config: {
      readOnly: true, allowWrite: false, write: { enabled: false, mode: 'pending' },
    },
    credentials: { youtubeApiKey: 'youtube-factory-key', metaAccessToken: 'meta-factory-token' },
    fetchImpl: okFetch,
  });
  companion.shareDesire.observe(1);
  assert.throws(() => companion.prepareOutboundShare({
    text: 'hello',
    safetyGate: new SafetyGate({ allowWrite: true }),
    approval: { explicit: true, action: 'share' },
  }), /writes are disabled/);
  assert.throws(() => { companion.shareDesire.score = 99; }, TypeError);
  assert.throws(() => { companion.schedule.windows.length = 0; }, TypeError);
});
