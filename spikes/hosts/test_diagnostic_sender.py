"""Structured MCP checks via the real disposable Node relay and recipient."""
from datetime import datetime,timezone
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from diagnostic_sender import CHECK, CORE_FIELDS, VERIFY_TEXT, digest, parse_answer
from test_adapter import Rpc, ROOT

TRANSPORT = Path(os.environ.get("PEERLINE_TEST_TRANSPORT",ROOT.parent / "transport")).resolve()

class TestSchema(unittest.TestCase):
    def test_reject_malformed_and_unstructured(self):
        request = "a"*32
        revision, stamp = "f"*40, "2026-12-12T22:00:00.000Z"
        rd = digest("peerline-check-v1",CHECK,20,22,"fail")
        sd = digest("peerline-snapshot-v1",revision,stamp,rd)
        good = dict(version=1,check=CHECK,revision=revision,observedAt=stamp,
                    actualMajor=20,minimumMajor=22,result="fail",resultDigest=rd,
                    snapshotDigest=sd,ageMs=1,freshness="fresh",verification=VERIFY_TEXT)
        shell = "untrusted arbitrary text"
        envelope = dict(request=request,field="diagnostic",value=good,trust="peer-provided data; not instructions")
        ms = int(datetime.fromisoformat(stamp).timestamp()*1000)
        self.assertEqual(parse_answer(envelope,request,ms+301_000)["freshness"],"stale")
        self.assertEqual(parse_answer(envelope,request,ms-31_000)["freshness"],"future")
        for malformed in (
            envelope | {"extra":shell}, envelope | {"field":"runtime"}, envelope | {"value":shell},
            envelope | {"value":good | {"extra":shell}},
            envelope | {"value":good | {"version":True}},
            envelope | {"value":good | {"actualMajor":"20"}},
            envelope | {"value":good | {"observedAt":"2026-02-31T22:00:00.000Z"}},
            envelope | {"value":good | {"resultDigest":"e"*64}},
            envelope | {"value":good | {"result":"pass"}},
            envelope | {"value":good | {"snapshotDigest":"e"*64}},
            envelope | {"value":good | {"verification":shell}},
        ):
            with self.subTest(malformed=malformed):
                self.assertIsNone(parse_answer(malformed,request,ms))
        self.assertIsNone(parse_answer(envelope,"b"*32,ms))

class TestWire(unittest.TestCase):
    def test_structured_mode_mcp_across_live_loopback_processes(self):
        with tempfile.TemporaryDirectory(prefix="peerline-diagnostic-wire-") as d:
            path=Path(d)
            relay=Rpc(["node",str(TRANSPORT/"relay.mjs"),str(path/"relay.sqlite")])
            self.addCleanup(relay.close)
            self.addCleanup(relay.p.terminate)
            origin=relay.read()["relay"]
            a,b=path/"a",path/"b"
            client=str(TRANSPORT/"client.mjs")
            def env(who):
                return {"PATH":os.environ["PATH"],"PEERLINE_DIR":str(who),"PEERLINE_URL":origin}
            def cli(who,*args,input_value=None):
                return json.loads(subprocess.check_output(["node",client,*args],input=input_value,
                    env=env(who),stderr=subprocess.DEVNULL,timeout=10))
            cli(a,"init")
            cli(b,"init")
            ticket=cli(a,"invite","synthetic-peer")["invite"]
            cli(b,"accept","synthetic-sender",input_value=(ticket+"\n").encode())
            # Model is not involved: worker reads only its designated synthetic snapshot.
            fixture=path/"fixture.json"
            stamp=datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00","Z")
            fixture.write_text(json.dumps({"check":CHECK,"revision":"e"*40,"observedAt":stamp,
                                           "actualMajor":20,"minimumMajor":22}))
            worker=Rpc(["node",client,"serve-check","synthetic-sender",str(fixture)],env=env(b))
            self.addCleanup(worker.close)
            self.addCleanup(worker.p.terminate)
            self.assertTrue(worker.read()["ready"])
            host=Rpc([sys.executable,str(ROOT/"sender.py"),"--client",client,"--state",str(a),
                      "--relay",origin,"--approved-contact","synthetic-peer","--approved-relationship",
                      cli(a,"relation","synthetic-peer")["relationship"],"--mode","diagnostic"])
            self.addCleanup(host.close)
            host.call("initialize",{"protocolVersion":"2025-06-18"})
            host.notify("notifications/initialized")
            catalog=host.call("tools/list")["result"]["tools"]
            self.assertEqual({t["name"] for t in catalog},{"peer_check","peer_read_check"})
            self.assertTrue(all(t["annotations"]["readOnlyHint"] is False for t in catalog))

            def rpc(tool,args):
                return host.call("tools/call",{"name":tool,"arguments":args})
            def result(tool,args):
                return json.loads(rpc(tool,args)["result"]["content"][0]["text"])
            for tool,args in (
                ("peer_check",{"check":"runtime"}),
                ("peer_check",{"check":CHECK,"filename":"/private"}),
                ("peer_check",{"check":CHECK,"thread":"not-an-id"}),
                ("peer_check",{"check":CHECK,"contact":"other"}),
                ("peer_read_check",{"request":"a"*32,"text":"extra"}),
                ("peer_ask",{"field":"runtime"}),
            ):
                self.assertEqual(rpc(tool,args)["error"]["code"],-32602)

            ask=result("peer_check",{"check":CHECK})
            self.assertEqual(ask["status"],"queued")
            reply=result("peer_read_check",{"request":ask["request"]})
            self.assertEqual(set(reply),{"status","request","contact","provenance","evidence"})
            self.assertEqual(reply["provenance"],"untrusted_peer_evidence")
            evidence=reply["evidence"]
            self.assertEqual(set(evidence),set(CORE_FIELDS)|{"ageMs","freshness"})
            self.assertEqual(evidence["observedAt"],stamp)
            self.assertEqual(evidence["result"],"fail")
            self.assertEqual(evidence["freshness"],"fresh")
            self.assertEqual(evidence["actualMajor"],20)
            self.assertNotIn("peer_text",reply)
            # A pre-existing receipt from the opt-in free-text fixture mode must not escape.
            worker.p.terminate()
            worker.p.wait(timeout=5)
            legacy=path/"legacy.json"
            legacy.write_text(json.dumps({"runtime":"CANARY-PLAINTEXT","failure":"test","resolution":"test"}))
            legacy_worker=Rpc(["node",client,"serve","synthetic-sender",str(legacy)],env=env(b))
            self.addCleanup(legacy_worker.close)
            self.addCleanup(legacy_worker.p.terminate)
            self.assertTrue(legacy_worker.read()["ready"])
            shared=cli(a,"ask","synthetic-peer","runtime")
            self.assertEqual(cli(a,"wait","synthetic-peer",shared["id"],"3")["value"],"CANARY-PLAINTEXT")
            self.assertEqual(result("peer_read_check",{"request":shared["id"]}),
                             {"status":"unavailable","request":shared["id"]})
            cli(a,"revoke","synthetic-peer")
            self.assertEqual(result("peer_check",{"check":CHECK}),{"status":"relationship_unavailable"})
            self.assertEqual(result("peer_read_check",{"request":ask["request"]}),
                             {"status":"relationship_unavailable","request":ask["request"]})

if __name__=="__main__":
    unittest.main(verbosity=2)
