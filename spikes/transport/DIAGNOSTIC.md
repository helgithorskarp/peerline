# Share the verdict, not the workspace

The narrow pilot asks **"Does your local runtime satisfy this project's minimum?"**
The owner opts in to one peer and one designated local JSON snapshot. The
responder reads that specific snapshot on demand for new authorized requests.
It never reads a remote-specified path, starts a shell, calls an LLM, watches
a repo or sends raw source, transcript, environment variables or filenames.

Example fixture (synthetic; update the time and fields to local approved facts):

```json
{
  "check": "node_major_compatible",
  "revision": "02893030b0faac4802dac670836ecf8a6bf27125",
  "observedAt": "2026-12-12T22:55:00.000Z",
  "actualMajor": 20,
  "minimumMajor": 22
}
```

- Recipient starts `node client.mjs serve-check alice local.json` with the
  existing paired state. The grant covers only that contact and check.
- Requester uses `node client.mjs ask bob diagnostic`, then `node client.mjs
  wait bob REQUEST_ID`. Receipt discloses majors, claimed revision and claimed
  observation timestamp, verdict, and two SHA-256 digests.
- Update the authorized snapshot atomically (replace the regular file at the
  same selected local path, not a symlink). The recipient does not auto-update
  its observation time just because somebody asked; that would falsely imply
  the runtime facts had been collected again.
- Request again and run `node client.mjs compare bob OLD_ID NEW_ID [MAX_AGE_SECS]`.
  Comparison separates boolean verdict change, input change, revision change
  and observation change. Revision-only change is not a changed verdict.
  There's no background comparison job or watcher.
- Either participant can revoke. Already delivered diagnostic receipts cannot
  be recalled. Stopping the local responder closes the opt-in independently.

## Verification boundary

The receiving client checks that the authorized encrypted envelope is valid and
the disclosed inputs reproduce the verdict and both hashes. It also checks
whether the **claimed observation** is recent (default five minutes) or more
than 30 seconds in the future. A consistent result isn't proof the other
machine executed Node or really checked out that revision: the revision,
numeric inputs and observation time are assertions by the paired peer.
An authenticated receipt is also not transferable proof for outsiders.
A later milestone needs trusted local evidence collection; that should be an
owner-invoked check with a published allowlist, not unconstrained remote shell.

The integration tests cover stale reads, rechecking a revised fixture, an actual
result change, another paired contact denied, extra remote input rejected, and
revocation. These tests use local process isolation and synthetic fixtures.
