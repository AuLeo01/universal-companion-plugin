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
