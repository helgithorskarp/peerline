# Run the synthetic Iroh pilot

After staging the [pinned native dependency](spikes/iroh/RESULT.md) in this
trusted checkout, run from the checkout root:

    python3 -B pilot.py --no-auth

Append --json for a redacted machine-readable result. The launcher does not
download packages. With no dependency it explains the prerequisite and exits.

One invocation checks local prerequisites, creates two new disposable
identities, stages and approves only the fixed synthetic pair, binds the
receiver to loopback, and writes an isolated Codex profile. It verifies that
stock Codex discovers the single side-effecting Peerline tool. A separate raw
MCP test sends one typed synthetic check over real direct Iroh and validates
its reply. This separate test does not answer an approval prompt or invoke a
coding model. Neither process uses your current settings, session, login, or
provider credentials. The temporary profiles, pair material and child processes
are cleaned on normal completion or interruption. A forced kill/power loss
can leave private temporary files; do not use real peer data in this harness.

## Test native Codex separately

    python3 -B pilot.py --operator

Use a real terminal. Read the printed instructions. The launcher does not
invoke login or pass a model prompt. If needed, manually use the vendor's
normal sign-in with the temporary profile before opening the session.
Type START to open blank stock Codex in the disposable workspace and start
the one-shot 120-second receiver window. Submit the printed fixture question
yourself and approve only the exact native prompt for the single
peer_check request with node_major_compatible. Do not approve anything
persistently. Shell and web search are disabled in this temporary profile.

This launcher reduces local test setup. Its synthetic approvals
do not model two humans' consent, and its loopback calls do not demonstrate
two computers, two accounts, Claude wake, a live model response, or
comparative onboarding. Both real peers still have to verify and approve
each other's identities independently.
