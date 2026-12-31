import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalCompanionHost, startLocalHost } from '../src/local-host.mjs';
import { LifeMemory } from '../src/life.mjs';
import { StateStore } from '../src/state.mjs';
import {
  DREAM_POLICY, NICKNAME_POLICY, REPLY_REVIEW_POLICY, STICKER_POLICY,
  buildDreamSummary, emotionLabel, normalizeEmotionTag, parseNicknameCommand,
  parseStickerFileName, stickerSafetyText,
} from '../src/expression.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;

function response(body, status = 200) {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => (name.toLowerCase() === 'content-length' ? String(Buffer.byteLength(text)) : null) },
    async text() { return text; },
    async json() { return body; },
    async cancel() {},
  };
}

function localOk(text) {
  return response({ choices: [{ message: { content: text } }] });
}

function failure(status = 429) {
  return response({ error: 'quota exceeded' }, status);
}

function makeHost(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ucp-expression-'));
  mkdirSync(join(dir, 'local-records'));
  writeFileSync(join(dir, 'local-records', 'records.txt'), '');
  const envPath = join(dir, '.env');
  const personaPath = join(dir, 'persona.json');
  const host = new LocalCompanionHost({
    root: dir,
    stateDir: join(dir, 'state'),
    envPath,
    personaPath,
    examplePersonaPath: join(dir, 'missing-example.json'),
    fetchImpl: options.fetchImpl ?? (async () => localOk('我在這裡。')),
    now: options.now ?? (() => new Date('2026-01-01T12:00:00.000Z')),
    random: options.random ?? (() => 0.5),
    timezone: options.timezone ?? 'UTC',
    proactiveIntervalMs: 0,
    requestChance: options.requestChance ?? 0,
  });
  t.after(() => {
    try { host.close(); } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  return { host, dir, envPath, personaPath };
}

test('expression policies parse fixed nickname phrases and sticker emotion labels', () => {
  for (const [phrase, expected] of [
    ['叫我阿寶', '阿寶'],
    ['你可以叫我小葵', '小葵'],
    ['我的稱呼是「女兒」', '女兒'],
    ['稱呼我為小幫手', '小幫手'],
  ]) {
    assert.deepEqual(parseNicknameCommand(phrase), { value: expected });
  }
  assert.equal(parseNicknameCommand('我叫阿寶'), null);
  assert.equal(parseNicknameCommand('叫我' + '長'.repeat(NICKNAME_POLICY.maxLength + 1)), null);
  assert.equal(NICKNAME_POLICY.reviewIntervalDays, 30);
  assert.equal(normalizeEmotionTag('開心'), 'happy');
  assert.equal(normalizeEmotionTag('HAPPY'), 'happy');
  assert.equal(normalizeEmotionTag('未知'), null);
  assert.equal(emotionLabel('sad'), '難過');
  assert.equal(STICKER_POLICY.defaultEmotion, 'neutral');
  assert.deepEqual(parseStickerFileName('happy_微笑.png'), {
    emotion: 'happy', name: '微笑', extension: '.png',
  });
  assert.deepEqual(parseStickerFileName('隨手畫.webp', 'love'), {
    emotion: 'love', name: '隨手畫', extension: '.webp',
  });
  assert.equal(stickerSafetyText({ name: '微笑', emotion: 'happy' }), '微笑 happy 開心');
  assert.equal(REPLY_REVIEW_POLICY.defaultEnabled, true);
});

test('memory decay weights, pinning, pruning, and recall ordering stay adjustable', () => {
  const now = new Date('2026-01-01T00:00:00.000Z');
  assert.throws(() => new LifeMemory({ policy: { decay: { halfLifeDays: 0 } } }), /halfLifeDays/);
  assert.throws(() => new LifeMemory({ policy: { decay: { minWeight: 2 } } }), /minWeight/);
  assert.throws(() => new LifeMemory({ policy: { decay: { unknown: 1 } } }), /unknown memory decay key/);
  const memory = new LifeMemory({
    now: () => now,
    policy: {
      types: { longTerm: { maxEntries: 2 } },
      decay: { halfLifeDays: 30, minWeight: 0.05, pinWeight: 1 },
    },
  });
  const old = memory.add({
    type: 'longTerm', text: '舊偏好',
    source: { platform: 'local', id: 'pref-old', observedAt: new Date(now.getTime() - 60 * DAY_MS) },
    at: new Date(now.getTime() - 60 * DAY_MS),
  });
  const recent = memory.add({
    type: 'longTerm', text: '新偏好',
    source: { platform: 'local', id: 'pref-new', observedAt: now },
    at: now,
  });
  assert.ok(Math.abs(memory.decayWeight(old, now) - 0.25) < 1e-9);
  assert.equal(memory.decayWeight(recent, now), 1);
  memory.pin('longTerm', old.id);
  const pinnedOld = memory.list('longTerm', now).find((entry) => entry.id === old.id);
  assert.equal(pinnedOld.pinned, true);
  assert.equal(memory.decayWeight(pinnedOld, now), 1);
  const recalled = memory.recall({ types: ['longTerm'], at: now }).longTerm;
  assert.equal(recalled[0].text, '新偏好');
  assert.equal(recalled[1].pinned, true);

  // A pinned long-term entry survives the maxEntries trim.
  const third = memory.add({
    type: 'longTerm', text: '第三筆',
    source: { platform: 'local', id: 'pref-third', observedAt: now },
    at: now,
  });
  assert.equal(third.text, '第三筆');
  const texts = memory.list('longTerm', now).map((entry) => entry.text);
  assert.equal(texts.length, 2);
  assert.ok(texts.includes('舊偏好'));
  assert.ok(texts.includes('第三筆'));

  // A pinned short-term entry survives expiry pruning.
  const shortOld = memory.add({
    type: 'shortTerm', text: '釘選的舊事件',
    source: { platform: 'local', id: 'event-pinned', observedAt: new Date(now.getTime() - 40 * DAY_MS) },
    at: new Date(now.getTime() - 40 * DAY_MS),
  });
  memory.pin('shortTerm', shortOld.id);
  memory.add({
    type: 'shortTerm', text: '未釘選的舊事件',
    source: { platform: 'local', id: 'event-old', observedAt: new Date(now.getTime() - 40 * DAY_MS) },
    at: new Date(now.getTime() - 40 * DAY_MS),
  });
  memory.prune(now);
  const shortTexts = memory.list('shortTerm', now).map((entry) => entry.text);
  assert.deepEqual(shortTexts, ['釘選的舊事件']);
  assert.equal(memory.list('shortTerm', now)[0].pinned, true);
});

test('memory export JSON and Markdown round-trip keeps pinned entries, ids, and recall switches', () => {
  const now = new Date('2026-01-01T00:00:00.000Z');
  const policy = {
    types: { longTerm: { maxEntries: 5 } },
    decay: { halfLifeDays: 20, minWeight: 0.1, pinWeight: 1 },
  };
  const source = new LifeMemory({ now: () => now, policy });
  const pinned = source.add({
    type: 'longTerm', text: '喜歡熊貓',
    source: { platform: 'local', id: 'pref-panda', observedAt: now },
    at: now,
  });
  source.add({
    type: 'shortTerm', text: '今天散步',
    source: { platform: 'local', id: 'event-walk', observedAt: now },
    at: now,
  });
  source.pin('longTerm', pinned.id);
  source.setRecallEnabled('diary', false);
  const json = source.exportMemory({ format: 'json', at: now });
  const markdown = source.exportMemory({ format: 'markdown', at: now });
  assert.match(markdown, /# 記憶匯出/);
  assert.match(markdown, /已釘選/);
  assert.match(markdown, /```json/);
  for (const content of [json, markdown]) {
    const target = new LifeMemory({ now: () => now, policy });
    target.add({
      type: 'shortTerm', text: '會被覆蓋的舊資料',
      source: { platform: 'local', id: 'old', observedAt: now },
      at: now,
    });
    const result = target.importMemory(content, now);
    assert.equal(result.imported, 2);
    assert.deepEqual(target.snapshot(), source.snapshot());
    assert.equal(target.recallEnabled('diary'), false);
    assert.equal(target.list('longTerm', now)[0].pinned, true);
  }
});

test('host memory export/import round-trips into a separate instance without state bleed', async (t) => {
  const now = new Date('2026-01-01T12:00:00.000Z');
  const first = makeHost(t, { now: () => now }).host;
  const second = makeHost(t, { now: () => now }).host;
  await first.chat('我喜歡竹子', { now });
  const entry = first.snapshot().life.memoryEntries.shortTerm[0];
  assert.ok(entry);
  const total = Object.values(first.snapshot().life.memoryEntries)
    .reduce((count, list) => count + list.length, 0);
  first.pinMemory('shortTerm', entry.id, true);
  const markdown = first.exportMemory('markdown').content;
  assert.match(markdown, /# 記憶匯出/);
  const imported = second.importMemory(markdown);
  assert.equal(imported.imported, total);
  const copied = second.snapshot().life.memoryEntries.shortTerm;
  assert.equal(copied.length, first.snapshot().life.memoryEntries.shortTerm.length);
  assert.equal(copied.find((item) => item.id === entry.id).text, entry.text);
  assert.equal(copied.find((item) => item.id === entry.id).pinned, true);
  assert.equal(second.snapshot().messages.length, 0);
});

test('dream summary is local, dated, excludes errors and old entries, and calls no model', () => {
  const now = new Date('2026-01-01T12:00:00.000Z');
  const summary = buildDreamSummary({
    entries: [
      { at: '2025-12-31T03:00:00.000Z', date: '2025-12-31', text: '昨天看到貓' },
      { at: '2025-09-01T03:00:00.000Z', date: '2025-09-01', text: '太舊的日記' },
      { at: '2025-12-30T03:00:00.000Z', date: '2025-12-30', text: '錯誤紀錄', errorCategory: 'quota' },
    ],
    at: now,
    retentionDays: DREAM_POLICY.retentionDays,
  });
  assert.equal(summary.localOnly, true);
  assert.equal(summary.modelCalls, 0);
  assert.deepEqual(summary.sourceDates, ['2025-12-31']);
  assert.match(summary.text, /沒有呼叫模型/);
  assert.match(summary.text, /不是我真的經歷過的夢/);
  assert.match(summary.text, /來源日期：2025-12-31/);
  assert.match(summary.text, /昨天看到貓/);
  assert.doesNotMatch(summary.text, /太舊的日記|錯誤紀錄/);
  const limited = buildDreamSummary({
    entries: [
      { at: '2025-12-31T03:00:00.000Z', date: '2025-12-31', text: '第一筆很長的內容' },
      { at: '2025-12-30T03:00:00.000Z', date: '2025-12-30', text: '第二筆' },
    ],
    at: now,
    retentionDays: 90,
    maxSourceEntries: 1,
    maxSnippetChars: 6,
  });
  assert.equal(limited.sourceCount, 1);
  assert.deepEqual(limited.sourceDates, ['2025-12-31']);
  assert.match(limited.text, /第一筆很長…/);
  assert.doesNotMatch(limited.text, /第二筆/);
});

test('sleep builds a dream summary locally and wake shows it before the greeting', async (t) => {
  const now = new Date('2026-01-01T12:00:00.000Z');
  let fail = true;
  let modelCalls = 0;
  const { host } = makeHost(t, {
    now: () => now,
    fetchImpl: async () => {
      modelCalls += 1;
      return fail ? failure(429) : localOk('我醒了。');
    },
  });
  host.addNote({ text: '今天去公園', now: new Date('2025-08-01T00:00:00.000Z') });
  host.addNote({ text: '今天記下的隨筆', now });
  host.state.diary.push(
    { kind: 'life-diary', text: '昨天看到貓', at: '2025-12-31T03:00:00.000Z' },
    { kind: 'life-diary', text: '很久以前的日記', at: '2025-08-01T03:00:00.000Z' },
    { kind: 'life-diary', text: '錯誤日記', errorCategory: 'quota', at: '2025-12-30T03:00:00.000Z' },
  );
  assert.deepEqual(host.listNotes({ now }).map((note) => note.text), ['今天記下的隨筆']);

  const slept = await host.chat('哈囉', { now });
  assert.equal(slept.sleeping, true);
  assert.equal(modelCalls, 1);
  const dream = host.snapshot().dream;
  assert.ok(dream);
  assert.equal(dream.localOnly, true);
  assert.match(dream.text, /來源日期：2025-12-31、2026-01-01/);
  assert.match(dream.text, /昨天看到貓/);
  assert.match(dream.text, /今天記下的隨筆/);
  assert.doesNotMatch(dream.text, /很久以前的日記|錯誤日記/);
  assert.equal(modelCalls, 1, 'building the dream summary must not call the model');

  fail = false;
  const woke = await host.wake({ now: new Date(now.getTime() + 60_000) });
  assert.equal(woke.woke, true);
  assert.equal(modelCalls, 2);
  const messages = woke.state.messages;
  const dreamMessage = messages.find((message) => message.kind === 'dream-summary');
  assert.ok(dreamMessage);
  assert.match(dreamMessage.text, /不是我真的經歷過的夢/);
  assert.equal(messages.at(-1).kind, 'wake-greeting');
  assert.ok(messages.indexOf(dreamMessage) < messages.length - 1);
});

test('nickname chat uses fixed phrases without the model, reviews once after 30 days, and can be disabled', async (t) => {
  const start = new Date('2026-01-01T12:00:00.000Z');
  let current = start;
  let modelCalls = 0;
  const { host } = makeHost(t, {
    now: () => current,
    fetchImpl: async () => {
      modelCalls += 1;
      return localOk('嗯。');
    },
  });
  const set = await host.chat('你可以叫我小葵', { now: current });
  assert.equal(modelCalls, 0);
  assert.equal(set.state.settings.nickname.value, '小葵');
  assert.ok(set.state.messages.some((message) => message.kind === 'nickname-updated'));
  await assert.rejects(() => host.updateSettings({ nickname: { reviewIntervalDays: 0 } }), /1|365/);
  await assert.rejects(() => host.updateSettings({ nickname: { value: '長'.repeat(21) } }), /稱呼/);

  current = new Date(start.getTime() + 1 * DAY_MS);
  await host.chat('今天好嗎', { now: current });
  assert.equal(modelCalls, 1);

  current = new Date(start.getTime() + 30 * DAY_MS);
  const reviewed = await host.chat('今天好嗎', { now: current });
  assert.equal(modelCalls, 1, 'the 30-day review is local text, not a model reply');
  const reviewMessage = reviewed.state.messages.find((message) => message.kind === 'nickname-review');
  assert.ok(reviewMessage);
  assert.match(reviewMessage.text, /小葵/);

  current = new Date(start.getTime() + 31 * DAY_MS);
  const quiet = await host.chat('今天好嗎', { now: current });
  assert.equal(quiet.state.messages.some((message) => message.kind === 'nickname-review'
    && message.at === current.toISOString()), false);

  await host.updateSettings({ nickname: { reviewEnabled: false } });
  current = new Date(start.getTime() + 90 * DAY_MS);
  const disabled = await host.chat('今天好嗎', { now: current });
  assert.equal(disabled.state.messages.some((message) => message.kind === 'nickname-review'
    && message.at === current.toISOString()), false);
  assert.equal(modelCalls, 3);
});

test('sticker catalog scans local files, adds and deletes safely, and checks SafetyGate', (t) => {
  const { host, dir } = makeHost(t);
  const stickerDir = join(host.baseStateDir, 'stickers');
  mkdirSync(stickerDir, { recursive: true });
  writeFileSync(join(stickerDir, 'love_愛心.webp'), 'local-image');
  const scanned = host.listStickers();
  assert.equal(scanned.length, 1);
  assert.equal(scanned[0].id, 'love_愛心.webp');
  assert.equal(scanned[0].emotion, 'love');
  assert.equal(scanned[0].emotionLabel, '喜歡');

  const dataBase64 = Buffer.from('fake-png-bytes').toString('base64');
  const added = host.addSticker({ dataBase64, fileName: 'happy_微笑.png' });
  assert.equal(added.sticker.id, 'happy_微笑.png');
  assert.equal(added.sticker.emotionLabel, '開心');
  const sourcePath = join(dir, 'sad_難過.jpg');
  writeFileSync(sourcePath, 'fake-jpg-bytes');
  const fromPath = host.addSticker({ sourcePath });
  assert.equal(fromPath.sticker.id, 'sad_難過.jpg');
  assert.throws(() => host.addSticker({ dataBase64, fileName: 'bad.exe' }), /副檔名/);
  assert.throws(() => host.addSticker({ dataBase64, fileName: 'happy_dup.png', emotion: 'unknown' }), /情緒/);
  assert.throws(() => host.deleteSticker('../outside.png'), /貼圖 id/);
  host.deleteSticker(added.sticker.id);
  assert.equal(host.listStickers().some((sticker) => sticker.id === 'happy_微笑.png'), false);

  assert.equal(host.checkStickerForPlatform('love_愛心.webp').safe, true);
  const suspicious = host.addSticker({
    dataBase64, fileName: 'happy_Bearer abcdefghijklmnop.png',
  });
  assert.throws(() => host.checkStickerForPlatform(suspicious.sticker.id), /blocked|secret/i);
});

test('second-level reply review holds auto drafts pending, supports preview/edit/approve/reject, and expires without sending', async (t) => {
  let current = new Date('2026-01-01T10:00:00.000Z');
  let tweetCalls = 0;
  const { host } = makeHost(t, {
    now: () => current,
    random: () => 0,
    fetchImpl: async (url, options = {}) => {
      const parsed = new URL(String(url));
      if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/tweets'
          && options.method === 'POST') {
        tweetCalls += 1;
        return response({ data: { id: String(900 + tweetCalls) } });
      }
      return failure(429);
    },
  });
  await host.updateSettings({
    credentials: { xBearerToken: 'u-x-review' },
    platforms: { xTrackedAccounts: ['456'], xDailyBudgetUsd: 5 },
    writeMode: 'auto',
    replyReview: { timeoutMinutes: 1 },
  }, { now: current });
  assert.equal(host.snapshot().settings.replyReview.enabled, true);

  const submitted = await host.submitPlatformDraft({
    platform: 'x', action: 'reply', targetId: '555', text: '原始回覆',
  }, { now: current });
  assert.equal(submitted.record.status, 'pending');
  assert.equal(tweetCalls, 0);
  const id = submitted.record.id;
  const pendingView = submitted.state.write.pendingDrafts.find((draft) => draft.id === id);
  assert.equal(pendingView.reviewRequired, true);
  assert.equal(pendingView.expired, false);

  const preview = host.previewDraft(id);
  assert.ok(preview.preview);
  assert.equal(preview.draft.reviewRequired, true);
  const edited = host.editDraft(id, { text: '修改後回覆', now: current });
  assert.equal(edited.record.text, '修改後回覆');

  current = new Date(current.getTime() + 2 * 60 * 1000);
  const expiredView = host.snapshot().write.pendingDrafts.find((draft) => draft.id === id);
  assert.equal(expiredView.expired, true);
  assert.ok(expiredView.reviewExpiredAt);
  assert.equal(tweetCalls, 0, 'an expired pending draft must not send itself');

  const approved = await host.approveDraft(id, { now: current });
  assert.equal(tweetCalls, 1);
  assert.equal(approved.record.status, 'sent');
  assert.equal(approved.record.text, '修改後回覆');

  const second = await host.submitPlatformDraft({
    platform: 'x', action: 'reply', targetId: '555', text: '第二則回覆',
  }, { now: current });
  const rejected = host.rejectDraft(second.record.id, { now: current });
  assert.equal(rejected.record.status, 'discarded');
  assert.equal(tweetCalls, 1);

  const post = await host.submitPlatformDraft({
    platform: 'x', action: 'post', text: '一般貼文不受回覆審核影響',
  }, { now: current });
  assert.equal(post.record.status, 'sent');
  assert.equal(tweetCalls, 2);

  await host.updateSettings({ replyReview: { enabled: false } }, { now: current });
  const direct = await host.submitPlatformDraft({
    platform: 'x', action: 'reply', targetId: '555', text: '關閉審核後直接回覆',
  }, { now: current });
  assert.equal(direct.record.status, 'sent');
  assert.equal(tweetCalls, 3);
});

test('profiles isolate notes, memory, budget, settings, stickers, and exported memory round-trips stay separate', async (t) => {
  const now = new Date('2026-01-01T12:00:00.000Z');
  const { host } = makeHost(t, { now: () => now });
  await host.updateSettings({
    budget: { dailyTokens: 12345 },
    nickname: { value: '阿寶' },
    replyReview: { timeoutMinutes: 30 },
  }, { now });
  host.addNote({ text: '預設實例隨筆', now });
  await host.chat('我喜歡竹子', { now });
  const defaultMemory = host.snapshot().life.memoryEntries.shortTerm;
  assert.ok(defaultMemory.some((entry) => entry.text.includes('我喜歡竹子')));
  const defaultTotal = Object.values(host.snapshot().life.memoryEntries)
    .reduce((count, list) => count + list.length, 0);
  const exported = host.exportMemory('json').content;
  const dataBase64 = Buffer.from('fake-png-bytes').toString('base64');
  host.addSticker({ dataBase64, fileName: 'happy_預設.png' });

  host.createProfile('daughter', { name: '女兒二號', now });
  assert.equal(host.listProfiles().find((profile) => profile.id === 'daughter').active, false);
  const switched = host.switchProfile('daughter');
  assert.equal(switched.profileId, 'daughter');
  assert.equal(host.profileId, 'daughter');
  assert.equal(switched.state.notes.length, 0);
  assert.equal(switched.state.life.memoryEntries.shortTerm.length, 0);
  assert.notEqual(switched.state.settings.budget.dailyTokens, 12345);
  assert.equal(switched.state.settings.nickname.value, null);
  assert.notEqual(switched.state.settings.replyReview.timeoutMinutes, 30);
  assert.equal(switched.state.stickers.length, 0);

  host.addNote({ text: '女兒實例隨筆', now });
  const imported = host.importMemory(exported);
  assert.equal(imported.imported, defaultTotal);
  assert.ok(host.snapshot().life.memoryEntries.shortTerm.some((entry) => entry.text.includes('我喜歡竹子')));
  host.addSticker({ dataBase64, fileName: 'sad_女兒.png' });
  assert.equal(host.listStickers().length, 1);

  const back = host.switchProfile('default');
  assert.equal(back.profileId, 'default');
  assert.deepEqual(host.listNotes({ now }).map((note) => note.text), ['預設實例隨筆']);
  assert.equal(host.snapshot().settings.budget.dailyTokens, 12345);
  assert.equal(host.snapshot().settings.nickname.value, '阿寶');
  assert.equal(host.snapshot().settings.replyReview.timeoutMinutes, 30);
  assert.deepEqual(host.listStickers().map((sticker) => sticker.id), ['happy_預設.png']);
  const restoredMemory = host.snapshot().life.memoryEntries.shortTerm;
  assert.equal(restoredMemory.length, defaultMemory.length);
  assert.equal(restoredMemory.some((entry) => entry.text.includes('女兒實例')), false);
});

test('security baseline remains: crisis chat calls no model and stores no original wording', async (t) => {
  let modelCalls = 0;
  const now = new Date('2026-01-01T12:00:00.000Z');
  const { host } = makeHost(t, {
    now: () => now,
    fetchImpl: async () => {
      modelCalls += 1;
      return localOk('不應該被呼叫');
    },
  });
  const crisisText = '我真的不想活了，我想死';
  const result = await host.chat(crisisText, { now });
  assert.equal(result.crisis, true);
  assert.equal(modelCalls, 0);
  assert.equal(result.wellbeing.level, 'crisis');
  assert.equal(JSON.stringify(result.state).includes(crisisText), false);
  assert.equal(JSON.stringify(host.snapshot()).includes(crisisText), false);
  assert.equal(result.state.settings.replyReview.enabled, true);
  assert.equal(result.state.settings.nickname.value, null);
});
test('all platform send paths gate stickers before dispatch and keep stickerId on records', async (t) => {
  const current = new Date('2026-01-01T10:00:00.000Z');
  let tweetCalls = 0;
  let commentCalls = 0;
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/tweets'
        && options.method === 'POST') {
      tweetCalls += 1;
      return response({ data: { id: String(900 + tweetCalls) } });
    }
    if (parsed.hostname === 'www.googleapis.com' && parsed.pathname.endsWith('/commentThreads')
        && options.method === 'POST') {
      commentCalls += 1;
      return response({ id: String(700 + commentCalls) });
    }
    return failure(429);
  };
  const { host } = makeHost(t, { now: () => current, random: () => 0, fetchImpl });
  await host.updateSettings({
    credentials: {
      xBearerToken: 'u-x-gate', youtubeApiKey: 'u-yt-gate', youtubeAccessToken: 'u-yt-gate',
    },
    platforms: { xTrackedAccounts: ['456'], xDailyBudgetUsd: 5 },
    writeMode: 'auto',
  }, { now: current });
  const dataBase64 = Buffer.from('fake-png-bytes').toString('base64');
  const safe = host.addSticker({ dataBase64, fileName: 'happy_安全.png' }).sticker;
  const unsafe = host.addSticker({
    dataBase64, fileName: 'happy_Bearer abcdefghijklmnop.png',
  }).sticker;
  await assert.rejects(
    () => host.submitPlatformDraft({
      platform: 'x', action: 'post', text: '不安全貼圖', stickerId: unsafe.id,
    }, { now: current }),
    /blocked|secret/i,
  );
  assert.equal(tweetCalls, 0);
  assert.equal(commentCalls, 0);
  assert.equal(host.snapshot().write.journal.length, 0);
  const safePost = await host.submitPlatformDraft({
    platform: 'x', action: 'post', text: '安全貼圖', stickerId: safe.id,
  }, { now: current });
  assert.equal(safePost.record.status, 'sent');
  assert.equal(safePost.record.stickerId, safe.id);
  assert.equal(tweetCalls, 1);
  assert.equal(
    host.snapshot().write.journal.find((record) => record.id === safePost.record.id).stickerId,
    safe.id,
  );
  assert.equal(host.state.pendingMeta[safePost.record.id], undefined);
  assert.equal(host.companion.writes.get(safePost.record.id).stickerId, safe.id);
  await host.updateSettings({ replyReview: { enabled: false } }, { now: current });
  await assert.rejects(
    () => host.submitPlatformDraft({
      platform: 'x', action: 'reply', targetId: '555', text: '不安全回覆', stickerId: unsafe.id,
    }, { now: current }),
    /blocked|secret/i,
  );
  assert.equal(tweetCalls, 1);
  await assert.rejects(
    () => host.submitPlatformDraft({
      platform: 'youtube', action: 'comment', targetId: 'video-1', text: '不安全留言', stickerId: unsafe.id,
    }, { now: current }),
    /blocked|secret/i,
  );
  assert.equal(commentCalls, 0);
  const safeReply = await host.submitPlatformDraft({
    platform: 'x', action: 'reply', targetId: '555', text: '安全回覆', stickerId: safe.id,
  }, { now: current });
  assert.equal(safeReply.record.status, 'sent');
  assert.equal(tweetCalls, 2);
  const safeComment = await host.submitPlatformDraft({
    platform: 'youtube', action: 'comment', targetId: 'video-1', text: '安全留言', stickerId: safe.id,
  }, { now: current });
  assert.equal(safeComment.record.status, 'sent');
  assert.equal(commentCalls, 1);
  await host.updateSettings({ replyReview: { enabled: true } }, { now: current });
  const pending = await host.submitPlatformDraft({
    platform: 'x', action: 'reply', targetId: '555', text: '待審核貼圖', stickerId: safe.id,
  }, { now: current });
  assert.equal(pending.record.status, 'pending');
  assert.equal(host.state.pendingMeta[pending.record.id].stickerId, safe.id);
  assert.equal(
    pending.state.write.pendingDrafts.find((draft) => draft.id === pending.record.id).stickerId,
    safe.id,
  );
  host.deleteSticker(safe.id);
  await assert.rejects(() => host.approveDraft(pending.record.id, { now: current }), /找不到貼圖/);
  assert.equal(tweetCalls, 2);
  const safe2 = host.addSticker({ dataBase64, fileName: 'love_待審.png' }).sticker;
  const pending2 = await host.submitPlatformDraft({
    platform: 'x', action: 'reply', targetId: '555', text: '核准貼圖', stickerId: safe2.id,
  }, { now: current });
  const approved = await host.approveDraft(pending2.record.id, { now: current });
  assert.equal(approved.record.status, 'sent');
  assert.equal(approved.record.stickerId, safe2.id);
  assert.equal(host.state.pendingMeta[pending2.record.id], undefined);
  assert.equal(
    host.snapshot().write.journal.find((record) => record.id === pending2.record.id).stickerId,
    safe2.id,
  );
  assert.equal(tweetCalls, 3);
});
test('second-level review previews, edits, approves and rejects comment drafts', async (t) => {
  const current = new Date('2026-01-01T10:00:00.000Z');
  let commentCalls = 0;
  const { host } = makeHost(t, {
    now: () => current,
    random: () => 0,
    fetchImpl: async (url, options = {}) => {
      const parsed = new URL(String(url));
      if (parsed.hostname === 'www.googleapis.com' && parsed.pathname.endsWith('/commentThreads')
          && options.method === 'POST') {
        commentCalls += 1;
        return response({ id: String(700 + commentCalls) });
      }
      return failure(429);
    },
  });
  await host.updateSettings({
    credentials: { youtubeApiKey: 'u-yt-review', youtubeAccessToken: 'u-yt-review' },
    writeMode: 'auto',
    replyReview: { enabled: true, timeoutMinutes: 10 },
  }, { now: current });
  const submitted = await host.submitPlatformDraft({
    platform: 'youtube', action: 'comment', targetId: 'video-1', text: '原始留言',
  }, { now: current });
  assert.equal(submitted.record.status, 'pending');
  assert.equal(commentCalls, 0);
  const id = submitted.record.id;
  assert.equal(
    submitted.state.write.pendingDrafts.find((draft) => draft.id === id).reviewRequired,
    true,
  );
  assert.ok(host.previewDraft(id).preview);
  host.editDraft(id, { text: '修改後留言', now: current });
  const approved = await host.approveDraft(id, { now: current });
  assert.equal(approved.record.status, 'sent');
  assert.equal(approved.record.text, '修改後留言');
  assert.equal(commentCalls, 1);
  const second = await host.submitPlatformDraft({
    platform: 'youtube', action: 'comment', targetId: 'video-1', text: '要駁回的留言',
  }, { now: current });
  const rejected = host.rejectDraft(second.record.id, { now: current });
  assert.equal(rejected.record.status, 'discarded');
  assert.equal(commentCalls, 1);
});
test('memory import validates decayPolicy before restore and round-trips different policies', () => {
  const now = new Date('2026-01-01T00:00:00.000Z');
  const source = new LifeMemory({
    now: () => now,
    policy: { decay: { halfLifeDays: 10, minWeight: 0.2, pinWeight: 0.9 } },
  });
  const pinned = source.add({
    type: 'longTerm', text: '喜歡熊貓',
    source: { platform: 'local', id: 'pref-panda', observedAt: now }, at: now,
  });
  source.add({
    type: 'shortTerm', text: '今天散步',
    source: { platform: 'local', id: 'event-walk', observedAt: now }, at: now,
  });
  source.add({
    type: 'diary', text: '今天的日記',
    source: { platform: 'local', id: 'diary-today', observedAt: now }, at: now,
  });
  source.pin('longTerm', pinned.id);
  source.setRecallEnabled('diary', false);
  const sourceSnapshot = source.snapshot();
  const sourceJson = source.exportMemory({ format: 'json', at: now });
  const sourceMarkdown = source.exportMemory({ format: 'markdown', at: now });
  const base = JSON.parse(sourceJson);
  const invalidDecayPolicies = [
    null,
    [],
    'decay',
    { halfLifeDays: -1, minWeight: 0.2, pinWeight: 0.9 },
    { halfLifeDays: 0, minWeight: 0.2, pinWeight: 0.9 },
    { halfLifeDays: 3651, minWeight: 0.2, pinWeight: 0.9 },
    { halfLifeDays: 10, minWeight: 0, pinWeight: 0.9 },
    { halfLifeDays: 10, minWeight: 1.1, pinWeight: 0.9 },
    { halfLifeDays: 10, minWeight: 0.2, pinWeight: 0 },
    { halfLifeDays: 10, minWeight: 0.2, pinWeight: 1.1 },
    { halfLifeDays: '10', minWeight: 0.2, pinWeight: 0.9 },
    { halfLifeDays: 10, minWeight: '0.2', pinWeight: 0.9 },
    { halfLifeDays: 10, minWeight: 0.2, pinWeight: null },
    { halfLifeDays: 10, minWeight: 0.2, pinWeight: 0.9, extra: 1 },
    { halfLifeDays: 10, minWeight: 0.9, pinWeight: 0.2 },
    { halfLifeDays: 10, minWeight: 0.2 },
  ];
  for (const decayPolicy of invalidDecayPolicies) {
    const target = new LifeMemory({
      now: () => now,
      policy: { decay: { halfLifeDays: 99, minWeight: 0.5, pinWeight: 1 } },
    });
    target.add({
      type: 'shortTerm', text: '保留原資料',
      source: { platform: 'local', id: 'keep-me', observedAt: now }, at: now,
    });
    const beforeSnapshot = target.snapshot();
    const beforeExport = target.exportMemory({ format: 'json', at: now });
    assert.throws(
      () => target.importMemory(JSON.stringify({ ...base, decayPolicy }), now),
      TypeError,
      JSON.stringify(decayPolicy),
    );
    assert.deepEqual(target.snapshot(), beforeSnapshot);
    assert.equal(target.exportMemory({ format: 'json', at: now }), beforeExport);
  }
  for (const content of [sourceJson, sourceMarkdown]) {
    const target = new LifeMemory({
      now: () => now,
      policy: { decay: { halfLifeDays: 99, minWeight: 0.5, pinWeight: 1 } },
    });
    target.add({
      type: 'shortTerm', text: '會被覆蓋的舊資料',
      source: { platform: 'local', id: 'old', observedAt: now }, at: now,
    });
    const result = target.importMemory(content, now);
    assert.equal(result.imported, 3);
    assert.deepEqual(target.snapshot(), sourceSnapshot);
    assert.deepEqual(target.policy.decay, source.policy.decay);
    assert.equal(target.recallEnabled('diary'), false);
    assert.deepEqual(
      target.recall({ types: ['shortTerm', 'longTerm', 'diary'], at: now }),
      source.recall({ types: ['shortTerm', 'longTerm', 'diary'], at: now }),
    );
  }
});
test('memory import keeps the current decay policy when decayPolicy is absent', () => {
  const now = new Date('2026-01-01T00:00:00.000Z');
  const source = new LifeMemory({
    now: () => now,
    policy: { decay: { halfLifeDays: 10, minWeight: 0.2, pinWeight: 0.9 } },
  });
  source.add({
    type: 'shortTerm', text: '今天散步',
    source: { platform: 'local', id: 'event-walk', observedAt: now }, at: now,
  });
  const exported = JSON.parse(source.exportMemory({ format: 'json', at: now }));
  delete exported.decayPolicy;
  const target = new LifeMemory({
    now: () => now,
    policy: { decay: { halfLifeDays: 77, minWeight: 0.3, pinWeight: 0.9 } },
  });
  const result = target.importMemory(JSON.stringify(exported), now);
  assert.equal(result.imported, 1);
  assert.deepEqual(target.policy.decay, { halfLifeDays: 77, minWeight: 0.3, pinWeight: 0.9 });
  assert.equal(target.snapshot().entries.shortTerm[0].text, '今天散步');
});
test('host memory import syncs decay settings and reloads with the imported policy', async (t) => {
  const now = new Date('2026-01-01T12:00:00.000Z');
  const first = makeHost(t, { now: () => now }).host;
  await first.updateSettings({
    life: { memory: { decayHalfLifeDays: 0.005, decayMinWeight: 0.001, pinWeight: 0.5 } },
  }, { now });
  await first.chat('我喜歡竹子', { now });
  const entry = first.snapshot().life.memoryEntries.shortTerm[0];
  first.pinMemory('shortTerm', entry.id, true);
  const json = first.exportMemory('json').content;
  const bundle = makeHost(t, { now: () => now });
  const second = bundle.host;
  await second.updateSettings({
    life: { memory: { decayHalfLifeDays: 12, decayMinWeight: 0.1, pinWeight: 1 } },
  }, { now });
  await assert.rejects(
    () => second.updateSettings({ life: { memory: { decayMinWeight: 0.8, pinWeight: 0.5 } } }, { now }),
    /最低權重|釘選/,
  );
  const imported = second.importMemory(json);
  assert.ok(imported.imported >= 1);
  const snapshot = second.snapshot();
  assert.equal(snapshot.settings.life.memory.decayHalfLifeDays, 0.005);
  assert.equal(snapshot.settings.life.memory.decayMinWeight, 0.001);
  assert.equal(snapshot.settings.life.memory.pinWeight, 0.5);
  assert.deepEqual(snapshot.life.policy.memory.decay, {
    halfLifeDays: 0.005, minWeight: 0.001, pinWeight: 0.5,
  });
  second.close();
  const reloaded = new LocalCompanionHost({
    root: bundle.dir,
    stateDir: join(bundle.dir, 'state'),
    envPath: bundle.envPath,
    personaPath: bundle.personaPath,
    examplePersonaPath: join(bundle.dir, 'missing-example.json'),
    fetchImpl: async () => localOk('我在這裡。'),
    now: () => now,
    random: () => 0.5,
    timezone: 'UTC',
    proactiveIntervalMs: 0,
    requestChance: 0,
  });
  t.after(() => { try { reloaded.close(); } catch { /* already closed */ } });
  const reloadedSnapshot = reloaded.snapshot();
  assert.equal(reloadedSnapshot.settings.life.memory.decayHalfLifeDays, 0.005);
  assert.deepEqual(reloadedSnapshot.life.policy.memory.decay, {
    halfLifeDays: 0.005, minWeight: 0.001, pinWeight: 0.5,
  });
  assert.equal(
    reloadedSnapshot.life.memoryEntries.shortTerm.find((item) => item.id === entry.id).pinned,
    true,
  );
});
test('host memory import rejects malformed payloads without changing state or files', async (t) => {
  const now = new Date('2026-01-01T12:00:00.000Z');
  const { host, dir } = makeHost(t, { now: () => now });
  await host.chat('我喜歡竹子', { now });
  const base = JSON.parse(host.exportMemory('json').content);
  const statePath = join(dir, 'state', 'host', 'state.json');
  const clone = () => JSON.parse(JSON.stringify(base));
  const firstId = base.entries.shortTerm[0].id;
  const firstNumber = Number(/^life-mem-(\d+)$/.exec(firstId)[1]);
  const crisisText = '我真的不想活了，我想死';
  const cases = [];
  cases.push(['invalid json', '{not-json']);
  cases.push(['markdown without json block', '# 記憶匯出\n沒有可還原資料']);
  cases.push(['top-level array', '[]']);
  cases.push(['top-level null', 'null']);
  cases.push(['unknown top-level key', JSON.stringify({ ...clone(), extra: true })]);
  cases.push(['wrong format', JSON.stringify({ ...clone(), format: 'other' })]);
  cases.push(['wrong version', JSON.stringify({ ...clone(), version: 2 })]);
  cases.push(['version without format', JSON.stringify({
    entries: clone().entries,
    nextId: clone().nextId,
    recallEnabled: clone().recallEnabled,
    version: 2,
  })]);
  const unknownType = clone();
  unknownType.entries.extra = [];
  cases.push(['unknown memory type', JSON.stringify(unknownType)]);
  const missingText = clone();
  delete missingText.entries.shortTerm[0].text;
  cases.push(['entry missing text', JSON.stringify(missingText)]);
  const wrongPinned = clone();
  wrongPinned.entries.shortTerm[0].pinned = 'yes';
  cases.push(['entry pinned not boolean', JSON.stringify(wrongPinned)]);
  const duplicate = clone();
  duplicate.entries.shortTerm.push({ ...duplicate.entries.shortTerm[0] });
  cases.push(['duplicate entry id', JSON.stringify(duplicate)]);
  const smallNextId = clone();
  smallNextId.nextId = firstNumber;
  cases.push(['nextId not above max id', JSON.stringify(smallNextId)]);
  const badRecall = clone();
  badRecall.recallEnabled = { shortTerm: 'yes' };
  cases.push(['recallEnabled not boolean', JSON.stringify(badRecall)]);
  const secretText = clone();
  secretText.entries.shortTerm[0].text = 'token: abcdefghijklmnop';
  cases.push(['SafetyGate rejects secret text', JSON.stringify(secretText)]);
  const crisis = clone();
  crisis.entries.shortTerm[0].text = crisisText;
  cases.push(['crisis wording rejected', JSON.stringify(crisis)]);
  for (const [label, payload] of cases) {
    const beforeSnapshot = JSON.stringify(host.snapshot());
    const beforeState = readFileSync(statePath, 'utf8');
    assert.throws(() => host.importMemory(payload), Error, label);
    assert.equal(JSON.stringify(host.snapshot()), beforeSnapshot, label);
    assert.equal(readFileSync(statePath, 'utf8'), beforeState, label);
    assert.equal(JSON.stringify(host.snapshot()).includes(crisisText), false, label);
    assert.equal(readFileSync(statePath, 'utf8').includes(crisisText), false, label);
  }
});
test('host reload keeps memories when one entry has crisis wording', async (t) => {
  const now = new Date('2026-01-01T12:00:00.000Z');
  const crisisText = '今天心情很差，我真的不想活了';
  let tweetCalls = 0;
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(String(url));
    if (parsed.hostname === 'api.x.com' && parsed.pathname === '/2/tweets'
        && options.method === 'POST') {
      tweetCalls += 1;
      return response({ data: { id: '901' } });
    }
    return localOk('我在這裡。');
  };
  const bundle = makeHost(t, { now: () => now, fetchImpl });
  const host = bundle.host;
  await host.updateSettings({
    credentials: { xBearerToken: 'u-x-crisis' },
    platforms: { xTrackedAccounts: ['456'], xDailyBudgetUsd: 5 },
    life: {
      memory: { diaryRetentionDays: 45 },
      proactive: { quietStart: '21:00', quietEnd: '06:30' },
    },
  }, { now });
  await host.chat('我喜歡竹子', { now });
  assert.ok(
    host.snapshot().life.memoryEntries.shortTerm.some((entry) => entry.text.includes('我喜歡竹子')),
  );
  const submitted = await host.submitPlatformDraft({
    platform: 'x', action: 'reply', targetId: '555', text: crisisText,
  }, { now });
  assert.equal(submitted.record.status, 'pending');
  const confirmed = await host.confirmDraft(submitted.record.id, { now });
  assert.equal(confirmed.record.status, 'sent');
  assert.equal(tweetCalls, 1);
  const beforeReload = host.snapshot();
  assert.ok(
    beforeReload.life.memoryEntries.shortTerm.some((entry) => entry.text.includes(crisisText)),
  );
  const windowsillBefore = JSON.stringify(beforeReload.windowsill);
  host.close();
  const reloaded = new LocalCompanionHost({
    root: bundle.dir,
    stateDir: join(bundle.dir, 'state'),
    envPath: bundle.envPath,
    personaPath: bundle.personaPath,
    examplePersonaPath: join(bundle.dir, 'missing-example.json'),
    fetchImpl,
    now: () => now,
    random: () => 0.5,
    timezone: 'UTC',
    proactiveIntervalMs: 0,
    requestChance: 0,
  });
  t.after(() => { try { reloaded.close(); } catch { /* already closed */ } });
  const after = reloaded.snapshot();
  const shortTerm = after.life.memoryEntries.shortTerm.map((entry) => entry.text);
  assert.ok(shortTerm.some((text) => text.includes('我喜歡竹子')));
  assert.equal(shortTerm.some((text) => text.includes(crisisText)), false);
  assert.equal(after.life.memoryEntries.diary.some((entry) => entry.text.includes(crisisText)), false);
  assert.equal(after.settings.life.memory.diaryRetentionDays, 45);
  assert.equal(after.settings.life.proactive.quietStart, '21:00');
  assert.equal(after.settings.life.proactive.quietEnd, '06:30');
  assert.equal(JSON.stringify(after.windowsill), windowsillBefore);
  const stored = JSON.parse(
    readFileSync(join(bundle.dir, 'state', 'host', 'state.json'), 'utf8'),
  ).payload;
  const errorRecords = stored.diary.filter((entry) => typeof entry.errorCategory === 'string');
  assert.ok(errorRecords.some((entry) => entry.errorSurface === '設定'));
});
test('host reload recovers invalid memory decay without resetting other life settings', async (t) => {
  const now = new Date('2026-01-01T12:00:00.000Z');
  const bundle = makeHost(t, { now: () => now });
  const host = bundle.host;
  await host.updateSettings({
    life: {
      memory: { diaryRetentionDays: 45, decayHalfLifeDays: 30, decayMinWeight: 0.05, pinWeight: 1 },
      proactive: { quietStart: '21:00', quietEnd: '06:30' },
      share: { threshold: 75 },
    },
  }, { now });
  host.close();
  const store = new StateStore({ directory: join(bundle.dir, 'state', 'host'), now: () => now });
  const payload = store.load();
  payload.settings.life.memory.decayMinWeight = 0.8;
  payload.settings.life.memory.pinWeight = 0.5;
  store.save(payload);
  const reloaded = new LocalCompanionHost({
    root: bundle.dir,
    stateDir: join(bundle.dir, 'state'),
    envPath: bundle.envPath,
    personaPath: bundle.personaPath,
    examplePersonaPath: join(bundle.dir, 'missing-example.json'),
    fetchImpl: async () => localOk('我在這裡。'),
    now: () => now,
    random: () => 0.5,
    timezone: 'UTC',
    proactiveIntervalMs: 0,
    requestChance: 0,
  });
  t.after(() => { try { reloaded.close(); } catch { /* already closed */ } });
  const after = reloaded.snapshot();
  assert.equal(after.settings.life.memory.decayMinWeight, 0.5);
  assert.equal(after.settings.life.memory.pinWeight, 0.5);
  assert.equal(after.settings.life.memory.decayHalfLifeDays, 30);
  assert.equal(after.settings.life.memory.diaryRetentionDays, 45);
  assert.equal(after.settings.life.proactive.quietStart, '21:00');
  assert.equal(after.settings.life.proactive.quietEnd, '06:30');
  assert.equal(after.settings.life.share.threshold, 75);
  assert.deepEqual(after.life.policy.memory.decay, {
    halfLifeDays: 30, minWeight: 0.5, pinWeight: 0.5,
  });
  await assert.rejects(
    () => reloaded.updateSettings({ life: { memory: { decayMinWeight: 0.8, pinWeight: 0.5 } } }, { now }),
    /最低權重|釘選/,
  );
  const stored = JSON.parse(
    readFileSync(join(bundle.dir, 'state', 'host', 'state.json'), 'utf8'),
  ).payload;
  const errorRecords = stored.diary.filter((entry) => typeof entry.errorCategory === 'string');
  assert.ok(errorRecords.some((entry) => entry.errorSurface === '設定'));
});
test('sticker scan enforces the 2 MB file size and maxStickers limit', (t) => {
  const { host } = makeHost(t);
  const stickerDir = join(host.baseStateDir, 'stickers');
  mkdirSync(stickerDir, { recursive: true });
  writeFileSync(join(stickerDir, 'happy_big.png'), Buffer.alloc(2 * 1024 * 1024 + 1));
  for (let index = 0; index < STICKER_POLICY.maxStickers + 5; index += 1) {
    writeFileSync(join(stickerDir, `happy_${String(index).padStart(3, '0')}.png`), 'x');
  }
  const list = host.listStickers();
  assert.equal(list.length, STICKER_POLICY.maxStickers);
  assert.equal(list.some((sticker) => sticker.id === 'happy_big.png'), false);
  assert.ok(list.every((sticker) => sticker.size <= 2 * 1024 * 1024));
});
test('local host HTTP routes enforce token, body size, strict pin types, and safe import errors', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ucp-expression-http-'));
  let server;
  t.after(async () => {
    try { await server?.close(); } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  const now = new Date('2026-01-01T12:00:00.000Z');
  server = await startLocalHost({
    root: dir,
    stateDir: join(dir, 'state'),
    envPath: join(dir, '.env'),
    personaPath: join(dir, 'missing-persona.json'),
    examplePersonaPath: join(dir, 'missing-example.json'),
    fetchImpl: async () => localOk('我在這裡。'),
    now: () => now,
    random: () => 0.5,
    timezone: 'UTC',
    proactiveIntervalMs: 0,
    requestChance: 0,
  });
  const base = `http://127.0.0.1:${server.port}`;
  const auth = { 'x-ucp-token': server.host.token, 'content-type': 'application/json' };
  const unauth = await fetch(`${base}/api/notes`);
  assert.equal(unauth.status, 403);
  const notes = await fetch(`${base}/api/notes`, {
    method: 'POST', headers: auth, body: JSON.stringify({ text: 'HTTP 隨筆' }),
  });
  assert.equal(notes.status, 200);
  await server.host.chat('我喜歡竹子', { now });
  const entry = server.host.snapshot().life.memoryEntries.shortTerm[0];
  const badPin = await fetch(`${base}/api/memory/pin`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ type: 'shortTerm', id: entry.id, pinned: 'yes' }),
  });
  assert.equal(badPin.status, 400);
  const goodPin = await fetch(`${base}/api/memory/pin`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ type: 'shortTerm', id: entry.id, pinned: true }),
  });
  assert.equal(goodPin.status, 200);
  const before = JSON.stringify(server.host.snapshot());
  const badImport = await fetch(`${base}/api/memory/import`, {
    method: 'POST', headers: auth, body: JSON.stringify({ content: '{bad json' }),
  });
  assert.equal(badImport.status, 400);
  assert.equal(JSON.stringify(server.host.snapshot()), before);
  const big = await fetch(`${base}/api/notes`, {
    method: 'POST', headers: auth, body: JSON.stringify({ text: 'x'.repeat(70 * 1024) }),
  });
  assert.equal(big.status, 413);
});
test('profiles isolate diary, pending drafts, and usage ledger across switches', async (t) => {
  const now = new Date('2026-01-01T12:00:00.000Z');
  const { host } = makeHost(t, { now: () => now });
  await host.updateSettings({
    credentials: { xBearerToken: 'u-x-profile' },
    platforms: { xTrackedAccounts: ['456'], xDailyBudgetUsd: 5 },
    writeMode: 'auto',
  }, { now });
  host.state.diary.push({ kind: 'life-diary', text: '預設日記', at: now.toISOString() });
  host.save();
  const defaultDraft = await host.submitPlatformDraft({
    platform: 'x', action: 'reply', targetId: '555', text: '預設待審',
  }, { now });
  assert.equal(defaultDraft.record.status, 'pending');
  await host.chat('我喜歡竹子', { now });
  const defaultUsage = host.snapshot().budget.free.today.calls;
  assert.ok(defaultUsage > 0);
  host.createProfile('daughter', { name: '女兒二號', now });
  host.switchProfile('daughter');
  let snapshot = host.snapshot();
  assert.equal(snapshot.diaryCount, 0);
  assert.equal(snapshot.write.pendingDrafts.length, 0);
  assert.equal(snapshot.budget.free.today.calls, 0);
  host.state.diary.push({ kind: 'life-diary', text: '女兒日記', at: now.toISOString() });
  host.save();
  const daughterDraft = await host.submitPlatformDraft({
    platform: 'x', action: 'reply', targetId: '555', text: '女兒待審',
  }, { now });
  await host.chat('我喜歡竹子', { now });
  const daughterUsage = host.snapshot().budget.free.today.calls;
  assert.ok(daughterUsage > 0);
  host.switchProfile('default');
  snapshot = host.snapshot();
  assert.equal(snapshot.diaryCount, 1);
  assert.ok(snapshot.write.pendingDrafts.some((draft) => draft.id === defaultDraft.record.id));
  assert.equal(snapshot.write.pendingDrafts.some((draft) => draft.id === daughterDraft.record.id), false);
  assert.equal(snapshot.budget.free.today.calls, defaultUsage);
  assert.ok(snapshot.life.memoryEntries.shortTerm.some((item) => item.text.includes('我喜歡竹子')));
  host.switchProfile('daughter');
  snapshot = host.snapshot();
  assert.equal(snapshot.diaryCount, 1);
  assert.ok(snapshot.write.pendingDrafts.some((draft) => draft.id === daughterDraft.record.id));
  assert.equal(snapshot.write.pendingDrafts.some((draft) => draft.id === defaultDraft.record.id), false);
  assert.equal(snapshot.budget.free.today.calls, daughterUsage);
});

test('nickname review timer only resets when the nickname actually changes', async (t) => {
  const start = new Date('2026-01-01T12:00:00.000Z');
  let current = start;
  const { host } = makeHost(t, { now: () => current });
  await host.chat('你可以叫我小葵', { now: current });
  const first = host.snapshot().settings.nickname.lastReviewAt;
  current = new Date(start.getTime() + 10 * DAY_MS);
  await host.updateSettings({ nickname: { value: '小葵' } }, { now: current });
  assert.equal(host.snapshot().settings.nickname.lastReviewAt, first);
  await host.chat('你可以叫我小葵', { now: current });
  assert.equal(host.snapshot().settings.nickname.lastReviewAt, first);
  await host.updateSettings({ nickname: { value: '阿葵' } }, { now: current });
  assert.equal(host.snapshot().settings.nickname.lastReviewAt, current.toISOString());
});

test('switching profiles is refused while a life tick is in flight', async (t) => {
  const { host } = makeHost(t);
  host.createProfile('daughter', { name: '朵兒' });
  const tick = host.tickLife();
  assert.throws(() => host.switchProfile('daughter'), /生活閉環正在處理中/);
  await tick;
  assert.equal(host.switchProfile('daughter').profileId, 'daughter');
});

test('memory import over HTTP accepts bodies larger than the default 64KB cap', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ucp-import-http-'));
  let server;
  t.after(async () => {
    try { await server?.close(); } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  const now = new Date('2026-01-01T12:00:00.000Z');
  server = await startLocalHost({
    root: dir, stateDir: join(dir, 'state'), envPath: join(dir, '.env'),
    personaPath: join(dir, 'missing-persona.json'),
    examplePersonaPath: join(dir, 'missing-example.json'),
    fetchImpl: async () => localOk('我在這裡。'),
    now: () => now, random: () => 0.5, timezone: 'UTC',
    proactiveIntervalMs: 0, requestChance: 0,
  });
  await server.host.chat('我喜歡竹子', { now });
  const exported = JSON.parse(server.host.exportMemory('json').content);
  const baseEntry = exported.entries.shortTerm[0];
  exported.entries.shortTerm = Array.from({ length: 400 }, (_, index) => ({
    ...baseEntry, id: `life-mem-${index + 100}`, text: `大量記憶 ${index} ${'竹'.repeat(80)}`,
  }));
  exported.nextId = 1000;
  const padded = exported;
  const res = await fetch(`http://127.0.0.1:${server.port}/api/memory/import`, {
    method: 'POST',
    headers: { 'x-ucp-token': server.host.token, 'content-type': 'application/json' },
    body: JSON.stringify({ content: padded }),
  });
  assert.equal(res.status, 200);
});

test('sticker upload over HTTP accepts base64 bodies larger than 64KB', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ucp-sticker-http-'));
  let server;
  t.after(async () => {
    try { await server?.close(); } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  server = await startLocalHost({
    root: dir, stateDir: join(dir, 'state'), envPath: join(dir, '.env'),
    personaPath: join(dir, 'missing-persona.json'),
    examplePersonaPath: join(dir, 'missing-example.json'),
    fetchImpl: async () => localOk('我在這裡。'),
    now: () => new Date('2026-01-01T12:00:00.000Z'), random: () => 0.5,
    timezone: 'UTC', proactiveIntervalMs: 0, requestChance: 0,
  });
  const dataBase64 = Buffer.alloc(100 * 1024, 7).toString('base64');
  const res = await fetch(`http://127.0.0.1:${server.port}/api/stickers/add`, {
    method: 'POST',
    headers: { 'x-ucp-token': server.host.token, 'content-type': 'application/json' },
    body: JSON.stringify({ dataBase64, fileName: 'happy_big.png', emotion: 'happy' }),
  });
  assert.equal(res.status, 200);
});

test('profile switch refused during delayed chat, approval dispatch, and held HTTP work', async (t) => {
  let releaseFetch;
  const gate = new Promise((resolve) => { releaseFetch = resolve; });
  const { host } = makeHost(t, {
    fetchImpl: async () => { await gate; return localOk('延遲回覆。'); },
  });
  host.createProfile('daughter', { name: '朵兒' });
  const chat = host.chat('你好');
  assert.throws(() => host.switchProfile('daughter'), /進行中的工作尚未完成/);
  releaseFetch();
  await chat;
  assert.equal(host.switchProfile('daughter').profileId, 'daughter');
  host.switchProfile('default');
  const release = host.beginProfileWork();
  assert.throws(() => host.switchProfile('daughter'), /進行中的工作尚未完成/);
  release();
  assert.equal(host.switchProfile('daughter').profileId, 'daughter');
});
