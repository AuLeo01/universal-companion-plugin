import { lookup as dnsLookup } from 'node:dns/promises';

// A frozen array, not a Set: Object.freeze cannot stop Set.add(), which
// would let a caller widen the allowlist at runtime.
export const ALLOWED_HOSTS = Object.freeze([
  'www.googleapis.com',
  'oauth2.googleapis.com',
  'api.x.com',
  'graph.facebook.com',
  'graph.instagram.com',
  'graph.threads.net',
  'api.openai.com',
  'api.anthropic.com',
  'generativelanguage.googleapis.com',
]);
const ALLOWED_HOST_SET = new Set(ALLOWED_HOSTS);

// URL.hostname keeps the brackets for IPv6 literals ("[::1]"), so both
// spellings are listed and the hostname is normalized before lookup.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function normalizeHostname(hostname) {
  return String(hostname).toLowerCase().replace(/^\[(.*)\]$/, '$1').replace(/\.+$/, '');
}

export function isLoopbackHostname(hostname) {
  return LOCAL_HOSTS.has(String(hostname).toLowerCase())
    || LOCAL_HOSTS.has(normalizeHostname(hostname));
}

function parseIPv4(value) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(value));
  if (!match) return null;
  const parts = match.slice(1);
  // Reject non-canonical leading-zero IPv4 literals (for example
  // 012.0.0.1) instead of guessing how another parser might read them.
  if (parts.some((part) => part.length > 1 && part.startsWith('0'))) return null;
  const bytes = parts.map(Number);
  if (bytes.some((byte) => byte < 0 || byte > 255)) return null;
  return bytes;
}

function parseIPv6(value) {
  let host = normalizeHostname(value);
  if (!host.includes(':') || host.includes('%')) return null;
  // Allow a dotted IPv4 tail and convert it to two hex groups.
  const lastColon = host.lastIndexOf(':');
  const tail = host.slice(lastColon + 1);
  if (tail.includes('.')) {
    const bytes = parseIPv4(tail);
    if (!bytes) return null;
    const high = ((bytes[0] << 8) | bytes[1]).toString(16);
    const low = ((bytes[2] << 8) | bytes[3]).toString(16);
    host = `${host.slice(0, lastColon + 1)}${high}:${low}`;
  }
  const halves = host.split('::');
  if (halves.length > 2) return null;
  const leftText = halves[0] ? halves[0].split(':') : [];
  const rightText = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const parseGroups = (parts) => {
    const groups = [];
    for (const part of parts) {
      if (!/^[0-9a-f]{1,4}$/i.test(part)) return null;
      groups.push(parseInt(part, 16));
    }
    return groups;
  };
  const left = parseGroups(leftText);
  const right = parseGroups(rightText);
  if (!left || !right) return null;
  if (halves.length === 2) {
    const missing = 8 - left.length - right.length;
    if (missing < 1) return null;
    return [...left, ...Array(missing).fill(0), ...right];
  }
  if (left.length !== 8) return null;
  return left;
}

function isPrivateOrLoopbackIPv4(bytes) {
  const [a, b, c] = bytes;
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127) // carrier-grade NAT
    || (a === 169 && b === 254) // link-local
    || (a === 172 && b >= 16 && b <= 31) // private
    || (a === 192 && b === 0 && (c === 0 || c === 2)) // reserved / documentation
    || (a === 192 && b === 31 && c === 196) // AS112 special purpose
    || (a === 192 && b === 52 && c === 193) // AMT special purpose
    || (a === 192 && b === 88 && c === 99) // deprecated 6to4 relay anycast
    || (a === 192 && b === 175 && c === 48) // direct delegation AS112
    || (a === 192 && b === 168) // private
    || (a === 198 && (b === 18 || b === 19)) // benchmarking
    || (a === 198 && b === 51 && c === 100) // documentation
    || (a === 203 && b === 0 && c === 113); // documentation
}

function embeddedIPv4(groups) {
  return [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff];
}

function isPrivateOrLoopbackIPv6(groups) {
  const first = groups[0];
  if (groups.every((group) => group === 0)) return true; // ::
  if (groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1) return true; // ::1
  // IPv4-mapped IPv6 (::ffff:a.b.c.d) is judged by the embedded IPv4.
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    return isPrivateOrLoopbackIPv4(embeddedIPv4(groups));
  }
  // IPv4-translated form (::ffff:0:0/96) is likewise refused.
  if (groups.slice(0, 4).every((group) => group === 0)
      && groups[4] === 0xffff && groups[5] === 0) {
    return true;
  }
  // IPv4-compatible IPv6 (::/96), including ::7f00:1. This deprecated form
  // is refused outright rather than trusting its embedded IPv4.
  if (groups.slice(0, 6).every((group) => group === 0)) return true;
  // NAT64 well-known (64:ff9b::/96) and local-use (64:ff9b:1::/48).
  if (first === 0x0064 && groups[1] === 0xff9b) return true;
  // 6to4 (2002::/16) tunnels can embed IPv4.
  if (first === 0x2002) return true;
  // IANA lists the entire 2001::/23 block as non-globally-reachable
  // special-purpose space (Teredo, AMT, AS112-v6, ORCHID, and related
  // allocations). Public addresses such as 2001:4860:4860::8888 are outside
  // this /23 and remain allowed.
  if (first === 0x2001 && groups[1] <= 0x01ff) return true; // 2001::/23
  if (first === 0x2620 && groups[1] === 0x004f && groups[2] === 0x8000) return true; // 2620:4f:8000::/48
  if (first === 0x5f00) return true; // 5f00::/16 SRv6
  // Documentation, benchmarking, discard, and other non-public ranges.
  if (first === 0x2001 && groups[1] === 0x0db8) return true; // 2001:db8::/32
  if (first === 0x0100 && groups.slice(1, 4).every((group) => group === 0)) return true; // 100::/64
  if (first === 0x0100 && groups[1] === 0 && groups[2] === 0 && groups[3] === 1) return true; // 100:0:0:1::/64
  if (first === 0x3fff && (groups[1] & 0xf000) === 0) return true; // 3fff::/20
  if ((first & 0xfe00) === 0xfc00) return true; // unique-local fc00::/7
  if ((first & 0xffc0) === 0xfe80) return true; // link-local fe80::/10
  if ((first & 0xffc0) === 0xfec0) return true; // deprecated site-local fec0::/10
  if ((first & 0xff00) === 0xff00) return true; // multicast ff00::/8
  return false;
}

// Loopback / private / link-local / multicast IP literals and localhost
// names. Used for host-supplied media URLs that a platform will fetch
// server-side: they must never point at internal addresses.
export function isPrivateOrLoopbackHostname(hostname) {
  const host = normalizeHostname(hostname);
  if (isLoopbackHostname(host) || host.endsWith('.localhost') || host.endsWith('.local')) {
    return true;
  }
  if (host.includes(':')) {
    const groups = parseIPv6(host);
    // Malformed IPv6 is refused rather than guessed at.
    return groups === null ? true : isPrivateOrLoopbackIPv6(groups);
  }
  // Any dotted numeric/hex IP-like spelling is treated as an IP literal.
  // Only a canonical four-octet decimal IPv4 literal can pass; short forms
  // (127.1), leading zeros (0177.1), hex components (0x7f.1), and extra
  // components are refused rather than guessed at by another parser.
  if (/^(?:0x[0-9a-f]+|\d+)(?:\.(?:0x[0-9a-f]+|\d+))+$/i.test(host)) {
    const bytes = parseIPv4(host);
    return bytes === null ? true : isPrivateOrLoopbackIPv4(bytes);
  }
  // Bare integer/hex IP spellings are URL-normalized by the URL parser; if
  // one reaches this function directly, refuse it rather than treat it as
  // an ordinary hostname.
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(host)) return true;
  return false;
}

export function isPublicIpAddress(address) {
  const host = normalizeHostname(address);
  if (host.includes(':')) {
    const groups = parseIPv6(host);
    return groups !== null && !isPrivateOrLoopbackIPv6(groups);
  }
  const bytes = parseIPv4(host);
  return bytes !== null && !isPrivateOrLoopbackIPv4(bytes);
}

function isIpLiteral(hostname) {
  return hostname.includes(':') || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname);
}

/**
 * Resolve every address for a hostname and require all of them to be public.
 * `lookup` is injectable so tests can verify the DNS decision offline; the
 * default is Node's local resolver, and nothing is sent to a third party.
 */
export async function assertPublicHostname(hostname, { lookup = dnsLookup } = {}) {
  const host = normalizeHostname(hostname);
  if (isPrivateOrLoopbackHostname(host)) {
    throw new Error('blocked: image host is a private/loopback address');
  }
  if (isIpLiteral(host)) return Object.freeze([host]);
  if (typeof lookup !== 'function') throw new TypeError('lookup must be a function');
  let records;
  try {
    records = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error('blocked: image host could not be resolved');
  }
  const normalized = (Array.isArray(records) ? records : [records])
    .map((record) => (typeof record === 'string' ? record : record?.address))
    .filter((address) => typeof address === 'string' && address.trim() !== '');
  if (normalized.length === 0) {
    throw new Error('blocked: image host could not be resolved');
  }
  for (const address of normalized) {
    if (!isPublicIpAddress(address)) {
      throw new Error('blocked: image host resolves to a private/loopback address');
    }
  }
  return Object.freeze(normalized);
}

// Characters that different URL parsers can disagree about. Backslashes and
// raw control/whitespace characters are refused outright, and the authority
// section may not contain percent escapes (which could hide host delimiters).
const IMAGE_URL_FORBIDDEN_CHARS = /[\u0000-\u0020\u007f\\]/;

/**
 * Validate and canonicalize a public https image URL synchronously. Callers
 * must send the returned parsed.href, never the original input string, so
 * every downstream consumer sees the same parser's interpretation.
 */
export function canonicalPublicImageUrl(input) {
  if (typeof input !== 'string' || input === '') {
    throw new TypeError('imageUrl must be a valid URL');
  }
  let parsed;
  try { parsed = new URL(input); } catch { throw new TypeError('imageUrl must be a valid URL'); }
  if (IMAGE_URL_FORBIDDEN_CHARS.test(input)) {
    throw new TypeError('imageUrl must be a public https URL without backslashes or control characters');
  }
  const authority = /^https:\/\/([^/?#]*)/i.exec(input)?.[1];
  if (authority === undefined || authority.includes('%')) {
    throw new TypeError('imageUrl must be a public https URL without percent-encoded host delimiters');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password
      || parsed.port || parsed.hash || isPrivateOrLoopbackHostname(parsed.hostname)) {
    throw new TypeError(
      'imageUrl must be a public https URL without userinfo, non-standard port, fragment, or private/loopback host');
  }
  return parsed.href;
}

/**
 * Validate a public https image URL: literal host checks first, then DNS.
 * The platform will fetch this URL server-side, so a hostname that resolves
 * to any internal address is refused before any request is made. This is a
 * best-effort initial-URL check: the platform performs its own fetch later,
 * so DNS rebinding or an HTTP redirect after this check cannot be pinned
 * locally (see SECURITY.md).
 */
export async function assertPublicImageUrl(input, { lookup = dnsLookup } = {}) {
  const parsed = new URL(canonicalPublicImageUrl(input));
  await assertPublicHostname(parsed.hostname, { lookup });
  return parsed;
}

export function assertAllowedUrl(input, { allowLocalhost = false } = {}) {
  const url = new URL(input);
  if (url.username || url.password) throw new Error('blocked: URL userinfo is not allowed');
  if (url.hash) throw new Error('blocked: URL fragments are not allowed');
  if (allowLocalhost && isLoopbackHostname(url.hostname)) {
    if (!['http:', 'https:'].includes(url.protocol)) {
      throw new Error(`blocked: local endpoint protocol is not allowed: ${url.protocol}`);
    }
    return url;
  }
  if (url.port) throw new Error('blocked: non-standard ports are not allowed');
  if (url.protocol !== 'https:' || !ALLOWED_HOST_SET.has(url.hostname.toLowerCase())) {
    throw new Error(`blocked: host is not allowlisted: ${url.hostname}`);
  }
  return url;
}

function chunkToBytes(chunk) {
  if (chunk instanceof Uint8Array) return chunk;
  if (chunk instanceof ArrayBuffer) return new Uint8Array(chunk);
  if (ArrayBuffer.isView(chunk)) {
    return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  }
  throw invalidResponse('response stream chunk is not binary data');
}

async function cancelBody(response) {
  try {
    await response?.body?.cancel?.();
  } catch {
    // Cancellation is best-effort cleanup.
  }
}

// Every response-stage failure (oversized/unreadable/malformed body) is
// an 'invalid-response': the request may already have been accepted, so
// write callers must classify it as unknown, never as a definite failure.
function invalidResponse(message, status = null) {
  return new TransportError(message, { kind: 'invalid-response', status });
}

async function readLimitedText(response, maxResponseBytes, signal) {
  const declaredHeader = response.headers?.get?.('content-length');
  if (declaredHeader !== null && declaredHeader !== undefined) {
    const declared = Number(declaredHeader);
    if (!Number.isInteger(declared) || declared < 0) {
      await cancelBody(response);
      throw invalidResponse('response content-length is invalid', response.status ?? null);
    }
    if (declared > maxResponseBytes) {
      await cancelBody(response);
      throw invalidResponse('blocked: response exceeds maximum size', response.status ?? null);
    }
  }
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const onAbort = () => { reader.cancel().catch(() => {}); };
    signal?.addEventListener?.('abort', onAbort, { once: true });
    try {
      const chunks = [];
      let total = 0;
      for (;;) {
        let result;
        try {
          result = await reader.read();
        } catch (error) {
          if (error instanceof TransportError) throw error;
          throw invalidResponse(
            `response stream read failed (${error?.name ?? 'Error'})`, response.status ?? null);
        }
        if (!result || typeof result !== 'object') {
          throw invalidResponse('response stream read result is invalid', response.status ?? null);
        }
        const { done, value } = result;
        if (done) break;
        const bytes = chunkToBytes(value);
        total += bytes.byteLength;
        if (total > maxResponseBytes) {
          await reader.cancel().catch(() => {});
          throw invalidResponse('blocked: response exceeds maximum size', response.status ?? null);
        }
        chunks.push(bytes);
      }
      const bytes = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return new TextDecoder().decode(bytes);
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw error;
    } finally {
      signal?.removeEventListener?.('abort', onAbort);
      try { reader.releaseLock(); } catch { /* already released */ }
    }
  }
  if (typeof response.text === 'function') {
    let text;
    try {
      text = await response.text();
    } catch (error) {
      if (error instanceof TransportError) throw error;
      throw invalidResponse(
        `response body read failed (${error?.name ?? 'Error'})`, response.status ?? null);
    }
    if (typeof text !== 'string') throw invalidResponse('response text is not a string', response.status ?? null);
    if (new TextEncoder().encode(text).byteLength > maxResponseBytes) {
      throw invalidResponse('blocked: response exceeds maximum size', response.status ?? null);
    }
    return text;
  }
  if (typeof response.json === 'function') {
    let value;
    try {
      value = await response.json();
    } catch (error) {
      if (error instanceof TransportError) throw error;
      throw invalidResponse('request failed: response is not valid JSON', response.status ?? null);
    }
    let text;
    try {
      text = JSON.stringify(value);
    } catch {
      throw invalidResponse('request failed: response is not valid JSON', response.status ?? null);
    }
    if (typeof text !== 'string') throw invalidResponse('request failed: response is not valid JSON', response.status ?? null);
    if (new TextEncoder().encode(text).byteLength > maxResponseBytes) {
      throw invalidResponse('blocked: response exceeds maximum size', response.status ?? null);
    }
    return text;
  }
  throw invalidResponse('response body is not readable', response.status ?? null);
}

const FORBIDDEN_HEADERS = new Set([
  'host', 'content-length', 'transfer-encoding', 'connection', 'keep-alive',
  'proxy-authorization', 'proxy-connection', 'te', 'trailer', 'upgrade',
  // Method-override headers are a write-bypass attempt vector.
  'x-http-method-override', 'x-method-override', 'x-original-method',
  'method-override',
]);

function validateHeaders(headers) {
  if (!headers || typeof headers !== 'object' || Array.isArray(headers)) {
    throw new TypeError('headers must be an object');
  }
  const validated = {};
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (!/^[!#$%&'*+.^_`|~0-9a-z-]+$/i.test(name) || FORBIDDEN_HEADERS.has(lower)) {
      throw new TypeError(`header is not allowed: ${name}`);
    }
    if (typeof value !== 'string' || /[\r\n]/.test(value)) {
      throw new TypeError(`header value is invalid: ${name}`);
    }
    validated[lower] = value;
  }
  return validated;
}

// Shared redaction for platform error excerpts and self-test details.
// Masks caller-supplied credential values (raw and URL-encoded), common
// key=value / JSON / URL-encoded secret fields, Authorization and x-api-key
// style headers, and well-known token shapes. It intentionally leaves
// ordinary text such as "Invalid API key" alone when no value or recognized
// token is present.
const REDACT_KEY_NAMES = '(?:(?:[A-Za-z0-9]+-)*x-(?:goog-)?)?(?:access[_-]?token|refresh[_-]?token|id[_-]?token|api[_-]?key|client[_-]?secret|client[_-]?id|password|secret|token|key)';
const REDACT_KEY_VALUE = new RegExp(
  String.raw`((?<![A-Za-z0-9_-])(?:%22)?["']?(?:${REDACT_KEY_NAMES})["']?(?:%22)?\s*(?:=|%3D|:|%3A)\s*)(?:%22[^%\s]*?%22|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s&]+)`,
  'gi',
);
const REDACT_ESCAPED_JSON_KEY_VALUE = new RegExp(
  String.raw`(\\+["'](?:${REDACT_KEY_NAMES})\\+["']\s*:\s*)(?<!\\)(\\+["'])((?:\\.|[^\\])*?)(?<!\\)\2(?=\s*(?:[,}\]]|$))`,
  'gi',
);
// Compatibility fallback retained from the previous round: a value ending in
// a literal backslash can miss the backreference rule above. This is the same
// existing escaped-JSON rule, not a new shape scan.
const REDACT_ESCAPED_JSON_KEY_VALUE_FALLBACK = new RegExp(
  String.raw`(\\+["'](?:${REDACT_KEY_NAMES})\\+["']\s*:\s*)(\\+["'])((?:\\.|[^\\])*?)(\\+["'])(?=\s*(?:[,}\]]|$))`,
  'gi',
);
const REDACT_TOKEN_SHAPES = [
  /\bAIza[0-9A-Za-z_-]{16,}\b/g,
  /\bya29\.[0-9A-Za-z._-]{8,}\b/g,
  /\bEAA[A-Za-z0-9._-]{10,}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  /\bsk-[A-Za-z0-9_-]{8,}\b/g,
  /\bxox[a-z]-[A-Za-z0-9-]{8,}\b/gi,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
];

export function redactSecrets(value, secrets = [], { maxLength = null } = {}) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  let text = String(value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  const values = new Set();
  const addValue = (value) => {
    if (typeof value !== 'string' || value.length < 4) return;
    values.add(value);
    try {
      values.add(encodeURIComponent(value));
    } catch { /* ignore values that cannot be URI-encoded */ }
  };
  for (const secret of Array.isArray(secrets) ? secrets : []) {
    if (typeof secret !== 'string') continue;
    const trimmed = secret.trim();
    if (trimmed.length < 4) continue;
    for (const value of trimmed === secret ? [trimmed] : [trimmed, secret]) {
      addValue(value);
      // Platform messages may embed JSON once or twice escaped, so a
      // credential containing quotes or backslashes can appear escaped.
      let escaped = value;
      for (let level = 0; level < 2; level += 1) {
        try {
          escaped = JSON.stringify(escaped).slice(1, -1);
        } catch { break; }
        if (escaped && escaped !== value) addValue(escaped);
        const singleQuoted = escaped.replace(/'/g, "\\'");
        if (singleQuoted !== escaped) addValue(singleQuoted);
      }
    }
  }
  for (const secret of [...values].sort((a, b) => b.length - a.length)) {
    if (secret && text.includes(secret)) text = text.split(secret).join('[redacted]');
  }
  text = text
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [redacted]')
    // Platform messages sometimes embed JSON with escaped quotes, such as
    // {\"refresh_token\":\"...\"}. Redact only those key/value fragments so
    // ordinary backslashes elsewhere in the excerpt keep their exact text.
    .replace(REDACT_ESCAPED_JSON_KEY_VALUE,
      (match, prefix, open) => `${prefix}${open}[redacted]${open}`)
    .replace(REDACT_ESCAPED_JSON_KEY_VALUE_FALLBACK,
      (match, prefix, open, _value, close) => `${prefix}${open}[redacted]${close}`)
    .replace(REDACT_KEY_VALUE, '$1[redacted]');
  for (const pattern of REDACT_TOKEN_SHAPES) text = text.replace(pattern, '[redacted]');
  if (Number.isInteger(maxLength) && maxLength > 0 && text.length > maxLength) {
    text = `${text.slice(0, maxLength)}…`;
  }
  return text;
}

function cleanErrorText(value, maxLength = 500) {
  return redactSecrets(value, [], { maxLength });
}

// Extract only the small, known error fields platforms return, so a host can
// show a plain-language reason without persisting arbitrary response bodies.
export function extractPlatformError(value, status = null) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const error = value.error && typeof value.error === 'object' && !Array.isArray(value.error)
    ? value.error : null;
  const first = Array.isArray(value.errors) && value.errors.length > 0
    && value.errors[0] && typeof value.errors[0] === 'object' ? value.errors[0] : null;
  const detail = error ?? first ?? {};
  const pick = (...values) => {
    for (const item of values) {
      if (item === null || item === undefined) continue;
      if (typeof item === 'string' || typeof item === 'number') {
        const cleaned = cleanErrorText(item);
        if (cleaned) return cleaned;
      }
    }
    return null;
  };
  const code = pick(detail.code, detail.status, error?.status);
  const reason = pick(detail.reason, detail.type, first?.type, value.type);
  const message = pick(
    detail.message, error?.message, first?.message, value.detail, value.error_description, value.message);
  const title = pick(detail.title, first?.title, value.title);
  if (!code && !reason && !message && !title) return null;
  return Object.freeze({
    status: Number.isInteger(status) ? status : null,
    code,
    reason,
    message,
    title,
  });
}

export class TransportError extends Error {
  // kind: 'http' (platform answered; status set), 'timeout', 'network',
  // 'invalid-response' (response-stage failure), or 'local-refusal'
  // (pre-dispatch refusal; nothing was sent). Write callers use this to tell a definite rejection
  // (4xx) from an uncertain outcome (timeout/network/5xx/bad body), which
  // must be recorded as unknown and never auto-retried.
  constructor(message, { kind, status = null, retryAfterMs = null, platformError = null } = {}) {
    super(message);
    this.name = 'TransportError';
    this.kind = kind;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    this.platformError = platformError;
  }
}

function parseRetryAfterMs(response) {
  const raw = response.headers?.get?.('retry-after');
  if (raw === null || raw === undefined) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 86_400_000);
  const at = Date.parse(raw);
  if (!Number.isNaN(at)) return Math.max(0, Math.min(at - Date.now(), 86_400_000));
  return null;
}

/**
 * Internal transport used by adapters and the model provider. It is not
 * re-exported from the package entry point; the public fetchJson below is
 * GET-only so it cannot be used to write through the allowlist. Write
 * methods (POST/PUT/DELETE) exist here only for the opt-in platform write
 * adapters and model calls: same exact-host allowlist, userinfo and
 * non-standard-port rejection, header whitelist, request-body size limit,
 * timeout, and response-size limit as reads.
 */
export async function fetchJsonWithMethod(url, {
  fetchImpl = globalThis.fetch,
  headers = {},
  allowLocalhost = false,
  method = 'GET',
  body = undefined,
  timeoutMs = 10_000,
  maxResponseBytes = 1_048_576,
  maxRequestBytes = 1_048_576,
} = {}) {
  const checked = assertAllowedUrl(url, { allowLocalhost });
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch implementation is required');
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 120_000) {
    throw new TypeError('timeoutMs must be a positive integer no greater than 120000');
  }
  if (!Number.isInteger(maxResponseBytes) || maxResponseBytes <= 0 || maxResponseBytes > 10_485_760) {
    throw new TypeError('maxResponseBytes must be a positive integer no greater than 10485760');
  }
  if (!Number.isInteger(maxRequestBytes) || maxRequestBytes <= 0 || maxRequestBytes > 10_485_760) {
    throw new TypeError('maxRequestBytes must be a positive integer no greater than 10485760');
  }
  if (!['GET', 'POST', 'PUT', 'DELETE'].includes(method)) {
    throw new TypeError(`unsupported method: ${method}`);
  }
  if (method === 'GET' && body !== undefined) throw new TypeError('GET requests must not carry a body');
  if (body !== undefined && typeof body !== 'string' && !(body instanceof Uint8Array)) {
    throw new TypeError('request body must be a string or Uint8Array');
  }
  if (body !== undefined) {
    const bodyBytes = typeof body === 'string'
      ? new TextEncoder().encode(body).byteLength : body.byteLength;
    if (bodyBytes > maxRequestBytes) {
      throw new Error('blocked: request body exceeds maximum size');
    }
  }
  const validatedHeaders = validateHeaders(headers);

  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new TransportError(`request timed out after ${timeoutMs}ms`, { kind: 'timeout' }));
    }, timeoutMs);
  });
  try {
    const operation = (async () => {
      // Pass the checked URL as a string so a fetch implementation cannot
      // mutate the destination after the allowlist check.
      let response;
      try {
        response = await fetchImpl(checked.href, {
          method,
          headers: { accept: 'application/json', ...validatedHeaders },
          body,
          redirect: 'error',
          signal: controller.signal,
        });
      } catch (error) {
        if (error instanceof TransportError) throw error;
        throw new TransportError(
          `request failed: network error (${error?.name ?? 'Error'})`, { kind: 'network' });
      }
      if (!response || typeof response !== 'object'
          || typeof response.ok !== 'boolean'
          || !Number.isInteger(response.status)) {
        throw invalidResponse('fetch implementation returned an invalid response');
      }
      if (!response.ok) {
        const retryAfterMs = parseRetryAfterMs(response);
        let platformError = null;
        try {
          const text = await readLimitedText(
            response, Math.min(maxResponseBytes, 16_384), controller.signal);
          if (text.trim() !== '') {
            try {
              platformError = extractPlatformError(JSON.parse(text), response.status);
            } catch {
              platformError = null;
            }
          }
        } catch {
          await cancelBody(response);
        }
        throw new TransportError(`request failed: HTTP ${response.status}`, {
          kind: 'http', status: response.status, retryAfterMs, platformError,
        });
      }
      // Some official write endpoints (for example YouTube videos.rate)
      // answer 204 with no body; that is a definite success, not bad JSON.
      if (response.status === 204) return null;
      const text = await readLimitedText(response, maxResponseBytes, controller.signal);
      if (text.trim() === '') return null;
      try {
        return JSON.parse(text);
      } catch {
        throw new TransportError('request failed: response is not valid JSON',
          { kind: 'invalid-response', status: response.status });
      }
    })();
    return await Promise.race([operation, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Public read helper: GET only, exact-host allowlist only. Options are a
 * strict whitelist — no method, body, headers, or localhost access — so it
 * cannot be turned into a write or SSRF primitive.
 */
export async function fetchJson(url, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('fetchJson options must be an object');
  }
  const allowed = new Set(['fetchImpl', 'timeoutMs', 'maxResponseBytes']);
  for (const key of Object.keys(options)) {
    if (!allowed.has(key)) {
      throw new Error(`blocked: public fetchJson is read-only (GET only); unsupported option: ${key}`);
    }
  }
  return fetchJsonWithMethod(url, { ...options, method: 'GET' });
}
