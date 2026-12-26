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
- **Image URLs are resolved and checked before use.** `assertPublicImageUrl`
  accepts only `https://`, rejects userinfo, non-standard ports, fragments,
  and any hostname that resolves to a non-public address. DNS lookups must
  return only public addresses; private, loopback, link-local, CGNAT,
  multicast, documentation, benchmark, and reserved ranges are refused.
  Embedded IPv4 forms are parsed as full IPv6, including IPv4-mapped,
  IPv4-compatible (`::7f00:1`), IPv4-translated (`::ffff:0:0/96`), NAT64
  (`64:ff9b::/96`), 6to4 (`2002::/16`), Teredo (`2001:0000::/32`), ULA,
  site-local, and link-local forms. The check runs again before dispatch
  (`MetaAdapter` image fetch and `WriteService` submit/confirm), and a
  failed re-check refuses the write as `failed` instead of dispatching
  (this adds the `pending -> failed` journal transition).
- **Local host is loopback-only.** `scripts/local-host.mjs` binds
  `127.0.0.1` only, validates the `Host` header and remote address, and
  requires a per-run token header plus a matching local `Origin` for every
  `/api/*` call. The page is self-contained (no external scripts, styles,
  or images) with a restrictive Content-Security-Policy and no-store
  caching. API keys stay in memory and in the local `.env` (`0600`), never
  in state files or logs; the session token is never written to disk.
  Posting and platform reads are disabled in this host.
- **Secret scan is local-only.** `scripts/secret-scan.mjs` runs as part of
  `scripts/check.mjs`, reads only files in the local working tree (via
  `git ls-files`, with a directory walk fallback), never uploads or sends
  repository contents anywhere, and reports only file/line/type — never
  the matched value. It is a backstop, not a guarantee.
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
