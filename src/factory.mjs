import { MetaAdapter, XAdapter, YouTubeAdapter } from './adapters.mjs';
import { createCircuitBreakers } from './circuit.mjs';
import { mergeConfig } from './config.mjs';
import { DiaryBook, MemoryStore, MoodState, SafetyGate, Schedule, ShareDesire, prepareOutboundShare } from './core.mjs';
import { DiscoveryPipeline } from './discovery.mjs';
import { FileQuotaStore, SchedulerHost, StateStore } from './state.mjs';
import { createModelProvider } from './models.mjs';
import { validatePersona } from './persona.mjs';
import { WriteJournal, WriteService, writeJournalView } from './writes.mjs';

/**
 * Create a companion. Without `stateDir` everything stays in-process.
 * With `stateDir`, memory/diary/mood/share-desire, the write journal, the
 * circuit breakers, and discovery seen-history persist to
 * `<stateDir>/state.json` (auto-saved on every mutation), YouTube/X quota
 * ledgers move to the cross-process `<stateDir>/quota.json`, and an
 * `onWake` callback additionally creates a SchedulerHost (not started until
 * the host calls `scheduler.start()`). Credentials are runtime-only and are
 * never written to the state directory. Platform writes are on by default
 * (`write.enabled: true`, mode `pending`) with a disclosure obligation and
 * one-click disable supplied by `write-policy.mjs`; a host may still switch
 * them off explicitly (`readOnly: true` / `allowWrite: false` /
 * `write.enabled: false`), and the three spellings must agree.
 */
export function createUniversalCompanion({
  config: configOverrides = {},
  credentials = {},
  fetchImpl = globalThis.fetch,
  now = () => new Date(),
  stateDir = null,
  onWake = null,
  onSchedulerError = null,
  onXRefreshToken = null,
  beforeWriteDispatch = null,
  schedulerTimers = {},
  random = Math.random,
  persona: personaInput = null,
  discoverySources = [],
  dnsLookup = null,
} = {}) {
  if (!credentials || typeof credentials !== 'object' || Array.isArray(credentials)) {
    throw new TypeError('credentials must be an object');
  }
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch implementation is required');
  if (typeof now !== 'function') throw new TypeError('now must be a function');
  if (onWake !== null && typeof onWake !== 'function') throw new TypeError('onWake must be a function');
  if (onXRefreshToken !== null && typeof onXRefreshToken !== 'function') {
    throw new TypeError('onXRefreshToken must be a function');
  }
  if (beforeWriteDispatch !== null && typeof beforeWriteDispatch !== 'function') {
    throw new TypeError('beforeWriteDispatch must be a function');
  }
  if (dnsLookup !== null && typeof dnsLookup !== 'function') {
    throw new TypeError('dnsLookup must be a function');
  }
  const config = mergeConfig(configOverrides);
  const safetyGate = new SafetyGate({ allowWrite: config.allowWrite });
  const persona = personaInput === null ? null
    : validatePersona(personaInput, { safetyGate });
  const circuitBreakers = createCircuitBreakers({
    config, now: () => now().getTime(), onChange: () => saveState(),
  });

  const stateStore = stateDir === null ? null : new StateStore({ directory: stateDir, now });
  const quotaStore = stateDir === null ? null : new FileQuotaStore({ directory: stateDir, now });

  let restoring = false;
  const memory = new MemoryStore({ safetyGate, now, onChange: () => saveState() });
  const diary = new DiaryBook({ safetyGate, now, onChange: () => saveState() });
  const schedule = new Schedule(config.schedule);
  const mood = new MoodState({ now: now().getTime(), onChange: () => saveState() });
  const shareDesire = new ShareDesire({ onChange: () => saveState() });
  const writeJournal = new WriteJournal({ safetyGate, now, onChange: () => saveState() });
  const discovery = new DiscoveryPipeline({
    sources: discoverySources,
    persona,
    minScore: config.discovery.minScore,
    shareDesire,
    mood,
    safetyGate,
    now,
    onChange: () => saveState(),
  });

  function snapshotState() {
    return {
      memory: memory.snapshot(),
      diary: diary.snapshot(),
      mood: mood.snapshot(),
      shareDesire: shareDesire.snapshot(),
      writes: writeJournal.snapshot(),
      circuitBreakers: Object.fromEntries(
        Object.entries(circuitBreakers).map(([platform, breaker]) => [platform, breaker.snapshot()])),
      discovery: discovery.snapshot(),
    };
  }

  function saveState() {
    if (!stateStore || restoring) return false;
    stateStore.save(snapshotState());
    return true;
  }

  if (stateStore) {
    const payload = stateStore.load();
    if (payload !== null) {
      restoring = true;
      try {
        memory.restore(payload.memory);
        diary.restore(payload.diary);
        mood.restore(payload.mood);
        shareDesire.restore(payload.shareDesire);
        // Fields added in 0.2.0: state files written by 0.1.0 lack them
        // and restore to empty journal / closed breakers / no seen history.
        if (payload.writes !== undefined) writeJournal.restore(payload.writes);
        if (payload.circuitBreakers !== undefined) {
          if (!payload.circuitBreakers || typeof payload.circuitBreakers !== 'object'
              || Array.isArray(payload.circuitBreakers)) {
            throw new TypeError('circuitBreakers state must be an object');
          }
          for (const [platform, breaker] of Object.entries(circuitBreakers)) {
            if (payload.circuitBreakers[platform] !== undefined) {
              breaker.restore(payload.circuitBreakers[platform]);
            }
          }
        }
        if (payload.discovery !== undefined) discovery.restore(payload.discovery);
      } finally {
        restoring = false;
      }
    }
  }

  const youtube = config.youtube.enabled
    ? new YouTubeAdapter({
      apiKey: credentials.youtubeApiKey ?? null, fetchImpl, config, safetyGate, now, quotaStore,
      accessToken: credentials.youtubeAccessToken ?? null,
      clientId: credentials.youtubeClientId ?? null,
      clientSecret: credentials.youtubeClientSecret ?? null,
      refreshToken: credentials.youtubeRefreshToken ?? null,
      circuitBreaker: circuitBreakers.youtube,
      writeGuard: beforeWriteDispatch,
    })
    : null;
  const x = config.x.enabled
    ? new XAdapter({
      bearerToken: credentials.xBearerToken ?? null, fetchImpl, config, safetyGate, now, quotaStore,
      clientId: credentials.xClientId ?? null,
      clientSecret: credentials.xClientSecret ?? null,
      refreshToken: credentials.xRefreshToken ?? null,
      onRefreshToken: onXRefreshToken,
      circuitBreaker: circuitBreakers.x,
      writeGuard: beforeWriteDispatch,
    })
    : null;
  const metaEnabled = config.meta.facebookPage || config.meta.instagramProfessional || config.meta.threads;
  const meta = metaEnabled
    ? new MetaAdapter({
      accessToken: credentials.metaAccessToken ?? null, fetchImpl, config, safetyGate,
      facebookPageToken: credentials.metaFacebookPageToken ?? null,
      instagramAccessToken: credentials.metaInstagramAccessToken ?? null,
      threadsAccessToken: credentials.metaThreadsAccessToken ?? null,
      circuitBreaker: circuitBreakers.meta, dnsLookup,
      writeGuard: beforeWriteDispatch,
    })
    : null;
  const model = config.model.provider
    ? createModelProvider({
      apiKey: credentials.modelApiKey,
      fetchImpl,
      config,
      safetyGate,
    })
    : null;

  // Timer injection may set setTimer/clearTimer/pollMs only; the schedule,
  // callback, clock, and random source always come from the factory.
  const { setTimer, clearTimer, pollMs } = schedulerTimers ?? {};
  const scheduler = onWake === null ? null : new SchedulerHost({
    schedule,
    onWake,
    onError: onSchedulerError,
    now,
    random,
    ...(setTimer ? { setTimer } : {}),
    ...(clearTimer ? { clearTimer } : {}),
    ...(pollMs ? { pollMs } : {}),
  });

  const writes = new WriteService({
    config,
    safetyGate,
    adapters: { youtube, x, meta },
    circuitBreakers,
    journal: writeJournal,
    now,
    dnsLookup,
    beforeDispatch: beforeWriteDispatch,
  });

  return Object.freeze({
    config,
    safetyGate,
    persona,
    memory,
    diary,
    schedule,
    mood,
    shareDesire,
    writes,
    // Read-only inspection view; write semantics go through `writes`.
    writeJournal: writeJournalView(writeJournal),
    circuitBreakers,
    discovery,
    youtube,
    x,
    meta,
    model,
    stateStore,
    quotaStore,
    scheduler,
    saveState,
    // The factory's own gate and share-desire state always win; caller
    // options cannot substitute a write-enabled gate or a fresh cooldown.
    prepareOutboundShare: (options = {}) => {
      if (!options || typeof options !== 'object' || Array.isArray(options)) {
        throw new TypeError('options must be an object');
      }
      return prepareOutboundShare({ ...options, safetyGate, shareDesire });
    },
  });
}
