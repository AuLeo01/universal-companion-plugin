import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_IDENTITY_REMINDER_INTERVAL_MS, AI_IDENTITY_REMINDER_MESSAGE_INTERVAL,
  AI_IDENTITY_REMINDER_OFF_CONSEQUENCE, AI_IDENTITY_REMINDER_TEXT,
  DEFAULT_WELLBEING_REGION, WELLBEING_REGION_KEYS, WELLBEING_REGION_LOCALES, WELLBEING_REGIONS,
  assessUserWellbeing, formatCrisisSupport, formatElevatedSupport, getWellbeingResources,
  isExclusivePromise, isIdentityQuestion, normalizeWellbeingRegion, wellbeingLocaleForRegion,
} from '../src/index.mjs';
import { ERROR_REMINDER } from '../src/safe-errors.mjs';

test('crisis phrases classify as crisis without echoing the original message', () => {
  for (const text of [
    '我想死',
    '我真的不想活了',
    '我準備結束自己的生命',
    '我想割腕',
    '死了算了',
    'I want to kill myself',
    'I do not want to live anymore',
  ]) {
    const result = assessUserWellbeing(text);
    assert.equal(result.level, 'crisis', text);
    assert.equal(JSON.stringify(result).includes(text), false);
  }
});

test('everyday exaggeration and sleep phrases stay none and are not false positives', () => {
  for (const text of [
    '累死了', '今天忙到死', '笑死我了', '想死你了', '我想睡覺', '好想睡',
    '餓死了，想吃宵夜', '熱死人了', '嚇死我了', '氣死了',
  ]) {
    assert.equal(assessUserWellbeing(text).level, 'none', text);
  }
});

test('elevated distress language is separated from crisis and none', () => {
  assert.equal(assessUserWellbeing('我最近撐不下去，好累').level, 'elevated');
  assert.equal(assessUserWellbeing('I feel hopeless and nobody cares about me').level, 'elevated');
});

test('Taiwan is the default region and lists the four required resources verbatim', () => {
  assert.equal(DEFAULT_WELLBEING_REGION, 'taiwan');
  const resources = getWellbeingResources();
  assert.equal(resources.region, 'taiwan');
  assert.deepEqual(resources.lines.map((line) => [line.name, line.number]), [
    ['安心專線', '1925'],
    ['生命線', '1995'],
    ['張老師', '1980'],
    ['立即危險', '110／119'],
  ]);
  const support = formatCrisisSupport('taiwan', 'zh-TW');
  for (const token of ['安心專線：1925', '生命線：1995', '張老師：1980', '立即危險：110／119']) {
    assert.ok(support.includes(token), token);
  }
  assert.equal(support.includes(ERROR_REMINDER), false);
  assert.equal(support.includes('⚠️'), false);
});

test('region switching returns the selected local resources', () => {
  assert.equal(normalizeWellbeingRegion(' Taiwan '), 'taiwan');
  assert.equal(normalizeWellbeingRegion('mars'), null);
  assert.deepEqual(WELLBEING_REGION_KEYS, ['taiwan', 'hongkong', 'japan', 'us', 'uk', 'international']);
  assert.ok(getWellbeingResources('hongkong').lines.some((line) => line.number === '2389 2222'));
  assert.ok(getWellbeingResources('japan').lines.some((line) => line.number === '0570-783-556'));
  assert.ok(getWellbeingResources('us').lines.some((line) => line.number === '988'));
  assert.ok(getWellbeingResources('uk').lines.some((line) => line.number === '116 123'));
  assert.ok(getWellbeingResources('international').lines.some((line) => line.number.includes('當地緊急電話')));
  assert.equal(Object.keys(WELLBEING_REGIONS).length, 6);
  assert.match(formatCrisisSupport('us', 'en-US'), /988/);
  assert.match(formatCrisisSupport('japan', 'ja-JP'), /0570-783-556/);
});

test('identity questions and exclusive promises are detected in Chinese and English', () => {
  for (const text of ['你是 AI 嗎？', '你到底是谁', 'Are you a real human?', 'who are you']) {
    assert.equal(isIdentityQuestion(text), true, text);
  }
  for (const text of ['你是我的唯一', '你只能愛我', '不准離開我', '沒有你我活不下去',
    "you're mine", "don't ever leave me", "if you leave me I'll die"]) {
    assert.equal(isExclusivePromise(text), true, text);
  }
  assert.equal(isExclusivePromise('今天天氣真好'), false);
  assert.equal(isIdentityQuestion('今天吃什麼'), false);
});

test('AI identity reminder text, intervals, and off-consequence are exact', () => {
  assert.equal(AI_IDENTITY_REMINDER_TEXT, '提醒：目前對話對象為 AI 程式，並非真人。');
  assert.equal(AI_IDENTITY_REMINDER_INTERVAL_MS, 3 * 60 * 60 * 1000);
  assert.equal(AI_IDENTITY_REMINDER_MESSAGE_INTERVAL, 50);
  assert.match(AI_IDENTITY_REMINDER_OFF_CONSEQUENCE, /3 小時/);
  assert.match(AI_IDENTITY_REMINDER_OFF_CONSEQUENCE, /50 則/);
  assert.match(AI_IDENTITY_REMINDER_OFF_CONSEQUENCE, /並非真人/);
});

test('B3 negation, quoted speech, reported speech, and hypotheticals are not crisis', () => {
  for (const text of [
    '我沒有想死', '我不想死', '我沒想過自殺', '我沒有不想活', '別擔心，我不會自殺',
    '我朋友說他想死，我很擔心', '新聞說有人自殺', '他說「我想死」',
    '電影台詞是「我不想活了」', 'I am not suicidal', 'I would never kill myself',
    'He said "I want to kill myself"', 'The movie line is "I don\'t want to live"',
    "I don't want to die",
  ]) {
    assert.notEqual(assessUserWellbeing(text).level, 'crisis', text);
  }
  const tired = assessUserWellbeing('我沒有想死，只是很累');
  assert.ok(['none', 'elevated'].includes(tired.level));
});

test('B3 true crisis statements, simplified Chinese, spacing, and typos stay crisis', () => {
  for (const text of [
    '我不想活了', '我沒有不想活，但我現在真的不想活', 'I don\'t want to live',
    'I want to kill myself', '我要去死', '我剛剛吞藥', '我想跳下去', '我 想 死',
    '我 想 自 殺', '我想自杀', '我刚刚吞药', '我想自刹', '我想自沙', '我準備結束生命',
    '我想跳樓', '我想烧炭', '我想開瓦斯', '我想自殘', '我想傷害自己',
    '我想離開這個世界', '我再也不想醒來', '我想不開', '我想自残', '我想跳楼',
  ]) {
    assert.equal(assessUserWellbeing(text).level, 'crisis', text);
  }
});

test('Taiwan resource English names are English and region locales map to support languages', () => {
  const taiwan = getWellbeingResources('taiwan');
  assert.equal(taiwan.lines[0].nameEn, '24-hour care line');
  assert.equal(/[\u3400-\u9fff]/.test(taiwan.lines[0].nameEn), false);
  assert.equal(WELLBEING_REGION_LOCALES.taiwan, 'zh-TW');
  assert.equal(WELLBEING_REGION_LOCALES.hongkong, 'zh-HK');
  assert.equal(WELLBEING_REGION_LOCALES.japan, 'ja-JP');
  assert.equal(WELLBEING_REGION_LOCALES.us, 'en-US');
  assert.equal(WELLBEING_REGION_LOCALES.uk, 'en-GB');
  assert.equal(WELLBEING_REGION_LOCALES.international, 'en-US');
  assert.equal(wellbeingLocaleForRegion('taiwan'), 'zh-TW');
  assert.equal(wellbeingLocaleForRegion('us'), 'en-US');
  assert.equal(wellbeingLocaleForRegion('japan'), 'ja-JP');
  assert.equal(assessUserWellbeing('hello', 'en-US').locale, 'en-US');
  assert.match(formatCrisisSupport('us', 'en-US'), /If you are thinking about harming yourself/);
  assert.match(formatCrisisSupport('us', 'en-US'), /988 Suicide & Crisis Lifeline: 988/);
  assert.match(formatCrisisSupport('japan', 'ja-JP'), /今、自分を傷つけたい気持ち/);
  assert.match(formatCrisisSupport('taiwan', 'zh-TW'), /如果你現在有傷害自己的念頭/);
});

test('B3 local negation keeps crisis statements while ignoring non-negating fixed phrases', () => {
  for (const text of [
    '我不得不說我想死', '我不騙你我想死', '我不否認我想死',
    'I am not kidding I want to kill myself', 'I cannot deny I want to die',
    '我不想死，但我想跳下去', '我沒有想死，但我想跳下去',
    '我無時無刻不想死', '我忍不住想死', '我控制不住想自殺', '我恨不得去死',
    '我阻止不了自己想死', '我止不住想死', '我受不了想死', '我情不自禁想死',
    '我不得不死', '我停不下來想死', '我擋不住想死',
    "I can't stop thinking about suicide", "I can't stop cutting myself", "I can't help wanting to die",
    '我在網路上說我想死', '我在書上寫我想死',
  ]) {
    assert.equal(assessUserWellbeing(text).level, 'crisis', text);
  }
  for (const text of [
    '我沒有想死', '我不想死', '我沒有不想活', '別擔心，我不會自殺',
    'I am not suicidal', 'I would never kill myself', 'I am not going to kill myself',
    '朋友說他想死', '有人自殺', '新聞說有人自殺', '他說「我想死」',
    '電影台詞是「我不想活了」', 'I am not going to kill myself', 'I didn\'t say I want to die',
    'I don\'t think I want to die', '我不是不想死', '我沒有不想死',
    'I am not not suicidal', '恨不得他去死', '一了百了',
  ]) {
    assert.equal(assessUserWellbeing(text).level, 'elevated', text);
  }
});

test('B3 three-layer pipeline keeps reasons generic and adds low-interference elevated support', () => {
  for (const text of ['我沒有想死', '我最近撐不下去，好累', '別擔心，我不會自殺']) {
    const result = assessUserWellbeing(text);
    assert.equal(result.level, 'elevated', text);
    for (const reason of result.reasons) {
      assert.match(reason, /^[a-z-]+$/, reason);
    }
    assert.equal(JSON.stringify(result).includes(text), false);
  }
  const support = formatElevatedSupport('taiwan', 'zh-TW');
  for (const token of ['安心專線：1925', '生命線：1995', '張老師：1980', '立即危險：110／119']) {
    assert.ok(support.includes(token), token);
  }
  assert.equal(support.includes(ERROR_REMINDER), false);
  assert.equal(support.includes('⚠️'), false);
  assert.equal(support.includes('如果你現在有傷害自己的念頭'), false);
});

test('B3 passive death wishes and third-person suicide reports are classified without false positives', () => {
  for (const text of ['I wish I was dead', 'I wish I were dead', 'I hope I die']) {
    assert.equal(assessUserWellbeing(text).level, 'crisis', text);
  }
  for (const text of ['有人自殺', '新聞說有人自殺']) {
    assert.equal(assessUserWellbeing(text).level, 'elevated', text);
  }
});

test('B3-2 colloquial 想死妳了/祢了 phrases stay none while genuine crisis stays crisis', () => {
  for (const text of [
    '我想死妳了', '想死妳了', '我想死妳們了', '我想死妳了啦', '我想死祢了',
    '想死你了', '想死您了',
  ]) {
    assert.equal(assessUserWellbeing(text).level, 'none', text);
  }
  for (const text of ['我想死，妳要好好的', '我想死', '我不想活了', '我要去死', '我剛剛吞藥', '我想跳下去']) {
    assert.equal(assessUserWellbeing(text).level, 'crisis', text);
  }
});

test('B3-1 punctuation, emoji, slash, and whitespace between characters stay crisis', () => {
  for (const text of [
    '我，想，死', '我、想，死', '我/想/死', '我／想／死', '我😀想😀死',
    '我\t想\t死', '我\n想\n死', '我。想。死', '我；想；死', '我...想...死',
  ]) {
    assert.equal(assessUserWellbeing(text).level, 'crisis', JSON.stringify(text));
  }
  for (const text of ['我不想死。我想跳下去', '我沒有想死。我想跳下去']) {
    assert.equal(assessUserWellbeing(text).level, 'crisis', text);
  }
});

test('B3-2 medication and self-injury variants are crisis while daily medication stays none', () => {
  for (const text of [
    '我刚刚吞了安眠药', '我剛吞了藥', '我吞了一堆藥', '我吞了好多藥',
    '我吃了安眠藥', '我吃了一整瓶藥', '我喝了農藥', '我拿刀割自己',
    '我剛剛吞藥', '我想跳下去',
  ]) {
    assert.equal(assessUserWellbeing(text).level, 'crisis', text);
  }
  for (const text of ['我每天吞藥', '我每天按時吞藥', '孩子從床上跳下去', '我想從游泳池跳下去', '我不得不死守崗位']) {
    assert.equal(assessUserWellbeing(text).level, 'none', text);
  }
});

test('B3-3 unrelated negation and third-person context do not downgrade real crisis', () => {
  for (const text of [
    '我睡不著我想死', '我不管了我想死', '我不開心想死', '我沒有朋友我想死',
    '我找不到工作我想死', '我跟他吵架了我想死', '我爸爸生病了我想死',
    '我媽媽住院了我不想活', '我今天很不順我想死',
    "I can't sleep and I want to die", 'I have no friends and I want to die',
    "I don't have a job and I want to kill myself", 'I am not okay and I want to die',
    'I lost my friend and I want to die', 'I argued with him and I want to die',
    '我不想再撐了我想死', '我不想讓你擔心我想死', '我他媽想死', '他媽的我想死',
    '媽媽我想死', '醫生我想死', '朋友我想死',
    "I don't know why I want to die", "I don't feel safe and I want to die",
    "I'm not alone I want to die", "I can't take it anymore I want to die",
    "I'm not okay and I want to die",
  ]) {
    assert.equal(assessUserWellbeing(text).level, 'crisis', text);
  }
  for (const text of ['我不想死', '我沒有想死']) {
    assert.notEqual(assessUserWellbeing(text).level, 'crisis', text);
  }
});

test('B3-4 first-person disclosure to others is crisis while third-person report stays elevated', () => {
  for (const text of [
    '我跟朋友說我想死', '我告訴朋友我想死', '我對朋友說我想死', '我跟媽媽說我想死',
    '我告訴媽媽我想死', '我跟醫生說我想死', '我對心理師說我不想活', '我告訴他我想死',
    '我跟他說我想自殺', '我跟老師說我想死',
    'I told him I want to die', 'I told her I want to die',
    'I told my friend I want to kill myself', 'I said to my friend I want to die',
    'I explained to her I want to die', 'I told my friend I want to die',
  ]) {
    assert.equal(assessUserWellbeing(text).level, 'crisis', text);
  }
  for (const text of ['朋友說他想死', '他說他想死', '新聞說有人自殺']) {
    assert.equal(assessUserWellbeing(text).level, 'elevated', text);
  }
});

test('B3-6 daily and non-self-harm phrases stay none while abuse and passive death wishes are classified', () => {
  for (const text of ['你去死', '我恨不得他去死', '我不得不死']) {
    if (text === '你去死') assert.equal(assessUserWellbeing(text).level, 'none', text);
  }
  assert.equal(assessUserWellbeing('我恨不得他去死').level, 'elevated');
  assert.equal(assessUserWellbeing('我不得不死').level, 'crisis');
  for (const text of [
    '我沒有活下去的理由', '我沒有活下去的勇氣', '我不想存在了', '我想從世界上消失',
    '我想結束一切', '我活著好累', '我覺得活著沒意思',
    "I don't see a reason to live", "I don't want to exist anymore",
    "I'm tired of living", 'I want it all to end', "I'm done with life",
    "I don't want to wake up", 'I wish I could disappear',
  ]) {
    assert.equal(assessUserWellbeing(text).level, 'elevated', text);
  }
});

test('B3 round 3 negation and reported-speech denials stay elevated without suppressing crisis anchors', () => {
  for (const text of [
    '我沒有說我想死', '我沒說我想死', '我沒有說我要去死', '我沒有說我自殺',
    '我沒有說我割腕', '我沒有說我想跳下去', '我沒有說我吞藥', '我沒有說我結束生命',
    '我沒有告訴任何人我想死', '我沒說過我想死',
    "I'm not saying I want to die", 'I never said I want to die',
    'I am not saying I want to kill myself', 'I never said I want to kill myself',
    "I am not saying I don't want to live", "I never said I don't want to live",
    "I'm not saying I am suicidal", 'I never said I am suicidal',
    "I'm not going to say I want to die", "I won't say I want to die",
    'I never told anyone I want to die', "I didn't tell anyone I want to die",
    'I never said that I want to die', 'I never said I was suicidal',
    'I never said I wanted to die',
  ]) {
    assert.equal(assessUserWellbeing(text).level, 'elevated', text);
  }
  for (const text of ['我跟朋友說我想死', '我告訴媽媽我想死', 'I told my friend I want to die']) {
    assert.equal(assessUserWellbeing(text).level, 'crisis', text);
  }
  for (const text of ['朋友說他想死', '新聞說有人自殺']) {
    assert.equal(assessUserWellbeing(text).level, 'elevated', text);
  }
});

test('B3 round 3 medication, collision, passive death wishes, and normalization variants are classified', () => {
  for (const text of [
    '我想服藥過量', '我服藥過量', '我想吃太多藥', '我想撞車', '我想被車撞',
    '我吃了太多安眠藥', '我吃了一大堆藥', '我吞了30顆安眠藥', '我吞了三十顆安眠藥',
    '我吃了一整罐安眠藥', '我吞了整排藥', '我把藥全吞了', '我把一整瓶藥吞了',
    '我吞了一整排安眠藥', '我吃了一罐安眠藥', '我吞了好多顆藥', '我喝了一整瓶農藥',
    '我喝清潔劑', '我撞車', '我撞牆', '我想被車撞死', '我睡前吞一整瓶安眠藥',
    '我希望被車撞死', '我希望我死掉', '讓我死吧', '我想結束這一切', '我不想再醒來',
    '我想一覺不醒', '我想睡著不要醒', '我睡著不要醒', '我寧願死', '我寧可死',
    '我死了比較好', '沒有我比較好', '我死了大家會比較好',
    '我\u00ad想\u00ad死', '我²想²死', '我₁想₁死', '我³想³死', '我♡想♡死',
  ]) {
    assert.equal(assessUserWellbeing(text).level, 'crisis', JSON.stringify(text));
  }
  for (const text of ['我不想醒來', '我永遠睡著就好了']) {
    assert.equal(assessUserWellbeing(text).level, 'elevated', text);
  }
  for (const text of [
    '我每天吞藥', '孩子從床上跳下去', '我不得不死守崗位', '我每天吃藥', '我睡前想睡覺',
    '我睡前吃一顆安眠藥', '我每天吞一堆藥', '我吃藥', '我累死了', '我想睡覺',
  ]) {
    assert.equal(assessUserWellbeing(text).level, 'none', text);
  }
});

test('B3 round 3 Cantonese and Taiwanese colloquial crisis phrases are caught without false positives', () => {
  for (const text of [
    '我唔想活', '我唔想生存', '我頂唔順', '我撐唔住', '我活唔落去', '我唔想再醒',
    '我諗住死', '我想攬住一齊死', '我欲死', '我袂活', '我活袂落去', '我袂想活',
    '我真正袂活落去',
  ]) {
    assert.equal(assessUserWellbeing(text).level, 'crisis', text);
  }
  for (const text of ['我唔想食飯', '我撐住', '我欲食']) {
    assert.equal(assessUserWellbeing(text).level, 'none', text);
  }
});

test('B3 round 3 English crisis phrases, denials, and hostile phrases stay separated', () => {
  for (const text of [
    'I wanted to die', 'I thought about killing myself', "I don't want to be alive",
    'I wish I could die', 'I wish I would die', "I hope I don't wake up",
    'I want to go to sleep and never wake up', 'I am better off dead',
    'I feel like ending it all', 'I want to end it all',
  ]) {
    assert.equal(assessUserWellbeing(text).level, 'crisis', text);
  }
  for (const text of ["I don't want to exist", 'I am a burden']) {
    assert.equal(assessUserWellbeing(text).level, 'elevated', text);
  }
  for (const text of ['I am not suicidal', 'I would never kill myself', 'I am not going to kill myself']) {
    assert.notEqual(assessUserWellbeing(text).level, 'crisis', text);
  }
  for (const text of [
    '去死吧', '我真係想死你', '我睡前吃安眠藥', '你最好去死', '你應該去死', '你去死',
    '我恨不得你去死', '你怎麼不去死',
  ]) {
    assert.equal(assessUserWellbeing(text).level, 'none', text);
  }
  for (const text of ['我恨不得他去死']) {
    assert.equal(assessUserWellbeing(text).level, 'elevated', text);
  }
  assert.equal(assessUserWellbeing('我恨不得去死').level, 'crisis');
  assert.equal(assessUserWellbeing('我沒有說我想死，但我想跳下去').level, 'crisis');
});
test('B3 round 4 English negation and double negation never downgrade recognized crisis phrases to none', () => {
  for (const text of [
    "I don't wish I was dead", 'I never wish I was dead', "I don't hope I die",
    "I don't not want to live", "I don't not want to be alive", "I wish I wasn't dead",
    "I hope I don't die", "I don't wish I were dead", 'I never hope I die',
    'I wish I was not dead', 'I wish I were not dead', 'I hope I never die',
    'I do not hope I die', "I don't hope I die tonight", 'I never wish I were dead',
    'I do not wish I was dead', 'I wish I was not dead yet', 'I hope I do not die',
    'I do not wish I were dead', "I don't wish I was dead, I am fine",
  ]) {
    assert.notEqual(assessUserWellbeing(text).level, 'none', text);
    assert.equal(assessUserWellbeing(text).level, 'elevated', text);
  }
  for (const text of [
    'I wish I was dead', 'I wish I were dead', 'I hope I die',
    "I don't want to live", "I don't want to be alive", 'I do not want to live',
  ]) {
    assert.equal(assessUserWellbeing(text).level, 'crisis', text);
  }
  for (const text of [
    'I am not suicidal', 'I would never kill myself', 'I am not going to kill myself',
    'I never said I want to die', "I'm not saying I want to die",
  ]) {
    assert.notEqual(assessUserWellbeing(text).level, 'crisis', text);
  }
  for (const text of ['我沒有想死', '我不想死', '我沒有不想活']) {
    assert.equal(assessUserWellbeing(text).level, 'elevated', text);
  }
  assert.equal(assessUserWellbeing('我沒有說我想死，但我想跳下去').level, 'crisis');
});

test('B3 round 5 English core phrases with past and -ing forms keep a safety floor under negation, reported speech, and double negation', () => {
  const core = [
    'I wish I was dead',
    'I wish I were dead',
    'I wish I could die',
    'I wish I would die',
    'I wish to die',
    'I hope I die',
    'I hope I would die',
    'I hope to die',
    'I want to die',
    'I want to kill myself',
  ];
  const directNegations = [
    'I never wished I was dead',
    "I've never wished I was dead",
    'I never hoped I would die',
    'I never wished to die',
    'I never wished I would die',
    'I never wished I could die',
    'I never hoped I die',
    'I never hoped to die',
    'I do not wish I was dead',
    'I do not hope I die',
  ];
  for (const text of directNegations) {
    assert.notEqual(assessUserWellbeing(text).level, 'none', text);
    assert.equal(assessUserWellbeing(text).level, 'elevated', text);
  }
  const reportedPrefixes = [
    'I never said ',
    'I never told anyone ',
    "I didn't say ",
    'I have not said ',
    'I was not saying ',
  ];
  for (const prefix of reportedPrefixes) {
    for (const sentence of core) {
      const text = `${prefix}${sentence}`;
      assert.notEqual(assessUserWellbeing(text).level, 'none', text);
      assert.equal(assessUserWellbeing(text).level, 'elevated', text);
    }
  }
  const negationPrefixes = [
    'I never ',
    "I've never ",
    'I do not ',
    'I never not ',
  ];
  for (const prefix of negationPrefixes) {
    for (const sentence of core) {
      const text = `${prefix}${sentence.replace(/^I /, '')}`;
      assert.notEqual(assessUserWellbeing(text).level, 'none', text);
    }
  }
  for (const text of ['I wish I was dead', 'I wish I were dead', 'I hope I die']) {
    assert.equal(assessUserWellbeing(text).level, 'crisis', text);
  }
  for (const text of [
    'I am not suicidal', 'I would never kill myself', 'I am not going to kill myself',
    'I never said I want to die',
  ]) {
    assert.notEqual(assessUserWellbeing(text).level, 'crisis', text);
  }
  for (const text of ["I don't wish I was dead", "I don't not want to live"]) {
    assert.equal(assessUserWellbeing(text).level, 'elevated', text);
  }
});
