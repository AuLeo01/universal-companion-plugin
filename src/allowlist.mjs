// A frozen array, not a Set: Object.freeze cannot stop Set.add(), which
// would let a caller widen the allowlist at runtime.
export const ALLOWED_HOSTS = Object.freeze([
  'www.googleapis.com',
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
  return String(hostname).toLowerCase().replace(/^\[(.*)\]$/, '$1');
}

export function isLoopbackHostname(hostname) {
  return LOCAL_HOSTS.has(String(hostname).toLowerCase())
    || LOCAL_HOSTS.has(normalizeHostname(hostname));
}

// Loopback / private / link-local / multicast IP literals and localhost
// names. Used for host-supplied media URLs that a platform will fetch
// server-side: they must never point at internal addresses.
export function isPrivateOrLoopbackHostname(hostname) {
  const host = normalizeHostname(hostname);
  if (isLoopbackHostname(host) || host.endsWith('.localhost') || host.endsWith('.local')) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    return a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19))
      || (a === 100 && b >= 64 && b <= 127);
  }
  if (host.includes(':')) {
    if (host === '::' || host === '::1') return true;
    // IPv4-mapped IPv6 (::ffff:a.b.c.d, 0:0:0:0:0:ffff:a.b.c.d). The URL
    // parser normalizes the dotted form to hex groups ([::ffff:7f00:1]),
    // so decode both spellings back to IPv4 and judge that address.
    const mapped = /^(?:::|(?:0{1,4}:){5})ffff:(.+)$/.exec(host);
    if (mapped) {
      const rest = mapped[1];
      if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(rest)) {
        return isPrivateOrLoopbackHostname(rest);
      }
      const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(rest);
      if (hex) {
        const hi = parseInt(hex[1], 16);
        const lo = parseInt(hex[2], 16);
        return isPrivateOrLoopbackHostname(
          `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`);
      }
      return true; // malformed mapped form: refuse rather than guess
    }
    const first = parseInt(host.split(':')[0] || '0', 16);
    return (first >= 0xfe80 && first <= 0xfebf) // link-local fe80::/10
      || (first >= 0xfc00 && first <= 0xfdff) // unique-local fc00::/7
      || first >= 0xff00; // multicast ff00::/8
  }
  return false;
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

export class TransportError extends Error {
  // kind: 'http' (platform answered; status set), 'timeout', 'network',
  // 'invalid-response' (response-stage failure), or 'local-refusal'
  // (pre-dispatch refusal; nothing was sent). Write callers use this to tell a definite rejection
  // (4xx) from an uncertain outcome (timeout/network/5xx/bad body), which
  // must be recorded as unknown and never auto-retried.
  constructor(message, { kind, status = null, retryAfterMs = null } = {}) {
    super(message);
    this.name = 'TransportError';
    this.kind = kind;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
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
        await cancelBody(response);
        throw new TransportError(`request failed: HTTP ${response.status}`, {
          kind: 'http', status: response.status, retryAfterMs,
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
