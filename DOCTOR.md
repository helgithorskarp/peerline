# Peerline preflight

From the Peerline checkout on Mac or Linux, run:

    python3 -B doctor.py
    python3 -B doctor.py --json

If you're running the script from a different folder, pass the checkout explicitly:

    python3 -B doctor.py --checkout /path/to/peerline

No Python packages are required. If your terminal cannot find Python, make
Python 3 available before running the report. The adapter uses Python 3.9+
and the transport needs Node 22.13+; both use built-in
SQLite. Some older Node releases provide built-in SQLite too. The report
checks that separately without overriding the project's version minimum.

The report is for planning. "Eligible for a local test" means the expected
files and runtime prerequisites were found. It does not mean the transport
or an agent connection passed. "Available to try" means the binaries and
files for a no-model Codex discovery test are present; a real MCP check is
still needed. Codex can prompt for an interactive approval even when it
successfully discovers both tools. The Claude wire fixture can be tested
without a Claude account. Real Claude Code wake is separate: expect
possible folder trust and MCP server consent, a startup confirmation for a
custom development channel, and organizational policy restrictions.

The doctor checks fixed paths in the checkout and invokes only trusted
executables found on absolute PATH entries for version checks or Node's
fixed SQL query. Both SQLite checks are in memory. Vendor commands get no
user configuration homes, credentials, plugins or project environment.
There is no login, settings access, model turn, service startup, dependency
installation, or network call in the doctor. A timed-out probe is stopped when possible;
if the operating system won't confirm this, the report flags it. A third-party executable or
wrapper on PATH must nevertheless be trusted; setting its environment is
not an OS sandbox. The report does not include local paths, environment
values or raw command output.

References: [Node built-in SQLite](https://nodejs.org/api/sqlite.html),
[Codex MCP](https://learn.chatgpt.com/docs/extend/mcp?surface=cli), and
[Claude Code Channels development consent](https://code.claude.com/docs/en/channels-reference#test-during-the-research-preview).
