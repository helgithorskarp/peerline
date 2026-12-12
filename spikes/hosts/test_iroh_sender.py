"""Actual MCP stdio -> requester process -> direct Iroh responder process."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from diagnostic_sender import CHECK, CORE_FIELDS
from test_adapter import Rpc, ROOT

IROH=Path(os.getenv("PEERLINE_TEST_IROH",str(ROOT.parent/"iroh"))).resolve()
PRIVATE_ENV={"PATH":os.environ["PATH"],"LANG":"C"}

@unittest.skipUnless((IROH/"node_modules"/"@number0"/"iroh").is_dir() and shutil.which("node"),
                     "requires the pinned private Iroh fixture")
class TestIrohMcp(unittest.TestCase):
    @unittest.skipUnless(os.getenv("PEERLINE_CODEX_SMOKE")=="1" and shutil.which("codex"),
                         "opt-in stock Codex discovery; no auth or inference")
    def test_stock_codex_discovers_only_direct_check(self):
        with tempfile.TemporaryDirectory(prefix="peerline-iroh-codex-discovery-") as temp:
            temp=Path(temp)
            state,home,codex_home,workspace=[temp/n for n in ("state","home","codex","project")]
            for d in (state,home,codex_home,workspace):
                d.mkdir(mode=0o700)
            args=["-B",str(ROOT/"iroh_sender.py"),"--client",str(IROH/"diagnostic-contact.mjs"),
                  "--state",str(state),"--approved-contact","peer","--local-id","a"*64,
                  "--peer-id","b"*64,"--route","127.0.0.1:9"]
            (codex_home/"config.toml").write_text(
                'approvals_reviewer = "user"\n[analytics]\nenabled = false\n'
                '[mcp_servers.peerline_iroh]\ncommand = '+json.dumps(sys.executable)+
                '\nargs = '+json.dumps(args)+'\n'
                '[mcp_servers.peerline_iroh.tools.peer_check]\napproval_mode = "prompt"\n')
            env=PRIVATE_ENV|{"HOME":str(home),"CODEX_HOME":str(codex_home)}
            server=Rpc(["codex","app-server","--strict-config","--stdio"],env=env,cwd=workspace)
            try:
                hello=server.call("initialize",{"clientInfo":{"name":"peerline_iroh_discovery","version":"0.1.0"}})
                self.assertIn("result",hello,hello)
                server.notify("initialized")
                result=server.call("mcpServerStatus/list")["result"]["data"]
                entry=next(x for x in result if x["name"]=="peerline_iroh")
                self.assertEqual(set(entry["tools"]),{"peer_check"})
                self.assertEqual(entry["tools"]["peer_check"]["annotations"],
                                 {"readOnlyHint":False,"destructiveHint":False,"openWorldHint":True})
            finally:
                server.close()

    def test_local_two_worker_typed_exchange_restart_and_revocation(self):
        temp=tempfile.TemporaryDirectory(prefix="peerline-iroh-mcp-")
        self.addCleanup(temp.cleanup)
        a,b,c=[Path(temp.name)/x for x in ("origin","peer","other")]
        client=IROH/"diagnostic-contact.mjs"

        def enroll(path,*args):
            return json.loads(subprocess.check_output(
                ["node",str(IROH/"enrollment.mjs"),str(path),*args],
                env=PRIVATE_ENV,stderr=subprocess.DEVNULL,timeout=6))
        aid,bid,cid=[enroll(x,"id")["publicEndpointId"] for x in (a,b,c)]
        def grant(state,name,id):
            self.assertEqual(enroll(state,"stage",name,id)["state"],"pending")
            self.assertEqual(enroll(state,"approve",name,id)["state"],"approved")
        grant(a,"peer",bid)
        grant(b,"origin",aid)

        def receiver(variant):
            proc=Rpc(["node",str(client),str(b),"serve","origin",variant],env=PRIVATE_ENV)
            self.addCleanup(proc.close)
            self.addCleanup(proc.p.terminate)
            bound=proc.read()
            self.assertEqual(bound["status"],"bound")
            self.assertEqual(bound["identity"],bid)
            return proc,bound["sockets"]

        def mcp(sockets, local=aid, remote=bid):
            args=[sys.executable,"-B",str(ROOT/"iroh_sender.py"),"--client",str(client),
                  "--state",str(a),"--approved-contact","peer","--local-id",local,
                  "--peer-id",remote]
            for route in sockets:
                args.extend(("--route",route))
            p=Rpc(args,env=PRIVATE_ENV)
            self.addCleanup(p.close)
            self.assertIn("result",p.call("initialize",{"protocolVersion":"2025-06-18"}))
            p.notify("notifications/initialized")
            tools=p.call("tools/list")["result"]["tools"]
            self.assertEqual([t["name"] for t in tools],["peer_check"])
            self.assertFalse(tools[0]["annotations"]["readOnlyHint"])
            return p

        def call(p,args):
            return p.call("tools/call",{"name":"peer_check","arguments":args})
        def result(p):
            msg=call(p,{"check":CHECK})
            return json.loads(msg["result"]["content"][0]["text"])

        one,route=receiver("initial")
        m=mcp(route)
        for args in ({"check":"arbitrary"},{"check":CHECK,"route":route},{"check":CHECK,"path":"private"},
                     {"check":CHECK,"alias":"other"},{"check":CHECK,"peerId":bid},{"check":CHECK,"thread":"x"*32}):
            self.assertEqual(call(m,args)["error"]["code"],-32602)

        # Same label and reachable route are insufficient with either wrong public-key pin.
        for wrong in (mcp(route,remote=cid),mcp(route,local=cid)):
            self.assertEqual(result(wrong),
                {"status":"relationship_unavailable","queued":False,"diagnostic_request_sent":False})
        initial=result(m)
        self.assertEqual(one.read(),{"status":"answered","parsedRequests":1})
        self.assertEqual(one.p.wait(timeout=5),0)
        self.assertEqual(initial["status"],"answered")
        self.assertFalse(initial["queued"])
        self.assertEqual(initial["provenance"],"untrusted_peer_evidence")
        self.assertEqual(initial["evidence"]["result"],"fail")
        self.assertEqual(initial["evidence"]["freshness"],"stale")
        self.assertEqual(set(initial["evidence"]),set(CORE_FIELDS)|{"ageMs","freshness"})
        self.assertNotIn(aid,json.dumps(initial))
        self.assertNotIn(bid,json.dumps(initial))

        # A closed direct route is not an offline mailbox. No automatic resend is attempted.
        offline=result(m)
        self.assertEqual(offline,{"status":"route_unavailable","queued":False,"diagnostic_request_sent":False})
        two,updated=receiver("revised")
        restarted=mcp(updated)
        revised=result(restarted)
        self.assertEqual(two.read(),{"status":"answered","parsedRequests":1})
        self.assertEqual(revised["evidence"]["result"],"pass")
        self.assertEqual(revised["evidence"]["freshness"],"fresh")
        self.assertNotEqual(initial["request"],revised["request"])

        self.assertEqual(enroll(b,"revoke","origin")["state"],"revoked")
        three,route_again=receiver("revised")
        revoked=result(mcp(route_again))
        self.assertEqual(revoked,
             {"status":"peer_approval_not_confirmed","queued":False,"diagnostic_request_sent":False})
        self.assertEqual(three.read(),{"status":"relationship_unavailable","parsedRequests":0})

if __name__=="__main__":
    unittest.main(verbosity=2)
