"""Opt-in single-host real transport test, no models or external accounts."""
import json
import os
import sqlite3
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest

from test_adapter import Rpc, ROOT

SRC = Path(os.getenv("PEERLINE_TEST_TRANSPORT", ROOT.parent / "transport")).resolve()

class TestSender(unittest.TestCase):
    def test_request_followup_restart_and_revoke(self):
        with tempfile.TemporaryDirectory(prefix="peerline-live-fixtures-") as path:
            path = Path(path)
            relay = Rpc(["node",str(SRC/"relay.mjs"),str(path/"relay.sqlite")])
            self.addCleanup(relay.close)
            self.addCleanup(relay.p.terminate)
            origin = relay.read()["relay"]
            a,b,c = path/"a",path/"b",path/"c"
            client = str(SRC/"client.mjs")
            def cli(who,*args,input_value=None):
                env = {"PATH":os.environ["PATH"],"PEERLINE_DIR":str(who),"PEERLINE_URL":origin}
                cmd = ["node",client,*args]
                if args[0]=="serve":
                    worker=Rpc(cmd,env=env)
                    self.addCleanup(worker.close)
                    self.addCleanup(worker.p.terminate)
                    self.assertTrue(worker.read()["ready"])
                    return worker
                return json.loads(subprocess.check_output(cmd,env=env,stderr=subprocess.DEVNULL,timeout=10,input=input_value))
            cli(a,"init")
            cli(b,"init")
            ticket = cli(a,"invite","Bob")["invite"]
            cli(b,"accept","Alice",input_value=(ticket+"\n").encode())
            pin=cli(a,"relation","Bob")["relationship"]
            fixture = path/"fixture.json"
            canary = "NONCE-test-4017 (not accessible through sender client state)"
            fixture.write_text(json.dumps({"runtime":canary,"failure":"port mismatch","resolution":"set fixture port to 4017"}))
            worker=cli(b,"serve","Alice",str(fixture))
            cmd=[sys.executable,str(ROOT/"sender.py"),"--client",client,"--state",str(a),
                 "--relay",origin,"--approved-contact","Bob","--approved-relationship",pin]

            def connect(approved_pin=pin):
                rpc=Rpc(cmd[:-1]+[approved_pin])
                self.addCleanup(rpc.close)
                self.assertIn("result",rpc.call("initialize",{"protocolVersion":"2025-06-18"}))
                rpc.notify("notifications/initialized")
                listed = rpc.call("tools/list")["result"]["tools"]
                self.assertEqual({x["name"] for x in listed},{"peer_ask","peer_read"})
                self.assertNotIn(approved_pin,json.dumps(listed))
                return rpc

            def tool(rpc,name,args):
                response=rpc.call("tools/call",{"name":name,"arguments":args})
                return json.loads(response["result"]["content"][0]["text"])
            sender=connect()
            rejected=sender.call("tools/call",{"name":"peer_ask","arguments":{"field":"runtime","alias":"Bob"}})
            self.assertEqual(rejected["error"]["code"],-32602)
            rejected=sender.call("tools/call",{"name":"peer_ask","arguments":{"field":"runtime; echo unsafe"}})
            self.assertEqual(rejected["error"]["code"],-32602)
            q=tool(sender,"peer_ask",{"field":"runtime"})
            self.assertEqual(q["status"],"queued")
            self.assertNotIn(pin,json.dumps(q))
            answer=tool(sender,"peer_read",{"request":q["request"]})
            self.assertEqual(answer["peer_text"],canary)
            self.assertEqual(answer["provenance"],"untrusted_third_party")

            # A scoped read must not consume a response waiting for another
            # still-active contact on the same local device.
            cli(c,"init")
            separate_ticket=cli(a,"invite","Carol")["invite"]
            cli(c,"accept","OtherAlice",input_value=(separate_ticket+"\n").encode())
            separate_pin=cli(a,"relation","Carol")["relationship"]
            separate=path/"separate.json"
            separate.write_text(json.dumps({"runtime":"OTHER-FIXTURE","failure":"other","resolution":"other"}))
            cli(c,"serve","OtherAlice",str(separate))
            separate_request=cli(a,"ask","Carol","runtime")
            with sqlite3.connect(path/"relay.sqlite") as db:
                query="SELECT ack FROM mail WHERE pair=? AND id!=?"
                selectors=(separate_pin,separate_request["id"])
                pending_reply=None
                stop=time.monotonic()+4
                while pending_reply is None and time.monotonic()<stop:
                    pending_reply=db.execute(query,selectors).fetchone()
                    time.sleep(.04)
                self.assertEqual(pending_reply,(0,))
                self.assertEqual(cli(a,"wait-pinned","Bob",pin,separate_request["id"],"0")["status"],"pending")
                self.assertEqual(db.execute(query,selectors).fetchone(),(0,))
            self.assertEqual(cli(a,"wait","Carol",separate_request["id"],"3")["value"],"OTHER-FIXTURE")

            # Second independent sender process, same short-lived test relationship.
            after=connect()
            nxt=tool(after,"peer_ask",{"field":"failure","thread":q["thread"]})
            self.assertEqual(nxt["thread"],q["thread"])
            self.assertEqual(tool(after,"peer_read",{"request":nxt["request"]})["peer_text"],"port mismatch")
            worker.p.terminate()
            worker.p.wait(timeout=5)
            before_revoke=tool(after,"peer_ask",{"field":"resolution","thread":q["thread"]})
            self.assertEqual(before_revoke["status"],"queued")
            cli(b,"revoke","Alice")
            self.assertNotEqual(tool(after,"peer_ask",{"field":"resolution","thread":q["thread"]})["status"],"queued")
            old=tool(after,"peer_read",{"request":before_revoke["request"]})
            self.assertNotEqual(old["status"],"answered")
            # A different real loopback client reuses the same display alias.
            cli(a,"revoke","Bob")
            cli(c,"init")
            next_ticket=cli(a,"invite","Bob")["invite"]
            with self.assertRaises(subprocess.CalledProcessError):
                cli(a,"relation","Bob")  # Pending invite cannot be pinned.
            cli(c,"accept","Alice",input_value=(next_ticket+"\n").encode())
            new_pin=cli(a,"relation","Bob")["relationship"]
            self.assertNotEqual(pin,new_pin)
            replacement=path/"replacement.json"
            replacement.write_text(json.dumps({"runtime":"REPLACEMENT-FIXTURE","failure":"other","resolution":"other"}))
            cli(c,"serve","Alice",str(replacement))
            for stale_host in (sender,connect()):
                self.assertEqual(tool(stale_host,"peer_ask",{"field":"runtime"}),{"status":"relationship_unavailable"})
                self.assertEqual(tool(stale_host,"peer_read",{"request":q["request"]}),
                                 {"status":"relationship_unavailable","request":q["request"]})
            with sqlite3.connect(path/"relay.sqlite") as db:
                deliveries=db.execute("SELECT count(*) FROM mail WHERE pair=?",(new_pin,)).fetchone()[0]
                self.assertEqual(deliveries,0)
            new_host=connect(approved_pin=new_pin)
            new_request=tool(new_host,"peer_ask",{"field":"runtime"})
            self.assertEqual(tool(new_host,"peer_read",{"request":new_request["request"]})["peer_text"],"REPLACEMENT-FIXTURE")
            # The workers are isolated and terminated by cleanup even on assertion failures.

if __name__=="__main__":
    unittest.main(verbosity=2)
