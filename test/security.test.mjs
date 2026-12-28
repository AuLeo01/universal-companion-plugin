import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertPublicHostname, assertPublicImageUrl, canonicalPublicImageUrl,
  isPrivateOrLoopbackHostname, isPublicIpAddress,
} from '../src/allowlist.mjs';
import { MetaAdapter } from '../src/adapters.mjs';
import { createUniversalCompanion } from '../src/factory.mjs';
import { SafetyGate } from '../src/core.mjs';
import { mergeConfig } from '../src/config.mjs';

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];

test('embedded IPv4 in IPv6 and non-public IPv6 ranges are refused', () => {
  for (const host of [
    '::7f00:1', '[::7f00:1]', '::127.0.0.1', '::1', '::',
    '::ffff:7f00:1', '::ffff:127.0.0.1', '::ffff:10.0.0.5', '::ffff:192.168.1.1',
    '::ffff:0:127.0.0.1', '::ffff:0:7f00:1',
    '64:ff9b::7f00:1', '64:ff9b::10.0.0.5', '64:ff9b:1::7f00:1',
    '2002:7f00:1::', '2002:0a00:0005::',
    '2001:0:4136:e378:8000:63bf:3fff:fdd2',
    '2001:db8::1', '2001:2::1', '2001:10::1', '2001:20::1', '100::1', '3fff::1',
    '2001:1::1', '2001:1::2', '2001:1::3', '2001:1::4', '2001:5::1',
    '2001:100::1', '2001:1ff::1', '2001:3::1', '2001:4:112::1',
    '2001:30::1', '2620:4f:8000::1', '5f00::1', '100:0:0:1::1',
    'fc00::1', 'fd12::1', 'fe80::1', 'fec0::1', 'ff02::1',
    '127.0.0.1', '10.0.0.5', '172.16.0.1', '192.168.1.1', '169.254.1.1', '100.64.0.1',
    '198.18.0.1', '192.0.2.1', '198.51.100.1', '203.0.113.1', '0.0.0.0', '224.0.0.1',
    'localhost', 'foo.localhost', 'printer.local', '2130706433', '0x7f000001',
    '::::', '[::1',
  ]) {
    assert.equal(isPrivateOrLoopbackHostname(host), true, host);
    assert.equal(isPublicIpAddress(host.replace(/^\[|\]$/g, '')), false, host);
  }
  for (const host of [
    '8.8.8.8', '1.1.1.1', '2606:4700:4700::1111', '::ffff:8.8.8.8',
    '2001:4860:4860::8888', '2620:4f:8001::1', '5eff::1', 'example.com',
  ]) {
    assert.equal(isPrivateOrLoopbackHostname(host), false, host);
  }
  assert.equal(isPublicIpAddress('93.184.216.34'), true);
  assert.equal(isPublicIpAddress('2606:2800:220:1:248:1893:25c8:1946'), true);
  assert.equal(isPublicIpAddress('::ffff:8.8.8.8'), true);
  assert.equal(isPublicIpAddress('2001:4860:4860::8888'), true);
});
test('the whole 2001::/23 special-purpose block is refused while public 2001:4860 remains allowed', async () => {
  for (const host of ['2001:1::4', '2001:5::1', '2001:100::1', '2001:1ff::1']) {
    assert.equal(isPrivateOrLoopbackHostname(host), true, host);
    assert.equal(isPublicIpAddress(host), false, host);
    await assert.rejects(
      () => assertPublicImageUrl(`https://[${host}]/pic.jpg`, { lookup: publicLookup }),
      /public https URL/,
      host,
    );
  }
  assert.equal(isPrivateOrLoopbackHostname('2001:4860:4860::8888'), false);
  assert.equal(isPublicIpAddress('2001:4860:4860::8888'), true);
  const parsed = await assertPublicImageUrl(
    'https://[2001:4860:4860::8888]/pic.jpg', { lookup: publicLookup });
  assert.equal(parsed.href, 'https://[2001:4860:4860::8888]/pic.jpg');
});
test('short, hex, and non-canonical IP-like hostnames are refused before DNS lookup', async () => {
  const ipLike = [
    '127.1', '10.1', '192.168.1', '0177.1', '0x7f.1', '0x7f000001',
    '2130706433', '1.2.3.4.5', '127.0.0.1.5', '0x7f.0.0.1',
  ];
  let lookups = 0;
  const lookup = async () => {
    lookups += 1;
    return [{ address: '93.184.216.34', family: 4 }];
  };
  for (const host of ipLike) {
    assert.equal(isPrivateOrLoopbackHostname(host), true, host);
    assert.equal(isPublicIpAddress(host), false, host);
    await assert.rejects(
      () => assertPublicHostname(host, { lookup }),
      /private\/loopback/,
      host,
    );
  }
  assert.equal(lookups, 0);
  assert.equal(isPrivateOrLoopbackHostname('8.8.8.8'), false);
  assert.equal(isPublicIpAddress('8.8.8.8'), true);
  assert.deepEqual(await assertPublicHostname('8.8.8.8', { lookup }), ['8.8.8.8']);
  assert.equal(lookups, 0);
});

test('public hostname checks require every DNS answer to be public and reject resolution failures', async () => {
  let seen = null;
  const addresses = await assertPublicHostname('images.example.com', {
    lookup: async (host, options) => {
      seen = { host, options };
      return [
        { address: '93.184.216.34', family: 4 },
        { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
      ];
    },
  });
  assert.deepEqual(addresses, ['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946']);
  assert.deepEqual(seen, { host: 'images.example.com', options: { all: true, verbatim: true } });

  for (const answers of [
    [{ address: '127.0.0.1', family: 4 }],
    [{ address: '93.184.216.34', family: 4 }, { address: '::7f00:1', family: 6 }],
    [{ address: '64:ff9b::7f00:1', family: 6 }],
    [{ address: '2002:7f00:1::', family: 6 }],
    [{ address: 'not-an-ip', family: 4 }],
  ]) {
    await assert.rejects(
      () => assertPublicHostname('images.example.com', { lookup: async () => answers }),
      /private\/loopback/,
    );
  }
  await assert.rejects(
    () => assertPublicHostname('images.example.com', { lookup: async () => [] }),
    /could not be resolved/,
  );
  await assert.rejects(
    () => assertPublicHostname('images.example.com', { lookup: async () => { throw new Error('DNS failure'); } }),
    /could not be resolved/,
  );
  await assert.rejects(
    () => assertPublicHostname('127.0.0.1', { lookup: publicLookup }),
    /private\/loopback/,
  );
  await assert.rejects(
    () => assertPublicHostname('::7f00:1', { lookup: publicLookup }),
    /private\/loopback/,
  );
});

test('public image URLs reject non-https, userinfo, ports, fragments, and private hosts before DNS', async () => {
  let lookups = 0;
  const lookup = async () => { lookups += 1; return [{ address: '93.184.216.34', family: 4 }]; };
  for (const imageUrl of [
    'http://images.example.com/pic.jpg',
    'https://user:pass@images.example.com/pic.jpg',
    'https://images.example.com:8443/pic.jpg',
    'https://images.example.com/pic.jpg#frag',
    'https://127.0.0.1/pic.jpg',
    'https://[::7f00:1]/pic.jpg',
    'https://[64:ff9b::7f00:1]/pic.jpg',
    'https://[2002:7f00:1::]/pic.jpg',
  ]) {
    await assert.rejects(() => assertPublicImageUrl(imageUrl, { lookup }), /public https URL/);
  }
  await assert.rejects(() => assertPublicImageUrl('not a url', { lookup }), /valid URL/);
  assert.equal(lookups, 0);
  const parsed = await assertPublicImageUrl('https://images.example.com/pic.jpg', { lookup });
  assert.equal(parsed.href, 'https://images.example.com/pic.jpg');
  assert.equal(lookups, 1);
  await assert.rejects(
    () => assertPublicImageUrl('https://images.example.com/pic.jpg', {
      lookup: async () => [{ address: '10.0.0.5', family: 4 }],
    }),
    /private\/loopback/,
  );
});

test('Meta adapter resolves the Instagram image host before sending and never fetches a private target', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return { ok: true, status: 200, headers: { get: () => null }, text: async () => '{"id":"1"}' }; };
  const config = mergeConfig({ write: { enabled: true, mode: 'auto' } });
  const privateAdapter = new MetaAdapter({
    accessToken: 'test-token',
    fetchImpl,
    config,
    safetyGate: new SafetyGate({ allowWrite: true }),
    dnsLookup: async () => [{ address: '127.0.0.1', family: 4 }],
  });
  await assert.rejects(
    () => privateAdapter.postInstagramProfessional('1234567890', {
      caption: 'caption', imageUrl: 'https://images.example.com/pic.jpg',
    }),
    /private\/loopback/,
  );
  assert.equal(calls, 0);

  const unresolvedAdapter = new MetaAdapter({
    accessToken: 'test-token',
    fetchImpl,
    config,
    safetyGate: new SafetyGate({ allowWrite: true }),
    dnsLookup: async () => { throw new Error('DNS down'); },
  });
  await assert.rejects(
    () => unresolvedAdapter.postInstagramProfessional('1234567890', {
      caption: 'caption', imageUrl: 'https://images.example.com/pic.jpg',
    }),
    /could not be resolved/,
  );
  assert.equal(calls, 0);

  const urls = [];
  const publicAdapter = new MetaAdapter({
    accessToken: 'test-token',
    fetchImpl: async (url) => {
      calls += 1;
      urls.push(String(url));
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () => JSON.stringify({ id: calls === 1 ? 'container-1' : 'media-1' }),
      };
    },
    config,
    safetyGate: new SafetyGate({ allowWrite: true }),
    dnsLookup: publicLookup,
  });
  const result = await publicAdapter.postInstagramProfessional('1234567890', {
    caption: 'caption', imageUrl: 'https://images.example.com/pic.jpg',
  });
  assert.equal(result.remoteId, 'media-1');
  assert.equal(result.containerId, 'container-1');
  assert.equal(calls, 2);
  assert.match(urls[0], /graph\.instagram\.com\/.*\/1234567890\/media/);
  assert.match(urls[1], /media_publish/);
});

test('write service refuses private DNS before creating a journal record and rechecks before dispatch', async () => {
  let calls = 0;
  let address = '93.184.216.34';
  const fetchImpl = async () => { calls += 1; return { ok: true, status: 200, headers: { get: () => null }, text: async () => '{"id":"1"}' }; };
  const c = createUniversalCompanion({
    config: { write: { enabled: true, mode: 'auto' } },
    credentials: { youtubeApiKey: 'yt-key', youtubeAccessToken: 'yt-oauth', metaAccessToken: 'meta-token' },
    fetchImpl,
    dnsLookup: async () => [{ address, family: 4 }],
  });
  const draft = {
    platform: 'instagram', action: 'post', accountId: '666',
    text: 'caption', imageUrl: 'https://images.example.com/pic.jpg',
  };
  address = '10.0.0.5';
  await assert.rejects(() => c.writes.submit(draft), /private\/loopback/);
  assert.equal(c.writeJournal.size, 0);
  assert.equal(calls, 0);

  // DNS rebinding between submit and confirm: the dispatch recheck fails the
  // record without ever marking it 'dispatching' or sending a request.
  address = '93.184.216.34';
  const pending = await c.writes.submit(draft, { mode: 'pending' });
  assert.equal(pending.status, 'pending');
  address = '127.0.0.1';
  const failed = await c.writes.confirm(pending.id);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, '其他問題');
  assert.doesNotMatch(failed.error, /private\/loopback/);
  assert.equal(calls, 0);
  assert.equal(c.writes.get(pending.id).status, 'failed');
});

test('special-purpose IPv4 ranges and trailing-dot or leading-zero local spellings are refused', async () => {
  for (const host of [
    '192.88.99.1', '192.88.99.255', '192.31.196.1', '192.52.193.1', '192.175.48.1',
    'localhost.', 'foo.localhost.', '012.0.0.1', '127.0.0.01', '0177.0.0.1',
  ]) {
    assert.equal(isPrivateOrLoopbackHostname(host), true, host);
    assert.equal(isPublicIpAddress(host), false, host);
  }
  for (const host of ['8.8.8.8', '1.1.1.1', '93.184.216.34']) {
    assert.equal(isPrivateOrLoopbackHostname(host), false, host);
    assert.equal(isPublicIpAddress(host), true, host);
  }
  for (const address of ['192.88.99.1', '192.31.196.1', '192.52.193.1', '192.175.48.1']) {
    await assert.rejects(
      () => assertPublicHostname('images.example.com', { lookup: async () => [{ address, family: 4 }] }),
      /private\/loopback/,
    );
  }
});
test('canonical image URLs refuse parser-differential characters and normalize the validated value', async () => {
  assert.equal(
    canonicalPublicImageUrl('https://IMAGES.EXAMPLE.COM/pic.jpg'),
    'https://images.example.com/pic.jpg',
  );
  assert.equal(
    canonicalPublicImageUrl('https://images.example.com:443/pic.jpg'),
    'https://images.example.com/pic.jpg',
  );
  let lookups = 0;
  const lookup = async () => { lookups += 1; return [{ address: '93.184.216.34', family: 4 }]; };
  for (const imageUrl of [
    'https://example.com\\@127.0.0.1/pic.jpg',
    'https://example.com%2f@127.0.0.1/pic.jpg',
    'https://example.com%40evil/pic.jpg',
    'https://images.example.com/pic.jpg\r\n',
    'https://images.example.com/pic\u0000.jpg',
    'https://images.example.com/pic.jpg ',
  ]) {
    assert.throws(() => canonicalPublicImageUrl(imageUrl), /imageUrl/);
    await assert.rejects(() => assertPublicImageUrl(imageUrl, { lookup }), /imageUrl/);
  }
  assert.equal(lookups, 0);
});
test('Meta adapter sends the canonical image URL that was validated', async () => {
  const bodies = [];
  const adapter = new MetaAdapter({
    accessToken: 'test-token',
    fetchImpl: async (url, options) => {
      bodies.push(new URLSearchParams(options.body));
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () => JSON.stringify({ id: bodies.length === 1 ? 'container-1' : 'media-1' }),
      };
    },
    config: mergeConfig({ write: { enabled: true, mode: 'auto' } }),
    safetyGate: new SafetyGate({ allowWrite: true }),
    dnsLookup: publicLookup,
  });
  await adapter.postInstagramProfessional('1234567890', {
    caption: 'caption', imageUrl: 'https://IMAGES.EXAMPLE.COM:443/pic.jpg',
  });
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0].get('image_url'), 'https://images.example.com/pic.jpg');
});
test('write journal stores the canonical image URL and preview marks DNS as unchecked', async () => {
  const c = createUniversalCompanion({
    config: { write: { enabled: true, mode: 'pending' } },
    credentials: { youtubeApiKey: 'yt-key', youtubeAccessToken: 'yt-oauth', metaAccessToken: 'meta-token' },
    fetchImpl: async () => { throw new Error('must not send in pending mode'); },
    dnsLookup: publicLookup,
  });
  const draft = {
    platform: 'instagram', action: 'post', accountId: '666',
    text: 'caption', imageUrl: 'https://IMAGES.EXAMPLE.COM/pic.jpg',
  };
  const preview = c.writes.preview(draft);
  assert.equal(preview.dnsChecked, false);
  assert.equal(preview.draft.imageUrl, 'https://images.example.com/pic.jpg');
  const record = await c.writes.submit(draft);
  assert.equal(record.imageUrl, 'https://images.example.com/pic.jpg');
  assert.equal(c.writes.get(record.id).imageUrl, 'https://images.example.com/pic.jpg');
  assert.throws(() => c.writes.preview({
    platform: 'instagram', action: 'post', accountId: '666',
    text: 'caption', imageUrl: 'https://example.com\\@127.0.0.1/pic.jpg',
  }), /imageUrl/);
});
