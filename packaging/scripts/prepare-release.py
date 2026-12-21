"""Bump the desktop version, collect the release notes, then commit and tag the release."""

import argparse
import re
import subprocess
import sys
from datetime import date

import changelog
from release import ROOT, VERSION_CARGO, VERSION_JSON, app_versions, parse_tag, version_metadata

KNOWLEDGE = "PROJECT_KNOWLEDGE.md"


def git(root, *args):
    return subprocess.check_output(["git", *args], cwd=root, text=True, encoding="utf-8").strip()


def next_version(version, increment):
    major, minor, patch = map(int, version.split("."))
    return {
        "patch": f"{major}.{minor}.{patch + 1}",
        "minor": f"{major}.{minor + 1}.0",
        "major": f"{major + 1}.0.0",
    }[increment]


def replace_once(name, text, pattern, replacement):
    if len(re.findall(pattern, text, re.M)) != 1:
        raise ValueError(f"{name}: expected exactly one match for {pattern}")
    return re.sub(pattern, replacement, text, count=1, flags=re.M)


def bumped_files(root, old, new, today):
    # Every replacement is checked before anything is written. Bytes are kept as they are,
    # so a checkout with CRLF line endings stays that way.
    old_re = re.escape(old)
    rules = {name: [(rf'"version": "{old_re}"', f'"version": "{new}"')] for name in VERSION_JSON}
    for name in VERSION_CARGO:
        rules[name] = [(rf'^(name = "refract-tauri"\r?\nversion = )"{old_re}"', rf'\g<1>"{new}"')]
    rules[KNOWLEDGE] = [
        (r"^updated: \d{4}-\d{2}-\d{2}", f"updated: {today}"),
        (rf"^project_version: {old_re}(?=\r?$)", f"project_version: {new}"),
        (rf"Prepared for the {old_re} release on \d{{4}}-\d{{2}}-\d{{2}}\.", f"Prepared for the {new} release on {today}."),
        (rf"relative to the desktop packages \(`{old_re}`\)", f"relative to the desktop packages (`{new}`)"),
    ]
    files = {}
    for name, replacements in rules.items():
        text = (root / name).read_bytes().decode("utf-8")
        for pattern, replacement in replacements:
            text = replace_once(name, text, pattern, replacement)
        files[name] = text
    return files


def restore(root, paths):
    try:
        failed = subprocess.run(["git", "restore", "--staged", "--worktree", "--", *paths], cwd=root).returncode
    except OSError:
        failed = True
    if failed:
        print("Could not undo the release changes. Check git status before retrying.", file=sys.stderr)


def release(root, increment):
    if git(root, "branch", "--show-current") != "main":
        raise ValueError("Release from the main branch")
    if git(root, "status", "--porcelain", "--untracked-files=no"):
        raise ValueError("Commit or stash tracked changes before releasing")
    git(root, "fetch", "--quiet", "origin", "main")
    if git(root, "rev-parse", "HEAD") != git(root, "rev-parse", "FETCH_HEAD"):
        raise ValueError("Local main must match origin/main. Pull or push first.")
    versions = app_versions(root)
    old = versions["apps/tauri/src-tauri/tauri.conf.json"]
    if set(versions.values()) != {old}:
        found = ", ".join(f"{name}={version}" for name, version in versions.items())
        raise ValueError(f"Release files must agree on the version before bumping: {found}")
    new = next_version(parse_tag("v" + old), increment)
    tag = "v" + new
    remote = subprocess.run(["git", "ls-remote", "--exit-code", "--refs", "origin", f"refs/tags/{tag}"],
                            cwd=root, stdout=subprocess.DEVNULL)
    if git(root, "tag", "--list", tag) or remote.returncode == 0:
        raise ValueError(f"Release tag {tag} already exists")
    if remote.returncode != 2:
        raise ValueError(f"Could not check origin for {tag}")

    head = git(root, "rev-parse", "HEAD")
    before = {name: (root / name).read_bytes() for name in (*VERSION_JSON, *VERSION_CARGO, KNOWLEDGE)}
    files = bumped_files(root, old, new, date.today().isoformat())
    notes = ["CHANGELOG.md", ".changes"]
    paths = [*files, *notes]
    message = f"chore(release): prepare {new}"
    try:
        changelog.prepare(root, tag, write=True)
    except OSError:
        # Lookups and refused local edits fail before anything is written. An OSError may
        # come from writing the notes partway.
        restore(root, notes)
        raise
    # The GitHub lookups take a while. Nothing is overwritten if the checkout moved meanwhile.
    if (git(root, "branch", "--show-current") != "main" or git(root, "rev-parse", "HEAD") != head
            or any((root / name).read_bytes() != text for name, text in before.items())):
        restore(root, notes)
        raise ValueError("The branch or release files changed while the notes were built. Run the release again.")
    try:
        for name, text in files.items():
            (root / name).write_bytes(text.encode("utf-8"))
        version_metadata(tag, root)
        subprocess.run(["git", "add", "-A", "--", *paths], cwd=root, check=True)
        subprocess.run(["git", "commit", "--quiet", "-m", message, "--", *paths], cwd=root, check=True)
    except BaseException:
        # The tracked tree was clean, so restoring from HEAD undoes exactly this release.
        restore(root, paths)
        raise
    try:
        git(root, "tag", "-a", tag, "-m", message)
    except subprocess.CalledProcessError as error:
        raise ValueError(f'The release commit exists but {tag} was not created. Run: git tag -a {tag} -m "{message}"') from error
    return tag


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("increment", choices=("patch", "minor", "major"))
    args = parser.parse_args()
    try:
        tag = release(ROOT, args.increment)
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        raise SystemExit(str(error)) from error
    print(f"Created {tag}. Review it with git show, then push the commit and tag together:")
    print(f"  git push --atomic origin main {tag}")
