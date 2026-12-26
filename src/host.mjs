// Compatibility re-export for hosts that imported state helpers from
// `./host.mjs`. The implementation lives in `./state.mjs`, which the core
// factory can depend on directly; the core entry's recursive import graph
// therefore does not include this host-layer compatibility module.
export * from './state.mjs';
