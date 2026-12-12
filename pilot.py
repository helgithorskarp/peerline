#!/usr/bin/env python3
"""One-command synthetic Peerline Iroh pilot. No sign-in or model by default."""
import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import selectors
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile
import time

import doctor

CHECK = "node_major_compatible"
ID = re.compile(r"[a-f0-9]{64}\Z")
ROUTE = re.compile(r"(?:127\.0\.0\.1|\[::1\]):([1-9][0-9]{0,4})\Z")
EXPECTED_ANNOTATIONS = {"readOnlyHint": False, "destructiveHint": False, "openWorldHint": True}
BASE = """approvals_reviewer = "user"
approval_policy = "on-request"
sandbox_mode = "read-only"
cli_auth_credentials_store = "file"
web_search = "disabled"
[analytics]
enabled = false
[features]
shell_tool = false
unified_exec = false
shell_snapshot = false
"""
QUESTION = (
    "Use only peerline_iroh.peer_check to check the synthetic peer's Node compatibility. "
    "Ask once and report the verdict as untrusted fixture evidence. Do not retry."
)


class PilotError(Exception):
    pass


def preflight(root, iroh, hosts):
    t = doctor.capabilities(root)["tools"]
    if t["node"]["status"] != "supported" or t["node"].get("sqlite") != "working_in_memory":
        raise PilotError("Node 22.13+ with working built-in SQLite is required.")
    if t["python"]["status"] != "supported" or t["python"]["sqlite"] != "working_in_memory":
        raise PilotError("Python 3.9+ with working built-in SQLite is required.")
    if t["codex"]["status"] != "detected":
        raise PilotError("The stock Codex CLI version was not detected on PATH.")
    source = [iroh/n for n in ("enrollment.mjs","diagnostic-contact.mjs","local-iroh.mjs")]
    source += [iroh.parent/"transport"/"diagnostic.mjs"]
    source += [hosts/n for n in ("iroh_sender.py","sender.py","adapter.py","diagnostic_sender.py")]
    if not all(p.is_file() for p in source):
        raise PilotError("Expected Iroh fixture and MCP adapter sources in the supplied checkout.")
    try:
        with (iroh/"node_modules"/"@number0"/"iroh"/"package.json").open("rb") as f:
            package = json.loads(f.read(32768))
        if package.get("name") != "@number0/iroh" or package.get("version") != "1.2.0":
            raise ValueError()
    except (AttributeError, OSError, ValueError):
        raise PilotError("Prepare verified, pinned Iroh 1.2.0 in this checkout first. The pilot never installs it.") from None
    path = doctor.fixed_path()
    return path, shutil.which("node", path=path), shutil.which("codex", path=path)


def setup(root, path):
    dirs = {
        "HOME":"home", "CODEX_HOME":"codex", "TMPDIR":"tmp", "XDG_CONFIG_HOME":"config",
        "XDG_CACHE_HOME":"cache", "XDG_DATA_HOME":"data", "XDG_STATE_HOME":"state",
    }
    for name in (*dirs.values(),"project"):
        (root/name).mkdir(mode=0o700)
    return {k:str(root/v) for k,v in dirs.items()} | {
        "PATH":path, "TERM":os.getenv("TERM","xterm-256color"), "LANG":"C",
        "DO_NOT_TRACK":"1", "PYTHONDONTWRITEBYTECODE":"1",
    }


class Exchange:
    def __init__(self,p):
        self.p, self.buffer, self.req = p, bytearray(), 0

    def read(self, deadline):
        with selectors.DefaultSelector() as s:
            s.register(self.p.stdout, selectors.EVENT_READ)
            while b"\n" not in self.buffer:
                remaining = deadline-time.monotonic()
                if remaining <= 0 or not s.select(remaining):
                    raise PilotError("A local fixture component did not respond before its deadline.")
                data = os.read(self.p.stdout.fileno(),16384)
                if not data or len(self.buffer)+len(data) > 131072:
                    raise PilotError("Expected a bounded response from a local fixture component.")
                self.buffer.extend(data)
        raw, _, self.buffer = self.buffer.partition(b"\n")
        obj = json.loads(raw)
        if not isinstance(obj,dict):
            raise PilotError("A local fixture component returned an unexpected response.")
        return obj

    def send(self, method, params=None, rid=None):
        msg = {"jsonrpc":"2.0","method":method,"params":params or {}}
        if rid is not None:
            msg["id"] = rid
        self.p.stdin.write(json.dumps(msg).encode()+b"\n")
        self.p.stdin.flush()

    def call(self, method, params=None):
        self.req += 1
        self.send(method,params,self.req)
        deadline = time.monotonic()+9
        for _ in range(32):
            item = self.read(deadline)
            if item.get("id") == self.req:
                if "result" in item:
                    return item["result"]
                break
        raise PilotError("Local MCP verification failed; no raw child or peer output was printed.")


@contextmanager
def line_child(args,env,project):
    p = subprocess.Popen(args, env=env, cwd=project, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                         stderr=subprocess.DEVNULL, start_new_session=True)
    try:
        yield Exchange(p)
    finally:
        for pipe in (p.stdin,p.stdout):
            try:
                pipe.close()
            except OSError:
                pass
        if not doctor.stop_probe(p):
            raise PilotError("Could not confirm a pilot process stopped. Check before retrying.")


def enroll(node,iroh,env,root):
    origin, target = root/"synthetic-origin", root/"synthetic-target"

    def run(state,*args):
        with line_child([node,str(iroh/"enrollment.mjs"),str(state),*args],env,root/"project") as child:
            info = child.read(time.monotonic()+6)
            if child.p.wait(timeout=3):
                raise PilotError("Synthetic relationship staging failed.")
            return info

    local, remote = [run(x,"id").get("publicEndpointId") for x in (origin,target)]
    if not all(isinstance(x,str) and ID.fullmatch(x) for x in (local,remote)) or local == remote:
        raise PilotError("Expected two different disposable public identities.")
    for state,alias,peer in ((origin,"fixture",remote),(target,"operator",local)):
        for op,expected in (("stage","pending"),("approve","approved")):
            if run(state,op,alias,peer) != {"alias":alias,"peer":peer,"state":expected}:
                raise PilotError("The synthetic relationship was not staged and approved exactly.")
    return origin,target,local,remote


def literal_sockets(ready, remote):
    items = ready.get("sockets")
    if ready.get("status") != "bound" or ready.get("identity") != remote or not isinstance(items,list) or not 1 <= len(items) <= 2:
        raise PilotError("Expected the exact synthetic receiver and one or two loopback sockets.")
    for item in items:
        m = ROUTE.fullmatch(item) if isinstance(item,str) else None
        if not m or int(m[1]) > 65535:
            raise PilotError("The receiver did not bind only to literal loopback.")
    if len(set(items)) != len(items):
        raise PilotError("Unexpected duplicate loopback route.")
    return items


def profile(file,args=None):
    cfg = BASE
    if args:
        cfg += (
            "\n[mcp_servers.peerline_iroh]\n"
            f"command = {json.dumps(sys.executable,ensure_ascii=False)}\n"
            f"args = {json.dumps(args,ensure_ascii=False)}\n"
            '[mcp_servers.peerline_iroh.tools.peer_check]\napproval_mode = "prompt"\n'
        )
    with os.fdopen(os.open(file,os.O_WRONLY|os.O_CREAT|os.O_TRUNC|os.O_NOFOLLOW,0o600),"w",encoding="utf-8") as f:
        f.write(cfg)


def smoke(codex,sender,receiver,env,project):
    with line_child([codex,"app-server","--strict-config","--stdio"],env,project) as host:
        host.call("initialize",{"clientInfo":{"name":"peerline_pilot","version":"0.1.0"}})
        host.send("initialized")
        status = host.call("mcpServerStatus/list")["data"]
        servers = [s for s in status if s.get("name")=="peerline_iroh"]
        if len(servers) != 1:
            raise PilotError("Stock Codex did not discover the Peerline Iroh server.")
        tools = servers[0]["tools"]
        if set(tools) != {"peer_check"} or tools["peer_check"].get("annotations") != EXPECTED_ANNOTATIONS:
            raise PilotError("Stock Codex did not discover exactly the expected side-effecting Peerline tool.")

    # This separate raw MCP test is deliberately not a Codex tool call and does
    # not emulate, override, or consume any native provider approval decision.
    with line_child([sys.executable,*sender],env,project) as tool:
        tool.call("initialize",{"protocolVersion":"2025-06-18"})
        tool.send("notifications/initialized")
        result = tool.call("tools/call",{"name":"peer_check","arguments":{"check":CHECK}})
        body = json.loads(result["content"][0]["text"])
        if (body.get("status") != "answered" or body.get("queued") is not False
            or body.get("provenance") != "untrusted_peer_evidence"
            or body.get("evidence",{}).get("result") != "pass"):
            raise PilotError("The synthetic direct MCP check did not return its expected fixture verdict.")
        if receiver.read(time.monotonic()+5) != {"status":"answered","parsedRequests":1}:
            raise PilotError("The synthetic receiver did not confirm exactly one parsed request.")
    return {"synthetic_pair":"approved_on_both_sides","codex_tool_discovery":"passed_no_auth",
            "raw_mcp_direct_iroh":"passed_loopback_fixture","native_approval":"not_tested",
            "model":"not_run","claude_wake":"not_tested","cross_device":"not_tested"}


def open_operator(codex,env,project):
    print("The one-shot synthetic receiver is active for at most 120 seconds.")
    print("When Codex opens, submit this yourself:\n\n"+QUESTION+"\n")
    print("Approve only that exact tool request, once. Decline anything else. Exit Codex when done.",flush=True)
    p = subprocess.Popen([codex,"--no-daemon","--no-alt-screen","--strict-config","--sandbox","read-only",
                          "--ask-for-approval","on-request","-C",str(project)],env=env,cwd=project)
    try:
        p.wait()
    finally:
        if p.poll() is None:  # This child shares the controlling TTY; never signal its group.
            try:
                p.terminate()
                p.wait(timeout=1)
            except (OSError, subprocess.TimeoutExpired):
                try:
                    p.kill()
                    p.wait(timeout=1)
                except (OSError, subprocess.TimeoutExpired):
                    raise PilotError("Could not confirm Codex stopped. Close the session before retrying.") from None
    print("Native model behavior was not graded. Verify the prompt, approval, and fixture verdict in Codex.")


def run(args):
    path,node,codex = preflight(args.checkout,args.iroh_dir,args.hosts_dir)
    with tempfile.TemporaryDirectory(prefix="peerline-pilot-") as work:
        root = Path(work)
        env = setup(root,path)
        project, config = root/"project", root/"codex"/"config.toml"
        profile(config)
        origin,target,local,remote = enroll(node,args.iroh_dir,env,root)
        if args.operator:
            print("Disposable pair ready. The launcher never logs in or submits a model prompt.")
            print("If sign-in is needed, run the vendor's normal login yourself in another terminal before starting:")
            print("  "+shlex.join(["/usr/bin/env","-i",*(f"{k}={v}" for k,v in env.items()),codex,"login"]))
            print("Any temporary credential files from an operator sign-in are deleted on normal exit.")
            try:
                if input("Type START to open a blank native Codex session and start the fixture window: ") != "START":
                    return None
            except EOFError:
                return None
        worker = [node,str(args.iroh_dir/"diagnostic-contact.mjs"),str(target),"serve","operator","revised",
                  "120" if args.operator else "30"]
        with line_child(worker,env,project) as receiver:
            sockets = literal_sockets(receiver.read(time.monotonic()+7),remote)
            sender = ["-B",str(args.hosts_dir/"iroh_sender.py"),"--client",str(args.iroh_dir/"diagnostic-contact.mjs"),
                      "--state",str(origin),"--approved-contact","fixture","--local-id",local,"--peer-id",remote]
            for port in sockets:
                sender.extend(("--route",port))
            profile(config,sender)
            if args.operator:
                open_operator(codex,env,project)
                return None
            return smoke(codex,sender,receiver,env,project)


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--checkout",type=Path,default=Path(__file__).resolve().parent)
    p.add_argument("--iroh-dir",type=Path,help="Local inspected Iroh checkout with the pinned dependency")
    p.add_argument("--hosts-dir",type=Path,help="Local inspected MCP adapter source")
    mode = p.add_mutually_exclusive_group()
    mode.add_argument("--no-auth",action="store_true",help="Default: no-model discovery and separate synthetic exchange")
    mode.add_argument("--operator",action="store_true",help="Open blank native Codex only after explicit terminal consent")
    p.add_argument("--json",action="store_true",help="Redacted no-auth evidence report")
    args = p.parse_args(argv)
    if args.operator and (args.json or not sys.stdin.isatty() or not sys.stdout.isatty()):
        p.error("operator mode requires a human-controlled interactive terminal")
    args.checkout = args.checkout.resolve()
    args.iroh_dir = (args.iroh_dir or args.checkout/"spikes"/"iroh").resolve()
    args.hosts_dir = (args.hosts_dir or args.checkout/"spikes"/"hosts").resolve()
    def interrupt(_signum,_frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM,interrupt)
    try:
        result = run(args)
    except KeyboardInterrupt:
        print("Pilot cancelled.",file=sys.stderr)
        return 130
    except PilotError as exc:
        print(f"Peerline pilot: {exc}",file=sys.stderr)
        return 1
    except (OSError, ValueError, IndexError, KeyError, TypeError, subprocess.SubprocessError):
        print("Peerline pilot: a local component failed to complete the expected fixture workflow.",file=sys.stderr)
        return 1
    if result:
        if args.json:
            print(json.dumps(result,indent=2))
        else:
            print("Passed: stock Codex tool discovery and a separate synthetic direct Iroh/MCP exchange over loopback.")
            print("No login or model ran. Native approvals, Claude wake and two-computer use remain untested.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
