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
  and are not normalized or blocked. The bundled local host now implements
  the core write policy: it shows the core disclosure on first run, in
  settings, and when re-enabling; offers a prominent one-click disable whose
  state persists across restarts; requires the notice to be acknowledged
  before re-enabling; and refuses writes for platforms without credentials
  via the core pre-write checks. The read-only demo host remains read-only.
- **Local-host stage 2 credentials, refresh, and life loop.** Platform
  credentials (`YOUTUBE_*`, `X_*`, `META_*`) are read from the local `.env`
  (`0600`) or entered in the web form as password fields that never echo
  the current value, and stay in memory; they are never written to state
  files, snapshots, logs, the CLI summary, or the web page. Token refresh
  uses only exact-host official endpoints on the transport allowlist:
  `oauth2.googleapis.com` (YouTube), `api.x.com` with
  `POST https://api.x.com/2/oauth2/token` (X), and
  `graph.instagram.com` / `graph.threads.net` (Meta). Refreshed access
  tokens for YouTube and Meta stay in memory only. X refresh tokens are
  single-use and per-credential refreshes are serialized with a
  process-wide single-flight session per credential (old and new tokens
  alias the same session). The in-memory session map holds at most 32 keys in total
  (aliases included; each session keeps up to 8 token aliases), so rotated
  keys do not accumulate client secrets or tokens without limit. Sessions
  with a refresh in flight, an unpersisted rotated token, or a persistence
  error are skipped by LRU eviction and may temporarily exceed the cap;
  eviction runs again when that work finishes. If the persistence callback
  keeps failing, those sessions remain protected and are not evicted, so a
  host with many distinct failing credentials can keep the map above 32
  keys; this is an intentional tradeoff to avoid losing a single-use
  refresh token. A rotated refresh
  token is handed to the host callback, and the bundled host atomically
  writes it back to `.env` with `0600` permissions without logging,
  printing, or storing it in state or page snapshots. If that persistence
  callback fails, the adapter records the failure and throws; later calls
  fail explicitly with `X refresh token persistence is pending: ...` until
  a callback retries persistence successfully (the rotated token remains
  usable in memory). X daily budget ledgers are fingerprinted with
  `x-oauth-quota` plus the OAuth client id, so refresh-token rotation and
  host restarts keep the same day's spend and cap. The earlier `bdd123b`
  build used `x` plus the refresh token and was never pushed; a local test
  state created by that build resets that day's X OAuth spend once when
  first loaded by the current build because the old ledger key is not read. X stays disabled unless a positive daily USD budget is
  configured (including `X_DAILY_BUDGET_USD` from `.env` when the UI has no
  saved value); Meta personal accounts are unsupported and refused with an
  explicit message; YouTube captions that cannot be downloaded fall back to
  title, description, and a capped set of comments (default 3 videos × 3
  comments per wake, configurable, stopping on quota/429) with a visible
  flag. The life loop and Windowsill pages use only the core LifeLoop /
  WindowsillBook results, keep the local page loopback-only with the same
  CSP nonce/token/origin checks, and push summaries only to the local page
  by default. Browser notifications require an explicit opt-in; Email and
  Webhook are stored fields marked not implemented and cannot be enabled.
  Unknown write outcomes are never auto-retried, and auto mode remains
  bounded by the core daily platform/total post limits.
  Sleep/stop guards extend to the adapter immediately before the actual
  HTTP write: X checks after the OAuth `#authorization()` await and before
  `fetch`; YouTube and Meta write methods apply the same guard. A held
  write stays `pending`, is not sent, and does not spend the X budget or
  YouTube quota. If a draft confirmation or automatic sync resolves as
  `sent` after the host has entered sleep, the host reports
  `sentDuringSleep` / `sleeping-after-send` honestly, keeps the sent record
  and diary entry marked as sent during sleep, does not record it as a
  manual user action, and does not re-send. Host `.env` batch writes throw on a
  read failure instead of overwriting an unreadable file with an empty
  line list.
- **Local-host quiet hours and time zone.** Quiet hours are a user setting
  (`settings.life.proactive.quietStart` / `quietEnd`, default 22:30–07:30,
  may cross midnight), shared by the installer Q&A, chat, and the settings
  page (last change wins); the settings page and installer Q&A forms are
  unchanged. Chat accepts only three fixed, whole-message patterns:
  `安靜時段改成 <time> 到 <time>`, `以後<time>後不要吵我`, and
  `深夜不要打擾我，<time> 到 <time>` (24-hour times or 上午/下午/晚上 plus
  point hours; pattern 2 changes only the start and keeps the current end).
  A matching request is written directly to settings without first proposing
  a candidate, and the reply confirms the new interval and how to change it;
  if the interval is already current, it says no change is needed. A candidate
  is valid only for the immediately following message: only an exact `可以`,
  `好`, or `確定` (allowing only surrounding spaces and a sentence-ending `。`, `！`, or `!`; question marks and ellipses are not agreement) counts
  as agreement, and the candidate is written only after the user agrees. Every
  other reply clears the candidate immediately and writes nothing, including
  variants such as `好吧`, `好啊`, `好喔`, `好的`, `嗯`, `對`, `沒問題`,
  `可以喔`, `同意`, `OK`, and `好的，謝謝`, vague replies such as `晚一點`,
  `再晚一點`, or `早一點`, and refusals such as `不要`, `太早了，不要`,
  `先不要，謝謝`, `不要改太多`, `不要改時間`, `不要改了吧`, `不改`, `先不改`, `暫時不改`, `先別改`, `先不用`, `不要改動`, `不要改設定`, `這個設定不要改`, `我不要改這個設定`, `算了`, `算了吧`, and `太早了呢`.
  A refusal replies that quiet hours stay at the current interval, while other
  non-agreement replies ask the user to reply `可以` or restate a fixed pattern.
  Ordinary chat that is not a change request gets a normal reply and also
  clears the candidate. A candidate never crosses messages, restarts, or
  proactive messages (ordinary chat, a message blocked by the safety gate, a message sent while the companion is asleep, a host restart, or an interleaved proactive message clears it); when a new fixed pattern arrives while a
  candidate exists, the new pattern is written directly and the old candidate
  is not kept; changing quiet hours on the settings page also clears the
  candidate. Any other message is not a change request: a quiet-hours clue or a time-change clue (including negation, vague wording, multiple ranges, extra content, or unrelated schedules; polite short phrases such as `請勿打擾`, `勿打擾`, and `不要打擾` (including trailing particles such as `不要打擾我了`, `別吵我啦`, and `不要吵我好不好`); day-shift or broader period words when they appear with a quiet-hours or time-change clue; and vague changes) gets clarification with the three pattern examples, writes nothing, and clears any old candidate; a sentence that merely mentions a time range without a quiet-hours or change clue, and completely unrelated chat, get a normal reply. The candidate exists only in memory and is never
  persisted to the state file. Quiet hours only
  block proactive contact, automatic platform posts (a proactive action), and
  push notifications; they never block replies to the user or a draft the user
  confirms. Deep-night priority is enforced in the core `LifeSchedule` /
  `LifeLoop`: an overlapping wake window keeps only the remaining part
  (clipped), a fully covered wake window is cancelled for that day, a wake
  plan is marked for rescheduling when quiet hours begin in the middle of its
  wake window and a plan already exists; after quiet hours end there is no
  immediate wake, and a future time is picked inside the remaining part of the
  same window after checking the window and daily wake caps (skipping the window
  if no usable time remains or a cap is reached); if no plan existed yet, the
  window still rolls skipChance normally at quiet end before picking a time;
  there is no immediate proactive
  contact after deep night ends, and cooldowns and daily caps still count as
  usual; for a wake window that crosses midnight, per-window wake counts are accumulated across days under the window's start date (not reset at midnight), while the daily cap still counts by calendar day. The time
  zone is auto-detected from the operating system (at install) or the browser
  (reported by the page when the host cannot detect one); the settings page
  offers an IANA dropdown, invalid zone names are rejected with `Intl`
  validation, and a missing zone is shown as "not detected, choose from the
  list" rather than guessed. Quiet hours, wake windows, proactive contact,
  diary, and windowsill dates use the configured zone and a change takes
  effect immediately. The optional installer seed `host-settings.json` is
  read only when no host state exists, is never overwritten, and is written
  with `0600`; it contains only quiet hours and a time zone, no credentials.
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
  state (sleep, request records) stays in the host; the core's pure
  life-loop module (`src/life.mjs`, no Node HTTP/fs/os imports, exported by
  `src/index.mjs`) takes interactions, sleep, or refusals as facts reported
  by the host rather than changing core behavior from the request module.
  State files remain checksum-enveloped and versioned; the local host adds
  write-control, life-loop, windowsill, and settings fields to its host
  state, and credentials are stored only as boolean flags there (never as
  values). See `docs/host/state-contract.md`.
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
- **Writes are on by default, clearly disclosed, and one-click
  disableable.** The default companion has `readOnly: false`,
  `allowWrite: true`, and `write: { enabled: true, mode: 'pending' }`;
  the three spellings must agree, and a host may still switch writes off
  explicitly. `src/write-policy.mjs` supplies the disclosure text, the
  notice obligation (first-run, settings, enable), the persisted
  one-click-disable control-state contract (`one-click-disable` sets
  `writesDisabledByUser` and `disabledAt` and clears `noticeAcknowledged`;
  re-enabling requires the notice to be acknowledged again
  (`noticeAcknowledged: true`)), and pre-write checks (missing credential,
  disabled config, unsupported platform, X disabled or without a budget
  all refuse). Hosts perform the UI and persistence; the core never
  touches the network or the screen for this. `pending` mode holds drafts
  for host confirmation, `auto` mode dispatches on submit and the host is
  responsible for what is posted. There is no per-action approval wall
  after the disclosure is acknowledged, by design. The bundled local host
  uses the core policy: default `pending` drafts wait for confirmation,
  one-click disable is persisted, re-enabling requires acknowledging the
  notice, and platforms without credentials are not written to. The minimal
  demo host stays read-only.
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
  against the daily USD budget at `config.x.writeCostsUsd` (defaults
  $0.015 per post/reply/like and $0.200 when a post or reply contains a
  URL; bare domains are detected with the complete embedded IANA TLD list
  of 1435 entries plus 141 supplemental TLDs recognized by X's
  twitter-text@3.1.0 extractor — including special-use `.onion` and
  legacy/reserved `.an`, `.tp`, `.um`, `.bl`, and older brand TLDs — in
  `src/x-url-tlds.mjs` — snapshots 2026-12-26, no runtime network request —
  after per-label IDNA normalization (`url.domainToASCII`). Each candidate
  label is checked both as matched and with edge `_`, `-`, combining marks,
  and punctuation trimmed, so `example._公司`, `example.-公司`, `例子。公司_`,
  and `例子。公司\u0301` resolve to their TLD; `.zip`, `.mov`, `.technology`,
  `.onion`, Unicode IDN TLDs such as `example.公司`, `example.台灣`, and
  `example.みんな`, fullwidth dots and trailing punctuation, and similar
  delegated TLDs count as URLs, and an `xn--` label is accepted when the
  candidate has an ASCII label or explicit ASCII context. Any dot-separated
  prefix ending in a valid TLD counts, so `example.com.zzzz`,
  `example.com。zzzz`, `sub.example.com.zzzz`, and `example.com.zzzz/pay`
  count even when the full candidate ends in a non-TLD label; candidates
  are scanned label by label with no 253-character skip, so a 255-character
  `a.a...com` also counts (linear scan, no whole-string IDNA on huge
  inputs). Numeric dotted values, `Node.js`, `Hello. World`, and ordinary
  Chinese sentences without a domain-like ASCII label such as `今天。明天`
  do not count; any dot followed by a non-ASCII letter or combining mark is
  also conservatively treated as a domain; a capitalized word that is
  itself a delegated TLD, such as `Hello.World`, is conservatively treated
  as a domain. The detector is deliberately a conservative superset of
  twitter-text's extractor: hyphen/underscore segments (`Node.js-com`,
  `Hello.bar-baz`, `example.foo-bar`, `example.co-m`,
  `example.com-zzzz`) and fullwidth-dot numeric sentences (`版本1。中文`,
  `第1。章`, `2026。年`) count as URLs even though twitter-text does not
  extract them. The five costs are configurable in the local host
  settings/UI and each must be 0.001–1000 USD), and YouTube writes charge the quota ledger at
  official quota-table estimates (50 units per write; reading comment threads
  is 1 unit per call and capped per wake). Hosts supplying a custom
  `quotaStore` must implement `youtubeSpend`, `youtubeSnapshot`, `xReserve`,
  `xSettle`, `xCancel`, and `xSnapshot`; `xCancel` releases an unsettled
  reservation without charging the day and is used only when a host write
  guard refuses dispatch before any request is sent.
  Real-credential behavior has not been measured yet (mock-verified
  only); start real accounts in `pending` mode with small budgets.
- Dependencies must be reviewed before addition; the plugin has zero
  runtime dependencies.

- **X URL-cost detection vs `twitter-text@3.1.0` `extractUrls`.** A
  differential sweep over 13,954 domain shapes (all 1,576 recognized ASCII
  TLDs, prefix/suffix/punctuation/fullwidth/IDN/combining variants, and long
  hosts) found no shape where twitter-text extracts a URL and
  `xTextContainsUrl` returns false. The remaining differences are
  intentional conservative overcounts:

  | Shape | twitter-text | `xTextContainsUrl` | Notes |
  | --- | --- | --- | --- |
  | `example.com.zzzz`, `example.com。zzzz`, `sub.example.com.zzzz/pay` | extracts `example.com` | true | every dot-separated prefix ending in a valid TLD counts |
  | 255-character `a.a...com` | extracts the host | true | label-by-label scan, no 253-character skip |
  | `example.onion`, `example.an`, `example.tp`, `example.um`, `example.bl` | extracts | true | 141 supplemental twitter-text TLDs (`X_URL_EXTRA_TLDS`) |
  | `example.xn--55qx5d_zzzz` | extracts `example.xn--55qx5d` | true | underscore split preserves punycode TLDs |
  | `Node.js-com`, `Hello.bar-baz`, `example.foo-bar`, `example.co-m`, `example.com-zzzz` | no | true | hyphen/underscore segment is checked as a TLD; deliberate overcount |
  | `版本1。中文`, `第1。章`, `2026。年` | no | true | fullwidth-dot conservative fallback; deliberate overcount |
  | 64-character single label `a...a.com` | no | false | both reject labels longer than 63 characters |
  | `3.14`, `版本1.2`, `Node.js`, `Hello. World`, `今天。明天` | no | false | non-TLD suffixes stay ordinary text |
