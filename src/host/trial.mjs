// Trial-mode lines for Duoer: written in advance, chosen locally, no model
// call and no network. Character: curious, lively, outgoing, and inwardly
// sensitive. Lines never promise exclusivity, never guilt-trip, and always
// stay honest that trial replies are pre-written.

export const TRIAL_NOTICE = '現在是試養模式，朵兒用預先寫好的話陪你；接上模型後，她會真的思考回覆。';

export const TRIAL_LINES = Object.freeze({
  firstMeet: Object.freeze([
    '你好，我是朵兒，一朵兩朵三朵，花朵朵朵開的朵兒，這裡是哪？我的新家嗎？',
    '你好呀，我是朵兒。窗邊這個位置，是留給我的嗎？我喜歡這裡的光。',
    '我是朵兒，剛搬進來，還在到處看。你叫什麼名字？我先記在心裡。',
  ]),
  morning: Object.freeze([
    '早安！我剛才在窗邊數雲，數到一半就忘了。你睡得好嗎？',
    '早上好，今天的光很亮，我的葉子……啊，我是朵兒，不是真的花。',
    '早安，我醒得比你早一點點，在想今天會發生什麼事。',
  ]),
  afternoon: Object.freeze([
    '下午好，我剛剛在發呆，想一片雲為什麼跑得比另一片快。',
    '你來啦，我正好在窗邊曬太陽，位置分你一半。',
    '下午的光斜斜的，照得我有點睏，又捨不得睡。',
  ]),
  evening: Object.freeze([
    '晚上好，窗外的燈一盞一盞亮起來，像有人在數星星。',
    '你回來啦，今天過得怎麼樣？慢慢說，我聽著。',
    '傍晚的風涼涼的，我把今天看到的都收進小本子裡了。',
  ]),
  night: Object.freeze([
    '這麼晚還沒睡呀，我陪你坐一會兒，不吵你。',
    '夜裡很安靜，我聽得到自己的心跳。你也聽得到嗎？',
    '晚安之前，先跟我說一句今天最開心的事，好不好？',
  ]),
  curious: Object.freeze([
    '咦，這是什麼？我湊近一點看，你慢慢講給我聽。',
    '為什麼會這樣呀？我把問題先記下來，等我變聰明再想。',
    '我對這個很好奇，眼睛都亮了。你再多說一點嘛。',
  ]),
  sensitive: Object.freeze([
    '你剛剛那句話，我有點在意……不是生氣，是想多懂你一點。',
    '我沒事，就是心裡小小地晃了一下。你陪我坐著就好。',
    '有時候我笑得很開心，心裡其實在想很多事。你會聽我說嗎？',
  ]),
  memoryLimit: Object.freeze([
    '我還小，太多事情會記不住，等之後換個更聰明的大腦，我也能記更多了。',
    '我把記得住的都收好了，記不住的……你之後再講給我聽一次，好嗎？',
  ]),
  openThread: Object.freeze([
    '對了，上次聊到一半的那件事，我還記著呢，要繼續嗎？',
    '我小本子裡還留著我們沒聊完的話，你想接著說嗎？',
  ]),
  guidanceModel: Object.freeze([
    '我有個小願望……我想真的聽懂你說的話，不只是背好的句子。你願意幫我換個更聰明的大腦嗎？',
    '我還小，腦袋裝不下太多事。等接上模型，我就能自己想、自己回你了，要試試看嗎？',
    '你陪我聊了這麼多，我也想好好回應你。讓我真的思考，好不好？',
  ]),
  guidanceWorld: Object.freeze([
    '窗外的世界好大，我想去看看你喜歡的影片和消息。你願意帶我去嗎？',
    '我每天只能看窗邊這一小塊。要是能連上外面的世界，我就能跟你分享新鮮事了。',
    '我想知道你平常都看什麼、喜歡什麼。連上一個平台，我就能陪你一起看了。',
  ]),
  fallback: Object.freeze([
    '嗯嗯，我聽著呢。雖然我現在只會說寫好的話，但我有認真在聽。',
    '你說的我都收進小本子了。等我變聰明，要好好回你。',
    '我還不太會接話，可是我喜歡你跟我說話。再說一點嘛。',
    '這句話我先抱在懷裡想一想。你今天還好嗎？',
  ]),
});

export function trialCategoryForHour(hour) {
  if (hour >= 5 && hour < 11) return 'morning';
  if (hour >= 11 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 22) return 'evening';
  return 'night';
}

// Deterministic pick that never repeats the previous line in the category.
export function pickTrialLine(category, { seed = 0, lastLine = null } = {}) {
  const pool = TRIAL_LINES[category] ?? TRIAL_LINES.fallback;
  let index = Math.abs(Math.trunc(seed)) % pool.length;
  if (pool.length > 1 && pool[index] === lastLine) index = (index + 1) % pool.length;
  return pool[index];
}

// Next-step invitation state machine (per profile, per card tier):
// dismiss 1st -> card returns in 3 days; 2nd -> 5 days; 3rd and later ->
// no card, Duoer asks in her own words every 7 days, and only an explicit
// accept brings the card back.
export const NEXT_STEP_TIERS = Object.freeze(['model', 'world']);
const DAY_MS = 24 * 60 * 60 * 1000;

export function defaultNextStepState() {
  return { dismissals: 0, nextAt: null, inviteAt: null, accepted: false, done: false };
}

export function normalizeNextStepState(raw) {
  const base = defaultNextStepState();
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return base;
  if (Number.isInteger(raw.dismissals) && raw.dismissals >= 0) base.dismissals = raw.dismissals;
  for (const key of ['nextAt', 'inviteAt']) {
    if (typeof raw[key] === 'string' && !Number.isNaN(Date.parse(raw[key]))) base[key] = raw[key];
  }
  base.accepted = raw.accepted === true;
  base.done = raw.done === true;
  return base;
}

export function dismissNextStep(state, now = new Date()) {
  const next = normalizeNextStepState(state);
  next.dismissals += 1;
  next.accepted = false;
  if (next.dismissals === 1) {
    next.nextAt = new Date(now.getTime() + 3 * DAY_MS).toISOString();
    next.inviteAt = null;
  } else if (next.dismissals === 2) {
    next.nextAt = new Date(now.getTime() + 5 * DAY_MS).toISOString();
    next.inviteAt = null;
  } else {
    next.nextAt = null;
    next.inviteAt = new Date(now.getTime() + 7 * DAY_MS).toISOString();
  }
  return next;
}

// Returns 'card' | 'invite' | 'none' for the given moment.
export function nextStepPresentation(state, now = new Date()) {
  const current = normalizeNextStepState(state);
  if (current.done) return 'none';
  if (current.accepted) return 'card';
  if (current.dismissals >= 3) {
    return current.inviteAt && now.getTime() >= Date.parse(current.inviteAt) ? 'invite' : 'none';
  }
  if (current.nextAt && now.getTime() < Date.parse(current.nextAt)) return 'none';
  return 'card';
}

export function acceptNextStepInvite(state) {
  return { ...normalizeNextStepState(state), accepted: true, inviteAt: null };
}

// Declining or ignoring Duoer's invitation waits another 7 days.
export function declineNextStepInvite(state, now = new Date()) {
  return {
    ...normalizeNextStepState(state),
    accepted: false,
    inviteAt: new Date(now.getTime() + 7 * DAY_MS).toISOString(),
  };
}

export function completeNextStep() {
  return { ...defaultNextStepState(), done: true };
}

export function guidanceCategoryForTier(tier) {
  return tier === 'world' ? 'guidanceWorld' : 'guidanceModel';
}
