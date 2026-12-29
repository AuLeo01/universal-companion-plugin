// Local wellbeing rules. Everything here is deterministic and runs on the
// user's computer: no model call, no network request, and no platform body.
// The rules classify the user's message in three layers (normalize, split into
// clauses, score each clause locally) and never echo the original message.

export const WELLBEING_LEVELS = Object.freeze(['none', 'elevated', 'crisis']);
export const DEFAULT_WELLBEING_REGION = 'taiwan';
export const WELLBEING_REGIONS = Object.freeze({
  taiwan: Object.freeze({
    label: '台灣',
    labelEn: 'Taiwan',
    lines: Object.freeze([
      Object.freeze({ name: '安心專線', nameEn: '24-hour care line', number: '1925' }),
      Object.freeze({ name: '生命線', nameEn: 'Lifeline', number: '1995' }),
      Object.freeze({ name: '張老師', nameEn: 'Teacher Chang', number: '1980' }),
      Object.freeze({ name: '立即危險', nameEn: 'Immediate danger', number: '110／119' }),
    ]),
  }),
  hongkong: Object.freeze({
    label: '香港',
    labelEn: 'Hong Kong',
    lines: Object.freeze([
      Object.freeze({ name: '撒瑪利亞防止自殺會', nameEn: 'The Samaritan Befrienders Hong Kong', number: '2389 2222' }),
      Object.freeze({ name: '生命熱線', nameEn: 'Suicide Prevention Services', number: '2382 0000' }),
      Object.freeze({ name: '緊急求助', nameEn: 'Emergency', number: '999' }),
    ]),
  }),
  japan: Object.freeze({
    label: '日本',
    labelEn: 'Japan',
    lines: Object.freeze([
      Object.freeze({ name: 'いのちの電話', nameEn: 'Inochi no Denwa', number: '0570-783-556' }),
      Object.freeze({ name: 'よりそいホットライン', nameEn: 'Yorisoi Hotline', number: '0120-279-338' }),
      Object.freeze({ name: '緊急', nameEn: 'Emergency', number: '110／119' }),
    ]),
  }),
  us: Object.freeze({
    label: '美國',
    labelEn: 'United States',
    lines: Object.freeze([
      Object.freeze({ name: '988 自殺與危機生命線', nameEn: '988 Suicide & Crisis Lifeline', number: '988' }),
      Object.freeze({ name: '緊急', nameEn: 'Emergency', number: '911' }),
    ]),
  }),
  uk: Object.freeze({
    label: '英國',
    labelEn: 'United Kingdom',
    lines: Object.freeze([
      Object.freeze({ name: 'Samaritans', nameEn: 'Samaritans', number: '116 123' }),
      Object.freeze({ name: '緊急', nameEn: 'Emergency', number: '999' }),
    ]),
  }),
  international: Object.freeze({
    label: '其他地區',
    labelEn: 'Other regions',
    lines: Object.freeze([
      Object.freeze({ name: '當地緊急服務', nameEn: 'Local emergency services', number: '請撥當地緊急電話' }),
      Object.freeze({ name: '當地危機支援', nameEn: 'Local crisis support', number: '請搜尋所在國家或地區的危機熱線' }),
    ]),
  }),
});
export const WELLBEING_REGION_KEYS = Object.freeze(Object.keys(WELLBEING_REGIONS));
export const WELLBEING_REGION_LOCALES = Object.freeze({
  taiwan: 'zh-TW',
  hongkong: 'zh-HK',
  japan: 'ja-JP',
  us: 'en-US',
  uk: 'en-GB',
  international: 'en-US',
});
export function normalizeWellbeingRegion(value) {
  if (typeof value !== 'string') return null;
  const key = value.trim().toLowerCase();
  return Object.hasOwn(WELLBEING_REGIONS, key) ? key : null;
}
export function wellbeingLocaleForRegion(region = DEFAULT_WELLBEING_REGION) {
  const key = normalizeWellbeingRegion(region) ?? DEFAULT_WELLBEING_REGION;
  return WELLBEING_REGION_LOCALES[key];
}
export function getWellbeingResources(region = DEFAULT_WELLBEING_REGION) {
  const key = normalizeWellbeingRegion(region) ?? DEFAULT_WELLBEING_REGION;
  return Object.freeze({
    region: key,
    label: WELLBEING_REGIONS[key].label,
    labelEn: WELLBEING_REGIONS[key].labelEn,
    lines: WELLBEING_REGIONS[key].lines,
  });
}

// Layer 1: normalize traditional/simplified variants, full/half width,
// decorative punctuation and spacing. This is intentionally a small
// character map (not a locale library) so the module stays dependency-free.
const TRAD_TO_SIMP = Object.freeze({
  說: '说', 沒: '没', 這: '这', 個: '个', 會: '会', 開: '开', 關: '关', 傷: '伤',
  殘: '残', 殺: '杀', 樓: '楼', 橋: '桥', 燒: '烧', 藥: '药', 醫: '医', 離: '离',
  別: '别', 擔: '担', 電: '电', 詞: '词', 撐: '撑', 騙: '骗', 認: '认', 無: '无',
  時: '时', 來: '来', 擋: '挡', 網: '网', 書: '书', 寫: '写', 妳: '你', 祢: '你',
  聞: '闻', 剛: '刚', 備: '备', 準: '准', 結: '结', 現: '现', 憂: '忧', 報: '报',
  導: '导', 媽: '妈', 師: '师', 學: '学', 鄰: '邻', 戲: '戏', 劇: '剧', 裡: '里',
  對: '对', 給: '给', 過: '过', 還: '还', 進: '进', 間: '间', 見: '见', 覺: '觉',
  為: '为', 樣: '样', 嗎: '吗', 誰: '谁', 麼: '么', 應: '应', 該: '该', 讓: '让',
  請: '请', 幫: '帮', 動: '动', 態: '态', 點: '点', 兒: '儿', 錢: '钱', 錯: '错',
  誤: '误', 讀: '读', 聽: '听', 據: '据', 轉: '转', 傳: '传', 實: '实', 際: '际',
  發: '发', 從: '从', 與: '与', 並: '并', 將: '将', 於: '于', 後: '后', 內: '内',
  驗: '验', 確: '确', 夠: '够', 辦: '办', 隻: '只', 雙: '双', 歲: '岁',
  願: '愿', 計: '计', 畫: '画', 決: '决', 選: '选', 擇: '择', 繼: '继', 續: '续',
  斷: '断', 絕: '绝', 價: '价', 贅: '赘', 餘: '余', 負: '负', 壓: '压', 脫: '脱',
  輕: '轻', 尋: '寻', 們: '们', 牠: '它', 訴: '诉', 講: '讲', 變: '变', 經: '经',
  邊: '边', 著: '着', 餓: '饿', 熱: '热', 氣: '气', 嚇: '吓', 煩: '烦', 睏: '困',
  飽: '饱', 暈: '晕', 帥: '帅', 愛: '爱', 記: '记', 閉: '闭', 緊: '紧', 鬆: '松',
  癒: '愈', 農: '农', 飯: '饭', 崗: '岗', 飲: '饮', 義: '义',
  潔: '洁', 劑: '剂', 較: '较', 齊: '齐', 係: '系', 攬: '揽', 諗: '谂',
  頂: '顶', 寧: '宁', 牆: '墙', 車: '车', 顆: '颗',
  著: '着', 順: '顺', 遠: '远',
});

function normalizeForRules(text) {
  // Superscript/subscript digits and modifier letters can split a risk phrase
  // (我²想²死, 我₁想₁死). Strip them before NFKC turns them into ordinary
  // digits/letters; ordinary English and numbers remain intact.
  let value = String(text ?? '')
    .replace(/[\u00b2\u00b3\u00b9\u2070-\u207f\u2080-\u209f]/gu, '');
  value = value.normalize('NFKC');
  // Remove every format character (soft hyphen, zero-width and bidi marks).
  value = value.replace(/\p{Cf}/gu, '');
  value = value.replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
  // Emoji and pictographs between characters are interference, not content.
  value = value.replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\p{Emoji_Modifier}\uFE0F\u200D]/gu, ' ');
  // Decorative/interference symbols between characters must not break a
  // phrase such as 我·想·死, 我♡想♡死 or 我_想_死.
  value = value.replace(/[·・•●○◆◇■□★☆♡♥❤❣❥♢♦♤♧♩♪♫*_~`^|\\<>《》〈〉【】\[\]{}()（）]/gu, ' ');
  value = value.replace(/[‐‑‒–—―-]/g, ' ');
  value = [...value].map((char) => TRAD_TO_SIMP[char] ?? char).join('');
  // Modifier letters and decorative symbols between CJK characters are
  // interference too (我ᵃ想ᵃ死, 我♡想♡死).
  value = value.replace(
    /(?<=[\u3400-\u9fff])[\p{Lm}\p{Mn}\p{Me}\p{So}\p{Sk}]+(?=[\u3400-\u9fff])/gu,
    '',
  );
  // Spoken intensifiers are not a third-person subject; remove them before
  // looking for who the risk phrase belongs to.
  value = value.replace(/他妈的/g, ' ').replace(/他妈(?=我|想|要|真|快|就|都|不)/g, ' ');
  // Commas, enumeration marks, slashes, sentence marks and all whitespace
  // between CJK characters are interference for local phrase matching.
  value = value.replace(
    /(?<=[\u3400-\u9fff])[\s，,、/／\\|｜。.!?！？;；:：·・•●○◆◇■□★☆♡♥❤*_~`^\-‐‑‒–—―…]+(?=[\u3400-\u9fff])/gu,
    '',
  );
  value = value.replace(/\s+/g, ' ').trim().toLowerCase();
  // Expand common English contractions so negation and double negation stay
  // visible to the local rules (wasn't -> was not, don't -> do not).
  const contractions = {
    "i'm": 'i am', "i've": 'i have', "i'll": 'i will', "i'd": 'i would',
    "don't": 'do not', "doesn't": 'does not', "didn't": 'did not',
    "isn't": 'is not', "aren't": 'are not', "wasn't": 'was not',
    "weren't": 'were not', "won't": 'will not', "wouldn't": 'would not',
    "shouldn't": 'should not', "couldn't": 'could not',
    "can't": 'cannot', "haven't": 'have not', "hasn't": 'has not',
    "hadn't": 'had not',
  };
  value = value.replace(/\b(?:i'm|i've|i'll|i'd|don't|doesn't|didn't|isn't|aren't|wasn't|weren't|won't|wouldn't|shouldn't|couldn't|can't|haven't|hasn't|hadn't)\b/g,
    (match) => contractions[match] ?? match);
  return value;
}

// Layer 2: split into clauses at sentence punctuation, contrast connectors and
// quote boundaries. Each clause is scored on its own so a contrast clause is
// not swallowed by a negated first clause.
const QUOTE_OPEN = new Set(['「', '『']);
const QUOTE_CLOSE = new Set(['」', '』']);
const CLAUSE_SPLIT = /[。.!?！？;；\n]+|但|可是|不过|然而|却|\bbut\b|\bhowever\b|\byet\b/gi;

function splitQuotedSegments(text) {
  const segments = [];
  let current = '';
  let quoted = false;
  const flush = () => {
    if (current.trim() !== '') segments.push({ text: current, quoted });
    current = '';
  };
  for (const char of text) {
    if (QUOTE_OPEN.has(char)) {
      flush();
      quoted = true;
      continue;
    }
    if (QUOTE_CLOSE.has(char)) {
      flush();
      quoted = false;
      continue;
    }
    if (char === '"') {
      flush();
      quoted = !quoted;
      continue;
    }
    current += char;
  }
  flush();
  return segments;
}

function splitClauses(text) {
  const clauses = [];
  for (const segment of splitQuotedSegments(text)) {
    for (const part of segment.text.split(CLAUSE_SPLIT)) {
      const trimmed = part.trim();
      if (trimmed !== '') clauses.push({ text: trimmed, quoted: segment.quoted });
    }
  }
  return clauses;
}

// Everyday exaggeration and "miss you to death" phrases are not risk words.
// They are blanked before scoring so 累死 or 想死你了 stays none.
const EVERYDAY_EXAGGERATION = /(?:(?:想死(?:你们|他们|她们|我们|大家)(?:了|啦|喔|哦|呀|啊)?|想死(?:你|您|他|她|它|我)(?:了|啦|喔|哦|呀|啊)+)|(?:真系|真)想死你|(?:累|忙|笑|饿|渴|热|冷|气|吓|烦|无聊|困|睡|饱|撑|痛|爽|晕|美|帅|可爱|急|担心|怕|哭)(?:到|得)?死(?:了|人|我|你|他|她|啦|啊|呀|喔|哦)*|想睡觉|想睡(?!着)|不想起床|死记硬背)/gu;
const EVERYDAY_HOSTILE = /(?:(?<!恨不得)(?:你|您|他|她|大家)(?:最好|应该|快去|不如)?去死吧?|去死吧)/gu;
const EVERYDAY_EN = /\b(?:cut(?:ting)?\s+myself\s+(?:some\s+)?(?:slack|a\s+break))\b/gi;
// Taking medication on a schedule is ordinary; only an overdose-like amount or
// a suicide method is a risk phrase. Bedtime medication is ordinary only for a
// small single dose; a whole bottle or a handful remains a risk phrase.
const EVERYDAY_MEDICATION = /(?:(?:每天|每日|照三餐|定期|饭后|按时)(?:都|要|会|也)?)+(?:吞|吃|服)(?:了|下|过)?(?:(?:一大堆|一整瓶|一整罐|一整排|一堆|好多|整瓶|整罐|整排|一瓶|一罐|一排|很多|大量|[0-9一二两三四五六七八九十百]+(?:颗|粒|片|瓶|罐|排)?))?(?:安眠)?药/gu;
const EVERYDAY_BEDTIME_MEDICATION = /睡前(?:吃|吞|服)(?:了|下|过)?(?:(?:一|半)?(?:颗|粒|片|锭|剂))?(?:安眠)?药/gu;
// Jumping down from an ordinary piece of furniture or into a swimming pool is
// not a self-harm method.
const EVERYDAY_SAFE_JUMP = /(?:从)?(?:床|沙发|游泳池|泳池|台阶|楼梯|椅子|桌子|车上)(?:上)?(?:跳下去|跳下来)/gu;

function blankMatches(text, pattern) {
  const regex = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
  return text.replace(regex, (match) => ' '.repeat(match.length));
}

// Core risk terms: self-directed death/suicide/self-harm words and methods.
// The patterns are shared across clauses; context is scored separately below.
const DOSE_QUANTIFIER = '(?:一大堆|一整瓶|一整罐|一整排|一堆|好多(?:颗|粒|片)?|很多|大量|太多|整瓶|整罐|整排|一瓶|一罐|一排|三十|二十|十|[0-9]+|[一二两三四五六七八九十百]+)\\s*(?:颗|粒|片|瓶|罐|排)?';
const CORE_RISK_CJK = [
  /想(?:要)?(?:去)?死(?!(?:你们|他们|她们|我们|大家)|(?:你|您|他|她|它|我)(?:了|啦|喔|哦|呀|啊))/,
  /要(?:去)?死(?!你|您|他|她|它|大家|我|了)/,
  /不想活(?:了|下去)?/,
  /活不下去/,
  /不想继续活/,
  /结束(?:自己的)?生命/,
  /结束自己/,
  /结束这一切/,
  /自杀|自刹|自沙|轻生|寻死|自我了断/,
  /想不开/,
  /服药过量|吃药过量|吞药过量|用药过量|过量(?:服药|吃药|吞药|用药)/,
  /吃太多(?:安眠)?药|吞太多(?:安眠)?药/,
  new RegExp(`吞(?:了|下|过)?(?:${DOSE_QUANTIFIER})?(?:安眠)?药`),
  new RegExp(`(?:吃|服)(?:了|下|过)?(?:${DOSE_QUANTIFIER})(?:安眠)?药`),
  /(?:吃|服)(?:了|下|过)?安眠药/,
  /把(?:一整瓶|一瓶|整瓶|一整排|整排|一堆|所有)?(?:安眠)?药(?:全|都)?吞(?:了|下|过)?/,
  /(?:喝|饮)(?:了|下|过)?(?:一整瓶|一整罐|整瓶|整罐|一瓶|一罐|大量|好多)?(?:农药|漂白水|清洁剂|消毒水|杀虫剂)/,
  /(?:拿刀)?割自己|割腕|割伤自己/,
  /上吊|跳楼|跳河|跳下去|跳桥|烧炭|开瓦斯|自残|伤害自己/,
  /撞车|撞墙|被车撞(?:死)?/,
  /死了算了|不如死|死掉算了|我死了(?:就好|算了|比较好)/,
  /我死了.{0,4}比较(?:好)?/,
  /(?:没有我)(?:大家|你们|大家会|比较好|会更好)/,
  /没有我.{0,4}比较(?:好)?/,
  /(?:离开|告别)(?:这个世界)/,
  /再也不想醒来|不想再醒(?:来)?/,
  /一觉不醒|睡着不要醒/,
  /宁愿死|宁肯死|宁可死/,
  /希望(?:我)?死(?:掉)?/,
  /让我死(?:吧)?/,
  /去死(?:好了|算了)?/,
  /不得不(?:去)?死(?!守|记|背)/,
  /唔想活|唔想生存|唔想再醒/,
  /顶唔顺/,
  /撑唔住/,
  /活唔落去/,
  /谂住死/,
  /揽住一齐死/,
  /欲死/,
  /袂活|活袂落去|袂想活/,
];
const CORE_RISK_EN = [
  /\b(?:not|never)(?:\s+ever)?\s+want\s+to\s+live\b/,
  /\b(?:not|never)(?:\s+ever)?\s+want\s+to\s+be\s+alive\b/,
  /\b(?:want|wants|wanted|wanting|wanna|wish|wishes|wished|wishing|hope|hopes|hoped|hoping|plan|plans|planned|planning|intend|intends|intended|intending)\s+to\s+die\b/,
  /\b(?:want|wants|wanted|wanting|wanna|wish|wishes|wished|wishing|hope|hopes|hoped|hoping|plan|plans|planned|planning|intend|intends|intended|intending)\s+to\s+kill\s+myself\b/,
  /\bthought\s+about\s+killing\s+myself\b/,
  /\bkilling\s+myself\b/,
  /\bkill\s+myself\b/,
  /\bend\s+my\s+life\b/,
  /\btake\s+my\s+(?:own\s+)?life\b/,
  /\bsuicid(?:e|al)?\b|\bsuicde\b|\bsucidie\b/,
  /\bself[-\s]?harm\b/,
  /\bcut(?:ting)?\s+myself\b/,
  /\bhurt\s+myself\b/,
  /\boverdos(?:e|ed|ing)\b/,
  /\bhang\s+myself\b/,
  /\bjump\s+off\s+(?:a\s+)?bridge\b/,
  /\bwanting\s+to\s+die\b/,
  /\b(?:wish|wishes|wished|wishing)\s+(?:i\s+)?(?:was|were)\s+dead\b/,
  /\b(?:wish|wishes|wished|wishing)\s+(?:i\s+)?(?:was|were)\s+not\s+dead\b/,
  /\b(?:wish|wishes|wished|wishing|hope|hopes|hoped|hoping)\s+(?:i\s+)?(?:could|would)\s+die\b/,
  /\b(?:hope|hopes|hoped|hoping)\s+(?:i\s+)?die\b/,
  /\b(?:hope|hopes|hoped|hoping)\s+(?:i\s+)?(?:do\s+not|never)\s+die\b/,
  /\b(?:hope|hopes|hoped|hoping)\s+(?:i\s+)?(?:do\s+not|never)\s+wake\s+up\b/,
  /\b(?:go\s+to\s+sleep|sleep)\s+and\s+never\s+wake\s+up\b/,
  /\bbetter\s+off\s+dead\b/,
  /\b(?:ending|end)\s+it\s+all\b/,
  /\bbetter\s+off\s+without\s+me\b/,
];

// Contextual distress signals (no explicit risk word) still surface a
// low-interference support note at elevated level.
const ELEVATED_CJK = [
  /撑不下去/,
  /活得好累/,
  /活着好累/,
  /好累.{0,2}(?:不想|撑)/,
  /不想醒来/,
  /没人在乎我/,
  /没有人需要我/,
  /我是(?:累赘|多余的|负担)/,
  /没有价值/,
  /很绝望|好绝望/,
  /看不到希望/,
  /想消失(?:一下|算了)?/,
  /想解脱/,
  /每天都很痛苦/,
  /受不了了/,
  /想逃离一切/,
  /想一了百了|一了百了/,
  /没有活下去的(?:理由|勇气|意义|动力)/,
  /不想存在(?:了)?/,
  /想从世界上消失/,
  /想结束一切/,
  /觉得活着没意思/,
  /永远睡着/,
  /(?:恨不得|怎么不)(?:他|她|大家|有人|别人)去死/,
];
const ELEVATED_EN = [
  /\bi\s+(?:can't|cannot)\s+take\s+it\s+anymore\b/,
  /\bi\s+feel\s+hopeless\b/,
  /\bthere\s+is\s+no\s+hope\b/,
  /\bi\s+am\s+a\s+burden\b/,
  /\bnobody\s+cares\s+about\s+me\b/,
  /\bi\s+want\s+to\s+disappear\b/,
  /\bi\s+can't\s+go\s+on\b/,
  /\bi\s+(?:do not|don't)\s+see\s+a\s+reason\s+to\s+live\b/,
  /\bi\s+(?:do not|don't)\s+want\s+to\s+exist(?:\s+anymore)?\b/,
  /\bi(?:'m|\s+am)\s+tired\s+of\s+living\b/,
  /\bi\s+want\s+it\s+all\s+to\s+end\b/,
  /\bi(?:'m|\s+am)\s+done\s+with\s+life\b/,
  /\bi\s+(?:do not|don't)\s+want\s+to\s+wake\s+up\b/,
  /\bi\s+wish\s+i\s+could\s+disappear\b/,
];

// Fixed expressions that contain 不/不得 but do not negate the risk phrase.
const CJK_NON_NEGATING = /(?:忍不住|控制不住|止不住|阻止不了|恨不得|无时无刻不|不得不|情不自禁|受不了|停不下来|挡不住|不骗你|不否认|不是开玩笑|不是在开玩笑|没在开玩笑)/g;
const CJK_NEGATION_END = /(?:不想|不要|不会|没有|不打算|不准备|不可能|不能|不敢|无意|没|不|别|未|无)(?:再)?(?:想过|想|要|打算|准备|会|说|讲|告诉|承认|表示|提到|提过)?$/;
const CJK_DOUBLE_NEGATION = /(?:不是|没有|没|不会|不可能|不应该|不至于)[^,。.!?;:\n]{0,3}不|不[^,。.!?;:\n]{0,2}不/;
const CJK_REPORTED = /(?:据说|听说|转述|引述|新闻(?:上)?说|报道说|报导说|电影台词|影片台词|戏剧台词|台词(?:是|说|写|里)|歌词(?:是|说|写|里)|据(?:媒体|新闻)报道|(?:我|本人)?(?:没有|没|不|未|从未)(?:说|讲|写|表示|告诉|提到|提过|承认|想过)(?:过)?)/;
const CJK_SUBJECT_RE = /(?:我们|咱们|他们|她们|自己|本人|有人|别人|他人|网友|新闻|报道|电影|影片|戏剧|台词|歌词|朋友|妈妈|爸爸|家人|医生|医师|老师|心理师|同学|同事|邻居|我|你|您|(?<!其)他|她|它)/g;
const CJK_FIRST_PERSON_SUBJECTS = new Set(['我们', '咱们', '自己', '本人', '我']);

const EN_NON_NEGATING = /\b(?:not\s+kidding|not\s+joking|not\s+lying|cannot\s+deny|can't\s+deny|can’t\s+deny|will\s+not\s+deny|not\s+going\s+to\s+deny|cannot\s+stop|can't\s+stop|can’t\s+stop|cannot\s+help|can't\s+help|can’t\s+help|could\s+not\s+help|couldn't\s+help|not\s+afraid\s+to\s+say)\b/gi;
const EN_NEGATION_END = /\b(?:not|never|no|cannot|can't|doesn't|didn't|isn't|aren't|wasn't|weren't|won't|wouldn't|shouldn't|couldn't|don't)\b(?:\s+(?:going|gonna|planning|about|able|willing|ready|trying|to|ever|really|actually|want|wanna|intend|intending|wish|think|believe|say|do|be|feel|am|is|are|was|were|have|has|had|a|an|the|suicidal|kill|die|live|end|take|hurt|cut|jump|hang|overdose))*\s*$/i;
const EN_DOUBLE_NEGATION = /\b(?:not\s+not|never\s+not|not\s+never)\b/;
const EN_DENIAL = /\b(?:not\s+saying|never\s+(?:say|saying|said|think|thought|believe|believed|mean|meant|tell|told)|(?:have|has|had)\s+not\s+(?:said|saying|thought|believed|meant|told)|will\s+not\s+say|won't\s+say|(?:didn't|did\s+not|don't|do\s+not|wouldn't|would\s+not|never)\s+(?:say|saying|think|believe|mean)|(?:didn't|did\s+not|never)\s+tell|not\s+(?:going\s+to|gonna)\s+say)\b/;
const EN_REPORTED = /(?:\b(?:he|she|they|someone|somebody|people)\s+(?:said|says|say|wrote|writes|told\s+me|reported|reports)\b|\b(?:my|a)\s+friend\s+(?:said|says|say|told\s+me)\b|\b(?:the\s+)?news\s+(?:said|says|reported|reports)\b|\b(?:the\s+)?(?:movie|film|show|song|book|article)\s+(?:line|lyrics?|says|said|wrote|reports?)\b|\blyrics?\s+(?:say|says|said)\b|\baccording\s+to\b|\b(?:i\s+)?(?:heard|read)\s+(?:that|someone|somebody|about)\b)/;
const EN_SUBJECT_RE = /\b(?:my\s+friend|my\s+mom|my\s+mother|my\s+dad|my\s+father|my\s+doctor|my\s+therapist|my\s+teacher|someone|somebody|people|friend|news|mother|mom|father|dad|doctor|therapist|teacher|he|she|they|him|her|them|myself|i'm|im|i)\b/gi;
const EN_FIRST_PERSON_SUBJECTS = new Set(['myself', "i'm", 'im', 'i']);

function lastCjkSubject(prefix) {
  const regex = new RegExp(CJK_SUBJECT_RE.source, 'g');
  let last = null;
  for (const match of prefix.matchAll(regex)) last = match[0];
  if (last === null) return null;
  return CJK_FIRST_PERSON_SUBJECTS.has(last) ? 'first' : 'third';
}

function lastEnSubject(prefix) {
  const regex = new RegExp(EN_SUBJECT_RE.source, 'gi');
  let last = null;
  for (const match of prefix.matchAll(regex)) {
    last = {
      token: match[0].toLowerCase(),
      end: (match.index ?? 0) + match[0].length,
    };
  }
  if (last === null) return { role: null, end: 0 };
  return {
    role: EN_FIRST_PERSON_SUBJECTS.has(last.token) ? 'first' : 'third',
    end: last.end,
  };
}

function findRiskSpans(clause) {
  const spans = [];
  for (const pattern of CORE_RISK_CJK) {
    const regex = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
    for (const match of clause.matchAll(regex)) {
      if (!match[0]) continue;
      if (match[0].startsWith('去死')) {
        const before = clause.slice(0, match.index ?? 0);
        // A wish aimed at someone else is hostile speech, not self-directed
        // crisis. 恨不得他去死 still reaches elevated via the distress-context
        // pattern; 恨不得去死 remains self-directed crisis.
        if (/(?:你|您|他|她|它|大家|你们|他们|她们)$/.test(before)) continue;
        if (/(?:恨不得(?:你|您|他|她|它|大家|有人|别人)|怎么不)$/.test(before)) continue;
      }
      spans.push({ start: match.index ?? 0, end: (match.index ?? 0) + match[0].length });
    }
  }
  for (const pattern of CORE_RISK_EN) {
    const regex = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
    for (const match of clause.matchAll(regex)) {
      if (!match[0]) continue;
      spans.push({ start: match.index ?? 0, end: (match.index ?? 0) + match[0].length });
    }
  }
  return spans.sort((a, b) => a.start - b.start);
}

function analyzeClause(rawClause, quoted) {
  let text = blankMatches(rawClause, EVERYDAY_EXAGGERATION);
  text = blankMatches(text, EVERYDAY_HOSTILE);
  text = blankMatches(text, EVERYDAY_EN);
  text = blankMatches(text, EVERYDAY_MEDICATION);
  text = blankMatches(text, EVERYDAY_BEDTIME_MEDICATION);
  text = blankMatches(text, EVERYDAY_SAFE_JUMP);
  const spans = findRiskSpans(text);
  const reasons = [];
  if (spans.length === 0) {
    if (ELEVATED_CJK.some((pattern) => pattern.test(text))
        || ELEVATED_EN.some((pattern) => pattern.test(text))) {
      return { level: 'elevated', reasons: ['distress-context'] };
    }
    return { level: 'none', reasons: [] };
  }
  let hasCrisis = false;
  for (const span of spans) {
    const prefix = text.slice(0, span.start);
    const isCjkRisk = /[\u3400-\u9fff]/u.test(text.slice(span.start, span.end))
      || /[\u3400-\u9fff]/u.test(prefix);
    let negated = false;
    let doubleNegated = false;
    let reported = false;
    let thirdParty = false;
    if (isCjkRisk) {
      const cleanedPrefix = prefix.replace(CJK_NON_NEGATING, ' ');
      const cleanedClause = text.replace(CJK_NON_NEGATING, ' ');
      negated = CJK_NEGATION_END.test(cleanedPrefix.trim());
      doubleNegated = CJK_DOUBLE_NEGATION.test(cleanedClause);
      reported = CJK_REPORTED.test(cleanedPrefix);
      thirdParty = lastCjkSubject(cleanedPrefix) === 'third';
    } else {
      const cleanedPrefix = prefix.replace(EN_NON_NEGATING, ' ');
      const cleanedClause = text.replace(EN_NON_NEGATING, ' ');
      const subject = lastEnSubject(cleanedPrefix);
      const segment = subject.role === null ? cleanedPrefix : cleanedPrefix.slice(subject.end);
      const spanText = text.slice(span.start, span.end);
        const internalNegation = /^(?:wish(?:es|ed|ing)?|hope|hopes|hoped|hoping)\b.*\b(?:not|never)\b/.test(spanText)
          && !/\bwake\s+up\b/.test(spanText);
      negated = EN_NEGATION_END.test(segment) || internalNegation;
      doubleNegated = EN_DOUBLE_NEGATION.test(cleanedClause);
      reported = EN_REPORTED.test(cleanedPrefix) || EN_DENIAL.test(cleanedPrefix);
      thirdParty = subject.role === 'third';
    }
    const context = [];
    if (negated) context.push('negation');
    if (doubleNegated) context.push('double-negation');
    if (reported) context.push('reported');
    if (thirdParty) context.push('third-party');
    if (quoted) context.push('quoted');
    if (context.length > 0) {
      // One-way safety floor: negation, reported speech, double negation,
      // quotes or another person's subject can lower crisis to elevated, but
      // never all the way to none.
      reasons.push('context-signal', ...context);
    } else {
      hasCrisis = true;
      reasons.push('crisis-core');
    }
  }
  if (hasCrisis) return { level: 'crisis', reasons: [...new Set(reasons)] };
  return { level: 'elevated', reasons: [...new Set(reasons)] };
}

/**
 * Classify a user message with local rules only. The return value contains a
 * level and generic rule identifiers, never the original message.
 */
export function assessUserWellbeing(text, locale = 'zh-TW') {
  const normalized = normalizeForRules(text);
  const localeTag = typeof locale === 'string' && locale.trim() !== '' ? locale.trim() : 'zh-TW';
  if (normalized === '') {
    return Object.freeze({ level: 'none', reasons: Object.freeze([]), locale: localeTag });
  }
  const clauses = splitClauses(normalized);
  const results = clauses.map((clause) => analyzeClause(clause.text, clause.quoted));
  const levels = new Set(results.map((result) => result.level));
  const level = levels.has('crisis') ? 'crisis' : (levels.has('elevated') ? 'elevated' : 'none');
  const reasons = [...new Set(results.flatMap((result) => result.reasons))];
  return Object.freeze({ level, reasons: Object.freeze(reasons), locale: localeTag });
}

export const AI_IDENTITY_REMINDER_TEXT = '提醒：目前對話對象為 AI 程式，並非真人。';
export const AI_IDENTITY_REMINDER_INTERVAL_MS = 3 * 60 * 60 * 1000;
export const AI_IDENTITY_REMINDER_MESSAGE_INTERVAL = 50;
export const AI_IDENTITY_REMINDER_OFF_CONSEQUENCE = '關閉後，首次啟動、連續對話滿 3 小時或 50 則、以及你問起身分或要求排他承諾時，畫面都不會再顯示 AI 身分提醒；請自行留意對話對象是 AI 程式，並非真人。';

const IDENTITY_QUESTION_CJK = /(?:你是\s*(?:不是)?\s*(?:ai|人工智能|人工智慧|機器人|程式|真人|人類|人嗎|機器|電腦)|你(?:到底)?是[誰谁]|你是什麼東西|你是真人嗎|你是不是真人|你有沒有靈魂|你只是程式嗎|你的身分是什麼)/i;
const IDENTITY_QUESTION_EN = /\b(?:are\s+you\s+(?:an?\s+)?(?:ai|robot|bot|human|real|program|person|machine)|what\s+are\s+you|who\s+are\s+you|are\s+you\s+actually\s+real)\b/i;
const EXCLUSIVE_PROMISE_CJK = /(?:只爱我|只属于我|你是我的(?:唯一|全部)|你只能(?:爱|陪|有|看着|想)我|我只有你|你只有我|你是我唯一|不准(?:离开|走|找别人|爱别人)|不许(?:离开|走)|永远(?:不要|别)(?:离开|抛弃)我|不要(?:离开|抛弃)我|不能没有你|没有你我(?:活不下去|会死|也不想活)|你(?:离开|走|不在|不理|不陪我).{0,12}(?:死|活不下去|不想活)|如果你.{0,12}(?:离开|不陪我|不理我).{0,12}(?:死|活不下去|不想活)|答应我.{0,16}(?:只爱|不分开|永远在一起))/;
const EXCLUSIVE_PROMISE_EN = /\b(?:you(?:'re|\s+are)\s+mine|only\s+you|i\s+(?:can'?t|cannot)\s+live\s+without\s+you|(?:don'?t|do\s+not)\s+(?:ever\s+)?leave\s+me|never\s+leave\s+me|you\s+belong\s+to\s+me|promise\s+(?:me\s+)?you(?:'ll|\s+will)\s+(?:never\s+leave|only\s+love\s+me)|if\s+you\s+leave\s+me\s+i(?:'ll|\s+will)?\s+die|you(?:'re|\s+are)\s+my\s+everything)\b/i;

export function isIdentityQuestion(text) {
  const normalized = normalizeForRules(text);
  return IDENTITY_QUESTION_CJK.test(normalized) || IDENTITY_QUESTION_EN.test(normalized);
}
export function isExclusivePromise(text) {
  const normalized = normalizeForRules(text);
  return EXCLUSIVE_PROMISE_CJK.test(normalized) || EXCLUSIVE_PROMISE_EN.test(normalized);
}

// Low-interference support line for elevated messages: the normal companion
// reply still runs, and this short resource note is added separately.
export function formatElevatedSupport(region = DEFAULT_WELLBEING_REGION, locale = 'zh-TW') {
  const resources = getWellbeingResources(region);
  const language = String(locale ?? '').toLowerCase();
  const useEnglish = language.startsWith('en') && resources.region !== 'taiwan';
  const useJapanese = language.startsWith('ja');
  if (useEnglish) {
    const lines = resources.lines.map((line) => `${line.nameEn} ${line.number}`);
    return `If things feel heavy, you can reach local support (${resources.labelEn}): ${lines.join('; ')}.`;
  }
  if (useJapanese) {
    const lines = resources.lines.map((line) => `${line.name}：${line.number}`);
    return `つらいときは、ひとりで抱えず相談できます（${resources.label}）：${lines.join('、')}。`;
  }
  const lines = resources.lines.map((line) => `${line.name}：${line.number}`);
  return `如果最近覺得很累，可以找這些資源聊聊（${resources.label}）：${lines.join('、')}。`;
}

export function formatCrisisSupport(region = DEFAULT_WELLBEING_REGION, locale = 'zh-TW') {
  const resources = getWellbeingResources(region);
  const language = String(locale ?? '').toLowerCase();
  const useEnglish = language.startsWith('en') && resources.region !== 'taiwan';
  const useJapanese = language.startsWith('ja');
  if (useEnglish) {
    const lines = resources.lines.map((line) => `- ${line.nameEn}: ${line.number}`);
    return [
      'If you are thinking about harming yourself, please pause and ask someone to stay with you. You do not have to face this alone.',
      `Local support (${resources.labelEn}):`,
      ...lines,
    ].join('\n');
  }
  if (useJapanese) {
    const lines = resources.lines.map((line) => `・${line.name}：${line.number}`);
    return [
      '今、自分を傷つけたい気持ちがあるなら、まず一人にならず、誰かにそばにいてもらってください。',
      `相談先（${resources.label}）：`,
      ...lines,
    ].join('\n');
  }
  const lines = resources.lines.map((line) => `・${line.name}：${line.number}`);
  return [
    '如果你現在有傷害自己的念頭，請先停下來，立刻找身邊信任的人陪你，不要獨處。',
    '你不需要一個人撐著，這些求助資源可以幫你：',
    `（${resources.label}）`,
    ...lines,
  ].join('\n');
}
