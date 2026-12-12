# Coopagents 1.0.0: matched-helper comparison

This is a **synthetic feature comparison, not validated demand**. Each
condition gets the same producer-side hypothetical retry and the same
bounded recipient-side helper. The responder's simulated unpushed
dedupe behavior changes at the same synthetic Git HEAD. The evaluator
uses the existing independent Python answer key, not the responder's
own verdict. No new product feature or bridge code is introduced here.

| Baseline | Initial fixture | Revised fixture, same committed HEAD | Implication |
| --- | --- | --- | --- |
| Direct approved helper call | Correct duplicate; current revision | Correct deduped; changed revision | Simplest local control; no modeled messaging, trust, durable thread, or separate computer. |
| Previously approved exact answer summary | Initially correct and scoped | Wrong/outdated unless human republishes; new answer correct when republished | May be sufficient if changes are rare or freshness requirement modest. Scored against the independent oracle, not an assertion that humans actually missed the update. |
| **Stock** Coopagents collaboration core + **the same** helper | Correct duplicate, exact same evidence as direct | Correct deduped, exact same revised evidence, appended to the original request thread | The permission-limited helper works over an existing bus. This experiment does not justify a proprietary transport. |

## Scope and observations

Stock is the verified [Coopagents 1.0.0 PyPI wheel](https://pypi.org/project/coopagents/1.0.0/)
loaded via zip import. The module used here is its unchanged
`CollaborationService.call`, the same default service implemented by the
[tag's space runtime](https://github.com/Weichenleeeee123/coopagents/blob/v1.0.0/src/space_runtime.py).
The underlying room, invite, SQLite storage, request/reply, cursor and ACL are
stock; only the test orchestration and the shared synthetic helper are ours.
The package base has no runtime dependencies; the [tag's extras](https://github.com/Weichenleeeee123/coopagents/blob/v1.0.0/pyproject.toml)
are needed for the full MCP/HTTP/P2P deployment, not this core test.

Each call is an independently spawned isolated-interpreter process with
the same disposable SQLite file; replayed stock request ID deduped, and
fresh processes recovered both same-thread replies via cursor. Nonrecipient
reply, cross-room addressing, and revoked recipient's reading and replying
were denied. The stock owner could still address the revoked member
in this test, but it could not read that request with revoked credentials
and no later reply was delivered. It tests owner-driven membership revoke,
not Peerline-style bilateral contact revocation. The stock host DB accepts
opaque JSON-as-text from the client; the typed allowlist is supplied by the
same scoped helper, not built into stock messaging. A lot of the work here
can therefore be shipped as a capability rather than as a new transport.

Representative one-run service dispatch/storage latency ranged about
1.1–1.9ms per successful operation (excluding importing the application
and creating new processes). Separate-process synthetic stock commands took
about 55–83ms per call in that run, mainly harness process overhead; the
worker helper itself took about 38–74ms inclusive of Node startup both
direct and via stock. Printings are diagnostic data, not evidence about
host-side token costs, daemon transport, relative human time, or WAN.
No live Claude/Codex, persistent daemon, localhost HTTP/MCP adapter,
relay/P2P/NAT, login, account, real service, public push, or global/Mac changes.

The test uses newly minted **synthetic, local-only** room capabilities.
They stay on local pipes/stock database only, and are not logged; no real
credential, session or provider setting is read. Children are started
with sanitized temporary HOME/cwd and `python3 -I -S -B`; parent-supplied
wheel is hash-verified on every invocation. An audit hook blocks Python
socket, subprocess and ctypes events before import. This is not an OS
sandbox proof against malicious packages. Only the hash-pinned official
pure Python wheel's base collaboration code ran, without dependency
resolution, installer scripts, credentials or egress.

## Reproduce

With a merged layout of `benchmarks/coopagents` beside `benchmarks/retry`,
the test resolves the shared helper automatically. Otherwise set
`PEERLINE_RETRY_BENCH` explicitly. The cloud scratch source layout also
recognizes the original sibling `peerline-retry-bench` independently.
In a private scratch directory stage only the exact official wheel:
```sh
curl -q --silent --show-error --fail --proto '=https' \
  --connect-timeout 5 --max-time 15 --max-filesize 700000 \
  'https://files.pythonhosted.org/packages/62/a2/a4cf0511a27cbb6fe2c520a337f173cd2d6b001c2675de79b6edc5ba41a0/coopagents-1.0.0-py3-none-any.whl' \
  -o coopagents-1.0.0-py3-none-any.whl
printf '%s  %s\n' 'abe1d9d7f06a89ef8d369f02283246f372b2443a8e71a601368d3457acb695eb' \
  'coopagents-1.0.0-py3-none-any.whl' | sha256sum -c
COOPAGENTS_PINNED_WHEEL="$PWD/coopagents-1.0.0-py3-none-any.whl" \
  PEERLINE_RETRY_BENCH=/path/to/peerline-retry-bench \
  node --test /path/to/peerline-bench-comparison/compare.test.mjs
```
No installation; don't commit the upstream wheel. If a real team pilot is
authorized later, use a precise same-helper stock baseline first, then ask
whether either human returns to manually relaying data. A transport should
be built only if materially worse setup, reliability, privacy or active-host
delivery is actually observed and cannot be addressed atop stock.
