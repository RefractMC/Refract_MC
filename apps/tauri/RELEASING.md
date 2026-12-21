# Releasing the Tauri build (auto-update)

The app self-updates via **tauri-plugin-updater**, pulling a manifest from GitHub
Releases. Update flow is already wired in the app (the titlebar shows an update
banner → Download → Install/relaunch). What's left is operational: a signing key,
a signed build, and publishing the manifest.

## 1. One-time: generate the signing key

The updater verifies downloads with a minisign keypair. Generate it once and keep
the **private** key + password secret (a password manager / CI secret — never
commit it):

```sh
pnpm dlx @tauri-apps/cli@latest signer generate -w "$HOME/.refract/updater.key"
```

This prints a **public key**. Paste it into
`apps/tauri/src-tauri/tauri.conf.json` → `plugins.updater.pubkey`, replacing
`REPLACE_WITH_TAURI_SIGNER_PUBLIC_KEY`. Commit that (the public key is not secret).

> Until a real public key is in place, `check()` will fail signature verification
> at runtime (no update shown) — the rest of the app is unaffected.

Operational rules for the private key:

- Store the private key only in a password manager and in GitHub Actions secrets.
- Do not put the private key in the repo, release artifacts, logs, issue comments,
  screenshots, or local scripts.
- Use `TAURI_SIGNING_PRIVATE_KEY` for the full private key contents, not a path.
- Use `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` only for the key password.
- Limit repository admin and secret access to release maintainers.
- Rotate immediately if the private key or password may have been exposed:
  generate a new keypair, replace `plugins.updater.pubkey`, commit it, and ship
  one manual installer so future updates trust the new public key.

## 2. One-time: OS code signing & notarization

The updater key above only signs **updates** (minisign). Separately, the OS
checks installer signatures: unsigned builds trigger Windows SmartScreen
("unrecognized app") and macOS Gatekeeper ("damaged / unidentified developer").
The release workflow signs automatically **when the secrets below exist** and
builds unsigned otherwise, so nothing breaks while accounts are pending.

### Windows — Azure Trusted Signing (~$10/month)

1. Create an Azure account and a **Trusted Signing** resource
   (portal.azure.com → "Trusted Signing Accounts", Basic tier). Note the
   account name and the regional endpoint (e.g. `https://eus.codesigning.azure.net`).
2. Complete **identity validation** (individual or organization) inside the
   Trusted Signing resource, then create a **certificate profile** of type
   _Public Trust_. Note the profile name.
3. Create an **app registration** (Entra ID → App registrations) with a client
   secret, and grant it the _Trusted Signing Certificate Profile Signer_ role
   on the Trusted Signing account (IAM → Add role assignment).
4. Add repository secrets:
   - `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` — from the app registration
   - `AZURE_SIGNING_ENDPOINT` — the regional endpoint URL
   - `AZURE_SIGNING_ACCOUNT` — Trusted Signing account name
   - `AZURE_SIGNING_PROFILE` — certificate profile name

The workflow then installs `trusted-signing-cli` and signs the binary, the
NSIS installer, and the MSI. SmartScreen reputation accrues to the validated
identity, so warnings fade quickly after the first few thousand downloads.

> Free alternative: [SignPath.io](https://signpath.io) offers no-cost signing
> for approved open-source projects. It uses a different CI integration than
> what is wired here — if the Azure cost is a blocker, apply there and rework
> the signing step.

### macOS — Apple Developer Program ($99/year)

1. Enroll at developer.apple.com (individual is fine).
2. In Xcode or the developer portal, create a **Developer ID Application**
   certificate, export it (with private key) as a `.p12` with a password, and
   base64-encode it: `base64 -i cert.p12 | pbcopy`.
3. Create an **app-specific password** for notarization at appleid.apple.com →
   Sign-In and Security → App-Specific Passwords.
4. Add repository secrets:
   - `APPLE_CERTIFICATE` — base64 of the `.p12`
   - `APPLE_CERTIFICATE_PASSWORD` — the `.p12` export password
   - `APPLE_SIGNING_IDENTITY` — e.g. `Developer ID Application: Your Name (TEAMID)`
   - `APPLE_ID` — the Apple ID email
   - `APPLE_PASSWORD` — the app-specific password
   - `APPLE_TEAM_ID` — 10-character team ID from the developer portal

With all six present, tauri-action signs the `.app`, enables the hardened
runtime (`bundle.macOS.hardenedRuntime` in `tauri.conf.json`), and submits the
DMG for notarization — after which the Gatekeeper right-click-to-open
workaround in the README can be removed.

## 3. Build signed installers

After the changes for this release have landed, release from an up-to-date
`main` at the repository root. Use a full checkout with the previous tag and
sign in to `gh` so the scripts can look up merged PRs and contributors on
GitHub. Preview the notes first:

```sh
python3 -B packaging/scripts/changelog.py prepare vX.Y.Z
```

Then run one command with `patch`, `minor` or `major`:

```sh
pnpm release patch
git push --atomic origin main vX.Y.Z
```

`pnpm release` refuses to run unless the branch is `main`, the tracked files are
clean, local `main` matches `origin/main`, the release files agree on the
current version and the new tag exists neither locally nor on `origin`. It then
adds the notes to `CHANGELOG.md`, deletes the collected `.changes/` entries,
bumps the version in both app `package.json` files, `tauri.conf.json`,
`Cargo.toml`, `Cargo.lock` and the snapshot lines of `PROJECT_KNOWLEDGE.md`, and
validates them as the release workflow does. It commits only those files as
`chore(release): prepare X.Y.Z` and creates an annotated `vX.Y.Z` tag. If the
notes cannot be built, nothing changes. If a later step before the commit fails,
it restores those files. Nothing is pushed until you run the push command it
prints. `--atomic` pushes the commit and the tag together or not at all.

The tag starts the `Release (Tauri)` workflow. Before it runs the tagged
repository scripts or builds, it requires the tagged commit to be on `main` and
waits up to an hour for that commit's `Regression Checks` push run to pass. A
tag on a commit that was not the tip of a push to `main` has no such run and
fails after about three minutes. The workflow then checks the release notes and
version metadata and audits the pnpm and Cargo lockfiles at the tagged commit.
Installer builds start after both audits pass.

To rerun the workflow for an existing tag, run it from `main` and enter the tag
in its `tag` field. Running it from the tag itself uses that tag's older copy of
the workflow.

Unsigned and signed Linux bundles use Ubuntu 22.04. GitHub retires that
runner in April 2027. Update both workflows together and check the minimum
Linux runtime compatibility before switching images.
[GitHub runner retirement schedule](https://github.com/actions/runner-images/issues/14254)

- Windows x64
- macOS Apple Silicon
- macOS Intel
- Linux x64

For local testing, build on the target OS with the signing secrets in the
environment:

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = Get-Content "$HOME/.refract/updater.key" -Raw
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "<your password>"
pnpm build:signed   # run from apps/tauri
```

For GitHub Actions, define repository secrets with the same names. The release
workflow reads only those secrets and creates a draft release for review.

Output (under `src-tauri/target/release/bundle/`, depending on OS):

- Windows: `nsis/*.exe`, `msi/*.msi`, plus `.sig` files
- macOS: `dmg/*.dmg`, `macos/*.app.tar.gz`, plus `.sig` files
- Linux: `appimage/*.AppImage`, `deb/*.deb`, `rpm/*.rpm`, plus `.sig` files

Release assets also include stable, version-independent download names. macOS
updater archives use `Refract-macOS-arm64.app.tar.gz` and
`Refract-macOS-x64.app.tar.gz`; `latest.json` must point to these archives, not
temporary GitHub asset-ID URLs. The RPM alias is always
`Refract-Linux-x86_64.rpm`, so website and package download links continue to
work across future releases.

## 4. Publish to GitHub Releases

Wait for the entire `Release (Tauri)` workflow to finish green. Review the
completed draft, then click **Publish release**. Notes and the nine final assets
are prepared automatically. Never publish a running or failed draft.

The finalizer requires all supported updater platforms and packages before creating the draft. Review the completed release rather than manually repairing notes or downloads.

The finalizer generates `latest.json` as UTF-8 without a byte-order mark, with
every supported platform and a version matching the release tag.
If repairing a published manifest manually, rewrite it
with `jq` before uploading it; do not use Windows PowerShell 5.1
`Set-Content -Encoding utf8`, which adds a BOM.

Platform jobs build signed bundles and keep them in temporary Actions artifacts.
Only the finalizer creates or reuses the matching unpublished draft and uploads
its eight canonical packages plus `latest.json`. Signatures stay in the workflow
artifacts and are embedded in the complete updater manifest. No versioned copies
are uploaded to Releases, so duplicate cleanup is unnecessary. Existing published
releases and mismatched draft notes are refused. A rerun replaces canonical files.

```json
{
  "version": "1.2.0",
  "notes": "What changed…",
  "pub_date": "2026-06-23T00:00:00Z",
  "platforms": {
    "windows-x86_64": {
      "signature": "<paste the FULL contents of the .sig file>",
      "url": "https://github.com/RefractMC/Refract_MC/releases/download/v1.2.0/Refract-Windows-x64.exe"
    },
    "darwin-aarch64": {
      "signature": "<paste the FULL contents of the .sig file>",
      "url": "https://github.com/RefractMC/Refract_MC/releases/download/v1.2.0/Refract-macOS-arm64.app.tar.gz"
    },
    "darwin-x86_64": {
      "signature": "<paste the FULL contents of the .sig file>",
      "url": "https://github.com/RefractMC/Refract_MC/releases/download/v1.2.0/Refract-macOS-x64.app.tar.gz"
    },
    "linux-x86_64": {
      "signature": "<paste the FULL contents of the .sig file>",
      "url": "https://github.com/RefractMC/Refract_MC/releases/download/v1.2.0/Refract-Linux-x86_64.AppImage"
    }
  }
}
```

The app's endpoint is `…/releases/latest/download/latest.json`, so the release
with the manifest must be the **latest** release. On next launch the app compares
its version to `latest.json`, shows the banner, and updates on click.

## 5. Publish to the Arch User Repository

Arch users install the prebuilt package as `refract-launcher-bin`. Its source
files live in `packaging/aur`; the `Publish AUR package` workflow refreshes the
version, RPM checksum, and `.SRCINFO`, then pushes them to the AUR. It runs when
a stable GitHub release is published, not while the release is still a draft.
It can also be rerun manually with an existing published tag.

The AUR requires a dedicated SSH key registered to an AUR account:

1. Generate a dedicated Ed25519 key with `ssh-keygen -t ed25519 -f aur-refract`.
2. Add `aur-refract.pub` to the AUR account under **My Account → SSH Public Key**.
3. Add the full private key as the `AUR_SSH_PRIVATE_KEY` GitHub Actions secret.

The first successful push creates the `refract-launcher-bin` package. Later
stable releases update that same AUR repository automatically. The workflow
pins the SSH host fingerprint published by Arch and refuses drafts and
prereleases, so the package never points at private release assets.

## #26 - upgrading legacy installs to the Tauri build

- **App id is the same** (`com.refract`) and the Tauri backend reads/writes the
  **same** `%APPDATA%/Refract` data dir, so **instances, config, Java, themes
  carry over automatically** with no migration step.
- **Accounts need a one-time re-login**: tokens live in the keyring-backed
  Stronghold vault, so old encrypted tokens aren't readable. Offline accounts
  still work; Microsoft accounts must sign in again once.
- Manual fallback: ship the Tauri NSIS installer as the next version. Users run
  it once over the existing install at the same install path/app id, then
  auto-update takes over.
