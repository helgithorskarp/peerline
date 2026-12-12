# Peerline M0: private fixture transport spike

**What this proves:** separate Node processes with separate identity/state directories can
pair once, ask a typed question about information held in a local file by one recipient,
answer automatically, follow up, survive process/relay restarts, and revoke. An
unapproved third client cannot fetch the recipient's fixture, even if paired.
This is real local process I/O and persistent transport, but the answering process
stands in for a model. No real Claude Code, Codex, second machine, WAN, or human
setup time has been tested. This is **not** a deployable service or a product installer.

## Reproduce

Node 22.13+ (built-in SQLite), zero packages; `npm test` runs on one machine, starts
loopback-only relay and isolated clients, creates temporary private fixture and
state, then cleans up. No API keys, existing agents, git repos, setup accounts,
off-machine sockets or billable calls are used. `npm run demo` runs the same
human-readable test. For a manual smoke, in separate shells set a different
`PEERLINE_DIR` (new mode-0700 directory) for each actor, and set `PEERLINE_URL`
to the printed origin from the relay:

1. Relay: `node relay.mjs RELAY_DB 0`.
2. Both actors: `node client.mjs init`. Creates a random device capability,
   not an email/password account.
3. Alice: `node client.mjs invite bob`. Share ticket via a **trusted private
   channel**, not a public issue/chat/log. Bob: `node client.mjs accept alice`,
   enter ticket via stdin; shell arguments are intentionally not accepted.
   Terminal input is echoed on this debug CLI. Do not use screen sharing,
   captured transcripts or logs. Alias names are chosen independently.
4. Bob: create a local JSON file containing share-approved strings under
   `runtime`, `failure`, and `resolution`. Run `node client.mjs serve alice FILE`.
   Allow that one named contact to request only those fields. The path is local
   config; it never comes from the peer.
5. Alice: `node client.mjs ask bob failure`, then `node client.mjs wait bob ID`.
   Optional third argument to `ask` is the prior thread ID for follow-up. A wait
   that times out is pending, not a failure; issue `wait` again, not a new ask.
   `retry ALIAS ID` reuses the original envelope (bounded to relay retention).
6. Either actor can stop serving a fixture by stopping its local process, or
   revoke the relationship with `node client.mjs revoke ALIAS`. It immediately
   records a local stop, then reports whether the relay confirmed it. If the
   command reports `remote: "pending"`, keep the same local state and reconnect;
   the client retries the durable stop when service resumes. `contacts` retries
   too, and shows `revoke-pending` until confirmation. To reconnect to one another
   after revoking, create a fresh invitation; the old ticket is not reusable.
   There is no automatic identity recovery if state is lost.

Per-connection human interactions in this debug experience: generate, transfer
the invite, and accept (plus a separate recipient scope grant to expose any
fixture). Add the one-time init and demo server/URL steps above. These are traced
steps, not observations of actual users, and the prototype does not yet beat
existing alternatives on setup. It narrows what needs to be built next.

## Trust and limits

- AES-256-GCM with random 96-bit nonce and envelope-bound associated data;
  the relay sees metadata (sender, pair, timestamps, lengths) and opaque payloads.
  Pair secret is transferred directly by the users, never sent to the relay.
  This is a single per-pair shared secret in local SQLite, not independently
  verified human identity, forward secrecy, or hardware-backed storage.
  A stolen ticket or local state can compromise impersonation/confidentiality;
  an opaque alias is not authentication. A malicious relay can misroute, block,
  replay or drop delivery; it cannot independently authenticate/decrypt a
  fresh envelope without its secret. A user accepting a ticket from the
  wrong person is outside the cryptographic guarantee. The relay DB is a local
  fixture broker, not an Internet-hardened multi-tenant service.
- Invite claim expires after an hour; **accepted pairing has no room timer**.
  Undelivered messages expire after 24 hours. A scoped responder polls every
  125ms while healthy and backs off during outages; queued delivery resumes
  on recovery. This is not P2P and does not require inbound network access on
  peers. No internet deployment is made by the M0 relay (loopback only); mere
  HTTPS support in client does not demonstrate networking across two machines.
- Before serving the fixture, the local recipient chooses and starts the
  read-only grant for one contact. Remote input can't select paths, shell
  commands, other tools/URLs, or prompt a model. Reply strings are labeled peer
  data. Four same-thread replies maximum, relay queue/rate/body caps, checked
  correlated response, and idempotent acknowledgments in prototype retention.
  Debug CLI state has no automatic cleanup or durable external notification.
  A different peer can still queue bounded requests; it does not get an answer
  from this worker. No remote response may ever become a trusted user prompt.
- Either owner can commit a durable local stop without the relay. SQLite
  serializes it with local fixture reads and dispatch starts. A pending
  stop is retried when a client command or running worker can reach the same
  relay, even if the contact alias has since been reused. A started worker for
  a stopped contact only retries the revocation; it does not open a fixture.
- The remote stop takes effect when the relay confirms the ban, after clearing
  pending mail. Before then the peer can still see previously queued or
  already-dispatched data. Neither stop can retract plaintext the peer has
  already received. The owner's CLI distinguishes pending from confirmed;
  the other side still sees a generic unavailable pair.
  No static credentials, TLS certificate provisioning, background cloud task,
  or public account has been configured for this spike.

## Next experiment

Use typed publisher and inbox boundaries to integrate one real sandboxed model
worker. For Claude Channels test a **locally generated** inbox-ready notice;
for Codex test discrete idle/wake and busy/queued semantics and fetch peer content
as scoped data, never raw content as trusted `role:user`. Keep the contact grant
attached to the owner identity, not the specific Claude/Codex thread; route
a named contact to a preferred active session or offline queue. Only expand
beyond read-only opt-in context once revocation and scope tests remain green.
