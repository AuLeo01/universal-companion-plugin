// fetchJsonWithMethod is intentionally not exported: the public transport
// helper is the GET-only fetchJson, so package consumers cannot write
// through the allowlist except through the opt-in platform adapters and
// the WriteService built on them.
export {
  ALLOWED_HOSTS, assertAllowedUrl, assertPublicHostname, assertPublicImageUrl,
  fetchJson, isPrivateOrLoopbackHostname, isPublicIpAddress, TransportError,
} from './allowlist.mjs';
export * from './core.mjs';
export * from './adapters.mjs';
export * from './models.mjs';
export * from './config.mjs';
export * from './factory.mjs';
export * from './circuit.mjs';
export * from './persona.mjs';
export * from './discovery.mjs';
export * from './writes.mjs';
export * from './write-policy.mjs';
export * from './life.mjs';
export * from './wellbeing.mjs';
// Host-facing modules (the local host, host persona validation, and the two
// ask-for-a-treat scenes) are intentionally not re-exported here. The core
// factory uses the core-dependable state module (./state.mjs) internally for
// optional persistence; hosts load host APIs from ./src/host-entry.mjs.
