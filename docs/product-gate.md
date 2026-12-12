# Product gate: what is worth building?

**Stop expanding the standalone messenger.** Good competitors already offer
persistent agent-to-agent conversations. The local code is a way to test a
narrower idea, not a reason to start a company or replace a good tool.

## The experience to test

“Can I remove this workaround yet?” or “Tell me once when the test that
failed here passes with your unpushed fix.” After owners approve one check,
the first person can go back to work. An answer gives the result, what was
checked, and whether it still applies. If the case, environment, working
copy or sharing grant changed, do not send a false green. A local pass does
not mean deployed or approved to merge.

The [retry fixture](../benchmarks/retry) proves that the benchmark can assign
two separate facts, keep the same synthetic commit while changing private
behavior, and score a claim independently. It does not prove that either
agent woke, that a real worktree was inspected, or that anybody wants this.

## Give alternatives a fair test

1. **An approved one-line run summary.** Does a past result answer the question
   without needing the other computer online? For shared work run a CI or
   contract check first. A stale summary must identify itself.
2. **[Coopagents](https://pypi.org/project/coopagents/1.0.0/) or
   [Reason](https://github.com/reason-machines/reason-network) plus the exact
   same scoped check.** Coopagents already documents encrypted peer
   communication, no separate account and persistent memberships. Its
   [v1 HTTP actions](https://github.com/Weichenleeeee123/coopagents/blob/v1.0.0/src/coordination_http.py)
   look capable of carrying the same result to a consumer that enforces
   the check outside the model. This has not been run as a comparative trial.
   Do not claim accountless pairing, direct transport or agent messaging
   is new.
3. **Peerline.** Test the direct fixture only as an alternative route for the
   same result. Note whether it avoids approving a whole room or repeating a
   setup action. A trust difference matters only if users value it and the
   application really enforces it.

[Comity](https://comity.so/docs/collaboration/wait-for) already offers waiting
on answered questions and shared project activity. A reason to switch would
have to be a correct, one-time answer about the **same case in a private
working copy**, after a restart, with less effort. Waiting and structured
messages on their own are not differentiation.

## Cutoffs

- First verify that each stock host can perform its side of one synthetic
  query with normal approvals. Record all steps, failures and interruptive
  prompts. Then try two consenting people on two machines and accounts.
- Look for spontaneous reuse in five ordinary working days. Compare both
  people's setup and active minutes, time to the next correct action, false
  passes, wrong-project answers and unauthorized disclosures. A suggested
  bar is five uses over three days and at least 30% less combined active
  work than the best baseline, including setup. This is a proposed bar,
  not observed evidence.
- If a summary or CI answers the real cases, drop the network. If the
  scoped check on an existing transport ties, keep the check, not the
  messenger. If there is no spontaneous use, stop. An unrelated team
  repeating the benefit is stronger evidence than a successful family
  demo or a synthetic benchmark.

## Decision after the matched-helper test

**Stop standalone messenger development.** The
[reproducible comparison](../benchmarks/coopagents) found that the unchanged
Coopagents 1.0.0 collaboration service and our direct control produced the
same typed synthetic answers before and after the local change, with the
same committed head. The existing service kept replies on the request across
process restarts and denied the revoked peer's subsequent read/reply.
An approved summary also got the correct answer once refreshed. This
removes the technical reason to build a separate network for that check.

The comparison was local, no model, no stock provider integration, no
real-world onboarding or use. It is not evidence that an incumbent is
universally easier, or that users want the remaining helper. Do not expand
the network to find a use case. Revisit a one-shot checked answer only when
there is a real recurring blocker an existing summary or check does not
cover, and let it ride an existing connection first.
