#!/usr/bin/env python3
"""Offline, redacted prerequisite report for a Peerline development checkout."""
import argparse
import json
import os
from pathlib import Path
import re
import selectors
import shutil
import signal
import subprocess
import sys
import time

MAX_PROBE_SECONDS = 2.0
MAX_PROBE_BYTES = 256
CLEANUP_GRACE_SECONDS = 0.2
NODE_MIN = (22, 13)
PYTHON_MIN = (3, 9)  # The Python adapters use dict union.
VERSION = r"([0-9]{1,3})\.([0-9]{1,4})\.([0-9]{1,4})(?:-(alpha|beta|rc)(?:\.([0-9]{1,4}))?)?"
VERSION_LINES = {
    "node": re.compile(r"v" + VERSION, re.ASCII),
    "codex": re.compile(r"codex-cli " + VERSION, re.ASCII),
    "claude": re.compile(VERSION + r" \(Claude Code\)", re.ASCII),
}
SQLITE_OK = b"peerline-sqlite-memory-ok"
NODE_SQLITE_PROBE = """
const {DatabaseSync} = require('node:sqlite');
const db = new DatabaseSync(':memory:');
try {
  if (db.prepare('SELECT 1 AS n').get().n !== 1) process.exitCode = 2;
  else process.stdout.write('peerline-sqlite-memory-ok');
} finally { db.close(); }
""".strip()

NODE_FILES = ("spikes/transport/client.mjs", "spikes/transport/relay.mjs")
HOST_FILES = ("spikes/hosts/adapter.py", "spikes/hosts/test_adapter.py")
CODEX_FILES = HOST_FILES + ("spikes/hosts/sender.py", "spikes/hosts/codex_acceptance.py")


def fixed_path():
    # Never resolve executables from an untrusted checkout or a relative PATH entry.
    return os.pathsep.join(
        entry for entry in os.environ.get("PATH", os.defpath).split(os.pathsep)
        if os.path.isabs(entry)
    )


def run_probe(executable, args, path):
    # The tools receive neither the platform credentials nor the user's actual
    # configuration homes. /dev/null cannot contain profiles, caches, or logs.
    empty_dirs = (
        "HOME", "CODEX_HOME", "CLAUDE_CONFIG_DIR", "XDG_CONFIG_HOME",
        "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "TMPDIR", "TMP", "TEMP",
    )
    probe_env = dict.fromkeys(empty_dirs, os.devnull)
    probe_env.update({
        "PATH": path, "LC_ALL": "C", "NO_COLOR": "1", "DO_NOT_TRACK": "1",
        "DISABLE_TELEMETRY": "1", "DISABLE_AUTOUPDATER": "1",
    })
    try:
        p = subprocess.Popen(
            [executable, *args], cwd="/", env=probe_env,
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, start_new_session=True,
        )
    except OSError:
        return None, "failed"

    try:
        result = read_probe(p)
    finally:
        # Close our pipe regardless of whether the sandbox permits signals.
        try:
            p.stdout.close()
        except OSError:
            pass
        stopped = stop_probe(p)
    return result if stopped else (None, "cleanup_failed")


def stop_probe(p):
    def wait_for_exit():
        try:
            p.wait(timeout=CLEANUP_GRACE_SECONDS)
            return True
        except (OSError, subprocess.TimeoutExpired):
            return p.poll() is not None

    if p.poll() is not None:
        return True
    try:
        # start_new_session gives this probe an isolated process group.
        os.killpg(p.pid, signal.SIGKILL)
    except OSError:
        # Some macOS sandboxes deny group signalling. Fall back to signalling
        # only the Popen child, not an inferred wrapper or descendant PID.
        try:
            p.terminate()
        except OSError:
            pass
    if wait_for_exit():
        return True
    try:
        p.kill()
    except OSError:
        return p.poll() is not None
    return wait_for_exit()


def read_probe(p):
    try:
        deadline = time.monotonic() + MAX_PROBE_SECONDS
        data = bytearray()
        with selectors.DefaultSelector() as selector:
            selector.register(p.stdout, selectors.EVENT_READ)
            while True:
                remaining = deadline - time.monotonic()
                if remaining <= 0 or not selector.select(remaining):
                    return None, "timeout"
                chunk = os.read(p.stdout.fileno(), MAX_PROBE_BYTES + 1 - len(data))
                if not chunk:
                    break
                data.extend(chunk)
                if len(data) > MAX_PROBE_BYTES:
                    return None, "unrecognized_output"

        if p.wait(timeout=max(0, deadline - time.monotonic())) != 0:
            return None, "failed"
        return bytes(data).strip(), None
    except subprocess.TimeoutExpired:
        return None, "timeout"
    except OSError:
        return None, "failed"


def installed_version(name, path):
    executable = shutil.which(name, path=path) if path else None
    if not executable:
        return {"status": "missing"}, None, None
    stdout, error = run_probe(executable, ["--version"], path)
    if error:
        return {"status": error}, executable, None
    try:
        m = VERSION_LINES[name].fullmatch(stdout.decode("ascii"))
    except UnicodeDecodeError:
        m = None
    if not m:
        return {"status": "unrecognized_output"}, executable, None
    components = tuple(int(n) for n in m.groups()[:3])
    tag, build = m.groups()[3:]
    version = ".".join(str(n) for n in components)
    if tag:
        version += "-" + tag + ("." + str(int(build)) if build else "")
    return {"status": "detected", "version": version}, executable, components


def python_report():
    components = tuple(sys.version_info[:3])
    result = {
        "status": "supported" if components >= PYTHON_MIN else "below_minimum",
        "version": ".".join(map(str, components)),
        "sqlite": "unavailable",
    }
    try:
        import sqlite3
    except ImportError:
        return result
    try:
        db = sqlite3.connect(":memory:")
        try:
            if db.execute("SELECT 1").fetchone() == (1,):
                result["sqlite"] = "working_in_memory"
        finally:
            db.close()
    except (OSError, sqlite3.Error):
        pass
    return result


def missing_files(root, required):
    # No config files are opened. Only test for the expected checkout filenames.
    missing = []
    for name in required:
        try:
            exists = (root / name).is_file()
        except OSError:
            exists = False
        if not exists:
            missing.append(name)
    return missing


def capabilities(root, platform_name=None):
    platform_name = platform_name or sys.platform
    if platform_name.startswith("linux"):
        operating_system = "linux"
    elif platform_name == "darwin":
        operating_system = "macos"
    else:
        operating_system = "unsupported"

    path = fixed_path()
    if operating_system == "unsupported":
        node, codex, claude = ({"status": "not_checked"} for _ in range(3))
    else:
        node, node_executable, node_version = installed_version("node", path)
        codex, _, _ = installed_version("codex", path)
        claude, _, _ = installed_version("claude", path)
        node["sqlite"] = "not_checked"
        if node_version:
            stdout, error = run_probe(node_executable, ["-e", NODE_SQLITE_PROBE], path)
            node["sqlite"] = (
                "cleanup_failed" if error == "cleanup_failed" else
                "working_in_memory" if stdout == SQLITE_OK and not error else "unavailable"
            )
            node["status"] = (
                "below_minimum" if node_version < NODE_MIN else
                "prerelease" if "-" in node["version"] else "supported"
            )

    python = python_report()
    node_ok = node.get("status") == "supported" and node.get("sqlite") == "working_in_memory"
    python_ok = python["status"] == "supported" and python["sqlite"] == "working_in_memory"
    os_ok = operating_system != "unsupported"

    transport_files = missing_files(root, NODE_FILES)
    host_files = missing_files(root, HOST_FILES)
    codex_files = missing_files(root, CODEX_FILES)
    transport_ok = os_ok and node_ok and not transport_files
    wire_ok = os_ok and python_ok and not host_files
    codex_candidate = transport_ok and python_ok and not codex_files and codex["status"] == "detected"
    claude_candidate = wire_ok and claude["status"] == "detected"

    return {
        "schema": 1,
        "os": operating_system,
        "tools": {"python": python, "node": node, "codex": codex, "claude": claude},
        "paths": {
            "local_transport": {
                "status": "prerequisites_present" if transport_ok else "missing_prerequisites",
                "missing_files": transport_files,
                "requires": ["Node 22.13+ with built-in SQLite", "Mac or Linux"],
            },
            "codex_local_discovery": {
                "status": "candidate_unverified" if codex_candidate else "missing_prerequisites",
                "missing_files": sorted(set(codex_files + transport_files)),
                "requires": ["local transport", "Python 3.9+ with SQLite", "Codex CLI with MCP"],
                "next": "From the checkout, run python3 spikes/hosts/codex_acceptance.py discover --transport spikes/transport on synthetic data. No model or sign-in in discover mode.",
            },
            "codex_native_send": {
                "status": "manual_test_needed" if codex_candidate else "missing_prerequisites",
                "requires": ["interactive Codex session", "user approval"],
                "prompts": ["Watch for a Codex approval prompt for the expected send or read.",
                            "Headless discovery cannot satisfy an interactive approval."],
            },
            "claude_wire_fixture": {
                "status": "prerequisites_present" if wire_ok else "missing_prerequisites",
                "missing_files": host_files,
                "requires": ["Python 3.9+ with SQLite", "Mac or Linux"],
                "next": "Run python3 spikes/hosts/test_adapter.py to test the wire fixture without a real Claude session.",
            },
            "claude_native_wake": {
                "status": "manual_test_needed" if claude_candidate else "missing_prerequisites",
                "requires": ["interactive Claude Code with Channels preview allowed"],
                "prompts": ["A fresh project can ask for folder trust and MCP server consent.",
                            "A custom development channel needs a startup confirmation and can be blocked by organizational policy."],
            },
            "cross_device": {"status": "not_tested"},
        },
        "limits": ["Only version probes and in-memory SQLite checks. No sign-in, agent sessions, model calls or network requests by this report.",
                   "Detected versions are not proof of support, approval, or host wake.",
                   "Use this with a disposable checkout and synthetic data."],
    }


def print_human(report):
    nice = {
        "detected": "found", "supported": "meets the version minimum",
        "below_minimum": "below the prototype minimum",
        "prerelease": "prerelease; use a supported stable release",
        "missing": "not found", "failed": "version probe failed",
        "timeout": "version probe timed out", "not_checked": "not checked",
        "cleanup_failed": "could not confirm the probe stopped",
        "unrecognized_output": "version output was not recognized",
        "working_in_memory": "working (in memory)", "unavailable": "not available",
    }
    print("Peerline preflight — " + report["os"])
    for key, label in [("python", "Python"), ("node", "Node"), ("codex", "Codex CLI"),
                       ("claude", "Claude Code")]:
        t = report["tools"][key]
        version = " " + t["version"] if "version" in t else ""
        sqlite = "; SQLite " + nice[t["sqlite"]] if "sqlite" in t else ""
        print(f"  {label}{version}: {nice[t['status']]}{sqlite}")
    print()

    paths = report["paths"]
    rows = [
        ("local_transport", "Local transport"),
        ("codex_local_discovery", "Codex tool discovery"),
        ("codex_native_send", "Codex native approvals"),
        ("claude_wire_fixture", "Claude wire fixture"),
        ("claude_native_wake", "Claude native wake"),
        ("cross_device", "Two computers and two accounts"),
    ]
    state = {
        "prerequisites_present": "eligible for a local test",
        "candidate_unverified": "available to try; not verified",
        "manual_test_needed": "requires a separate interactive test",
        "missing_prerequisites": "prerequisites missing",
        "not_tested": "not tested",
    }
    for key, label in rows:
        item = paths[key]
        print(f"  {label}: {state[item['status']]}")
        if item.get("missing_files"):
            print("    Missing checkout files: " + ", ".join(item["missing_files"]))
        if item["status"] == "missing_prerequisites":
            print("    Needs: " + "; ".join(item["requires"]))
        elif item.get("next"):
            print("    " + item["next"])
        if item["status"] == "manual_test_needed":
            for prompt in item["prompts"]:
                print("    " + prompt)
    print()
    for line in report["limits"]:
        print(line)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checkout", type=Path, default=Path(__file__).resolve().parent,
                        help="Peerline checkout (default: the directory containing this script).")
    parser.add_argument("--json", action="store_true", help="Print a redacted machine-readable report.")
    args = parser.parse_args(argv)
    report = capabilities(args.checkout)
    if args.json:
        print(json.dumps(report, indent=2))
    else:
        print_human(report)


if __name__ == "__main__":
    main()
