import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APPOINTMENT_POLICY, FETCH_LIMITS, LIFE_DEFAULTS, LifeLoop, LifeMemory, LifeSchedule,
  MEMORY_POLICY, MoodState, PUSH_POLICY, ProactivePolicy, PROACTIVE_DEFAULTS,
  PROACTIVE_FREQUENCY_LEVELS, SHARE_POLICY, TASTE_POLICY, TasteProfile, WAKE_POLICY, WRITE_LIMITS,
  WindowsillBook, buildFetchPlan, defaultPushSettings, updatePushSettings,
  validatePushSettings,
} from '../src/index.mjs';
import { getZonedParts } from '../src/time.mjs';

// Local-time helper: months are zero-based, so 11 is December.
const at = (day, hour, minute = 0, second = 0) => new Date(2026, 11, day, hour, minute, second, 0);

const youtubeItem = (overrides = {}) => ({
  platform: 'youtube',
  id: 'yt-1',
  title: 'Piano practice tips',
  description: 'daily routine',
  url: 'https://www.youtube.com/watch?v=yt-1',
  account: 'GoodChannel',
  captionsObtained: true,
  publishedAt: at(26, 12),
  ...overrides,
});

function loopWithTaste(overrides = {}) {
  const taste = new TasteProfile({
    likedKeywords: ['piano'],
    dislikedKeywords: ['spoiler'],
    likedAccounts: ['goodchannel'],
    dislikedAccounts: ['badchannel'],
  });
  return new LifeLoop({
    now: () => at(27, 10),
    random: () => 0.5,
    taste,
    ...overrides,
  });
}

test('life-loop defaults are centralized and match the agreed numbers', () => {
  assert.deepEqual(Object.keys(PROACTIVE_FREQUENCY_LEVELS), ['restraint', 'standard', 'active']);
  assert.equal(PROACTIVE_FREQUENCY_LEVELS.restraint.dailyLimit, 1);
  assert.equal(PROACTIVE_FREQUENCY_LEVELS.restraint.minIntervalMs, 12 * 3600_000);
  assert.equal(PROACTIVE_FREQUENCY_LEVELS.restraint.cooldownMs, 24 * 3600_000);
  assert.equal(PROACTIVE_FREQUENCY_LEVELS.standard.dailyLimit, 3);
  assert.equal(PROACTIVE_FREQUENCY_LEVELS.standard.minIntervalMs, 4 * 3600_000);
  assert.equal(PROACTIVE_FREQUENCY_LEVELS.standard.cooldownMs, 6 * 3600_000);
  assert.equal(PROACTIVE_FREQUENCY_LEVELS.active.dailyLimit, 6);
  assert.equal(PROACTIVE_FREQUENCY_LEVELS.active.minIntervalMs, 90 * 60_000);
  assert.equal(PROACTIVE_FREQUENCY_LEVELS.active.cooldownMs, 2 * 3600_000);
  assert.equal(PROACTIVE_DEFAULTS.hasOffSwitch, false);
  assert.deepEqual(PROACTIVE_DEFAULTS.quietHours, { start: '22:30', end: '07:30' });
  assert.equal(SHARE_POLICY.threshold, 60);
  assert.equal(SHARE_POLICY.topicCooldownMs, 7 * 24 * 3600_000);
  assert.deepEqual(WAKE_POLICY.windows, [{ start: '09:00', end: '11:30' }, { start: '19:00', end: '22:00' }]);
  assert.equal(WAKE_POLICY.maxWakesPerWindow, 1);
  assert.equal(WAKE_POLICY.maxWakesPerDay, 2);
  assert.equal(WAKE_POLICY.avoidTopOfHourMinutes, 10);
  assert.equal(WAKE_POLICY.skipChance, 0.2);
  assert.equal(FETCH_LIMITS.youtube.searchKeywordsMax, 2);
  assert.equal(FETCH_LIMITS.youtube.resultsPerKeyword, 10);
  assert.equal(FETCH_LIMITS.youtube.subscriptionVideosMax, 10);
  assert.equal(FETCH_LIMITS.youtube.dailyUnitLimit, 10_000);
  assert.equal(FETCH_LIMITS.youtube.dailySearchLimit, 100);
  assert.equal(FETCH_LIMITS.x.trackedAccountsMax, 10);
  assert.equal(FETCH_LIMITS.x.keywordItemsMax, 10);
  assert.equal(FETCH_LIMITS.meta.perPlatformMax, 10);
  assert.equal(FETCH_LIMITS.perPlatformPerWakeMax, 30);
  assert.equal(WRITE_LIMITS.defaultMode, 'pending');
  assert.equal(WRITE_LIMITS.dailyPlatformPostLimit, 2);
  assert.equal(WRITE_LIMITS.dailyTotalPostLimit, 3);
  assert.equal(MEMORY_POLICY.types.shortTerm.retentionDays, 14);
  assert.equal(MEMORY_POLICY.types.shortTerm.maxRecall, 5);
  assert.equal(MEMORY_POLICY.types.longTerm.retentionDays, null);
  assert.equal(MEMORY_POLICY.types.longTerm.maxEntries, 200);
  assert.equal(MEMORY_POLICY.types.longTerm.maxRecall, 8);
  assert.equal(MEMORY_POLICY.types.diary.retentionDays, 90);
  assert.equal(MEMORY_POLICY.types.diary.maxRecall, 3);
  assert.equal(APPOINTMENT_POLICY.maxPending, 3);
  assert.equal(APPOINTMENT_POLICY.minIntervalMs, 30 * 60_000);
  assert.deepEqual(APPOINTMENT_POLICY.activities, ['browse', 'organize', 'diary', 'chat']);
  assert.equal(PUSH_POLICY.defaultChannel, 'local-page');
  assert.equal(PUSH_POLICY.browserNotificationDefault, false);
  assert.equal(PUSH_POLICY.emailImplemented, false);
  assert.equal(PUSH_POLICY.webhookImplemented, false);
  assert.equal(LIFE_DEFAULTS.writes.defaultMode, 'pending');
});

test('wake windows pick times away from the top of the hour and enforce caps', () => {
  const schedule = new LifeSchedule();
  assert.equal(schedule.pickWakeTime(at(27, 12, 0), () => 0.5), null);
  const earliest = schedule.pickWakeTime(at(27, 9, 0), () => 0);
  assert.equal(earliest.getHours(), 9);
  assert.equal(earliest.getMinutes(), 10);
  const latest = schedule.pickWakeTime(at(27, 9, 0), () => 0.999999);
  assert.equal(latest.getHours(), 11);
  assert.equal(latest.getMinutes(), 29);
  const evening = schedule.pickWakeTime(at(27, 19, 0), () => 0.5);
  assert.ok(evening >= at(27, 19, 0) && evening < at(27, 22, 0));
  assert.ok(evening.getMinutes() >= 10 && evening.getMinutes() < 50);

  assert.equal(schedule.evaluateWake(at(27, 12, 0)).reason, 'outside-window');
  assert.equal(schedule.evaluateWake(at(27, 10, 5), { random: () => 0.5 }).reason, 'top-of-hour');
  assert.equal(schedule.evaluateWake(at(27, 10, 15), { random: () => 0.1 }).reason, 'skipped');
  assert.equal(schedule.evaluateWake(at(27, 10, 15), { random: () => 0.5, sleeping: true }).reason, 'sleeping');
  assert.equal(
    schedule.evaluateWake(at(27, 10, 15), { random: () => 0.5, quotaExhausted: true }).reason,
    'quota-exhausted-sleeping',
  );
  assert.equal(schedule.evaluateWake(at(27, 10, 15), { random: () => 0.5 }).wake, true);
  assert.equal(
    schedule.evaluateWake(at(27, 10, 45), { random: () => 0.5, wakesInWindow: 1 }).reason,
    'window-limit',
  );
  assert.equal(
    schedule.evaluateWake(at(27, 19, 20), { random: () => 0.5, wakesToday: 2 }).reason,
    'daily-limit',
  );

  const loop = new LifeLoop({
    now: () => at(27, 10, 15),
    random: () => 0.5,
    wakePolicy: { skipChance: 0 },
  });
  // The first call plans the window; a picked time later than now is reported
  // as scheduled and does not wake or consume the window.
  const scheduled = loop.wake({ at: at(27, 10, 15), random: () => 0.5 });
  assert.equal(scheduled.woke, false);
  assert.equal(scheduled.reason, 'scheduled');
  assert.ok(new Date(scheduled.wakeAt) > at(27, 10, 15));
  const first = loop.wake({ at: at(27, 10, 45), random: () => 0.5 });
  assert.equal(first.woke, true);
  assert.deepEqual(first.actions, ['browse', 'organize']);
  assert.equal(first.mayPost, true);
  const second = loop.wake({ at: at(27, 10, 50), random: () => 0.5 });
  assert.equal(second.woke, false);
  assert.equal(second.reason, 'window-limit');
  const eveningWake = loop.wake({ at: at(27, 19, 20), random: () => 0 });
  assert.equal(eveningWake.woke, true);
  const third = loop.wake({ at: at(27, 21, 20), random: () => 0.5 });
  assert.equal(third.reason, 'window-limit');
  const nextDay = loop.wake({ at: at(28, 9, 15), random: () => 0 });
  assert.equal(nextDay.woke, true);
  assert.equal(loop.wake({ at: at(28, 12, 0) }).reason, 'outside-window');
  // A skip roll below skipChance skips the whole window, including later calls.
  const skippedLoop = new LifeLoop({ now: () => at(28, 19, 20), wakePolicy: { skipChance: 0.2 } });
  assert.equal(skippedLoop.wake({ at: at(28, 19, 20), random: () => 0.1 }).reason, 'skipped-window');
  assert.equal(skippedLoop.wake({ at: at(28, 20, 30), random: () => 0.9 }).reason, 'skipped-window');
  const quota = loop.wake({ at: at(28, 21, 20), random: () => 0.5, quotaExhausted: true });
  assert.equal(quota.woke, false);
  assert.equal(quota.reason, 'quota-exhausted-sleeping');
  assert.equal(quota.mayPost, false);
  assert.equal(loop.bedtime({ at: at(28, 21, 30), quotaExhausted: true }).action, 'diary');
  assert.equal(loop.wake({ at: at(29, 9, 15), random: () => 0.5 }).reason, 'quota-exhausted-sleeping');
  const awake = loop.wake({ at: at(29, 9, 15), random: () => 0, sleeping: false });
  assert.equal(awake.woke, true);
});

test('content decisions: share threshold, limited captions, dedupe, topic cooldown, records', () => {
  const loop = loopWithTaste();
  const now = at(27, 10, 20);
  const shared = loop.decideContent(youtubeItem({ captionsObtained: false }), { at: now });
  assert.equal(shared.action, 'share');
  assert.equal(shared.reason, 'share-threshold-met');
  assert.ok(shared.score >= 60);
  assert.equal(shared.limited, true);
  assert.equal(shared.limitedReason, 'captions-unavailable');
  assert.match(shared.notice, /字幕未取得/);
  assert.match(shared.whyShare, /piano/);
  assert.match(shared.whyShare, /GoodChannel/);
  assert.ok(shared.topics.includes('piano'));
  assert.ok(shared.topics.includes('account:goodchannel'));
  assert.match(shared.share.localChatMessage, /Piano practice tips/);
  assert.match(shared.share.localChatMessage, /youtube\.com\/watch\?v=yt-1/);
  assert.equal(shared.push.channel, 'local-page');

  assert.equal(loop.decideContent(youtubeItem(), { at: at(27, 10, 21) }).reason, 'already-shared');
  assert.equal(
    loop.decideContent(youtubeItem({ id: 'yt-dup' }), { at: at(27, 10, 21) }).reason,
    'already-shared',
  );
  const cooldown = loop.decideContent(
    youtubeItem({ id: 'yt-2', title: 'Piano again', captionsObtained: true }),
    { at: at(27, 10, 30) },
  );
  assert.equal(cooldown.action, 'record');
  assert.equal(cooldown.reason, 'topic-cooldown');
  assert.ok(cooldown.score >= 60);

  const belowShare = loop.decideContent(
    youtubeItem({ id: 'yt-3', title: 'Piano scales', account: 'OtherChannel' }),
    { at: at(27, 10, 40) },
  );
  assert.equal(belowShare.action, 'record');
  assert.equal(belowShare.reason, 'below-share-threshold');
  assert.ok(belowShare.score >= 30 && belowShare.score < 60);

  const footprint = loop.todayFootprint(at(27, 10, 45));
  assert.equal(footprint.date, '2026-12-27');
  assert.equal(footprint.seen.length, 3);
  assert.equal(footprint.thoughts.length, 2);
  const firstSeen = footprint.seen[0];
  assert.equal(firstSeen.platform, 'youtube');
  assert.equal(firstSeen.source.platform, 'youtube');
  assert.equal(firstSeen.source.id, 'yt-1');
  assert.equal(firstSeen.limited, true);
  assert.match(firstSeen.whyShare, /分享分數/);
  assert.equal(footprint.thoughts[0].text, 'Piano again');
  assert.equal(footprint.appointments.length, 0);
  assert.deepEqual(loop.windowsill.days(), ['2026-12-27']);
  assert.throws(() => loop.windowsill.day('2026-02-30'), /real calendar date/);
});

test('content decisions: silence reasons for taste filters, read failures, and low score', () => {
  const loop = loopWithTaste();
  const now = at(27, 11, 0);
  assert.equal(loop.decideContent(youtubeItem({ id: 'd1', title: 'Spoiler alert' }), { at: now }).reason,
    'disliked');
  assert.equal(
    loop.decideContent(youtubeItem({ id: 'd2', title: 'Piano news', account: 'BadChannel' }), { at: now }).reason,
    'disliked',
  );
  assert.equal(
    loop.decideContent(youtubeItem({ id: 'd3', title: 'Cooking video', account: 'OtherChannel' }), { at: now }).reason,
    'taste-mismatch',
  );
  const failed = loop.decideContent(
    youtubeItem({ id: 'd4', title: 'Piano failed', readError: 'network timeout' }),
    { at: now },
  );
  assert.equal(failed.action, 'silence');
  assert.equal(failed.reason, 'read-failed');
  assert.equal(failed.limited, true);
  assert.match(failed.notice, /不臆測/);
  const failedByCategory = loop.decideContent(
    youtubeItem({ id: 'd4b', title: 'Piano failed category', errorCategory: '憑據錯誤' }),
    { at: now },
  );
  assert.equal(failedByCategory.action, 'silence');
  assert.equal(failedByCategory.reason, 'read-failed');
  assert.equal(failedByCategory.limited, true);
  loop.markInteracted({ platform: 'youtube', id: 'yt-5', title: 'Piano watched', at: now });
  assert.equal(
    loop.decideContent(youtubeItem({ id: 'yt-5', title: 'Piano watched' }), { at: now }).reason,
    'already-interacted',
  );
  assert.equal(
    loop.decideContent(youtubeItem({ id: 'yt-6', title: 'Piano other', interacted: true }), { at: now }).reason,
    'already-interacted',
  );
  assert.equal(loop.todayFootprint(now).seen.length, 0);

  const sad = new LifeLoop({
    now: () => now,
    mood: new MoodState({ value: -1, now: now.getTime() }),
    taste: new TasteProfile(),
  });
  const low = sad.decideContent({
    platform: 'youtube', id: 'low-1', title: 'Random clip', captionsObtained: true,
  }, { at: now });
  assert.equal(low.action, 'silence');
  assert.equal(low.reason, 'below-record-threshold');
  assert.equal(low.score, 25);
});

test('browse caps each platform at 30 items per wake and reports unsupported platforms', () => {
  const loop = new LifeLoop({ now: () => at(27, 10), taste: new TasteProfile() });
  const items = [];
  for (let index = 1; index <= 31; index += 1) {
    items.push({ platform: 'youtube', id: `bulk-${index}`, title: `Clip number ${index}` });
  }
  items.push({ platform: 'tiktok', id: 'x-1', title: 'Unsupported' });
  const result = loop.browse(items, { at: at(27, 10, 5) });
  assert.equal(result.counts.youtube, 30);
  assert.equal(result.decisions.length, 32);
  assert.equal(result.decisions[0].action, 'record');
  assert.equal(result.decisions[30].reason, 'per-wake-limit');
  assert.equal(result.decisions[31].reason, 'unsupported-platform');
  assert.equal(loop.todayFootprint(at(27, 10, 6)).seen.length, 30);
});

test('post intent respects daily caps (2 per platform, 3 total) and quota-exhausted sleep', () => {
  // Topic cooldown is checked before posting now; disable it here so the test
  // exercises the daily post caps themselves.
  const loop = loopWithTaste({
    now: () => at(27, 10, 30),
    sharePolicy: { threshold: 60, recordThreshold: 30, topicCooldownMs: 0 },
  });
  const postItem = (id, platform = 'youtube', topic = id) => youtubeItem({
    id,
    platform,
    title: `Piano clip ${id}`,
    url: platform === 'youtube' ? `https://www.youtube.com/watch?v=${id}`
      : platform === 'facebook' ? `https://www.facebook.com/page/${id}`
        : `https://www.instagram.com/p/${id}`,
    topics: [topic],
  });
  const p1 = loop.decideContent(postItem('p1'), { at: at(27, 10, 30), postIntent: true });
  assert.equal(p1.action, 'post');
  assert.equal(p1.post.mode, 'pending');
  assert.equal(p1.post.requiresWritePreconditions, true);
  const p2 = loop.decideContent(postItem('p2'), { at: at(27, 10, 31), postIntent: true });
  assert.equal(p2.action, 'post');
  const p3 = loop.decideContent(postItem('p3'), { at: at(27, 10, 32), postIntent: true });
  assert.equal(p3.action, 'share');
  assert.equal(p3.postBlocked, 'daily-platform-post-limit');
  const p4 = loop.decideContent(postItem('p4', 'facebook'), { at: at(27, 10, 33), postIntent: true });
  assert.equal(p4.action, 'post');
  const p5 = loop.decideContent(postItem('p5', 'instagram'), { at: at(27, 10, 34), postIntent: true });
  assert.equal(p5.action, 'record');
  assert.equal(p5.postBlocked, 'daily-total-post-limit');
  assert.match(p5.reason, /^(?:share-blocked-|topic-cooldown)/);

  const sleeping = loopWithTaste({
    now: () => at(27, 10, 30),
    sharePolicy: { threshold: 60, recordThreshold: 30, topicCooldownMs: 0 },
  });
  const deniedWake = sleeping.wake({ at: at(27, 10, 30), random: () => 0.5, quotaExhausted: true });
  assert.equal(deniedWake.reason, 'quota-exhausted-sleeping');
  const blocked = sleeping.decideContent(postItem('q1'), {
    at: at(27, 10, 31), postIntent: true,
  });
  assert.equal(blocked.action, 'record');
  assert.equal(blocked.reason, 'quota-exhausted-sleeping');
  assert.equal(blocked.postBlocked, 'quota-exhausted-sleeping');
  sleeping.wake({ at: at(27, 11, 0), random: () => 0, sleeping: false });
  const allowed = sleeping.decideContent(postItem('q2'), {
    at: at(27, 11, 1), postIntent: true,
  });
  assert.equal(allowed.action, 'post');
});

test('taste profile edits and response feedback adjust mood and topic scores', () => {
  const loop = loopWithTaste();
  loop.taste.update({
    likedKeywords: 'piano, 爵士,鋼琴',
    dislikedKeywords: 'spoiler',
    likedAccounts: '@GoodChannel, another',
    dislikedAccounts: 'badchannel',
  });
  assert.deepEqual(loop.taste.settings.likedKeywords, ['piano', '爵士', '鋼琴']);
  assert.deepEqual(loop.taste.settings.likedAccounts, ['@GoodChannel', 'another']);

  const item = youtubeItem();
  const liked = loop.noteUserResponse({ response: 'like', item, at: at(27, 12, 0) });
  assert.equal(liked.response, 'like');
  assert.equal(liked.topicDelta, 1);
  assert.ok(liked.updatedTopics.includes('piano'));
  assert.ok(liked.updatedTopics.includes('account:goodchannel'));
  assert.equal(loop.taste.topicScores.piano, 1);
  assert.equal(loop.taste.topicScores['account:goodchannel'], 1);
  assert.equal(liked.mood, 0.2);
  assert.equal(liked.moodLabel, 'easy');

  const disliked = loop.noteUserResponse({ response: 'dislike', item, at: at(27, 12, 5) });
  assert.equal(loop.taste.topicScores.piano, undefined);
  assert.equal(loop.taste.topicScores['account:goodchannel'], undefined);
  assert.ok(disliked.mood < liked.mood);
  const ignored = loop.noteUserResponse({ response: 'ignore', at: at(27, 12, 10) });
  assert.deepEqual(ignored.updatedTopics, []);
  assert.ok(ignored.mood < disliked.mood);
  assert.throws(() => loop.noteUserResponse({ response: 'love', at: at(27, 12, 15) }), /response/);
});

test('proactive contact: no off switch, quiet hours, levels, long silence, and ignored backoff', () => {
  const policy = new ProactivePolicy({ now: () => at(27, 8) });
  assert.equal(policy.frequency, 'restraint');
  assert.throws(() => policy.setFrequency('off'), /no off switch/);
  assert.throws(() => policy.setFrequency('sometimes'), /frequency/);
  assert.equal(policy.setFrequency('standard'), 'standard');
  assert.equal(policy.level.dailyLimit, 3);
  assert.equal(policy.setFrequency('active'), 'active');
  assert.equal(policy.setFrequency('restraint'), 'restraint');

  const quiet = policy.evaluate({ trigger: 'wake-check-in', at: at(27, 23, 0) });
  assert.equal(quiet.allowed, false);
  assert.equal(quiet.reason, 'quiet-hours');
  assert.equal(policy.evaluate({ trigger: 'wake-check-in', at: at(28, 7, 0) }).reason, 'quiet-hours');
  assert.equal(policy.evaluate({ trigger: 'wake-check-in', at: at(27, 12, 0) }).allowed, true);
  assert.equal(policy.evaluate({ trigger: 'wake-check-in', at: at(27, 23, 0), isReply: true }).reason,
    'reply-always-allowed');

  const silence = new ProactivePolicy({ now: () => at(27, 12) });
  assert.equal(silence.evaluate({ trigger: 'long-silence', at: at(28, 11, 59) }).reason, 'not-long-silence');
  assert.equal(silence.evaluate({ trigger: 'long-silence', at: at(28, 12, 0) }).allowed, true);

  const spaced = new ProactivePolicy({ now: () => at(27, 12) });
  assert.equal(spaced.evaluate({ trigger: 'wake-check-in', at: at(27, 12, 0) }).allowed, true);
  spaced.recordContact({ trigger: 'wake-check-in', at: at(27, 12, 0) });
  assert.equal(spaced.evaluate({ trigger: 'wake-check-in', at: at(27, 18, 0) }).reason, 'min-interval');
  assert.equal(spaced.evaluate({ trigger: 'wake-check-in', at: at(28, 0, 0) }).reason, 'quiet-hours');
  assert.equal(spaced.evaluate({ trigger: 'wake-check-in', at: at(28, 11, 0) }).reason, 'cooldown');
  assert.equal(spaced.evaluate({ trigger: 'wake-check-in', at: at(28, 12, 1) }).allowed, true);

  const ignored = new ProactivePolicy({ now: () => at(27, 12) });
  ignored.recordContact({ trigger: 'wake-check-in', at: at(27, 12, 0) });
  const afterOneDay = ignored.evaluate({ trigger: 'wake-check-in', at: at(28, 13, 0) });
  assert.equal(afterOneDay.allowed, true);
  assert.equal(afterOneDay.multiplier, 2);
  ignored.recordContact({ trigger: 'wake-check-in', at: at(28, 13, 0) });
  const afterSecond = ignored.evaluate({ trigger: 'wake-check-in', at: at(29, 14, 0) });
  assert.equal(afterSecond.allowed, false);
  assert.equal(afterSecond.reason, 'min-interval');
  assert.equal(afterSecond.multiplier, 4);
  assert.equal(afterSecond.effectiveMinIntervalMs, 48 * 3600_000);
  ignored.noteUserInteraction(at(29, 14, 30));
  assert.equal(ignored.multiplier, 1);
  assert.equal(ignored.ignoredStreak, 0);
  const recovered = ignored.evaluate({ trigger: 'wake-check-in', at: at(29, 15, 0) });
  assert.equal(recovered.allowed, true);
  assert.equal(recovered.multiplier, 1);

  const active = new ProactivePolicy({ now: () => at(27, 7) });
  active.setFrequency('active');
  for (const hour of [7, 9, 11, 13, 15, 17]) {
    const time = at(27, hour, 30);
    assert.equal(active.evaluate({ trigger: 'wake-check-in', at: time }).allowed, true, `contact at ${hour}:30`);
    active.recordContact({ trigger: 'wake-check-in', at: time });
  }
  assert.equal(active.evaluate({ trigger: 'wake-check-in', at: at(27, 19, 30) }).reason, 'daily-limit');

  const restored = new ProactivePolicy({ now: () => at(29, 14, 0) });
  restored.restore(ignored.snapshot());
  assert.equal(restored.frequency, 'restraint');
  assert.equal(restored.multiplier, 1);
  const saved = new ProactivePolicy({ now: () => at(29, 14, 0) });
  saved.restore(new ProactivePolicy({ now: () => at(27, 12) }).snapshot());
  assert.throws(() => saved.setFrequency('off'), /no off switch/);
});

test('life loop proactive contact builds local messages and push summaries', () => {
  const loop = loopWithTaste();
  const denied = loop.proactiveContact({ trigger: 'wake-check-in', at: at(27, 23, 0) });
  assert.equal(denied.allowed, false);
  assert.equal(denied.reason, 'quiet-hours');
  assert.equal(denied.localMessage, null);
  const reply = loop.proactiveContact({ trigger: 'wake-check-in', at: at(27, 23, 0), isReply: true });
  assert.equal(reply.allowed, true);
  assert.equal(reply.channel, 'local-chat');
  const first = loop.proactiveContact({ trigger: 'wake-check-in', at: at(27, 12, 0) });
  assert.equal(first.allowed, true);
  assert.equal(first.channel, 'local-chat');
  assert.match(first.localMessage, /打聲招呼/);
  assert.equal(first.push.channel, 'local-page');
  assert.equal(first.push.browserNotification, false);
  const blocked = loop.proactiveContact({ trigger: 'long-silence', at: at(27, 13, 0) });
  assert.equal(blocked.allowed, false);
  const shareLoop = loopWithTaste();
  const share = shareLoop.proactiveContact({
    trigger: 'share-threshold', at: at(27, 12, 0), details: { title: 'Piano practice tips' },
  });
  assert.equal(share.allowed, true);
  assert.match(share.localMessage, /Piano practice tips/);
  assert.match(share.push.summary, /Piano practice tips/);
  assert.throws(() => loop.proactiveContact({ trigger: 'unknown', at: at(27, 12, 0) }), /trigger/);
});

test('memory retention, eviction, per-type recall switches, and snapshots', () => {
  let nowMs = at(1, 12).getTime();
  const memory = new LifeMemory({ now: () => new Date(nowMs) });
  const local = (id) => ({ platform: 'local', id });
  const short = memory.add({ type: 'shortTerm', text: '看到一則影片', source: local('event:1') });
  assert.equal(short.id, 'life-mem-1');
  assert.equal(short.expiresAt, at(15, 12).toISOString());
  nowMs = at(15, 11, 59).getTime();
  assert.equal(memory.prune(), 0);
  nowMs = at(15, 12).getTime();
  assert.equal(memory.prune(), 1);
  assert.equal(memory.size('shortTerm'), 0);

  for (let index = 1; index <= 7; index += 1) {
    memory.add({ type: 'shortTerm', text: `短期事件 ${index}`, source: local(`short:${index}`) });
  }
  assert.equal(memory.recall().shortTerm.length, 5);
  assert.equal(memory.recall().shortTerm[0].text, '短期事件 7');
  assert.equal(memory.recall({ types: ['shortTerm'] }).shortTerm.length, 5);
  assert.deepEqual(Object.keys(memory.recall({ types: ['shortTerm'] })), ['shortTerm']);
  memory.setRecallEnabled('shortTerm', false);
  assert.deepEqual(memory.recall({ types: ['shortTerm'] }).shortTerm, []);
  assert.equal(Object.hasOwn(memory.recall(), 'shortTerm'), false);
  memory.setRecallEnabled('shortTerm', true);
  assert.throws(() => memory.setRecallEnabled('unknown', true), /memory type/);

  const longMemory = new LifeMemory({ now: () => at(1, 12) });
  for (let index = 1; index <= 205; index += 1) {
    longMemory.add({ type: 'longTerm', text: `長期偏好 ${index}`, source: local(`long:${index}`) });
  }
  assert.equal(longMemory.size('longTerm'), 200);
  const snapshot = longMemory.snapshot();
  assert.equal(snapshot.entries.longTerm[0].text, '長期偏好 6');
  assert.equal(snapshot.entries.longTerm.at(-1).text, '長期偏好 205');
  assert.equal(longMemory.recall({ types: ['longTerm'] }).longTerm.length, 8);
  assert.equal(longMemory.recall({ types: ['longTerm'] }).longTerm[0].text, '長期偏好 205');

  for (let index = 1; index <= 4; index += 1) {
    memory.add({ type: 'diary', text: `日記 ${index}`, source: local(`diary:${index}`) });
  }
  assert.equal(memory.recall({ types: ['diary'] }).diary.length, 3);
  assert.throws(() => memory.add({
    type: 'shortTerm', text: 'x', source: { platform: 'youtube', id: 'v1', url: 'https://www.facebook.com/x' },
  }), /host does not match/);
  assert.throws(() => memory.add({
    type: 'shortTerm', text: 'x', source: { platform: 'local', id: 'y', url: 'https://example.com' },
  }), /must not include a url/);

  const copy = new LifeMemory({ now: () => at(2, 12) });
  copy.restore(JSON.parse(JSON.stringify(memory.snapshot())));
  assert.equal(copy.size('diary'), 4);
  assert.equal(copy.recall({ types: ['diary'] }).diary[0].text, '日記 4');
  assert.throws(() => copy.restore({ ...memory.snapshot(), extra: true }), /unknown/);
  assert.throws(() => copy.restore({ ...memory.snapshot(), nextId: 1 }), /nextId/);
});

test('self-scheduled appointments: local activities only, max 3 pending, 30-minute spacing', () => {
  const loop = loopWithTaste({ now: () => at(27, 10) });
  assert.throws(() => loop.scheduleAppointment({
    at: at(27, 15, 0), activity: 'post', now: at(27, 10),
  }), /platform posting is not allowed/);
  assert.throws(() => loop.scheduleAppointment({
    at: at(27, 9, 0), activity: 'browse', now: at(27, 10),
  }), /future/);
  const first = loop.scheduleAppointment({
    at: at(27, 15, 0), activity: 'browse', note: '看今天的影片', now: at(27, 10),
  });
  assert.equal(first.id, 'life-1');
  assert.equal(first.status, 'pending');
  assert.equal(first.source.platform, 'local');
  assert.equal(first.source.id, 'appointment:life-1');
  assert.throws(() => loop.scheduleAppointment({
    at: at(27, 15, 29), activity: 'organize', now: at(27, 10),
  }), /at least 30 minutes apart/);
  const second = loop.scheduleAppointment({
    at: at(27, 15, 30), activity: 'organize', now: at(27, 10),
  });
  const third = loop.scheduleAppointment({
    at: at(27, 16, 0), activity: 'chat', now: at(27, 10),
  });
  assert.throws(() => loop.scheduleAppointment({
    at: at(27, 17, 0), activity: 'diary', now: at(27, 10),
  }), /at most 3 pending/);
  assert.deepEqual(loop.dueAppointments(at(27, 14, 59)), []);
  const due = loop.dueAppointments(at(27, 15, 30));
  assert.deepEqual(due.map((entry) => entry.id), ['life-1', 'life-2']);
  const done = loop.resolveAppointment(first.id, 'done', { at: at(27, 15, 5) });
  assert.equal(done.status, 'done');
  assert.equal(done.resolvedAt, at(27, 15, 5).toISOString());
  assert.throws(() => loop.resolveAppointment(first.id, 'skipped', { at: at(27, 15, 6) }),
    /already done/);
  const skipped = loop.resolveAppointment(second.id, 'skipped', { at: at(27, 15, 35) });
  assert.equal(skipped.status, 'skipped');
  assert.throws(() => loop.resolveAppointment('life-99', 'done', { at: at(27, 16, 0) }), /unknown appointment/);
  assert.throws(() => loop.resolveAppointment(third.id, 'maybe', { at: at(27, 16, 0) }), /status/);
  const footprint = loop.windowsill.day(at(27, 16, 0));
  assert.equal(footprint.appointments.length, 3);
  assert.equal(footprint.appointments[0].note, '看今天的影片');
  // A resolved slot frees capacity for another pending appointment.
  const fourth = loop.scheduleAppointment({
    at: at(27, 17, 0), activity: 'diary', now: at(27, 16, 1),
  });
  assert.equal(fourth.status, 'pending');
});

test('push settings default to local page; browser notifications need explicit confirmation; email/webhook stay unimplemented', () => {
  const defaults = defaultPushSettings();
  assert.equal(defaults.channel, 'local-page');
  assert.equal(defaults.browserNotification, false);
  assert.equal(defaults.email.enabled, false);
  assert.equal(defaults.email.implemented, false);
  assert.equal(defaults.webhook.enabled, false);
  assert.equal(defaults.webhook.implemented, false);
  assert.deepEqual(validatePushSettings(defaults), defaults);

  assert.throws(() => updatePushSettings(defaults, { browserNotification: true }), /explicitly/);
  assert.throws(() => updatePushSettings(defaults, {
    channel: 'browser-notification', browserNotification: true,
  }), /explicitly/);
  const confirmed = updatePushSettings(defaults, {
    browserNotification: true, userConfirmed: true,
  });
  assert.equal(confirmed.browserNotification, true);
  assert.equal(confirmed.channel, 'local-page');
  const channel = updatePushSettings(confirmed, { channel: 'browser-notification' });
  assert.equal(channel.channel, 'browser-notification');
  const back = updatePushSettings(channel, { browserNotification: false });
  assert.equal(back.browserNotification, false);
  assert.equal(back.channel, 'local-page');

  assert.throws(() => updatePushSettings(defaults, {
    email: { enabled: true, address: 'user@example.com' },
  }), /email delivery is not implemented/);
  assert.throws(() => updatePushSettings(defaults, {
    webhook: { enabled: true, url: 'https://example.com/hook' },
  }), /webhook delivery is not implemented/);
  const configured = updatePushSettings(defaults, {
    email: { address: 'user@example.com' },
    webhook: { url: 'https://example.com/hook' },
  });
  assert.equal(configured.email.enabled, false);
  assert.equal(configured.email.implemented, false);
  assert.equal(configured.email.address, 'user@example.com');
  assert.equal(configured.webhook.enabled, false);
  assert.equal(configured.webhook.implemented, false);
  assert.throws(() => updatePushSettings(defaults, { email: { address: 'not-an-email' } }), /email address/);
  assert.throws(() => updatePushSettings(defaults, { webhook: { url: 'http://example.com/hook' } }),
    /https/);
  assert.throws(() => validatePushSettings({ ...defaults, email: { enabled: true } }),
    /not implemented/);
  assert.throws(() => validatePushSettings({ ...defaults, channel: 'sms' }), /channel/);

  const loop = loopWithTaste();
  const updated = loop.updatePushSettings({ browserNotification: true, userConfirmed: true });
  assert.equal(updated.browserNotification, true);
  assert.equal(loop.pushSettings.browserNotification, true);
});

test('fetch plan sets limits and refusals per platform', () => {
  const youtube = buildFetchPlan({ platform: 'youtube' });
  assert.equal(youtube.allowed, true);
  assert.equal(youtube.limits.searchKeywordsMax, 2);
  assert.equal(youtube.limits.resultsPerKeyword, 10);
  assert.equal(youtube.limits.subscriptionVideosMax, 10);
  assert.equal(youtube.limits.perWakeMax, 30);
  assert.equal(youtube.limits.dailyUnitLimit, 10_000);
  assert.equal(youtube.limits.dailySearchLimit, 100);
  assert.match(youtube.notes.join(' '), /字幕/);
  assert.equal(buildFetchPlan({ platform: 'youtube', config: { youtube: { enabled: false } } }).reason,
    'youtube-disabled');

  const xOff = buildFetchPlan({ platform: 'x' });
  assert.equal(xOff.allowed, false);
  assert.equal(xOff.reason, 'x-disabled');
  assert.equal(xOff.limits.trackedAccountsMax, 10);
  assert.equal(xOff.limits.keywordItemsMax, 10);
  const xNoBudget = buildFetchPlan({ platform: 'x', config: { x: { enabled: true, dailyBudgetUsd: 0 } } });
  assert.equal(xNoBudget.allowed, false);
  assert.equal(xNoBudget.reason, 'x-budget-missing');
  const xReady = buildFetchPlan({ platform: 'x', config: { x: { enabled: true, dailyBudgetUsd: 0.5 } } });
  assert.equal(xReady.allowed, true);
  assert.equal(xReady.limits.dailyBudgetUsd, 0.5);

  for (const platform of ['facebook', 'instagram', 'threads']) {
    const plan = buildFetchPlan({ platform });
    assert.equal(plan.allowed, true);
    assert.equal(plan.limits.perPlatformMax, 10);
    assert.equal(plan.limits.perWakeMax, 30);
    assert.match(plan.notes.join(' '), /個人帳號不支援/);
  }
  assert.equal(buildFetchPlan({ platform: 'facebook', config: { meta: { facebookPage: false } } }).reason,
    'meta-surface-disabled');
  assert.throws(() => buildFetchPlan({ platform: 'tiktok' }), /unsupported platform/);
});

test('life loop snapshot and restore keep state across a restart', () => {
  const now = () => at(27, 10, 30);
  const loop = loopWithTaste({ now, wakePolicy: { skipChance: 0 } });
  const woke = loop.wake({ at: at(27, 10, 15), random: () => 0 });
  assert.equal(woke.woke, true);
  const shared = loop.decideContent(youtubeItem(), { at: at(27, 10, 20) });
  assert.equal(shared.action, 'share');
  const appointment = loop.scheduleAppointment({
    at: at(27, 15, 0), activity: 'browse', note: '看今天的影片', now: at(27, 10, 21),
  });
  const diary = loop.writeDiary({ text: '今天分享了鋼琴影片', at: at(27, 10, 22) });
  assert.equal(diary.memory.type, 'diary');
  assert.equal(diary.footprint.text, '今天分享了鋼琴影片');
  loop.remember({
    type: 'shortTerm',
    text: '使用者喜歡鋼琴影片',
    source: { platform: 'local', id: 'event:like' },
    at: at(27, 10, 23),
  });
  loop.updatePushSettings({ browserNotification: true, userConfirmed: true, channel: 'browser-notification' });
  const response = loop.noteUserResponse({
    response: 'like',
    item: youtubeItem(),
    at: at(27, 10, 25),
  });
  assert.equal(response.topicDelta, 1);
  loop.setWriteMode('auto');

  const state = JSON.parse(JSON.stringify(loop.snapshot()));
  const restored = new LifeLoop({ now, random: () => 0.5 });
  restored.restore(state);
  assert.equal(restored.taste.topicScores.piano, 1);
  assert.equal(restored.mood.value, loop.mood.value);
  assert.equal(restored.pushSettings.channel, 'browser-notification');
  assert.equal(restored.pushSettings.browserNotification, true);
  assert.equal(restored.writeMode, 'auto');
  const footprint = restored.todayFootprint(at(27, 10, 30));
  assert.equal(footprint.seen.length, 1);
  assert.equal(footprint.seen[0].id, shared.footprintId);
  assert.equal(footprint.diary.text, '今天分享了鋼琴影片');
  assert.equal(footprint.appointments[0].id, appointment.id);
  assert.equal(restored.recall({ types: ['shortTerm'] }).shortTerm[0].text, '使用者喜歡鋼琴影片');
  assert.equal(restored.recall({ types: ['diary'] }).diary[0].text, '今天分享了鋼琴影片');
  assert.equal(restored.dueAppointments(at(27, 15, 1)).length, 1);
  assert.equal(restored.decideContent(youtubeItem(), { at: at(27, 10, 31) }).reason, 'already-shared');
  assert.equal(restored.wake({ at: at(27, 10, 45), random: () => 0.5 }).reason, 'window-limit');
  // The share reset the proactive clock, so a second contact is blocked.
  assert.equal(restored.proactiveContact({ trigger: 'wake-check-in', at: at(27, 11, 0) }).reason,
    'min-interval');

  assert.throws(() => restored.restore({ ...state, version: 2 }), /version/);
  assert.throws(() => restored.restore({ ...state, extra: true }), /unknown life loop state key/);
  assert.throws(() => restored.restore({ ...state, writeMode: 'turbo' }), /writeMode/);
});

test('life loop restores a snapshot that contains crisis wording without losing other memory', () => {
  const now = () => at(27, 11);
  const loop = loopWithTaste({ now });
  loop.remember({
    type: 'shortTerm',
    text: '使用者喜歡竹子',
    source: { platform: 'local', id: 'keep-me' },
    at: at(27, 10, 23),
  });
  const outcome = loop.recordPostOutcome({
    platform: 'x',
    title: '今天心情很差，我真的不想活了',
    status: 'sent',
    at: at(27, 10, 24),
  });
  assert.equal(outcome.recorded, true);
  const before = loop.snapshot();
  const restored = loopWithTaste({ now });
  const result = restored.restore(before);
  assert.equal(result.droppedCrisis, 2);
  assert.deepEqual(result.failed, []);
  const recalled = restored.recall({ types: ['shortTerm', 'diary'], at: at(27, 11) });
  assert.deepEqual(recalled.shortTerm.map((entry) => entry.text), ['使用者喜歡竹子']);
  assert.equal(recalled.diary.length, 0);
  assert.equal(JSON.stringify(restored.snapshot().memory).includes('我真的不想活了'), false);
  const memoryOnly = new LifeMemory({ now });
  const direct = memoryOnly.restore(before.memory);
  assert.equal(direct.droppedCrisis, 2);
  assert.equal(
    memoryOnly.recall({ types: ['shortTerm'], at: at(27, 11) }).shortTerm[0].text,
    '使用者喜歡竹子',
  );
});

test('V1: YouTube comment limits are configurable and comments inform taste and decisions', () => {
  assert.equal(FETCH_LIMITS.youtube.commentsPerVideoMax, 3);
  assert.equal(FETCH_LIMITS.youtube.maxVideosWithComments, 3);
  const plan = buildFetchPlan({
    platform: 'youtube', limits: { youtube: { commentsPerVideoMax: 5, maxVideosWithComments: 4 } },
  });
  assert.equal(plan.limits.commentsPerVideoMax, 5);
  assert.equal(plan.limits.maxVideosWithComments, 4);
  const taste = new TasteProfile({ likedKeywords: ['piano'] });
  const withComment = taste.scoreItem({
    platform: 'youtube', id: 'v1', title: 'Weekly vlog', description: 'misc', comments: ['piano cover'],
  });
  assert.equal(withComment.filtered, false);
  assert.deepEqual(withComment.matches.likedKeywords, ['piano']);
  assert.equal(withComment.score, 45);
  const without = taste.scoreItem({
    platform: 'youtube', id: 'v2', title: 'Weekly vlog', description: 'misc',
  });
  assert.equal(without.filtered, true);
  assert.equal(without.reason, 'taste-mismatch');
  const disliked = new TasteProfile({ likedKeywords: ['piano'], dislikedKeywords: ['spoiler'] });
  const filtered = disliked.scoreItem({
    platform: 'youtube', id: 'v3', title: 'Weekly vlog', comments: ['piano spoiler'],
  });
  assert.equal(filtered.filtered, true);
  assert.equal(filtered.reason, 'disliked');
  const loop = loopWithTaste({ sharePolicy: { threshold: 40, recordThreshold: 30, topicCooldownMs: 0 } });
  const decision = loop.decideContent({
    platform: 'youtube', id: 'comment-1', title: 'Weekly vlog', description: 'misc',
    comments: ['piano cover'], url: 'https://www.youtube.com/watch?v=comment-1',
    captionsObtained: false, publishedAt: at(26, 12),
  }, { at: at(27, 10, 20) });
  assert.equal(decision.action, 'share');
  assert.ok(decision.topics.includes('piano'));
  assert.equal(decision.limited, true);
  assert.match(decision.notice, /字幕未取得/);
  assert.match(decision.whyShare, /留言/);
  assert.throws(() => loop.decideContent({
    platform: 'youtube', id: 'bad-comments', title: 'Piano',
    url: 'https://www.youtube.com/watch?v=bad-comments', comments: 'piano',
  }, { at: at(27, 10, 21) }), /item\.comments must be an array/);
});
test('V2: shares write memory and diary, and post outcomes record only pending/sent', () => {
  const loop = loopWithTaste({
    now: () => at(27, 10, 20),
    sharePolicy: { threshold: 60, recordThreshold: 30, topicCooldownMs: 0 },
  });
  const shared = loop.decideContent(youtubeItem(), { at: at(27, 10, 20) });
  assert.equal(shared.action, 'share');
  const shortTerm = loop.recall({ types: ['shortTerm'], at: at(27, 10, 21) }).shortTerm
    .map((entry) => entry.text);
  const diary = loop.recall({ types: ['diary'], at: at(27, 10, 21) }).diary
    .map((entry) => entry.text);
  assert.ok(shortTerm.some((text) => text.startsWith('分享：Piano practice tips')));
  assert.ok(diary.some((text) => text.includes('分享了一則youtube內容：Piano practice tips')));
  const pending = loop.recordPostOutcome({
    platform: 'youtube', title: 'Piano post', url: 'https://www.youtube.com/watch?v=post-1',
    status: 'pending', at: at(27, 10, 22),
  });
  assert.equal(pending.recorded, true);
  assert.equal(pending.status, 'pending');
  assert.match(pending.memory.text, /^發文（待確認）：Piano post/);
  assert.match(pending.memory.text, /youtube\.com\/watch\?v=post-1/);
  assert.match(pending.diary.memory.text, /在 youtube 發文（待確認）：Piano post/);
  const sent = loop.recordPostOutcome({
    platform: 'x', title: 'Panda post', status: 'sent', remoteId: '77', at: at(27, 10, 23),
  });
  assert.equal(sent.recorded, true);
  assert.equal(sent.status, 'sent');
  assert.match(sent.memory.text, /^發文（已送出）：Panda post/);
  assert.equal(sent.memory.source.id, 'post:x:77');
  assert.match(sent.diary.memory.text, /在 x 發文（已送出）：Panda post/);
  const beforeShort = loop.recall({ types: ['shortTerm'], at: at(27, 10, 24) }).shortTerm.length;
  const unknown = loop.recordPostOutcome({
    platform: 'x', title: 'Unknown post', status: 'unknown', at: at(27, 10, 24),
  });
  const failed = loop.recordPostOutcome({
    platform: 'facebook', title: 'Failed post', status: 'failed', at: at(27, 10, 24),
  });
  assert.deepEqual([unknown.recorded, failed.recorded], [false, false]);
  assert.equal(loop.recall({ types: ['shortTerm'], at: at(27, 10, 24) }).shortTerm.length, beforeShort);
  assert.throws(() => loop.recordPostOutcome({ platform: 'tiktok', title: 'x', status: 'sent' }),
    /unsupported platform/);
  assert.throws(() => loop.recordPostOutcome({ platform: 'x', title: 'x', status: 'done' }), /status/);
});
test('V3: user responses update mood, topic scores, interacted items, and long-term preferences', () => {
  const loop = loopWithTaste({ now: () => at(27, 10, 30) });
  const initialMood = loop.mood.value;
  const liked = loop.noteUserResponse({
    response: 'like', item: youtubeItem(), at: at(27, 10, 30),
  });
  assert.ok(liked.mood > initialMood);
  assert.equal(liked.topicDelta, 1);
  assert.deepEqual(liked.updatedTopics, ['piano', 'account:goodchannel']);
  let longTerm = loop.recall({ types: ['longTerm'], at: at(27, 10, 31) }).longTerm
    .map((entry) => entry.text);
  assert.ok(longTerm.includes('喜歡：Piano practice tips'));
  assert.equal(loop.decideContent(youtubeItem(), { at: at(27, 10, 31) }).reason, 'already-interacted');
  const disliked = loop.noteUserResponse({
    response: 'dislike', item: youtubeItem({ id: 'yt-spoiler', title: 'Piano spoiler' }),
    at: at(27, 10, 32),
  });
  assert.ok(disliked.mood < liked.mood);
  assert.equal(disliked.topicDelta, -1);
  longTerm = loop.recall({ types: ['longTerm'], at: at(27, 10, 33) }).longTerm
    .map((entry) => entry.text);
  assert.ok(longTerm.includes('不喜歡：Piano spoiler'));
  const countBefore = longTerm.length;
  loop.noteUserResponse({
    response: 'like', item: youtubeItem({ id: 'yt-dup', title: 'Piano practice tips' }),
    at: at(27, 10, 34),
  });
  assert.equal(loop.recall({ types: ['longTerm'], at: at(27, 10, 35) }).longTerm.length, countBefore);
  const beforeIgnore = loop.mood.value;
  const ignored = loop.noteUserResponse({
    response: 'ignore', item: youtubeItem({ id: 'yt-ignore', title: 'Ignored title' }),
    at: at(27, 10, 36),
  });
  assert.ok(ignored.mood < beforeIgnore);
  assert.equal(
    loop.recall({ types: ['longTerm'], at: at(27, 10, 37) }).longTerm
      .some((entry) => entry.text.includes('Ignored title')),
    false,
  );
  assert.throws(() => loop.noteUserResponse({ response: 'love' }), /response/);
});
test('V4: topic cooldown blocks a second post of the same topic before post caps', () => {
  const loop = loopWithTaste({ now: () => at(27, 10, 30) });
  const first = loop.decideContent(youtubeItem({ id: 'topic-1', title: 'Piano one' }), {
    at: at(27, 10, 30), postIntent: true,
  });
  assert.equal(first.action, 'post');
  const second = loop.decideContent(youtubeItem({ id: 'topic-2', title: 'Piano two' }), {
    at: at(27, 10, 31), postIntent: true,
  });
  assert.equal(second.action, 'record');
  assert.equal(second.reason, 'topic-cooldown');
  assert.equal(second.postBlocked, 'topic-cooldown');
  const third = loop.decideContent(youtubeItem({ id: 'topic-3', title: 'Piano three' }), {
    at: at(27, 10, 32),
  });
  assert.equal(third.action, 'record');
  assert.equal(third.reason, 'topic-cooldown');
  assert.equal(third.postBlocked, null);
  assert.equal(loop.snapshot().postCounts['2026-12-27'].total, 1);
});
test('V5: memory recall caps and switches, preference dedupe, and summarizePreferences rules', () => {
  let now = at(27, 10).getTime();
  const memory = new LifeMemory({
    now: () => new Date(now),
    policy: {
      types: {
        shortTerm: { retentionDays: 3, maxRecall: 2 },
        longTerm: { maxEntries: 5, maxRecall: 1 },
        diary: { maxRecall: 1 },
      },
    },
  });
  const source = (id) => ({ platform: 'local', id, observedAt: new Date(now) });
  for (let i = 1; i <= 4; i += 1) {
    memory.add({ type: 'shortTerm', text: `短期 ${i}`, source: source(`short:${i}`), at: new Date(now) });
  }
  assert.equal(memory.recall({ types: ['shortTerm'] }).shortTerm.length, 2);
  assert.equal(memory.recall({ types: ['shortTerm'] }).shortTerm[0].text, '短期 4');
  assert.equal(memory.recall({ types: ['shortTerm'] }).shortTerm[1].text, '短期 3');
  memory.setRecallEnabled('shortTerm', false);
  assert.deepEqual(memory.recall({ types: ['shortTerm'] }).shortTerm, []);
  assert.equal(memory.recallEnabled('shortTerm'), false);
  memory.setRecallEnabled('shortTerm', true);
  memory.setRecallEnabled('diary', false);
  assert.deepEqual(memory.recall({ types: ['diary'] }).diary, []);
  assert.equal(memory.recall().diary, undefined);
  memory.setRecallEnabled('diary', true);
  for (let i = 1; i <= 6; i += 1) {
    memory.add({ type: 'longTerm', text: `偏好 ${i}`, source: source(`long:${i}`), at: new Date(now) });
  }
  assert.equal(memory.size('longTerm'), 5);
  assert.equal(memory.recall({ types: ['longTerm'] }).longTerm.length, 1);
  assert.equal(memory.recall({ types: ['longTerm'] }).longTerm[0].text, '偏好 6');
  now += 4 * 24 * 3600 * 1000;
  assert.equal(memory.recall({ types: ['shortTerm'] }).shortTerm.length, 0);
  assert.throws(() => memory.recall({ types: ['bogus'] }), /memory type/);
  assert.throws(() => memory.setRecallEnabled('diary', 'yes'), /boolean/);
  const loop = loopWithTaste({ now: () => at(27, 10) });
  const first = loop.rememberPreference({ text: '香菜', kind: 'dislike', at: at(27, 10) });
  assert.equal(first.added, true);
  assert.equal(first.entry.text, '不喜歡：香菜');
  const duplicate = loop.rememberPreference({ text: '香菜', kind: 'dislike', at: at(27, 10, 1) });
  assert.equal(duplicate.added, false);
  assert.equal(loop.recall({ types: ['longTerm'], at: at(27, 10, 2) }).longTerm.length, 1);
  assert.throws(() => loop.rememberPreference({ text: 'x', kind: 'love' }), /kind/);
  loop.remember({
    type: 'shortTerm', text: '我喜歡鋼琴',
    source: { platform: 'local', id: 'chat:1', observedAt: at(27, 9) }, at: at(27, 9),
  });
  loop.remember({
    type: 'shortTerm', text: '我不喜歡香菜，太苦',
    source: { platform: 'local', id: 'chat:2', observedAt: at(27, 9) }, at: at(27, 9),
  });
  loop.remember({
    type: 'shortTerm', text: '我討厭下雨',
    source: { platform: 'local', id: 'chat:3', observedAt: at(27, 9) }, at: at(27, 9),
  });
  loop.remember({
    type: 'diary', text: '今天不喜歡香菜。',
    source: { platform: 'local', id: 'diary:1', observedAt: at(27, 9) }, at: at(27, 9),
  });
  const summarized = loop.summarizePreferences({ at: at(27, 10, 3) });
  assert.equal(summarized.added, 2);
  assert.deepEqual(summarized.entries.map((entry) => entry.text), ['喜歡：鋼琴', '不喜歡：下雨']);
  assert.equal(loop.summarizePreferences({ at: at(27, 10, 4) }).added, 0);
  const fresh = loopWithTaste({ now: () => at(27, 10) });
  for (const [index, text] of ['我喜歡貓', '我喜歡狗', '我喜歡鳥'].entries()) {
    fresh.remember({
      type: 'shortTerm', text,
      source: { platform: 'local', id: `chat:cap:${index}`, observedAt: at(27, 9) }, at: at(27, 9),
    });
  }
  const capped = fresh.summarizePreferences({ at: at(27, 10), maxNew: 1 });
  assert.equal(capped.added, 1);
  assert.equal(capped.entries[0].text, '喜歡：貓');
  assert.throws(() => fresh.summarizePreferences({ maxNew: 0 }), /maxNew/);
});
test('V6: organize summarizes preferences, prunes memory, and schedules a 21:00 diary appointment', () => {
  const loop = loopWithTaste({ now: () => at(27, 10) });
  loop.remember({
    type: 'shortTerm', text: '我喜歡鋼琴',
    source: { platform: 'local', id: 'chat:1', observedAt: at(27, 9) }, at: at(27, 9),
  });
  loop.remember({
    type: 'shortTerm', text: '我不喜歡香菜',
    source: { platform: 'local', id: 'chat:2', observedAt: at(27, 9) }, at: at(27, 9),
  });
  const organized = loop.organize({ at: at(27, 10) });
  assert.equal(organized.preferences.added, 2);
  assert.equal(organized.pruned, 0);
  assert.equal(organized.scheduledAppointment.activity, 'diary');
  assert.equal(new Date(organized.scheduledAppointment.at).getHours(), 21);
  assert.equal(organized.summary, '整理：歸納偏好 2 則、清理記憶 0 則、已排睡前日記');
  assert.equal(loop.todayFootprint(at(27, 10)).diary, null);
  assert.ok(loop.recall({ types: ['shortTerm'], at: at(27, 10) }).shortTerm
    .some((entry) => entry.text === organized.summary));
  const again = loop.organize({ at: at(27, 10, 5) });
  assert.equal(again.preferences.added, 0);
  assert.equal(again.scheduledAppointment, null);
  assert.equal(again.summary, '整理：歸納偏好 0 則、清理記憶 0 則');
  const late = loopWithTaste({ now: () => at(27, 20, 30) });
  const lateOrganized = late.organize({ at: at(27, 20, 30) });
  assert.equal(lateOrganized.scheduledAppointment, null);
  assert.equal(lateOrganized.summary, '整理：歸納偏好 0 則、清理記憶 0 則');
  // Wake plans survive a restart, so a skipped window stays skipped.
  const skipped = new LifeLoop({ now: () => at(28, 19, 20), wakePolicy: { skipChance: 1 } });
  assert.equal(skipped.wake({ at: at(28, 19, 20), random: () => 0.1 }).reason, 'skipped-window');
  const restoredSkip = new LifeLoop({ now: () => at(28, 19, 20), wakePolicy: { skipChance: 1 } });
  restoredSkip.restore(JSON.parse(JSON.stringify(skipped.snapshot())));
  assert.equal(restoredSkip.wake({ at: at(28, 20, 30), random: () => 0 }).reason, 'skipped-window');
  const planned = new LifeLoop({ now: () => at(27, 10, 15), random: () => 0.5, wakePolicy: { skipChance: 0 } });
  const scheduled = planned.wake({ at: at(27, 10, 15), random: () => 0.5 });
  assert.equal(scheduled.reason, 'scheduled');
  const restoredPlan = new LifeLoop({ now: () => at(27, 10, 15), random: () => 0.5, wakePolicy: { skipChance: 0 } });
  restoredPlan.restore(JSON.parse(JSON.stringify(planned.snapshot())));
  const restoredScheduled = restoredPlan.wake({ at: at(27, 10, 16), random: () => 0.5 });
  assert.equal(restoredScheduled.reason, 'scheduled');
  assert.equal(restoredScheduled.wakeAt, scheduled.wakeAt);
});
test('V7: LifeLoop accepts adjustable policies and exposes their effective values', () => {
  const loop = new LifeLoop({
    now: () => at(27, 10),
    random: () => 0.5,
    sharePolicy: { threshold: 80, recordThreshold: 20, topicCooldownMs: 1234 },
    writeLimits: { dailyPlatformPostLimit: 1, dailyTotalPostLimit: 2 },
    fetchLimits: { perPlatformPerWakeMax: 4 },
    appointmentPolicy: { maxPending: 2, minIntervalMs: 60000 },
    memoryPolicy: {
      types: {
        shortTerm: { maxRecall: 2, retentionDays: 3 },
        longTerm: { maxEntries: 5, maxRecall: 1 },
        diary: { maxRecall: 1, retentionDays: 10 },
      },
    },
    proactivePolicy: {
      quietHours: { start: '21:15', end: '06:45' }, dailyLimit: 2,
      minIntervalMs: 1000, cooldownMs: 2000, longSilenceMs: 3600000, ignoreAfterMs: 7200000,
    },
    wakePolicy: {
      windows: [{ start: '08:00', end: '09:00' }], skipChance: 0.1,
      maxWakesPerWindow: 2, maxWakesPerDay: 4, avoidTopOfHourMinutes: 5,
    },
  });
  const policy = loop.policy;
  assert.equal(policy.share.threshold, 80);
  assert.equal(policy.share.recordThreshold, 20);
  assert.equal(policy.share.topicCooldownMs, 1234);
  assert.equal(policy.wake.windows.length, 1);
  assert.equal(policy.wake.windows[0].start, '08:00');
  assert.equal(policy.wake.skipChance, 0.1);
  assert.equal(policy.wake.maxWakesPerWindow, 2);
  assert.equal(policy.wake.maxWakesPerDay, 4);
  assert.equal(policy.wake.avoidTopOfHourMinutes, 5);
  assert.deepEqual(policy.wake.wakeActions, ['browse', 'organize']);
  assert.equal(policy.writes.dailyPlatformPostLimit, 1);
  assert.equal(policy.writes.dailyTotalPostLimit, 2);
  assert.equal(policy.fetch.perPlatformPerWakeMax, 4);
  assert.equal(policy.appointments.maxPending, 2);
  assert.equal(policy.appointments.minIntervalMs, 60000);
  assert.equal(policy.memory.types.shortTerm.maxRecall, 2);
  assert.equal(policy.memory.types.shortTerm.retentionDays, 3);
  assert.equal(policy.memory.types.longTerm.maxEntries, 5);
  assert.equal(policy.memory.types.longTerm.maxRecall, 1);
  assert.equal(policy.memory.types.diary.maxRecall, 1);
  assert.equal(policy.memory.types.diary.retentionDays, 10);
  assert.equal(policy.proactive.quietHours.start, '21:15');
  assert.equal(policy.proactive.quietHours.end, '06:45');
  assert.equal(policy.proactive.dailyLimit, 2);
  assert.equal(policy.proactive.minIntervalMs, 1000);
  assert.equal(policy.proactive.cooldownMs, 2000);
  assert.equal(policy.proactive.longSilenceMs, 3600000);
  assert.equal(policy.proactive.ignoreAfterMs, 7200000);
  const limitedLoop = new LifeLoop({
    now: () => at(27, 10, 30),
    random: () => 0.5,
    taste: new TasteProfile({ likedKeywords: ['piano'], likedAccounts: ['goodchannel'] }),
    sharePolicy: { threshold: 60, recordThreshold: 30, topicCooldownMs: 0 },
    writeLimits: { dailyPlatformPostLimit: 1, dailyTotalPostLimit: 2 },
  });
  const first = limitedLoop.decideContent(youtubeItem({ id: 'limit-1', title: 'Piano one' }), {
    at: at(27, 10, 30), postIntent: true,
  });
  assert.equal(first.action, 'post');
  const second = limitedLoop.decideContent(youtubeItem({ id: 'limit-2', title: 'Piano two' }), {
    at: at(27, 10, 31), postIntent: true,
  });
  assert.equal(second.action, 'share');
  assert.equal(second.postBlocked, 'daily-platform-post-limit');
  assert.throws(() => new LifeLoop({ sharePolicy: { threshold: 40, recordThreshold: 50 } }),
    /recordThreshold must not exceed threshold/);
  assert.throws(() => new LifeLoop({ memoryPolicy: { types: { shortTerm: { maxRecall: 0 } } } }),
    /maxRecall/);
  assert.throws(() => new LifeLoop({ writeLimits: { dailyTotalPostLimit: 101 } }),
    /dailyTotalPostLimit/);
  assert.throws(() => new LifeLoop({ proactivePolicy: { dailyLimit: 0 } }), /dailyLimit/);
  assert.throws(() => new LifeLoop({ appointmentPolicy: { maxPending: 0 } }), /maxPending/);
  assert.throws(() => new LifeLoop({ fetchLimits: { perPlatformPerWakeMax: 0 } }),
    /perPlatformPerWakeMax/);
  assert.throws(() => new LifeLoop({ wakePolicy: { maxWakesPerWindow: 0 } }), /maxWakesPerWindow/);
});
test('N4 limited-reason wording reports comment read failures without inventing comments', () => {
  const loop = loopWithTaste();
  const both = loop.decideContent(youtubeItem({
    id: 'yt-n4-both',
    captionsObtained: false,
    limitedReason: 'captions-unavailable;comments-read-failed',
  }), { at: at(27, 10, 20) });
  assert.equal(both.action, 'share');
  assert.match(both.whyShare, /字幕未取得、留言讀取失敗，只依標題與簡介判斷/);
  assert.match(both.notice, /字幕未取得、留言讀取失敗/);
  assert.doesNotMatch(both.whyShare, /留言判斷/);
  const commentsOnly = loopWithTaste().decideContent(youtubeItem({
    id: 'yt-n4-comments',
    title: 'Piano comments failed',
    limitedReason: 'comments-read-failed',
  }), { at: at(27, 10, 21) });
  assert.equal(commentsOnly.action, 'share');
  assert.match(commentsOnly.whyShare, /留言讀取失敗，未取得留言；不臆測留言內容/);
  assert.match(commentsOnly.notice, /留言讀取失敗/);
});
test('N7 wake log and wake plans older than 14 local days are pruned on restore, wake, and snapshot', () => {
  let current = at(26, 10);
  const loop = loopWithTaste({ now: () => current });
  const state = loop.snapshot();
  state.wakeLog = {
    '2026-12-01': { total: 2, windows: { '2026-12-01@09:00': 1 } },
    '2026-12-13': { total: 1, windows: {} },
    '2026-12-26': { total: 1, windows: {} },
  };
  state.wakePlans = {
    '2026-12-01@09:00': { skipped: false, wakeAt: null },
    '2026-12-13@09:00': { skipped: false, wakeAt: null },
    '2026-12-26@09:00': { skipped: false, wakeAt: null },
  };
  loop.restore(state);
  const restored = loop.snapshot();
  assert.deepEqual(Object.keys(restored.wakeLog).sort(), ['2026-12-13', '2026-12-26']);
  assert.deepEqual(Object.keys(restored.wakePlans).sort(), ['2026-12-13@09:00', '2026-12-26@09:00']);
  current = at(27, 10);
  loop.wake({ at: at(27, 10, 30), random: () => 0.5 });
  const afterWake = loop.snapshot();
  assert.deepEqual(Object.keys(afterWake.wakeLog).sort(), ['2026-12-26']);
  assert.deepEqual(Object.keys(afterWake.wakePlans).sort(), ['2026-12-26@09:00', '2026-12-27@09:00']);
  current = at(28, 10);
  assert.deepEqual(Object.keys(loop.snapshot().wakeLog).sort(), ['2026-12-26']);
  current = new Date(2027, 0, 9, 10);
  const afterSnapshot = loop.snapshot();
  assert.ok(!('2026-12-26' in afterSnapshot.wakeLog));
  assert.ok(!('2026-12-26@09:00' in afterSnapshot.wakePlans));
});

test('timezone-aware quiet hours apply to proactive contact but never block replies', () => {
  const instant = new Date('2026-01-01T15:00:00.000Z'); // 23:00 in Asia/Taipei, 15:00 UTC
  const taipei = new ProactivePolicy({
    now: () => instant,
    timezone: 'Asia/Taipei',
    policy: { quietHours: { start: '23:00', end: '08:00' } },
  });
  assert.equal(taipei.policy.timezone, 'Asia/Taipei');
  assert.equal(taipei.evaluate({ trigger: 'wake-check-in', at: instant }).reason, 'quiet-hours');
  assert.equal(
    taipei.evaluate({ trigger: 'wake-check-in', at: instant, isReply: true }).reason,
    'reply-always-allowed',
  );
  assert.equal(taipei.evaluate({ trigger: 'wake-check-in', at: new Date('2026-01-01T16:30:00.000Z') }).reason,
    'quiet-hours'); // 00:30 Taipei, across midnight
  assert.equal(taipei.evaluate({ trigger: 'wake-check-in', at: new Date('2026-01-01T23:30:00.000Z') }).reason,
    'quiet-hours'); // 07:30 Taipei
  assert.equal(taipei.evaluate({ trigger: 'wake-check-in', at: new Date('2026-01-02T00:00:00.000Z') }).allowed,
    true); // 08:00 Taipei, range end is exclusive
  const utc = new ProactivePolicy({ now: () => instant, timezone: 'UTC' });
  assert.equal(utc.evaluate({ trigger: 'wake-check-in', at: instant }).allowed, true);
});

test('schedule windows, life loop policy, and day keys follow the selected timezone', () => {
  const schedule = new LifeSchedule({
    windows: [{ start: '09:00', end: '11:30' }],
    skipChance: 0,
    timezone: 'Asia/Taipei',
  });
  assert.equal(schedule.timezone, 'Asia/Taipei');
  const picked = schedule.pickWakeTime(new Date('2026-01-01T01:00:00.000Z'), () => 0);
  const pickedParts = getZonedParts(picked, 'Asia/Taipei');
  assert.equal(pickedParts.hour, 9);
  assert.equal(pickedParts.minute, 10);
  assert.equal(
    schedule.evaluateWake(new Date('2026-01-01T01:30:00.000Z'), { random: () => 0.5 }).wake,
    true, // 09:30 Taipei
  );
  assert.equal(
    schedule.evaluateWake(new Date('2026-01-01T09:30:00.000Z'), { random: () => 0.5 }).reason,
    'outside-window', // 17:30 Taipei
  );
  const instant = new Date('2026-01-01T15:00:00.000Z');
  const loop = new LifeLoop({
    now: () => instant,
    timezone: 'Asia/Taipei',
    proactivePolicy: { quietHours: { start: '22:30', end: '07:30' } },
  });
  assert.equal(loop.timezone, 'Asia/Taipei');
  assert.equal(loop.policy.timezone, 'Asia/Taipei');
  assert.equal(loop.policy.wake.timezone, 'Asia/Taipei');
  assert.deepEqual(loop.policy.proactive.quietHours, { start: '22:30', end: '07:30' });
  assert.equal(loop.proactiveContact({ trigger: 'wake-check-in', at: instant }).reason, 'quiet-hours');
  assert.equal(loop.proactiveContact({ trigger: 'wake-check-in', at: instant, isReply: true }).allowed, true);
  const utcLoop = new LifeLoop({ now: () => instant, timezone: 'UTC' });
  assert.equal(utcLoop.proactiveContact({ trigger: 'wake-check-in', at: instant }).allowed, true);
  assert.equal(loop.todayFootprint(new Date('2026-01-01T16:30:00.000Z')).date, '2026-01-02');
  assert.equal(utcLoop.todayFootprint(new Date('2026-01-01T16:30:00.000Z')).date, '2026-01-01');
});

test('deep-night priority clips overlapping wake windows and cancels fully covered windows', () => {
  const clipped = new LifeSchedule({
    quietHours: { start: '21:00', end: '09:00' },
    avoidTopOfHourMinutes: 0,
    skipChance: 0,
  });
  assert.deepEqual(clipped.quietHours, { start: '21:00', end: '09:00' });
  const earlyEvening = clipped.pickWakeTime(at(27, 19, 0), () => 0);
  assert.equal(earlyEvening.getHours(), 19);
  assert.equal(earlyEvening.getMinutes(), 0);
  const lateEvening = clipped.pickWakeTime(at(27, 20, 50), () => 0.999999);
  assert.equal(lateEvening.getHours(), 20);
  assert.equal(lateEvening.getMinutes(), 59);
  assert.notEqual(clipped.windowKey(at(27, 20, 59)), null);
  assert.equal(clipped.windowKey(at(27, 21, 0)), null);
  assert.equal(clipped.evaluateWake(at(27, 20, 59), { random: () => 0.5 }).wake, true);
  const quiet = clipped.evaluateWake(at(27, 21, 5), { random: () => 0.5 });
  assert.equal(quiet.wake, false);
  assert.equal(quiet.reason, 'quiet-hours');
  assert.equal(quiet.windowKey, null);
  assert.equal(clipped.evaluateWake(at(27, 22, 5), { random: () => 0.5 }).reason, 'outside-window');

  const covered = new LifeSchedule({
    windows: [{ start: '09:00', end: '11:30' }],
    quietHours: { start: '08:00', end: '12:00' },
    skipChance: 0,
  });
  assert.equal(covered.pickWakeTime(at(27, 9, 0), () => 0), null);
  assert.equal(covered.windowKey(at(27, 9, 30)), null);
  const blocked = covered.evaluateWake(at(27, 9, 30), { random: () => 0.5 });
  assert.equal(blocked.wake, false);
  assert.equal(blocked.reason, 'quiet-hours');
  assert.equal(covered.evaluateWake(at(27, 12, 5), { random: () => 0.5 }).reason, 'outside-window');

  const unaffected = new LifeSchedule({
    quietHours: { start: '23:00', end: '07:00' },
    skipChance: 0,
  });
  const morning = unaffected.pickWakeTime(at(27, 9, 0), () => 0);
  assert.equal(morning.getHours(), 9);
  assert.equal(morning.getMinutes(), 10);
  const evening = unaffected.pickWakeTime(at(27, 19, 0), () => 0);
  assert.equal(evening.getHours(), 19);
  assert.equal(evening.getMinutes(), 10);
  assert.equal(unaffected.evaluateWake(at(27, 10, 15), { random: () => 0.5 }).wake, true);
  assert.equal(unaffected.evaluateWake(at(27, 23, 5), { random: () => 0.5 }).reason, 'outside-window');

  const split = new LifeSchedule({
    quietHours: { start: '09:30', end: '11:00' },
    skipChance: 0,
  });
  const firstPart = split.pickWakeTime(at(27, 9, 0), () => 0);
  assert.equal(firstPart.getHours(), 9);
  assert.equal(firstPart.getMinutes(), 10);
  const lastPart = split.pickWakeTime(at(27, 9, 0), () => 0.999999);
  assert.equal(lastPart.getHours(), 11);
  assert.equal(lastPart.getMinutes(), 29);
  assert.equal(split.evaluateWake(at(27, 9, 45), { random: () => 0.5 }).reason, 'quiet-hours');
  assert.equal(split.evaluateWake(at(27, 11, 15), { random: () => 0.5 }).wake, true);

  const overnight = new LifeSchedule({
    windows: [{ start: '23:00', end: '01:00' }],
    quietHours: { start: '22:30', end: '07:30' },
    skipChance: 0,
  });
  assert.equal(overnight.pickWakeTime(at(27, 23, 0), () => 0), null);
  assert.equal(overnight.evaluateWake(at(27, 23, 30), { random: () => 0.5 }).reason, 'quiet-hours');
});

test('LifeLoop applies deep-night priority to its schedule and never catches up after quiet hours', () => {
  const defaultLoop = new LifeLoop({ now: () => at(27, 10, 15), random: () => 0.5 });
  assert.deepEqual(defaultLoop.schedule.quietHours, PROACTIVE_DEFAULTS.quietHours);
  assert.deepEqual(defaultLoop.policy.wake.quietHours, PROACTIVE_DEFAULTS.quietHours);

  const covered = new LifeLoop({
    now: () => at(27, 9, 30),
    random: () => 0.5,
    proactivePolicy: { quietHours: { start: '08:00', end: '12:00' } },
    wakePolicy: { skipChance: 0 },
  });
  const blocked = covered.wake({ at: at(27, 9, 30), random: () => 0.5 });
  assert.equal(blocked.woke, false);
  assert.equal(blocked.reason, 'quiet-hours');
  assert.equal(blocked.windowKey, null);
  const afterQuiet = covered.wake({ at: at(27, 12, 5), random: () => 0.5 });
  assert.equal(afterQuiet.woke, false);
  assert.equal(afterQuiet.reason, 'outside-window');

  const clipped = new LifeLoop({
    now: () => at(27, 20, 45),
    random: () => 0,
    proactivePolicy: { quietHours: { start: '21:00', end: '09:00' } },
    wakePolicy: { skipChance: 0 },
  });
  const beforeQuiet = clipped.wake({ at: at(27, 20, 45), random: () => 0 });
  assert.equal(beforeQuiet.woke, true);
  const duringQuiet = clipped.wake({ at: at(27, 21, 5), random: () => 0 });
  assert.equal(duringQuiet.woke, false);
  assert.equal(duringQuiet.reason, 'quiet-hours');

  const externalSchedule = new LifeSchedule({
    windows: [{ start: '09:00', end: '11:30' }],
    skipChance: 0,
    quietHours: null,
  });
  const rebuilt = new LifeLoop({
    schedule: externalSchedule,
    proactivePolicy: { quietHours: { start: '08:00', end: '12:00' } },
  });
  assert.deepEqual(rebuilt.schedule.quietHours, { start: '08:00', end: '12:00' });
  assert.equal(rebuilt.schedule.evaluateWake(at(27, 9, 30), { random: () => 0.5 }).reason, 'quiet-hours');
});

test('quiet hours reschedule an interrupted wake plan and never wake immediately after they end', () => {
  const loop = new LifeLoop({
    now: () => at(27, 19, 0),
    random: () => 30.5 / 135,
    proactivePolicy: { quietHours: { start: '19:45', end: '20:30' } },
    wakePolicy: {
      windows: [{ start: '19:00', end: '22:00' }],
      skipChance: 0,
      avoidTopOfHourMinutes: 0,
    },
  });
  const scheduled = loop.wake({ at: at(27, 19, 0), random: () => 30.5 / 135 });
  assert.equal(scheduled.reason, 'scheduled');
  assert.equal(new Date(scheduled.wakeAt).getHours(), 19);
  assert.equal(new Date(scheduled.wakeAt).getMinutes(), 30);

  const duringQuiet = loop.wake({ at: at(27, 19, 50), random: () => 0 });
  assert.equal(duringQuiet.woke, false);
  assert.equal(duringQuiet.reason, 'quiet-hours');

  // Quiet hours end at 20:30: do not wake immediately, but reschedule a
  // future time inside the remaining window. 20:32–21:59 has 88 allowed
  // minutes, so index 13 picks 20:45.
  const afterQuiet = loop.wake({ at: at(27, 20, 31), random: () => 13.5 / 88 });
  assert.equal(afterQuiet.woke, false);
  assert.equal(afterQuiet.reason, 'scheduled');
  assert.equal(new Date(afterQuiet.wakeAt).getHours(), 20);
  assert.equal(new Date(afterQuiet.wakeAt).getMinutes(), 45);
  assert.equal(loop.wake({ at: at(27, 20, 32), random: () => 0 }).woke, false);
  const laterWake = loop.wake({ at: at(27, 20, 45), random: () => 0 });
  assert.equal(laterWake.woke, true);
  assert.equal(laterWake.reason, 'wake');

  // A plan scheduled after quiet hours ends stays scheduled.
  const future = new LifeLoop({
    now: () => at(27, 19, 0),
    random: () => 60.5 / 135,
    proactivePolicy: { quietHours: { start: '19:45', end: '20:30' } },
    wakePolicy: {
      windows: [{ start: '19:00', end: '22:00' }],
      skipChance: 0,
      avoidTopOfHourMinutes: 0,
    },
  });
  const plannedAfterQuiet = future.wake({ at: at(27, 19, 0), random: () => 60.5 / 135 });
  assert.equal(plannedAfterQuiet.reason, 'scheduled');
  assert.equal(new Date(plannedAfterQuiet.wakeAt).getHours(), 20);
  assert.equal(new Date(plannedAfterQuiet.wakeAt).getMinutes(), 45);
  const futureDuringQuiet = future.wake({ at: at(27, 19, 50), random: () => 0 });
  assert.equal(futureDuringQuiet.reason, 'quiet-hours');
  const futureAfterQuiet = future.wake({ at: at(27, 20, 31), random: () => 0 });
  assert.equal(futureAfterQuiet.woke, false);
  assert.equal(futureAfterQuiet.reason, 'scheduled');
  assert.equal(futureAfterQuiet.wakeAt, plannedAfterQuiet.wakeAt);

  // If no usable time remains in the window, the interrupted plan is skipped.
  const late = new LifeLoop({
    now: () => at(27, 19, 0),
    random: () => 30.5 / 47,
    proactivePolicy: { quietHours: { start: '19:45', end: '20:30' } },
    wakePolicy: {
      windows: [{ start: '19:00', end: '20:32' }],
      skipChance: 0,
      avoidTopOfHourMinutes: 0,
    },
  });
  const lateScheduled = late.wake({ at: at(27, 19, 0), random: () => 30.5 / 47 });
  assert.equal(lateScheduled.reason, 'scheduled');
  assert.equal(new Date(lateScheduled.wakeAt).getHours(), 19);
  assert.equal(new Date(lateScheduled.wakeAt).getMinutes(), 30);
  assert.equal(late.wake({ at: at(27, 19, 50), random: () => 0 }).reason, 'quiet-hours');
  const noTimeLeft = late.wake({ at: at(27, 20, 31), random: () => 0 });
  assert.equal(noTimeLeft.woke, false);
  assert.equal(noTimeLeft.reason, 'skipped-window');
});

test('quiet hours without an existing plan still roll skipChance and honor wake caps', () => {
  const options = {
    now: () => at(27, 19, 0),
    proactivePolicy: { quietHours: { start: '19:00', end: '20:30' } },
    wakePolicy: {
      windows: [{ start: '19:00', end: '22:00' }],
      skipChance: 0.2,
      avoidTopOfHourMinutes: 0,
    },
  };

  const skipped = new LifeLoop({ ...options, random: () => 0.1 });
  assert.equal(skipped.wake({ at: at(27, 19, 10), random: () => 0.1 }).reason, 'quiet-hours');
  const skipAtQuietEnd = skipped.wake({ at: at(27, 20, 31), random: () => 0.1 });
  assert.equal(skipAtQuietEnd.woke, false);
  assert.equal(skipAtQuietEnd.reason, 'skipped-window');
  assert.equal(skipped.wake({ at: at(27, 20, 45), random: () => 0.9 }).reason, 'skipped-window');

  const scheduled = new LifeLoop({ ...options, random: () => 0.9 });
  assert.equal(scheduled.wake({ at: at(27, 19, 10), random: () => 0.9 }).reason, 'quiet-hours');
  const planned = scheduled.wake({ at: at(27, 20, 31), random: () => 0.9 });
  assert.equal(planned.woke, false);
  assert.equal(planned.reason, 'scheduled');
  assert.ok(new Date(planned.wakeAt).getTime() > at(27, 20, 31).getTime());
  const woke = scheduled.wake({ at: new Date(planned.wakeAt), random: () => 0.9 });
  assert.equal(woke.woke, true);
  assert.equal(woke.reason, 'wake');

  const capped = new LifeLoop({
    now: () => at(27, 19, 0),
    random: () => 30.5 / 135,
    proactivePolicy: { quietHours: { start: '19:45', end: '20:30' } },
    wakePolicy: {
      windows: [{ start: '19:00', end: '22:00' }],
      skipChance: 0,
      avoidTopOfHourMinutes: 0,
    },
  });
  const first = capped.wake({ at: at(27, 19, 0), random: () => 30.5 / 135 });
  assert.equal(first.reason, 'scheduled');
  assert.equal(new Date(first.wakeAt).getHours(), 19);
  assert.equal(new Date(first.wakeAt).getMinutes(), 30);
  const wokeOnce = capped.wake({ at: at(27, 19, 30), random: () => 0 });
  assert.equal(wokeOnce.woke, true);
  assert.equal(capped.wake({ at: at(27, 19, 50), random: () => 0 }).reason, 'quiet-hours');
  const capAtQuietEnd = capped.wake({ at: at(27, 20, 31), random: () => 0 });
  assert.equal(capAtQuietEnd.woke, false);
  assert.equal(capAtQuietEnd.reason, 'skipped-window');
  assert.equal(capAtQuietEnd.wakeAt, undefined);
});

test('cross-midnight wake windows count against the same window key across calendar days', () => {
  const options = {
    now: () => at(15, 23, 15),
    random: () => 0,
    proactivePolicy: { quietHours: { start: '23:30', end: '00:30' } },
    wakePolicy: {
      windows: [{ start: '23:00', end: '01:00' }],
      skipChance: 0,
      maxWakesPerWindow: 1,
      maxWakesPerDay: 2,
      avoidTopOfHourMinutes: 0,
    },
  };
  const loop = new LifeLoop(options);
  const first = loop.wake({ at: at(15, 23, 15), random: () => 0 });
  assert.equal(first.woke, true);
  assert.equal(first.windowKey, '2026-12-15@23:00');
  assert.equal(loop.wake({ at: at(15, 23, 45), random: () => 0 }).reason, 'quiet-hours');

  // The cap is already reached, so rescheduling after quiet hours skips the
  // window instead of scheduling another wake for the same window key.
  const afterQuiet = loop.wake({ at: at(16, 0, 30), random: () => 0 });
  assert.equal(afterQuiet.woke, false);
  assert.equal(afterQuiet.reason, 'skipped-window');
  assert.equal(afterQuiet.wakeAt, undefined);
  const later = loop.wake({ at: at(16, 0, 31), random: () => 0 });
  assert.equal(later.woke, false);
  assert.equal(later.reason, 'skipped-window');

  const state = loop.snapshot();
  assert.equal(state.wakeLog['2026-12-15'].total, 1);
  assert.equal(state.wakeLog['2026-12-15'].windows['2026-12-15@23:00'], 1);
  assert.equal(state.wakeLog['2026-12-16']?.windows?.['2026-12-15@23:00'] ?? 0, 0);

  // Evaluating the same window at 00:31 with its cross-midnight count still
  // hits the per-window limit.
  const restored = new LifeLoop(options);
  state.wakePlans['2026-12-15@23:00'] = {
    skipped: false, wakeAt: at(16, 0, 31).toISOString(), reschedule: false,
  };
  restored.restore(state);
  const limited = restored.wake({ at: at(16, 0, 31), random: () => 0 });
  assert.equal(limited.woke, false);
  assert.equal(limited.reason, 'window-limit');
  assert.equal(restored.snapshot().wakeLog['2026-12-15'].windows['2026-12-15@23:00'], 1);
});

test('cross-midnight window counts accumulate while daily limits still reset by calendar day', () => {
  const loop = new LifeLoop({
    now: () => at(15, 23, 15),
    random: () => 0,
    proactivePolicy: { quietHours: { start: '08:00', end: '09:00' } },
    wakePolicy: {
      windows: [{ start: '23:00', end: '01:00' }],
      skipChance: 0,
      maxWakesPerWindow: 2,
      maxWakesPerDay: 1,
      avoidTopOfHourMinutes: 0,
    },
  });
  assert.equal(loop.wake({ at: at(15, 23, 15), random: () => 0 }).woke, true);
  // A new calendar day has a fresh daily allowance, while the window count
  // continues from the previous day's bucket.
  assert.equal(loop.wake({ at: at(16, 0, 31), random: () => 0 }).woke, true);
  const state = loop.snapshot();
  assert.equal(state.wakeLog['2026-12-15'].total, 1);
  assert.equal(state.wakeLog['2026-12-16'].total, 1);
  assert.equal(state.wakeLog['2026-12-15'].windows['2026-12-15@23:00'], 2);
  assert.equal(state.wakeLog['2026-12-16'].windows['2026-12-15@23:00'], undefined);
  const third = loop.wake({ at: at(16, 0, 32), random: () => 0 });
  assert.equal(third.woke, false);
  assert.equal(third.reason, 'window-limit');
});


test('taste weights are documented defaults, adjustable, validated, and exposed by the loop', () => {
  assert.deepEqual(TASTE_POLICY, {
    baseScore: 30,
    likedKeywordBonus: 15,
    likedKeywordMaxMatches: 3,
    likedAccountBonus: 20,
    topicScoreStep: 10,
    topicScoreMin: -25,
    topicScoreMax: 25,
    shareDesireBonusMax: 15,
    moodBonusMax: 5,
    freshnessBonusMax: 10,
    freshnessHalfLifeDays: 3,
    responseMoodDelta: { like: 0.2, dislike: -0.2, ignore: -0.05 },
    responseTopicDelta: { like: 1, dislike: -1, ignore: -0.2 },
  });
  assert.equal(new TasteProfile().policy, TASTE_POLICY);
  // A partial override keeps the other defaults.
  const partial = new TasteProfile({ policy: { baseScore: 50 } });
  assert.equal(partial.policy.baseScore, 50);
  assert.equal(partial.policy.likedKeywordBonus, TASTE_POLICY.likedKeywordBonus);
  assert.deepEqual(partial.policy.responseMoodDelta, TASTE_POLICY.responseMoodDelta);

  const custom = {
    baseScore: 10,
    likedKeywordBonus: 5,
    likedKeywordMaxMatches: 1,
    likedAccountBonus: 2,
    topicScoreStep: 2,
    topicScoreMin: -5,
    topicScoreMax: 5,
    shareDesireBonusMax: 8,
    moodBonusMax: 3,
    freshnessBonusMax: 4,
    freshnessHalfLifeDays: 2,
    responseMoodDelta: { like: 0.4, dislike: -0.3, ignore: 0 },
    responseTopicDelta: { like: 2, dislike: -2, ignore: 0 },
  };
  const profile = new TasteProfile({
    likedKeywords: ['piano', 'music'],
    likedAccounts: ['goodchannel'],
    topicScores: { piano: 2, music: 1 },
    policy: custom,
  });
  const item = youtubeItem({ title: 'Piano music today', account: 'GoodChannel' });
  // 10 base + one keyword match (maxMatches 1 => 5) + account 2 + clamped topics (3 * 2 = 6 => 5).
  const scored = profile.scoreItem(item);
  assert.equal(scored.filtered, false);
  assert.equal(scored.score, 22);
  assert.equal(scored.score, 10 + 5 + 2 + 5);
  const liked = profile.recordResponse({ response: 'like', item });
  assert.equal(liked.moodDelta, 0.4);
  assert.equal(liked.topicDelta, 2);
  assert.equal(profile.topicScores.piano, 4);
  const ignored = profile.recordResponse({ response: 'ignore', item });
  assert.equal(ignored.moodDelta, 0);
  assert.equal(ignored.topicDelta, 0);

  // The loop applies the policy to its taste profile and reports it.
  const loop = new LifeLoop({
    now: () => at(27, 10),
    tastePolicy: custom,
    sharePolicy: { threshold: 60, recordThreshold: 30, topicCooldownMs: 0 },
  });
  assert.equal(loop.tastePolicy.baseScore, 10);
  assert.equal(loop.policy.taste.shareDesireBonusMax, 8);
  assert.equal(loop.taste.policy.baseScore, 10);
  // With no liked config, the item is not filtered; 10 + topic none = 10.
  assert.equal(loop.taste.scoreItem(item).filtered, false);
  assert.equal(loop.taste.scoreItem(item).score, 10);

  // An external profile adopts an explicit loop override, not a silent mismatch.
  const external = new TasteProfile({ likedKeywords: ['piano'] });
  const withExternal = new LifeLoop({
    now: () => at(27, 10),
    taste: external,
    tastePolicy: { baseScore: 42 },
  });
  assert.equal(external.policy.baseScore, 42);
  assert.equal(withExternal.policy.taste.baseScore, 42);
  const inherited = new LifeLoop({
    now: () => at(27, 10),
    taste: new TasteProfile({ policy: { baseScore: 44 } }),
  });
  assert.equal(inherited.tastePolicy.baseScore, 44);

  for (const bad of [
    { unknownKey: 1 },
    { baseScore: -1 },
    { likedKeywordMaxMatches: 1.5 },
    { topicScoreMin: 5, topicScoreMax: 4 },
    { freshnessHalfLifeDays: 0 },
    { responseMoodDelta: { like: 2 } },
    { responseTopicDelta: { maybe: 1 } },
  ]) {
    assert.throws(() => new TasteProfile({ policy: bad }), /taste policy/);
    assert.throws(() => new LifeLoop({ now: () => at(27, 10), tastePolicy: bad }), /taste policy/);
  }
});
