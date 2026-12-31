import hashlib
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from contextlib import redirect_stdout
from io import StringIO

from test_manifest import FE, JS, BIN, m

install = m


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
        (self.repo / ".gitignore").write_text(".env\nexec-compilers/\n.env.compiler-*\n")
        self.git("add", ".gitignore")
        self.env = self.repo / ".env"
        self.env.write_text(f"SECRET=keep\nCOMPILER_STORE={self.store}\n")
        self.commit([FE])
        for ctx in (patch.object(install, "ROOT", self.repo),
                    patch.dict(os.environ)):
            ctx.start()
            self.addCleanup(ctx.stop)
        for key in m.MANAGED:
            os.environ.pop(key, None)
        self.download_original = m.download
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

    def stage(self, fresh=False, verify=False, commit=None, verbose=False):
        before = set(self.store.iterdir())
        args = ["verify" if verify else "install"]
        if commit is not None:
            args.extend(["--commit", commit])
        install.main(args + (["--fresh"] if fresh else []) + (["--verbose"] if verbose else []))
        new = set(self.store.iterdir()) - before
        if verify:
            self.assertFalse(new)
            return
        if not new:
            return Path(m.read_config()[1]["COMPILER_SNAPSHOT"])
        self.assertEqual(len(new), 1)
        return new.pop()

    def test_verbose_install_and_verify_progress(self):
        output = StringIO()
        with redirect_stdout(output):
            self.stage()
        self.assertNotIn("[1/1]", output.getvalue())
        output = StringIO()
        with redirect_stdout(output):
            self.stage(verify=True, verbose=True)
        text = output.getvalue()
        self.assertIn("[1/1] verifying " + FE, text)
        self.assertIn("[1/1] verified " + FE, text)

    def test_verbose_install_reports_download(self):
        output = StringIO()
        with redirect_stdout(output):
            self.stage(verbose=True)
        text = output.getvalue()
        self.assertIn("[1/1] downloading " + FE, text)
        self.assertIn("[1/1] verified " + FE, text)

    def test_incremental_and_revoked_rollback(self):
        first = self.stage()
        self.download.reset_mock()
        self.commit([JS, BIN, FE])
        second = self.stage()
        self.assertEqual(self.download.call_count, 2)
        self.assertFalse((first / FE).samefile(second / FE))
        self.stage(verify=True)
        self.commit([JS, BIN])
        with self.assertRaisesRegex(ValueError, "revoked"):
            self.stage(verify=True)
        self.download.reset_mock()
        with patch.object(install, "recorded", side_effect=AssertionError):
            clean = self.stage(fresh=True)
        self.assertEqual(self.download.call_count, 2)
        self.assertFalse((clean / FE).exists())
        self.stage(verify=True)
        self.assertEqual(self.download.call_count, 2)

    def test_default_head_and_explicit_commit(self):
        head = self.git("rev-parse", "HEAD")
        for commit in (None, head):
            snapshot = self.stage(commit=commit)
            self.assertTrue(snapshot.name.startswith(head + "-"))
            self.stage(verify=True, commit=commit)
        self.assertEqual(self.download.call_count, 1)

    def test_dirty_checkout_and_mismatched_commit(self):
        self.path.write_bytes(data([JS]))
        with self.assertRaisesRegex(ValueError, "clean checkout"):
            self.stage()
        old = self.git("rev-parse", "HEAD")
        self.commit([JS])
        for commit in (old, old[:8], "", "main"):
            for options in ({}, {"fresh": True}, {"verify": True}):
                with self.subTest(commit=commit, options=options):
                    with self.assertRaisesRegex(ValueError, "HEAD"):
                        self.stage(commit=commit, **options)
        self.download.assert_not_called()
        self.assertFalse(list(self.store.iterdir()))

    def test_failure_does_not_publish(self):
        active = self.stage()
        before = set(self.store.iterdir())
        self.commit([JS, FE])
        for reason in (OSError(28, "No space"), InterruptedError("interrupted"),
                       lambda k, p: p.write_bytes(b"wrong")):
            self.download.side_effect = reason
            with self.assertRaises((ValueError, OSError)):
                self.stage()
            self.assertEqual({p for p in self.store.iterdir() if not p.name.startswith(".")}, before)
            self.assertEqual((active / FE).read_text(), FE)
            self.stage(verify=True)

    def test_reject_changed_or_unsafe_snapshot(self):
        for change in ("missing", "extra", "digest", "permission", "symlink",
                       "hardlink", "manifest", "linked-directory"):
            with self.subTest(change=change):
                path = self.stage(fresh=True)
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

    def test_resume(self):
        keys = [m.keys("fe", f"1.0.{i}")[0] for i in range(245)]
        content = data(keys)
        stop = sorted(keys)[239]

        def fetch(key, path):
            path.write_bytes(key.encode())
            if key == stop:
                raise m.Transient("timeout")

        with patch.object(m.time, "sleep") as wait:
            self.download.side_effect = fetch
            with self.assertRaisesRegex(ValueError, "239/245"):
                m.stage(self.store, "a"*40, content)
            self.assertEqual([x[0][0] for x in wait.call_args_list], [1, 2, 4])
        self.assertEqual(self.download.call_count, 243)
        self.download.reset_mock()
        self.download.side_effect = lambda k, p: p.write_bytes(k.encode())
        m.stage(self.store, "a"*40, content)
        self.assertEqual(self.download.call_count, 6)

    def test_store(self):
        self.assertEqual(m.resolve_store(self.repo, {}), self.repo / "exec-compilers")
        link = self.base / "link"
        link.symlink_to(self.store)
        for path in (link, self.repo, self.repo / "other", self.repo.parent):
            with self.assertRaises(ValueError):
                m.resolve_store(self.repo, {"COMPILER_STORE": str(path)})
        with m.lock(self.store), self.assertRaises(BlockingIOError):
            with m.lock(self.store):
                self.fail()

    def test_http(self):
        target = self.store / "file"
        with patch.object(m.subprocess, "run") as run:
            for status in (429, 500, 503, 404):
                run.return_value = subprocess.CompletedProcess([], 22, str(status).encode())
                with self.assertRaises(m.Transient if status != 404 else ValueError):
                    self.download_original(FE, target)

    def test_progress(self):
        content = data([FE])
        path = m.staging(self.store, content)
        (path / "fe").mkdir(parents=True)
        (path / ".part").write_bytes(b"half")
        (path / FE).write_bytes(b"wrong")
        (path / FE).chmod(0o555)
        with self.assertRaisesRegex(ValueError, "Digest mismatch"):
            m.stage(self.store, "a"*40, content)
        self.assertFalse((path / ".part").exists())
        m.stage(self.store, "a"*40, data([FE, JS]))
        m.stage(self.store, "a"*40, content, fresh=True)
        self.assertEqual(self.download.call_count, 3)

    def test_selection(self):
        first = self.stage()
        self.commit([JS, FE])
        second = self.stage()
        before = self.env.read_bytes()
        self.assertEqual(second, self.stage())
        m.main(["status"])
        m.main(["verify"])
        self.assertEqual(before, self.env.read_bytes())
        m.main(["rollback"])
        self.assertIn(f"COMPILER_SNAPSHOT={first}\n", self.env.read_text())
        self.commit([FE])
        with self.assertRaisesRegex(ValueError, "revoked"):
            m.main(["rollback"])

    def test_config_failure(self):
        original = self.env.read_bytes()
        with patch.object(m.os, "replace", side_effect=OSError("full")):
            with self.assertRaises(OSError):
                self.stage()
        self.assertEqual(self.env.read_bytes(), original)
        self.stage()
        self.assertEqual(self.download.call_count, 1)
        self.assertTrue(self.env.read_bytes().startswith(original))
        with patch.dict(os.environ, COMPILER_SNAPSHOT="/old"), self.assertRaises(ValueError):
            m.main(["verify"])
        self.env.write_bytes(original * 2)
        with self.assertRaises(ValueError):
            m.main(["update"])

    def test_default_install(self):
        self.env.unlink()
        m.main(["install"])
        self.assertIn(str(self.repo / "exec-compilers"), self.env.read_text())
        self.assertFalse(self.git("status", "--porcelain"))

    def test_local_conflicts(self):
        self.env.chmod(0o666)
        with self.assertRaises(ValueError):
            m.main(["install"])
        self.env.chmod(0o600)
        self.git("add", "-f", ".env")
        with self.assertRaisesRegex(ValueError, "tracked"):
            m.main(["install"])
        self.download.assert_not_called()

    def test_migration_and_config_race(self):
        head = self.git("rev-parse", "HEAD")
        old = m.stage(self.store, head, self.path.read_bytes())
        with self.env.open("a") as file:
            file.write(f"COMPILER_SNAPSHOT={old}\n")
        m.main(["verify"])
        self.commit([FE, JS])

        def concurrent(key, path):
            path.write_bytes(key.encode())
            with self.env.open("a") as file:
                file.write("COMMENT=changed\n")

        self.download.side_effect = concurrent
        with self.assertRaisesRegex(ValueError, "changed"):
            m.main(["update"])
        self.assertTrue(self.env.read_text().endswith(f"={old}\nCOMMENT=changed\n"))

    def test_interrupted_headers(self):
        path = m.staging(self.store, data([FE]))
        path.mkdir()
        (path / ".headers").write_bytes(b"incomplete")
        self.stage()

    def test_incremental_reads_source_once(self):
        self.stage()
        self.commit([FE, JS])
        with patch.object(m, "recorded", wraps=m.recorded) as check:
            self.stage()
            self.assertEqual(check.call_count, 1)

    def test_compose_override(self):
        for name in ("COMPOSE_ENV_FILES", "COMPOSE_DISABLE_ENV_FILE"):
            with patch.dict(os.environ, {name: "other"}), self.assertRaisesRegex(ValueError, name):
                m.main(["install"])
        self.download.assert_not_called()
