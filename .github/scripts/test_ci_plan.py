import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from ci_plan import JOBS, PLATFORMS, plan_for_event, plan_for_paths, summary_rows


class PathTests(unittest.TestCase):
    def test_docs_skip_builds(self):
        plan = plan_for_paths(["CONTRIBUTING.md", ".changes/launcher.md"], "pull_request")
        self.assertEqual(plan["jobs"], ["changelog", "static"])
        self.assertEqual(plan["static"], ["format"])

    def test_lexmit_outputs_do_not_trigger_builds(self):
        plan = plan_for_paths(
            ["README.md", "assets/i18n/status/ru.svg", "translation-contributors.generated.json"],
            "push",
        )
        self.assertEqual(plan["jobs"], ["translations", "static"])
        self.assertEqual(plan["static"], ["format"])

    def test_english_also_changes_native_input(self):
        locale = plan_for_paths(["locales/de.json"], "pull_request")
        english = plan_for_paths(["locales/en.json"], "pull_request")
        self.assertEqual(locale["jobs"], ["translations", "static", "nix", "bundles"])
        self.assertEqual(english["jobs"], ["translations", "static", "native", "nix", "bundles"])
        self.assertEqual(english["bundles"], list(PLATFORMS))
        self.assertIn("typecheck", english["static"])

    def test_renderer_source_and_tests_use_different_checks(self):
        source = plan_for_paths(["apps/renderer/src/renderer/src/main.tsx"], "pull_request")
        tests = plan_for_paths(["apps/renderer/tests/settings-writer.test.ts"], "pull_request")
        self.assertIn("renderer-build", source["static"])
        self.assertIn("nix", source["jobs"])
        self.assertEqual(tests["jobs"], ["static"])
        self.assertEqual(tests["static"], ["format", "lint", "renderer-tests"])

    def test_formatted_files_select_the_format_check(self):
        docs = plan_for_paths(["README.md"], "pull_request")
        configs = plan_for_paths([".oxlintrc.json", ".oxfmtrc.json"], "pull_request")
        rust = plan_for_paths(["apps/tauri/src-tauri/src/auth.rs"], "pull_request")
        self.assertEqual(docs["static"], ["format"])
        self.assertTrue(docs["javascript"])
        self.assertEqual(configs["jobs"], ["static"])
        self.assertEqual(configs["static"], ["format", "lint"])
        self.assertNotIn("format", rust["static"])

    def test_native_source_runs_the_nix_sandbox(self):
        plan = plan_for_paths(["apps/tauri/src-tauri/src/auth.rs"], "pull_request")
        self.assertEqual(plan["jobs"], ["static", "native", "nix", "bundles"])
        self.assertEqual(plan["static"], ["contracts", "rustfmt"])
        self.assertEqual(len(plan["native"]), len(PLATFORMS))

    def test_mixed_paths_combine_jobs_for_both_events(self):
        paths = [
            "apps/tauri/src-tauri/tauri.windows.conf.json",
            "apps/tauri/src-tauri/Tauri.macos.toml",
            ".changes/fix.md",
        ]
        pr = plan_for_paths(paths, "pull_request")
        self.assertEqual(pr, plan_for_paths(paths, "push"))
        self.assertEqual(pr["jobs"], ["changelog", "static", "native", "bundles"])
        self.assertEqual(pr["bundles"], ["windows", "macos-arm", "macos-intel"])

    def test_aur_and_msix_use_their_own_checks(self):
        plan = plan_for_paths(
            ["packaging/aur/PKGBUILD", "packaging/msix/build-msix.ps1"], "pull_request"
        )
        self.assertEqual(plan["jobs"], ["static"])
        self.assertEqual(plan["static"], ["aur", "msix"])

    def test_dependency_review_only_runs_before_merge(self):
        for path in (
            "pnpm-lock.yaml",
            ".npmrc",
            "packages/core/package.json",
            "packages/new-workspace/package.json",
            "apps/tauri/src-tauri/Cargo.lock",
        ):
            with self.subTest(path=path):
                pr = plan_for_paths([path], "pull_request")
                pushed = plan_for_paths([path], "push")
                self.assertIn("dependency-review", pr["jobs"])
                self.assertEqual(pr["jobs"][:-1], pushed["jobs"])
                self.assertIn("nix", pushed["jobs"])

    def test_unknown_and_policy_paths_select_the_full_pr_suite(self):
        for path in ("new-input.json", ".github/scripts/ci_plan.py", ".github/workflows/packaging.yml"):
            with self.subTest(path=path):
                plan = plan_for_paths([path], "pull_request")
                self.assertEqual(plan["jobs"], list(JOBS))

    def test_manual_and_scheduled_runs_select_builds_without_pr_review(self):
        for event in ("workflow_dispatch", "schedule"):
            plan = plan_for_event(event, {})
            self.assertEqual(plan["jobs"], list(JOBS[:-1]))


class GitEventTests(unittest.TestCase):
    def test_merge_result_and_push_select_both_sides_of_a_rename(self):
        def git(*args):
            return subprocess.check_output(["git", *args], stderr=subprocess.DEVNULL).decode().strip()

        current = Path.cwd()
        with tempfile.TemporaryDirectory() as directory:
            try:
                os.chdir(directory)
                git("init", "-b", "main")
                git("config", "user.email", "test@example.com")
                git("config", "user.name", "CI test")
                git("config", "commit.gpgsign", "false")
                git("config", "core.hooksPath", os.devnull)
                native = Path("apps/tauri/src-tauri")
                native.mkdir(parents=True)
                original = native / "tauri.linux.conf.json"
                original.write_text("{}\n")
                git("add", ".")
                git("commit", "-m", "Base")
                original_base = git("rev-parse", "HEAD")
                git("checkout", "-b", "topic")
                git("mv", str(original), str(native / "tauri.windows.conf.json"))
                git("commit", "-m", "Move config")
                head = git("rev-parse", "HEAD")
                git("checkout", "main")
                git("commit", "--allow-empty", "-m", "Advance main")
                actual_base = git("rev-parse", "HEAD")
                git("merge", "--no-ff", "-m", "Test merge", "topic")
                with patch.dict(os.environ, GITHUB_SHA=git("rev-parse", "HEAD")):
                    pr = plan_for_event("pull_request", {"pull_request": {"head": {"sha": head}}})
                    pushed = plan_for_event("push", {"before": actual_base})
                    missing_base = plan_for_event("push", {"before": "0" * 40})
                    wrong_head = plan_for_event("pull_request", {"pull_request": {"head": {"sha": original_base}}})
            finally:
                os.chdir(current)

        self.assertEqual(pr, pushed)
        self.assertEqual(pr["base"], actual_base)
        self.assertEqual(pr["bundles"], ["windows", "linux"])
        self.assertIn("nix", pr["jobs"])
        self.assertEqual(wrong_head["jobs"], list(JOBS))
        self.assertEqual(missing_base["jobs"], list(JOBS[:-1]))
        self.assertEqual(missing_base["base"], "")


class SummaryTests(unittest.TestCase):
    def test_only_planned_skips_are_accepted(self):
        plan = plan_for_paths([".changes/fix.md"], "pull_request")
        needs = {
            job: {"result": "success" if job in plan["jobs"] else "skipped"}
            for job in JOBS
        }
        needs["plan"] = {"result": "success", "outputs": {"plan": json.dumps(plan)}}
        self.assertTrue(all(expected == result for _, expected, result in summary_rows(needs)))
        for unexpected in ("failure", "skipped", "cancelled"):
            needs["changelog"]["result"] = unexpected
            self.assertIn(("changelog", "success", unexpected), summary_rows(needs))

        needs["plan"]["result"] = "failure"
        self.assertEqual(summary_rows(needs), [("Plan", "success", "failure")])
