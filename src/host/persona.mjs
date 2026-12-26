import { SafetyGate } from '../core.mjs';
import { validatePersona } from '../persona.mjs';
import { assertRequestLineAllowed } from './requests.mjs';

// Host-layer persona validation. The core validator (`src/persona.mjs`)
// checks only the persona body and deliberately ignores the optional `host`
// block. A host that uses `persona.host` validates it here, with the same
// SafetyGate and payment/link filtering as before.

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

/**
 * Validate the optional `persona.host` block for a host. `input` is the
 * `host` object itself; null/undefined is treated as an empty block, just
 * like the previous core validation did. Returns a frozen snapshot.
 */
export function validatePersonaHost(input = {}, { safetyGate = new SafetyGate() } = {}) {
  if (!(safetyGate instanceof SafetyGate)) throw new TypeError('safetyGate is required');
  const hostInput = input ?? {};
  if (!isPlainObject(hostInput)) throw new TypeError('persona.host must be an object');
  rejectUnknownKeys(hostInput, ['sleepFarewell', 'sleepRequestLines', 'dailyRequestLines'], 'persona.host');
  const gate = safetyGate;
  const sleepFarewell = safeText(
    gate, hostInput.sleepFarewell, 'persona.host.sleepFarewell', { maxLength: 240 });
  if (sleepFarewell !== null) {
    assertRequestLineAllowed(sleepFarewell, 'persona.host.sleepFarewell');
  }
  return Object.freeze({
    sleepFarewell,
    sleepRequestLines: safeRequestLineList(
      gate, hostInput.sleepRequestLines, 'persona.host.sleepRequestLines', { maxItems: 20 }),
    dailyRequestLines: safeRequestLineList(
      gate, hostInput.dailyRequestLines, 'persona.host.dailyRequestLines', { maxItems: 20 }),
  });
}

/**
 * Validate a full persona file in a host: core validates the persona body,
 * then this layer validates and attaches the optional `host` block. Core
 * validation still accepts and strips `host`, so the two steps are explicit.
 */
export function validateHostPersona(input, { safetyGate = new SafetyGate() } = {}) {
  if (!(safetyGate instanceof SafetyGate)) throw new TypeError('safetyGate is required');
  if (!isPlainObject(input)) throw new TypeError('persona must be an object');
  const persona = validatePersona(input, { safetyGate });
  const host = validatePersonaHost(input.host, { safetyGate });
  return Object.freeze({ ...persona, host });
}
