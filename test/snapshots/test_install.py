import hashlib
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from contextlib import redirect_stdout
from io import StringIO

from test_manifest import FE, JS, BIN, m, tool

install = tool("install-compiler-snapshot")


def data(keys):
    return m.render({k: hashlib.sha256(k.encode()).hexdigest() for k in keys})


class SnapshotTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.store = self.base / "releases"
        self.store.mkdir(mode=0o700)
        self.repo = self.base / "project"
        self.repo.mkdir()
        self.git("init", "-q")
        self.path = self.repo / m.MANIFEST
        self.path.parent.mkdir(parents=True)
        self.approval = self.store / "approved-commit"
        self.commit([FE])
        for ctx in (patch.object(install, "ROOT", self.repo),
                    patch.dict(os.environ, COMPILER_STORE=str(self.store), COMPILER_SNAPSHOT="")):
            ctx.start()
            self.addCleanup(ctx.stop)
        fetch = patch.object(install, "download", side_effect=lambda k, p: p.write_bytes(k.encode()))
        self.download = fetch.start()
        self.addCleanup(fetch.stop)

    def git(self, *args):
        return subprocess.check_output(["git", "-C", str(self.repo), *args]).decode().strip()

    def commit(self, keys):
        self.path.write_bytes(data(keys))
        self.git("add", str(m.MANIFEST))
        self.git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
                 "commit", "-qm", "fixture")
        self.approval.write_text(self.git("rev-parse", "HEAD"))

    def stage(self, fresh=False, verify=False, verbose=False):
        before = set(self.store.iterdir())
        install.run(type("Args", (), dict(fresh=fresh, verify_only=verify, verbose=verbose)))
        new = set(self.store.iterdir()) - before
        if verify:
            self.assertFalse(new)
            return
        self.assertEqual(len(new), 1)
        return new.pop()

    def test_verbose_install_and_verify_progress(self):
        output = StringIO()
        with redirect_stdout(output):
            snapshot = self.stage(verbose=True)
        text = output.getvalue()
        self.assertIn("[1/1] downloading " + FE, text)
        self.assertIn("[1/1] verified " + FE, text)
        os.environ["COMPILER_SNAPSHOT"] = str(snapshot)
        output = StringIO()
        with redirect_stdout(output):
            self.stage(verify=True, verbose=True)
        text = output.getvalue()
        self.assertIn("[1/1] verifying " + FE, text)
        self.assertIn("[1/1] verified " + FE, text)

    def test_default_mode_has_no_per_file_progress(self):
        output = StringIO()
        with redirect_stdout(output):
            self.stage()
        self.assertNotIn("[1/1]", output.getvalue())

    def test_incremental_and_revoked_rollback(self):
        first = self.stage()
        os.environ["COMPILER_SNAPSHOT"] = str(first)
        self.download.reset_mock()
        self.commit([JS, BIN, FE])
        second = self.stage()
        self.assertEqual(self.download.call_count, 2)
        self.assertFalse((first / FE).samefile(second / FE))
        self.assertEqual(os.environ["COMPILER_SNAPSHOT"], str(first))
        self.stage(verify=True)
        os.environ["COMPILER_SNAPSHOT"] = str(second)
        self.commit([JS, BIN])
        with self.assertRaisesRegex(ValueError, "revoked"):
            self.stage(verify=True)
        self.download.reset_mock()
        with patch.object(install, "recorded", side_effect=AssertionError):
            clean = self.stage(fresh=True)
        self.assertEqual(self.download.call_count, 2)
        self.assertFalse((clean / FE).exists())
        os.environ["COMPILER_SNAPSHOT"] = str(clean)
        self.stage(verify=True)
        self.assertEqual(self.download.call_count, 2)

    def test_dirty_or_unapproved_checkout(self):
        self.path.write_bytes(data([JS]))
        with self.assertRaisesRegex(ValueError, "clean checkout"):
            self.stage()
        old = self.approval.read_text()
        self.commit([JS])
        self.approval.write_text(old)
        with self.assertRaisesRegex(ValueError, "clean checkout"):
            self.stage()
        self.download.assert_not_called()

    def test_failure_does_not_publish(self):
        active = self.stage()
        os.environ["COMPILER_SNAPSHOT"] = str(active)
        before = set(self.store.iterdir())
        self.commit([JS, FE])
        for reason in (OSError(28, "No space"), InterruptedError("interrupted"),
                       lambda k, p: p.write_bytes(b"wrong")):
            self.download.side_effect = reason
            with self.assertRaises((ValueError, OSError)):
                self.stage()
            self.assertEqual(set(self.store.iterdir()), before)
            self.assertEqual((active / FE).read_text(), FE)
            self.stage(verify=True)

    def test_reject_changed_or_unsafe_snapshot(self):
        for change in ("missing", "extra", "digest", "permission", "symlink",
                       "hardlink", "manifest", "linked-directory"):
            with self.subTest(change=change):
                path = self.stage(fresh=True)
                os.environ["COMPILER_SNAPSHOT"] = str(path)
                file = path / FE
                if change == "missing":
                    file.unlink()
                elif change == "extra":
                    (path / "bin/extra").touch()
                elif change == "permission":
                    file.chmod(0o444)
                elif change == "symlink":
                    file.rename(self.base / "file")
                    file.symlink_to(self.base / "file")
                elif change == "hardlink":
                    os.link(file, self.base / "alias")
                elif change == "linked-directory":
                    (path / "js").rename(self.base / "js")
                    (path / "js").symlink_to(self.base / "js")
                else:
                    target = file if change == "digest" else path / m.MANIFEST.name
                    target.chmod(0o600)
                    target.write_bytes(b"wrong")
                    target.chmod(0o555)
                self.download.reset_mock()
                for verify in (True, False):
                    with self.assertRaises((OSError, ValueError)):
                        self.stage(verify=verify)
                self.download.assert_not_called()
