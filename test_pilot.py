"""Pure launcher checks and opt-in pinned Iroh/Codex no-model acceptance."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import pilot

ROOT = Path(__file__).resolve().parent
PILOT = ROOT / "pilot.py"


class PilotTest(unittest.TestCase):
    def test_route_rejects_nonlocal_or_wrong_identity(self):
        key = "a" * 64
        ready = {"status":"bound","identity":key,"sockets":["127.0.0.1:7654","[::1]:7654"]}
        self.assertEqual(pilot.literal_sockets(ready,key),ready["sockets"])
        for bad in ([":7654"],["0.0.0.0:7654"],["[::]:7654"],["example.com:443"],
                    ["127.0.0.1:0"],["127.0.0.1:66000"],["127.0.0.1:42","127.0.0.1:42"]):
            with self.subTest(bad=bad), self.assertRaises(pilot.PilotError):
                pilot.literal_sockets(ready|{"sockets":bad},key)
        with self.assertRaises(pilot.PilotError):
            pilot.literal_sockets(ready,"b"*64)

    def test_profile_requires_native_exact_approval_and_is_private(self):
        with tempfile.TemporaryDirectory(prefix="peerline-config-test-") as temp:
            path = Path(temp)/"config.toml"
            pilot.profile(path,["-B","fixture.py"])
            cfg = path.read_text()
            self.assertEqual(path.stat().st_mode & 0o777,0o600)
            self.assertIn('approvals_reviewer = "user"',cfg)
            self.assertIn('approval_policy = "on-request"',cfg)
            self.assertIn('sandbox_mode = "read-only"',cfg)
            self.assertIn('[mcp_servers.peerline_iroh.tools.peer_check]\napproval_mode = "prompt"',cfg)
            self.assertNotIn("login",cfg)

    def test_inherited_auth_and_user_settings_are_not_forwarded(self):
        with tempfile.TemporaryDirectory(prefix="peerline-env-test-") as temp, patch.dict(os.environ,{
            "OPENAI_API_KEY":"dummy-never-copy","CODEX_HOME":"/private/user-home",
            "ANTHROPIC_API_KEY":"dummy-never-copy","XDG_DATA_HOME":"/private/user-home",
        }):
            e = pilot.setup(Path(temp),"/usr/bin")
            self.assertEqual(e["CODEX_HOME"],str(Path(temp)/"codex"))
            self.assertEqual(e["XDG_DATA_HOME"],str(Path(temp)/"data"))
            self.assertNotIn("OPENAI_API_KEY",e)
            self.assertNotIn("ANTHROPIC_API_KEY",e)
            self.assertNotIn("dummy-never-copy",json.dumps(e))

    def test_failure_after_setup_removes_generated_files(self):
        roots = []
        def fail_after_pair(_node,_iroh,_env,root):
            roots.append(root)
            (root/"synthetic-fixture").write_text("temporary")
            raise pilot.PilotError("synthetic stage failed")
        args = argparse.Namespace(checkout=ROOT,iroh_dir=ROOT,hosts_dir=ROOT,operator=False)
        with patch.object(pilot,"preflight",return_value=("/usr/bin","node","codex")), patch.object(
            pilot,"enroll",side_effect=fail_after_pair
        ), self.assertRaises(pilot.PilotError):
            pilot.run(args)
        self.assertEqual(len(roots),1)
        self.assertFalse(roots[0].exists())

    def test_operator_rejected_without_a_real_terminal(self):
        result = subprocess.run([sys.executable,"-B",str(PILOT),"--operator"],
                                stdin=subprocess.DEVNULL,capture_output=True,text=True,timeout=10)
        self.assertEqual(result.returncode,2)
        self.assertIn("requires a human-controlled interactive terminal",result.stderr)

    @unittest.skipUnless(os.getenv("PEERLINE_PILOT_E2E_CHECKOUT"),
                         "set PEERLINE_PILOT_E2E_CHECKOUT to your pinned, staged source checkout")
    def test_real_no_auth_cli_and_cleanup(self):
        checkout = os.environ["PEERLINE_PILOT_E2E_CHECKOUT"]
        with tempfile.TemporaryDirectory(prefix="peerline-pilot-assert-cleanup-") as temp:
            result = subprocess.run(
                [sys.executable,"-B",str(PILOT),"--checkout",checkout,"--no-auth","--json"],
                timeout=25,capture_output=True,text=True,env=os.environ|{"TMPDIR":temp},
            )
            self.assertEqual(result.returncode,0,result.stderr)
            self.assertEqual(result.stderr,"")
            out = json.loads(result.stdout)
            self.assertEqual(out["codex_tool_discovery"],"passed_no_auth")
            self.assertEqual(out["raw_mcp_direct_iroh"],"passed_loopback_fixture")
            self.assertEqual(out["native_approval"],"not_tested")
            self.assertEqual(out["model"],"not_run")
            self.assertEqual(out["cross_device"],"not_tested")
            self.assertEqual(list(Path(temp).iterdir()),[])


if __name__ == "__main__":
    unittest.main(verbosity=2)
