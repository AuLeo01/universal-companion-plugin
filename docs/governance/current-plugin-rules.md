# Current plugin rules

These rules govern the public release (0.2.0+).

1. **Writes are on by default, clearly disclosed, and can be turned
   off with one click.** The companion reads through official APIs.
   Platform writes (posting, replying, commenting, liking) are enabled
   by default with mode `pending`; the three config spellings
   (`readOnly` / `allowWrite` / `write.enabled`) must agree, and a host
   may still switch them off explicitly. Every host must show the
   core's write disclosure at first-run, on the settings screen, and at
   the enable control, and must offer a one-click disable whose
   disabled state persists across restarts; re-enabling requires the
   disclosure to be acknowledged again. Without a platform credential
   nothing is written.
2. **Disclosure is the authorization; mode is the host's choice.**
   Once the disclosure is shown and acknowledged there is no
   per-action approval wall — posting is the main gameplay loop.
   `pending` mode holds each draft for host confirmation; `auto` mode
   dispatches on submit and the host is responsible for what the
   companion posts. Dry-run previews are always available and never
   dispatch. The host performs the UI and persistence; the core supplies
   the disclosure text, the notice obligation, the control-state
   contract, and pre-write safety checks.
3. **Unknown outcomes are never auto-resent.** Uncertain write results
   (timeout, network error, 5xx, crash mid-dispatch) are journaled as
   `unknown` and resolved only by the host after verification.
4. **Official APIs only.** No website scraping, browser-cookie or
   session reuse, or unofficial platform clients.
5. **Credentials stay outside the repository and off disk.** Tokens and
   keys are supplied by the host process at runtime, must not be
   committed, logged, or placed in outbound text, and are never written
   to the state directory (quota ledgers keep SHA-256 fingerprints
   only). Every outbound text passes the SafetyGate.
6. **Exact-host allowlist.** Network destinations are limited to
   official YouTube, X, Meta, and selected model-provider hosts, plus
   an explicitly configured localhost model endpoint. The public
   transport helper is GET-only; write methods exist only inside the
   adapters under the same allowlist.
7. **No telemetry.** The plugin does not include analytics or telemetry
   SDKs.
8. **Platform boundaries.**
   - YouTube captions for videos the user cannot edit are not
     downloaded. YouTube writes need an OAuth token and charge the
     quota ledger at documented estimates.
   - X is disabled by default and requires a positive daily USD
     budget, for reads and writes alike. Owned-read pricing and likes
     trust only the API-verified token identity.
   - Meta support is limited to Facebook Pages, Instagram
     Business/Creator accounts, and Threads. Personal accounts are
     unsupported.
9. **Risk backoff.** Repeated platform risk signals (429/403/5xx) open
   a per-platform circuit breaker: reads refused, auto writes held as
   pending, half-open probe after cooldown, explicit host reset.
10. **Source-backed memory.** Memories and diary entries require a
    platform, source identifier, and observation time.
11. **Platform terms prevail.** If a platform rule conflicts with a
    plugin feature, the feature must be disabled or redesigned.
12. **Foundation documents are not current law.** The 2235 Civilization
    Charter is a future porting foundation and does not currently
    govern this plugin, grant authorization, or replace these rules.
