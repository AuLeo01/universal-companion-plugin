// A smallest usable local host: loopback-only HTTP server, a self-contained
// settings/chat page, local state persistence, model chat, graceful sleep on
// quota/connection failures, and restrained proactive messages. Platform
// writes stay disabled; this host never posts to social platforms.

import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import {
  chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { createUniversalCompanion } from './factory.mjs';
import { StateStore } from './host.mjs';
import { isLoopbackHostname } from './allowlist.mjs';
import { renderLocalHostHtml } from './local-host-ui.mjs';
import { parseBaseUrl } from './models.mjs';
import { validatePersona } from './persona.mjs';
import {
  DAILY_REQUEST_LINES, DEFAULT_SLEEP_FAREWELL, REQUEST_CHANCE, REQUEST_COOLDOWN_MS,
  REQUEST_IGNORE_AFTER_MS, SLEEP_REQUEST_LINES, RequestTracker, isRefusalText,
} from './requests.mjs';

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const HOST_STATE_SCHEMA = 1;
const MAX_MESSAGES = 200;
const MAX_DIARY = 300;
const MAX_BODY_BYTES = 64 * 1024;
const PROVIDERS = Object.freeze(['local', 'openai', 'anthropic', 'gemini']);
const DEFAULT_MODELS = Object.freeze({
  local: 'llama3.2',
  openai: 'gpt-4o-mini',
  anthropic: 'claude-3-5-haiku-latest',
  gemini: 'gemini-1.5-flash',
});
const CREDENTIAL_NAMES = Object.freeze([
  ['YOUTUBE_API_KEY', 'youtubeApiKey'],
  ['YOUTUBE_ACCESS_TOKEN', 'youtubeAccessToken'],
  ['X_BEARER_TOKEN', 'xBearerToken'],
  ['META_ACCESS_TOKEN', 'metaAccessToken'],
]);
const ENV_NAMES = new Set([
  ...CREDENTIAL_NAMES.map(([name]) => name),
  'MODEL_API_KEY', 'MODEL_PROVIDER', 'MODEL_NAME', 'MODEL_BASE_URL',
]);
const WAKE_GREETING = '我醒來囉，剛剛睡了一覺，現在沒事了。你還好嗎？';
const PROACTIVE_FALLBACK = Object.freeze({
  reconnect: '好久沒看到你了，最近還好嗎？',
  share: '突然想到你，來跟你說聲嗨。',
});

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

function parseEnvValue(raw) {
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed === 'string') return parsed;
  } catch {
    // Fall through to quote stripping.
  }
  return raw.replace(/^['"]|['"]$/g, '');
}

/**
 * Read only the known names from a local .env. Values stay in memory and
 * are never logged, returned to the browser, or written into state.json.
 */
export function readLocalEnvironment(path) {
  if (!existsSync(path)) return { values: {}, count: 0 };
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return { values: {}, count: 0 };
  }
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = /^([A-Z][A-Z0-9_]*)\s*=\s*(.*)$/.exec(trimmed);
    if (!match) continue;
    const [, name, raw] = match;
    if (!ENV_NAMES.has(name)) continue;
    const value = parseEnvValue(raw);
    if (value !== '') values[name] = value;
  }
  return { values, count: Object.keys(values).length };
}

/**
 * Atomically update one known .env field while preserving unrelated lines.
 * The file is kept private (0600) on POSIX. Values are never printed.
 */
export function writeLocalEnvironmentValue(path, name, value) {
  if (!ENV_NAMES.has(name)) throw new TypeError(`unsupported .env field: ${name}`);
  if (typeof value !== 'string' || value.trim() === '') throw new TypeError('value is required');
  const directory = dirname(path);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  let lines = [];
  if (existsSync(path)) {
    try { lines = readFileSync(path, 'utf8').replace(/\r\n/g, '\n').split('\n'); } catch { lines = []; }
  }
  const encoded = `${name}=${JSON.stringify(value)}`;
  let replaced = false;
  const next = lines.map((line) => {
    const match = /^\s*([A-Z][A-Z0-9_]*)\s*=/.exec(line);
    if (match && match[1] === name) {
      replaced = true;
      return encoded;
    }
    return line;
  });
  if (!replaced) {
    if (next.length > 0 && next[next.length - 1] !== '') next.push('');
    next.push(encoded);
  }
  const text = `${next.join('\n').replace(/\n*$/, '')}\n`;
  const temp = `${path}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  writeFileSync(temp, text, { mode: 0o600 });
  try { chmodSync(temp, 0o600); } catch { /* Windows best effort */ }
  renameSync(temp, path);
  try { chmodSync(path, 0o600); } catch { /* Windows best effort */ }
}

function loadPersonaInput({ root, personaPath = null, examplePersonaPath = null }) {
  const localPath = personaPath ?? join(root, 'persona.local.json');
  const examplePath = examplePersonaPath ?? join(root, 'docs', 'persona', 'example.json');
  const candidates = [];
  if (existsSync(localPath)) candidates.push({ path: localPath, label: '你的 persona.local.json', local: true });
  if (existsSync(examplePath)) candidates.push({ path: examplePath, label: '官方範例 docs/persona/example.json', local: false });
  if (candidates.length === 0) return { persona: null, label: '未設定', warning: null };
  const warnings = [];
  for (const candidate of candidates) {
    try {
      const raw = JSON.parse(readFileSync(candidate.path, 'utf8'));
      const persona = validatePersona(raw);
      return {
        persona,
        label: candidate.label,
        warning: warnings.length > 0 ? warnings.join(' ') : null,
      };
    } catch (error) {
      warnings.push(`${candidate.local ? 'persona.local.json' : '範例人設'} 無法使用，已忽略（${error.message}）。`);
    }
  }
  return { persona: null, label: '讀取失敗', warning: warnings.join(' ') || '人設檔無法使用。' };
}

export function defaultStateDir({
  platform = process.platform, env = process.env, home = homedir(),
} = {}) {
  if (env.UCP_STATE_DIR) return resolve(env.UCP_STATE_DIR);
  if (platform === 'win32') {
    return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'UniversalCompanion');
  }
  if (platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'UniversalCompanion');
  }
  return join(env.XDG_DATA_HOME || join(home, '.local', 'share'), 'universal-companion');
}

function defaultHostState() {
  return {
    schema: HOST_STATE_SCHEMA,
    settings: {
      provider: 'local',
      model: DEFAULT_MODELS.local,
      baseUrl: null,
      allowCustomLocalEndpoint: false,
      requests: { sleep: { enabled: true }, daily: { enabled: true } },
    },
    messages: [],
    diary: [],
    sleep: {
      sleeping: false, since: null, reason: null, farewell: null, requestLine: null, lastProbeAt: null,
    },
    requests: null,
    proactive: { lastUserAt: null, lastProactiveAt: null, lastReason: null },
    stats: { chats: 0, modelFailures: 0, sleeps: 0, wakes: 0 },
    nextMessageId: 1,
  };
}

function safeIso(value) {
  if (value === null || value === undefined) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function normalizeHostState(raw, environment) {
  const base = defaultHostState();
  if (!isPlainObject(raw)) return base;
  if (raw.schema !== undefined && raw.schema !== HOST_STATE_SCHEMA) {
    throw new TypeError(`unsupported local host state schema: ${raw.schema}`);
  }
  const rawSettings = isPlainObject(raw.settings) ? raw.settings : {};
  const envProvider = environment.MODEL_PROVIDER && PROVIDERS.includes(environment.MODEL_PROVIDER)
    ? environment.MODEL_PROVIDER : null;
  const provider = PROVIDERS.includes(rawSettings.provider)
    ? rawSettings.provider : (envProvider ?? base.settings.provider);
  const model = typeof rawSettings.model === 'string' && rawSettings.model.trim() !== ''
    ? rawSettings.model.trim()
    : (environment.MODEL_NAME || DEFAULT_MODELS[provider]);
  const baseUrl = typeof rawSettings.baseUrl === 'string' && rawSettings.baseUrl.trim() !== ''
    ? rawSettings.baseUrl.trim()
    : (environment.MODEL_BASE_URL || null);
  const rawRequests = isPlainObject(rawSettings.requests) ? rawSettings.requests : {};
  const requests = {
    sleep: { enabled: rawRequests.sleep?.enabled !== false },
    daily: { enabled: rawRequests.daily?.enabled !== false },
  };
  base.settings = {
    provider,
    model,
    baseUrl,
    allowCustomLocalEndpoint: rawSettings.allowCustomLocalEndpoint === true,
    requests,
  };
  if (Array.isArray(raw.messages)) {
    base.messages = raw.messages.filter((message) => isPlainObject(message)
      && ['user', 'companion', 'system'].includes(message.role)
      && typeof message.text === 'string').slice(-MAX_MESSAGES).map((message) => ({
      id: typeof message.id === 'string' ? message.id : `msg-${Math.random().toString(36).slice(2)}`,
      role: message.role,
      text: message.text,
      kind: typeof message.kind === 'string' ? message.kind : null,
      at: safeIso(message.at) ?? new Date(0).toISOString(),
    }));
  }
  if (Array.isArray(raw.diary)) {
    base.diary = raw.diary.filter((entry) => isPlainObject(entry)
      && typeof entry.text === 'string').slice(-MAX_DIARY).map((entry) => ({
      at: safeIso(entry.at) ?? new Date(0).toISOString(),
      kind: typeof entry.kind === 'string' ? entry.kind : 'note',
      text: entry.text,
    }));
  }
  if (isPlainObject(raw.sleep)) {
    base.sleep = {
      sleeping: raw.sleep.sleeping === true,
      since: safeIso(raw.sleep.since),
      reason: typeof raw.sleep.reason === 'string' ? raw.sleep.reason : null,
      farewell: typeof raw.sleep.farewell === 'string' ? raw.sleep.farewell : null,
      requestLine: typeof raw.sleep.requestLine === 'string' ? raw.sleep.requestLine : null,
      lastProbeAt: safeIso(raw.sleep.lastProbeAt),
    };
  }
  if (isPlainObject(raw.proactive)) {
    base.proactive = {
      lastUserAt: safeIso(raw.proactive.lastUserAt),
      lastProactiveAt: safeIso(raw.proactive.lastProactiveAt),
      lastReason: typeof raw.proactive.lastReason === 'string' ? raw.proactive.lastReason : null,
    };
  }
  if (isPlainObject(raw.stats)) {
    for (const key of ['chats', 'modelFailures', 'sleeps', 'wakes']) {
      if (Number.isInteger(raw.stats[key]) && raw.stats[key] >= 0) base.stats[key] = raw.stats[key];
    }
  }
  if (Number.isInteger(raw.nextMessageId) && raw.nextMessageId > 0) {
    base.nextMessageId = raw.nextMessageId;
  }
  base.requests = raw.requests ?? null;
  return base;
}

function extractModelText(provider, response) {
  const textFromParts = (parts) => {
    if (!Array.isArray(parts)) return '';
    return parts.map((part) => (typeof part === 'string' ? part : part?.text ?? '')).join('');
  };
  if (provider === 'openai') {
    if (typeof response?.output_text === 'string' && response.output_text.trim() !== '') {
      return response.output_text;
    }
    if (Array.isArray(response?.output)) {
      const text = response.output.flatMap((item) => {
        if (typeof item?.text === 'string') return [item.text];
        if (Array.isArray(item?.content)) return item.content.map((part) => part?.text ?? '');
        return [];
      }).join('');
      if (text.trim() !== '') return text;
    }
  }
  if (provider === 'anthropic') {
    const text = textFromParts(response?.content);
    if (text.trim() !== '') return text;
  }
  if (provider === 'gemini') {
    const text = textFromParts(response?.candidates?.[0]?.content?.parts);
    if (text.trim() !== '') return text;
  }
  if (provider === 'local') {
    const content = response?.choices?.[0]?.message?.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      const text = textFromParts(content);
      if (text.trim() !== '') return text;
    }
    if (typeof response?.choices?.[0]?.text === 'string') return response.choices[0].text;
    if (typeof response?.message?.content === 'string') return response.message.content;
  }
  if (typeof response?.choices?.[0]?.message?.content === 'string') {
    return response.choices[0].message.content;
  }
  if (typeof response?.output_text === 'string') return response.output_text;
  return '';
}

function classifyModelFailure(error) {
  const status = error?.status;
  const message = String(error?.message ?? '');
  if (status === 402 || status === 429
      || /quota|rate limit|insufficient|billing|credit|exceeded/i.test(message)) {
    return 'quota';
  }
  if (error?.kind === 'network' || error?.kind === 'timeout'
      || (Number.isInteger(status) && status >= 500)
      || /ECONNREFUSED|fetch failed|network/i.test(message)) {
    return 'unreachable';
  }
  return 'unavailable';
}

export class LocalCompanionHost {
  #now;
  #random;
  #fetchImpl;
  #stateStore;
  #timer = null;
  #timers;
  #initialized = false;
  #autoWakeOnChat;
  #wakeProbeMinIntervalMs;
  #proactiveIntervalMs;
  #reconnectAfterMs;
  #reconnectCooldownMs;
  #proactiveMinGapMs;
  #shareSilenceMs;
  #proactiveInFlight = null;
  #stateDir;
  #envPath;
  #personaInfo;
  #environment;

  constructor({
    root = projectRoot,
    stateDir = defaultStateDir(),
    envPath = null,
    personaPath = null,
    examplePersonaPath = null,
    environment = null,
    now = () => new Date(),
    random = Math.random,
    fetchImpl = globalThis.fetch,
    token = null,
    proactiveIntervalMs = 60_000,
    reconnectAfterMs = 24 * 60 * 60 * 1000,
    reconnectCooldownMs = 24 * 60 * 60 * 1000,
    proactiveMinGapMs = 6 * 60 * 60 * 1000,
    shareSilenceMs = 30 * 60 * 1000,
    wakeProbeMinIntervalMs = 60_000,
    requestChance = REQUEST_CHANCE,
    requestCooldownMs = REQUEST_COOLDOWN_MS,
    requestIgnoreAfterMs = REQUEST_IGNORE_AFTER_MS,
    autoWakeOnChat = false,
    timers = {},
  } = {}) {
    if (typeof now !== 'function') throw new TypeError('now must be a function');
    if (typeof random !== 'function') throw new TypeError('random must be a function');
    if (typeof fetchImpl !== 'function') throw new TypeError('fetchImpl must be a function');
    this.#now = now;
    this.#random = random;
    this.#fetchImpl = fetchImpl;
    this.#stateDir = resolve(stateDir);
    this.#envPath = envPath ?? join(root, '.env');
    this.#environment = environment
      ? { ...environment }
      : readLocalEnvironment(this.#envPath).values;
    this.#personaInfo = loadPersonaInput({ root, personaPath, examplePersonaPath });
    this.token = token ?? randomBytes(24).toString('hex');
    this.#autoWakeOnChat = autoWakeOnChat;
    this.#wakeProbeMinIntervalMs = Math.max(0, wakeProbeMinIntervalMs);
    this.#proactiveIntervalMs = Math.max(0, proactiveIntervalMs);
    this.#reconnectAfterMs = reconnectAfterMs;
    this.#reconnectCooldownMs = reconnectCooldownMs;
    this.#proactiveMinGapMs = proactiveMinGapMs;
    this.#shareSilenceMs = shareSilenceMs;
    this.#timers = {
      setInterval: timers.setInterval ?? setInterval,
      clearInterval: timers.clearInterval ?? clearInterval,
    };

    const hostStateDir = join(this.#stateDir, 'host');
    this.#stateStore = new StateStore({ directory: hostStateDir, now });
    let loaded = null;
    try {
      loaded = this.#stateStore.load({ onCorrupt: 'quarantine' });
    } catch {
      loaded = null;
    }
    this.state = normalizeHostState(loaded, this.#environment);
    this.state.settings.requests = {
      sleep: { enabled: this.state.settings.requests?.sleep?.enabled !== false },
      daily: { enabled: this.state.settings.requests?.daily?.enabled !== false },
    };
    this.persona = this.#personaInfo.persona;
    this.warning = this.#personaInfo.warning;
    this.modelError = null;
    this.requestTracker = new RequestTracker({
      state: this.state.requests,
      random: this.#random,
      now: this.#now,
      chance: requestChance,
      cooldownMs: requestCooldownMs,
      ignoreAfterMs: requestIgnoreAfterMs,
      sleepLines: this.persona?.host?.sleepRequestLines?.length
        ? this.persona.host.sleepRequestLines : SLEEP_REQUEST_LINES,
      dailyLines: this.persona?.host?.dailyRequestLines?.length
        ? this.persona.host.dailyRequestLines : DAILY_REQUEST_LINES,
      onChange: () => { if (this.#initialized) this.save(); },
    });
    for (const scene of ['sleep', 'daily']) {
      this.requestTracker.setEnabled(scene, this.state.settings.requests[scene].enabled);
    }
    this.companion = this.#buildCompanion();
    this.#initialized = true;
    this.save();
  }

  get envPath() { return this.#envPath; }
  get stateDir() { return this.#stateDir; }

  #platformCredentials() {
    const credentials = {};
    for (const [envName, key] of CREDENTIAL_NAMES) {
      if (this.#environment[envName]) credentials[key] = this.#environment[envName];
    }
    return credentials;
  }

  #modelConfig() {
    const settings = this.state.settings;
    if (!settings.provider) return { provider: null };
    return {
      provider: settings.provider,
      model: settings.model,
      baseUrl: settings.provider === 'local' ? (settings.baseUrl || null) : null,
      allowCustomLocalEndpoint: settings.provider === 'local'
        && Boolean(settings.allowCustomLocalEndpoint),
    };
  }

  #scheduleConfig() {
    const windows = this.persona?.schedule?.activeWindows ?? [];
    if (windows.length > 0) {
      return { windows: windows.map((window) => ({ start: window.start, end: window.end })), skipChance: 0 };
    }
    return { skipChance: 0 };
  }

  #buildCompanion() {
    const settings = this.state.settings;
    const credentials = this.#platformCredentials();
    if (settings.provider && settings.provider !== 'local' && this.#environment.MODEL_API_KEY) {
      credentials.modelApiKey = this.#environment.MODEL_API_KEY;
    }
    const common = {
      config: {
        youtube: { enabled: false },
        x: { enabled: false },
        meta: { facebookPage: false, instagramProfessional: false, threads: false },
        schedule: this.#scheduleConfig(),
      },
      credentials,
      fetchImpl: this.#fetchImpl,
      now: this.#now,
      random: this.#random,
      stateDir: join(this.#stateDir, 'core'),
      persona: this.persona,
    };
    let companion;
    try {
      companion = createUniversalCompanion({ ...common, config: { ...common.config, model: this.#modelConfig() } });
      this.modelError = null;
    } catch (error) {
      if (!settings.provider) throw error;
      this.modelError = error.message;
      companion = createUniversalCompanion({ ...common, config: { ...common.config, model: { provider: null } } });
    }
    return companion;
  }

  #appendMessage(role, text, kind = null) {
    const at = this.#now().toISOString();
    const message = {
      id: `msg-${this.state.nextMessageId}`,
      role,
      text,
      kind,
      at,
    };
    this.state.nextMessageId += 1;
    this.state.messages.push(message);
    if (this.state.messages.length > MAX_MESSAGES) {
      this.state.messages.splice(0, this.state.messages.length - MAX_MESSAGES);
    }
    return message;
  }

  #appendDiary(kind, text) {
    this.state.diary.push({ at: this.#now().toISOString(), kind, text });
    if (this.state.diary.length > MAX_DIARY) {
      this.state.diary.splice(0, this.state.diary.length - MAX_DIARY);
    }
  }

  #safeMessage(text, fallback = '操作未完成。') {
    try {
      return this.companion.safetyGate.assertSafeText(String(text).slice(0, 500));
    } catch {
      return fallback;
    }
  }

  errorMessage(error) {
    return this.#safeMessage(error?.message ?? 'request failed');
  }

  save() {
    if (!this.#stateStore) return false;
    this.state.requests = this.requestTracker.snapshot();
    this.#stateStore.save(this.state);
    try { this.companion?.saveState?.(); } catch { /* core state is saved on its own mutations */ }
    return true;
  }

  #enterSleep(reason, now) {
    if (this.state.sleep.sleeping) return null;
    const farewell = this.#safeMessage(
      this.persona?.host?.sleepFarewell || DEFAULT_SLEEP_FAREWELL,
      DEFAULT_SLEEP_FAREWELL,
    );
    this.state.sleep = {
      sleeping: true,
      since: now.toISOString(),
      reason,
      farewell,
      requestLine: null,
      lastProbeAt: null,
    };
    this.#appendMessage('companion', farewell, 'sleep-farewell');
    // Confirmed scope: the sleep-scene request belongs only to quota
    // exhaustion. Unreachable/unavailable model failures still put the
    // companion to sleep with the same farewell, but never ask for a treat.
    const request = reason === 'quota' ? this.requestTracker.maybeTrigger('sleep', { now }) : null;
    if (request) {
      this.state.sleep.requestLine = request.line;
      this.#appendMessage('companion', request.line, 'sleep-request');
    }
    this.#appendDiary('sleep', request ? `${farewell} / ${request.line}` : farewell);
    this.state.stats.sleeps += 1;
    this.state.stats.modelFailures += 1;
    this.save();
    return { farewell, request };
  }

  async #tryWake({ now = this.#now(), force = false } = {}) {
    if (!this.state.sleep.sleeping) return { woke: false, alreadyAwake: true };
    if (!this.companion.model) {
      return { woke: false, message: this.modelError || '尚未設定可用的模型，無法叫醒。' };
    }
    const at = toDate(now, 'now');
    if (!force && this.state.sleep.lastProbeAt) {
      const elapsed = at.getTime() - Date.parse(this.state.sleep.lastProbeAt);
      if (elapsed < this.#wakeProbeMinIntervalMs) {
        return { woke: false, message: '角色正在睡覺，現在沒有回覆。' };
      }
    }
    this.state.sleep.lastProbeAt = at.toISOString();
    try {
      const response = await this.companion.model.generate('請只回覆：我在。');
      const text = extractModelText(this.companion.model.provider, response).trim();
      if (!text) throw new Error('model probe returned no text');
    } catch {
      this.save();
      return { woke: false, message: '模型還是連不上，角色繼續睡。' };
    }
    this.state.sleep = {
      sleeping: false, since: null, reason: null, farewell: null, requestLine: null, lastProbeAt: null,
    };
    this.#appendMessage('companion', WAKE_GREETING, 'wake-greeting');
    this.#appendDiary('wake', WAKE_GREETING);
    this.state.stats.wakes += 1;
    this.save();
    return { woke: true, message: '角色醒了。' };
  }

  #personaPrompt() {
    const persona = this.persona;
    if (!persona) {
      return '你是一個陪伴使用者的角色。請用自然、簡短、繁體中文回覆，不要假裝知道沒發生的事。';
    }
    const parts = [`你是「${persona.name}」。`];
    if (persona.personality?.description) parts.push(`個性：${persona.personality.description}`);
    if (persona.personality?.traits?.length) parts.push(`特質：${persona.personality.traits.join('、')}`);
    if (persona.speakingStyle?.tone) parts.push(`說話語氣：${persona.speakingStyle.tone}`);
    if (persona.boundaries?.avoidTopics?.length) parts.push(`避免話題：${persona.boundaries.avoidTopics.join('、')}`);
    parts.push('你在使用者的電腦上透過本機私人通道聊天。請用自然、簡短、繁體中文回覆，不要說自己是 AI 模型，不要假裝知道沒發生的事，也不要編造事實。');
    return parts.join('\n');
  }

  #recentPrompt() {
    const lines = [];
    for (const message of this.state.messages.slice(-12)) {
      if (message.role === 'system') continue;
      try {
        this.companion.safetyGate.assertSafeText(message.text);
      } catch {
        continue;
      }
      lines.push(`${message.role === 'user' ? '使用者' : '角色'}：${message.text}`);
    }
    return lines.join('\n');
  }

  async #generateReply() {
    if (!this.companion.model) {
      return {
        ok: false,
        setup: true,
        message: this.modelError
          ? `模型還沒準備好：${this.modelError}`
          : '尚未設定模型。請在上方選擇本機模型或雲端模型，儲存後再聊天。',
      };
    }
    const prompt = `${this.#personaPrompt()}\n\n以下是最近的對話：\n${this.#recentPrompt()}\n\n請只輸出你要對使用者說的下一個回覆。`;
    try {
      const response = await this.companion.model.generate(prompt);
      const text = extractModelText(this.companion.model.provider, response).trim();
      if (!text) throw new Error('model returned no text');
      this.companion.safetyGate.assertSafeText(text);
      return { ok: true, text };
    } catch (error) {
      if (/possible secret|blocked:/.test(String(error?.message ?? '')) && !error?.status) {
        return { ok: false, blocked: true, message: '模型回覆含有敏感內容，已阻擋。' };
      }
      return { ok: false, failure: classifyModelFailure(error), error };
    }
  }

  async #generateProactive(reason) {
    if (!this.companion.model) return PROACTIVE_FALLBACK[reason] ?? PROACTIVE_FALLBACK.share;
    const reasonText = reason === 'reconnect'
      ? '使用者已經很久沒有出現，請主動關心他，但不要責怪、不要洗版。'
      : '你突然想到使用者，請主動分享一句簡短的話。';
    const prompt = `${this.#personaPrompt()}\n\n${reasonText}\n請只輸出你要主動留給使用者的一句話，不要提到模型、額度、付費或訂閱。`;
    const response = await this.companion.model.generate(prompt);
    const text = extractModelText(this.companion.model.provider, response).trim();
    if (!text) throw new Error('model returned no text');
    this.companion.safetyGate.assertSafeText(text);
    return text;
  }

  async chat(input, { now = this.#now() } = {}) {
    if (typeof input !== 'string' || input.trim() === '') throw new TypeError('訊息不能是空的');
    const text = input.trim();
    if (text.length > 4000) throw new TypeError('訊息太長，請縮短到 4000 字以內');
    try {
      this.companion.safetyGate.assertSafeText(text);
    } catch {
      return {
        notice: '這句話裡有像密碼或金鑰的內容，我不會送出。',
        state: this.snapshot(),
      };
    }
    const at = toDate(now, 'now');
    this.#appendMessage('user', text, 'chat');
    this.state.proactive.lastUserAt = at.toISOString();
    this.state.stats.chats += 1;
    this.companion.shareDesire.observe(0.35);
    for (const scene of ['sleep', 'daily']) {
      if (this.requestTracker.isPending(scene)) {
        this.requestTracker.recordReply(scene, { refused: isRefusalText(text), now: at });
      }
    }

    let notice = null;
    if (this.state.sleep.sleeping) {
      if (this.#autoWakeOnChat) {
        const last = this.state.sleep.lastProbeAt ? Date.parse(this.state.sleep.lastProbeAt) : 0;
        if (at.getTime() - last >= this.#wakeProbeMinIntervalMs) {
          const result = await this.#tryWake({ now: at, force: false });
          if (!result.woke) notice = result.message;
        } else {
          notice = '角色正在睡覺，現在沒有回覆。';
        }
      } else {
        notice = '角色正在睡覺，現在沒有回覆。';
      }
      if (this.state.sleep.sleeping) {
        this.save();
        return { sleeping: true, notice, state: this.snapshot() };
      }
    }

    const reply = await this.#generateReply();
    if (reply.ok) {
      this.#appendMessage('companion', reply.text, 'chat');
      const dailyRequest = this.requestTracker.maybeTrigger('daily', { now: at });
      if (dailyRequest) {
        this.#appendMessage('companion', dailyRequest.line, 'daily-request');
      }
      this.save();
      return { notice, state: this.snapshot() };
    }
    if (reply.setup) {
      this.#appendMessage('system', reply.message, 'setup');
      this.save();
      return { notice: reply.message, state: this.snapshot() };
    }
    if (reply.blocked) {
      this.#appendMessage('system', reply.message, 'blocked');
      this.save();
      return { notice: reply.message, state: this.snapshot() };
    }
    this.#enterSleep(reply.failure, at);
    this.save();
    return {
      sleeping: true,
      notice: '模型目前無法使用，角色先去睡覺了。',
      state: this.snapshot(),
    };
  }

  async wake({ now = this.#now() } = {}) {
    const result = await this.#tryWake({ now, force: true });
    return { ...result, state: this.snapshot() };
  }

  async tickProactive(options = {}) {
    if (this.#proactiveInFlight) return null;
    const run = this.#runTickProactive(options);
    this.#proactiveInFlight = run;
    try {
      return await run;
    } finally {
      if (this.#proactiveInFlight === run) this.#proactiveInFlight = null;
    }
  }

  async #runTickProactive({ now = this.#now() } = {}) {
    if (this.state.sleep.sleeping) return null;
    const at = toDate(now, 'now');
    if (!this.companion.schedule.isAwake(at)) return null;
    if (!this.state.proactive.lastUserAt) return null;
    const lastProactive = this.state.proactive.lastProactiveAt
      ? Date.parse(this.state.proactive.lastProactiveAt) : 0;
    if (lastProactive && at.getTime() - lastProactive < this.#proactiveMinGapMs) return null;
    const lastUser = Date.parse(this.state.proactive.lastUserAt);
    const silence = at.getTime() - lastUser;
    let reason = null;
    if (silence >= this.#reconnectAfterMs
        && (!lastProactive || at.getTime() - lastProactive >= this.#reconnectCooldownMs)) {
      reason = 'reconnect';
    } else if (silence >= this.#shareSilenceMs && this.companion.shareDesire.canShare(at.getTime())) {
      reason = 'share';
    }
    if (!reason) return null;
    const beforeLastProactive = this.state.proactive.lastProactiveAt;
    let text;
    try {
      text = await this.#generateProactive(reason);
    } catch (error) {
      if (/possible secret|blocked:/.test(String(error?.message ?? '')) && !error?.status) return null;
      this.#enterSleep(classifyModelFailure(error), at);
      this.save();
      return { sleeping: true };
    }
    // Re-check state after the model await: sleep may have started, another
    // path may have posted, or the active window may have ended.
    if (this.state.sleep.sleeping) return null;
    if (this.state.proactive.lastProactiveAt !== beforeLastProactive) return null;
    const currentNow = this.#now();
    const recheckAt = currentNow instanceof Date && currentNow.getTime() > at.getTime()
      ? currentNow : at;
    if (!this.companion.schedule.isAwake(recheckAt)) return null;
    const latestLast = this.state.proactive.lastProactiveAt
      ? Date.parse(this.state.proactive.lastProactiveAt) : 0;
    if (latestLast && recheckAt.getTime() - latestLast < this.#proactiveMinGapMs) return null;
    this.#appendMessage('companion', text, `proactive-${reason}`);
    this.state.proactive.lastProactiveAt = at.toISOString();
    this.state.proactive.lastReason = reason;
    if (this.companion.shareDesire.canShare(at.getTime())) {
      this.companion.shareDesire.markShared(at.getTime());
    }
    this.#appendDiary(`proactive-${reason}`, text);
    this.save();
    return { text, reason };
  }

  async updateSettings(payload, { now = this.#now() } = {}) {
    if (!isPlainObject(payload)) throw new TypeError('設定格式不正確');
    const previous = JSON.parse(JSON.stringify(this.state.settings));
    const previousEnvironment = { ...this.#environment };
    const settings = { ...this.state.settings, requests: {
      sleep: { ...this.state.settings.requests.sleep },
      daily: { ...this.state.settings.requests.daily },
    } };
    if (payload.provider !== undefined) {
      if (!PROVIDERS.includes(payload.provider)) throw new TypeError('不支援的模型來源');
      settings.provider = payload.provider;
      if (payload.model === undefined && settings.model === DEFAULT_MODELS[previous.provider]) {
        settings.model = DEFAULT_MODELS[payload.provider];
      }
    }
    if (payload.model !== undefined) {
      if (typeof payload.model !== 'string' || payload.model.trim() === '') {
        throw new TypeError('請填寫模型名稱');
      }
      settings.model = payload.model.trim();
      if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(settings.model) || settings.model.includes('..')) {
        throw new TypeError('模型名稱含有不支援的字元');
      }
    }
    if (payload.allowCustomLocalEndpoint !== undefined) {
      if (typeof payload.allowCustomLocalEndpoint !== 'boolean') throw new TypeError('自訂端點選項格式不正確');
      settings.allowCustomLocalEndpoint = payload.allowCustomLocalEndpoint;
    }
    if (payload.baseUrl !== undefined) {
      if (payload.baseUrl === null || payload.baseUrl === '') settings.baseUrl = null;
      else if (typeof payload.baseUrl !== 'string') throw new TypeError('本機模型網址格式不正確');
      else settings.baseUrl = payload.baseUrl.trim();
    }
    if (settings.provider !== 'local') settings.baseUrl = null;
    if (settings.provider === 'local' && settings.baseUrl) {
      if (/[\\\u0000-\u0020\u007f]/.test(settings.baseUrl)) {
        throw new TypeError('本機模型網址不能包含反斜線、空白或控制字元');
      }
      let parsed;
      try {
        parsed = parseBaseUrl(settings.baseUrl);
      } catch {
        throw new TypeError('本機模型網址不是有效網址，或含有帳號密碼、查詢參數、# 片段');
      }
      if (!['http:', 'https:'].includes(parsed.protocol) || !isLoopbackHostname(parsed.hostname)) {
        throw new TypeError('本機模型網址必須是這台電腦的 loopback 位址');
      }
      settings.baseUrl = parsed.href;
      const isDefault = parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1'
        && parsed.port === '11434' && parsed.pathname === '/v1';
      if (!isDefault && !settings.allowCustomLocalEndpoint) {
        throw new TypeError('使用非預設本機端點前，請勾選「我了解這是我自己的本機端點」');
      }
    }
    if (payload.requests !== undefined) {
      if (!isPlainObject(payload.requests)) throw new TypeError('撒嬌設定格式不正確');
      for (const scene of ['sleep', 'daily']) {
        if (payload.requests[scene] !== undefined) {
          if (!isPlainObject(payload.requests[scene])
              || typeof payload.requests[scene].enabled !== 'boolean') {
            throw new TypeError('撒嬌開關格式不正確');
          }
          settings.requests[scene].enabled = payload.requests[scene].enabled;
        }
      }
    }
    let newKey = null;
    if (payload.modelApiKey !== undefined && payload.modelApiKey !== null && payload.modelApiKey !== '') {
      if (typeof payload.modelApiKey !== 'string' || payload.modelApiKey.trim() === '') {
        throw new TypeError('API 金鑰格式不正確');
      }
      newKey = payload.modelApiKey.trim();
      if (/\s/.test(newKey)) throw new TypeError('API 金鑰不能包含空白');
    }
    const modelChanged = previous.provider !== settings.provider
      || previous.model !== settings.model
      || (previous.baseUrl ?? null) !== (settings.baseUrl ?? null)
      || Boolean(previous.allowCustomLocalEndpoint) !== Boolean(settings.allowCustomLocalEndpoint)
      || newKey !== null;
    this.state.settings = settings;
    if (newKey !== null) this.#environment.MODEL_API_KEY = newKey;
    try {
      this.companion = this.#buildCompanion();
    } catch (error) {
      this.state.settings = previous;
      this.#environment = previousEnvironment;
      this.companion = this.#buildCompanion();
      throw error;
    }
    if (newKey !== null && this.#envPath) {
      writeLocalEnvironmentValue(this.#envPath, 'MODEL_API_KEY', newKey);
    }
    for (const scene of ['sleep', 'daily']) {
      this.requestTracker.setEnabled(scene, settings.requests[scene].enabled);
    }
    let wakeMessage = null;
    if (this.state.sleep.sleeping && this.companion.model && modelChanged) {
      const result = await this.#tryWake({ now, force: true });
      if (result.woke) wakeMessage = '模型已可用，角色醒來了。';
    }
    this.save();
    return { message: wakeMessage || '設定已儲存。', state: this.snapshot() };
  }

  start() {
    if (this.#proactiveIntervalMs <= 0 || this.#timer) return;
    this.#timer = this.#timers.setInterval(() => {
      this.tickProactive().catch(() => {});
    }, this.#proactiveIntervalMs);
    if (typeof this.#timer?.unref === 'function') this.#timer.unref();
  }

  close() {
    if (this.#timer) {
      this.#timers.clearInterval(this.#timer);
      this.#timer = null;
    }
    if (this.#initialized) this.save();
  }

  snapshot() {
    const settings = this.state.settings;
    return {
      persona: this.persona ? {
        name: this.persona.name,
        description: this.persona.personality?.description ?? null,
        timezone: this.persona.schedule?.timezone ?? null,
        activeWindows: this.persona.schedule?.activeWindows ?? [],
      } : null,
      model: {
        provider: settings.provider,
        model: settings.model,
        baseUrl: settings.provider === 'local' ? settings.baseUrl : null,
        allowCustomLocalEndpoint: Boolean(settings.allowCustomLocalEndpoint),
        hasApiKey: Boolean(this.#environment.MODEL_API_KEY),
        error: this.modelError,
        writeEnabled: false,
        readOnly: true,
      },
      requests: {
        sleep: this.requestTracker.status('sleep'),
        daily: this.requestTracker.status('daily'),
      },
      sleep: { ...this.state.sleep },
      messages: this.state.messages.map((message) => ({ ...message })),
      stats: { ...this.state.stats },
      diaryCount: this.state.diary.length,
      warning: this.warning,
      now: this.#now().toISOString(),
    };
  }
}

function json(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
  });
  res.end(text);
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      const error = new Error('request body is too large');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (total === 0) return {};
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!isPlainObject(value)) throw new Error('body must be an object');
    return value;
  } catch {
    const error = new Error('request body must be valid JSON');
    error.statusCode = 400;
    throw error;
  }
}

function tokenMatches(expected, actual) {
  if (typeof actual !== 'string') return false;
  const left = Buffer.from(expected);
  const right = Buffer.from(actual);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Start the loopback-only HTTP server. It binds 127.0.0.1 only; the page is
 * self-contained and every API call requires the per-run token header.
 */
export async function startLocalHost(options = {}) {
  const host = new LocalCompanionHost(options);
  const port = Number.isInteger(options.port) && options.port >= 0 ? options.port : 0;
  let boundPort = null;
  const server = createServer(async (req, res) => {
    // A fresh nonce per response lets the inline page script and stylesheet
    // run without allowing injected inline script/style through unsafe-inline.
    const nonce = randomBytes(18).toString('base64');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-frame-options', 'DENY');
    res.setHeader('content-security-policy',
      `default-src 'self'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; img-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`);
    try {
      const remote = req.socket.remoteAddress ?? '';
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote)) {
        json(res, 403, { error: 'loopback only' });
        return;
      }
      const hostHeader = String(req.headers.host ?? '').split(':')[0].toLowerCase();
      if (!['127.0.0.1', 'localhost'].includes(hostHeader)) {
        json(res, 403, { error: 'invalid host' });
        return;
      }
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.method === 'GET' && url.pathname === '/') {
        const html = renderLocalHostHtml({ token: host.token, nonce });
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'content-length': Buffer.byteLength(html),
        });
        res.end(html);
        return;
      }
      if (!url.pathname.startsWith('/api/')) {
        json(res, 404, { error: 'not found' });
        return;
      }
      if (!tokenMatches(host.token, req.headers['x-ucp-token'])) {
        json(res, 403, { error: 'invalid local token' });
        return;
      }
      const origin = req.headers.origin;
      if (origin) {
        const allowed = [`http://127.0.0.1:${boundPort}`, `http://localhost:${boundPort}`];
        if (!allowed.includes(origin)) {
          json(res, 403, { error: 'invalid origin' });
          return;
        }
      }
      if (req.method === 'GET' && url.pathname === '/api/state') {
        json(res, 200, host.snapshot());
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/chat') {
        const body = await readJsonBody(req);
        const result = await host.chat(body.text);
        json(res, 200, { ...result, state: result.state ?? host.snapshot() });
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/settings') {
        const body = await readJsonBody(req);
        const result = await host.updateSettings(body);
        json(res, 200, result);
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/wake') {
        const result = await host.wake();
        json(res, 200, result);
        return;
      }
      json(res, 404, { error: 'not found' });
    } catch (error) {
      const status = Number.isInteger(error?.statusCode) ? error.statusCode : 400;
      json(res, status, { error: host.errorMessage(error) });
    }
  });
  await new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      boundPort = server.address().port;
      resolvePromise();
    });
  });
  host.start();
  const url = `http://127.0.0.1:${boundPort}/`;
  return {
    host,
    server,
    port: boundPort,
    url,
    async close() {
      try {
        host.close();
      } finally {
        await new Promise((resolvePromise) => {
          server.close(() => resolvePromise());
          server.closeAllConnections?.();
        });
      }
    },
  };
}
