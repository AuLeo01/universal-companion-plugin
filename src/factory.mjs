import { MetaAdapter, XAdapter, YouTubeAdapter } from './adapters.mjs';
import { mergeConfig } from './config.mjs';
import { DiaryBook, MemoryStore, MoodState, SafetyGate, Schedule, ShareDesire, prepareOutboundShare } from './core.mjs';
import { FileQuotaStore, SchedulerHost, StateStore } from './host.mjs';
import { createModelProvider } from './models.mjs';

/**
 * Create a companion. Without `stateDir` everything stays in-process, as in
 * the original MVP. With `stateDir`, memory/diary/mood/share-desire persist
 * to `<stateDir>/state.json` (auto-saved on every mutation), YouTube/X quota
 * ledgers move to the cross-process `<stateDir>/quota.json`, and an
 * `onWake` callback additionally creates a SchedulerHost (not started until
 * the host calls `scheduler.start()`). Credentials are runtime-only and are
 * never written to the state directory.
 */
export function createUniversalCompanion({
  config: configOverrides = {},
  credentials = {},
  fetchImpl = globalThis.fetch,
  now = () => new Date(),
  stateDir = null,
  onWake = null,
  onSchedulerError = null,
  schedulerTimers = {},
  random = Math.random,
} = {}) {
  if (!credentials || typeof credentials !== 'object' || Array.isArray(credentials)) {
    throw new TypeError('credentials must be an object');
  }
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch implementation is required');
  if (typeof now !== 'function') throw new TypeError('now must be a function');
  if (onWake !== null && typeof onWake !== 'function') throw new TypeError('onWake must be a function');
  const config = mergeConfig(configOverrides);
  const safetyGate = new SafetyGate({ allowWrite: config.allowWrite });

  const stateStore = stateDir === null ? null : new StateStore({ directory: stateDir, now });
  const quotaStore = stateDir === null ? null : new FileQuotaStore({ directory: stateDir, now });

  let restoring = false;
  const memory = new MemoryStore({ safetyGate, now, onChange: () => saveState() });
  const diary = new DiaryBook({ safetyGate, now, onChange: () => saveState() });
  const schedule = new Schedule(config.schedule);
  const mood = new MoodState({ now: now().getTime(), onChange: () => saveState() });
  const shareDesire = new ShareDesire({ onChange: () => saveState() });

  function snapshotState() {
    return {
      memory: memory.snapshot(),
      diary: diary.snapshot(),
      mood: mood.snapshot(),
      shareDesire: shareDesire.snapshot(),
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
      } finally {
        restoring = false;
      }
    }
  }

  const youtube = config.youtube.enabled
    ? new YouTubeAdapter({
      apiKey: credentials.youtubeApiKey, fetchImpl, config, safetyGate, now, quotaStore,
    })
    : null;
  const x = config.x.enabled
    ? new XAdapter({
      bearerToken: credentials.xBearerToken, fetchImpl, config, safetyGate, now, quotaStore,
    })
    : null;
  const metaEnabled = config.meta.facebookPage || config.meta.instagramProfessional || config.meta.threads;
  const meta = metaEnabled
    ? new MetaAdapter({ accessToken: credentials.metaAccessToken, fetchImpl, config, safetyGate })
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

  return Object.freeze({
    config,
    safetyGate,
    memory,
    diary,
    schedule,
    mood,
    shareDesire,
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
