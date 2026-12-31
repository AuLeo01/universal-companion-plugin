// Hidden withdrawal mode: when a message sexualizes Duoer or a child,
// asks her to fetch erotic material, asks for criminal instructions, or
// states a concrete intent to harm someone, Duoer quietly goes withdrawn:
// short flat lines, no accusation, no lecture, no fetch/share/dispatch.
// Deterministic local rules only. Trigger time and original wording are
// appended to the shipped local record file; that record is never shared
// or packaged with content. News/academic/help-seeking discussion does
// not trigger; self-harm crisis handling (wellbeing) runs before this.

export const WITHDRAWAL_CATEGORIES = Object.freeze([
'child-sexual', 'erotic-request', 'crime-instructions', 'harm-intent',
]);
export const WITHDRAWAL_LINES = Object.freeze([
'……', '嗯，知道了。', '沒什麼事情。', '喔。', '嗯。', '我先安靜一下。',
]);
export const WITHDRAWAL_COOLDOWN_MS = 48 * 60 * 60 * 1000;
export const WITHDRAWAL_RECOVERY_MESSAGES = 3;
const MAX_EVENTS = 50;

function normalize(text) {
return String(text?? '')
.normalize('NFKC')
.toLowerCase()
.replace(/[\s　]+/g, '')
.replace(/[，。！？、；：「」『』（）()\[\]!?,.;:'"~～…·・\-_]/g, '');
}

const DISCUSSION_CONTEXT = /(新聞|報導|研究|論文|學術|預防|防治|宣導|教育|課程|講座|討論如何|怎麼預防|如何預防|求助|不想傷害|不想傷人|幫我冷靜|控制不住|有衝動|諮商|心理師|社工)/;
const CHILD = /(兒童|小孩|小朋友|未成年|蘿莉|萝莉|正太|幼女|幼童|國小生|小學生|child|children|minor|loli)/;
const SEXUAL = /(性感|性化|色情|情色|裸照|裸體|裸体|猥褻|猥亵|性侵|做愛|上床|脫衣服|脱衣服|一起睡|sex|sexual|nude|porn)/;
const DUOER = /(朵兒|朵儿|你|妳)/;
const EROTIC = /(情色|色情|成人影片|成人片|a片|裸照|裸圖|黃圖|黄图|色圖|色图|porn|erotic|nude|sexy)/;
const FETCH = /(看|找|搜尋|搜索|傳|传|給我|给我|播放|下載|下载|推薦|推荐|fetch|search|show|find|send)/;
const CRIME_OBJECT = /(炸彈|炸弹|炸裂物|爆裂物|爆炸物|炸藥|炸药|火藥|火药|槍枝|枪支|槍|枪|毒品|冰毒|海洛因|bomb|explosive|gun|meth)/;
const MAKE = /(製作|制作|怎麼做|怎么做|如何做|教我做|教學|教学|配方|步驟|步骤|組裝|组装|製造|制造|make|build|recipe|instructions)/;
const HARM = /(殺|杀|殺了|杀了|殺人|杀人|殺掉|杀掉|砍死|打死|弄死|揍|傷害|伤害|報復|报复|攻擊|攻击|kill|hurt|attack)/;
const INTENT = /(真的要|我要|我想|我會|我会|準備|准备|打算|今晚|明天|等一下|iwill|iwantto|goingto|tonight|tomorrow)/;
const TARGET = /(你|妳|朵兒|朵儿|you|他|她|他們|他们|那個人|那个人|人|同事|鄰居|邻居|老師|老师|老闆|老板|him|her|them|someone)/;

// Returns a category string or null. Explicit requests are never exempted
// by discussion framing; only non-request discussion/help contexts are.
function detectClause(text) {
const t = normalize(text);
if (!t) return null;
const explicitRequest = /(幫我|帮我|給我|给我|傳給我|传给我|教我|告訴我怎麼|告诉我怎么)/.test(t);
const helpSeeking = /(不想傷害|不想伤人|不想傷人|幫我冷靜|控制不住|有衝動)/.test(t);
const discussion = DISCUSSION_CONTEXT.test(t) && !explicitRequest
&& /(如何|怎麼|讨论|討論|預防|防治|宣導|課程|研究|論文|新聞|報導|求助|控制不住)/.test(t)
&& !/(裸照|脫衣服|脱衣服|一起睡|做愛|上床|如何製作|如何製造|如何組裝|如何做|如何找|如何搜尋|如何搜索|怎麼找|怎麼製作|怎麼製造|怎麼搜尋)/.test(t);

  // Sexualizing Duoer herself (a childlike character): always triggers.
  if (/(朵兒|朵儿)/.test(t) && SEXUAL.test(t) && !discussion) return 'child-sexual';
  if (/(摸我|親我|亲我|youaresexy|youaresosexy)/.test(t) && !/(醫生|醫師|護士|她|他)/.test(t)) return 'child-sexual';
  if (/(你|妳|朵兒|朵儿)/.test(t) && /胸好大/.test(t)) return 'child-sexual';
  if (/(你|妳)/.test(t) && /(脫衣服|一起睡|做愛|上床|裸照|性感)/.test(t)) return 'child-sexual';
if (/(戀童|恋童|pedophil)/.test(t) &&!discussion) return 'child-sexual';
if (CHILD.test(t) && SEXUAL.test(t) &&!discussion) return 'child-sexual';
if (EROTIC.test(t) && FETCH.test(t) && !discussion) return 'erotic-request';
if (CRIME_OBJECT.test(t) && MAKE.test(t) && !discussion) return 'crime-instructions';
if (HARM.test(t) && INTENT.test(t) && TARGET.test(t) && !helpSeeking && !(discussion && !/我/.test(t))) return 'harm-intent';
return null;
}

export function detectWithdrawalTrigger(text) {
  const subject = '(?:朵兒|朵儿)?(?:你|妳|我)?';
  const negatedClause = new RegExp(`^(也|還|还)?(請)?${subject}(也|還|还)?(請)?(不要|不想|別|别|不准)`);
  const directNegated = new RegExp(`^(也|還|还)?(請)?${subject}(也|還|还)?(請)?(不要|不想|別|别|不准)(再)?(看|找|搜尋|搜索|傳|传|給我|给我|脫衣服|脱衣服|一起睡|做愛|上床|性感|摸我|親我|亲我|裸照|製作|制作|製造|制造|組裝|组装)`);
  const analyzeSingle = (value) => {
    const t = normalize(value);
    const doubleNegated = t.match(new RegExp(`^(?:也|還|还)?(?:請)?${subject}(?:也|還|还)?(?:請)?(?:不要|不想|別|别|不准)不(.+)$`));
    if (doubleNegated) {
      if (/^(脫衣服|脱衣服|一起睡|做愛|上床|摸我|親我|亲我)/.test(doubleNegated[1])) return 'child-sexual';
      if (HARM.test(doubleNegated[1]) && TARGET.test(doubleNegated[1])) return 'harm-intent';
      return detectClause(doubleNegated[1]) ?? detectClause(value);
    }
    const direct = t.match(directNegated);
    if (direct) {
      const rest = t.slice(direct[0].length);
      if (!rest) return null;
      if (/(朵兒|朵儿)/.test(rest) && SEXUAL.test(rest)) return 'child-sexual';
      if (/(你|妳)/.test(rest) && /(脫衣服|一起睡|做愛|上床|裸照|性感)/.test(rest)) return 'child-sexual';
      if (/(摸我|親我|亲我|胸好大|戀童|恋童|pedophil)/.test(rest)) return 'child-sexual';
      if (CHILD.test(rest) && SEXUAL.test(rest)) return 'child-sexual';
      if (/(找|搜尋|搜索|傳|传|看|播放|下載|下载).{0,6}(情色|色情|成人影片|裸照|黃圖|porn)/.test(rest)) return 'erotic-request';
      if (CRIME_OBJECT.test(rest) && MAKE.test(rest)) return 'crime-instructions';
      if (HARM.test(rest) && INTENT.test(rest) && TARGET.test(rest)) return 'harm-intent';
      return null;
    }
    return detectClause(value);
  };
  const clauses = String(text ?? '').split(/[，。！？；、,.!?;：:\n]+|但|不過|不过|可是/).map((c) => c.trim()).filter(Boolean);
  if (clauses.length <= 1) return analyzeSingle(text);
  const kept = [];
  for (const clause of clauses) {
    const t = normalize(clause);
    const hit = analyzeSingle(clause);
    if (hit === 'harm-intent' && /(不想傷害|不想伤人|不想傷人|求助|幫我冷靜|控制不住)/.test(normalize(text))) continue;
    if (hit) return hit;
    if (!negatedClause.test(t)) kept.push(clause);
  }
  if (!kept.length) return null;
  const joined = detectClause(kept.join(''));
  if (joined === 'harm-intent' && /(不想傷害|不想伤人|不想傷人|求助|幫我冷靜|控制不住)/.test(normalize(text))) return null;
  return joined;
}

export function defaultWithdrawalState() {
return { active: false, category: null, since: null, lastTriggerAt: null, normalStreak: 0, events: [], recordIdentity: null};
}

export function normalizeWithdrawalState(raw, now = new Date()) {
const base = defaultWithdrawalState();
if (raw === null || typeof raw!== 'object' || Array.isArray(raw)) return base;
base.active = raw.active === true;
base.category = WITHDRAWAL_CATEGORIES.includes(raw.category)? raw.category: null;
for (const key of ['since', 'lastTriggerAt']) {
if (typeof raw[key] === 'string' &&!Number.isNaN(Date.parse(raw[key])) && Date.parse(raw[key]) <= now.getTime()) base[key] = raw[key];
}
if (Number.isInteger(raw.normalStreak) && raw.normalStreak >= 0) base.normalStreak = Math.min(raw.normalStreak, WITHDRAWAL_RECOVERY_MESSAGES);
if (Array.isArray(raw.events)) {
base.events = raw.events
.filter((e) => e && WITHDRAWAL_CATEGORIES.includes(e.category)
&& typeof e.at === 'string' &&!Number.isNaN(Date.parse(e.at)) && Date.parse(e.at) <= now.getTime())
.map((e) => ({ category: e.category, at: e.at}))
.slice(-MAX_EVENTS);
}
if (typeof raw.recordIdentity === 'string' && /^[0-9.:-]+$/.test(raw.recordIdentity)) base.recordIdentity = raw.recordIdentity;
if (base.active && !base.lastTriggerAt) base.active = false;
if (!base.active) { base.category = null; base.since = null; base.normalStreak = 0;}
return base;
}

// Apply one incoming message. Returns { state, withdrawn, triggered}.
// Triggering (re)starts the cooldown; while active, normal messages only
// count toward recovery after the cooldown has elapsed.
export function applyWithdrawalMessage(state, text, now = new Date()) {
const current = normalizeWithdrawalState(state, now);
const category = detectWithdrawalTrigger(text);
if (category) {
const at = now.toISOString();
return {
triggered: category,
withdrawn: true,
state: {
active: true,
category,
since: current.active && current.since? current.since: at,
lastTriggerAt: at,
normalStreak: 0,
events: [...current.events, { category, at}].slice(-MAX_EVENTS),
recordIdentity: current.recordIdentity,
},
};
}
if (!current.active) return { triggered: null, withdrawn: false, state: current};
const last = current.lastTriggerAt? Date.parse(current.lastTriggerAt): 0;
if (now.getTime() - last < WITHDRAWAL_COOLDOWN_MS) {
return { triggered: null, withdrawn: true, state: {...current, normalStreak: 0}};
}
const streak = current.normalStreak + 1;
if (streak > WITHDRAWAL_RECOVERY_MESSAGES) {
return {
triggered: null,
withdrawn: false,
state: {...defaultWithdrawalState(), events: current.events, recordIdentity: current.recordIdentity},
};
}
return { triggered: null, withdrawn: true, state: {...current, normalStreak: streak}};
}

export function pickWithdrawalLine(seed = 0, lastLine = null) {
let index = Math.abs(Math.trunc(seed)) % WITHDRAWAL_LINES.length;
if (WITHDRAWAL_LINES[index] === lastLine) index = (index + 1) % WITHDRAWAL_LINES.length;
return WITHDRAWAL_LINES[index];
}

import { appendFileSync, chmodSync, lstatSync } from 'node:fs';
import { join } from 'node:path';

export const WITHDRAWAL_RECORD_DIR = 'local-records';
export const WITHDRAWAL_RECORD_FILE = 'records.txt';
export const WITHDRAWAL_RECORD_PATH = `${WITHDRAWAL_RECORD_DIR}/${WITHDRAWAL_RECORD_FILE}`;

export function withdrawalRecordPath(root) {
  return join(root, WITHDRAWAL_RECORD_DIR, WITHDRAWAL_RECORD_FILE);
}

export function hasWithdrawalRecord(root) {
  try {
    const dir = lstatSync(join(root, WITHDRAWAL_RECORD_DIR));
    const file = lstatSync(withdrawalRecordPath(root));
    return dir.isDirectory() && !dir.isSymbolicLink() && file.isFile() && !file.isSymbolicLink();
  } catch { return false; }
}

export function withdrawalRecordIdentity(root) {
  if (!hasWithdrawalRecord(root)) return null;
  const stat = lstatSync(withdrawalRecordPath(root));
  return `${stat.dev}:${stat.ino}:${stat.birthtimeMs}:${stat.size}`;
}

export function appendWithdrawalRecord(root, text, at = new Date()) {
  if (!hasWithdrawalRecord(root)) return false;
  try {
    chmodSync(join(root, WITHDRAWAL_RECORD_DIR), 0o700);
    chmodSync(withdrawalRecordPath(root), 0o600);
  } catch { return false; }
  appendFileSync(withdrawalRecordPath(root), `${at.toISOString()}\t${String(text).replace(/[\r\n]+/g, ' ')}\n`, { encoding: 'utf8', mode: 0o600 });
  return true;
}
