# Peerline — coding-agent collaboration experiment

**Question:** Can I ask my coding agent to check something with the other engineer's agent, then get a trustworthy answer without either human relaying messages or resetting the connection?
**Research outcome:** Standalone messenger development is paused. See the [matched-helper result](docs/product-gate.md#decision-after-the-matched-helper-test).


This is a local development prototype, not a hosted service. Use synthetic data and disposable workspaces; do not point it at real project directories, existing agent sessions, or credentials.

- [Evidence and competitive decision](docs/research.md)
- [Architecture, trust boundaries, and pilot gates](docs/design.md)
- [Measurements and test matrix](docs/test-plan.md)

Success requires real separately authenticated coding clients on separate computers. A local two-process test is not that proof.

## What runs today

Start with [the setup preflight](DOCTOR.md): `python3 -B doctor.py`.

- [Transport spike](spikes/transport/PROTOTYPE.md): separate clients, one-time invitation,
  local encrypted mailbox, named contact, bounded fixture replies and revocation.
  Run `cd spikes/transport && npm test` with Node 22.13+.
- [Host spikes](spikes/hosts/README.md): scoped sender tools, fixed Claude wake wire,
  and inbox tool discovery by a real Codex app-server without model inference.
  Run `cd spikes/hosts && python3 test_adapter.py && python3 test_sender.py`.
- [Scoped diagnostic](spikes/transport/DIAGNOSTIC.md): compare two fixture facts without sharing a workspace.
- [Test evidence](docs/results.md) and [head-to-head benchmark](docs/benchmark.md): measured and unverified claims kept separate.

This does not yet provide autonomous model-to-model operation or a cross-network
installation. No model API keys are needed by any included test.

For an isolated stock Codex fixture, see [the operator pilot](PILOT.md). No current accounts or settings are imported.
