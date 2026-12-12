# Authenticated local contact enrollment (spike)

Run alongside the exact pinned Iroh dependency staged by the prior
`bootstrap.sh`: copy these source files into the directory containing its
`node_modules` (do not ship or copy third-party downloaded binaries).
Run on local Linux with `node --test enrollment.test.mjs`. The test uses
private temporary paths, real loopback Iroh in fresh spawned processes, and
only a fixed synthetic request. No DNS discovery, relay, WAN or real agents.

## Owner workflow and state

On each device the human reads their **public** EndpointId
(`node enrollment.mjs STATE_DIR id`) and shares it over a mutually trusted,
private side channel. The other human independently verifies whose ID they
received. Each stages a local alias with
`node enrollment.mjs STATE_DIR stage ALIAS VERIFIED_PEER_ID`. This leaves
the contact **pending** and discloses nothing. Each then confirms
`node enrollment.mjs STATE_DIR approve ALIAS VERIFIED_PEER_ID` locally. Both
should be able to see exactly what they grant; the lab grants just one fixed
synthetic action. These are explicit owner-only UX steps to replace with
signed-in OS/plugin native consent, never tools an LLM or a remote peer runs.

Do not substitute a claimed display name, directory entry, connectable address,
TLS certificate reported by the peer, or automatically fetched URL for human
verification. The fixed-format key identifier (here the full
raw 32-byte public key, lowercase hex) is held **separately from the network
route**. The app contacts the exact key using Iroh, not whichever remote
device happens to be at the route. Labels never rebind implicitly. The lab
keeps alias tombstones on revoke, even if the same actor tries to restage or
approve. Key replacement/loss is deliberately not implemented.

## Runtime enforcement

1. A pending/missing local grant cannot dial. The transport verifies the pinned
   recipient EndpointId, authenticated by the Iroh handshake.
2. The accepting endpoint checks its own registration and decision by the
   TLS-authenticated initiator ID **before** parsing the control stream or any
   diagnostic payload. It refuses an unknown/pending/revoked initiator.
3. Only after authenticated remote grant acknowledgement can the sender open
   the separate diagnostic stream. This ack is a protocol statement made by
   the other approved device; it cannot prove that an uncompromised human used
   a UI on the other side. Missing ack is not confirmed approval; the sender
   never automatically advances. An approved sender/receiver can independently
   enforce its own consent, even an attacker disregards the client protocol.
4. Recheck grant before parsing and again before returning data; a library
   handshake, paired key, or remote ack is not delegated owner authority to
   run commands, read arbitrary files, or disclose context. Only the fixed
   fixture is reachable. A concurrent revoke cannot retract data already
   sent or queued for transmission; production must cancel jobs, monitor
   active streams, and specify that race. Prototype tests inter-round revoke.

## Atomic local files

Use a trusted private parent and owned mode-0700 local state directory.
Generate an Iroh key only on first start. Store its bytes in an exclusive
mode-0600 temporary file on the same filesystem, sync before publishing,
atomically link into its final name **without clobbering**, unlink staging
name, and fsync the directory. Competing creators must read the winner,
not manufacture a different persistent identity. Never log/pass/report key
bytes, include them in agent context, read keys without mode/owner/size/type
checks, or fall back to silently resetting an invalid key file. This is
local key continuity, not a Keychain/HSM solution; same-UID trusted local
tools and proper disk confidentiality are assumed. A crash before cleanup
can leave a private staging file; production needs bounded orphan cleanup
under an exclusive state lock and secure upgrade/recovery UX.

SQLite's FULL synchronous transaction boundary protects contact transitions;
`UNIQUE(peer)` and alias primary key prevent an endpoint being accidentally
enrolled twice. Do not use an in-process-only allowlist, duplicate editable
contact-store exports, shell argument secrets, or an mmap file shared with
third-party agent tools. A product should enforce OS owner-only UI boundaries
so a compromised agent with filesystem-write/shell privileges cannot use this
lab CLI to grant itself access. Bind, routing and auth are independent of
local persisted names and endpoint state.

## Observed

Separate process suite covers concurrent initial creation returning same ID,
mode rejection, pending sender zero attempts, sender-only approval refusal
before recipient parses payload, wrong approval mismatch, approved exchange,
same IDs/contacts after replacing both processes and changing sockets, denied
alias rebinding, and revoke rejecting subsequent delivery/reactivation.
No cryptographic invite format, fresh device enrollment UX, malicious peer
attestation or cross-machine discovery was added.
