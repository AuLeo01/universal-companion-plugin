import { SafetyGate } from './core.mjs';
import { assertRequestLineAllowed } from './requests.mjs';

// Persona template loading and validation. A persona describes who the
// companion presents as: personality, daily rhythm, speaking style, and
// interests (which also feed discovery taste scoring). Every text field
// passes the SafetyGate, so a persona file can never smuggle credentials
// or local paths into outbound text or persisted state. Unknown keys are
// rejected so typos fail loudly instead of being silently ignored.

const MAX_TEXT = 500;
const MAX_LIST = 50;

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function rejectUnknownKeys(value, allowed, name) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new TypeError(`unknown ${name} key: ${key}`);
  }
}

function safeText(gate, value, name, { required = false, maxLength = MAX_TEXT } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new TypeError(`${name} is required`);
    return null;
  }
  if (typeof value !== 'string' || value.trim() === '' || value.trim().length > maxLength) {
    throw new TypeError(`${name} must be a non-empty string no longer than ${maxLength} characters`);
  }
  return gate.assertSafeText(value.trim());
}

function safeTextList(gate, value, name, { maxItems = MAX_LIST } = {}) {
  if (value === undefined || value === null) return Object.freeze([]);
  if (!Array.isArray(value) || value.length > maxItems) {
    throw new TypeError(`${name} must be an array of at most ${maxItems} strings`);
  }
  return Object.freeze(value.map((item, index) =>
    safeText(gate, item, `${name}[${index}]`, { required: true })));
}

function safeRequestLineList(gate, value, name, { maxItems = MAX_LIST } = {}) {
  const lines = safeTextList(gate, value, name, { maxItems });
  for (const [index, line] of lines.entries()) {
    assertRequestLineAllowed(line, `${name}[${index}]`);
  }
  return lines;
}

function validateWindows(value, name) {
  if (value === undefined || value === null) return Object.freeze([]);
  if (!Array.isArray(value) || value.length > 24) {
    throw new TypeError(`${name} must be an array of at most 24 windows`);
  }
  return Object.freeze(value.map((window) => {
    if (!isPlainObject(window)) throw new TypeError(`${name} window must be an object`);
    rejectUnknownKeys(window, ['start', 'end'], `${name} window`);
    for (const key of ['start', 'end']) {
      if (typeof window[key] !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(window[key])) {
        throw new TypeError(`${name} window ${key} must use HH:MM`);
      }
    }
    if (window.start === window.end) throw new TypeError(`${name} window cannot be empty`);
    return Object.freeze({ start: window.start, end: window.end });
  }));
}

function validateInterests(gate, value) {
  if (value === undefined || value === null) return Object.freeze([]);
  if (!Array.isArray(value) || value.length > MAX_LIST) {
    throw new TypeError(`persona.interests must be an array of at most ${MAX_LIST} entries`);
  }
  const seen = new Set();
  return Object.freeze(value.map((entry, index) => {
    // A bare string is shorthand for weight 1.
    const normalized = typeof entry === 'string' ? { topic: entry } : entry;
    if (!isPlainObject(normalized)) {
      throw new TypeError(`persona.interests[${index}] must be a string or object`);
    }
    rejectUnknownKeys(normalized, ['topic', 'weight', 'keywords'], `persona.interests[${index}]`);
    const topic = safeText(gate, normalized.topic, `persona.interests[${index}].topic`,
      { required: true, maxLength: 100 });
    const key = topic.toLowerCase();
    if (seen.has(key)) throw new TypeError(`duplicate persona interest: ${topic}`);
    seen.add(key);
    const weight = normalized.weight ?? 1;
    if (typeof weight !== 'number' || !Number.isFinite(weight) || weight <= 0 || weight > 10) {
      throw new TypeError(`persona.interests[${index}].weight must be a number in (0, 10]`);
    }
    const keywords = safeTextList(gate, normalized.keywords,
      `persona.interests[${index}].keywords`, { maxItems: 20 });
    return Object.freeze({ topic, weight, keywords });
  }));
}

/**
 * Validate a persona object and return a deeply frozen snapshot.
 * Shape (see docs/persona/ for the template and an example):
 * {
 *   name, personality: { traits[], description },
 *   schedule: { timezone, activeWindows[{start,end}], quietWindows[] },
 *   speakingStyle: { tone, catchphrases[], emojiUse, maxPostLength },
 *   interests: [{ topic, weight, keywords[] } | "topic"],
 *   boundaries: { avoidTopics[], notes }
 * }
 */
export function validatePersona(input, { safetyGate = new SafetyGate() } = {}) {
  if (!(safetyGate instanceof SafetyGate)) throw new TypeError('safetyGate is required');
  if (!isPlainObject(input)) throw new TypeError('persona must be an object');
  rejectUnknownKeys(input,
    ['name', 'personality', 'schedule', 'speakingStyle', 'interests', 'boundaries', 'host'], 'persona');
  const gate = safetyGate;

  const name = safeText(gate, input.name, 'persona.name', { required: true, maxLength: 100 });

  const personalityInput = input.personality ?? {};
  if (!isPlainObject(personalityInput)) throw new TypeError('persona.personality must be an object');
  rejectUnknownKeys(personalityInput, ['traits', 'description'], 'persona.personality');
  const personality = Object.freeze({
    traits: safeTextList(gate, personalityInput.traits, 'persona.personality.traits'),
    description: safeText(gate, personalityInput.description, 'persona.personality.description',
      { maxLength: 2_000 }),
  });

  const scheduleInput = input.schedule ?? {};
  if (!isPlainObject(scheduleInput)) throw new TypeError('persona.schedule must be an object');
  rejectUnknownKeys(scheduleInput, ['timezone', 'activeWindows', 'quietWindows'], 'persona.schedule');
  let timezone = safeText(gate, scheduleInput.timezone, 'persona.schedule.timezone',
    { maxLength: 64 });
  if (timezone !== null) {
    try {
      // Throws RangeError for an unknown IANA zone.
      new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    } catch {
      throw new TypeError(`persona.schedule.timezone is not a valid IANA timezone: ${timezone}`);
    }
  }
  const schedule = Object.freeze({
    timezone,
    activeWindows: validateWindows(scheduleInput.activeWindows, 'persona.schedule.activeWindows'),
    quietWindows: validateWindows(scheduleInput.quietWindows, 'persona.schedule.quietWindows'),
  });

  const styleInput = input.speakingStyle ?? {};
  if (!isPlainObject(styleInput)) throw new TypeError('persona.speakingStyle must be an object');
  rejectUnknownKeys(styleInput, ['tone', 'catchphrases', 'emojiUse', 'maxPostLength'],
    'persona.speakingStyle');
  const emojiUse = styleInput.emojiUse ?? 'sparingly';
  if (!['never', 'sparingly', 'often'].includes(emojiUse)) {
    throw new TypeError("persona.speakingStyle.emojiUse must be 'never', 'sparingly', or 'often'");
  }
  const maxPostLength = styleInput.maxPostLength ?? null;
  if (maxPostLength !== null
      && (!Number.isInteger(maxPostLength) || maxPostLength < 1 || maxPostLength > 100_000)) {
    throw new TypeError('persona.speakingStyle.maxPostLength must be an integer in [1, 100000] or null');
  }
  const speakingStyle = Object.freeze({
    tone: safeText(gate, styleInput.tone, 'persona.speakingStyle.tone'),
    catchphrases: safeTextList(gate, styleInput.catchphrases, 'persona.speakingStyle.catchphrases'),
    emojiUse,
    maxPostLength,
  });

  const interests = validateInterests(gate, input.interests);

  const boundariesInput = input.boundaries ?? {};
  if (!isPlainObject(boundariesInput)) throw new TypeError('persona.boundaries must be an object');
  rejectUnknownKeys(boundariesInput, ['avoidTopics', 'notes'], 'persona.boundaries');
  const boundaries = Object.freeze({
    avoidTopics: safeTextList(gate, boundariesInput.avoidTopics, 'persona.boundaries.avoidTopics'),
    notes: safeText(gate, boundariesInput.notes, 'persona.boundaries.notes', { maxLength: 2_000 }),
  });

  const hostInput = input.host ?? {};
  if (!isPlainObject(hostInput)) throw new TypeError('persona.host must be an object');
  rejectUnknownKeys(hostInput, ['sleepFarewell', 'sleepRequestLines', 'dailyRequestLines'], 'persona.host');
  const host = Object.freeze({
    sleepFarewell: safeText(gate, hostInput.sleepFarewell, 'persona.host.sleepFarewell', { maxLength: 240 }),
    sleepRequestLines: safeRequestLineList(gate, hostInput.sleepRequestLines, 'persona.host.sleepRequestLines', { maxItems: 20 }),
    dailyRequestLines: safeRequestLineList(gate, hostInput.dailyRequestLines, 'persona.host.dailyRequestLines', { maxItems: 20 }),
  });

  return Object.freeze({ name, personality, schedule, speakingStyle, interests, boundaries, host });
}

export function loadPersonaJson(text, options = {}) {
  if (typeof text !== 'string' || text.trim() === '') {
    throw new TypeError('persona JSON text is required');
  }
  if (text.length > 262_144) throw new TypeError('persona JSON exceeds maximum size');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new TypeError('persona JSON is not valid JSON');
  }
  return validatePersona(parsed, options);
}
