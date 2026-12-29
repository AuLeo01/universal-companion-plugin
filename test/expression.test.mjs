import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalCompanionHost } from '../src/local-host.mjs';
import { LifeMemory } from '../src/life.mjs';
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
