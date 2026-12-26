# Changelog

## Unreleased

- Installer guide plain-language pass and local read-only demo host
  (review/installer); CI re-run to confirm macOS after a runner-capacity
  cancellation.
- **Bundled local host (`scripts/local-host.mjs`, `src/local-host.mjs`):**
  loopback-only web settings/chat page, private local channel, reads `.env`
  and `persona.local.json`, persists host state separately from core state
  and resumes after restart. Supports local OpenAI-compatible models
  (no subscription or key needed) and cloud providers with free tiers
  (no card collection, no auto-charge). Restrained proactive messages based
  on the persona's active windows and share desire.
- **Graceful sleep and wake:** on quota exhaustion or an unreachable model,
  the companion says a hardcoded (persona-overridable) goodbye, default
  `我餓到無法動了，去睡覺囉`, stops calling the model, does not pretend to
  reply, keeps memory/diary, and greets the user again after a successful
  probe or model switch. Posting stays disabled in the local host.
- **Two ask-for-a-treat scenes (`src/requests.mjs`):** sleep-time and
  daily-chat scenes each trigger with probability 0.001, use separate
  hardcoded line pools and separate trigger/cooldown records, can be
  disabled independently, never include payment/subscription links, and
  cool down for seven days only for the scene that was refused or ignored.
  Persona `host.sleepFarewell`, `host.sleepRequestLines`, and
  `host.dailyRequestLines` allow customization.
- **Security fixes (authorized `src/` changes):** image URLs are resolved
  via DNS and must map only to public addresses (`assertPublicImageUrl`);
  embedded IPv6 forms such as `::7f00:1`, IPv4-mapped/translated, NAT64,
  6to4, Teredo, ULA, link-local, and reserved ranges are blocked; the check
  repeats before dispatch in `MetaAdapter` and `WriteService`, and a failed
  re-check marks the write `failed` (new `pending -> failed` journal
  transition) without entering `dispatching`.
- **Local-only secret scan (`scripts/secret-scan.mjs`):** runs in
  `scripts/check.mjs`, reads only local files, never uploads contents,
  reports file/line/type without values, and exits non-zero on findings.
- Docs updated (README, beginner guide, state contract, persona template
  and docs, SECURITY); new tests cover requests, local host, and security.
- Still unverified: Windows/macOS native double-click and Gatekeeper,
  macOS CI for this branch at first (run 51979383362 on 2c10fd4 passed on Ubuntu, Windows, and macOS), real platform
  credentials/writes, and real browser screenshots.

## 0.2.0 — public release

The companion grows from a read-only core into the full companion loop:
discover, decide, and — only under explicit host opt-in — post, reply,
comment, and like through official platform APIs.

### Added

- **Opt-in platform writes** (`config.write.enabled`, mode `pending` or
  `auto`). Default remains read-only. Once the host opts in there is no
  per-action approval wall: `pending` holds each draft for host
  confirmation, `auto` dispatches on submit.
  - X: post, reply, like. Writes reserve against the existing daily USD
    budget at estimated per-write costs (`config.x.writeCostsUsd`).
    X stays disabled by default and still requires a positive budget;
    likes require the API-verified identity.
  - Meta: Facebook Page post, Instagram Business/Creator post
    (container + publish, image required), Threads text post
    (container + publish). Personal accounts remain unsupported.
  - YouTube: comment, comment reply, like, via OAuth access token,
    charged to the existing quota ledger at official quota-table
    estimates (50 units each; estimates, not measured).
- **Write journal** with `pending` / `dispatching` / `sent` / `failed` /
  `unknown` / `discarded` records, persisted in companion state when
  `stateDir` is set. Uncertain outcomes (timeout, network error, 5xx,
  unreadable response, crash mid-dispatch) become `unknown` and are
  never auto-retried; only the host resolves them. Dry-run previews and
  read-back verification (`verify`) are built in.
- **Controlled write transport**: POST/PUT/DELETE only inside the
  adapters, under the same exact-host allowlist, userinfo/non-standard
  port rejection, header whitelist, request-body size limit, timeout,
  and response-size limit as reads. The public `fetchJson` helper stays
  GET-only. Every outbound text passes the SafetyGate.
- **Persona templates** (`docs/persona/`): personality, schedule,
  speaking style, interests, boundaries; validated and deep-frozen by
  `validatePersona()` / `loadPersonaJson()`, all text SafetyGate-checked.
- **Discovery pipeline**: injected read-only sources → persona taste
  scoring (interest match, recency, popularity, mood) → dedupe (id and
  normalized title, across runs) → avoid-topic filter → share-desire
  threshold. Seen history persists in companion state.
- **Risk circuit breakers** per platform (YouTube / X / Meta): repeated
  429/403/5xx opens the breaker for a cooldown (Retry-After honored),
  then a single half-open probe decides recovery; the host may reset
  explicitly. While open, reads are refused and auto writes degrade to
  pending drafts. Breaker state persists across restarts.

### Changed

- Config: `readOnly` / `allowWrite` / `write.enabled` are one opt-in and
  must agree; new `write`, `circuitBreaker`, `discovery`, and
  `x.writeCostsUsd` sections. 0.1.0-shaped configs and state files still
  load (new fields default).
- SafetyGate: host write opt-in is the authorization; a caller-supplied
  approval object can no longer substitute for it.
- Governance rules updated for the public release
  (`docs/governance/current-plugin-rules.md`). The 2235 Civilization
  Charter remains a future foundation document and does not govern this
  plugin.

### Boundaries unchanged

- Official APIs only: no scraping, no browser-cookie or session reuse.
- Exact-host allowlist, deep-frozen config, credentials never on disk
  (quota ledgers keyed by SHA-256 fingerprints only), monotonic quota
  date guards, zero runtime dependencies, no telemetry.
- Real-credential behavior is **not yet measured**: all write paths are
  verified against mocks. Cost/quota figures are documented estimates.

## 0.1.0 — read-only MVP + host layer

- Schedule, source-backed memory, dual diaries, mood, share desire,
  SafetyGate; YouTube/X/Meta official-API read adapters with quota
  ledgers; model provider abstraction; exact-host allowlist with
  GET-only public transport; deep-frozen config.
- Host integration: atomic state persistence, cross-process quota
  ledgers with file locking, schedule host.
