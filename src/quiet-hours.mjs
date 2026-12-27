// Pure helpers for changing the quiet-hours setting from chat. The chat
// request parser is intentionally strict: only three fixed sentence patterns
// are accepted, anchored to the whole message, and the local host writes a
// matching range directly. Anything else that looks like a quiet-hours clue or
// a time-change clue asks for clarification instead of guessing; a bare time
// range without such a clue is ordinary chat. When a candidate exists, only an
// immediate whole-sentence 可以 / 好 / 確定 reply writes it; any other reply
// drops the candidate.

const PERIOD_SOURCE = '(?:上午|下午|晚上)';
const NUMBER_SOURCE = '[零〇一二兩两三四五六七八九十\\d]+';
const MINUTE_SOURCE = `(?:半|一刻|三刻|整|(?:${NUMBER_SOURCE})\\s*分?)`;
const COLON_TIME_SOURCE = '(?:[01]?\\d|2[0-3]):[0-5]\\d';
const POINT_TIME_SOURCE = `${PERIOD_SOURCE}\\s*${NUMBER_SOURCE}\\s*[點点](?:\\s*${MINUTE_SOURCE})?`;
const TIME_SOURCE = `(?:${COLON_TIME_SOURCE}|${POINT_TIME_SOURCE})`;
const TRAILING_PUNCT = '[\\s，。！？!?、,.~～…；;：:]*';
const CN_DIGITS = Object.freeze({
  零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 两: 2, 三: 3, 四: 4, 五: 5,
  六: 6, 七: 7, 八: 8, 九: 9,
});

const FIXED_RANGE_PATTERN = new RegExp(
  `^\\s*安靜時段\\s*改成\\s*(${TIME_SOURCE})\\s*到\\s*(${TIME_SOURCE})${TRAILING_PUNCT}$`,
  'u',
);
const FIXED_SINGLE_PATTERN = new RegExp(
  `^\\s*以後\\s*(${TIME_SOURCE})\\s*後不要吵我${TRAILING_PUNCT}$`,
  'u',
);
const FIXED_NIGHT_PATTERN = new RegExp(
  `^\\s*深夜不要打擾我\\s*[，,]\\s*(${TIME_SOURCE})\\s*到\\s*(${TIME_SOURCE})${TRAILING_PUNCT}$`,
  'u',
);
// Only strong quiet-hours phrases count as a clue. Everyday words like
// 安靜, 深夜, 靜音, 別吵 or 不打擾 are left to normal chat, and a bare
// 一點/三點/第3點 or clock time must not trigger a clarification. Phrases
// such as 不要打擾他 are ordinary chat, so all 打擾 forms allow only
// trailing particles, softeners, or a question tag before a sentence or
// punctuation boundary, never a third-person object such as 他／她／別人／朋友.
const QUIET_CLUE_BOUNDARY = '(?=$|[\\s，。！？!?、,.~～…；;：:])';
const QUIET_CLUE_SELF_BOUNDARY = '(?=(?:了|啦|啊|呀|喔|哦|吧|呢|嘛|囉|唷|呦|耶|欸|嗎|一下下|一下|謝謝你|謝謝|感謝你|感謝|好嗎|好不好)*(?:$|[\\s，。！？!?、,.~～…；;：:]))';
const QUIET_CLUE = new RegExp(
  '安靜時段|深夜不要打擾|'
  + `(?:(?:不要|別|不)打擾我|(?:不要|別|不)吵我|(?:不要|別|不)打擾|(?:請)?勿打擾(?:我)?)${QUIET_CLUE_SELF_BOUNDARY}|`
  + `勿擾${QUIET_CLUE_BOUNDARY}|免打擾${QUIET_CLUE_BOUNDARY}|靜音模式${QUIET_CLUE_BOUNDARY}`,
  'u',
);
// Clue-only time shapes are broader than the strict fixed patterns: they
// may use day-shift words and extra period names, but only ever lead to a
// clarification, never to a parsed quiet-hours update. A bare time range is
// not a clue by itself; it needs a quiet-hours phrase or a change verb.
const CLUE_PERIOD_SOURCE = '(?:早上|上午|凌晨|中午|下午|傍晚|晚上|半夜|夜間|夜晚)';
const DAY_SHIFT_SOURCE = '(?:隔天|次日|明天|隔日|後天|翌日)';
const CLUE_TIME_SOURCE = `(?:${DAY_SHIFT_SOURCE}\\s*)?(?:${COLON_TIME_SOURCE}|(?:${CLUE_PERIOD_SOURCE}\\s*)?${NUMBER_SOURCE}\\s*[點点](?:\\s*${MINUTE_SOURCE})?)`;
const CHANGE_TIME_CLUE = new RegExp(
  '(?:改成|改到|改為|調整成|調整到|設定成|設成|設到|換成|更改成|更改為|變更成|變更為)\\s*'
    + CLUE_TIME_SOURCE,
  'u',
);
const VAGUE_CHANGE_TAG = '(?:對不對|對嗎|可以嗎|可不可以|行不行|行嗎|好嗎|好不好|好嘛|如何|怎樣|啦|啊|呀|喔|哦|吧|呢|嘛|囉|唷|呦|耶|欸|嗎|一下下|一下|謝謝你|感謝你|謝謝|感謝)';
const VAGUE_CHANGE_END = `(?=(?:[\\s，,、；;：:。！？!?~～…]*${VAGUE_CHANGE_TAG})*(?:$|[\\s，,、；;：:。！？!?~～…]+$))`;
const VAGUE_CHANGE_CLUE = new RegExp(
  '(?:改(?:成|到|為)?|調整(?:成|到)?|更改(?:成|為)?|變更(?:成|為)?|設定(?:成|到)?|設(?:成|到)?|換成?)\\s*(?:'
    + `(?:(?:再|得|往後|延後|提前|提早|延遲|稍微|多|更)\\s*)*(?:早|晚)(?:一點點|一點|點|一些|些)${VAGUE_CHANGE_END}`
    + `|(?:往後|延後|提前|提早|延遲)(?:\\s*(?:一點點|一點|點|一些|些))?${VAGUE_CHANGE_END}`
    + `|(?:(?:再|得|稍微|多|更)\\s*)+(?:早|晚)${VAGUE_CHANGE_END}`
  + `)|(?:時間|時段)\\s*(?:(?:再|得|稍微|多|更)\\s*)*(?:早|晚)(?:一點點|一點|點|一些|些)${VAGUE_CHANGE_END}`,
  'u',
);

function normalizeText(value) {
  return String(value ?? '').normalize('NFKC').replace(/[\u200b-\u200d\ufeff]/g, '').trim();
}

function parseChineseNumber(raw) {
  const text = String(raw ?? '').trim();
  if (text === '') return null;
  if (/^\d+$/.test(text)) return Number(text);
  let total = 0;
  let current = 0;
  let sawDigit = false;
  for (const char of text) {
    if (char === '十') {
      const base = current === 0 ? 1 : current;
      total += base * 10;
      current = 0;
      sawDigit = true;
      continue;
    }
    if (!Object.hasOwn(CN_DIGITS, char)) return null;
    current = CN_DIGITS[char];
    sawDigit = true;
  }
  if (!sawDigit) return null;
  return total + current;
}

function parseMinute(raw) {
  const text = String(raw ?? '').trim();
  if (text === '') return 0;
  if (text === '半') return 30;
  if (text === '一刻') return 15;
  if (text === '三刻') return 45;
  if (text === '整') return 0;
  const cleaned = text.replace(/\s*分$/u, '').trim();
  const value = parseChineseNumber(cleaned);
  return Number.isInteger(value) && value >= 0 && value <= 59 ? value : null;
}

function parseTimeText(raw) {
  const text = String(raw ?? '').trim();
  const colon = /^([01]?\d|2[0-3]):([0-5]\d)$/u.exec(text);
  if (colon) {
    return { hour: Number(colon[1]), minute: Number(colon[2]) };
  }
  const point = new RegExp(`^(${PERIOD_SOURCE})\\s*(${NUMBER_SOURCE})\\s*[點点]\\s*(.*)$`, 'u').exec(text);
  if (!point) return null;
  const period = point[1];
  const hour = parseChineseNumber(point[2]);
  const minute = parseMinute(point[3]);
  if (hour === null || minute === null || hour < 1 || hour > 12) return null;
  let resolved;
  if (period === '上午') resolved = hour === 12 ? 0 : hour;
  else if (period === '下午') resolved = hour === 12 ? 12 : hour + 12;
  else resolved = hour === 12 ? 0 : hour + 12;
  return { hour: resolved, minute };
}

function formatHHMM(totalMinutes) {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const hours = Math.floor(normalized / 60);
  const minutes = normalized % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export function minutesToHHMM(totalMinutes) {
  return formatHHMM(totalMinutes);
}

function buildRangeResult(firstRaw, secondRaw) {
  const first = parseTimeText(firstRaw);
  const second = parseTimeText(secondRaw);
  if (first === null || second === null) return { status: 'unclear', reason: 'invalid-time' };
  const start = formatHHMM(first.hour * 60 + first.minute);
  const end = formatHHMM(second.hour * 60 + second.minute);
  if (start === end) return { status: 'unclear', reason: 'empty-range' };
  return { status: 'clear', start, end, changedStart: true, changedEnd: true };
}

function proposeRange(start, end) {
  const startHour = Number(start.slice(0, 2));
  const prefix = startHour >= 18 ? '晚上' : '';
  const crossesMidnight = start > end;
  return `${prefix}${start}${crossesMidnight ? '到隔天' : '到'}${end}`;
}

export function formatQuietHoursRange(start, end) {
  return proposeRange(start, end);
}

export function proposeQuietHoursMessage(start, end) {
  return `那${proposeRange(start, end)}不吵你，可以嗎？`;
}

export function quietHoursClarificationMessage() {
  return '我聽到你想調整安靜時段，但這句話不是固定句型，安靜時段沒有改。請照這三種句型之一說：「安靜時段改成 23:00 到 07:00」、「以後晚上十一點後不要吵我」、「深夜不要打擾我，23:00 到 07:00」。時間可用 24 小時制或上午／下午／晚上加點數。';
}

export function quietHoursUpdatedMessage(start, end) {
  return `好，安靜時段改成${proposeRange(start, end)}。這段時間我只會暫停主動聯繫、自動發文與推送，你來找我聊天我還是會回覆。要再改，請照固定句型說：「安靜時段改成 23:00 到 07:00」、「以後晚上十一點後不要吵我」或「深夜不要打擾我，23:00 到 07:00」。`;
}

export function quietHoursPendingClarificationMessage() {
  return '這句不算同意，安靜時段沒有改，剛才的候選已取消。有候選時只認緊接下一句的「可以」、「好」或「確定」；要直接改，請重說一次固定句型：「安靜時段改成 23:00 到 07:00」、「以後晚上十一點後不要吵我」、「深夜不要打擾我，23:00 到 07:00」。';
}

export function quietHoursKeptMessage(start, end) {
  return `好，安靜時段維持${proposeRange(start, end)}，不改。`;
}

// Only a short, whole-sentence reply counts as agreement or refusal. An
// unrelated chat message that merely contains a word like 可以, 嗯 or 不要
// must not answer a pending quiet-hours proposal.
const QUIET_REPLY_EDGE = /^[\s，。！？!?、,.~～…；;：:]+|[\s，。！？!?、,.~～…；;：:]+$/gu;
// Exact agreement allows only whitespace and statement-ending punctuation.
// A question mark or ellipsis means the sentence is asking, not agreeing.
const QUIET_REPLY_EXACT_EDGE = /^[\s。！!]+|[\s。！!]+$/gu;
const QUIET_REPLY_TRAILING = /(?:啊|呀|喔|哦|啦|吧|的|了|呢|嘛|囉|唷|呦)$/u;
const QUIET_REPLY_VAGUE_TRAILING = /(?:啊|呀|喔|哦|啦|吧|的|呢|嘛|囉|唷|呦)$/u;
const QUIET_REPLY_LATE_BASE = /^(?:早|晚)一點了$/u;
const QUIET_REPLY_LATE_PARTICLE = /^(?:早|晚)一點了(?:啊|呀|喔|哦|啦|吧|呢|嘛|囉|唷|呦)+$/u;
const QUIET_REPLY_THANKS = /[\s，,]*(?:謝謝你|謝謝|感謝你|感謝)$/u;
const QUIET_REPLY_EXACT_AGREE = /^(?:可以|好|確定)$/u;
const QUIET_REPLY_AGREE_VARIANT = /^(?:可以|好|確定|可以吧|可以喔|可以呀|可以的|好吧|好的|好啊|好喔|好呀|嗯+|同意|對|對的|對呀|是|是的|是喔|沒問題|沒錯|就這樣|改吧|要改|請改|ok|okay|yes)$/iu;
const QUIET_REPLY_VAGUE = /^(?:時間|時段)?\s*(?:(?:稍微|再|多|更|得)\s*)*(?:(?:早|晚)(?:一點點|一點|點|一些|些)|(?:往後|延後|提前|提早|延遲)(?:一點點|一點|點|一些|些)?)$/u;
const REPLY_CHANGE_VERB = '(?:改動|更改|修改|更動|變動|調整|變更|設定|改|換|動)';
const REPLY_TIME_OBJECT = '(?:(?:這個|這|那個|那)?(?:安靜)?(?:時段設定|時間設定|區間設定|設定|時間|時段|區間))';
const REPLY_REFUSAL = '(?:先不想要|先不想|先不要|先不用|先別|先不|暫時不想要|暫時不想|暫時不要|暫時不用|暫時不|暫且不想要|暫且不想|暫且不要|暫且不用|暫且不|不想要|不想|不要|別再|別|不用|不同意|不)';
const QUIET_REPLY_DENY = new RegExp(
  `^(?:不可以|不行|不好|不要|不用|不對|不是|不確定|先不要|先不要改|算了|取消|否|`
  + '維持原(?:本|來|樣|狀)?(?:就好)?|維持現狀|不要改|不要調整|先不要調整|不用改|別改|不想要|不同意|no|nope|'
  + `(?:我)?${REPLY_REFUSAL}(?:再)?${REPLY_CHANGE_VERB}${REPLY_TIME_OBJECT}?`
  + '(?:太多|太快|太大|太過|這麼多|那麼多|太多太多)?|'
  + `(?:我)?${REPLY_REFUSAL}(?:了)?|`
  + `${REPLY_TIME_OBJECT}(?:先|暫時|暫且)?(?:不要|不用|別|不想|不)(?:再)?${REPLY_CHANGE_VERB}?(?:太多|太快|太大|太過|這麼多|那麼多|太多太多)?|`
  + `(?:不要|不好|不行|不用)\\s*[，,]?\\s*${TIME_SOURCE}\\s*到\\s*${TIME_SOURCE}`
  + '(?:\\s*[，,]?\\s*(?:太|很|有點)?(?:早|晚|長|短)(?:了|啦)?)?|'
  + '(?:不要|不好|不行|不用)\\s*(?:這個|這|那個|那)?(?:時間|時段|區間)'
  + '(?:\\s*[，,]?\\s*(?:太|很|有點)?(?:早|晚|長|短)(?:了|啦)?)?|'
  + `${REPLY_REFUSAL}\\s*(?:改|調整|變更|換|動)\\s*`
  + '(?:這個|這|那個|那)?(?:安靜)?(?:時間|時段|區間|設定)'
  + '(?:\\s*[，,]?\\s*(?:謝謝|謝謝你|感謝))?|'
  + `(?:我)?${REPLY_REFUSAL}(?:再)?${REPLY_CHANGE_VERB}?(?:這個|它)`
  + '(?:\\s*[，,]?\\s*(?:謝謝|謝謝你|感謝))?|'
  + '(?:這個|它)\\s*(?:先|暫時|暫且)?(?:不要|不用|別|不想|不)(?:再)?'
  + `${REPLY_CHANGE_VERB}(?:太多|太快|太大|太過|這麼多|那麼多|太多太多)?`
  + '(?:\\s*[，,]?\\s*(?:謝謝|謝謝你|感謝))?|'
  + '(?:不要|不用|不好|不行)\\s*(?:這個|這個時間|這個時段|這個區間)'
  + '(?:\\s*[，,]?\\s*(?:謝謝|謝謝你|感謝))?|'
  + '(?:安靜)?(?:時間|時段|區間|設定)\\s*(?:先|暫時|暫且)?(?:不要|不用|別|不想|不)\\s*(?:改|調整|變更|換|動)'
  + '(?:太多|太快|太大|太過|這麼多|那麼多|太多太多)?'
  + '(?:\\s*[，,]?\\s*(?:謝謝|謝謝你|感謝))?|'
  + '(?:太|很|有點)(?:太)?(?:早|晚|長|短)(?:了|啦)?(?:\\s*[，,]?\\s*(?:謝謝|謝謝你|感謝))?|'
  + '(?:太|很|有點)(?:太)?(?:早|晚|長|短)(?:了|啦)?\\s*[，,]?\\s*'
  + '(?:不要|不用|不行|不好|先不要|算了|取消)(?:了)?(?:\\s*[，,]?\\s*(?:謝謝|謝謝你|感謝))?|'
  + '(?:先)?不要(?:了)?\\s*[，,]?\\s*(?:謝謝|謝謝你|感謝)|'
  + '不用(?:了)?\\s*[，,]?\\s*(?:謝謝|謝謝你|感謝)|'
  + '(?:先)?不要(?:改|調整|變更|換|動)(?:太多|太快|太大|太過|這麼多|那麼多|太多太多)(?:了)?'
  + '(?:\\s*[，,]?\\s*(?:謝謝|謝謝你|感謝))?)$',
  'iu',
);

export function parseQuietHoursReply(text) {
  const normalized = normalizeText(text);
  const base = normalized.replace(QUIET_REPLY_EDGE, '').trim();
  if (base === '') return 'unknown';
  const exactBase = normalized.replace(QUIET_REPLY_EXACT_EDGE, '').trim();
  const withoutThanks = base
    .replace(QUIET_REPLY_THANKS, '')
    .replace(QUIET_REPLY_EDGE, '')
    .trim();
  const variants = (value) => {
    const list = [value];
    let current = value;
    while (true) {
      const next = current.replace(QUIET_REPLY_TRAILING, '').replace(QUIET_REPLY_EDGE, '').trim();
      if (next === current || next === '') break;
      list.push(next);
      current = next;
    }
    return list;
  };
  if (variants(withoutThanks).some((candidate) => QUIET_REPLY_DENY.test(candidate))) return 'deny';
  if (QUIET_REPLY_EXACT_AGREE.test(exactBase)) return 'agree';
  if (QUIET_REPLY_LATE_PARTICLE.test(withoutThanks)
      || (withoutThanks !== base && QUIET_REPLY_LATE_BASE.test(withoutThanks))) return 'clarify';
  const vagueVariants = (value) => {
    const list = [value];
    let current = value;
    while (true) {
      const next = current.replace(QUIET_REPLY_VAGUE_TRAILING, '').replace(QUIET_REPLY_EDGE, '').trim();
      if (next === current || next === '') break;
      list.push(next);
      current = next;
    }
    return list;
  };
  if (vagueVariants(withoutThanks).some((candidate) => QUIET_REPLY_VAGUE.test(candidate))) return 'clarify';
  if (variants(withoutThanks).some((candidate) => QUIET_REPLY_AGREE_VARIANT.test(candidate))) return 'clarify';
  return 'unknown';
}

export function parseQuietHoursRequest(text, current = { start: '22:30', end: '07:30' }) {
  const normalized = normalizeText(text);
  if (normalized === '') return { status: 'none' };

  const range = FIXED_RANGE_PATTERN.exec(normalized);
  if (range !== null) return buildRangeResult(range[1], range[2]);

  const single = FIXED_SINGLE_PATTERN.exec(normalized);
  if (single !== null) {
    const parsed = parseTimeText(single[1]);
    if (parsed === null) return { status: 'unclear', reason: 'invalid-time' };
    const start = formatHHMM(parsed.hour * 60 + parsed.minute);
    if (start === current.end) return { status: 'unclear', reason: 'empty-range' };
    return {
      status: 'clear', start, end: current.end, changedStart: true, changedEnd: false,
    };
  }

  const night = FIXED_NIGHT_PATTERN.exec(normalized);
  if (night !== null) return buildRangeResult(night[1], night[2]);

  if (QUIET_CLUE.test(normalized)
      || CHANGE_TIME_CLUE.test(normalized) || VAGUE_CHANGE_CLUE.test(normalized)) {
    return { status: 'unclear', reason: 'not-fixed-phrase' };
  }
  return { status: 'none' };
}
