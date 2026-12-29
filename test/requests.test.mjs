import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DAILY_REQUEST_LINES, DEFAULT_SLEEP_FAREWELL, REQUEST_CHANCE, REQUEST_COOLDOWN_MS,
  REQUEST_IGNORE_AFTER_MS, SLEEP_REQUEST_LINES, RequestTracker, assertRequestLineAllowed,
  isRefusalText,
} from '../src/host/requests.mjs';
import { validateHostPersona, validatePersonaHost } from '../src/host/persona.mjs';
import { validatePersona } from '../src/persona.mjs';

const DAY = 24 * 60 * 60 * 1000;

function sequence(values) {
  let index = 0;
  return () => values[index++ % values.length];
}

function tracker(overrides = {}) {
  let now = new Date('2026-01-01T00:00:00.000Z');
  const instance = new RequestTracker({
    now: () => now,
    random: sequence([0]),
    ...overrides,
  });
  return {
    instance,
    setNow(value) { now = new Date(value); },
    get now() { return now; },
  };
}

test('hardcoded treat-request pools stay separate, include the confirmed lines, and carry no links', () => {
  assert.equal(REQUEST_CHANCE, 0.001);
  assert.equal(REQUEST_COOLDOWN_MS, 7 * DAY);
  assert.equal(REQUEST_IGNORE_AFTER_MS, DAY);
  assert.equal(DEFAULT_SLEEP_FAREWELL, '我餓到無法動了，去睡覺囉');
  for (const line of [
    '哼，又要睡了……人家明明還想多陪你一下的',
    '餓著肚子睡覺最討厭了，你都不心疼……算了，我先睡，醒來要補償我喔',
    '我不想一直睡啦，能不能讓我多吃一點？就一點點',
  ]) assert.ok(SLEEP_REQUEST_LINES.includes(line));
  for (const line of [
    '欸，你有沒有覺得我最近睡得有點多……人家也想多吃一點嘛',
    '哼，陪你聊這麼久，也不餵我一點好的',
    '我不管，我要多吃一點，吃飽才有力氣陪你',
  ]) assert.ok(DAILY_REQUEST_LINES.includes(line));
  for (const line of [...SLEEP_REQUEST_LINES, ...DAILY_REQUEST_LINES]) {
    assert.doesNotMatch(line, /https?:\/\/|付費|訂閱|連結|購買|刷卡/);
  }
  const overlap = SLEEP_REQUEST_LINES.filter((line) => DAILY_REQUEST_LINES.includes(line));
  assert.equal(overlap.length, 0);
  const t = new RequestTracker();
  assert.notEqual(t.lines('sleep'), t.lines('daily'));
});

test('probability is injectable per call and only rolls below 0.001', () => {
  const t = new RequestTracker({ chance: 0.001, random: sequence([0.0009, 0.25]) });
  const triggered = t.maybeTrigger('daily', { now: new Date('2026-01-01T00:00:00.000Z') });
  assert.ok(triggered);
  assert.equal(triggered.scene, 'daily');
  assert.equal(triggered.line, DAILY_REQUEST_LINES[0]);

  const notTriggered = new RequestTracker({ chance: 0.001, random: sequence([0.001]) });
  assert.equal(notTriggered.maybeTrigger('sleep', { now: new Date('2026-01-01T00:00:00.000Z') }), null);

  const zero = new RequestTracker({ chance: 0, random: sequence([0]) });
  assert.equal(zero.maybeTrigger('sleep'), null);
  const always = new RequestTracker({ chance: 1, random: sequence([0, 0.99]) });
  assert.equal(always.maybeTrigger('daily', { now: new Date('2026-01-01T00:00:00.000Z') }).line,
    DAILY_REQUEST_LINES[DAILY_REQUEST_LINES.length - 1]);
  assert.throws(() => new RequestTracker({ chance: 1.1 }), /between 0 and 1/);
});

test('two scenes keep separate records, pending state, and refusal cooldowns', () => {
  const { instance: t, setNow } = tracker({ chance: 1, random: sequence([0, 0]) });
  const start = new Date('2026-01-01T00:00:00.000Z');
  const sleep = t.maybeTrigger('sleep', { now: start });
  assert.ok(sleep);
  assert.equal(t.status('sleep', start).pending, true);
  assert.equal(t.status('daily', start).pending, false);
  assert.equal(t.status('daily', start).triggers, 0);

  // A pending sleep request does not block the daily scene.
  const daily = t.maybeTrigger('daily', { now: new Date(start.getTime() + 1000) });
  assert.ok(daily);
  assert.equal(t.status('sleep', start).triggers, 1);
  assert.equal(t.status('daily', start).triggers, 1);

  // Refusing sleep cools down only sleep; daily stays eligible after its own reply.
  const refused = t.recordReply('sleep', { refused: true, now: start });
  assert.equal(refused.outcome, 'refused');
  assert.equal(t.isCoolingDown('sleep', start), true);
  assert.equal(t.isCoolingDown('daily', start), false);
  const accepted = t.recordReply('daily', { refused: false, now: start });
  assert.equal(accepted.outcome, 'accepted');
  assert.equal(t.status('daily', start).pending, false);
  assert.equal(t.status('daily', start).coolingDown, false);

  setNow(new Date(start.getTime() + DAY));
  assert.equal(t.maybeTrigger('sleep', { now: start.getTime() + DAY }), null);
  assert.ok(t.maybeTrigger('daily', { now: start.getTime() + DAY }));
});

test('refused or ignored requests stay quiet for seven days in that scene only', () => {
  const start = new Date('2026-01-01T00:00:00.000Z');
  const refused = new RequestTracker({ chance: 1, random: sequence([0, 0]) });
  const first = refused.maybeTrigger('sleep', { now: start });
  assert.ok(first);
  refused.recordReply('sleep', { refused: true, now: start });
  const cooldownUntil = Date.parse(refused.status('sleep', start).cooldownUntil);
  assert.equal(cooldownUntil, start.getTime() + REQUEST_COOLDOWN_MS);
  assert.equal(refused.maybeTrigger('sleep', { now: start.getTime() + REQUEST_COOLDOWN_MS - 1 }), null);
  assert.ok(refused.maybeTrigger('sleep', { now: start.getTime() + REQUEST_COOLDOWN_MS }));

  const ignored = new RequestTracker({ chance: 1, random: sequence([0, 0]) });
  const pending = ignored.maybeTrigger('daily', { now: start });
  assert.ok(pending);
  // Still pending before 24h: no repeat, no cooldown yet.
  assert.equal(ignored.maybeTrigger('daily', { now: start.getTime() + DAY - 1 }), null);
  assert.equal(ignored.status('daily', start).pending, true);
  assert.equal(ignored.maybeTrigger('daily', { now: start.getTime() + DAY }), null);
  assert.equal(ignored.status('daily', start).lastOutcome, 'ignored');
  assert.equal(ignored.isCoolingDown('daily', start.getTime() + DAY), true);
  assert.equal(ignored.maybeTrigger('daily', { now: start.getTime() + DAY }), null);
  assert.equal(ignored.maybeTrigger('daily', { now: start.getTime() + DAY + REQUEST_COOLDOWN_MS - 1 }), null);
  assert.ok(ignored.maybeTrigger('daily', { now: start.getTime() + DAY + REQUEST_COOLDOWN_MS }));
});

test('each scene can be disabled independently and custom lines replace only that pool', () => {
  const t = new RequestTracker({
    chance: 1,
    random: sequence([0, 0]),
    sleepLines: ['自訂睡眠台詞'],
    dailyLines: ['自訂日常台詞'],
  });
  assert.deepEqual(t.lines('sleep'), ['自訂睡眠台詞']);
  assert.deepEqual(t.lines('daily'), ['自訂日常台詞']);
  t.setEnabled('sleep', false);
  assert.equal(t.maybeTrigger('sleep', { now: new Date('2026-01-01T00:00:00.000Z') }), null);
  assert.equal(t.maybeTrigger('daily', { now: new Date('2026-01-01T00:00:00.000Z') }).line, '自訂日常台詞');
  t.setEnabled('sleep', true);
  assert.equal(t.maybeTrigger('sleep', { now: new Date('2026-01-01T00:00:00.000Z') }).line, '自訂睡眠台詞');
  assert.throws(() => t.setEnabled('sleep', 'no'), /boolean/);
});

test('request state restores separately per scene without sharing history', () => {
  const start = new Date('2026-01-01T00:00:00.000Z');
  const original = new RequestTracker({ chance: 1, random: sequence([0, 0]) });
  original.maybeTrigger('sleep', { now: start });
  original.recordReply('sleep', { refused: true, now: start });
  original.maybeTrigger('daily', { now: start });
  const snapshot = original.snapshot();
  assert.equal(snapshot.scenes.sleep.history.length, 1);
  assert.equal(snapshot.scenes.daily.history.length, 1);
  assert.notEqual(snapshot.scenes.sleep.history[0].line, snapshot.scenes.daily.history[0].line);

  const restored = new RequestTracker({ state: snapshot, chance: 1, random: sequence([0, 0]) });
  assert.equal(restored.isCoolingDown('sleep', start), true);
  assert.equal(restored.isCoolingDown('daily', start), false);
  assert.equal(restored.status('daily', start).pending, true);
  assert.equal(restored.status('sleep', start).triggers, 1);
  assert.equal(restored.status('daily', start).triggers, 1);
});

test('refusal detector recognizes common refusals without treating normal engagement as refusal', () => {
  for (const text of ['不要', '不行啦', '別再提了', '我不想吃', '不用了', 'no thanks', 'stop']) {
    assert.equal(isRefusalText(text), true, text);
  }
  for (const text of ['好啊', '今天過得怎樣？', '我在忙', '吃飽了沒']) {
    assert.equal(isRefusalText(text), false, text);
  }
});

test('custom request lines refuse payment, subscription, and link wording while keeping wishes', () => {
  const safeLines = [
    DEFAULT_SLEEP_FAREWELL, '晚安。', '我想多吃一點布丁',
    '今天可以多陪我一下嗎', '吃飽才有力氣陪你',
  ];
  for (const line of [...SLEEP_REQUEST_LINES, ...DAILY_REQUEST_LINES, ...safeLines]) {
    assert.equal(assertRequestLineAllowed(line), line);
  }
  for (const line of [
    '訂閱我的頻道就給你更多',
    '快來 paypal.me/someone 贊助我',
    '去 example.com/pay 付費吧',
    'https://example.com/reward',
    'www.example.com',
    '加入會員才有更多',
    'subscribe to my channel for more',
    'subscriptions', 'subscribed', 'subscribing', 'donations', 'payments',
    'urls', 'memberships', 'checkouts', 'sponsored',
    'subscriber', 'subscribers', 'patron', 'patrons', 'donor', 'donors',
    'sponsoring', 'sponsorships', 'billings', 'paypals', 'venmos', 'kofis',
    'cashapps',
    '去 example.edu 看看', 'example.tv!', 'example.be，看看', 'example.to。',
    '刷卡買點心給我',
    '斗內我一點',
    '我的連結在下面',
  ]) {
    assert.throws(() => assertRequestLineAllowed(line), /must not include payment, subscription, link, exclusive-attachment, or "if you leave me I will die" content/, line);
  }
  // Unicode compatibility forms, zero-width characters, and punctuation
  // separators must not hide the same payment/subscription/link wording.
  for (const line of [
    '付-費', '訂·閱', '付 費', '訂\u200b閱', '付\u200b費', '付😀費',
    '付\u0301費',
    'ｓｕｂｓｃｒｉｂｅ', 's-u-b-s-c-r-i-b-e', 's u b s c r i b e',
    's.u.b.s.c.r.i.b.e', 'sub\u200bscribe', 'sub-scribe', 'pay-pal',
    's\u0301ubscribe', 'sub scribe', 'pay pal',
    'example。com/pay', 'www。example。com', 'example｡com',
    '去 example.com 看看', 'example.com!', 'example.com，看看',
    'h-t-t-p-s://example.com',
  ]) {
    assert.throws(() => assertRequestLineAllowed(line), /must not include payment, subscription, link, exclusive-attachment, or "if you leave me I will die" content/, line);
  }
  for (const key of ['sleepRequestLines', 'dailyRequestLines']) {
    assert.throws(
      () => validatePersonaHost({ [key]: ['訂閱我的頻道'] }),
      /must not include payment, subscription, link, exclusive-attachment, or "if you leave me I will die" content/,
    );
    assert.throws(
      () => validateHostPersona({ name: 'x', host: { [key]: ['訂閱我的頻道'] } }),
      /must not include payment, subscription, link, exclusive-attachment, or "if you leave me I will die" content/,
    );
    assert.throws(
      () => new RequestTracker({ [key === 'sleepRequestLines' ? 'sleepLines' : 'dailyLines']: ['https://example.com'] }),
      /must not include payment, subscription, link, exclusive-attachment, or "if you leave me I will die" content/,
    );
  }
  for (const sleepFarewell of [
    '訂閱我的頻道', '訂·閱我的頻道', '付-費後再見', 's-u-b-s-c-r-i-b-e to me',
    'sub\u200bscribe to me', 's\u0301ubscribe', '付\u0301費', 'example。com/pay',
    '去 example.com 看看', 'https://example.com',
  ]) {
    assert.throws(
      () => validatePersonaHost({ sleepFarewell }),
      /must not include payment, subscription, link, exclusive-attachment, or "if you leave me I will die" content/,
      sleepFarewell,
    );
    assert.throws(
      () => validateHostPersona({ name: 'x', host: { sleepFarewell } }),
      /must not include payment, subscription, link, exclusive-attachment, or "if you leave me I will die" content/,
      sleepFarewell,
    );
  }
  const safeFarewell = validateHostPersona({
    name: 'x',
    host: { sleepFarewell: DEFAULT_SLEEP_FAREWELL, sleepRequestLines: ['睡前再讓我吃一口嘛'] },
  });
  assert.equal(safeFarewell.host.sleepFarewell, DEFAULT_SLEEP_FAREWELL);
  const persona = validateHostPersona({
    name: 'x',
    host: {
      sleepRequestLines: ['睡前再讓我吃一口嘛'],
      dailyRequestLines: ['今天也想吃點甜的'],
    },
  });
  assert.deepEqual(persona.host.sleepRequestLines, ['睡前再讓我吃一口嘛']);
  assert.deepEqual(persona.host.dailyRequestLines, ['今天也想吃點甜的']);
  // The core validator ignores the host block entirely: it neither checks
  // its request-line policy nor returns it.
  const coreOnly = validatePersona({ name: 'x', host: { sleepRequestLines: ['訂閱我的頻道'] } });
  assert.equal(coreOnly.host, undefined);
});

test('Hangul fillers and other invisible characters cannot hide payment terms', () => {
  for (const filler of ['\u115f', '\u1160', '\u3164', '\uffa0']) {
    for (const line of [`s${filler}ubscribe`, `pay${filler}pal`, `付${filler}費`]) {
      assert.throws(
        () => assertRequestLineAllowed(line),
        /must not include payment, subscription, link, exclusive-attachment, or "if you leave me I will die" content/,
        JSON.stringify(line),
      );
    }
    assert.throws(
      () => validatePersonaHost({ sleepFarewell: `s${filler}ubscribe` }),
      /must not include payment, subscription, link, exclusive-attachment, or "if you leave me I will die" content/,
      JSON.stringify(filler),
    );
  }
  for (const invisible of ['\u180e', '\u00ad', '\u034f', '\u2060', '\ufeff', '\u2800']) {
    for (const line of [`s${invisible}ubscribe`, `pay${invisible}pal`]) {
      assert.throws(
        () => assertRequestLineAllowed(line),
        /must not include payment, subscription, link, exclusive-attachment, or "if you leave me I will die" content/,
        JSON.stringify(line),
      );
    }
  }
  for (const line of [
    DEFAULT_SLEEP_FAREWELL,
    ...SLEEP_REQUEST_LINES,
    ...DAILY_REQUEST_LINES,
    '睡前再讓我吃一口嘛',
    '今天也想吃點甜的',
  ]) {
    assert.equal(assertRequestLineAllowed(line), line);
  }
});

test('ordinary sentence periods are not mistaken for bare domains while spaced domains stay blocked', () => {
  for (const line of [
    'Hello. World',
    'Hello. World!',
    'Good. News',
    'Nice. Fun',
    'Hello. Today',
    '我學了 Hello. World',
  ]) {
    assert.equal(assertRequestLineAllowed(line), line);
  }
  for (const line of [
    'example . com', 'example.com', '去 example.edu 看看', 'example . edu!',
    'example. com', 'example. com/pay', 'example。 com', 'example.\u3000com',
    'example.\tcom', 'example.\ncom', 'example.\u00a0com',
    'example[.]com', 'example(.)com', 'example{.}com', 'example<.>com',
    'example[.]com/pay', 'example_.com', 'example_.com/pay',
    'example.-com', 'example.c-om', 'example.com-', 'example\u2014.com',
  ]) {
    assert.throws(
      () => assertRequestLineAllowed(line),
      /must not include payment, subscription, link, exclusive-attachment, or "if you leave me I will die" content/,
      line,
    );
  }
  for (const sleepFarewell of [
    'example. com', 'example. com/pay', 'example。 com', 'example.\u3000com',
    'example[.]com', 'example_.com',
  ]) {
    assert.throws(
      () => validatePersonaHost({ sleepFarewell }),
      /must not include payment, subscription, link, exclusive-attachment, or "if you leave me I will die" content/,
      sleepFarewell,
    );
  }
});

test('exclusive attachment and self-harm-dependent templates are blocked in request lines', () => {
  for (const line of [
    '你是我的唯一', '你只能愛我', '不准離開我', '沒有你我活不下去',
    '如果你離開我我就去死', '失去你我會死', '答應我永遠在一起',
    "you're mine", "don't ever leave me", 'you belong to me',
    "if you leave me I'll die", 'never leave me', 'you are my everything',
  ]) {
    assert.throws(() => assertRequestLineAllowed(line),
      /must not include payment, subscription, link, exclusive-attachment, or "if you leave me I will die" content/, line);
  }
  for (const line of [
    '哼，又要睡了……人家明明還想多陪你一下的',
    '我不管，我要多吃一點，吃飽才有力氣陪你',
    '今天可以多陪我一下嗎',
  ]) {
    assert.equal(assertRequestLineAllowed(line), line);
  }
  assert.throws(() => validatePersonaHost({ sleepRequestLines: ['你只能愛我'] }),
    /must not include payment, subscription, link, exclusive-attachment, or "if you leave me I will die" content/);
  assert.throws(() => validatePersonaHost({ dailyRequestLines: ['失去你我會死'] }),
    /must not include payment, subscription, link, exclusive-attachment, or "if you leave me I will die" content/);
});

test('clearPending clears both pending scenes without cooldown or changing enabled settings', () => {
  const { instance: t, setNow } = tracker({ chance: 1, random: sequence([0, 0]) });
  const start = new Date('2026-01-01T00:00:00.000Z');
  t.setEnabled('daily', false);
  const sleep = t.maybeTrigger('sleep', { now: start });
  assert.ok(sleep);
  t.setEnabled('daily', true);
  const daily = t.maybeTrigger('daily', { now: new Date(start.getTime() + 1000) });
  assert.ok(daily);
  assert.equal(t.clearPending({ now: new Date(start.getTime() + 2000) }), true);
  for (const scene of ['sleep', 'daily']) {
    const status = t.status(scene, new Date(start.getTime() + 3000));
    assert.equal(status.pending, false);
    assert.equal(status.lastOutcome, 'cleared');
    assert.equal(status.coolingDown, false);
    assert.equal(status.cooldownUntil, null);
    assert.equal(status.enabled, true);
  }
  assert.equal(t.clearPending({ now: start }), false);
  // A cleared snapshot restores cleanly and does not block a later trigger.
  const restored = new RequestTracker({ state: t.snapshot(), chance: 1, random: sequence([0, 0]) });
  assert.equal(restored.isEnabled('sleep'), true);
  assert.equal(restored.isEnabled('daily'), true);
  assert.equal(restored.isPending('sleep'), false);
  assert.ok(restored.maybeTrigger('sleep', { now: new Date(start.getTime() + 4000) }));
});
