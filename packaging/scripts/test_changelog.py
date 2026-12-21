import contextlib
import io
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import changelog
import release


def plain(notes):
    # Attribution tests read the GitHub form, where credits are plain #N and @login.
    return release.github_body(notes)


class FragmentTests(unittest.TestCase):
    def test_wrapped_paragraphs_and_invalid_entries(self):
        note = "---\ncategory: fixed\n---\n\nFixed a crash\non exit.\n"
        self.assertEqual(changelog.parse_fragment("game-exit.md", note), changelog.Fragment("Fixes", "Fixed a crash on exit.", None, None))
        for body in ("", note.replace("fixed", "typo"), note.replace("fixed", "fixed\nsources: HEAD"), note.split("Fixed")[0],
                     note.replace("Fixed", "* Fixed"), note.replace("on exit.", "\non exit.")):
            with self.subTest(body=body), self.assertRaises(ValueError):
                changelog.parse_fragment("game-exit.md", body)
        with self.assertRaises(ValueError):
            changelog.parse_fragment("Game Exit.txt", note)

    def test_optional_fields_distinguish_omitted_empty_and_invalid(self):
        def parse(header):
            return changelog.parse_fragment("note.md", f"---\ncategory: changed\n{header}\n---\n\nA note.")
        self.assertEqual(parse("prs: []").prs, [])
        self.assertIsNone(parse("prs: []").credits)
        self.assertEqual(parse("credits: []").credits, [])
        self.assertEqual(parse("credits: [TarekLP, sam]\nprs: [214, 222]").prs, [214, 222])
        for header in ("credits:", "credits: null", "credits: [test[bot]]", "prs: [-1]",
                       "prs: [214, ]", "prs: []\nprs: []", "category: added"):
            with self.subTest(header=header), self.assertRaises(ValueError):
                parse(header)

    def test_empty_checkout_after_release_and_accidental_unreleased_section(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / ".github").mkdir()
            (root / changelog.ACCOUNT_ALIASES).write_text("")
            log = root / "CHANGELOG.md"
            log.write_text("# Changelog\n\n## 1.0.0\n")
            changelog.check(root)
            log.write_text("# Changelog\n\n## Unreleased\n")
            with self.assertRaisesRegex(ValueError, "Unreleased"):
                changelog.check(root)

    def test_github_authors_include_all_pages_and_exclude_bots(self):
        def actor(name, login=None):
            return {"name": name, "email": None, "user": {"login": login} if login else None}

        def page(nodes, more):
            return json.dumps({"data": {"repository": {"c123": {"authors": {
                "nodes": nodes, "pageInfo": {"hasNextPage": more, "endCursor": "next"}
            }}}}})

        pages = [page([actor("Alex", "alex"), actor("Build", "build[bot]")], True),
                 page([actor("Maintainer", "sam"), actor("River"), actor("test[bot]")], False)]
        with patch.object(subprocess, "check_output", side_effect=pages) as request:
            self.assertEqual(changelog.github_authors(".", ["123"]), {"123": ["@alex", "@sam", "River"]})
            self.assertIn('after:"next"', " ".join(request.call_args.args[0]))


class PreparationTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        (self.root / ".github").mkdir()
        self.alias_file = self.root / changelog.ACCOUNT_ALIASES
        self.alias_file.write_text("")
        self.log = self.root / "CHANGELOG.md"
        self.old = "# Changelog\n\n## 1.0.0\n\n* Old note.\n"
        self.log.write_text(self.old)
        directory = self.root / ".changes"
        directory.mkdir()
        self.note = directory / "exit.md"
        self.git("init", "-q")
        self.git("config", "user.name", "Fixture")
        self.git("config", "user.email", "fixture@example.invalid")
        self.pr_commits = {}
        self.commit("initial release")
        self.git("tag", "v1.0.0")
        self.note.write_text("---\ncategory: fixed\n---\n\nFixed a crash.\n")
        first = self.commit("fix: exit", pr=12)
        self.body = self.note.read_text().replace("crash.", "crash on exit.")
        self.note.write_text(self.body)
        second = self.commit("fix: exit with the tray open", pr=13)
        internal = self.commit("ci: check entries (#14)")
        credits = {first: ["@alex", "@sam"], second: ["@sam"], internal: ["@river"]}
        lookup = patch.object(changelog, "github_authors", side_effect=lambda _, shas: {s: credits[s] for s in shas})
        self.lookup = lookup.start()
        self.addCleanup(lookup.stop)
        self.resolve_commit_prs = changelog.commit_prs
        for name, method in [
            ("original_pr_commit", lambda root, number: self.pr_commits[number]),
            ("commit_prs", lambda root, sha: [n for n, commit in self.pr_commits.items() if commit == sha]),
        ]:
            stub = patch.object(changelog, name, side_effect=method)
            stub.start()
            self.addCleanup(stub.stop)

    def git(self, *args):
        return changelog.git(self.root, *args).strip()

    def commit(self, subject, pr=None):
        self.git("add", ".")
        self.git("-c", "commit.gpgsign=false", "commit", "-qm", subject, "--allow-empty")
        sha = self.git("rev-parse", "HEAD")
        if pr is not None:
            self.pr_commits[pr] = sha
        return sha

    def test_pr_links_with_squash_merge_rebase_and_direct_commit_history(self):
        def add_note(name, note):
            path = self.root / ".changes" / f"{name}.md"
            path.write_text(f"---\ncategory: added\n---\n\n{note}\n")
            return self.commit(f"feat: {name}")

        self.git("switch", "-c", "mainline")
        direct = add_note("direct", "Direct change.")

        self.git("switch", "-c", "merge-feature")
        merged = add_note("merged", "Merged change.")
        self.git("switch", "mainline")
        self.git("merge", "--no-ff", "--no-commit", "merge-feature")
        (self.root / ".changes/merge-resolution.md").write_text(
            "---\ncategory: added\n---\n\nAdded in the merge result.\n"
        )
        merge_tip = self.commit("Merge feature")

        self.git("switch", "-c", "rebase-feature")
        original = add_note("rebased", "Rebased change.")
        (self.root / "extra").write_text("Another change from the same PR.")
        self.commit("feat: add extra")
        self.git("switch", "mainline")
        self.commit("chore: advance mainline")
        self.git("switch", "rebase-feature")
        self.git("-c", "commit.gpgsign=false", "rebase", "mainline")
        rebase_tip = self.git("rev-parse", "HEAD")
        rebased = self.git("rev-parse", "HEAD^")
        self.assertNotEqual(original, rebased)
        self.git("switch", "mainline")
        self.git("merge", "--ff-only", "rebase-feature")

        self.git("switch", "-c", "squash-feature")
        source = add_note("squashed", "Squashed change.")
        self.git("switch", "mainline")
        self.git("merge", "--squash", "squash-feature")
        squashed = self.commit("feat: squash feature without a PR number")

        def pr(number, tip, branch="mainline", merged_at="2025-01-01"):
            return {"number": number, "merge_commit_sha": tip, "merged_at": merged_at,
                    "base": {"ref": branch, "repo": {"default_branch": "mainline"}}}

        associations = {
            direct: [pr(90, merge_tip), pr(91, direct, branch="other"), pr(92, direct, merged_at=None),
                     pr(93, "a" * 40), pr(94, source)],
            merged: [pr(21, merge_tip)],
            merge_tip: [pr(21, merge_tip)],
            rebased: [pr(22, rebase_tip)],
            squashed: [pr(23, squashed)],
            source: [pr(23, squashed)],
        }
        people = {direct: ["@direct"], merged: ["@merge-author"], rebased: ["@rebase-author"],
                  squashed: ["@squash-author"], merge_tip: ["@reviewer"], rebase_tip: ["@other"]}
        self.lookup.side_effect = lambda _, shas: {sha: people.get(sha, []) for sha in shas}
        check_output = subprocess.check_output

        def github_fixture(args, **kwargs):
            if args[0] == "gh":
                sha = args[-1].split("/")[-2]
                matches = associations.get(sha, [])
                return json.dumps([matches[:1], matches[1:]])
            return check_output(args, **kwargs)

        with patch.object(changelog, "commit_prs", self.resolve_commit_prs), \
             patch.object(subprocess, "check_output", side_effect=github_fixture):
            preview = plain(changelog.prepare(self.root, "v1.1.0"))
            self.assertEqual(changelog.commit_prs(self.root, source), [])

        self.assertIn("* Direct change. (@direct)\n", preview)
        self.assertIn("* Merged change. (#21, @merge-author)\n", preview)
        self.assertIn("* Rebased change. (#22, @rebase-author)\n", preview)
        self.assertIn("* Squashed change. (#23, @squash-author)\n", preview)
        self.assertIn("* Added in the merge result. (#21, @reviewer)\n", preview)

    def test_preview_write_and_retry_after_interrupted_cleanup(self):
        preview = changelog.prepare(self.root, "v1.1.0")
        self.assertEqual(self.log.read_text(), self.old)
        self.assertEqual(self.note.read_text(), self.body)
        pull = "https://github.com/RefractMC/Refract_MC/pull"
        self.assertIn(f"* Fixed a crash on exit. ([#12]({pull}/12), [#13]({pull}/13), "
                      "[@alex](https://github.com/alex), [@sam](https://github.com/sam))", preview)
        self.assertIn("Contributors: [@alex](https://github.com/alex), [@river](https://github.com/river), "
                      "[@sam](https://github.com/sam)", preview)
        self.assertIn("* Fixed a crash on exit. (#12, #13, @alex, @sam)", plain(preview))
        self.assertIn("Contributors: @alex, @river, @sam", plain(preview))
        self.assertEqual(preview.count("### Fixes"), 1)
        unlink = Path.unlink

        def interrupt_cleanup(path, **kwargs):
            if path == self.note:
                raise PermissionError("interrupted")
            unlink(path, **kwargs)

        with patch.object(Path, "unlink", interrupt_cleanup), self.assertRaises(PermissionError):
            changelog.prepare(self.root, "v1.1.0", write=True)
        self.assertTrue(self.note.exists())
        self.assertEqual(changelog.prepare(self.root, "v1.1.0", write=True), preview)
        self.assertFalse(self.note.exists())
        self.assertEqual(changelog.prepare(self.root, "v1.1.0", write=True), preview)
        published = self.log.read_text()
        self.assertEqual(published.count("## 1.1.0"), 1)
        self.assertNotIn("## Unreleased", published)
        self.assertTrue(published.endswith("## 1.0.0\n\n* Old note.\n"))
        self.assertIn("@sam", release.release_notes("v1.1.0", published))
        self.assertIn("@sam", release.discord_payload("v1.1.0", published)["embeds"][0]["description"])

    def test_next_release_can_reuse_a_filename_without_picking_up_old_credit(self):
        changelog.prepare(self.root, "v1.1.0", write=True)
        self.commit("chore: release v1.1.0")
        self.git("tag", "v1.1.0")
        self.note.write_text("---\ncategory: changed\n---\n\nExit now closes the tray.\n")
        sha = self.commit("fix: close tray", pr=20)
        self.lookup.side_effect = lambda _, shas: {sha: ["@lee"]} if shas == [sha] else self.fail(shas)
        next_release = changelog.prepare(self.root, "v1.1.1", write=True)
        self.assertNotIn("@alex", next_release)
        self.assertEqual(next_release.count("@lee"), 2)
        self.assertIn("* Exit now closes the tray. (#20, @lee)", plain(next_release))
        self.assertIn("## 1.1.0", self.log.read_text())

    def test_copied_bullet_needs_only_category_after_formatting_rename_and_rewording(self):
        self.log.write_text(self.old.replace("## 1.0.0", "## Unreleased\n\n- Fixed the tray.\n\n## 1.0.0"))
        original = self.commit("fix the tray", pr=30)
        self.log.write_text(self.log.read_text().replace("- Fixed", "* Fixed"))
        self.commit("format the changelog", pr=31)

        imported = self.root / ".changes/tray.md"
        imported.write_text("---\ncategory: fixed\n---\n\nFixed the tray.\n")
        self.log.write_text(self.old)
        migration = self.commit("migrate the old bullets", pr=32)
        renamed = imported.with_name("tray-exit.md")
        imported.rename(renamed)
        rename = self.commit("rename the entry", pr=33)
        renamed.write_text(renamed.read_text().replace("Fixed the tray.", "Fixed exit from the tray."))
        reword = self.commit("handle tray exit", pr=34)
        people = {original: ["@alex"], migration: ["@editor"], rename: ["@sam"], reword: ["@lee"]}
        self.lookup.side_effect = lambda _, shas: {sha: people.get(sha, []) for sha in shas}
        preview = plain(changelog.prepare(self.root, "v1.1.0"))
        self.assertIn("* Fixed exit from the tray. (#30, #33, #34, @alex, @sam, @lee)", preview)
        self.assertNotIn("#32", preview)

    def test_original_prs_replace_migration_and_credits_cover_the_whole_entry(self):
        imported = self.root / ".changes/german-translation.md"
        translation = self.commit("add German", pr=214)
        status = self.commit("refresh status", pr=222)
        imported.write_text("---\ncategory: added\nprs: [214, 222]\ncredits: [TarekLP]\n---\n\nGerman.")
        migration = self.commit("migrate notes", pr=15)
        people = {translation: ["@TarekLP"], status: ["@ShulhaOleh"], migration: ["@editor"]}
        self.lookup.side_effect = lambda _, shas: {sha: people.get(sha, []) for sha in shas}

        def preview():
            return plain(changelog.prepare(self.root, "v1.1.0"))

        self.assertIn("* German. (#214, #222, @TarekLP)\n", preview())
        imported.write_text(imported.read_text().replace("German.", "German translation."))
        people[self.commit("correct the wording", pr=16)] = ["@sam"]
        self.assertIn("* German translation. (#214, #222, #16, @TarekLP)\n", preview())
        imported.write_text(imported.read_text().replace("[TarekLP]", "[TarekLP, lee]"))
        people[self.commit("improve the translation", pr=17)] = ["@sam", "@lee"]
        self.assertIn("* German translation. (#214, #222, #16, #17, @TarekLP, @lee)\n", preview())
        self.assertNotIn("#15", preview())

        imported.write_text(imported.read_text().replace("credits: [TarekLP, lee]\n", ""))
        self.commit("use automatic credits")
        automatic = preview()
        self.assertIn("(#214, #222, #16, #17, @TarekLP, @ShulhaOleh, @sam, @lee)", automatic)
        self.assertIn("Contributors: @editor, @lee, @sam, @ShulhaOleh, @TarekLP", automatic)

    def test_empty_lists_and_independent_overrides(self):
        self.lookup.side_effect = lambda _, shas: {sha: ["@original"] for sha in shas}
        entry = self.root / ".changes/migrated.md"
        for header, expected in [
            ("prs: []\ncredits: [sam]", "* Migrated. (@sam)"),
            ("credits: []", "* Migrated. (#15)"),
            ("prs: []\ncredits: []", "* Migrated."),
        ]:
            with self.subTest(header=header):
                entry.write_text(f"---\ncategory: changed\n{header}\n---\n\nMigrated.")
                self.commit("change metadata", pr=15 if 15 not in self.pr_commits else None)
                self.assertIn(expected + "\n", plain(changelog.prepare(self.root, "v1.1.0")))

    def test_alternate_accounts_share_one_main_credit_everywhere(self):
        self.alias_file.write_text('ShevRuslan1 = ["Ruslan4234", "backup"]\nAlex = ["old-alex"]\n')
        people = {self.pr_commits[12]: ["@ruslan4234", "@ShevRuslan1", "@old-alex"],
                  self.pr_commits[13]: ["@BACKUP", "@alex", "Unlinked Person"]}
        self.lookup.side_effect = lambda _, shas: {sha: people.get(sha, []) for sha in shas}
        for header, expected in [
            ("", "@ShevRuslan1, @Alex, Unlinked Person"),
            ("credits: [RUSLAN4234, backup, shevruslan1]\n", "@ShevRuslan1"),
        ]:
            if header:
                self.note.write_text(self.body.replace("category: fixed\n", "category: fixed\n" + header))
                self.commit("curate names")
            preview = plain(changelog.prepare(self.root, "v1.1.0"))
            self.assertIn(f"* Fixed a crash on exit. (#12, #13, {expected})", preview)
            self.assertIn("Contributors: @Alex, @ShevRuslan1, Unlinked Person", preview)
            self.assertNotIn("ruslan4234", preview.lower())

    def test_conflicting_alias_groups_and_bot_logins_fail_validation(self):
        for config in ('Main = ["Alt"]\nOther = ["alt"]', 'Alt = ["Other"]\nOther = ["Alt"]',
                       'Main = ["maintainer[bot]"]', 'Main = "Alt"'):
            with self.subTest(config=config), self.assertRaisesRegex(ValueError, "contributor-aliases"):
                self.alias_file.write_text(config)
                changelog.check(self.root)

    def test_preview_reports_redundant_overrides_after_alias_resolution(self):
        self.alias_file.write_text('Alex = ["former-alex"]')
        self.lookup.side_effect = lambda _, shas: {sha: ["@former-alex"] for sha in shas}
        for header, redundant in [
            ("prs: [12]\ncredits: [Alex]", "prs and credits"),
            ("prs: [12]\ncredits: [sam]", "prs"),
            ("prs: [13]\ncredits: [Alex]", "credits"),
        ]:
            with self.subTest(header=header):
                self.note.write_text(self.body.replace("category: fixed", "category: fixed\n" + header))
                self.commit("edit entry")
                with contextlib.redirect_stderr(io.StringIO()) as messages:
                    changelog.prepare(self.root, "v1.1.0")
                self.assertIn(f"exit.md: omit {redundant}", messages.getvalue())

    def test_check_flags_only_edited_overrides_for_pr_review(self):
        self.note.write_text(self.body.replace("category: fixed", "category: fixed\ncredits: [alex]"))
        with contextlib.redirect_stdout(io.StringIO()) as messages:
            changelog.check(self.root, "HEAD")
        self.assertIn(".changes/exit.md", messages.getvalue())
        self.commit("save override")
        with contextlib.redirect_stdout(io.StringIO()) as messages:
            changelog.check(self.root, "HEAD")
        self.assertEqual(messages.getvalue(), "")

    def test_base_check_rejects_the_two_canceling_overrides_on_a_copied_note(self):
        self.alias_file.write_text('ShevRuslan1 = ["Ruslan4234"]')
        self.log.write_text(self.old.replace("## 1.0.0", "## Unreleased\n\n* Fixed the map.\n\n## 1.0.0"))
        original = self.commit("fix the map directly on main")
        self.log.write_text(self.old)
        copied = self.root / ".changes/map.md"
        note = "---\ncategory: fixed\n---\n\nFixed the map."
        copied.write_text(note.replace("category: fixed", "category: fixed\nprs: []\ncredits: [ShevRuslan1]"))
        self.lookup.side_effect = lambda _, shas: {sha: ["@Ruslan4234"] for sha in shas if sha == original}
        with self.assertRaisesRegex(ValueError, "map.md: omit prs and credits"):
            changelog.check(self.root, "HEAD")
        copied.write_text(note)
        changelog.check(self.root, "HEAD")

    def test_base_check_of_current_prs_preserves_a_real_credit_override(self):
        imported = self.root / ".changes/translation.md"
        translation, docs = self.pr_commits[12], self.pr_commits[13]
        self.lookup.side_effect = lambda _, shas: {translation: ["@Alex"], docs: ["@Sam"]}
        note = "---\ncategory: added\nprs: [12, 13]\ncredits: [Alex]\n---\n\nTranslated."
        imported.write_text(note)
        with contextlib.redirect_stdout(io.StringIO()) as messages:
            changelog.check(self.root, "HEAD")
        self.assertIn(".changes/translation.md", messages.getvalue())
        imported.write_text(note.replace("credits: [Alex]", "credits: [Alex, Sam]"))
        with self.assertRaisesRegex(ValueError, "omit credits"):
            changelog.check(self.root, "HEAD")

    def test_finalizer_rejects_uncollected_fragments(self):
        for file in ("apps/renderer/package.json", "apps/tauri/package.json", "apps/tauri/src-tauri/tauri.conf.json"):
            path = self.root / file
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text('{"version": "1.1.0"}')
        native = self.root / "apps/tauri/src-tauri"
        package = 'name = "refract-tauri"\nversion = "1.1.0"\n'
        (native / "Cargo.toml").write_text("[package]\n" + package)
        (native / "Cargo.lock").write_text("[[package]]\n" + package)
        with self.assertRaisesRegex(ValueError, "Uncollected"):
            release.version_metadata("v1.1.0", self.root)
        changelog.prepare(self.root, "v1.1.0", write=True)
        self.assertIn("## Refract 1.1.0", release.version_metadata("v1.1.0", self.root))

    def test_local_edits_and_failed_lookup_survive_release_preparation(self):
        for path in (self.note, self.log, self.root / ".changes/new.md"):
            with self.subTest(path=path.name):
                old = path.read_text() if path.exists() else None
                path.write_text("local edit")
                with self.assertRaises(ValueError):
                    changelog.prepare(self.root, "v1.1.0", write=True)
                self.assertEqual(path.read_text(), "local edit")
                if old is None:
                    path.unlink()
                else:
                    path.write_text(old)
        self.lookup.side_effect = OSError("unavailable")
        with self.assertRaises(OSError):
            changelog.prepare(self.root, "v1.1.0", write=True)
        self.assertEqual(self.log.read_text(), self.old)
        self.assertEqual(self.note.read_text(), self.body)
