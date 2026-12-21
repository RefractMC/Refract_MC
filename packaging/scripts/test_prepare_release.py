"""Regressions for the one-command release bump."""

import importlib.util
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("prepare_release", SCRIPTS / "prepare-release.py")
prepare_release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(prepare_release)

PACKAGE = '{\n  "name": "app",\n  "version": "1.5.1",\n  "private": true\n}\n'
CARGO = '[package]\nname = "refract-tauri"\nversion = "1.5.1"\n\n[dependencies]\nserde = "1.5.1"\n'
LOCK = ('[[package]]\nname = "autocfg"\nversion = "1.5.1"\n\n'
        '[[package]]\nname = "refract-tauri"\nversion = "1.5.1"\n')
KNOWLEDGE = """---
updated: 2026-12-06
project_version: 1.5.1
---

> Prepared for the 1.5.1 release on 2026-12-06. The root version is older.

Users upgrading from 1.5.1 or earlier get one opaque start.

- The root `package.json` version (`1.0.1`) is stale relative to the desktop packages (`1.5.1`).
"""


def fake_prepare(root, tag, write=False):
    # Stands in for the GitHub lookups: adds the section and collects the fragments.
    log = root / "CHANGELOG.md"
    log.write_text(log.read_text().replace("## 1.5.1", f"## {tag[1:]}\n\n* Fixed.\n\n## 1.5.1"))
    for fragment in (root / ".changes").iterdir():
        fragment.unlink()


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        base = Path(temp.name)
        self.root = base / "work"
        origin = base / "origin.git"
        subprocess.run(["git", "init", "--quiet", "--bare", "-b", "main", origin], check=True)
        subprocess.run(["git", "init", "--quiet", "-b", "main", self.root], check=True)
        self.hooks = base / "hooks"
        self.hooks.mkdir()
        for key, value in (("user.name", "Test"), ("user.email", "test@example.com"),
                           ("core.hooksPath", str(self.hooks)), ("tag.gpgSign", "false"),
                           ("commit.gpgSign", "false")):
            self.git("config", key, value)
        self.git("remote", "add", "origin", str(origin))
        files = {
            "apps/renderer/package.json": PACKAGE,
            "apps/tauri/package.json": PACKAGE,
            "apps/tauri/src-tauri/tauri.conf.json": PACKAGE,
            "apps/tauri/src-tauri/Cargo.toml": CARGO,
            "apps/tauri/src-tauri/Cargo.lock": LOCK,
            "PROJECT_KNOWLEDGE.md": KNOWLEDGE,
            "CHANGELOG.md": "# Changelog\n\n## 1.5.1\n\n* Old.\n",
            ".changes/fix.md": "---\ncategory: fixed\n---\n\nFixed.\n",
        }
        for name, text in files.items():
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text)
        self.git("add", "-A")
        self.git("commit", "--quiet", "-m", "initial")
        self.git("push", "--quiet", "origin", "main")
        self.start = self.git("rev-parse", "HEAD")

    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.root, text=True).strip()

    def release(self, increment="patch"):
        with patch.object(prepare_release.changelog, "prepare", side_effect=fake_prepare), \
                patch.object(prepare_release, "date") as today:
            today.today.return_value.isoformat.return_value = "2026-12-21"
            return prepare_release.release(self.root, increment)

    def assert_unchanged(self):
        self.assertEqual(self.git("rev-parse", "HEAD"), self.start)
        self.assertEqual(self.git("status", "--porcelain"), "")
        self.assertEqual(self.git("tag", "--list"), "")

    def test_patch_release_bumps_commits_and_tags(self):
        self.assertEqual(self.release(), "v1.5.2")
        self.assertEqual(self.git("status", "--porcelain"), "")
        self.assertEqual(self.git("log", "-1", "--format=%s"), "chore(release): prepare 1.5.2")
        self.assertEqual(self.git("cat-file", "-t", "refs/tags/v1.5.2"), "tag")
        self.assertEqual(self.git("rev-parse", "v1.5.2^{commit}"), self.git("rev-parse", "HEAD"))
        self.assertEqual(set(prepare_release.app_versions(self.root).values()), {"1.5.2"})
        cargo = (self.root / "apps/tauri/src-tauri/Cargo.toml").read_text()
        self.assertIn('serde = "1.5.1"', cargo)
        lock = (self.root / "apps/tauri/src-tauri/Cargo.lock").read_text()
        self.assertIn('name = "autocfg"\nversion = "1.5.1"', lock)
        knowledge = (self.root / "PROJECT_KNOWLEDGE.md").read_text()
        for text in ("updated: 2026-12-21", "project_version: 1.5.2",
                     "Prepared for the 1.5.2 release on 2026-12-21.", "desktop packages (`1.5.2`)",
                     "upgrading from 1.5.1 or earlier"):
            self.assertIn(text, knowledge)
        self.assertFalse((self.root / ".changes/fix.md").exists())

    def test_minor_and_major_increments(self):
        self.assertEqual(prepare_release.next_version("1.5.1", "minor"), "1.6.0")
        self.assertEqual(prepare_release.next_version("1.5.1", "major"), "2.0.0")

    def test_crlf_checkout_keeps_its_line_endings(self):
        for name in ("apps/tauri/src-tauri/Cargo.lock", "PROJECT_KNOWLEDGE.md"):
            path = self.root / name
            path.write_bytes(path.read_bytes().replace(b"\n", b"\r\n"))
        self.git("commit", "--quiet", "-am", "crlf")
        self.git("push", "--quiet", "origin", "main")
        self.release()
        lock = (self.root / "apps/tauri/src-tauri/Cargo.lock").read_bytes()
        self.assertIn(b'name = "refract-tauri"\r\nversion = "1.5.2"\r\n', lock)
        self.assertIn(b"project_version: 1.5.2\r\n", (self.root / "PROJECT_KNOWLEDGE.md").read_bytes())

    def test_refuses_unsafe_starting_points(self):
        cases = {
            "main branch": lambda: self.git("switch", "--quiet", "-c", "other"),
            "tracked changes": lambda: (self.root / "CHANGELOG.md").write_text("edited"),
            "origin/main": lambda: self.git("commit", "--quiet", "--allow-empty", "-m", "local"),
            "agree": lambda: (self.root / "apps/tauri/package.json").write_text(PACKAGE.replace("1.5.1", "1.5.0")),
            "already exists": lambda: self.git("tag", "v1.5.2"),
            "exists": self.push_tag_only_to_origin,
            "PROJECT_KNOWLEDGE.md": lambda: (self.root / "PROJECT_KNOWLEDGE.md").write_text("no snapshot\n"),
        }
        for message, setup in cases.items():
            with self.subTest(message):
                setup()
                if message in ("agree", "PROJECT_KNOWLEDGE.md"):
                    self.git("commit", "--quiet", "-am", message)
                    self.git("push", "--quiet", "origin", "main")
                with self.assertRaisesRegex(ValueError, message):
                    self.release()
                self.assertTrue((self.root / ".changes/fix.md").exists())
                self.git("switch", "--quiet", "main")
                self.git("reset", "--quiet", "--hard", self.start)
                self.git("push", "--quiet", "--force", "origin", "main")
                for tag in self.git("tag", "--list").split():
                    self.git("tag", "-d", tag)
                for ref in self.git("ls-remote", "--tags", "--refs", "origin").split()[1::2]:
                    self.git("push", "--quiet", "origin", "--delete", ref)

    def push_tag_only_to_origin(self):
        self.git("tag", "v1.5.2")
        self.git("push", "--quiet", "origin", "v1.5.2")
        self.git("tag", "-d", "v1.5.2")

    def test_failed_commit_restores_the_checkout(self):
        hook = self.hooks / "pre-commit"
        hook.write_text("#!/bin/sh\nexit 1\n")
        hook.chmod(0o755)
        with self.assertRaises(subprocess.CalledProcessError):
            self.release()
        self.assert_unchanged()
        self.assertEqual(prepare_release.app_versions(self.root)["apps/tauri/package.json"], "1.5.1")

    def test_refused_notes_keep_edits_made_meanwhile(self):
        def edit_then_refuse(root, tag, write=False):
            (root / ".changes/fix.md").write_text("edited meanwhile")
            raise ValueError("Changelog or fragments have local edits")

        with patch.object(prepare_release.changelog, "prepare", side_effect=edit_then_refuse):
            with self.assertRaisesRegex(ValueError, "local edits"):
                prepare_release.release(self.root, "patch")
        self.assertEqual((self.root / ".changes/fix.md").read_text(), "edited meanwhile")

    def test_release_file_edited_during_lookups_is_kept(self):
        def edit_release_file(root, tag, write=False):
            fake_prepare(root, tag, write)
            (root / "apps/tauri/src-tauri/Cargo.toml").write_text(CARGO + "# edited meanwhile\n")

        with patch.object(prepare_release.changelog, "prepare", side_effect=edit_release_file):
            with self.assertRaisesRegex(ValueError, "changed while the notes were built"):
                prepare_release.release(self.root, "patch")
        self.assertIn("# edited meanwhile", (self.root / "apps/tauri/src-tauri/Cargo.toml").read_text())
        self.assertEqual(self.git("status", "--porcelain"), "M apps/tauri/src-tauri/Cargo.toml")
        self.assertEqual(self.git("rev-parse", "HEAD"), self.start)

    def test_release_commit_leaves_out_unrelated_staged_files(self):
        def stage_other_file(root, tag, write=False):
            fake_prepare(root, tag, write)
            (root / "notes.txt").write_text("unrelated")
            subprocess.run(["git", "add", "notes.txt"], cwd=root, check=True)

        with patch.object(prepare_release.changelog, "prepare", side_effect=stage_other_file), \
                patch.object(prepare_release, "date") as today:
            today.today.return_value.isoformat.return_value = "2026-12-21"
            prepare_release.release(self.root, "patch")
        self.assertNotIn("notes.txt", self.git("show", "--name-only", "--format=", "HEAD"))
        self.assertIn(".changes/fix.md", self.git("show", "--name-only", "--format=", "HEAD"))
        self.assertEqual(self.git("status", "--porcelain"), "A  notes.txt")

    def test_failed_notes_leave_nothing_to_undo(self):
        with patch.object(prepare_release.changelog, "prepare", side_effect=OSError("offline")):
            with self.assertRaises(OSError):
                prepare_release.release(self.root, "patch")
        self.assert_unchanged()


if __name__ == "__main__":
    unittest.main()
