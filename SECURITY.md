# Security policy

- Never commit credentials, tokens, cookies, or private account data.
- Report suspected credential exposure privately to the repository maintainer
  and rotate the credential immediately.
- Network access is restricted by an exact-host allowlist. The public
  `fetchJson` helper is GET-only; the write-capable transport is internal
  to the adapters and enforces the same allowlist, userinfo/non-standard
  port rejection, header whitelist, body-size limits, and timeouts.
- Config is snapshotted and deeply frozen before use, and quota ledgers are
  shared process-wide per credential.
- With a host state directory, state and quota files are written atomically
  with `0700`/`0600` permissions and SHA-256 checksums; corrupt files are
  refused, never silently overwritten; recovery is explicit quarantine
  (`StateStore.quarantine()` / `FileQuotaStore.quarantine()`). Quota ledgers store only SHA-256
  credential fingerprints. See `docs/host/state-contract.md`.
- X owned-read pricing and likes trust only the API-verified token identity.
- The safety gate's secret detection is heuristic: it blocks common
  credential formats and assignments, but cannot guarantee catching every
  possible encoding or natural-language form. Treat it as a backstop, not
  as permission to paste credentials into memory, diary, persona, or
  outbound text. Every outbound write text passes the gate before a
  journal record exists.
- Cloud model base URLs must use the exact provider preset path
  (for example `https://api.openai.com/v1`, without a trailing slash).
- **Image URLs are canonicalized and checked before use.**
  `canonicalPublicImageUrl` requires `https://` and rejects backslashes,
  control or whitespace characters, percent-encoded authority, userinfo,
  non-standard ports, fragments, and non-public hostnames; `assertPublicImageUrl`
  applies this canonical check plus DNS. DNS lookups must return only public
  addresses; private, loopback, link-local, CGNAT, multicast, documentation,
  benchmark, and reserved ranges are refused (including `192.31.196.0/24`,
  `192.52.193.0/24`, `192.88.99.0/24`, `192.175.48.0/24`, and the entire
  non-globally-reachable `2001::/23` special-purpose block; public addresses
  such as `2001:4860:4860::8888` remain allowed). Trailing-dot
  hostnames are normalized and leading-zero or non-canonical IPv4 literals
  are rejected. Embedded IPv4 forms are parsed as full IPv6, including
  IPv4-mapped, IPv4-compatible (`::7f00:1`), IPv4-translated (`::ffff:0:0/96`),
  NAT64 (`64:ff9b::/96`), 6to4 (`2002::/16`), Teredo (`2001:0000::/32`,
  inside `2001::/23`), ULA, site-local, and link-local forms. The canonical URL is what is sent to
  the platform and stored in the journal. The check runs again before
  dispatch (`MetaAdapter` image fetch and `WriteService` submit/confirm), and
  a failed re-check refuses the write as `failed` instead of dispatching
  (this adds the `pending -> failed` journal transition). `WriteService.preview()`
  is synchronous and reports `dnsChecked: false`; DNS runs at submit/confirm.
  **Residual risk:** platforms fetch the image URL later, so DNS rebinding
  and HTTP redirects cannot be pinned locally. This is best-effort validation
  of the initial URL, not a complete SSRF defense.
- **Local host is loopback-only.** `scripts/local-host.mjs` binds
  `127.0.0.1` only, validates the `Host` header and remote address, and
  requires a per-run token header plus a matching local `Origin` for every
  `/api/*` call. The page is self-contained (no external scripts, styles,
  or images) with a per-response Content-Security-Policy nonce (no
  `unsafe-inline`; inline styles moved to CSS classes) and no-store caching;
  the token is embedded via escaped script JSON (`<`, `>`, `&`, U+2028,
  U+2029). Local endpoint URLs must be loopback and are canonicalized;
  backslashes, whitespace, control characters, userinfo, query strings, and
  fragments are rejected. API keys stay in memory and in the local `.env`
  (`0600`), never in state files or logs, and a newly entered key is written
  to `.env` only after the model configuration builds successfully; the
  session token is never written to disk. Sleeping chat does not call the
  model and `autoWakeOnChat` defaults to false; an explicit wake/reconnect
  or a saved model-setting change probes once. Ask-for-a-treat lines and
  `persona.host.sleepFarewell` reject links, common bare-domain patterns (a
  broad common IANA ccTLD/gTLD list, not a full IANA list, including domains
  followed by Chinese text or punctuation, bracket/underscore/hyphen/dash
  obfuscations such as `example[.]com`, `example_.com`, `example.-com`, or
  `example\u2014.com`, and spaced spellings such as `example . com` or
  `example. com`; ordinary capitalized English sentence periods such as
  `Hello. World` remain allowed, while a lowercase TLD after a period and
  whitespace (for example `hello. world`) is treated as domain-like and
  rejected), and payment/subscription word forms
  (including inflections such as `subscriptions`, `subscribers`, `patrons`,
  `donors`, `sponsoring`, `sponsorships`, `billings`, `paypals`, `venmos`,
  `kofis`, and `cashapps`) after NFKD compatibility normalization,
  removal of combining marks,
  zero-width/format characters (including U+00AD soft hyphen and U+180E
  Mongolian vowel separator), and Hangul fillers (U+115F, U+1160, U+3164,
  U+FFA0), normalization of ideographic full stops (U+3002/U+FF61) for link
  checks, and collapsing punctuation/letter separators or spaces inside
  English terms (for example `付-費`, `訂·閱`, `s-u-b-s-c-r-i-b-e`,
  `s\u0301ubscribe`, `pay pal`, `sub scribe`, or `example。com/pay`).
  This filter is normalization-based, not a homoglyph skeleton: mixed-script
  lookalikes such as U+0430 (Cyrillic a), U+0455 (Cyrillic dze) for `s`, or
  U+03B1 (Greek alpha) for `a` in payment terms remain a known limitation
  and are not normalized or blocked. Posting and platform reads are disabled
  in this host.
- **Core/host layer split.** The core entry (`src/index.mjs`) exports core
  logic only, and its recursive import graph excludes `src/host.mjs`, the
  local host modules, host persona validation, the ask-for-a-treat module,
  and `node:http`/`node:https`/`node:http2`. `StateStore`, `FileQuotaStore`,
  and `SchedulerHost` are implemented in the core-dependable `src/state.mjs`
  because the core factory uses them for optional `stateDir` persistence
  (the core uses Node filesystem APIs through that module); `src/host.mjs`
  is only a compatibility re-export. Host APIs — the local host, host
  persona validation, and ask-for-a-treat scenes — load from
  `src/host-entry.mjs`. Core persona validation (`src/persona.mjs`) validates
  the persona body only and accepts/ignores the optional `host` block; the
  host layer (`src/host/persona.mjs`) validates `persona.host`, including the
  SafetyGate secret check and the payment/subscription/link filter for custom
  request lines and `sleepFarewell`. The ask-for-a-treat module
  (`src/host/requests.mjs`) is pure logic with no `node:http`, `node:fs`, or
  `node:os` dependency, so another host can reuse it; the local web host
  (`src/local-host.mjs`, `src/local-host-ui.mjs`) uses Node HTTP, and the
  core-dependable state module uses Node filesystem APIs. Host presentation
  state (sleep, request records) stays in the host; future life-loop memory
  of interactions, sleep, or refusals should be reported to the core as facts
  rather than changing core behavior from the request module. State file
  formats are unchanged.
- **Secret scan is local-only.** `scripts/secret-scan.mjs` runs as part of
  `scripts/check.mjs`, reads only files in the local working tree (via
  `git ls-files`, with a directory walk fallback), never uploads or sends
  repository contents anywhere, and reports only file/line/type — never
  the matched value. It covers private keys, OpenAI/Anthropic/Google/GitHub
  (including `github_pat_`)/Slack/AWS tokens, JWTs, AWS secret access key
  assignments, sensitive assignments, environment assignments, and URL
  credentials; placeholder matching is limited to exact fixture values,
  fixed low-entropy placeholder labels from a closed word list, or
  low-entropy values — never broad substrings or arbitrary alphanumeric label
  segments — so high-entropy keys containing words such as `example` or
  `dummy`, or hidden in `test-...-token`/`api-...-key` style labels, are
  still reported. It is a backstop, not a guarantee.
- **Writes are opt-in.** The default companion is read-only. Enabling
  writes (`config.write.enabled`) is the host's explicit authorization;
  `pending` mode holds drafts for host confirmation, `auto` mode
  dispatches on submit and the host is responsible for what is posted.
  There is no per-action approval wall after opt-in, by design.
- **Unknown outcomes are never auto-retried.** A write whose result is
  uncertain (timeout, network error, 5xx, crash mid-dispatch) is
  journaled as `unknown`; re-sending could duplicate a post the
  platform accepted. Only the host resolves unknown records, after
  read-back verification or manual checks.
- **Risk circuit breakers** back off per platform on repeated
  429/403/5xx: reads are refused and auto writes held as pending during
  cooldown, then a single half-open probe decides recovery. Breaker
  state persists across restarts; the host may reset explicitly.
- Write costs are estimates, not measured billing: X writes reserve
  against the daily USD budget at `config.x.writeCostsUsd`, YouTube
  writes charge the quota ledger at official quota-table estimates.
  Real-credential behavior has not been measured yet (mock-verified
  only); start real accounts in `pending` mode with small budgets.
- Dependencies must be reviewed before addition; the plugin has zero
  runtime dependencies.
