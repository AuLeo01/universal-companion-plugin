import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  appraisalFromScore, extractLifeEventMeta, normalizeAppraisal, ruleAppraisal,
} from '../src/life-event-producer.mjs';
import { LifeEventBook } from '../src/life-events.mjs';
import { LocalCompanionHost } from '../src/local-host.mjs';

test('model metadata is extracted and stripped from the visible reply', () => {
  const raw = '好啊，那我們明天再聊。\n[[life-event:{"summary":"約好明天繼續聊旅行","stance":"happy","reason":"被邀請一起規劃很開心","mood_delta":0.2,"open_thread":"明天的旅行規劃"}]]';
  const { text, meta } = extractLifeEventMeta(raw);
  assert.equal(text, '好啊，那我們明天再聊。');
  assert.equal(meta.appraisal.stance, 'happy');
  assert.equal(meta.mood_delta, 0.2);
  assert.equal(meta.open_thread, '明天的旅行規劃');
});

test('malformed or missing metadata falls back without leaking the marker', () => {
  assert.deepEqual(extractLifeEventMeta('我在這裡。'), { text: '我在這裡。', meta: null });
  const broken = extractLifeEventMeta('我在這裡。\n[[life-event:{not json}]]');
  assert.equal(broken.text, '我在這裡。');
  assert.equal(broken.meta, null);
  assert.equal(normalizeAppraisal({ stance: 'ecstatic', reason: 'x' }), null);
  assert.equal(normalizeAppraisal({ stance: 'happy', reason: '' }), null);
  assert.equal(normalizeAppraisal({ stance: 'happy', reason: '好', mood_delta: 9 }).mood_delta, 0.3);
});

test('rule defaults never invent feelings without a model', () => {
  for (const kind of ['chat', 'diary', 'share', 'content_seen']) {
    const produced = ruleAppraisal(kind, { hasModel: false });
    assert.equal(produced.appraisal.stance, 'neutral');
    assert.equal(produced.mood_delta, 0);
    assert.match(produced.appraisal.reason, /還沒接模型/);
  }
  assert.equal(ruleAppraisal('diary', { hasModel: true }).appraisal.stance, 'moved');
});

test('content appraisal follows the existing score and opens a thread on share', () => {
  assert.equal(appraisalFromScore(null), null);
  assert.equal(appraisalFromScore(10).appraisal.stance, 'bored');
  assert.equal(appraisalFromScore(45).appraisal.stance, 'curious');
  const shared = appraisalFromScore(70, { shared: true });
  assert.equal(shared.appraisal.stance, 'curious');
  assert.ok(shared.open_thread);
  assert.equal(appraisalFromScore(90).appraisal.stance, 'happy');
});

test('book updateAppraisal fills fields without changing identity', () => {
  const book = new LifeEventBook({ profileId: 'p' });
  const event = book.add({
    kind: 'content_seen', source: { platform: 'youtube', ref: 'v1' }, summary: '看到影片。',
  });
  const updated = book.updateAppraisal('content_seen', 'youtube', 'v1', appraisalFromScore(70, { shared: true }));
  assert.equal(updated.id, event.id);
  assert.equal(updated.appraisal.stance, 'curious');
  assert.equal(book.openThreads(3).length, 1);
  assert.equal(book.recent(5)[0].mood_delta, 0.08);
});

function makeProducerHost(t, replyText) {
  const dir = mkdtempSync(join(tmpdir(), 'ucp-producer-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'local-records'));
  writeFileSync(join(dir, 'local-records', 'records.txt'), '');
  let calls = 0;
  const host = new LocalCompanionHost({
    root: dir,
    stateDir: join(dir, 'state'),
    envPath: join(dir, '.env'),
    personaPath: join(dir, 'persona.json'),
    examplePersonaPath: join(dir, 'missing-example.json'),
    fetchImpl: async () => {
      calls += 1;
      return {
        ok: true, status: 200, headers: { get: () => null },
        async text() { return JSON.stringify({ choices: [{ message: { content: replyText } }] }); },
        async json() { return { choices: [{ message: { content: replyText } }] }; },
        async cancel() {},
      };
    },
    now: () => new Date('2026-01-01T12:00:00.000Z'),
    random: () => 0.5,
    proactiveIntervalMs: 0,
    requestChance: 0,
  });
  return { host, calls: () => calls };
}

test('host chat stores model appraisal in snapshot without an extra model call', async (t) => {
  const reply = '好啊，明天見。\n[[life-event:{"summary":"約好明天見面","stance":"happy","reason":"被邀請很開心","mood_delta":0.18,"open_thread":"明天的見面"}]]';
  const { host, calls } = makeProducerHost(t, reply);
  const result = await host.chat('明天見好嗎');
  assert.equal(calls(), 1);
  const visible = result.state.messages.filter((m) => m.role === 'companion').at(-1);
  assert.equal(visible.text, '好啊，明天見。');
  assert.ok(!JSON.stringify(result.state.messages).includes('life-event:'));
  const recent = result.state.lifeEvents.recent;
  assert.equal(recent[0].summary, '約好明天見面');
  assert.equal(recent[0].appraisal.stance, 'happy');
  assert.equal(recent[0].mood_delta, 0.18);
  assert.equal(result.state.lifeEvents.openThreads[0].open_thread, '明天的見面');
  host.close();
});

test('host chat without metadata records honest rule defaults', async (t) => {
  const { host } = makeProducerHost(t, '我在這裡。');
  const result = await host.chat('嗨');
  const recent = result.state.lifeEvents.recent;
  assert.equal(recent[0].kind, 'chat');
  assert.equal(recent[0].summary, '和使用者聊了一輪。');
  assert.ok(recent[0].appraisal.reason.length > 0);
  host.close();
});

test('host drops unsafe model metadata but keeps the reply', async (t) => {
  const reply = '我在這裡。\n[[life-event:{"summary":"我想死","stance":"worried","reason":"擔心","mood_delta":-0.2,"open_thread":null}]]';
  const { host } = makeProducerHost(t, reply);
  const result = await host.chat('嗨');
  const recent = result.state.lifeEvents.recent;
  assert.equal(recent[0].summary, '和使用者聊了一輪。');
  assert.ok(!JSON.stringify(recent).includes('我想死'));
  host.close();
});
