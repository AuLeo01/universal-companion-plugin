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
  throw new TypeError('response stream chunk is not binary data');
}

async function cancelBody(response) {
  try {
    await response?.body?.cancel?.();
  } catch {
    // Cancellation is best-effort cleanup.
  }
}

async function readLimitedText(response, maxResponseBytes, signal) {
  const declaredHeader = response.headers?.get?.('content-length');
  if (declaredHeader !== null && declaredHeader !== undefined) {
    const declared = Number(declaredHeader);
    if (!Number.isInteger(declared) || declared < 0) {
      await cancelBody(response);
      throw new TypeError('response content-length is invalid');
    }
    if (declared > maxResponseBytes) {
      await cancelBody(response);
      throw new Error('blocked: response exceeds maximum size');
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
        const result = await reader.read();
        if (!result || typeof result !== 'object') {
          throw new TypeError('response stream read result is invalid');
        }
        const { done, value } = result;
        if (done) break;
        const bytes = chunkToBytes(value);
        total += bytes.byteLength;
        if (total > maxResponseBytes) {
          await reader.cancel().catch(() => {});
          throw new Error('blocked: response exceeds maximum size');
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
    const text = await response.text();
    if (typeof text !== 'string') throw new TypeError('response text is not a string');
    if (new TextEncoder().encode(text).byteLength > maxResponseBytes) {
      throw new Error('blocked: response exceeds maximum size');
    }
    return text;
  }
  if (typeof response.json === 'function') {
    const value = await response.json();
    let text;
    try {
      text = JSON.stringify(value);
    } catch {
      throw new Error('request failed: response is not valid JSON');
    }
    if (typeof text !== 'string') throw new Error('request failed: response is not valid JSON');
    if (new TextEncoder().encode(text).byteLength > maxResponseBytes) {
      throw new Error('blocked: response exceeds maximum size');
    }
    return text;
  }
  throw new TypeError('response body is not readable');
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

/**
 * Internal transport used by adapters and the model provider. It is not
 * re-exported from the package entry point; the public fetchJson below is
 * GET-only so it cannot be used to write through the allowlist.
 */
export async function fetchJsonWithMethod(url, {
  fetchImpl = globalThis.fetch,
  headers = {},
  allowLocalhost = false,
  method = 'GET',
  body = undefined,
  timeoutMs = 10_000,
  maxResponseBytes = 1_048_576,
} = {}) {
  const checked = assertAllowedUrl(url, { allowLocalhost });
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch implementation is required');
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 120_000) {
    throw new TypeError('timeoutMs must be a positive integer no greater than 120000');
  }
  if (!Number.isInteger(maxResponseBytes) || maxResponseBytes <= 0 || maxResponseBytes > 10_485_760) {
    throw new TypeError('maxResponseBytes must be a positive integer no greater than 10485760');
  }
  if (!['GET', 'POST'].includes(method)) throw new TypeError(`unsupported method: ${method}`);
  if (method === 'GET' && body !== undefined) throw new TypeError('GET requests must not carry a body');
  if (body !== undefined && typeof body !== 'string' && !(body instanceof Uint8Array)) {
    throw new TypeError('request body must be a string or Uint8Array');
  }
  const validatedHeaders = validateHeaders(headers);

  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`request timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });
  try {
    const operation = (async () => {
      // Pass the checked URL as a string so a fetch implementation cannot
      // mutate the destination after the allowlist check.
      const response = await fetchImpl(checked.href, {
        method,
        headers: { accept: 'application/json', ...validatedHeaders },
        body,
        redirect: 'error',
        signal: controller.signal,
      });
      if (!response || typeof response !== 'object'
          || typeof response.ok !== 'boolean'
          || !Number.isInteger(response.status)) {
        throw new TypeError('fetch implementation returned an invalid response');
      }
      if (!response.ok) {
        await cancelBody(response);
        throw new Error(`request failed: HTTP ${response.status}`);
      }
      const text = await readLimitedText(response, maxResponseBytes, controller.signal);
      try {
        return JSON.parse(text);
      } catch {
        throw new Error('request failed: response is not valid JSON');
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
