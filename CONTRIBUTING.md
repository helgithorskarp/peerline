# Working on Peerline

- Keep commits small and separable. If delivery, authorization, encryption, or tool permissions change, include an automated test and a short design note. No force-pushes to the shared branch.
- Run the package tests from a clean checkout. Label test scope precisely: fixture, actual client protocol, model turn, or two physical machines.
- Use only synthetic fixtures in this repository. Never add credentials, private keys, pairing material, state databases, logs, transcripts, proprietary code, personal data, or device addresses.
- No remote shell, arbitrary peer-supplied paths, permission relay, or opening production endpoints in the prototype. Get a second review before enabling cross-network exposure or shipping any release.
- Do not silently change global client configuration. Use disposable directories and project-local integration for development.
- No hosted deployment or telemetry; no access to other people's machines without their active opt-in.

Changes to `main` go through a pull request with passing macOS and Linux tests.
Use an imperative commit summary that describes what the change does.
