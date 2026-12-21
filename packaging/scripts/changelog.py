"""Check changelog fragments or assemble a versioned section for release."""

import argparse
import html
import json
import os
import re
import subprocess
import sys
import tempfile
import tomllib
from collections import Counter, deque
from dataclasses import dataclass, replace
from functools import cache
from pathlib import Path

from release import REPO, ROOT, parse_tag

ACCOUNT_ALIASES = Path(".github/contributor-aliases.toml")
LOGIN = r"[a-zA-Z0-9]+(?:[-_][a-zA-Z0-9]+)*"
CATEGORIES = {
    "added": "Added", "changed": "Changed", "deprecated": "Deprecated",
    "removed": "Removed", "fixed": "Fixes", "security": "Security",
}


def git(root, *args):
    return subprocess.check_output(["git", *args], cwd=root, text=True, encoding="utf-8")


@dataclass
class Fragment:
    heading: str
    note: str
    prs: list[int] | None
    credits: list[str] | None


def header_list(filename, fields, key, pattern):
    if key not in fields:
        return None
    value = fields[key]
    if not value.startswith("[") or not value.endswith("]"):
        raise ValueError(f"{filename}: {key} needs a list in square brackets")
    items = value[1:-1].strip()
    if not items:
        return []
    result = []
    for item in items.split(","):
        item = item.strip()
        if not re.fullmatch(pattern, item):
            raise ValueError(f"{filename}: invalid {key} item {item!r}")
        result.append(item)
    return result


def parse_fragment(filename, text):
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*\.md", filename):
        raise ValueError(f"Use a lowercase, hyphenated .md filename for {filename}")
    lines = text.strip().splitlines()
    if not lines or lines[0] != "---" or "---" not in lines[1:]:
        raise ValueError(f"{filename}: expected a category header and a release note")
    end = lines.index("---", 1)
    fields = {}
    for line in lines[1:end]:
        key, sep, value = line.partition(":")
        if not sep or key not in ("category", "prs", "credits") or key in fields:
            raise ValueError(f"{filename}: unknown or repeated header {key!r}")
        fields[key] = value.strip()
    category = fields.get("category")
    if category not in CATEGORIES:
        raise ValueError(f"{filename}: unknown or missing category")
    numbers = header_list(filename, fields, "prs", r"[1-9][0-9]*")
    handles = header_list(filename, fields, "credits", LOGIN)
    paragraph = "\n".join(lines[end + 1:]).strip().splitlines()
    if not paragraph or any(not line.strip() or re.match(r"^\s*(?:#|[-*+]\s)", line) for line in paragraph):
        raise ValueError(f"{filename}: write one paragraph without a heading or list marker")
    note = " ".join(line.strip() for line in paragraph)
    prs = None if numbers is None else [int(number) for number in numbers]
    return Fragment(CATEGORIES[category], note, prs, handles)


def fragment_files(root):
    directory = root / ".changes"
    if directory.is_symlink():
        raise ValueError(".changes must be a directory in the checkout")
    if not directory.exists():
        return {}
    files = {}
    for path in sorted(directory.iterdir()):
        if path.is_symlink() or not path.is_file():
            raise ValueError(f"Expected a regular file at {path}")
        files[path.name] = path.read_text(encoding="utf-8")
    return files


def account_aliases(root):
    with (root / ACCOUNT_ALIASES).open("rb") as file:
        groups = tomllib.load(file)
    aliases = {}
    for main, other_logins in groups.items():
        if not isinstance(other_logins, list):
            raise ValueError(f"{ACCOUNT_ALIASES}: expected a list of secondary logins for {main}")
        for login in [main, *other_logins]:
            if not isinstance(login, str) or not re.fullmatch(LOGIN, login):
                raise ValueError(f"{ACCOUNT_ALIASES}: invalid GitHub login in the group for {main}")
            key = login.casefold()
            if key in aliases:
                raise ValueError(f"{ACCOUNT_ALIASES}: {login} occurs more than once")
            aliases[key] = main
    return aliases


def canonical_credits(names, aliases):
    people = {}
    for name in names:
        if name.startswith("@"):
            login = name[1:]
            name = "@" + aliases.get(login.casefold(), login)
        key = name.casefold() if name.startswith("@") else name
        people.setdefault(key, name)
    return list(people.values())


def check_new_override(root, base, filename, entry, removed, aliases):
    original = None
    if entry.note in removed:
        previous = last_release(git(root, "show", base + ":CHANGELOG.md"))
        original = original_note_commit(root, entry.note, previous, base)
    if original is None and (entry.prs is None or entry.credits is None):
        return
    origins = {n: original_pr_commit(root, n) for n in (entry.prs or [])}
    shas = set(origins.values())
    if original:
        shas.add(original)
    authors = github_authors(root, sorted(shas))
    result, redundant = compare_overrides(root, entry, original, [], authors, origins, aliases)
    if redundant:
        rendered = ", ".join(result) or "without attribution"
        raise ValueError(f"{filename}: omit {redundant}. The entry already renders {rendered}.")


def check(root, base=None):
    aliases = account_aliases(root)
    text = (root / "CHANGELOG.md").read_text(encoding="utf-8")
    if re.search(r"^## +(?:Unreleased|\[Unreleased\])[ \t]*$", text, re.I | re.M):
        raise ValueError("Move Unreleased notes from CHANGELOG.md into .changes/")
    fragments = fragment_files(root)
    base_paths = set()
    removed = set()
    if base:
        base = git(root, "rev-parse", "--verify", "--end-of-options", base + "^{commit}").strip()
        base = git(root, "merge-base", base, "HEAD").strip()
        base_paths = set(git(root, "ls-tree", "-r", "--name-only", base, "--", ".changes").splitlines())
        removed = removed_notes(git(root, "diff", "--unified=0", base, "--", "CHANGELOG.md"))
        previous = git(root, "show", f"{base}:CHANGELOG.md")
        heading = r"^## ([0-9]+\.[0-9]+\.[0-9]+)[ \t]*$"
        added = Counter(re.findall(heading, text, re.M)) - Counter(re.findall(heading, previous, re.M))
        if added and fragments:
            releases = ", ".join(f"v{version}" for version in added)
            pending = ", ".join(f".changes/{filename}" for filename in fragments)
            raise ValueError(f"Uncollected changelog entries for {releases}: {pending}. "
                             "Update the release branch from its base and regenerate the release notes.")
    for filename, body in fragments.items():
        entry = parse_fragment(filename, body)
        if not base or (entry.prs is None and entry.credits is None):
            continue
        path = f".changes/{filename}"
        if path in base_paths:
            if git(root, "show", f"{base}:{path}") == body:
                continue
        else:
            check_new_override(root, base, path, entry, removed, aliases)
        message = (f"{path}: compare the overrides with automatic attribution. "
                   "Check the PR diff for who made the change and the alias file for secondary accounts.")
        prefix = f"::notice file={path}::" if os.environ.get("GITHUB_ACTIONS") == "true" else ""
        print(prefix + message)


def author_credit(actor):
    login = (actor["user"] or {}).get("login")
    name = actor["name"] or ""
    email_login = (actor["email"] or "").partition("@")[0]
    if any(value.lower().endswith("[bot]") for value in (login or "", name, email_login)):
        return None
    if login:
        return "@" + login
    if not name or "@" in name or not name.isprintable():
        raise ValueError("Unlinked Git author needs a public display name")
    return re.sub(r"([\\`*_\[\]~])", r"\\\1", html.escape(name, quote=False))


def github_authors(root, commits):
    # Commit.authors includes the primary author and the co-authors on the final commit.
    owner, repo = REPO.split("/")
    authors = {sha: [] for sha in commits}
    pending = deque((sha, None) for sha in commits)
    while pending:
        batch = [pending.popleft() for _ in range(min(40, len(pending)))]
        objects = []
        for sha, cursor in batch:
            objects.append(
                f'c{sha}:object(oid:"{sha}"){{... on Commit{{'
                f'authors(first:100,after:{json.dumps(cursor)})'
                '{nodes{name email user{login}} pageInfo{endCursor hasNextPage}}}}'
            )
        query = f"query($owner:String!,$repo:String!){{repository(owner:$owner,name:$repo){{{' '.join(objects)}}}}}"
        result = subprocess.check_output(
            ["gh", "api", "graphql", "-f", f"query={query}", "-f", f"owner={owner}", "-f", f"repo={repo}"],
            cwd=root, text=True, encoding="utf-8",
        )
        objects_by_sha = json.loads(result)["data"]["repository"]
        for sha, _ in batch:
            commit = objects_by_sha[f"c{sha}"]
            if not commit:
                raise ValueError(f"GitHub could not find commit {sha} in {REPO}")
            connection = commit["authors"]
            if connection["pageInfo"]["hasNextPage"]:
                pending.append((sha, connection["pageInfo"]["endCursor"]))
            names = (author_credit(actor) for actor in connection["nodes"])
            authors[sha].extend(name for name in names if name)
    return authors


@cache
def original_pr_commit(root, number):
    sha = subprocess.check_output(
        ["gh", "api", f"repos/{REPO}/pulls/{number}", "--jq", "select(.merged_at != null) | .merge_commit_sha"],
        cwd=root, text=True,
    ).strip()
    if not re.fullmatch(r"[0-9a-f]{40}", sha):
        raise ValueError(f"Expected a merged pull request for #{number}")
    return sha


def is_ancestor(root, ancestor, descendant):
    return subprocess.run(
        ["git", "merge-base", "--is-ancestor", ancestor, descendant],
        cwd=root, stderr=subprocess.DEVNULL,
    ).returncode == 0


@cache
def commit_prs(root, sha):
    # On the default branch GitHub reports the PR that introduced this commit.
    pages = json.loads(subprocess.check_output(
        ["gh", "api", "--paginate", "--slurp", f"repos/{REPO}/commits/{sha}/pulls"],
        cwd=root, text=True,
    ))
    numbers = []
    for page in pages:
        for pr in page:
            base_branch = pr["base"]
            if not pr["merged_at"] or base_branch["ref"] != base_branch["repo"]["default_branch"]:
                continue
            landed = pr["merge_commit_sha"] or ""
            if landed != sha:
                if not re.fullmatch(r"[0-9a-f]{40}", landed):
                    continue
                if not is_ancestor(root, landed, "HEAD") or not is_ancestor(root, sha, landed):
                    continue
                parents = git(root, "show", "-s", "--format=%P", landed).split()
                # A merge cannot introduce a commit already on the base branch.
                if len(parents) > 1 and is_ancestor(root, sha, parents[0]):
                    continue
            numbers.append(pr["number"])
    return numbers


def removed_notes(patch):
    lines = patch.splitlines()
    if "-## Unreleased" not in lines:
        return set()
    return {line[3:] for line in lines if line.startswith(("-* ", "-- "))}


@cache
def removed_unreleased_notes(root, commit):
    return removed_notes(git(root, "show", "--format=", "--unified=0", commit, "--", "CHANGELOG.md"))


def original_note_commit(root, note, previous, end):
    matches = git(root, "log", "--no-merges", "--format=%H", "-S", note,
                  f"{previous}..{end}", "--", "CHANGELOG.md").splitlines()
    return matches[0] if len(matches) == 1 else None


def last_release(text):
    first = re.search(r"^## (\d+\.\d+\.\d+)\s*$", text, re.M)
    if not first:
        raise ValueError("Expected a versioned section in CHANGELOG.md")
    return "v" + first[1]


def entry_history(root, filename, revision_range):
    tracked_path = f".changes/{filename}"
    history = git(
        root, "log", "--follow", "--diff-merges=cc", "--topo-order", "--format=%H", "--name-status",
        revision_range, "--", tracked_path,
    ).splitlines()
    commits = []
    for line in history:
        if not line:
            continue
        if "\t" not in line:
            sha = line
            continue
        status, *paths = line.split("\t")
        if paths[-1] != tracked_path:
            continue
        commits.append(sha)
        original_path = tracked_path
        if status.startswith("R"):
            tracked_path = paths[0]
        # Git may follow a copy into a different note that used the same template.
        if not status.strip("A") or status.startswith("C"):
            break
    if not commits:
        raise ValueError(f"No commit in {revision_range} records .changes/{filename}")
    commits.reverse()
    creation = commits[0]
    original = creation
    if removed := removed_unreleased_notes(root, creation):
        # Use the note as it was copied, even if a follow-up rewrote or renamed the fragment.
        copied = parse_fragment(Path(original_path).name, git(root, "show", f"{creation}:{original_path}"))
        if copied.note in removed:
            previous = revision_range.split("..")[0]
            original = original_note_commit(root, copied.note, previous, creation + "^")
    return original, commits[1:]


def entry_credit(root, entry, original, followups, authors, origins, aliases):
    if entry.prs is None:
        commits = [original, *followups]
        numbers = list(commit_prs(root, original))
    else:
        commits = [*(origins[number] for number in entry.prs), *followups]
        numbers = list(entry.prs)
    for sha in followups:
        numbers.extend(commit_prs(root, sha))
    if entry.credits is None:
        names = [name for sha in commits for name in authors[sha]]
    else:
        names = ["@" + login for login in entry.credits]
    return [f"#{number}" for number in dict.fromkeys(numbers)] + canonical_credits(names, aliases)


def linked(label):
    # Only GitHub release pages link plain #N and @login. release.py restores them there.
    if label.startswith("#"):
        return f"[{label}](https://github.com/{REPO}/pull/{label[1:]})"
    if label.startswith("@"):
        return f"[{label}](https://github.com/{label[1:]})"
    return label


def compare_overrides(root, entry, original, followups, authors, origins, aliases):
    def render(fragment):
        return entry_credit(root, fragment, original, followups, authors, origins, aliases)

    result = render(entry)
    fields = []
    if original is not None and entry.prs is not None:
        fields.append("prs")
    if entry.credits is not None:
        fields.append("credits")
    # Two overrides can cancel each other, as when an empty PR list removes an author
    # and an explicit credit adds the same person back.
    candidates = [fields] if len(fields) == 2 else []
    candidates.extend([field] for field in fields)
    for omitted in candidates:
        if render(replace(entry, **dict.fromkeys(omitted))) == result:
            return result, " and ".join(omitted)
    return result, None


def prepare(root, tag, write=False):
    version = parse_tag(tag)
    aliases = account_aliases(root)
    path = root / "CHANGELOG.md"
    if path.is_symlink():
        raise ValueError("Expected a regular CHANGELOG.md")
    original = git(root, "show", "HEAD:CHANGELOG.md")
    header, separator, history = original.partition("\n## ")
    if header.strip() != "# Changelog" or not separator:
        raise ValueError("Expected a changelog with versioned sections")
    sections = {heading: [] for heading in CATEGORIES.values()}
    previous = "v" + history.split("\n", 1)[0]
    if tuple(map(int, version.split("."))) <= tuple(map(int, parse_tag(previous).split("."))):
        raise ValueError(f"{tag} must be newer than {previous}")
    if git(root, "rev-parse", "--is-shallow-repository").strip() == "true":
        raise ValueError("Release preparation needs the full Git history")
    if subprocess.run(["git", "merge-base", "--is-ancestor", previous, "HEAD"], cwd=root).returncode:
        raise ValueError(f"Previous release tag {previous} must be in this checkout's history")

    paths = git(root, "ls-tree", "-r", "--name-only", "HEAD", "--", ".changes").splitlines()
    inputs = {Path(p).name: git(root, "show", f"HEAD:{p}") for p in paths}
    entries = {name: parse_fragment(name, body) for name, body in inputs.items()}
    if not entries:
        raise ValueError("No release notes to assemble")
    revision_range = f"{previous}..HEAD"
    commits = git(root, "rev-list", "--no-merges", revision_range).splitlines()
    numbers = {number for entry in entries.values() for number in (entry.prs or [])}
    origins = {number: original_pr_commit(root, number) for number in sorted(numbers)}
    histories = {name: entry_history(root, name, revision_range) for name in entries}
    # Combined diffs include merge commits only when the entry differs from every parent.
    for original_sha, followups in histories.values():
        commits.extend(sha for sha in (original_sha, *followups) if sha)
    commits = list(dict.fromkeys(commits))
    authors = github_authors(root, list(dict.fromkeys([*commits, *origins.values()])))
    for filename, entry in entries.items():
        original_sha, followups = histories[filename]
        if original_sha is None and entry.prs is None:
            raise ValueError(f"{filename}: cannot identify the original note. Set its original prs explicitly.")
        labels, redundant = compare_overrides(root, entry, original_sha, followups, authors, origins, aliases)
        if redundant:
            print(f"{filename}: omit {redundant}. Automatic attribution gives the same result.", file=sys.stderr)
        credit = ", ".join(map(linked, labels))
        sections[entry.heading].append(f"* {entry.note}" + (f" ({credit})" if credit else ""))

    parts = [f"## {version}"]
    for heading, bullets in sections.items():
        if bullets:
            parts.append(f"### {heading}\n\n" + "\n".join(bullets))
    everyone = sorted(canonical_credits((name for sha in commits for name in authors[sha]), aliases), key=str.casefold)
    if everyone:
        parts.append("Contributors: " + ", ".join(map(linked, everyone)))
    parts.append(f"Full comparison: [{previous}...{tag}](https://github.com/{REPO}/compare/{previous}...{tag})")
    section = "\n\n".join(parts) + "\n"
    contents = f"# Changelog\n\n{section}\n## {history}"
    current = path.read_text(encoding="utf-8")
    pending = fragment_files(root)
    if current == original:
        if pending != inputs:
            raise ValueError("Commit fragment edits before preparing a release")
    elif current != contents or any(inputs.get(name) != body for name, body in pending.items()):
        raise ValueError("Changelog or fragments have local edits")
    if write:
        if current != contents:
            temporary = tempfile.NamedTemporaryFile(dir=root, delete=False, mode="w", encoding="utf-8")
            temp = Path(temporary.name)
            try:
                with temporary:
                    temporary.write(contents)
                temp.chmod(path.stat().st_mode)
                temp.replace(path)
            finally:
                temp.unlink(missing_ok=True)
        for filename in pending:
            (root / ".changes" / filename).unlink(missing_ok=True)
    return section


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    validate = commands.add_parser("check")
    validate.add_argument("--base", help="flag edited fragments with attribution overrides for review")
    release = commands.add_parser("prepare")
    release.add_argument("tag")
    release.add_argument("--write", action="store_true")
    args = parser.parse_args()
    try:
        if args.command == "check":
            check(ROOT, args.base)
        else:
            print(prepare(ROOT, args.tag, args.write), end="")
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        raise SystemExit(str(error)) from error
