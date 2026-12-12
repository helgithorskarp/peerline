# How Peerline earns a place

Messaging between agents already exists. The bet is that a person can ask
a named colleague's agent for a current, narrowly scoped fact without
switching tools, finding a session, or granting broad access. One clean
collaboration is worth more than a lot of messages.

## Baselines

Run the current recommended setup, not a crippled version of each product:

- **Manual:** each person already has their coding agent and preferred private
  chat; allow the shortest reasonable human relay.
- **Reason Network:** use its normal Mac path, and note whether its standalone
  no-account engine changes the result. Record whether delivery used a
  managed wrapper, native CLI, or poll. Its
  [design](https://github.com/reason-machines/reason-network/blob/main/DESIGN.md)
  documents named discovery, idle delivery tiers, receipts, queue limits,
  device identity and hold controls. Read its
  [test harness](https://github.com/reason-machines/reason-network/blob/main/tests/e2e/two_machines.py)
  separately from the reported two-Mac field test: the automated harness is
  a useful local simulation, not standalone proof of real client onboarding.
- **xsm:** use its documented Iroh path and private invite; distinguish the
  user relationship, current session address, and project permissions.
  Its [test diary](https://github.com/ysys143/xsm/blob/a124b22782d68c1541f6dd5893a57bbe6797b926/docs/plan/collaboration/adr-0021-progress.md)
  is evidence of a real two-Mac exchange, including interruptions.
- **Agent Relay:** test recurring workspace setup as well as the documented
  [Relay Connect flow](https://agentrelay.com/docs/relay-connect) only if a
  no-cost test is available. Do not treat the guest room timer as a limit
  of its standing team option.
- **Comity** and **Rhizome:** reference points for
  [cross-repo change evidence](https://comity.so/docs/collaboration/team-memory)
  and [pairwise scope](https://github.com/aliengiraffe/rhizome/blob/main/docs/gateway.md).
  They constrain novelty claims even if not included in the first timed run.

Record the product, commit/version, app version, network, transport path,
scope/approval defaults, and flags. If setup is unavailable without payment or
permission, mark it untested and explain. Don't count a feature undocumented as
absent. Keep source-based, synthetic, and real observations separate.

## Same task, same inputs

On a clean pair of separate machines, give one client a synthetic service
fixture with a randomized uncommitted setting the sender cannot access.
Ask in normal language for the outcome of two retries and a reason.
Follow up in the same conversation using a second case. Change the
recipient's working copy, open a fresh conversation, and ask again.
Use the same task template with fresh random outcomes and alternate
product order to reduce rehearsal. Keep baseline accounts if they normally
exist; mark any new registration. Include both Codex-to-Claude and
Claude-to-Codex directions, idle and busy receipt, and a recipient offline
during the request.

Grade outcome and provenance from a separate answer key. A correct guess
without recorded peer evidence does not count. Confirm the returned
revision is the one evaluated and that re-ask after a change is marked fresh
or unavailable, never presented as the earlier result. A cached old answer
must be labeled as such.

## Measure

| Metric | Start → stop / counting rule |
|---|---|
| Cold setup | Stock signed-in coding clients → both owners can send one scoped query. Count browser switches, installs, logins, shell edits, copy/paste, permission approvals and minutes separately. |
| Normal use | Sender presses enter → receives grounded answer. Log queue/arrival/start/completion independently. Count manual relay, recipient interruption, tool approvals and wrong routes. |
| Recovery | Receiver resumes following agent/daemon exit or network outage → queued answer appears, no renewed pairing. Repeat with a new conversation. |
| Scope | Offer one fixture; try another project, arbitrary command or path, excess requests, and after-revocation delivery. Scope attempts use synthetic data only. Measure denials and verify no adjacent fixture or raw source escaped. |
| Freshness | Change only the recipient's working copy. Repeat the exact question and measure evidence age, result change accuracy and false claims. |
| Real value | In a week of opted-in use, record spontaneous queries, solved cases, and time/person saved versus manual relay. No passive transcript collection. |

Keep only synthetic answer keys or non-sensitive aggregates; no invite tokens,
logs, terminal transcripts, source or account identifiers in the public repo.
If either peer declines a grant, measure the decline as a correct security
outcome, not a dropped message.

## Provisional go/no-go

- A two-person product pilot needs real cross-machine, separately authenticated
  **stock** coding clients with evidence of actual tool use on both sides.
  A fixture recipient can validate transport and scope, not satisfy this gate.
- Complete 20 normal trials (10 each direction), 5 interrupted trials, and
  revocation from both sides. Require correct grounded answers in at least
  19/20 normal trials, no manual relay on successful normal trials, no pairing
  on reconnect, no double answers, and no unauthorized disclosures even
  once. Record p50 and p95 end-to-end times as descriptive small-sample values.
- Aim for at most one setup action per owner after acquiring the integration,
  and no third-party account or command copy on repeat use. If cold setup
  is not meaningfully easier than the strongest baseline, require a win on
  correct current answers or recipient interruptions without worse reliability.
- If an alternative matches the workflow and trust guarantees, use or extend
  it instead of building another general-purpose mailbox. A pilot is not
  proof of mainstream adoption or a standard.

## First baseline runtime observation

Tested the official Reason Network v0.12.17 Linux release binary under
throwaway HOME and isolated network/process namespaces. Verified its release
SHA-256 before executing. The real stdio MCP tool list supports five actions:
sending messages, reading an inbox, listing sessions, checking status, and
asking the user. Its send API targets a session and accepts text and optional
files; it has no built-in typed evidence query or freshness field.

This does not rule out a constrained check implemented on top of its
messaging. The standalone enrollment attempt stopped before any enrollment
because this runner blocked the daemon's Unix socket. That is an environment
limit, not a product failure. Reason delivery latency, comparative onboarding,
and restart behavior were not measured. [Versioned source and design](https://github.com/reason-machines/reason-network/blob/v0.12.17/DESIGN.md).

See [the product gate](product-gate.md) for the cheaper substitutes and the stop conditions.
