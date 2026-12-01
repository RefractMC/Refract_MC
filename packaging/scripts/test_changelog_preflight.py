"""Exercise release note checks against a pull request merge result."""

import shutil
import tempfile
import unittest
from pathlib import Path

import changelog


@unittest.skipUnless(shutil.which("git"), "release preparation regression needs Git")
class ReleasePreparationChecks(unittest.TestCase):
    def test_release_pr_must_collect_fragments_from_the_base(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            def git(*args):
                return changelog.git(root, *args).strip()

            git("init", "-q", "-b", "main")
            git("config", "user.name", "Test Maintainer")
            git("config", "user.email", "maintainer@example.invalid")
            git("config", "commit.gpgsign", "false")
            aliases = root / changelog.ACCOUNT_ALIASES
            aliases.parent.mkdir()
            aliases.write_text("", encoding="utf-8")
            log = root / "CHANGELOG.md"
            log.write_text("# Changelog\n\n## 1.5.0\n\n- First release\n", encoding="utf-8")
            git("add", ".")
            git("commit", "-qm", "chore: add release history")

            git("switch", "-qc", "release-prep")
            log.write_text(log.read_text(encoding="utf-8").replace("## 1.5.0", "## 1.6.0\n\n- New release\n\n## 1.5.0"),
                           encoding="utf-8")
            git("add", "CHANGELOG.md")
            git("commit", "-qm", "chore: prepare release")
            changelog.check(root, base="main")

            git("switch", "-q", "main")
            fragment = root / ".changes" / "late-feature.md"
            fragment.parent.mkdir()
            fragment.write_text("---\ncategory: added\n---\nA late feature\n", encoding="utf-8")
            git("add", ".changes")
            git("commit", "-qm", "feat: add late feature")
            changelog.check(root, base="HEAD^")

            git("merge", "--no-commit", "--no-ff", "release-prep")
            with self.assertRaisesRegex(ValueError, r"Uncollected changelog entries for v1.6.0: \.changes/late-feature\.md"):
                changelog.check(root, base="main")

            fragment.unlink()
            changelog.check(root, base="main")
