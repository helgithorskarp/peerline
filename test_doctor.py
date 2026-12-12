"""Redaction, fail-closed readiness and no-write tests for the doctor CLI."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

import doctor


class DoctorTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="peerline-doctor-local-private-")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.bin = self.root / "private-username-bin"
        self.bin.mkdir()
        self.checkout = self.root / "private-checkout-name"
        self.checkout.mkdir()
        for rel in set(doctor.NODE_FILES + doctor.CODEX_FILES):
            file = self.checkout / rel
            file.parent.mkdir(parents=True, exist_ok=True)
            file.touch()
        self.env = patch.dict(os.environ, {
            "PATH": str(self.bin), "HOME": str(self.root), "CODEX_HOME": str(self.root),
            "OPENAI_API_KEY": "test-never-output-this", "ANTHROPIC_API_KEY": "test-never-output-this",
            "NODE_OPTIONS": "test-never-output-this", "https_proxy": "test-never-output-this",
        })
        self.env.start()
        self.addCleanup(self.env.stop)

    def fake(self, name, shell):
        p = self.bin / name
        p.write_text("#!/bin/sh\n" + shell, encoding="utf-8")
        p.chmod(0o700)
        return p

    def nodes(self, version="24.2.0", sqlite=True):
        check = "printf peerline-sqlite-memory-ok" if sqlite else "exit 1"
        self.fake("node", f'''
            [ "$HOME" = /dev/null ] && [ "$CODEX_HOME" = /dev/null ] && [ "$XDG_CONFIG_HOME" = /dev/null ] || exit 9
            [ "$PWD" = / ] && [ -z "$OPENAI_API_KEY$ANTHROPIC_API_KEY$NODE_OPTIONS$https_proxy" ] || exit 9
            case "$1" in
               --version) printf "v{version}\\n" ;;
               -e) {check} ;;
               *) exit 8 ;;
            esac
        ''')

    def run_cli(self, *args):
        return subprocess.run(
            [sys.executable, "-B", doctor.__file__, "--checkout", str(self.checkout), *args],
            cwd=self.checkout, text=True, capture_output=True, check=True,
        )

    def test_cli_both_formats_redacts_secrets_paths_and_side_effects(self):
        self.nodes()
        self.fake("codex", '''[ "$#" = 1 ] && [ "$1" = --version ] || exit 8
[ "$HOME" = /dev/null ] && [ "$PWD" = / ] || exit 8
printf 'codex-cli 0.174.0\\n'
printf 'test-never-output-this\\n' >&2''')
        self.fake("claude", r"printf '2.1.316 (Claude Code)\n'")
        initial_tree = sorted(self.root.rglob("*"))
        raw = self.run_cli("--json")
        out = json.loads(raw.stdout)
        self.assertEqual(out["tools"]["node"]["status"], "supported")
        self.assertEqual(out["tools"]["node"]["sqlite"], "working_in_memory")
        self.assertEqual(out["tools"]["codex"]["version"], "0.174.0")
        self.assertEqual(out["tools"]["claude"]["version"], "2.1.316")
        self.assertEqual(out["paths"]["codex_local_discovery"]["status"], "candidate_unverified")
        self.assertEqual(out["paths"]["claude_native_wake"]["status"], "manual_test_needed")
        self.assertEqual(out["paths"]["cross_device"]["status"], "not_tested")
        friendly = self.run_cli()
        for result in [raw, friendly]:
            for hidden in ("test-never-output-this", "private-username-bin", "private-checkout-name"):
                self.assertNotIn(hidden, result.stdout + result.stderr)
            self.assertEqual(result.stderr, "")
        self.assertIn("requires a separate interactive test", friendly.stdout)
        self.assertEqual(initial_tree, sorted(self.root.rglob("*")))

    def test_old_node_with_sqlite_is_still_below_minimum_and_missing_hosts(self):
        self.nodes("22.12.0")
        out = doctor.capabilities(self.checkout, platform_name="darwin")
        self.assertEqual(out["os"], "macos")
        self.assertEqual(out["tools"]["node"]["status"], "below_minimum")
        self.assertEqual(out["tools"]["node"]["sqlite"], "working_in_memory")
        self.assertEqual(out["tools"]["codex"]["status"], "missing")
        self.assertEqual(out["paths"]["local_transport"]["status"], "missing_prerequisites")

    def test_node_2213_with_sqlite_meets_minimum(self):
        self.nodes("22.13.0")
        out = doctor.capabilities(self.checkout, platform_name="darwin")
        self.assertEqual(out["tools"]["node"]["status"], "supported")
        self.assertEqual(out["tools"]["node"]["sqlite"], "working_in_memory")
        self.assertEqual(out["paths"]["local_transport"]["status"], "prerequisites_present")

    def test_recent_node_without_sqlite_or_without_checkout_is_not_ready(self):
        self.nodes(sqlite=False)
        absent = sorted(set(doctor.NODE_FILES + doctor.CODEX_FILES))
        out = doctor.capabilities(self.root / "no-checkout")
        self.assertEqual(out["tools"]["node"]["status"], "supported")
        self.assertEqual(out["tools"]["node"]["sqlite"], "unavailable")
        self.assertEqual(out["paths"]["local_transport"]["status"], "missing_prerequisites")
        self.assertEqual(out["paths"]["codex_local_discovery"]["missing_files"], absent)

    def test_unsupported_os_never_launches_tool_probes(self):
        with patch.object(doctor, "installed_version", side_effect=AssertionError):
            out = doctor.capabilities(self.checkout, platform_name="win32")
        self.assertEqual(out["os"], "unsupported")
        self.assertEqual(out["tools"]["node"]["status"], "not_checked")

    def test_probe_output_overflow_gets_no_untrusted_text(self):
        self.fake("codex", 'printf "%0500d" 1')
        version, _, _ = doctor.installed_version("codex", str(self.bin))
        self.assertEqual(version, {"status": "unrecognized_output"})

    def test_group_signal_permission_denied_falls_back_to_owned_child(self):
        self.fake("claude", 'printf "test-never-output-this"; exec /bin/sleep 2')
        with patch.object(doctor, "MAX_PROBE_SECONDS", 0.08), patch.object(
            doctor.os, "killpg", side_effect=PermissionError
        ) as killpg:
            version, _, _ = doctor.installed_version("claude", str(self.bin))
        killpg.assert_called_once()
        self.assertEqual(version, {"status": "timeout"})
        self.assertNotIn("test-never-output-this", json.dumps(version))

    def test_cannot_stop_probe_reports_cleanup_failed_with_bounded_wait(self):
        child = Mock()
        child.pid = 1111
        child.poll.return_value = None
        child.terminate.side_effect = PermissionError()
        child.kill.side_effect = PermissionError()
        child.wait.side_effect = subprocess.TimeoutExpired("fixture", 0.1)
        with patch.object(doctor.subprocess, "Popen", return_value=child), patch.object(
            doctor.os, "killpg", side_effect=PermissionError
        ), patch.object(doctor, "read_probe", return_value=(None, "timeout")):
            out = doctor.run_probe("fixture", ["--version"], str(self.bin))
        self.assertEqual(out, (None, "cleanup_failed"))
        child.stdout.close.assert_called_once()
        child.terminate.assert_called_once()
        child.kill.assert_called_once()
        child.wait.assert_called_once_with(timeout=doctor.CLEANUP_GRACE_SECONDS)

    def test_direct_force_kill_is_bounded_when_graceful_exit_times_out(self):
        child = Mock()
        child.pid = 1111
        child.poll.return_value = None
        child.wait.side_effect = [subprocess.TimeoutExpired("fixture", 0.1), 0]
        with patch.object(doctor.os, "killpg", side_effect=PermissionError):
            self.assertTrue(doctor.stop_probe(child))
        child.terminate.assert_called_once()
        child.kill.assert_called_once()
        self.assertEqual(child.wait.call_count, 2)
        self.assertTrue(all(
            call.kwargs == {"timeout": doctor.CLEANUP_GRACE_SECONDS} for call in child.wait.call_args_list
        ))

    def test_invalid_single_line_never_becomes_a_version(self):
        self.fake("codex", r"printf 'codex-cli 0.172.0-alpha.2 test-never-output-this\n'")
        self.assertEqual(doctor.installed_version("codex", str(self.bin))[0],
                         {"status": "unrecognized_output"})

    def test_no_current_directory_lookup(self):
        with patch.dict(os.environ, {"PATH": ":relative:./tools:"}):
            self.assertEqual(doctor.fixed_path(), "")
            self.assertEqual(doctor.installed_version("node", "")[0], {"status": "missing"})


if __name__ == "__main__":
    unittest.main()
