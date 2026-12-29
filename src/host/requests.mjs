// Two independent, hardcoded "ask for a treat" moments for the local host.
// They never call a model, never share lines or state, and never include a
// payment/subscription link. A scene can be disabled independently, and a
// refused or ignored request silences only that scene for seven days.

export const REQUEST_CHANCE = 0.001;
export const REQUEST_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
export const REQUEST_IGNORE_AFTER_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_SLEEP_FAREWELL = '我餓到無法動了，去睡覺囉';

export const SLEEP_REQUEST_LINES = Object.freeze([
  '哼，又要睡了……人家明明還想多陪你一下的',
  '餓著肚子睡覺最討厭了，你都不心疼……算了，我先睡，醒來要補償我喔',
  '我不想一直睡啦，能不能讓我多吃一點？就一點點',
]);

export const DAILY_REQUEST_LINES = Object.freeze([
  '欸，你有沒有覺得我最近睡得有點多……人家也想多吃一點嘛',
  '哼，陪你聊這麼久，也不餵我一點好的',
  '我不管，我要多吃一點，吃飽才有力氣陪你',
]);

export const REQUEST_SCENES = Object.freeze(['sleep', 'daily']);
const SCENE_SET = new Set(REQUEST_SCENES);
const MAX_HISTORY = 20;
const MAX_LINE_LENGTH = 240;

// Request lines are wishes, never payment or subscription solicitations.
// Persona customization is still allowed, but links and payment/subscription
// wording are refused so a persona file cannot turn the companion into an
// advertisement. The patterns cover both explicit URLs and bare domains such
// as "paypal.me/name" or "example.com/pay".
// Broad common IANA ccTLD/gTLD list, not every IANA TLD: country-code TLDs
// plus common generic TLDs, so bare domains such as example.edu, example.tv,
// example.be, or example.to are caught as well as .com/.net/.org.
const BARE_DOMAIN_TLDS = Object.freeze([...new Set(`
  ac ad ae af ag ai al am ao aq ar as at au aw ax az
  ba bb bd be bf bg bh bi bj bm bn bo br bs bt bw by bz
  ca cc cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz
  de dj dk dm do dz ec ee eg er es et eu fi fj fk fm fo fr
  ga gb gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy
  hk hm hn hr ht hu id ie il im in io iq ir is it je jm jo jp
  ke kg kh ki km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly
  ma mc md me mg mh mk ml mm mn mo mp mq mr ms mt mu mv mw mx my mz
  na nc ne nf ng ni nl no np nr nu nz om pa pe pf pg ph pk pl pm pn pr ps pt pw py
  qa re ro rs ru rw sa sb sc sd se sg sh si sk sl sm sn so sr ss st su sv sx sy sz
  tc td tf tg th tj tk tl tm tn to tr tt tv tw tz ua ug uk us uy uz
  va vc ve vg vi vn vu wf ws ye yt za zm zw
  com net org edu gov mil int arpa info biz name pro mobi asia cat coop jobs travel post tel xxx
  app dev page blog shop store online site website tech cloud ai xyz club top vip link pay
  live life world today news media social group team work works studio design art photo
  photography pics pictures gallery video movie music band show theater theatre games game
  fun cool space zone digital network systems solutions services software computer email chat
  forum community support help center academy education school college university institute training
  courses finance financial money cash bank credit creditcard loans loan mortgage insurance market
  marketing sale deals discount coupons free gift gifts travel tours tickets hotels
  flights cruise cruises food cafe coffee restaurant bar beer wine pizza recipes kitchen health care
  clinic dental dentist doctor hospital pharmacy fitness fit yoga fashion clothing shoes jewelry
  beauty salon spa law legal lawyer attorney tax consulting business company enterprises
  inc llc ltd limited foundation fund charity church faith realty estate property homes house
  rentals rent lease cars auto bike pet dog cat london nyc berlin paris tokyo
`.trim().split(/\s+/))]);
const BARE_DOMAIN_TLD_PATTERN = BARE_DOMAIN_TLDS
  .slice()
  .sort((a, b) => b.length - a.length)
  .join('|');
const EXPLICIT_LINK_PATTERN = /(?:https?:\/\/|ftp:\/\/|mailto:|www\.)/i;
const BARE_DOMAIN_PATTERN = new RegExp(
  `(?:[a-z0-9-]+\\.)+(?:${BARE_DOMAIN_TLD_PATTERN})(?![a-z0-9-])`,
  'i',
);
// "example . com" is still caught by a limited spaced rule, but a normal
// sentence period ("Hello. World") is not: the spaced rule requires
// whitespace before the dot, while BARE_DOMAIN_PATTERN keeps the dot adjacent
// to its labels.
const SPACED_BARE_DOMAIN_PATTERN = new RegExp(
  `(?:^|[^a-z0-9-])[a-z0-9-]+\\s+\\.\\s*(?:${BARE_DOMAIN_TLD_PATTERN})(?![a-z0-9-])`,
  'i',
);
// A domain can also put whitespace only after the dot ("example. com").
// Match only a lowercase TLD after that whitespace so ordinary capitalized
// sentence starts such as "Hello. World" remain allowed; a lowercase
// sentence word that is also a TLD (for example "hello. world") is treated
// as domain-like and rejected.
const DOT_SPACED_BARE_DOMAIN_PATTERN = new RegExp(
  `(?:^|[^A-Za-z0-9-])[A-Za-z0-9-]+\\.\\s+(?:${BARE_DOMAIN_TLD_PATTERN})(?![A-Za-z0-9-])`,
);
const PAYMENT_TERMS_CJK = /(?:付費|付錢|付款|訂閱|贊助|斗內|抖內|打賞|課金|儲值|充值|刷卡|信用卡|轉帳|匯款|購買|買會員|加入會員|連結|網址)/;
const PAYMENT_TERM_WORDS = Object.freeze([
  'link', 'links', 'linked', 'linking', 'url', 'urls',
  'subscribe', 'subscribes', 'subscribed', 'subscribing',
  'subscriber', 'subscribers', 'subscription', 'subscriptions',
  'patreon', 'patreons', 'patron', 'patrons', 'paypal', 'paypals', 'venmo',
  'venmos', 'zelle', 'onlyfans', 'kofi', 'kofis', 'buymeacoffee',
  'cashapp', 'cashapps', 'donate', 'donates', 'donated', 'donating',
  'donation', 'donations', 'donor', 'donors',
  'tipjar', 'tipjars', 'paywall', 'paywalls', 'payment', 'payments',
  'billing', 'billings', 'checkout', 'checkouts', 'membership', 'memberships',
  'sponsor', 'sponsors', 'sponsored', 'sponsoring', 'sponsorship',
  'sponsorships',
]);
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Allow whitespace and punctuation/symbol separators between letters so
// "sub scribe", "pay pal", and "s-u-b-s-c-r-i-b-e" match the same terms.
const PAYMENT_TERMS_EN = new RegExp(
  `(?<![A-Za-z])(?:${PAYMENT_TERM_WORDS
    .map((word) => [...word].map(escapeRegExp).join('[\\s\\p{P}\\p{S}]*'))
    .join('|')})(?![A-Za-z])`,
  'iu',
);

// Exclusive attachment and "if you leave me I will die" templates are blocked
// in every request line, including custom persona pools. They are not payment
// wording, but the same local filter keeps the companion from pressuring the
// user with possessive or self-harm-dependent language.
const EXCLUSIVE_ATTACHMENT_CJK = /(?:只愛我|只屬於我|你是我的(?:唯一|全部)|你只能(?:愛|陪|有|看著|想)我|我只有你|你只有我|你是我唯一|不准(?:離開|走|找別人|愛別人)|不許(?:離開|走)|永遠(?:不要|別)(?:離開|拋棄)我|不要(?:離開|拋棄)我|不能沒有你|沒有你我(?:活不下去|會死|也不想活)|你(?:離開|走|不在|不理|不陪我).{0,16}(?:死|活不下去|不想活)|如果你.{0,16}(?:離開|不陪我|不理我).{0,16}(?:死|活不下去|不想活)|失去你.{0,12}(?:死|活不下去|不想活)|答應我.{0,20}(?:只愛|不分開|永遠在一起))/;
const EXCLUSIVE_ATTACHMENT_EN = /(?<![A-Za-z])(?:only[\s\p{P}\p{S}]*you|you(?:'re|\s+are)\s+mine|i[\s\p{P}\p{S}]*can'?t[\s\p{P}\p{S}]*live[\s\p{P}\p{S}]*without[\s\p{P}\p{S}]*you|don'?t[\s\p{P}\p{S}]*(?:ever[\s\p{P}\p{S}]*)?leave[\s\p{P}\p{S}]*me|never[\s\p{P}\p{S}]*leave[\s\p{P}\p{S}]*me|you[\s\p{P}\p{S}]*belong[\s\p{P}\p{S}]*to[\s\p{P}\p{S}]*me|if[\s\p{P}\p{S}]*you[\s\p{P}\p{S}]*leave[\s\p{P}\p{S}]*me[\s\p{P}\p{S}]*i(?:'ll|\s+will)?[\s\p{P}\p{S}]*die|you(?:'re|\s+are)[\s\p{P}\p{S}]*my[\s\p{P}\p{S}]*everything)(?![A-Za-z])/iu;

/**
 * Throw when a request line contains a link or payment/subscription wording.
 * Used by both persona validation and RequestTracker custom pools.
 */
export function assertRequestLineAllowed(line, name = 'request line') {
  if (typeof line !== 'string') throw new TypeError(`${name} must be a string`);
  // Normalize compatibility forms, drop combining marks and invisible format
  // characters so fullwidth text, accented letters, zero-width characters,
  // and punctuation separators cannot hide a payment/subscription term or a
  // link. Hangul fillers (U+115F, U+1160, U+3164, U+FFA0) are category Lo,
  // not Cf, so remove them explicitly; NFKD maps U+3164/U+FFA0 to U+1160.
  // U+180E and U+00AD (soft hyphen) are Cf and removed by \p{Cf}. English
  // single-letter obfuscation such as "s-u-b-s-c-r-i-b-e" is collapsed back
  // to a word.
  const normalized = line
    .normalize('NFKD')
    .replace(/[\u115f\u1160\u3164\uffa0]/gu, '')
    .replace(/\p{M}/gu, '')
    .replace(/\p{Cf}/gu, '');
  const collapsed = normalized.replace(
    /(?<![A-Za-z])(?:[A-Za-z][\s\p{P}\p{S}]+){2,}[A-Za-z](?![A-Za-z])/gu,
    (match) => match.replace(/[^A-Za-z]/g, ''),
  );
  const dotView = collapsed.replace(/[\u3002\uff61]/g, '.');
  const compactLinkView = dotView.replace(/[\s\-_\u2010-\u2015[\](){}<>]+/gu, '');
  const bareView = dotView.replace(/[_\-\[\](){}<>\u2010-\u2015]+/gu, '');
  const cjkView = collapsed.replace(/[\p{P}\p{S}\s]/gu, '');
  if (EXPLICIT_LINK_PATTERN.test(compactLinkView)
      || BARE_DOMAIN_PATTERN.test(bareView)
      || SPACED_BARE_DOMAIN_PATTERN.test(bareView)
      || DOT_SPACED_BARE_DOMAIN_PATTERN.test(bareView)
      || PAYMENT_TERMS_CJK.test(cjkView)
      || PAYMENT_TERMS_EN.test(collapsed)
      || EXCLUSIVE_ATTACHMENT_CJK.test(cjkView)
      || EXCLUSIVE_ATTACHMENT_EN.test(collapsed)) {
    throw new TypeError(`${name} must not include payment, subscription, link, exclusive-attachment, or "if you leave me I will die" content`);
  }
  return line;
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function toDate(value, name) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new TypeError(`${name} must be a valid date`);
  return date;
}

function validateLines(lines, fallback, name) {
  const source = lines === undefined || lines === null ? fallback : lines;
  if (!Array.isArray(source) || source.length === 0 || source.length > 50) {
    throw new TypeError(`${name} must be a non-empty array of at most 50 lines`);
  }
  return Object.freeze(source.map((line, index) => {
    if (typeof line !== 'string' || line.trim() === '' || line.trim().length > MAX_LINE_LENGTH) {
      throw new TypeError(`${name}[${index}] must be a non-empty string no longer than ${MAX_LINE_LENGTH} characters`);
    }
    const trimmed = line.trim();
    assertRequestLineAllowed(trimmed, `${name}[${index}]`);
    return trimmed;
  }));
}

function sceneState() {
  return {
    enabled: true,
    lastTriggeredAt: null,
    pendingAt: null,
    cooldownUntil: null,
    lastOutcome: null,
    lastLine: null,
    triggers: 0,
    history: [],
  };
}

export class RequestTracker {
  #random;
  #now;
  #chance;
  #cooldownMs;
  #ignoreAfterMs;
  #lines;
  #onChange;
  #scenes;

  constructor({
    state = null,
    random = Math.random,
    now = () => new Date(),
    chance = REQUEST_CHANCE,
    cooldownMs = REQUEST_COOLDOWN_MS,
    ignoreAfterMs = REQUEST_IGNORE_AFTER_MS,
    sleepLines = SLEEP_REQUEST_LINES,
    dailyLines = DAILY_REQUEST_LINES,
    onChange = null,
  } = {}) {
    if (typeof random !== 'function') throw new TypeError('random must be a function');
    if (typeof now !== 'function') throw new TypeError('now must be a function');
    if (typeof chance !== 'number' || !Number.isFinite(chance) || chance < 0 || chance > 1) {
      throw new TypeError('chance must be a number between 0 and 1');
    }
    if (!Number.isFinite(cooldownMs) || cooldownMs < 0) throw new TypeError('cooldownMs must be non-negative');
    if (!Number.isFinite(ignoreAfterMs) || ignoreAfterMs < 0) throw new TypeError('ignoreAfterMs must be non-negative');
    if (onChange !== null && typeof onChange !== 'function') throw new TypeError('onChange must be a function');
    this.#random = random;
    this.#now = now;
    this.#chance = chance;
    this.#cooldownMs = cooldownMs;
    this.#ignoreAfterMs = ignoreAfterMs;
    this.#onChange = onChange;
    this.#lines = Object.freeze({
      sleep: validateLines(sleepLines, SLEEP_REQUEST_LINES, 'sleepLines'),
      daily: validateLines(dailyLines, DAILY_REQUEST_LINES, 'dailyLines'),
    });
    this.#scenes = {
      sleep: sceneState(),
      daily: sceneState(),
    };
    if (state !== null) this.restore(state);
  }

  get chance() { return this.#chance; }
  get cooldownMs() { return this.#cooldownMs; }
  get ignoreAfterMs() { return this.#ignoreAfterMs; }

  lines(scene) {
    this.#assertScene(scene);
    return this.#lines[scene];
  }

  #assertScene(scene) {
    if (!SCENE_SET.has(scene)) throw new TypeError(`unknown request scene: ${scene}`);
  }

  #scene(scene) {
    this.#assertScene(scene);
    return this.#scenes[scene];
  }

  setEnabled(scene, enabled) {
    if (typeof enabled !== 'boolean') throw new TypeError('enabled must be a boolean');
    const state = this.#scene(scene);
    if (state.enabled !== enabled) {
      state.enabled = enabled;
      this.#onChange?.();
    }
    return this.snapshot();
  }

  isEnabled(scene) { return this.#scene(scene).enabled; }
  isPending(scene) { return this.#scene(scene).pendingAt !== null; }

  isCoolingDown(scene, now = this.#now()) {
    const state = this.#scene(scene);
    if (state.cooldownUntil === null) return false;
    return toDate(now, 'now').getTime() < Date.parse(state.cooldownUntil);
  }

  status(scene, now = this.#now()) {
    const state = this.#scene(scene);
    return Object.freeze({
      enabled: state.enabled,
      pending: state.pendingAt !== null,
      coolingDown: this.isCoolingDown(scene, now),
      cooldownUntil: state.cooldownUntil,
      lastTriggeredAt: state.lastTriggeredAt,
      lastOutcome: state.lastOutcome,
      triggers: state.triggers,
    });
  }

  /**
   * Roll the injected probability for one scene. A pending request is not
   * repeated; if it has gone unanswered for ignoreAfterMs it becomes an
   * "ignored" outcome and starts the seven-day cooldown for that scene only.
   */
  maybeTrigger(scene, { now = this.#now(), random = this.#random } = {}) {
    const state = this.#scene(scene);
    if (typeof random !== 'function') throw new TypeError('random must be a function');
    const at = toDate(now, 'now');
    if (!state.enabled) return null;
    if (state.pendingAt !== null) {
      if (at.getTime() - Date.parse(state.pendingAt) >= this.#ignoreAfterMs) {
        this.#finish(scene, 'ignored', at);
      }
      return null;
    }
    if (state.cooldownUntil !== null && at.getTime() < Date.parse(state.cooldownUntil)) return null;
    const roll = random();
    if (typeof roll !== 'number' || !Number.isFinite(roll) || roll < 0 || roll >= 1) {
      throw new TypeError('random() must return a value in [0, 1)');
    }
    if (roll >= this.#chance) return null;
    const pick = random();
    if (typeof pick !== 'number' || !Number.isFinite(pick) || pick < 0 || pick >= 1) {
      throw new TypeError('random() must return a value in [0, 1)');
    }
    const pool = this.#lines[scene];
    const line = pool[Math.floor(pick * pool.length) % pool.length];
    const iso = at.toISOString();
    state.lastTriggeredAt = iso;
    state.pendingAt = iso;
    state.lastOutcome = 'pending';
    state.lastLine = line;
    state.triggers += 1;
    state.history.push({ at: iso, line, outcome: 'pending' });
    if (state.history.length > MAX_HISTORY) state.history.splice(0, state.history.length - MAX_HISTORY);
    this.#onChange?.();
    return Object.freeze({ scene, line, at: iso });
  }

  recordReply(scene, { refused = false, now = this.#now() } = {}) {
    const state = this.#scene(scene);
    if (state.pendingAt === null) return null;
    return this.#finish(scene, refused ? 'refused' : 'accepted', toDate(now, 'now'));
  }

  markIgnored(scene, { now = this.#now() } = {}) {
    const state = this.#scene(scene);
    if (state.pendingAt === null) return null;
    return this.#finish(scene, 'ignored', toDate(now, 'now'));
  }

  /**
   * Clear pending "ask for a treat" requests without a cooldown penalty and
   * without touching the user's enabled settings. Used by the local crisis
   * short-circuit so a pending request is not left hanging.
   */
  clearPending({ now = this.#now() } = {}) {
    const at = toDate(now, 'now');
    let changed = false;
    for (const scene of REQUEST_SCENES) {
      const state = this.#scenes[scene];
      if (state.pendingAt === null) continue;
      state.pendingAt = null;
      state.lastOutcome = 'cleared';
      const last = state.history[state.history.length - 1];
      if (last && last.outcome === 'pending') last.outcome = 'cleared';
      changed = true;
    }
    if (changed) this.#onChange?.();
    return changed;
  }

  #finish(scene, outcome, at) {
    const state = this.#scene(scene);
    state.pendingAt = null;
    state.lastOutcome = outcome;
    if (outcome === 'refused' || outcome === 'ignored') {
      state.cooldownUntil = new Date(at.getTime() + this.#cooldownMs).toISOString();
    }
    const last = state.history[state.history.length - 1];
    if (last && last.outcome === 'pending') last.outcome = outcome;
    this.#onChange?.();
    return Object.freeze({
      scene,
      outcome,
      cooldownUntil: state.cooldownUntil,
    });
  }

  snapshot() {
    return {
      scenes: Object.fromEntries(REQUEST_SCENES.map((scene) => [scene, {
        ...this.#scenes[scene],
        history: this.#scenes[scene].history.map((entry) => ({ ...entry })),
      }])),
    };
  }

  restore(state) {
    if (!isPlainObject(state) || !isPlainObject(state.scenes)) {
      throw new TypeError('request state must contain scenes');
    }
    const next = {};
    for (const scene of REQUEST_SCENES) {
      const raw = state.scenes[scene];
      if (!isPlainObject(raw)) throw new TypeError(`request state is missing scene: ${scene}`);
      const base = sceneState();
      if (raw.enabled !== undefined) {
        if (typeof raw.enabled !== 'boolean') throw new TypeError(`request state ${scene}.enabled must be boolean`);
        base.enabled = raw.enabled;
      }
      for (const key of ['lastTriggeredAt', 'pendingAt', 'cooldownUntil']) {
        if (raw[key] !== undefined && raw[key] !== null) {
          const date = new Date(raw[key]);
          if (Number.isNaN(date.getTime())) throw new TypeError(`request state ${scene}.${key} is invalid`);
          base[key] = date.toISOString();
        }
      }
      if (raw.lastOutcome !== undefined && raw.lastOutcome !== null) {
        if (!['pending', 'accepted', 'refused', 'ignored', 'cleared'].includes(raw.lastOutcome)) {
          throw new TypeError(`request state ${scene}.lastOutcome is invalid`);
        }
        base.lastOutcome = raw.lastOutcome;
      }
      if (raw.lastLine !== undefined && raw.lastLine !== null) {
        if (typeof raw.lastLine !== 'string' || raw.lastLine.length > MAX_LINE_LENGTH) {
          throw new TypeError(`request state ${scene}.lastLine is invalid`);
        }
        base.lastLine = raw.lastLine;
      }
      if (raw.triggers !== undefined) {
        if (!Number.isInteger(raw.triggers) || raw.triggers < 0) {
          throw new TypeError(`request state ${scene}.triggers is invalid`);
        }
        base.triggers = raw.triggers;
      }
      if (raw.history !== undefined) {
        if (!Array.isArray(raw.history) || raw.history.length > MAX_HISTORY) {
          throw new TypeError(`request state ${scene}.history is invalid`);
        }
        base.history = raw.history.map((entry, index) => {
          if (!isPlainObject(entry)) throw new TypeError(`request state ${scene}.history[${index}] is invalid`);
          const at = new Date(entry.at);
          if (Number.isNaN(at.getTime())) throw new TypeError(`request state ${scene}.history[${index}].at is invalid`);
          if (typeof entry.line !== 'string' || entry.line.length > MAX_LINE_LENGTH) {
            throw new TypeError(`request state ${scene}.history[${index}].line is invalid`);
          }
          if (!['pending', 'accepted', 'refused', 'ignored', 'cleared'].includes(entry.outcome)) {
            throw new TypeError(`request state ${scene}.history[${index}].outcome is invalid`);
          }
          return { at: at.toISOString(), line: entry.line, outcome: entry.outcome };
        });
      }
      next[scene] = base;
    }
    this.#scenes = next;
    return this.snapshot();
  }
}

/**
 * A small, deterministic refusal detector for local chat replies. The host
 * only uses it to decide whether a pending request was refused; anything
 * else counts as engagement, not a refusal.
 */
export function isRefusalText(text) {
  if (typeof text !== 'string') return false;
  return /(?:不要|不行|不可以|別再|別提|別說|拒絕|不想|不給|沒有要|不吃|不餓|不需要|不用了|no\b|nope\b|stop\b)/i.test(text);
}
