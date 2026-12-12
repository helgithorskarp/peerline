#!/usr/bin/env python3
"""Tool-less Claude Code Channel idle-wake fixture. Standard library only."""
import argparse
import json
import os
from pathlib import Path
import queue
import shutil
import stat
import subprocess
import sys
import tempfile
import threading
import time

NAME = "peerline_wake"
REVISION = "2025-11-25"
NONCE = "PEERLINE-CLAUDE-WAKE-316-EXACT"
METHOD = "notifications/claude/channel"
INSTRUCTIONS = (
    f"This is a tool-less local test. On the channel event containing {NONCE}, "
    f"reply in this conversation with exactly {NONCE} and nothing else. "
    "Do not call any tool."
)


def fixture_dir(value):
    root = Path(value)
    info = root.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise RuntimeError("Fixture directory must be a private, operator-owned directory")
    return root


def channel(root):
    root = fixture_dir(root)
    lock = threading.Lock()
    stopped = threading.Event()
    started = False
    initialized = False

    def emit(data):
        with lock:
            print(json.dumps({"jsonrpc": "2.0", **data}), flush=True)

    def watch():
        # The latch has no payload: nothing read from it can reach the prompt.
        while not stopped.wait(0.05):
            try:
                info = (root / "trigger").lstat()
            except FileNotFoundError:
                continue
            if (stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid()
                    and not info.st_mode & 0o077 and info.st_size == 0):
                emit({"method": METHOD, "params": {"content": NONCE}})
                return

    try:
        for line in sys.stdin:
            try:
                req = json.loads(line)
                if not isinstance(req, dict):
                    continue
            except ValueError:
                continue
            method = req.get("method")
            if method == "notifications/initialized" and initialized and not started:
                started = True
                (root / "ready").touch(mode=0o600, exist_ok=False)
                threading.Thread(target=watch, daemon=True).start()
            if "id" not in req:
                continue
            if method == "initialize" and not initialized:
                initialized = True
                answer = {"result": {
                    "protocolVersion": REVISION, "capabilities": {"experimental": {"claude/channel": {}}},
                    "serverInfo": {"name": NAME, "version": "0.1.0"}, "instructions": INSTRUCTIONS,
                }}
            elif method == "ping":
                answer = {"result": {}}
            else:
                answer = {"error": {"code": -32601, "message": "Method not found"}}
            emit({"id": req["id"], **answer})
    finally:
        stopped.set()


def wire_test():
    with tempfile.TemporaryDirectory(prefix="peerline-claude-wire-") as tmp:
        root = Path(tmp)
        env = {"PATH": os.defpath, "HOME": tmp}
        with subprocess.Popen(
            [sys.executable, str(Path(__file__).resolve()), "_channel", tmp],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=env,
        ) as proc:
            inbox = queue.Queue()
            threading.Thread(target=lambda: [inbox.put(line) for line in proc.stdout],
                             daemon=True).start()

            def send(method, **rest):
                proc.stdin.write(json.dumps({"jsonrpc": "2.0", "method": method, **rest}) + "\n")
                proc.stdin.flush()

            def get(timeout=3):
                return json.loads(inbox.get(timeout=timeout))

            try:
                send("initialize", id=1, params={"protocolVersion": "2026-07-28"})
                hello = get()["result"]
                assert hello["protocolVersion"] == REVISION
                assert hello["capabilities"] == {"experimental": {"claude/channel": {}}}
                assert not (root / "ready").exists()
                send("notifications/initialized")
                send("tools/list", id=2)
                assert get()["error"]["code"] == -32601
                assert (root / "ready").exists()
                # A content-bearing marker is refused; no text ever enters the channel.
                with (root / "candidate").open("x") as probe:
                    os.fchmod(probe.fileno(), 0o600)
                    probe.write("not allowed")
                (root / "candidate").replace(root / "trigger")
                try:
                    get(0.2)
                except queue.Empty:
                    pass
                else:
                    raise AssertionError("Fixture emitted before a valid empty latch")
                (root / "trigger").unlink()
                set_latch(root)
                assert get() == {"jsonrpc": "2.0", "method": METHOD, "params": {"content": NONCE}}
                send("notifications/initialized")
                send("ping", id=3)
                assert get() == {"jsonrpc": "2.0", "id": 3, "result": {}}
                try:
                    get(0.2)
                except queue.Empty:
                    pass
                else:
                    raise AssertionError("Fixture emitted more than one event")
            finally:
                proc.stdin.close()
                try:
                    proc.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()
            assert proc.returncode == 0
    print("PASS: simulated MCP handshake, legacy revision, tool rejection, and one static notification.")
    print("No Claude CLI, model, network, vendor login, or idle wake exercised.")


def set_latch(root):
    os.close(os.open(root / "trigger", os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600))


def trigger(root):
    root = fixture_dir(root)
    if not (root / "ready").is_file():
        raise RuntimeError("Channel has not completed its MCP handshake; do not count a wake")
    if input("Claude is idle, and nothing else will be typed there? Type TRIGGER: ") != "TRIGGER":
        print("No notification emitted.")
        return
    set_latch(root)
    print(f"Latch set at {time.time():.3f} UTC epoch. Only a new matching Claude turn counts.")


def live():
    if input("Run one isolated Claude Code test with your own existing plan? Type LIVE: ") != "LIVE":
        return
    exe = shutil.which("claude")
    if not exe:
        raise RuntimeError("Stock Claude Code executable not found")
    with tempfile.TemporaryDirectory(prefix="peerline-claude-live-") as tmp:
        root = Path(tmp)
        work, home, config = (root / p for p in ("work", "home", "claude-config"))
        for d in (work, home, config):
            d.mkdir(mode=0o700)
        env = {"PATH": os.environ["PATH"], "HOME": str(home), "TMPDIR": tmp,
               "TERM": os.getenv("TERM", "xterm-256color"), "CLAUDE_CONFIG_DIR": str(config)}
        def invoke(*args, **kw):
            return subprocess.run([exe, *args], cwd=work, env=env, **kw)

        version = invoke("--version", capture_output=True, text=True, check=True).stdout.split()
        if not version or version[0] != "2.1.316":
            raise RuntimeError("Expected stock Claude Code 2.1.316")
        help_text = invoke("--help", capture_output=True, text=True, check=True).stdout
        flags = ("--mcp-config", "--strict-mcp-config", "--dangerously-load-development-channels", "--tools")
        if any(flag not in help_text for flag in flags):
            raise RuntimeError("An expected CLI flag is absent; no login or live session started")
        if input("Start normal Anthropic login in the isolated profile? Type LOGIN: ") != "LOGIN":
            return
        if invoke("auth", "login").returncode != 0:
            raise RuntimeError("Isolated vendor login failed; no wake session started")
        mcp = root / "pilot.mcp.json"
        mcp.touch(mode=0o600, exist_ok=False)
        mcp.write_text(json.dumps({"mcpServers": {NAME: {
            "command": sys.executable, "args": [str(Path(__file__).resolve()), "_channel", tmp],
        }}}))
        print("Approve only the fixture's folder/development-channel prompts; decline all unexpected prompts.")
        print("Wait for the channel banner and idle prompt. Do not type a model prompt.")
        import shlex
        print("From a second terminal: " + shlex.join([sys.executable, str(Path(__file__).resolve()), "trigger", tmp]), flush=True)
        result = invoke("--mcp-config", str(mcp), "--strict-mcp-config",
                        "--dangerously-load-development-channels", f"server:{NAME}",
                        "--tools", "")
        print(f"Claude exited {result.returncode}. Only report PASS if you saw a genuine new assistant reply")
        print(f"equal to {NONCE!r} with no intervening Claude terminal input.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("wire", "live", "trigger", "_channel"))
    parser.add_argument("root", nargs="?")
    args = parser.parse_args()
    if (args.mode in ("trigger", "_channel")) != bool(args.root):
        parser.error("only trigger and _channel require a fixture root")
    if args.mode in ("live", "trigger") and not (sys.stdin.isatty() and sys.stdout.isatty()):
        parser.error("operator-controlled TTY required")
    if args.mode == "wire":
        wire_test()
    elif args.mode == "live":
        live()
    elif args.mode == "trigger":
        trigger(args.root)
    else:
        channel(args.root)


if __name__ == "__main__":
    main()
