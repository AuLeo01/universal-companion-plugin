import { assertAllowedUrl, fetchJsonWithMethod, isLoopbackHostname, normalizeHostname } from './allowlist.mjs';
import { validateConfig } from './config.mjs';
import { SafetyGate } from './core.mjs';

const PROVIDERS = Object.freeze({
  openai: { host: 'api.openai.com', baseUrl: 'https://api.openai.com/v1', path: '/responses' },
  anthropic: { host: 'api.anthropic.com', baseUrl: 'https://api.anthropic.com/v1', path: '/messages' },
  gemini: { host: 'generativelanguage.googleapis.com', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', path: null },
  local: { host: null, baseUrl: 'http://127.0.0.1:11434/v1', path: '/chat/completions' },
});

/**
 * Core state fact for hosts: classify a model failure without deciding what
 * the host should do about it. `quota` means the provider refused because
 * the allowance/billing limit was exhausted; hosts decide sleep/request
 * behavior themselves.
 */
export function classifyModelFailure(error) {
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

/**
 * Read the provider-reported token usage from a raw model response. Returns
 * null when the provider did not report usage, so hosts can keep estimated
 * and actual usage separate instead of inventing numbers.
 */
export function extractModelUsage(provider, response) {
  const count = (value) => (Number.isInteger(value) && value >= 0 ? value : null);
  const build = (input, output, total) => {
    const inputTokens = count(input);
    const outputTokens = count(output);
    const totalTokens = count(total);
    if (inputTokens === null && outputTokens === null && totalTokens === null) return null;
    let safeInput;
    let safeOutput;
    if (inputTokens === null && outputTokens === null) {
      // Only a total was reported. Treat it as output tokens so cost is never
      // underestimated by pricing unknown tokens at the cheaper input rate.
      safeInput = 0;
      safeOutput = totalTokens;
    } else {
      safeInput = inputTokens ?? (totalTokens !== null ? Math.max(0, totalTokens - outputTokens) : 0);
      safeOutput = outputTokens ?? (totalTokens !== null ? Math.max(0, totalTokens - safeInput) : 0);
    }
    const sum = safeInput + safeOutput;
    return {
      inputTokens: safeInput,
      outputTokens: safeOutput,
      totalTokens: totalTokens === null ? sum : Math.max(totalTokens, sum),
    };
  };
  if (provider === 'openai') {
    const usage = response?.usage;
    if (!usage || typeof usage !== 'object') return null;
    return build(
      usage.input_tokens ?? usage.prompt_tokens,
      usage.output_tokens ?? usage.completion_tokens,
      usage.total_tokens,
    );
  }
  if (provider === 'anthropic') {
    const usage = response?.usage;
    if (!usage || typeof usage !== 'object') return null;
    // Anthropic reports cache reads and cache writes separately from
    // input_tokens. They are billed input tokens, so include them in input to
    // keep the actual total and cost conservative.
    const cacheRead = count(usage.cache_read_input_tokens) ?? 0;
    const cacheCreation = count(usage.cache_creation_input_tokens) ?? 0;
    const baseInput = count(usage.input_tokens);
    const input = baseInput === null && cacheRead === 0 && cacheCreation === 0
      ? null : (baseInput ?? 0) + cacheRead + cacheCreation;
    return build(input, usage.output_tokens, usage.total_tokens);
  }
  if (provider === 'gemini') {
    const usage = response?.usageMetadata;
    if (!usage || typeof usage !== 'object') return null;
    return build(usage.promptTokenCount, usage.candidatesTokenCount, usage.totalTokenCount);
  }
  if (provider === 'local') {
    const usage = response?.usage;
    if (!usage || typeof usage !== 'object') return null;
    return build(
      usage.prompt_tokens ?? usage.input_tokens,
      usage.completion_tokens ?? usage.output_tokens,
      usage.total_tokens,
    );
  }
  return null;
}

export function parseBaseUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new TypeError('model.baseUrl must be a valid URL');
  }
  if (url.username || url.password) throw new Error('blocked: model.baseUrl must not contain userinfo');
  if (url.search) throw new Error('blocked: model.baseUrl must not contain a query string');
  if (url.hash) throw new Error('blocked: model.baseUrl must not contain a fragment');
  return url;
}

function rootOf(url) {
  return url.href.replace(/\/$/, '');
}

function isDefaultLocalEndpoint(url) {
  // The IPv6 loopback literal is the same default endpoint as 127.0.0.1.
  return url.protocol === 'http:'
    && ['127.0.0.1', '::1'].includes(normalizeHostname(url.hostname))
    && url.port === '11434'
    && url.pathname === '/v1';
}

/**
 * The config snapshot is authoritative: provider, model, baseUrl, and the
 * custom-local-endpoint authorization come only from config.model. Direct
 * override arguments are rejected so a caller cannot widen what the
 * configured boundary allows.
 */
export function createModelProvider({
  apiKey = null,
  fetchImpl = globalThis.fetch,
  config,
  safetyGate,
  ...overrides
} = {}) {
  const overrideKeys = Object.keys(overrides);
  if (overrideKeys.length > 0) {
    throw new TypeError(
      `model provider settings must come from config.model; unsupported override: ${overrideKeys.join(', ')}`);
  }
  if (!config) throw new TypeError('config is required');
  const validated = validateConfig(config);
  if (!(safetyGate instanceof SafetyGate)) throw new TypeError('safetyGate is required');
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch implementation is required');

  const provider = validated.model.provider;
  const preset = Object.hasOwn(PROVIDERS, provider) ? PROVIDERS[provider] : undefined;
  if (!preset) throw new TypeError(`unsupported model provider: ${provider}`);
  const modelName = validated.model.model;
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(modelName) || modelName.includes('..')) {
    throw new TypeError('model.model contains unsupported characters');
  }
  safetyGate.assertSafeText(modelName);

  const baseUrl = parseBaseUrl(validated.model.baseUrl ?? preset.baseUrl);
  const rootUrl = assertAllowedUrl(baseUrl.href, { allowLocalhost: provider === 'local' });
  const root = rootOf(rootUrl);

  if (provider === 'local') {
    if (apiKey) throw new TypeError('blocked: cloud credentials must not be sent to a local endpoint');
    if (!isLoopbackHostname(rootUrl.hostname)) {
      throw new Error('blocked: local endpoint must use a loopback host');
    }
    if (!isDefaultLocalEndpoint(rootUrl) && !validated.model.allowCustomLocalEndpoint) {
      throw new Error('blocked: custom local endpoint requires explicit allowCustomLocalEndpoint authorization in config');
    }
  } else {
    if (rootUrl.hostname.toLowerCase() !== preset.host) {
      throw new Error(`blocked: provider/host mismatch for ${provider}`);
    }
    // Exact base path only: a prefix check would accept /v1evil or
    // /v1/<other> and send the credential to an unintended path.
    if (rootUrl.pathname !== new URL(preset.baseUrl).pathname) {
      throw new Error(`blocked: provider base path mismatch for ${provider}`);
    }
  }

  let credential = null;
  if (provider !== 'local') {
    if (typeof apiKey !== 'string' || apiKey.trim() === '' || /\s/.test(apiKey.trim())) {
      throw new TypeError('apiKey is required for cloud model providers');
    }
    credential = apiKey.trim();
  }

  function buildRequest(prompt, options = {}) {
    if (typeof prompt !== 'string' || prompt.trim() === '') throw new TypeError('prompt is required');
    safetyGate.assertSafeText(prompt);
    const maxOutputTokens = options?.maxOutputTokens;
    if (maxOutputTokens !== undefined
        && (!Number.isInteger(maxOutputTokens) || maxOutputTokens < 16 || maxOutputTokens > 8192)) {
      throw new TypeError('maxOutputTokens must be an integer between 16 and 8192');
    }
    if (provider === 'anthropic') {
      return {
        url: `${root}${preset.path}`,
        body: {
          model: modelName,
          max_tokens: maxOutputTokens ?? 1024,
          messages: [{ role: 'user', content: prompt }],
        },
      };
    }
    if (provider === 'gemini') {
      const body = { contents: [{ parts: [{ text: prompt }] }] };
      if (maxOutputTokens !== undefined) body.generationConfig = { maxOutputTokens };
      return {
        url: `${root}/models/${encodeURIComponent(modelName)}:generateContent`,
        body,
      };
    }
    if (provider === 'local') {
      const body = { model: modelName, messages: [{ role: 'user', content: prompt }] };
      if (maxOutputTokens !== undefined) body.max_tokens = maxOutputTokens;
      return { url: `${root}${preset.path}`, body };
    }
    const body = { model: modelName, input: prompt };
    if (maxOutputTokens !== undefined) body.max_output_tokens = maxOutputTokens;
    return { url: `${root}${preset.path}`, body };
  }

  async function generate(prompt, options = {}) {
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new TypeError('model options must be an object');
    }
    const unknownOptions = Object.keys(options).filter((key) => key !== 'maxOutputTokens');
    if (unknownOptions.length > 0) {
      throw new TypeError(`unsupported model option: ${unknownOptions.join(', ')}`);
    }
    safetyGate.authorize({ action: 'read' });
    const request = buildRequest(prompt, options);
    assertAllowedUrl(request.url, { allowLocalhost: provider === 'local' });
    const headers = { 'content-type': 'application/json' };
    if (credential && provider === 'anthropic') {
      headers['x-api-key'] = credential;
      headers['anthropic-version'] = '2023-06-01';
    } else if (credential && provider === 'gemini') {
      headers['x-goog-api-key'] = credential;
    } else if (credential) {
      headers.authorization = `Bearer ${credential}`;
    }
    return fetchJsonWithMethod(request.url, {
      fetchImpl,
      method: 'POST',
      headers,
      body: JSON.stringify(request.body),
      allowLocalhost: provider === 'local',
      timeoutMs: validated.network.timeoutMs,
      maxResponseBytes: validated.network.maxResponseBytes,
    });
  }

  return Object.freeze({
    provider,
    model: modelName,
    buildRequest,
    generate,
    toJSON() {
      return { provider, model: modelName, credentials: '[redacted]' };
    },
    [Symbol.for('nodejs.util.inspect.custom')]() {
      return `ModelProvider { provider: ${provider}, model: ${modelName}, credentials: [redacted] }`;
    },
  });
}
