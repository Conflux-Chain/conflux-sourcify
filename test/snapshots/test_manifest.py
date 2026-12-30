"""Offline tests for the deployer's manifest tools."""
import argparse
import importlib.machinery
import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[2] / "scripts"
sys.path.insert(0, str(SCRIPTS))
import compiler_manifest as m


def tool(name):
    loader = importlib.machinery.SourceFileLoader(name, str(SCRIPTS / name))
    module = importlib.util.module_from_spec(importlib.util.spec_from_loader(name, loader))
    loader.exec_module(module)
    return module


update = tool("update-compiler-manifest")
V = "0.8.26+commit.8a97fa7a"
JS, BIN = m.keys("solidity", V)
FE, = m.keys("fe", "26.0.0")
A, B = "1" * 64, "2" * 64


class ManifestTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name).resolve() / "manifest"
        self.initial = m.render({FE: A})
        self.path.write_bytes(self.initial)

    def run_tool(self, **flags):
        args = dict(check=False, add=None, revoke=None)
        update.update(self.path, argparse.Namespace(**{**args, **flags}))

    def test_check_and_edit(self):
        with patch.object(update, "catalog", side_effect=[{JS: A, BIN: B}, {FE: A}, {}]):
            self.run_tool(check=True)
        self.assertEqual(self.path.read_bytes(), self.initial)
        with patch.object(update, "catalog", return_value={JS: A, BIN: B}):
            self.run_tool(add=("solidity", V))
        self.assertEqual(m.parse(self.path.read_bytes()), {JS: A, BIN: B, FE: A})
        with patch.object(update, "catalog", side_effect=AssertionError):
            self.run_tool(revoke=("solidity", V))
        self.assertEqual(self.path.read_bytes(), self.initial)

    def test_failures_leave_original_intact(self):
        for releases in ({FE: B}, {FE: None}, {}, {FE: "invalid"}):
            with patch.object(update, "catalog", return_value=releases):
                with self.assertRaises(ValueError):
                    self.run_tool(add=("fe", "26.0.0"))
            self.assertEqual(self.path.read_bytes(), self.initial)

    def test_reject_incomplete_duplicate_or_invalid(self):
        for data in (b"", self.initial * 2, f"{A}  {BIN}\n".encode(), b"bad",
                     f"{A}  js/unknown.js\n".encode()):
            with self.assertRaises(ValueError):
                m.parse(data)

    def test_missing_runtime_is_not_a_candidate(self):
        for version in m.NO_RUNTIME:
            name = f"soljson-v{version}.js"
            index = dict(releases={version.split("+")[0]: name},
                         builds=[dict(longVersion=version, path=name, sha256=A)])
            self.assertEqual(m.solc_index("js", index), {})
            with self.assertRaises(ValueError):
                m.keys("solidity", version)

    def test_extra_stable_build_and_exact_pairing(self):
        alt = "0.8.26+commit.12345678"
        def build(v):
            return dict(path=m.keys("solidity", v)[0][3:], longVersion=v, sha256="0x"+A)
        index = dict(releases={"0.8.26": JS[3:]}, builds=[build(V), build(alt)])
        self.assertEqual(len(m.solc_index("js", index)), 2)
        with patch.object(update, "catalog", return_value={JS: A, m.keys("solidity", alt)[1]: B}):
            self.run_tool(add=("solidity", V))
        self.assertEqual(m.parse(self.path.read_bytes()), {JS: A, FE: A})

    def test_release_identity_and_digest(self):
        asset = dict(name="fe_linux_amd64", browser_download_url=m.source(FE), digest="sha256:"+A)
        records = [dict(tag_name="v26.0.0", draft=False, assets=[asset])]
        self.assertEqual(dict(m.github_index("fe", records)), {FE: A})
        asset["digest"] = None
        self.assertEqual(dict(m.github_index("fe", records)), {FE: None})
        asset["browser_download_url"] = "https://example.invalid/"
        with self.assertRaises(ValueError):
            list(m.github_index("fe", records))
