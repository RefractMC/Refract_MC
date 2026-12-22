# Contributing to Refract

Thanks for helping improve Refract. This guide explains how to set up the project, make changes, and open a pull request.

## Project layout

- `apps/renderer` contains the shared React renderer.
- `apps/tauri` contains the Tauri shell and Rust backend.
- `packages/core` contains shared launcher logic.
- `packages/plugin-api` contains the public plugin API.
- `locales` contains translation files.

## Requirements

- Node.js 24 LTS, matching CI.
- pnpm 11, matching CI and dependency installation checks.
- Rust stable for Tauri work.
- Platform build tools required by Tauri.

On Windows, Tauri packaging also needs WebView2 and Microsoft C++ build tools.

## Setup

```bash
git clone https://github.com/RefractMC/Refract_MC.git
cd Refract_MC
pnpm install
```

On NixOS, `nix develop` provides Node, pnpm, Rust, Tauri, the supported Java
runtimes, and the native libraries needed by Refract and Minecraft. Run
`pnpm install` after entering the shell.

## Run the app

```bash
pnpm dev
```

## Build commands

Local unsigned build:

```bash
pnpm build
```

Signed release build:

```bash
pnpm --filter @refract/tauri-poc build:signed
```

Signed Tauri builds require `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

## Checks before a pull request

Run the checks that match your change.

```bash
pnpm format:check
pnpm lint
pnpm --filter @refract/renderer typecheck
pnpm --filter @refract/renderer test
pnpm check:contracts
pnpm --filter @refract/tauri-poc build:real
pnpm audit --prod
```

`pnpm install` sets up a pre-commit hook that checks staged files with oxfmt and
oxlint. Run `pnpm format` to fix formatting. Lint warnings fail the check. If a
warning is intended, disable it on that line with a short reason:
`// oxlint-disable-next-line <rule> -- <reason>`.

For Rust changes:

```bash
cd apps/tauri/src-tauri
cargo fmt --check
cargo check --locked
cargo test --locked
```

For packaging changes:

```bash
pnpm --filter @refract/tauri-poc build
nix flake check
nix build
```

### What GitHub runs

Regression Checks uses the same changed-file rules on PRs and pushes to `main`.
The PR run tests GitHub's proposed merge commit. Open **CI passed** to see the
selected jobs and any skips. Changes to the routing rules, unclassified paths,
and diffs that CI can't verify run the full suite. Manual and scheduled runs
also run the full suite.

Any file that oxfmt formats runs the repository-wide formatting check.
Renderer source changes run renderer checks and build the affected packages.
Rust changes run native tests and rebuild the packages that use that code.
Locale changes run Lexmit and the renderer build. English locale changes also
run native tests because Rust reads `locales/en.json` at compile time.
Dependency Review checks PRs that change dependencies. The full security
audits run separately.

Before making **CI passed** required on `main`, verify the check on a regular
PR and a fork PR. Require the branch to be up to date before merging. Lexmit
verifies its generated files and pushes them directly to `main`. Those pushes
use `GITHUB_TOKEN`, so they don't trigger another Regression Checks run.
Verify the writer can still push under the proposed rules before enforcing
them. If it needs a bypass, scope it to a dedicated Lexmit identity.

## Pull request rules

Use the [pull request template](.github/pull_request_template.md) to summarize the
change, select its type, and report validation results. Complete the translation
section when applicable.

- Keep changes focused on one feature, fix, or cleanup.
- Include a short summary of what changed.
- List the commands you ran to verify the change.
- Add screenshots or screen recordings for visible UI changes.
- Do not commit secrets, tokens, private keys, build artifacts, or local logs.
- Do not rewrite unrelated code while fixing a small issue.
- Keep generated lockfile changes only when dependency resolution changed.

## Code style

- Prefer existing project patterns over new abstractions.
- Keep UI text in locale files when the text is user visible.
- Keep file and path handling defensive in native code.
- Use clear errors that can be shown to users.
- Avoid decorative symbols in docs and issue text.
- Use normal hyphens only. Do not use em dashes.

## Translations

Translation files live in `locales`.

To add a language:

1. Create `locales/<tag>.json`, named by a canonical BCP 47 language tag.
2. Translate values only and keep the JSON keys from `en.json`. Leave out anything not yet translated; it falls back to English.
3. Run `pnpm check:contracts`.

The app discovers the file automatically. See the [translation guide](locales/README.md) for markers and placeholders.

## Security

Report sensitive security issues privately when possible. Do not open a public issue with exploit details, tokens, private keys, or user data.

Dependency audit fixes should include:

- The vulnerable package name.
- The patched version.
- The command used to verify the fix.
- The lockfile changes needed to make CI reproducible.

## Release notes

For a change players will notice, add a file such as `.changes/instance-rename.md`.
If the same change already has an entry, edit it. Use lowercase words separated
by hyphens for the filename.

```md
---
category: fixed
---

Fixed a crash when renaming an instance.
```

Choose `added`, `changed`, `deprecated`, `removed`, `fixed`, or `security`.
Write one short paragraph. Run `python3 -B packaging/scripts/changelog.py check`
from the repository root.

### Who gets credit?

The script links the PRs that add or edit the entry on the default branch.
It credits the human authors and co-authors of the commits that changed the
entry, including maintainers. At merge time, check the `Co-authored-by` trailers
for people who worked on the change. Routine reviews and merges need no trailer.

Start with `prs` and `credits` omitted. Add a field only if you can identify a
PR or a person the automatic note would get wrong. For entries copied from
`Unreleased`, the script traces the original bullet in Git. The German entry uses both
because TarekLP supplied the translation in #214 and #222 recorded it in the
changelog and refreshed its status.

```md
---
category: added
prs: [214, 222]
credits: [TarekLP]
---

Added a German launcher translation.
```

This prints `(#214, #222, @TarekLP)`. CHANGELOG.md and Discord get each PR and
login as a link. The GitHub release keeps them plain, because GitHub links
them itself and shows the contributors' avatars.

- `prs` lists the original merged PRs when a note is added after the work landed.
  It replaces the PR that created the file. Later PRs that edit the file are
  still linked.
- `credits` names everyone to credit on this entry. Use GitHub logins without
  the `@`. When someone improves the translation, add their login to the list.
  A correction to the changelog wording leaves the list alone. `credits: []`
  deliberately shows no names.

The release footer lists human commit authors and co-authors since the previous
tag, including work without a changelog entry.

**Two accounts, one contributor.** Add confirmed secondary GitHub logins under
the person's main login in [the account alias file](.github/contributor-aliases.toml).
For example, `ShevRuslan1 = ["Ruslan4234"]` credits contributions from either
account to `@ShevRuslan1`. To add another account for the same person, append it
to that list. For another person, add a new line with their main login on the left.

Run `python3 -B packaging/scripts/changelog.py check --base origin/main` to
review override changes before opening a PR. It uses `gh` for lookups when
the original work has already merged. If GitHub cannot yet tell who will be
on the final squash commit, the check flags the entry for review.
