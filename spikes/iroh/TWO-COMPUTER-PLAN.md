# Two-computer synthetic pilot: proposal only

## Verified Apple Silicon package; Mac execution unverified

[Official FFI release v1.2.0](https://github.com/n0-computer/iroh-ffi/releases/tag/v1.2.0)
and npm [wrapper](https://registry.npmjs.org/@number0%2firoh/1.2.0) /
[Darwin ARM64 package](https://registry.npmjs.org/@number0%2firoh-darwin-arm64/1.2.0)
all match gitHead 66a8d619a4d791d458d582f312df6e0ab42bc541. The official platform
tarball's bytes streamed through cloud verification (not loaded): npm SHA-512
matches, and the named `iroh.darwin-arm64.node` member is a 64-bit ARM64 Mach-O.
The exact integrity pins are in `bootstrap-macos-arm64.sh`. No Intel Darwin
addon is listed by this wrapper. Provenance attestations are advertised
but their signature trust chains were not independently verified.

**No Mac was touched.** To run only after the owner consents, put the source
files (not binaries) in an owned private temp dir on an Apple Silicon Mac.
Confirm that an already-installed Node reports `darwin-arm64` and version
22.13.0+ (enrollment uses built-in SQLite). The bootstrap checks architecture,
version, Node-API ≥8 and an actual unflagged `node:sqlite` import before fetching.
The [official wrapper manifest](https://github.com/n0-computer/iroh-ffi/blob/v1.2.0/iroh-js/package.json)
requires Node 20.3+; the [native crate](https://github.com/n0-computer/iroh-ffi/blob/v1.2.0/iroh-js/Cargo.toml)
uses N-API v8, and [Node 22.13.0 supports N-API v8 and v9](https://nodejs.org/download/release/v22.13.0/docs/api/n-api.html#node-api-version-matrix).
The platform addon's published package declares Node ≥10, but the stricter
wrapper and application's SQLite requirement govern. This establishes declared
compatibility, not a test of the Mac addon on that runtime. The bootstrap refuses any other Node
or an existing `node_modules`, fetches exactly two checksum-pinned public
archives, and extracts allowed entries under its own scratch tree; no npm
global/cache/config, lifecycle scripts, sign-in, packages on PATH, or provider
preferences are modified. The shell syntax was checked on Linux; BSD-tar and
hardware binding execution are unverified until done on the target Mac.
If native loading/local network access is blocked, stop; don't disable
Gatekeeper, firewall, sandbox or device/network protections. Run existing
loopback and enrollment suites with `node --test` after bootstrap, holding
owner files outside the scratch. Delete the temporary workspace after sharing
the aggregate results. Do not share extracted native code or state directories.

## Proposed pilot stages

1. **Fresh local validation, one Mac each.** Both owners opt in to the narrow
   experiment, the official download and a private scratch directory. Each
   launches only the synthetic runtime fixture/echo surface. No agents,
   workspaces, transcripts, credentials, saved profiles, or Git repos.
   Each independently checks its own native/platform loading, verifies bound
   loopback sockets, test suite and contact mode. Stage out-of-band **public**
   EndpointIds with the other owner in an already approved private channel,
   check the displayed ID and approve one contact in each local UI/CLI.
   Never exchange private key, state DB or file paths; a copied EndpointId
   is not proof of approval. No other user's computer is accessed remotely.

2. **Same trusted LAN, no third-party relay or discovery.** This stage is not
   yet implemented; existing probes will correctly reject non-loopback
   routes. Add a tightly test-scoped binding using explicit operator-selected
   local LAN interface literals and known peer routes, versioned private ALPN,
   disabled relay and address lookup, and no HTTP/network listeners beyond this
   one designated UDP endpoint. Keep the unused family literal loopback
   instead of wildcard. Both devices learn the peer's selected LAN IP/port,
   the OS may ask permission for LAN access, and the LAN itself can observe
   traffic metadata. Use only trusted test Wi-Fi with no router changes.
   Prefer temporarily approved firewall scope to that interface/peer; if
   the existing policies disallow it or local network permission is denied,
   stop. Compare pending/approved/revoked transitions and selected actual path;
   record aggregate timing and disposition only, not LAN addresses.

3. **Separate networks, only with explicit additional consent for relay
   provider, policies and metadata.** Do not enable default N0 discovery.
   Add one chosen preapproved relay to the minimal preset and pass the relay
   address and pinned peer ID out-of-band; do not publish DNS/pkarr records.
   Do not assume a public development relay is private infrastructure or
   production-stable; operator terms/location and current engine safety need
   review before use. Do not deploy a relay or choose a provider unilaterally.
   Outbound DNS/network and TLS to relay, peer UDP for hole punching where
   available, plausible OS firewall prompts and reachability are involved.
   Even with opaque payloads and no account, the relay can observe IPs and
   route/endpoint public identifiers, timing and byte volume; direct paths
   disclose peer endpoint IPs to each other. HTTPS fetching of exact packages
   also reveals source IP and requested package/version to the registry or
   permitted proxy. No work source, plaintext secrets, real diagnostics or
   untrusted external contact. [Iroh security/privacy guidance](https://docs.iroh.computer/deployment/security-privacy)
   confirms relay metadata exposure and discourages public relays in production.

4. **Measure before expanding.** Both owners record active setup time and
   actions, first-handshake and ten-request p50/p95 separately, direct versus
   relay selected path, changed-address restart, sleep/wake and revocation.
   Report “offline queued locally” until an authenticated peer stores a
   request; “relay” cannot mean offline storage, and an application-level
   receipt is not host/model completion. If no shared online period or no
   approved relay works, report the actual blocker. Do not ask for firewall
   bypass, make config/global changes, fake network measurements, or silently
   upgrade the scope of data or runtime.
