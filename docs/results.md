# Evidence log

## 2026-12-12 — local test, synthetic source data

Ubuntu cloud executor, Node 24.24.0, Codex CLI 0.172.0-alpha.2.
Transport: real independent OS processes and fresh local state directories,
loopback HTTP relay and SQLite persistence. Response worker is a fixture
reader limited to one approved alias; it is not a model.

- Seven online round trips succeeded. CLI startup included: 208–336 ms,
  median 236 ms. Small sample on one box, not a service latency claim.
- Three synthetic identities initialized/paired in 516 ms of machine time.
  No humans timed. The debug flow requires manual invite transfer and acceptance.
- Queued request recovered 164 ms after the worker restarted, including
  relay restart/reopen before the recovery clock.
- Exercised unauthorized third paired contact, reused invite rejection,
  invalid requested field, same-thread follow-up budget, idempotent retry,
  relay ciphertext, restart, and post-revocation send denial.
- Sender tool integration: actual MCP stdio protocol → Node CLI → relay →
  recipient fixture → provenance-labeled result, including follow-up after
  restart and revocation, passed.
- Actual Codex app-server launched in a blank temporary HOME and discovered
  inbox tools. No inference, no personal thread, no model-generated answer.
- Claude notification syntax and separation of remote text from wake payload
  passed against a mock host. **No actual Claude idle wake tested.**

User-side macOS preflight established installed Claude Code 2.1.316,
Codex 0.174.0, Node 22.13.0 and Python 3.14.7. No agent config or model
session was modified. Check Node 22 SQLite compatibility before requiring an
upgrade; the current reproducible transport test uses Node 24.

Not yet tested: human onboarding, native idle wake in either stock
interactive client, two machines/accounts, internet or separate networks,
provider/model reasoning, multi-session routing, or comparison by usage.

## 2026-12-12 — clean Mac checkout

Mac, Node 22.13.0, Python 3.14.7, Codex 0.174.0. Built-in SQLite works
on this particular Node version. Loopback transport suite passed: seven round
trips in 206–347 ms including CLI startup; restart-to-recovery 184 ms.
Real stock Codex app-server discovered the inbox MCP tools without authentication
or inference. The checked-out sender integration also passed on macOS using an
independent local fixture. No model turn or physical second machine was tested.

### Live Codex preflight

An ephemeral, ChatGPT-signed-in Codex 0.174.0 session with a read-only shell
sandbox discovered the Peerline sender and attempted `peer_ask`. Stock Codex
blocked the tool call because interactive approval was unavailable in
`exec` mode. The fixture fact was not received; the process exiting zero is not
evidence of success. No shell commands were run by the model. Next test with
an ordinary interactive host and a narrow, explicitly approved fixture tool;
keep the sandbox and don't relabel the message-sending tool as read-only.
