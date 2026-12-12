# Native Iroh verification, no registry installs

A later pass supersedes the earlier dependency preflight for this single
throwaway workspace. The system's ordinary HTTP access reached official npm
metadata; it did not require circumventing blocked connectivity or opening
inbound interfaces. Download used only the exact pinned tarballs
`@number0/iroh@1.2.0` and `@number0/iroh-linux-x64-gnu@1.2.0`
from npm. The [official release](https://github.com/n0-computer/iroh-ffi/releases/tag/v1.2.0)
matches npm's gitHead 66a8d619a4d791d458d582f312df6e0ab42bc541.
The [binding lockfile](https://github.com/n0-computer/iroh-ffi/blob/v1.2.0/Cargo.lock)
pins Iroh core 1.4.1, the same core version xsm pins in its checked manifest.
Both platform and wrapper dist metadata list SLSA provenance attestations;
this experiment verifies their npm SHA-512 integrity and repository/tag match,
not attestation signature trust chains.

From a new scratch directory containing only `bootstrap.sh`,
`loopback.test.mjs`, `local-iroh.mjs`, `local-iroh-worker.mjs` and these notes, run `bash bootstrap.sh` on x64 glibc
Linux to fetch the two archives, verify lengths during download and digests after,
then extract the five named files. No dependency resolver, lifecycle scripts,
credentials, global install or network policy changes. Copy only this source
and the design into the repo. Do not commit tarballs or native artifacts.
Then execute `env -i PATH="$PATH" LANG=C HOME=/nonexistent node --test loopback.test.mjs`
with the normal network sandbox; test does not fetch anything.

## Observed

- A second test starts **three separate local Node processes**, each with a
  distinct generated Iroh key, not a shared key fixture. The dialer verifies
  the expected endpoint key after handshake. The accepting endpoint's
  allowlist checks the TLS origin before reading a frame: an unapproved peer
  is refused with zero requests parsed, while the approved peer reciprocally
  verifies the expected server and gets the synthetic echo. All selected
  paths are direct literal loopback; representative process test handshake
  1.62 ms and stream round trip 0.57 ms, excluding Node process startup.
- Peerline still needs its own user-confirmed pairing/contact grants,
  key storage/rotation, revoke transactions and tests, idempotency/outbox,
  verification of typed requests, push adapters, and data-minimizing UI.
  The test harness supplies known public keys and a fixed allowlist; a
  transport TLS handshake does not approve a contact or boot a host session.

- Passed on Linux x64 glibc 2.41, Node 24.24.0. Two native endpoints inside
  one Node process; first authenticated handshake 2.07 ms, same key with
  newly bound ports 1.33 ms. Eight stream round trips 0.23–1.51 ms.
- Both endpoint configs use the [minimal crypto-only preset](https://github.com/n0-computer/iroh/blob/v1.4.1/iroh/src/endpoint/presets.rs),
  explicit disabled relays, and literal loopback v4 and v6 binds. The
  [core builder](https://github.com/n0-computer/iroh/blob/v1.4.1/iroh/src/endpoint.rs)
  replaces wildcard addresses per family; assertions check every socket and
  no home relay before dialing. Dialer adds only confirmed literal addresses,
  and assert requires at least one selected direct literal-loopback path.
- Fixed private ALPN, peer endpoint identity from TLS on both sides, exact
  bounded-byte echo over bidirectional streams. Rebind uses the *same* key
  bytes in memory to test the endpoint identity mechanism; not a test of disk
  recovery or of Peerline pairing, scope or model wake through QUIC.
- No syscall egress trace claimed (environment's ptrace policy disallowed
  tracing); restraint here follows inspected preset/builder plus application
  assertions, not proof about arbitrary native behavior.
- No P2P across computers, public discovery, relay, NAT, WAN, reboot or real
  agents were used. Neither these timings nor the existing local HTTP
  diagnostic performance predicts WAN performance.

The next implementation can use the official Node addon for the first two
isolated Iroh peers and keep the pair/contact grant store above it. Before
WAN use, review currently supported native package/core releases, supply
chain, and library updates; 1.2.0 is a pinned loopback experiment, not a
production security endorsement. This release's [npm wrapper metadata](https://registry.npmjs.org/@number0%2firoh/1.2.0)
lists Darwin arm64 but not Darwin x64. Verify the exact Mac architecture and
corresponding artifact separately.

## Apple Silicon verification

The same pinned wrapper and the official Darwin arm64 addon executed in a
temporary directory on Apple Silicon with Node 22.13.0. All three tests
passed: separate authenticated processes, same-key rebind, and persistent
bilateral enrollment. The unauthorized process sent no application request.
After both owners opted in, the synthetic check worked across replacement
processes with the same keys; after revocation it did not. All observed data
paths were literal loopback with relays disabled. No LAN, WAN, live model or
third-party test machine was involved. No runtime or global install was needed.
