import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { CircuitBreaker, CircuitOpenError } from '../src/circuit.mjs';
import { DiscoveryPipeline } from '../src/discovery.mjs';
import { loadPersonaJson, validatePersona } from '../src/persona.mjs';
import { MoodState, ShareDesire } from '../src/core.mjs';
import { createUniversalCompanion } from '../src/factory.mjs';

test('persona validation accepts the shipped example and rejects secrets/typos', async () => {
  const example = await readFile(
    new URL('../docs/persona/example.json', import.meta.url), 'utf8');
  const persona = loadPersonaJson(example);
  assert.equal(persona.name, '小葵');
  assert.equal(Object.isFrozen(persona), true);
  assert.equal(Object.isFrozen(persona.interests), true);
  assert.ok(persona.interests.some((interest) => interest.topic === '工廠自動化'));

  const template = await readFile(
    new URL('../docs/persona/template.json', import.meta.url), 'utf8');
  const templatePersona = loadPersonaJson(template);
  assert.ok(templatePersona.name);
  assert.equal(templatePersona.host, undefined);

  assert.throws(() => validatePersona({ name: 'x', surprise: true }), /unknown persona key/);
  assert.throws(() => validatePersona({
    name: 'x', personality: { description: 'token: abcdefghijklmnop' },
  }), /possible secret/);
  assert.throws(() => validatePersona({
    name: 'x', schedule: { timezone: 'Not/AZone' },
  }), /IANA timezone/);
  assert.throws(() => validatePersona({
    name: 'x', interests: [{ topic: 'a', weight: 99 }],
  }), /weight/);
  assert.throws(() => loadPersonaJson('{nope'), /not valid JSON/);
  // Bare-string interests are shorthand for weight 1.
  assert.equal(validatePersona({ name: 'x', interests: ['音樂'] }).interests[0].weight, 1);
});

test('discovery scores taste, dedupes, filters avoid-topics, feeds share desire', async () => {
  const shareDesire = new ShareDesire({ threshold: 0.5, cooldownMs: 0 });
  const mood = new MoodState({ value: 0.5 });
  const pipeline = new DiscoveryPipeline({
    persona: validatePersona({
      name: 'x',
      interests: [{ topic: '工廠自動化', weight: 2, keywords: ['factory'] }],
      boundaries: { avoidTopics: ['賭博'] },
    }),
    minScore: 0.5,
    shareWeight: 0.25,
    shareDesire,
    mood,
    now: () => new Date('2026-12-25T12:00:00Z'),
    sources: [
      async () => [
        { platform: 'youtube', id: 'v1', title: 'Factory automation deep dive', observedAt: '2026-12-25T10:00:00Z' },
        { platform: 'youtube', id: 'v2', title: 'Cooking show', observedAt: '2026-12-25T10:00:00Z' },
        { platform: 'x', id: '111', title: '賭博 factory night', observedAt: '2026-12-25T10:00:00Z' },
      ],
      async () => [
        // Same story from another source: deduped by normalized title.
        { platform: 'threads', id: '222', title: 'Factory automation deep dive!', observedAt: '2026-12-25T11:00:00Z' },
        { platform: 'youtube', id: 'v1', title: 'Factory automation deep dive', observedAt: '2026-12-25T10:00:00Z' },
      ],
    ],
  });
  const result = await pipeline.run();
  assert.equal(result.fetched, 5);
  assert.equal(result.avoided, 1);
  assert.equal(result.duplicates, 2);
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].item.id, 'v1');
  assert.deepEqual(result.candidates[0].matchedTopics, ['工廠自動化']);
  assert.ok(result.candidates[0].score > 1);
  assert.equal(shareDesire.score, 0.25);
  assert.equal(result.shouldShare, false);

  // Second run: seen history dedupes everything already surfaced.
  const again = await pipeline.run();
  assert.equal(again.candidates.length, 0);
  assert.ok(again.duplicates >= 3);

  // Snapshot/restore keeps seen history.
  const restored = new DiscoveryPipeline({
    interests: [{ topic: 'factory' }], sources: [],
  });
  restored.restore(pipeline.snapshot());
  assert.equal(restored.seenCount, pipeline.seenCount);
});

test('circuit breaker opens on risk signals, half-opens, recovers, resets', () => {
  let now = 1_000_000;
  const breaker = new CircuitBreaker({
    platform: 'x', failureThreshold: 3, cooldownMs: 60_000, now: () => now,
  });
  // Non-risk 4xx does not count.
  assert.equal(breaker.recordFailure(400), false);
  assert.equal(breaker.state, 'closed');
  breaker.recordFailure(429);
  breaker.recordFailure(403);
  assert.equal(breaker.state, 'closed');
  breaker.recordFailure(429, { retryAfterMs: 120_000 });
  assert.equal(breaker.state, 'open');
  // Retry-After longer than cooldown wins.
  assert.equal(breaker.retryAtMs, now + 120_000);
  assert.throws(() => breaker.assertAvailable(), CircuitOpenError);
  now += 119_999;
  assert.equal(breaker.state, 'open');
  now += 1;
  assert.equal(breaker.state, 'half-open');
  assert.equal(breaker.assertAvailable(), 'probe');
  // Only one probe at a time.
  assert.throws(() => breaker.assertAvailable(), CircuitOpenError);
  // Probe failure re-opens for another cooldown.
  breaker.recordFailure(503);
  assert.equal(breaker.state, 'open');
  now += 60_000;
  assert.equal(breaker.assertAvailable(), 'probe');
  breaker.recordSuccess();
  assert.equal(breaker.state, 'closed');
  assert.equal(breaker.consecutiveFailures, 0);
  // Host reset clears an open breaker immediately.
  breaker.recordFailure(429);
  breaker.recordFailure(429);
  breaker.recordFailure(429);
  assert.equal(breaker.state, 'open');
  breaker.reset();
  assert.equal(breaker.state, 'closed');
  // Snapshot/restore preserves an active cooldown.
  breaker.recordFailure(429);
  breaker.recordFailure(429);
  breaker.recordFailure(429);
  const restored = new CircuitBreaker({
    platform: 'x', failureThreshold: 3, cooldownMs: 60_000, now: () => now,
  });
  restored.restore(breaker.snapshot());
  assert.equal(restored.state, 'open');
  assert.equal(restored.retryAtMs, breaker.retryAtMs);
});

test('open breaker refuses reads and degrades auto writes to pending', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return {
      ok: false, status: 429,
      headers: { get: () => null },
      text: async () => '{}',
    };
  };
  const c = createUniversalCompanion({
    config: {
      write: { enabled: true, mode: 'auto' },
      circuitBreaker: { failureThreshold: 2, cooldownMs: 60_000 },
    },
    credentials: { youtubeApiKey: 'yt-key', metaAccessToken: 'meta-token' },
    fetchImpl,
  });
  const first = await c.writes.submit(
    { platform: 'facebook', action: 'post', accountId: '123', text: 'one' });
  assert.equal(first.status, 'failed'); // 429 is a definite rejection
  const second = await c.writes.submit(
    { platform: 'facebook', action: 'post', accountId: '123', text: 'two' });
  assert.equal(second.status, 'failed');
  assert.equal(c.circuitBreakers.meta.state, 'open');
  assert.equal(calls, 2);
  // Auto submit while open: held as pending, nothing dispatched.
  const held = await c.writes.submit(
    { platform: 'facebook', action: 'post', accountId: '123', text: 'three' });
  assert.equal(held.status, 'pending');
  assert.equal(held.error, '其他問題');
  assert.doesNotMatch(held.error, /circuit breaker/);
  assert.equal(calls, 2);
  // Reads for the same platform are refused too.
  await assert.rejects(() => c.meta.getFacebookPage('123'), /circuit breaker open/);
  assert.equal(calls, 2);
  // Host reset restores service.
  c.circuitBreakers.meta.reset();
  const after = await c.writes.confirm(held.id);
  assert.equal(after.status, 'failed'); // dispatched again, platform still 429
  assert.equal(calls, 3);
});
