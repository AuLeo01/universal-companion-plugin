# Current plugin rules

These rules govern the current MVP.

1. **Read-only by default.** The MVP reads through official APIs and does not
   post, comment, like, follow, or send messages.
2. **No silent writes.** Any future write capability requires explicit,
   per-action user approval and a separate design review.
3. **Official APIs only.** No website scraping, browser-cookie reuse, or
   unofficial platform clients.
4. **Credentials stay outside the repository.** Tokens and keys are supplied
   by the host process at runtime and must not be committed, logged, or placed
   in outbound text.
5. **Exact-host allowlist.** Network destinations are limited to official
   YouTube, X, Meta, and selected model-provider hosts, plus an explicitly
   configured localhost model endpoint.
6. **No telemetry.** The plugin does not include analytics or telemetry SDKs.
7. **Platform boundaries.**
   - YouTube captions for videos the user cannot edit are not downloaded.
   - X is disabled by default and requires a positive daily USD budget.
     Owned-read pricing trusts only the API-verified token identity.
   - Meta support is limited to Facebook Pages, Instagram Business/Creator
     accounts, and Threads.
8. **Source-backed memory.** Memories and diary entries require a platform,
   source identifier, and observation time.
9. **Platform terms prevail.** If a platform rule conflicts with a plugin
   feature, the feature must be disabled or redesigned.
10. **Foundation documents are not current law.** The 2235 Civilization
    Charter is a future porting foundation and does not currently govern this
    plugin.
