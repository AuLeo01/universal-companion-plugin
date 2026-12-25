// Per-platform risk circuit breaker.
//
// Platform risk signals (HTTP 429 rate limiting and 403 risk/forbidden
// responses) count as failures. After `failureThreshold` consecutive
// failures the breaker opens for `cooldownMs` (or the platform's
// Retry-After, whichever is longer): reads and writes for that platform
// are refused while open. After the cooldown the breaker is half-open and
// admits a single probe request; probe success closes it, probe failure
// re-opens it for another cooldown. The host may reset() explicitly at
// any time. State snapshots persist with companion state so a restart
// does not clear an active cooldown.

export class CircuitOpenError extends Error {
  constructor(platform, retryAtMs) {
    super(`blocked: circuit breaker open for ${platform} until ${new Date(retryAtMs).toISOString()}`);
    this.name = 'CircuitOpenError';
    this.platform = platform;
    this.retryAtMs = retryAtMs;
  }
}

// Statuses treated as platform risk signals. Other 4xx responses are
// definite request errors (bad input, missing object) and do not count:
// they say nothing about account risk. 5xx counts too, since repeated
// platform-side failure is exactly when backing off protects the account.
export function isRiskSignalStatus(status) {
  return status === 429 || status === 403 || (status >= 500 && status <= 599);
}

function requireFinite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
  return value;
}

export class CircuitBreaker {
  #platform;
  #failureThreshold;
  #cooldownMs;
  #now;
  #onChange;
  #state = 'closed'; // 'closed' | 'open' (half-open is derived from time)
  #consecutiveFailures = 0;
  #openedAtMs = null;
  #retryAtMs = null;
  #probeInFlight = false;
  #lastFailureStatus = null;

  constructor({ platform, failureThreshold = 3, cooldownMs = 900_000, now = () => Date.now(), onChange = null } = {}) {
    if (typeof platform !== 'string' || platform.trim() === '') {
      throw new TypeError('platform is required');
    }
    if (!Number.isInteger(failureThreshold) || failureThreshold < 1 || failureThreshold > 100) {
      throw new TypeError('failureThreshold must be an integer between 1 and 100');
    }
    if (!Number.isInteger(cooldownMs) || cooldownMs < 1_000 || cooldownMs > 86_400_000) {
      throw new TypeError('cooldownMs must be an integer between 1000 and 86400000');
    }
    if (typeof now !== 'function') throw new TypeError('now must be a function');
    if (onChange !== null && typeof onChange !== 'function') {
      throw new TypeError('onChange must be a function');
    }
    this.#platform = platform.trim().toLowerCase();
    this.#failureThreshold = failureThreshold;
    this.#cooldownMs = cooldownMs;
    this.#now = now;
    this.#onChange = onChange;
  }

  get platform() { return this.#platform; }
  get failureThreshold() { return this.#failureThreshold; }
  get cooldownMs() { return this.#cooldownMs; }
  get consecutiveFailures() { return this.#consecutiveFailures; }
  get lastFailureStatus() { return this.#lastFailureStatus; }
  get retryAtMs() { return this.#retryAtMs; }

  #nowMs() {
    const value = this.#now();
    const ms = value instanceof Date ? value.getTime() : value;
    return requireFinite(ms, 'now');
  }

  get state() {
    if (this.#state === 'open' && this.#nowMs() >= this.#retryAtMs) return 'half-open';
    return this.#state;
  }

  // Throws CircuitOpenError while open (or while a half-open probe is
  // already in flight). Returns 'probe' when this call is the half-open
  // probe, otherwise 'normal'. Callers must report the outcome through
  // recordSuccess/recordFailure so a probe slot is never leaked.
  assertAvailable() {
    if (this.#state !== 'open') return 'normal';
    if (this.#nowMs() < this.#retryAtMs) {
      throw new CircuitOpenError(this.#platform, this.#retryAtMs);
    }
    if (this.#probeInFlight) {
      throw new CircuitOpenError(this.#platform, this.#retryAtMs);
    }
    this.#probeInFlight = true;
    return 'probe';
  }

  recordSuccess() {
    const wasOpen = this.#state === 'open';
    this.#state = 'closed';
    this.#consecutiveFailures = 0;
    this.#openedAtMs = null;
    this.#retryAtMs = null;
    this.#probeInFlight = false;
    if (wasOpen) this.#onChange?.();
  }

  // Returns true when the failure counted toward the breaker.
  recordFailure(status, { retryAfterMs = null } = {}) {
    if (!isRiskSignalStatus(status)) {
      // A definite non-risk answer still proves the platform is reachable,
      // so it releases a half-open probe slot without closing the breaker
      // on a request error alone... except the probe itself got an answer,
      // which means the risk signal is gone; close conservatively only on
      // success, but never wedge the probe slot.
      this.#probeInFlight = false;
      return false;
    }
    const nowMs = this.#nowMs();
    this.#lastFailureStatus = status;
    this.#consecutiveFailures += 1;
    this.#probeInFlight = false;
    if (this.#state === 'open' || this.#consecutiveFailures >= this.#failureThreshold) {
      const cooldown = Math.max(this.#cooldownMs,
        Number.isFinite(retryAfterMs) && retryAfterMs > 0 ? retryAfterMs : 0);
      this.#state = 'open';
      this.#openedAtMs = nowMs;
      this.#retryAtMs = nowMs + cooldown;
    }
    this.#onChange?.();
    return true;
  }

  // Explicit host recovery: clears failures and any active cooldown.
  reset() {
    this.#state = 'closed';
    this.#consecutiveFailures = 0;
    this.#openedAtMs = null;
    this.#retryAtMs = null;
    this.#probeInFlight = false;
    this.#lastFailureStatus = null;
    this.#onChange?.();
  }

  snapshot() {
    return {
      platform: this.#platform,
      state: this.#state,
      consecutiveFailures: this.#consecutiveFailures,
      openedAtMs: this.#openedAtMs,
      retryAtMs: this.#retryAtMs,
      lastFailureStatus: this.#lastFailureStatus,
    };
  }

  restore(state) {
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      throw new TypeError('circuit breaker state must be an object');
    }
    if (state.platform !== this.#platform) {
      throw new TypeError(`circuit breaker state platform mismatch: ${state.platform}`);
    }
    if (!['closed', 'open'].includes(state.state)) {
      throw new TypeError('circuit breaker state is invalid');
    }
    const failures = state.consecutiveFailures;
    if (!Number.isInteger(failures) || failures < 0 || failures > 10_000) {
      throw new TypeError('circuit breaker consecutiveFailures is invalid');
    }
    const nullableMs = (value, name) => {
      if (value === null || value === undefined) return null;
      return requireFinite(value, name);
    };
    const openedAtMs = nullableMs(state.openedAtMs, 'circuitBreaker.openedAtMs');
    const retryAtMs = nullableMs(state.retryAtMs, 'circuitBreaker.retryAtMs');
    if (state.state === 'open' && (openedAtMs === null || retryAtMs === null || retryAtMs < openedAtMs)) {
      throw new TypeError('open circuit breaker state requires openedAtMs <= retryAtMs');
    }
    const lastFailureStatus = state.lastFailureStatus ?? null;
    if (lastFailureStatus !== null
        && (!Number.isInteger(lastFailureStatus) || lastFailureStatus < 100 || lastFailureStatus > 599)) {
      throw new TypeError('circuit breaker lastFailureStatus is invalid');
    }
    this.#state = state.state;
    this.#consecutiveFailures = failures;
    this.#openedAtMs = openedAtMs;
    this.#retryAtMs = retryAtMs;
    this.#lastFailureStatus = lastFailureStatus;
    // A probe in flight at shutdown is not resumed; half-open admission
    // starts fresh after restore.
    this.#probeInFlight = false;
  }
}

export const CIRCUIT_PLATFORMS = Object.freeze(['youtube', 'x', 'meta']);

export function createCircuitBreakers({ config, now = () => Date.now(), onChange = null } = {}) {
  const failureThreshold = config?.circuitBreaker?.failureThreshold ?? 3;
  const cooldownMs = config?.circuitBreaker?.cooldownMs ?? 900_000;
  const breakers = {};
  for (const platform of CIRCUIT_PLATFORMS) {
    breakers[platform] = new CircuitBreaker({
      platform, failureThreshold, cooldownMs, now, onChange,
    });
  }
  return Object.freeze(breakers);
}
