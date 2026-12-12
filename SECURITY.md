# Security status

This is an experimental local prototype, not a security-reviewed network service. Do not expose it to shared or public networks, or attach it to an agent with privileges or sensitive workspaces.

Report concerns privately to the repository owner. Include the part affected and observed behavior, but do not share secret material or private agent transcripts. Do not test against other people's clients or data.

Non-negotiable boundary: a peer's message cannot authorize new access or cause arbitrary commands, network activity, writes, tool calls, or disclosure. Receiving a message, the host acknowledging receipt, and the agent successfully answering are separate events. A revoked contact does not get new deliveries; revocation cannot retract content already retrieved.
