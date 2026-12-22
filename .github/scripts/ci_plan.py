import json
import os
import re
import subprocess
import sys
from pathlib import Path


PLATFORM_MATRIX = {
    "windows": {"name": "Windows x64", "os": "windows-latest"},
    "linux": {"name": "Linux x64", "os": "ubuntu-24.04"},
    "macos-arm": {"name": "macOS ARM", "os": "macos-latest"},
    "macos-intel": {"name": "macOS Intel", "os": "macos-15-intel"},
}
PLATFORMS = tuple(PLATFORM_MATRIX)
RENDERER_CHECKS = {"lint", "typecheck", "renderer-tests", "renderer-build", "contracts"}
STATIC_CHECKS = RENDERER_CHECKS | {"format", "rustfmt", "metadata", "aur", "msix"}
# oxfmt checks the whole repository, so any file type it formats selects the check.
FORMATTED = (".ts", ".tsx", ".js", ".mjs", ".cjs", ".json", ".md", ".yml", ".yaml", ".css", ".html")
JOBS = ("changelog", "translations", "static", "native", "nix", "bundles", "dependency-review")
DOCS = {
    "AGENTS.md",
    "CONTRIBUTING.md",
    "PRIVACY.md",
    "PROJECT_KNOWLEDGE.md",
    "SECURITY.md",
    "apps/tauri/README.md",
    "apps/tauri/RELEASING.md",
    "docs/PACKAGING.md",
    "docs/README.zh-CN.md",
    "docs/REPOLOGY.md",
    "packaging/flatpak/README.md",
    "packaging/msix/README.md",
    "packaging/nixpkgs/SUBMISSION.md",
    ".github/pull_request_template.md",
}
JS_DEPENDENCIES = {"package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", ".npmrc"}
WORKSPACE_MANIFEST = re.compile(r"(?:apps|packages)/[^/]+/package\.json")
CHANGELOG_INPUTS = {"CHANGELOG.md", ".github/contributor-aliases.toml"}
TRANSLATION_INPUTS = {
    "README.md",
    "locales/README.md",
    "lexmit.config.json",
    "translation-contributors.generated.json",
}
RENDERER_CONFIGS = {"tsconfig.base.json", "apps/tauri/vite.renderer.config.ts", "apps/tauri/tsconfig.json"}
NATIVE_ROOT = "apps/tauri/src-tauri/"
PLATFORM_NAMES = {"windows": ("windows",), "linux": ("linux",), "macos": PLATFORMS[2:]}
PLATFORM_CONFIGS = {
    name: targets
    for platform, targets in PLATFORM_NAMES.items()
    for name in (
        f"tauri.{platform}.conf.json",
        f"tauri.{platform}.conf.json5",
        f"Tauri.{platform}.toml",
    )
}


def plan_for_paths(paths, event, base="", reason=""):
    checks, static, native, bundles = set(), set(), set(), set()

    def full(reason):
        selected = list(JOBS if event == "pull_request" else JOBS[:-1])
        return {
            "jobs": selected,
            "static": sorted(STATIC_CHECKS),
            "javascript": True,
            "native": list(PLATFORM_MATRIX.values()),
            "bundles": list(PLATFORMS),
            "base": base,
            "reason": reason,
        }

    if paths is None:
        return full(reason)

    for path in paths:
        if path.endswith(FORMATTED):
            static.add("format")
        if path in DOCS or path.startswith(".github/ISSUE_TEMPLATE/"):
            continue
        if path.startswith(".github/") and path not in CHANGELOG_INPUTS:
            return full("GitHub configuration or CI code changed")
        if path in CHANGELOG_INPUTS or path.startswith(".changes/"):
            checks.add("changelog")
        elif path in TRANSLATION_INPUTS:
            checks.add("translations")
        elif path.startswith("assets/i18n/status/") and path.endswith(".svg"):
            checks.add("translations")
        elif path.startswith("locales/") and path.endswith(".json"):
            checks.update(("translations", "nix"))
            static.update(("contracts", "renderer-build"))
            bundles.update(PLATFORMS)
            if path == "locales/en.json":
                static.add("typecheck")
                native.update(PLATFORMS)
        elif path in JS_DEPENDENCIES or WORKSPACE_MANIFEST.fullmatch(path):
            checks.update(("translations", "nix", "dependency-review"))
            static.update(RENDERER_CHECKS | {"metadata"})
            native.update(PLATFORMS)
            bundles.update(PLATFORMS)
        elif path in {".oxlintrc.json", ".oxfmtrc.json"}:
            static.update(("lint", "format"))
        elif path.startswith(".githooks/") or path == "scripts/install-hooks.mjs":
            static.add("lint")
        elif path.startswith("apps/renderer/tests/") or path == "apps/renderer/tsconfig.test.json":
            static.update(("lint", "renderer-tests"))
        elif path in RENDERER_CONFIGS or path.startswith(("apps/renderer/", "packages/")):
            checks.add("nix")
            static.update(RENDERER_CHECKS)
            bundles.update(PLATFORMS)
        elif path == "scripts/check-contracts.mjs":
            static.update(("contracts", "lint"))
        elif path.startswith(NATIVE_ROOT):
            relative = path.removeprefix(NATIVE_ROOT)
            affected = PLATFORM_CONFIGS.get(relative, PLATFORMS)
            native.update(affected)
            bundles.update(affected)
            if "linux" in affected:
                checks.add("nix")
            if relative.startswith(("tauri.", "Tauri.")):
                static.add("metadata")
            if relative.endswith(".rs"):
                static.update(("rustfmt", "contracts"))
            if path.rsplit("/", 1)[-1] in {"Cargo.toml", "Cargo.lock"}:
                checks.add("dependency-review")
                static.update(("rustfmt", "metadata"))
        elif path in {"flake.nix", "flake.lock"} or path.startswith("nix/"):
            checks.add("nix")
        elif path.startswith("packaging/scripts/"):
            checks.update(("changelog", "nix"))
            static.add("metadata")
        elif path.startswith("packaging/nixpkgs/"):
            checks.add("nix")
            static.add("metadata")
        elif path.startswith("packaging/aur/"):
            static.add("aur")
        elif path.startswith("packaging/msix/"):
            static.add("msix")
        elif path.startswith("packaging/"):
            static.add("metadata")
        elif path.startswith("logo/") and path.endswith((".png", ".svg", ".webp")):
            continue
        else:
            return full("An unclassified path changed")

    if static:
        checks.add("static")
    if native:
        checks.add("native")
    if bundles:
        checks.add("bundles")
    if event != "pull_request":
        checks.discard("dependency-review")
    return {
        "jobs": [job for job in JOBS if job in checks],
        "static": sorted(static),
        "javascript": bool(static & (RENDERER_CHECKS | {"format"})),
        "native": [PLATFORM_MATRIX[platform] for platform in PLATFORMS if platform in native],
        "bundles": [platform for platform in PLATFORMS if platform in bundles],
        "base": base,
        "reason": "Changed files",
    }


def git(*args):
    return subprocess.check_output(["git", *args], stderr=subprocess.DEVNULL).decode("utf-8")


def plan_for_event(event, payload):
    if event not in {"pull_request", "push"}:
        return plan_for_paths(None, event, reason="Scheduled or manual run")

    try:
        checkout = git("rev-parse", "HEAD").strip()
        if checkout != os.environ["GITHUB_SHA"]:
            raise ValueError("Checkout does not match the event")
        if event == "pull_request":
            parents = git("show", "-s", "--format=%P", checkout).split()
            if len(parents) != 2 or parents[1] != payload["pull_request"]["head"]["sha"]:
                raise ValueError("PR checkout is not the expected merge commit")
            base = parents[0]
        else:
            base = payload["before"]
            if not isinstance(base, str) or not re.fullmatch(r"[0-9a-f]{40}", base):
                raise ValueError("Push base is missing")
            git("merge-base", "--is-ancestor", base, checkout)

        # Report both paths in a rename so moves across job boundaries select both jobs.
        paths = git("diff", "--no-renames", "--name-only", "-z", base, checkout, "--")
        return plan_for_paths(paths.split("\0")[:-1], event, base)
    except (KeyError, ValueError, subprocess.CalledProcessError):
        return plan_for_paths(None, event, reason="The event diff could not be verified")


def summary_rows(needs):
    if needs["plan"]["result"] != "success":
        return [("Plan", "success", needs["plan"]["result"])]
    plan = json.loads(needs["plan"]["outputs"]["plan"])
    return [
        (job, "success" if job in plan["jobs"] else "skipped", needs[job]["result"])
        for job in JOBS
    ]


def write_summary():
    needs = json.loads(os.environ["CI_NEEDS"])
    rows = summary_rows(needs)
    with Path(os.environ["GITHUB_STEP_SUMMARY"]).open("a") as summary:
        if needs["plan"]["result"] == "success":
            plan = json.loads(needs["plan"]["outputs"]["plan"])
            print(f"{plan['reason']}. Jobs without matching inputs were skipped.", file=summary)
            for label, selected in (
                ("Linux checks", plan["static"]),
                ("Native test runners", [target["name"] for target in plan["native"]]),
                ("Bundle platforms", plan["bundles"]),
            ):
                if selected:
                    print(f"\n**{label}** · {', '.join(selected)}", file=summary)
        print("\n| Job | Expected | Result |\n| --- | --- | --- |", file=summary)
        for job, expected, result in rows:
            print(f"| {job} | {expected} | {result} |", file=summary)
    return int(any(expected != result for _, expected, result in rows))


def main():
    if sys.argv[1:] == ["summary"]:
        return write_summary()
    event = os.environ["GITHUB_EVENT_NAME"]
    payload = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
    plan = plan_for_event(event, payload)
    with Path(os.environ["GITHUB_OUTPUT"]).open("a") as output:
        print("plan=" + json.dumps(plan, separators=(",", ":")), file=output)
    print(json.dumps(plan, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
