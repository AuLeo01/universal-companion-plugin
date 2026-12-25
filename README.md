# Universal Companion Plugin

Read-only-first universal companion plugin core for Taiwan and other regions where
YouTube, X, and Meta official APIs are available.

This MVP provides a small, testable core and official-API adapter interfaces. It
does not post, send messages, scrape websites, use browser cookies, or include
telemetry.

## Included

- Schedule windows with skip chance
- Source-backed memory
- Separate public and private diaries
- Mood decay and share-desire threshold/cooldown
- Safety gate: reads allowed, writes disabled by default
- YouTube Data API read adapter
- X API read adapter, disabled by default with a daily USD budget and
  API-verified owned-read identity
- Meta read adapter for Facebook Pages, Instagram Business/Creator accounts, and Threads
- Model provider abstraction for OpenAI, Anthropic, Gemini, and a local
  OpenAI-compatible endpoint
- Exact-host connection allowlist with userinfo/non-standard-port rejection;
  the public `fetchJson` helper is GET-only with a strict options whitelist
  (no headers, body, or localhost access)
- Deeply frozen config snapshots, so later mutation cannot widen limits
- Process-wide quota ledgers shared per credential across adapter instances
- Network timeout and response-size limits
- Factory wiring that forces config and the safety gate through adapters,
  memory, diaries, model calls, and outbound sharing
- Zero runtime dependencies

## Boundaries

- YouTube captions for videos the user cannot edit are not downloaded.
- X remains disabled until explicitly enabled with a positive daily budget.
  Owned-read pricing and `ownedReadsOnly` enforcement trust only the identity
  returned by `verifyOwnIdentity()` (the official `users/me` endpoint), never
  the self-asserted `config.x.ownUserId`; unverified reads are priced
  conservatively or blocked when `ownedReadsOnly` is true. Reservations settle
  on their own UTC day, and dispatched requests count against the budget even
  when they fail or time out.
- Quota ledgers are shared within one process per credential. A host running
  several processes must still enforce platform quotas centrally.
- Model provider, model, base URL, and custom-local-endpoint authorization
  come only from `config.model`; direct override arguments are rejected, and
  cloud base paths must match the provider preset exactly.
- Meta personal Facebook timelines and personal Instagram accounts are unsupported.
- Credentials are supplied by the host process at runtime and must never be
  committed to this repository.
- The core is intended to run on a computer or self-hosted machine; a phone is
  a remote-control surface, not the long-running background host.
- Memory and diaries are in-process implementations in this MVP. Persistence,
  a scheduler host, plugin-host integration, and a persona system are not yet
  implemented; this repository is a reviewed core, not an installable plugin
  for a specific host.

## Development

```sh
npm test
npm run check
```

Node.js 22.13 or newer is required. There are no runtime dependencies to install.

## Foundation document

The 2235 Civilization Charter is included as a future porting foundation in
[`docs/foundation/2235-civilization-charter.md`](docs/foundation/2235-civilization-charter.md).
It is visible to readers of this repository, but it does **not** currently govern this
plugin, grant authorization, or replace the current plugin rules.

Current rules are in
[`docs/governance/current-plugin-rules.md`](docs/governance/current-plugin-rules.md).
Future adoption requirements are in
[`docs/governance/future-adoption.md`](docs/governance/future-adoption.md).

## License

Code is licensed under the MIT License. The charter text is licensed under
CC BY 4.0. See `LICENSE` and `NOTICE.md`.
