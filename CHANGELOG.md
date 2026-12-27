# Changelog

## Unreleased

- **Review bare-domain spacing and separator follow-up (behavior unchanged):**
  - `src/host/requests.mjs` adds a whitespace-preserving `bareView` that
    removes `[ ] ( ) { } < > _ -` and U+2010–U+2015, restoring rejection of
    `example[.]com`, `example(.)com`, `example{.}com`, `example<.>com`,
    `example[.]com/pay`, `example_.com`, `example_.com/pay`, `example.-com`,
    `example.c-om`, `example.com-`, and `example\u2014.com`.
  - Adds `DOT_SPACED_BARE_DOMAIN_PATTERN` for a period followed by whitespace
    and a lowercase TLD (`example. com`, `example. com/pay`, `example。 com`,
    `example.\u3000com`, `example.\tcom`, `example.\ncom`,
    `example.\u00a0com`). Ordinary capitalized sentence periods (`Hello. World`,
    `Hello. World!`, `Good. News`, `Nice. Fun`, `Hello. Today`,
    `我學了 Hello. World`) remain allowed; a lowercase TLD after period+space
    (for example `hello. world`) is treated as domain-like and rejected.
  - Tests and docs updated; local Linux ARM64 sandbox verification passes
    133/133 tests. Commit `7d64260` was pushed to `review/installer`; CI run
    51999821836 passed all three jobs: Ubuntu and Windows succeeded on the
    first run, while macOS was initially cancelled before starting for runner
    capacity (not a test failure) and succeeded after re-running the failed
    job (2026-12-26T20:06:50Z–20:07:38Z), giving overall conclusion success.
- **Review sentence-period and word-form follow-up (behavior unchanged):**
  - `src/host/requests.mjs` separates explicit-link detection (a compact view)
    from bare-domain detection (a dot-normalized view that preserves ordinary
    whitespace) and adds a limited spaced-domain rule requiring whitespace
    before the dot. Normal English sentence periods (`Hello. World`,
    `Hello. World!`, `Good. News`, `Nice. Fun`, `Hello. Today`,
    `我學了 Hello. World`) are allowed again, while `example . com`,
    `example.com`, and `去 example.edu 看看` remain rejected.
  - Removed five non-IANA entries (`movies`, `sales`, `hotel`, `accounting`,
    `corp`) from the bare-domain TLD list; docs now call it a broad common
    IANA ccTLD/gTLD list, not a full IANA list.
  - Added English inflections `subscriber`/`subscribers`, `patron`/`patrons`,
    `donor`/`donors`, `sponsoring`, `sponsorships`, `billings`, `paypals`,
    `venmos`, `kofis`, and `cashapps`; tests cover them and confirm ordinary
    English `pay` in a normal sentence is still allowed.
  - Local Linux ARM64 sandbox verification passes 133/133 tests; this work
    was later included in the pushed `7d64260` commit (see above).
- **Review residual follow-up (Hangul fillers, common TLDs, word forms;
  behavior unchanged):**
  - `src/host/requests.mjs` removes Hangul fillers (U+115F, U+1160, U+3164,
    U+FFA0) before term matching; U+00AD soft hyphen and U+180E Mongolian
    vowel separator were already removed as format characters (`\p{Cf}`),
    and tests now cover them along with U+034F, U+2060, U+FEFF, and U+2800.
  - Bare-domain detection uses a broad common IANA ccTLD/gTLD list (including
    `edu`, `tv`, `be`, and `to`; the follow-up below removes five non-IANA
    entries), and English payment terms include inflected forms such as
    `subscriptions`, `subscribed`, `donations`, and `payments`. Docs state the
    list is broad but not a full IANA TLD list.
  - Mixed-script Unicode homoglyphs (for example Cyrillic U+0430, Cyrillic
    U+0455, or Greek U+03B1) remain a documented known limitation; no
    skeleton normalization is added.
- **Round-three residual fixes (N3, N5, N6; behavior unchanged):**
  - `src/allowlist.mjs` now blocks the entire IANA non-globally-reachable
    `2001::/23` block (instead of enumerating sub-ranges), while public
    `2001:4860:4860::8888` remains allowed; comments and tests updated.
  - `scripts/secret-scan.mjs` limits placeholder labels to a closed list of
    fixed low-entropy words plus exact fixture values; high-entropy values
    hidden in `test-...-token`, `api-...-key`, `client-...-secret`, or
    `your-...-token` labels are reported, while the repository scan stays
    clean.
  - `src/host/requests.mjs` normalizes with NFKD, removes combining marks
    (`\p{M}`), maps U+3002/U+FF61 ideographic full stops to `.` for link
    checks, catches common bare domains followed by Chinese text or punctuation,
    and collapses separators or spaces inside English payment terms
    (`s\u0301ubscribe`, `付\u0301費`, `pay pal`, `sub scribe`,
    `example。com/pay`). `sleepFarewell` uses the same filter, and default
    and ordinary affectionate lines remain allowed.
  - Docs corrected: fail-closed fresh install stops before creating the
    install folder and explains only on screen/console (no
    `INSTALL-RESULT.txt`); successful installs record the result file.
    `SECURITY.md`, persona docs, README, and the beginner guide match the
    new behavior.
- **Round-three review fixes (N1–N6, behavior unchanged):**
  - The core entry's recursive import graph no longer includes
    `src/host.mjs`: `StateStore`, `FileQuotaStore`, and `SchedulerHost` now
    live in the core-dependable `src/state.mjs` (used by the factory for
    optional `stateDir` persistence), while `src/host.mjs` remains only a
    compatibility re-export. `test/layering.test.mjs` recursively resolves
    imports and asserts the core graph excludes host modules and
    `node:http`/`node:https`/`node:http2`.
  - Fresh install is fail-closed when no official branch tree matches the
    installer package: `scripts/first-run.mjs` stops without downloading
    `main`, before creating the install folder, and explains why only in
    the console/screen (no `INSTALL-RESULT.txt` is written on this path).
  - `src/allowlist.mjs` blocks additional IANA special-purpose IPv6 ranges
    (the entire `2001::/23` block, plus SRv6, Dummy IPv6 prefix, and related
    ranges) and rejects every non-canonical IP-like host literal (short
    dotted forms, bare integer, hex) before DNS lookup.
  - `scripts/secret-scan.mjs` limits placeholder skipping to exact fixture
    values, fixed low-entropy placeholder labels from a closed word list,
    and low-entropy values, so high-entropy keys containing `example`,
    `dummy`, `fake`, `sample`, or `xxxx`, or hidden in `test-...-token`
    style labels, are reported.
  - `src/host/requests.mjs` normalizes NFKD, removes combining marks and
    zero-width characters, normalizes ideographic full stops for link
    checks, handles punctuation/separator or word-space obfuscation
    including separated English letters, and applies the same filter to
    `persona.host.sleepFarewell`.
- **Core/host layer split (behavior unchanged):** the core entry
  (`src/index.mjs`) no longer exports host modules (`host.mjs`,
  `requests.mjs`, `local-host.mjs`); host code loads from the new host entry
  (`src/host-entry.mjs`, package export `./host`). Core persona validation
  (`src/persona.mjs`) validates the persona body only and accepts/ignores the
  optional `host` block; host-layer validation lives in
  `src/host/persona.mjs` (`validatePersonaHost`, `validateHostPersona`) and
  keeps the secret check and payment/subscription/link filter. The
  ask-for-a-treat module moved from `src/requests.mjs` to
  `src/host/requests.mjs` and is pure logic with no `node:http`, `node:fs`, or
  `node:os` dependency. The state implementation used by the core lives in
  `src/state.mjs` (it uses Node filesystem APIs for optional persistence),
  while the local web host also uses Node HTTP. The
  core exposes state facts such as `classifyModelFailure()` and
  share-desire interaction updates instead of deciding request behavior.
  `scripts/first-run.mjs` lists the new host-layer files; layering regression
  tests cover the split. State file formats and all request behavior
  (0.001 probability, pools, 7-day cooldown, per-scene toggles, quota-only
  sleep scene, custom-line filtering) are unchanged.
- **Installer guide plain-language pass and fresh-install source matching:**
  the beginner guide explains terms and labels mockups; `scripts/first-run.mjs`
  computes the installer package's Git tree and installs the official branch
  head whose tree matches it; if no branch matches, it stops without
  downloading `main` and explains the reason in the console only (no
  `INSTALL-RESULT.txt` on that path), so a fresh double-click install from
  `review/installer` gets that branch's local-host files. Successful installs
  write `INSTALL-RESULT.txt`, which records the source branch, package tree,
  and whether it matched. A fresh-install end-to-end test uses a local mock
  GitHub API; real Windows/macOS double-click flows remain unverified.
- **Bundled local host (`scripts/local-host.mjs`, `src/local-host.mjs`):**
  loopback-only web settings/chat page, private local channel, reads `.env`
  and `persona.local.json`, persists host state separately from core state
  and resumes after restart. Supports local OpenAI-compatible models
  (no subscription or key needed) and cloud providers with free tiers
  (no card collection, no auto-charge). Restrained proactive messages based
  on the persona's active windows and share desire; proactive ticks are
  single-flight and recheck sleep, time window, and cooldown after awaits.
- **Graceful sleep and wake:** on quota exhaustion or an unreachable model,
  the companion says a hardcoded (persona-overridable) goodbye, default
  `我餓到無法動了，去睡覺囉`, stops calling the model, does not pretend to
  reply, and keeps memory/diary. Sleeping chat does not call the model or
  auto-wake (`autoWakeOnChat` defaults to false); an explicit wake/reconnect
  action or a saved model-setting change probes once and greets after
  success. Posting stays disabled in the local host.
- **Two ask-for-a-treat scenes (`src/host/requests.mjs`):** the sleep scene
  triggers with probability 0.001 only when the companion goes to sleep
  because the model quota is exhausted (not on connection failures); the
  daily scene triggers with probability 0.001 after a normal chat reply.
  Each uses a separate hardcoded line pool and separate trigger/cooldown
  records, can be disabled independently, never includes payment or
  subscription links, and cools down for seven days only for the scene that
  was refused or ignored. Persona `host.sleepFarewell`,
  `host.sleepRequestLines`, and `host.dailyRequestLines` allow customization;
  custom request lines with payment/subscription wording or links/URLs are
  rejected.
- **Security fixes (authorized `src/` changes):** image URLs are canonicalized
  (`canonicalPublicImageUrl`) to reject backslashes, control characters,
  percent-encoded authority, userinfo, non-standard ports, fragments, and
  non-public hosts; the canonical URL is sent and stored in the journal.
  DNS must map only to public addresses (`assertPublicImageUrl`); embedded
  IPv6 forms such as `::7f00:1`, IPv4-mapped/translated, NAT64, 6to4,
  Teredo, ULA, link-local, and reserved ranges are blocked, along with
  `192.31.196.0/24`, `192.52.193.0/24`, `192.88.99.0/24`, and
  `192.175.48.0/24`; trailing-dot hostnames are normalized and leading-zero
  or non-canonical IPv4 literals are rejected. The check repeats before
  dispatch in `MetaAdapter` and `WriteService`, and a failed re-check marks
  the write `failed` (new `pending -> failed` journal transition) without
  entering `dispatching`. `WriteService.preview()` is synchronous and
  reports `dnsChecked: false`; DNS runs at submit/confirm. The check is
  best-effort for the initial URL: DNS rebinding and HTTP redirects at
  platform fetch time cannot be pinned locally (documented in SECURITY.md).
- **Local-host hardening:** per-response CSP nonce (no `unsafe-inline`),
  escaped script JSON for the token and line separators, validated loopback
  base URL (rejects backslashes/whitespace/control characters/userinfo/query/
  hash), `.env` key written only after the model builds successfully, and
  single-flight proactive ticks.
- **Local-only secret scan (`scripts/secret-scan.mjs`):** runs in
  `scripts/check.mjs`, reads only local files, never uploads contents,
  reports file/line/type without values, and exits non-zero on findings.
  Added detection for `github_pat_` tokens, JWTs, and AWS secret access key
  assignments; placeholder matching is limited to exact fixture values,
  fixed low-entropy placeholder labels from a closed word list, or
  low-entropy values instead of matching a short substring or arbitrary
  alphanumeric label segments.
- **CI and docs:** CI run 51950895518 on `main` `639313d` passed Ubuntu,
  Windows, and macOS. On `review/installer`, run 51979383362 on `2c10fd4`
  also passed all three jobs. The branch HEAD `7d64260` was pushed to
  `review/installer`; run 51999821836 passed all three jobs: Ubuntu and
  Windows succeeded on the first run, while macOS was initially cancelled
  before starting due to runner capacity (not a test failure) and succeeded
  after re-running the failed job (2026-12-26T20:06:50Z–20:07:38Z), giving
  overall conclusion success. Earlier run 51979648605 on `0c05a59` failed
  overall because the macOS job was cancelled before starting for runner
  capacity (Ubuntu and Windows passed). Docs state exact per-commit status.
  This documentation-only update commit itself has not been run through CI.
  Local Linux ARM64 sandbox verification passed integrity, secret scan, and
  133/133 tests.
- Still unverified: Windows/macOS native double-click and Gatekeeper,
  three-platform CI for this documentation-only commit, real platform
  credentials/writes, real model connections, DNS rebinding/redirect residual
  risk, and real browser screenshots.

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
