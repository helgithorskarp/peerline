# Local MCP host-adapter spike

This is **not** the peer transport, directory, enrollment, cryptography, provider automation, or deployment. The private relay should hand only verified, policy-checked mail to the receiver's local store. This isolated spike checks one question: can a host be awakened without promoting the peer's text to the user's instructions?

- **MCP:** both hosts use the same local stdio tools. The store is isolated by a locally chosen project scope that is not a tool argument. It returns one text-only item marked untrusted. The fixture CLI grants each scope explicitly. Read acknowledgement is separate, idempotent, and scoped; it does not send a reply or approve any action. A revocation removes the grant and pending rows; regrant does not restore them. Revocation cannot retract text already delivered.
- **Claude Code Channels:** when enabled, the adapter advertises the native experimental channel capability and emits only a fixed wake string. No peer identity, ID, path, model text or other peer-controlled data crosses that boundary. The model fetches the actual message as ordinary tool output. A notification is not a receipt, and the watcher does not repush the same unacknowledged item in one process. Restart re-emits pending mail; this is at-least-once visibility, not exactly-once processing.
- **Codex:** the same MCP tools are discoverable by the real local app-server. 'wake-text' outputs the same trusted local static text for a future opt-in Codex wake helper. This spike deliberately does not inject a wake into any user thread. Any future queue helper must use an approved local thread ID and the exact fixed text, with no interpolation, and separately verify model receipt. If the stock UI does not reliably wake, do not disguise it with shell keystrokes; a guarded SDK-owned consult worker is the fallback.
- **Fixture security:** no dependencies, no network, no file tools, no shell execution capability, no peer reply or approval relay. Spool content is local plaintext; do not feed it real secrets. A grant is scoped locally, not proof of a remote person's identity. Restrict the demo directory and store to the local developer. Durable broker transport, per-peer budgets, worker permissions and actual fixture investigations belong to the main project.

## Test it

Run from this folder:

    python3 test_adapter.py
    PEERLINE_CODEX_SMOKE=1 python3 test_adapter.py

The second command launches real Codex app-server with an isolated empty HOME and CODEX_HOME without starting any model turn. The Claude Channel test is a wire-level mock host. No vendor tokens are needed. The repo-wide private project can adopt the tool contracts without adopting this local store.

## Manual local fixture

    db="$(mktemp -d)/inbox.sqlite"
    python3 adapter.py --db "$db" --scope sample grant
    python3 adapter.py --db "$db" --scope sample enqueue "Our local test runner defaults to port 4017."
    python3 adapter.py --db "$db" --scope sample serve

The last process expects MCP JSON-RPC over stdio, not text. For dev-only Claude Channels mode switch 'serve' to 'channel'; a real integration needs Claude Code's supported custom-development-channel configuration and a locally authenticated test session. The tests do not install anything or modify provider settings. Inspect the peer store only after verifying authorization, and treat sender content as data.

## Verified 2026-12-12

- Codex CLI 0.172.0-alpha.2: real app-server MCP status discovers both tools.
- Codex CLI help: queue --resume may warn and return success even if resume fails. No live wake was tested.
- No Claude CLI available on the cloud test host.
- No production relay, model call, separate user, physical laptop or other network was involved.

Documentation: https://code.claude.com/docs/en/channels-reference and https://github.com/openai/codex/issues/54991.


## Transport sender and host follow-through

`sender.py` is the real transport-facing MCP frontend; it takes the locally chosen `--approved-contact` plus `--state`, `--relay`, and `--client` at process startup (never from the model). The owner must pair using the private client first. If integrated into the transport project as `host/`, a checkout-local MCP configuration sets command to a trusted Python executable and args to the absolute path of `host/sender.py` plus those options. The only tools are `peer_ask(field, optional thread)` and `peer_read(request)`. Fields are the enumerated `runtime`, `failure`, `resolution`; there are no arbitrary paths, commands, raw peer prompts, recipient overrides, invite tools, credential access, or approval relay. The read child can wait up to 3s with a 9s process hard cap. A timeout after sending is explicitly unconfirmed, not a retry signal; a durable retry needs the original locally issued ID. Per-process counters help, but durable anti-loop limits must remain in the transport.

Test the complete sender entrypoint against the private Node transport:

    PEERLINE_TEST_TRANSPORT=/tmp/peerline python3 test_sender.py

The test creates two synthetic accounts on one loopback relay, checks a request/answer and restart-follow-up via actual MCP stdio, rejects caller-controlled alias and arbitrary field text, and checks a receiver revocation prevents new questions and completion of queued questions that the receiver never saw. A receiving fixture process reading a file is not a real model and the same filesystem is not evidence of cross-laptop isolation.

### Integrating inbound delivery and stopping it

The relay's enqueue ACK means its durable queue has accepted the request. Fetch into an authenticated receiver-local journal before relay ACK, then wake with fixed text once and record `host_observed` only after the model tool call or other positive receipt. Keep an atomic per-scope dispatch lease; revoke disables new accesses, deletes queued work, and makes the reply capability fail for an in-flight request. Stopping the worker closes the lease but preserves the relationship if not revoked. Retry only known message IDs, and do not silently retry ambiguous external sends. Never claim that revocation deletes a transcript or information the peer already saw. The JS fixture already proves send/answer over the relay; this local inbox wire mock does not yet replace the fixture's receive, persist and reply loop.

### Safe live Mac validation, next gate

Use two disposable workspaces and explicitly trusted synthetic fixtures, not an existing project or personal transcript. Capture each real CLI's version. Start stock Codex in the scratch project with a temporary config override for the sender MCP server (temporary profile or local session params), not a global config edit; keep session authentication in the vendor login flow. Start Claude Code in a fresh scratch workspace with a one-session MCP configuration and custom channel dev opt-in for this adapter only (consult the installed version's help; do not switch to bypass permissions). Map only an allowlisted test field to a read-only local fact. Validate Claude first with official fakechat or a fixed event; then connect the authenticated relay mailbox and confirm visible host wake, tool receipt and reply as separate checkpoints. Verify the Mac actually allows the required CLI and that no permission, cost, existing session, or external computer is used without approval. If secure wake is unsupported, report that instead of injecting peer strings or automating console keystrokes. Codex outbound MCP can be tested before the reverse live wake path.

## Reproduce the native approval boundary

With Node and Codex installed, run:

    python3 codex_acceptance.py discover --transport ../transport

This checks real stock Codex MCP discovery with disposable state, no sign-in
or model use. The `live` mode is a human-controlled fixture test. It asks before
a fresh vendor login, leaves native per-tool prompts enabled, and reveals the
expected random fact only after the session. Do not use real contacts or files.

## Structured evidence mode

The `--mode diagnostic` sender exposes only `peer_check` and
`peer_read_check`. It validates the known schema, recomputes the verdict and
digests, and reports the age of the claimed observation. It never forwards
peer prose in this mode. Start an explicit recipient grant using `serve-check`
for a designated synthetic fixture. The legacy fixture mode is synthetic only.
After accepting the fixture pair, run `node client.mjs relation ALIAS` once. Set its returned ID as `--approved-relationship ID` with `--approved-contact ALIAS` in local sender config. Do not auto-refresh it on launch. Reusing the display name for a new pair requires a new grant. This binding does not verify a person's identity.

## Claude idle wake acceptance

    python3 claude_acceptance.py wire

The wire test checks the protocol against a stand-in host, not Claude itself.
The `live` command requires an operator, a disposable profile and an
explicitly approved vendor sign-in. Use the harness's separate local trigger
only after the stock model is idle. Do not send another terminal prompt.
Registration and notification are not proof that a model woke.
