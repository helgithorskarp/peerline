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
