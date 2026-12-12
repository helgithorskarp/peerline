# Synthetic product benchmark: would my retry create a duplicate against your unpushed change?

Assumption: the first request committed a side effect, but its response was
lost. The initiating producer knows whether it retries, whether it reuses
its idempotency key, whether the retry lands under the same tenant, and when
it retries. The recipient consumer knows the still-private dedupe policy its
local fixture currently models: disabled, client-key based, or stable job-ID
based; global or tenant-scoped; a 30 s or 120 s live window. A record expires
exactly at the boundary. The caller cannot infer the answer from a committed
version, because the fixture's synthetic HEAD deliberately does not change.

## Run

```sh
node --test benchmark.test.mjs
```

Needs Node 22.13+ and Python 3. No dependencies, model calls, checkout, Git,
external installation, credentials or network. Tests create independent
mode-0700 producer, consumer and scorer directories, assign private fixture
values **after** those role slots exist, then launch actual independent
processes with distinct cwd. Only structured producer query is piped to
consumer. The consumer has its own predefined fixture file in its local
directory; the remote query cannot choose a path, command, check, exact
key, data store, unrestricted delay argument or free text. The harness
transfers stdout/stdin explicitly; this is not an Iroh, remote agent, or
host filesystem-sandbox test. Separate fixture directories do not
security-isolate two processes owned by the same OS user.

The result is exactly `duplicate`, `deduped`, or `not_retried`, with an
allowlisted reason (`dedupe_disabled`, `key_changed`, `partition_changed`,
`window_expired`, `matching_record`, or `no_retry`). Receipt binds the
request, synthetic committed HEAD, opaque current snapshot revision, claimed
observation time, verdict and reason to a stable decision digest. It does
not reveal the consumer's policy settings or its private snapshot nonce.
Changing policy under an unchanged committed HEAD changes the evidence;
for an update the watch-free harness explicitly asks again. The fixture
contains no actual unpushed source or data.

The independent Python answer-key scorer simulates commits over two
arrivals into a synthetic expiry ledger, predicts verdict/reason and
recomputes expected evidence from a private oracle directory.
It imports neither Node worker nor benchmark predicate. The worker's
answer is not the oracle; mismatched output or stale underlying snapshot
produces nonzero scoring status. Score only redacted verdict/reason and
consistency metadata, never print oracle fixtures.

## Adapter seam

`worker.mjs producer LOCAL_DIR` emits one canonical typed query.
`worker.mjs consumer OWNER_APPROVED_LOCAL_DIR` reads one JSON query frame
via stdin (max 256 bytes) and emits a typed result. Node callers can use
`inspectReceipt(query,result)` from `protocol.mjs` to reject unknown fields,
invalid proof fields, wrong request token/mismatched digest, or classify
timestamp as fresh/stale/future without forwarding raw content. The digest
proves consistency with the visible claim, not honesty, checkout, or
execution on the remote machine; the independent oracle can judge synthetic
truth only during the benchmark. A future host should bind this one check
to a local contact/grant and scope the local producer reader similarly.
Replace the current synthetic inputs only after explicit owner opt-in and
measurable need. This slice deliberately does not change the Iroh bridge.
