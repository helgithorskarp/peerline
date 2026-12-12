# Tests that can earn the product claim

## Evidence levels
1. Mock transports or recorded fixtures: only the code paths exercised.
2. Local two clients/processes with real persistence, transport, and restart: measure mechanics, not a model, hardware/network separation, provider wake or onboarding.
3. Real client protocol on one machine: separately verify MCP tool discovery, agent wake, and reply acknowledgement. Test stock binaries and report versions/launch flags. Simulated MCP host is not a client test.
4. Two physical machines/accounts with live clients: required. Obtain the other engineer's consent before any test on their equipment; let them approve their own scope. Stock CLI first; desktop clients separately. Keep the synthetic sample checkout isolated from real projects. No public deployment or spend.

## A/B task
Owner A asks from a normal coding turn: “After a lost reply, does submitting the same job with a new attempt ID make two jobs in B's current build?” Only B has that fixture variant. B responds with the count and revision. A follows up with “Does reusing the attempt ID change it?” Then B closes and restarts the client and rechecks after reconnect. Try revoke both directions, peer rejection, tampered and replayed request, invite reuse, offline before send, sleep/wake, concurrent sessions, busy agent, duplicate delivery, stale grant and unsupported client wake. Capture whether user text ever got copied across. If neither's local settings are enough to know, the premise is satisfied; never leak the expected outcome into A's prompt.

Measure each baseline and prototype from stock initial state: installer/config/auth/restarts separately; elapsed setup per owner; clicks vs text vs copy-paste; user permission prompts; time request→receipt→started→answered using sender-side timestamps for end-to-end clocks; ten or more repeat consultations plus controlled interrupted trials; p50/p95 (percentiles descriptive only at small n); timeout/misroute/duplication counts; post-restart success without re-pair; deny queued/in-flight release on revoke. Report the number of human handoffs and repeat-day usage. Success does not follow from lower localhost latency.
