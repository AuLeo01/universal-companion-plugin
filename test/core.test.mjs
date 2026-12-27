import test from 'node:test';
import assert from 'node:assert/strict';
import { DiaryBook, MemoryStore, MoodState, SafetyGate, Schedule, ShareDesire } from '../src/core.mjs';

const source = { platform: 'youtube', id: 'video-1', url: 'https://www.youtube.com/watch?v=video-1' };

test('schedule supports overnight windows and validates inputs', () => {
  const schedule = new Schedule({ windows: [{ start: '23:00', end: '01:00' }], skipChance: 0.5 });
  assert.equal(schedule.isAwake(new Date(2026, 0, 1, 0, 30)), true);
  assert.equal(schedule.shouldWake(new Date(2026, 0, 1, 0, 30), () => 0.1), false);
  assert.equal(schedule.shouldWake(new Date(2026, 0, 1, 0, 30), () => 0.9), true);
  assert.throws(() => new Schedule({ windows: [{ start: '25:00', end: '26:00' }] }), /invalid time/);
  assert.throws(() => new Schedule({ skipChance: Number.NaN }), /finite number/);
  assert.throws(() => schedule.isAwake(new Date('invalid')), /valid Date/);
  assert.throws(() => schedule.shouldWake(new Date(2026, 0, 1, 0, 30), () => 1), /\[0, 1\)/);
});

test('memory and diaries require validated sources and keep visibility separate', () => {
  const memory = new MemoryStore();
  memory.add({ text: 'Found a useful video', source, visibility: 'public' });
  assert.equal(memory.recall({ keyword: 'useful', visibility: 'public' }).length, 1);
  assert.throws(() => memory.add({ text: 'No source' }), /source is required/);
  assert.throws(() => memory.add({
    text: 'Bad host', source: { platform: 'youtube', id: 'x', url: 'https://example.com/watch?v=x' },
  }), /host does not match/);
  assert.throws(() => memory.add({
    text: 'Bad query', source: { platform: 'youtube', id: 'x', url: 'https://www.youtube.com/watch?v=x&access_token=abc' },
  }), /credential query/);
  assert.throws(() => memory.add({
    text: 'Bad date', source: { platform: 'youtube', id: 'x', observedAt: 'not-a-date' },
  }), /valid date/);
  assert.throws(() => memory.add({
    text: 'Future', source: { platform: 'youtube', id: 'x', observedAt: '2999-01-01T00:00:00Z' },
  }), /future/);

  const diary = new DiaryBook();
  diary.append('public', { text: 'Shared note', source });
  diary.append('private', { text: 'Private note', source });
  assert.match(diary.render('public'), /Shared note/);
  assert.doesNotMatch(diary.render('public'), /Private note/);
});

test('memory and diary entries pass through the safety gate', () => {
  const memory = new MemoryStore();
  const diary = new DiaryBook();
  for (const text of [
    'AIzaSyA123456789012345678901234567890',
    'ya29.a0AfH6SMB12345678901234567890',
    'EAA123456789012345678901234567890',
    'https://example.com/callback?access_token=abc123',
    '/home/alice/private/notes.txt',
    'C:\\Users\\alice\\private.txt',
    'file:///home/alice/private.txt',
  ]) {
    assert.throws(() => memory.add({ text, source }), /possible secret/);
    assert.throws(() => diary.append('private', { text, source }), /possible secret/);
  }
});

test('mood decays and share desire enforces threshold and cooldown', () => {
  const mood = new MoodState({ value: 1, halfLifeHours: 1, now: 0 });
  assert.equal(mood.update(0, 3_600_000), 0.5);
  assert.equal(mood.label(), 'easy');

  const desire = new ShareDesire({ threshold: 1, cooldownMs: 1000 });
  desire.observe(1);
  assert.equal(desire.markShared(10_000), true);
  desire.observe(1);
  assert.equal(desire.canShare(10_500), false);
  assert.equal(desire.canShare(11_000), true);
});

test('safety gate is read-only by default and blocks platform credentials and paths', () => {
  const gate = new SafetyGate();
  assert.equal(gate.authorize({ action: 'read' }), true);
  assert.throws(() => gate.authorize({ action: 'post' }), /writes are disabled/);
  assert.throws(() => gate.assertSafeText('token: abcdefghijklmnop'), /possible secret/);
  assert.throws(() => gate.prepareOutbound({ text: 'hello' }), /writes are disabled/);
});

test('schedule can evaluate its windows in an explicit IANA timezone', () => {
  const schedule = new Schedule({
    windows: [{ start: '09:00', end: '11:00' }],
    skipChance: 0.5,
    timezone: 'Asia/Taipei',
  });
  assert.equal(schedule.timezone, 'Asia/Taipei');
  assert.equal(schedule.isAwake(new Date('2026-01-01T01:30:00.000Z')), true); // 09:30 Taipei
  assert.equal(schedule.isAwake(new Date('2026-01-01T09:30:00.000Z')), false); // 17:30 Taipei
  const overnight = new Schedule({
    windows: [{ start: '23:00', end: '01:00' }],
    skipChance: 0.5,
    timezone: 'Asia/Taipei',
  });
  assert.equal(overnight.isAwake(new Date('2026-01-01T16:30:00.000Z')), true); // 00:30 Taipei
  assert.equal(overnight.isAwake(new Date('2026-01-01T15:30:00.000Z')), true); // 23:30 Taipei
  assert.equal(overnight.isAwake(new Date('2026-01-01T17:30:00.000Z')), false); // 01:30 Taipei, end is exclusive
  assert.throws(() => new Schedule({ timezone: 'Mars/Olympus' }), /IANA timezone/);
});
