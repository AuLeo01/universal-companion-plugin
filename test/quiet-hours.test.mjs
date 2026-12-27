import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatQuietHoursRange, parseQuietHoursReply, parseQuietHoursRequest,
  proposeQuietHoursMessage, quietHoursClarificationMessage, quietHoursKeptMessage,
  quietHoursPendingClarificationMessage, quietHoursUpdatedMessage,
} from '../src/quiet-hours.mjs';

const current = { start: '22:30', end: '07:30' };

test('quiet-hours update, clarification, and candidate replies use the current wording', () => {
  assert.equal(proposeQuietHoursMessage('23:00', '08:00'), '那晚上23:00到隔天08:00不吵你，可以嗎？');
  assert.equal(proposeQuietHoursMessage('22:30', '07:30'), '那晚上22:30到隔天07:30不吵你，可以嗎？');
  assert.equal(formatQuietHoursRange('21:00', '06:00'), '晚上21:00到隔天06:00');
  assert.equal(formatQuietHoursRange('13:00', '14:00'), '13:00到14:00');
  const updated = quietHoursUpdatedMessage('23:00', '08:00');
  assert.match(updated, /安靜時段改成晚上23:00到隔天08:00/);
  assert.match(updated, /只會暫停主動聯繫、自動發文與推送/);
  assert.match(updated, /還是會回覆/);
  assert.match(updated, /要再改/);
  assert.match(updated, /安靜時段改成 23:00 到 07:00/);
  assert.match(updated, /以後晚上十一點後不要吵我/);
  assert.match(updated, /深夜不要打擾我，23:00 到 07:00/);
  assert.match(quietHoursKeptMessage('22:30', '07:30'), /維持晚上22:30到隔天07:30/);
  const clarify = quietHoursClarificationMessage();
  assert.match(clarify, /安靜時段沒有改/);
  assert.match(clarify, /安靜時段改成 23:00 到 07:00/);
  assert.match(clarify, /以後晚上十一點後不要吵我/);
  assert.match(clarify, /深夜不要打擾我，23:00 到 07:00/);
  const pendingClarify = quietHoursPendingClarificationMessage();
  assert.match(pendingClarify, /不算同意/);
  assert.match(pendingClarify, /候選已取消/);
  assert.match(pendingClarify, /可以/);
  assert.match(pendingClarify, /好/);
  assert.match(pendingClarify, /確定/);
  assert.match(pendingClarify, /安靜時段改成 23:00 到 07:00/);
  assert.match(pendingClarify, /以後晚上十一點後不要吵我/);
  assert.match(pendingClarify, /深夜不要打擾我，23:00 到 07:00/);
});

test('fixed pattern 1 accepts a full range with 24-hour and period times', () => {
  const cases = [
    ['安靜時段改成 23:00 到 07:00', '23:00', '07:00'],
    ['安靜時段改成23:00到07:00', '23:00', '07:00'],
    ['  安靜時段改成 23：00 到 07：00。  ', '23:00', '07:00'],
    ['安靜時段改成 7:00 到 23:15！', '07:00', '23:15'],
    ['安靜時段改成晚上十一點到上午七點', '23:00', '07:00'],
    ['安靜時段改成晚上11點到上午7點半', '23:00', '07:30'],
    ['安靜時段改成下午一點到下午三點', '13:00', '15:00'],
    ['安靜時段改成下午1點一刻到晚上9點三刻', '13:15', '21:45'],
    ['安靜時段改成晚上十二點到上午七點', '00:00', '07:00'],
    ['安靜時段改成上午十二點到下午十二點', '00:00', '12:00'],
    ['安靜時段改成晚上11點20分到上午7點整', '23:20', '07:00'],
  ];
  for (const [text, start, end] of cases) {
    const parsed = parseQuietHoursRequest(text, current);
    assert.deepEqual(parsed, {
      status: 'clear', start, end, changedStart: true, changedEnd: true,
    }, text);
  }
});

test('fixed pattern 2 changes only the start time and keeps the current end time', () => {
  for (const [text, start] of [
    ['以後晚上十一點後不要吵我', '23:00'],
    ['以後晚上11點後不要吵我', '23:00'],
    ['以後晚上11點後不要吵我。', '23:00'],
    ['以後下午一點半後不要吵我', '13:30'],
    ['以後上午七點後不要吵我', '07:00'],
    ['以後 23:00 後不要吵我', '23:00'],
  ]) {
    assert.deepEqual(parseQuietHoursRequest(text, current), {
      status: 'clear', start, end: '07:30', changedStart: true, changedEnd: false,
    }, text);
  }
  assert.deepEqual(parseQuietHoursRequest('以後上午七點半後不要吵我', current), {
    status: 'unclear', reason: 'empty-range',
  });
});

test('fixed pattern 3 accepts a full range after the fixed opening phrase', () => {
  for (const [text, start, end] of [
    ['深夜不要打擾我，23:00 到 07:00', '23:00', '07:00'],
    ['深夜不要打擾我, 23:00 到 07:00。', '23:00', '07:00'],
    ['深夜不要打擾我，晚上十一點到上午七點', '23:00', '07:00'],
    ['  深夜不要打擾我，晚上11點到上午7點半！ ', '23:00', '07:30'],
    ['深夜不要打擾我，下午一點到下午三點', '13:00', '15:00'],
  ]) {
    assert.deepEqual(parseQuietHoursRequest(text, current), {
      status: 'clear', start, end, changedStart: true, changedEnd: true,
    }, text);
  }
});

test('fixed patterns reject an equal start and end', () => {
  assert.deepEqual(parseQuietHoursRequest('安靜時段改成 23:00 到 23:00', current),
    { status: 'unclear', reason: 'empty-range' });
  assert.deepEqual(parseQuietHoursRequest('深夜不要打擾我，晚上十一點到晚上11點', current),
    { status: 'unclear', reason: 'empty-range' });
});

test('non-fixed quiet-hours or time talk asks for clarification without guessing', () => {
  for (const text of [
    '晚上11點到隔天早上8點不要吵我',
    '安靜時段改成晚上11點到隔天早上7點',
    '安靜時段改到23:00',
    '安靜時段改成晚一點',
    '安靜時段不要改',
    '安靜時段先不要改',
    '安靜時段不要改成8:00到10:00',
    '安靜時段要不要改成23:00到07:30？',
    '以後晚上十一點不要吵我',
    '深夜不要打擾我 23:00 到 07:00',
    '23:00到07:00不要吵我',
    '安靜時段8:00到10:00，晚上11點到隔天8:00',
    '明天8:00到10:00要調整投影片，安靜時段改成23:00到8:00',
    '不要吵我',
  ]) {
    assert.deepEqual(parseQuietHoursRequest(text, current),
      { status: 'unclear', reason: 'not-fixed-phrase' }, text);
  }
});

test('polite do-not-disturb clues clarify without catching unrelated chat', () => {
  for (const text of [
    '請勿打擾', '請勿打擾我', '勿打擾', '勿打擾我',
    '不要打擾', '別打擾', '晚上不要打擾', '夜間不要打擾',
    '不要打擾我了', '不要打擾我啦', '不要吵我了', '不要吵我啦',
    '別吵我了', '不要吵我好不好',
    '別打擾了', '請勿打擾了', '勿打擾了', '不要打擾我啊', '別打擾我喔',
    '不要打擾我嘛', '不要吵我嘛', '不要打擾我囉', '不要打擾我唷', '不要打擾我呦',
    '不要打擾我耶', '不要打擾我欸', '不要打擾我嗎', '不要打擾我一下', '不要打擾我了謝謝',
    '不要打擾我了謝謝。',
    '不要打擾我了謝謝你', '不要打擾我謝謝你', '不要打擾謝謝你',
    '不要打擾我嘛謝謝你', '不要打擾我一下謝謝你',
    '不要打擾我了感謝', '不要打擾我了感謝你',
    '請勿打擾謝謝你', '勿打擾謝謝你', '不要打擾我一下下',
  ]) {
    assert.deepEqual(parseQuietHoursRequest(text, current),
      { status: 'unclear', reason: 'not-fixed-phrase' }, text);
  }
  for (const text of [
    '不要打擾他', '不要打擾她', '不要打擾別人', '不要打擾我朋友', '不要打擾他了',
    '請勿打擾模式怎麼關', '勿打擾貼圖', '勿擾模式怎麼關', '免打擾模式怎麼關', '靜音模式怎麼關',
  ]) {
    assert.deepEqual(parseQuietHoursRequest(text, current), { status: 'none' }, text);
  }
});

test('day-shift and broader period ranges alone are ordinary chat, while vague changes clarify without becoming fixed patterns', () => {
  for (const text of [
    '改成晚一點',
    '改晚一點',
    '調整成晚一點',
    '改成再晚一點',
    '改再晚一點',
    '調整成再早一點',
    '改得晚一點',
    '改成往後一點', '改往後一點', '調整成延後一點', '改提前一點', '改成延遲一點',
    '改得更早', '改成更早', '時間晚一點', '時間再晚一點',
    '時間晚一點點', '改成往後', '改成延後', '改延後', '改提前',
    '時間晚一點，可以嗎', '改成往後一點吧',
    '改晚一點可以嗎', '改延後一點可以嗎', '改成往後一點可以嗎',
    '時間晚一點可以嗎', '時間晚一點可以嗎？', '時間晚一點行嗎', '時間晚一點可不可以',
    '改晚一點好嗎', '改晚一點好不好', '改晚一點可以嗎謝謝', '改晚一點好嘛', '改晚一點行不行',
    '改晚一點對嗎', '改晚一點對不對', '時間晚一點如何', '時間晚一點怎樣',
  ]) {
    assert.deepEqual(parseQuietHoursRequest(text, current),
      { status: 'unclear', reason: 'not-fixed-phrase' }, text);
  }
  assert.deepEqual(parseQuietHoursRequest('安靜時段改成 23:00 到 07:00', current), {
    status: 'clear', start: '23:00', end: '07:00', changedStart: true, changedEnd: true,
  });
  assert.deepEqual(parseQuietHoursRequest('安靜時段改成晚上11點到隔天早上7點', current),
    { status: 'unclear', reason: 'not-fixed-phrase' });
});

test('unrelated chat is not treated as a quiet-hours request', () => {
  for (const text of [
    '今天天氣不錯', '今天可以做什麼？', '我不要吃這個', '嗯，今天天氣不錯',
    '我今天有一點累', '我想吃一點東西', '我晚一點再回你', '我有三點建議',
    '第3點很重要', '比分1:20', '圖書館很安靜', '深夜食堂很好看', '手機靜音了',
    '別吵醒他', '不打擾你了', '改晚班',
    '8:00到10:00要開會', '明天8:00到10:00要開會', '明天8點到10點要開會',
    '8:00到10:00要調整開會時間',
    '晚上11點到隔天早上8點', '晚上11點到早上8點',
    '23:00到次日7:00', '23:00到隔天7:00', '23:00到隔日7:00',
    '晚上11點到凌晨1點', '晚上11點到半夜1點',
    '下午1點到傍晚5點', '明天8:00到隔天10:00',
    '晚上十一點到早上八點',
    '我時間晚一點再回你', '時間晚一點再回你', '時間晚一點了',
    '時間早一點比較好', '時段晚一點再說',
    '改延遲交件', '改提前下班', '改往後坐', '改延後付款', '改提早出門', '改更早起床',
    '時間晚一點下班', '時間晚一點點下班', '時間早一點出門', '時段晚一點開始',
    '改晚一點下班', '改成早一點下班', '調整晚一點開始', '改成往後延',
    '改成延後處理', '改成提前準備', '改得更早出門', '改成更早出門',
    '時間早一點叫我', '時段晚一點再訂', '改成往後延一天', '改成晚一點見',
    '時間晚一點見', '晚一點點下班',
    '時間晚一點，我晚點回你', '時間晚一點，我再出門', '時間晚一點，比較不塞車',
    '時間早一點，比較好', '時段晚一點，再說', '時間晚一點 我晚點回你',
    '時間晚一點！我晚點回你', '時間晚一點。我晚點回你', '時間晚一點了，謝謝',
    '', '   ',
  ]) {
    assert.deepEqual(parseQuietHoursRequest(text, current), { status: 'none' }, text);
  }
});

test('quiet-hours candidate replies accept only exact agreement and treat other acknowledgements as clarification', () => {
  for (const text of ['可以', '好', '確定', '可以。', '可以！', '好！', '確定。', '  可以  ']) {
    assert.equal(parseQuietHoursReply(text), 'agree', text);
  }
  for (const text of [
    '不要', '不行', '不好', '不用', '取消', '維持原樣', '維持原本', '維持原本就好',
    '維持現狀', '不要改', '先不要改', '不要調整', '不是', 'no',
    '不要這個時間', '不要這時間', '不要這個時段', '不要這個區間',
    '不要8:00到10:00', '不要8:00到10:00，太早了', '不要23:00到8:00，太晚了',
    '不要，8:00到10:00', '不好，8:00到10:00',
    '太早了，不要', '太晚了，不要', '太早了', '先不要，謝謝', '不要，謝謝',
    '不用，謝謝', '不要改太多', '不要改太多，謝謝', '不要改太快', '不要改太大',
    '不要改時間', '不要調整時間', '不要換時間', '先不要改時間', '不要變更時間',
    '不要動時間', '時間不要改', '時段不要調整', '區間不要換', '安靜時段不要改',
    '安靜時段先不要改',
    '不要改了吧', '先不要改了吧', '不要改時間了吧', '不要調整時間了吧',
    '不要改這個', '不要改它', '不要這個',
    '不改', '先別改', '先不用', '不改時間', '不要改動', '不要更改', '不要修改',
    '不要變更', '我不要改時間', '我不想改時間', '這個時間不要改', '這個時段不要調整',
    '這個時間別動', '算了', '先不用了', '太早了呢',
    '先不改', '先不改時間', '先不改了吧', '先不調整', '暫時不改', '暫且不改',
    '不要改設定', '不要改這個設定', '我不要改這個設定', '這個設定不要改', '設定不要改',
    '安靜時段設定不要改', '這個設定先不改',
    '算了啦', '算了吧', '算了喔', '算了呀',
    '我不要改時間，謝謝', '這個時間不要改，謝謝', '不改時間，謝謝',
    '不要更改時間，謝謝', '這個時間別動，謝謝',
    '我不要改這個', '這個不要改', '這個別動', '先別改這個',
    '暫時不用了', '暫時不用了，謝謝', '暫且不用了', '暫時不要了',
    '先不想改', '暫時不想改', '先不想要', '暫時不想要',
    '這個設定不要改太多', '這個時間不要改太多', '安靜時段不要改太多',
    '時間不要改太多', '這個設定先不要改太多', '先不用了，謝謝',
  ]) {
    assert.equal(parseQuietHoursReply(text), 'deny', text);
  }
  for (const text of [
    '晚一點', '再晚一點', '早一點', '往後一點', '延後一點', '提前一點',
    '晚一點啦', '晚一點吧', '晚一點啊', '晚一點喔', '晚一點呢',
    '晚一點點', '早一點點', '稍微晚一點點', '稍微再早一點', '晚一點啦，謝謝',
    '晚一點了，謝謝', '晚一點了，感謝', '晚一點了謝謝', '晚一點了啦', '晚一點了吧',
    '好吧', '好的', '好啊', '好喔', '好呀', '嗯', '嗯嗯', '對', '對的', '對呀',
    '是', '是的', '是喔', '沒問題', '沒錯', '同意', 'OK', 'okay', 'yes',
    '可以喔', '可以吧', '可以呀', '可以的', '好的，謝謝', '可以，謝謝', '好啊！',
    '可以？', '好？', '確定？', '可以?', '可以…',
  ]) {
    assert.equal(parseQuietHoursReply(text), 'clarify', text);
  }
  assert.equal(parseQuietHoursReply('今天晚上吃什麼'), 'unknown');
  assert.equal(parseQuietHoursReply(''), 'unknown');
});

test('quiet-hours replies require a short whole-sentence answer', () => {
  for (const text of [
    '今天可以做什麼？', '嗯，今天天氣不錯', '我不要吃這個', '太早了，我還沒睡',
    '我確定今天要出門', '可以嗎',
    '電影有點長', '這個不好', '不要改天再約', '不要改密碼', '不用設定鬧鐘',
    '時間晚一點了', '時間晚一點了，謝謝', '晚一點了',
  ]) {
    assert.equal(parseQuietHoursReply(text), 'unknown', text);
  }
  assert.equal(parseQuietHoursReply('不要。'), 'deny');
});
