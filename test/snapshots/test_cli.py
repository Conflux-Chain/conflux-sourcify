import subprocess
import unittest
from test_manifest import m, SCRIPTS, JS, BIN, V


class Commands(unittest.TestCase):
    def test_entry(self):
        help_text = subprocess.check_output([str(SCRIPTS / "compiler"), "-h"]).decode()
        for name in "add check revoke install update verify rollback status".split():
            self.assertIn(name, help_text)
        for name in ("install-compiler-snapshot", "update-compiler-manifest", "compiler_manifest.py"):
            self.assertFalse((SCRIPTS / name).exists())

    def test_short(self):
        self.assertEqual(m.resolve_version("solidity", "0.8.26", [JS, BIN]), V)
        alt = m.keys("solidity", "0.8.26+commit.12345678")[0]
        with self.assertRaisesRegex(ValueError, "12345678.*8a97fa7a"):
            m.resolve_version("solidity", "0.8.26", [JS, alt])
