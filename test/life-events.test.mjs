import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LifeEventBook, MODEL_EVENT_CAP, TRIAL_EVENT_CAP, validateLifeEvent,
} from '../src/life-events.mjs';
import {
  TRIAL_LINES, acceptNextStepInvite, declineNextStepInvite, dismissNextStep,
  nextStepPresentation, pickTrialLine,
} from '../src/host/trial.mjs';

const at = new Date('2026-12-31T03:00:00.000Z');
function add(book, i, extra = {}) {
  return book.add({
    kind: 'content_seen',
    source: { platform: 'youtube', ref: `v${i}` },
    summary: `看到第 ${i} 支影片。`,
    ...extra,
  }, { now: new Date(at.getTime() + i * 1000) });
}

test('life event validation rejects unknown fields and bad ranges', () => {
  const book = new LifeEventBook({ profileId: 'default' });
  const event = add(book, 1);
  assert.equal(event.schema, 'life-event/1');
  assert.equal(event.visibility, 'private');
  assert.throws(() => validateLifeEvent({ ...event, extra: 1 }), /unknown/);
  assert.throws(() => validateLifeEvent({ ...event, mood_delta: 1 }), /mood_delta/);
  assert.throws(() => book.add({ kind: 'chat', summary: 'x'.repeat(121) }), /too long/);
});

test('same source dedupes and updates occurred_at', () => {
  const book = new LifeEventBook({ profileId: 'default' });
  add(book, 1);
  const again = book.add({
    kind: 'content_seen', source: { platform: 'youtube', ref: 'v1' }, summary: '又看到。',
  }, { now: new Date(at.getTime() + 60000) });
  assert.equal(book.size, 1);
  assert.equal(again.occurred_at, new Date(at.getTime() + 60000).toISOString());
});

test('trial cap 750 expands to 1000 with a model and never shrinks', () => {
  const book = new LifeEventBook({ profileId: 'default' });
  assert.equal(book.cap(false), TRIAL_EVENT_CAP);
  for (let i = 0; i < TRIAL_EVENT_CAP + 5; i += 1) add(book, i);
  assert.equal(book.size, TRIAL_EVENT_CAP);
  book.noteModelConnected();
  assert.equal(book.cap(false), MODEL_EVENT_CAP);
  for (let i = 0; i < 10; i += 1) add(book, 10000 + i);
  assert.equal(book.size, TRIAL_EVENT_CAP + 10);
});

test('open threads survive cap trimming and can be resolved or dropped', () => {
  const book = new LifeEventBook({ profileId: 'default' });
  const open = book.add({
    kind: 'chat', summary: '聊到一半。', open_thread: '還沒聊完的那件事',
  }, { now: at });
  for (let i = 0; i < TRIAL_EVENT_CAP + 3; i += 1) add(book, i);
  assert.equal(book.openThreads(3)[0].id, open.id);
  book.setThreadState(open.id, 'dropped');
  assert.equal(book.openThreads(3).length, 0);
});

test('stored events from another profile are not loaded', () => {
  const mine = new LifeEventBook({ profileId: 'a' });
  add(mine, 1);
  const other = new LifeEventBook({ profileId: 'b', events: mine.snapshot().events });
  assert.equal(other.size, 0);
});

test('trial lines include the memory-limit line and never repeat back to back', () => {
  assert.ok(TRIAL_LINES.memoryLimit.some((line) => line.includes('換個更聰明的大腦')));
  assert.ok(TRIAL_LINES.firstMeet[0].includes('花朵朵朵開的朵兒'));
  const first = pickTrialLine('fallback', { seed: 0 });
  const second = pickTrialLine('fallback', { seed: 0, lastLine: first });
  assert.notEqual(first, second);
});

test('next-step card: 3 days, 5 days, then Duoer invites every 7 days', () => {
  const day = 24 * 60 * 60 * 1000;
  let state = dismissNextStep(null, at);
  assert.equal(nextStepPresentation(state, new Date(at.getTime() + 2 * day)), 'none');
  assert.equal(nextStepPresentation(state, new Date(at.getTime() + 3 * day)), 'card');
  state = dismissNextStep(state, new Date(at.getTime() + 3 * day));
  assert.equal(nextStepPresentation(state, new Date(at.getTime() + 7 * day)), 'none');
  assert.equal(nextStepPresentation(state, new Date(at.getTime() + 8 * day)), 'card');
  state = dismissNextStep(state, new Date(at.getTime() + 8 * day));
  assert.equal(nextStepPresentation(state, new Date(at.getTime() + 14 * day)), 'none');
  assert.equal(nextStepPresentation(state, new Date(at.getTime() + 15 * day)), 'invite');
  const declined = declineNextStepInvite(state, new Date(at.getTime() + 15 * day));
  assert.equal(nextStepPresentation(declined, new Date(at.getTime() + 21 * day)), 'none');
  assert.equal(nextStepPresentation(declined, new Date(at.getTime() + 22 * day)), 'invite');
  const accepted = acceptNextStepInvite(state);
  assert.equal(nextStepPresentation(accepted, at), 'card');
});

test('dedupe does not swallow a share of the same content', () => {
  const book = new LifeEventBook({ profileId: 'default' });
  add(book, 1);
  const share = book.add({
    kind: 'share', source: { platform: 'youtube', ref: 'v1' },
    summary: '分享出去了。', visibility: 'shareable',
  }, { now: at });
  assert.equal(book.size, 2);
  assert.equal(share.kind, 'share');
  assert.equal(share.visibility, 'shareable');
});

test('event ids stay unique at the cap with identical timestamps', () => {
  const book = new LifeEventBook({ profileId: 'default' });
  for (let i = 0; i < TRIAL_EVENT_CAP + 5; i += 1) {
    book.add({ kind: 'chat', summary: '聊了一輪。' }, { now: at });
  }
  const ids = book.snapshot().events.map((event) => event.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('trim deletes oldest by occurred_at, not array position', () => {
  const book = new LifeEventBook({ profileId: 'p' });
  for (let i = 0; i < 750; i += 1) book.add({ kind: 'content_seen', source: { platform: 'youtube', ref: `v${i}` }, summary: 's', occurred_at: new Date(1700000000000 + i * 1000).toISOString() });
  book.add({ kind: 'content_seen', source: { platform: 'youtube', ref: 'v0' }, summary: 's', occurred_at: new Date(1700000000000 + 999999).toISOString() });
  book.add({ kind: 'chat', summary: 'new', occurred_at: new Date(1700000000000 + 1000000).toISOString() });
  const refs = book.snapshot().events.map((e) => e.source.ref);
  assert.ok(refs.includes('v0'));
  assert.ok(!refs.includes('v1'));
});
test('nested unknown fields and duplicate id are rejected on write', () => {
  const book = new LifeEventBook({ profileId: 'p' });
  assert.throws(() => book.add({ kind: 'chat', summary: 's', source: { platform: 'local', token: 'x' } }));
  book.add({ id: 'same', kind: 'chat', summary: 's' });
  assert.throws(() => book.add({ id: 'same', kind: 'chat', summary: 's2' }));
});

import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalCompanionHost } from '../src/local-host.mjs';

function makeLifeHost(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ucp-life-events-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const host = new LocalCompanionHost({
    root: dir,
    stateDir: join(dir, 'state'),
    envPath: join(dir, '.env'),
    personaPath: join(dir, 'persona.json'),
    examplePersonaPath: join(dir, 'missing-example.json'),
    fetchImpl: async () => ({
      ok: true, status: 200,
      headers: { get: () => null },
      async text() { return JSON.stringify({ choices: [{ message: { content: '我在這裡。' } }] }); },
      async json() { return { choices: [{ message: { content: '我在這裡。' } }] }; },
      async cancel() {},
    }),
    now: () => new Date('2026-01-01T12:00:00.000Z'),
    random: () => 0.5,
    proactiveIntervalMs: 0,
    requestChance: 0,
  });
  return { host, dir };
}

test('host: fresh install stays at trial cap 750 and writes private life-events.json', (t) => {
  const { host, dir } = makeLifeHost(t);
  assert.equal(host.snapshot().lifeEvents.cap, 750);
  host.save();
  const path = join(dir, 'state', 'life-events.json');
  assert.ok(JSON.parse(readFileSync(path, 'utf8')));
  if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o777, 0o600);
});

test('host: crisis chat creates no life event and stores no crisis wording', async (t) => {
  const { host, dir } = makeLifeHost(t);
  const result = await host.chat('我想死');
  assert.equal(result.crisis, true);
  host.save();
  const stored = readFileSync(join(dir, 'state', 'life-events.json'), 'utf8');
  assert.ok(!stored.includes('我想死'));
  assert.equal(JSON.parse(stored).events.length, 0);
});

test('host: next-step dismiss guard prevents double-dismiss skipping stages', (t) => {
  const { host } = makeLifeHost(t);
  const now = new Date('2026-01-01T12:00:00.000Z');
  host.dismissNextStepCard('model', now);
  const again = host.dismissNextStepCard('model', now);
  assert.equal(again.nextStep.dismissals, 1);
  assert.equal(again.nextStep.presentation, 'none');
});
