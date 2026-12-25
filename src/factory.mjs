import { MetaAdapter, XAdapter, YouTubeAdapter } from './adapters.mjs';
import { mergeConfig } from './config.mjs';
import { DiaryBook, MemoryStore, MoodState, SafetyGate, Schedule, ShareDesire, prepareOutboundShare } from './core.mjs';
import { createModelProvider } from './models.mjs';

export function createUniversalCompanion({
  config: configOverrides = {},
  credentials = {},
  fetchImpl = globalThis.fetch,
  now = () => new Date(),
} = {}) {
  if (!credentials || typeof credentials !== 'object' || Array.isArray(credentials)) {
    throw new TypeError('credentials must be an object');
  }
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch implementation is required');
  if (typeof now !== 'function') throw new TypeError('now must be a function');
  const config = mergeConfig(configOverrides);
  const safetyGate = new SafetyGate({ allowWrite: config.allowWrite });
  const memory = new MemoryStore({ safetyGate, now });
  const diary = new DiaryBook({ safetyGate, now });
  const schedule = new Schedule(config.schedule);
  const mood = new MoodState();
  const shareDesire = new ShareDesire();

  const youtube = config.youtube.enabled
    ? new YouTubeAdapter({ apiKey: credentials.youtubeApiKey, fetchImpl, config, safetyGate, now })
    : null;
  const x = config.x.enabled
    ? new XAdapter({ bearerToken: credentials.xBearerToken, fetchImpl, config, safetyGate, now })
    : null;
  const metaEnabled = config.meta.facebookPage || config.meta.instagramProfessional || config.meta.threads;
  const meta = metaEnabled
    ? new MetaAdapter({ accessToken: credentials.metaAccessToken, fetchImpl, config, safetyGate })
    : null;
  const model = config.model.provider
    ? createModelProvider({
      apiKey: credentials.modelApiKey ?? null,
      fetchImpl,
      config,
      safetyGate,
    })
    : null;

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
