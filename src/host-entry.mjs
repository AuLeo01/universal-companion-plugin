// Host-layer entry. Host processes load the bundled local host, host state
// helpers, host persona validation, and ask-for-a-treat scenes from here.
// The core entry (`src/index.mjs`) intentionally exports core logic only.

export * from './host.mjs';
export * from './local-host.mjs';
export * from './local-host-ui.mjs';
export * from './host/persona.mjs';
export * from './host/requests.mjs';
