# Relay-free structured MCP diagnostic

This is the direct, synchronous sibling of the existing queued sender. It
does not expose a read/wait tool: there is no direct-delivery mailbox or queued
request to read. It uses the same strict shape and recomputes the predicate,
both hashes and observed age with the stock Python evidence parser. A result
is an untrusted peer assertion, not a verified local runtime observation.

## Local operator testing

Run the pinned Iroh bootstrap before this test (no model or account required):

    PEERLINE_TEST_IROH=/path/to/iroh-diagnostic python3 -B test_iroh_sender.py

Install nothing globally. Existing private source layout expects
`iroh_sender.py` alongside the pinned `sender.py`, `diagnostic_sender.py`
and `adapter.py`. Source-only integration needs the new sender/test plus
`diagnostic-contact.mjs` and `enrollment.mjs` changes. The native package is
a host-local pinned dependency, not an artifact to copy from another machine.

A local operator stages and approves the peer public EndpointId on both
sides, out of band, as documented for the diagnostic Iroh worker. The recipient
explicitly starts the synthetic one-shot worker for the approved caller. In
the sender's per-session MCP config, select a trusted Python executable and
run the equivalent of:

    python3 iroh_sender.py --client /approved/local/diagnostic-contact.mjs \
      --state /approved/local/state --approved-contact peer \
      --local-id LOCAL_PUBLIC_ENDPOINT_ID --peer-id PEER_PUBLIC_ENDPOINT_ID \
      --route 127.0.0.1:OWNER_SELECTED_PORT

For dual-stack, one additional loopback route is accepted. Neither app
chooses a route or endpoint at model request time. Only the single
`peer_check({"check":"node_major_compatible"})` tool is visible. It is
marked non-read-only and open-world; native confirmation behavior is not
bypassed. There is no automatic approval, transport fallback, command/path
selector, remote model, provider credential forwarding, or automatic retry.

`relationship_unavailable` means no diagnostic was sent because the local
stored relationship did not match the pins. `route_unavailable` means no
diagnostic was sent because authenticated direct setup did not succeed.
`peer_approval_not_confirmed` means the pinned peer did not consent before
a diagnostic could be sent. `unconfirmed` means the call may have sent a
diagnostic but saw no verified result; it means neither queued nor definitely
undelivered. Restart the owner-controlled receiver and configure its new
route to try a fresh request explicitly; the identity and grant persist.
Revocation prevents future requests but cannot recall already seen evidence.

## Validated

Actual MCP stdio through independent Node requester and receiver processes
on IPv4/IPv6 loopback, using persistent paired local state and the pinned
Iroh native transport. Regression covers caller attempts to choose route,
alias, ID, thread or path; wrong local/remote pins; stale and fresh synthetic
evidence across worker/MCP restarts; no queue on an unresponsive route; and
receiver-side revocation before the request is parsed. It does not test
Codex/Claude inference, native approval prompts, actual runtime observation,
independent OS accounts, laptop-to-laptop delivery, LAN or WAN NAT traversal.


## Isolated stock Codex, with native approval

The optional, no-auth host handshake is:

    PEERLINE_CODEX_SMOKE=1 PEERLINE_TEST_IROH=/path/to/iroh-diagnostic \
      python3 -B -m unittest -v test_iroh_sender.TestIrohMcp.test_stock_codex_discovers_only_direct_check

For an actual operator-run Codex test, allocate a private disposable workspace,
HOME and CODEX_HOME outside any real repo. In that isolated CODEX_HOME/config.toml
use the following shape after replacing every fixture path, public EndpointId
and literal route with your approved values:

\"\"\"toml
approvals_reviewer = "user"
cli_auth_credentials_store = "file"
[analytics]
enabled = false
[mcp_servers.peerline_iroh]
command = "/absolute/path/to/trusted/python3"
args = ["-B", "/absolute/path/to/iroh_sender.py", "--client", "/absolute/path/to/diagnostic-contact.mjs", "--state", "/absolute/path/to/private/enrollment", "--approved-contact", "peer", "--local-id", "LOCAL_PUBLIC_ID", "--peer-id", "REMOTE_PUBLIC_ID", "--route", "127.0.0.1:PORT"]
[mcp_servers.peerline_iroh.tools.peer_check]
approval_mode = "prompt"
\"\"\"

With those temporary environment variables active, use normal vendor login,
then start interactive `codex --no-daemon --no-alt-screen --sandbox read-only
--ask-for-approval on-request --strict-config -C /absolute/path/to/disposable/workspace`.
Do not use noninteractive `codex exec` for this acceptance test. Ask it to
check the pre-approved peer's Node runtime compatibility via the single
Peerline tool. Confirm only `peer_check` with `node_major_compatible` one
time; decline any shell request, changed parameters, or persistent approval.
Start a fresh worker with an owner-selected finite accept window, e.g.
`node diagnostic-contact.mjs STATE serve ALIAS revised 90` (90 seconds; only
this local launch setting changes the window). Set its displayed route in
the temporary configuration. If it goes offline while waiting, do not
skip approval or classify the attempt as queued; restart the explicit trial.
Record the native prompt and returned evidence as separate observations. The
strict-config discovery above does not prompt for approval, log in, or
consume model quota. The operator test uses the operator's existing quota.
