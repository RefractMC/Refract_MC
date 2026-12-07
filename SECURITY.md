# Security Policy

## Reporting vulnerabilities

Please report security issues privately through GitHub Security Advisories when possible. If that is unavailable, contact the maintainers before opening a public issue with exploit details.

Include the affected version or commit, platform, reproduction steps, impact, and any logs that help verify the issue.

## Dependency alert triage

Refract uses Dependabot and `cargo audit` to track dependency advisories. We update vulnerable dependencies when a compatible fixed version is available.

Some advisories can be blocked by upstream framework constraints. In those cases we document the exception in source control, keep the ignore as narrow as possible, and revisit it when upstream releases a viable update.

## Current documented exceptions

### `glib` / `RUSTSEC-2024-0429`

`glib 0.18.5` is pulled in by Tauri's Linux WebKitGTK/GTK3 backend:

```text
tauri -> tauri-runtime-wry / wry -> webkit2gtk / gtk -> glib
```

The fixed `glib` line starts at `0.20.0`, but the current upstream Tauri/Wry GTK3 stack is capped at `glib 0.18.x`. This means the project cannot directly update `glib` to a non-vulnerable version without an upstream backend update.

CI retains the targeted `RUSTSEC-2024-0429` exception. The resolved `gtk 0.18.2`
manifest still requires `glib 0.18`; remove this exception when a compatible
Tauri/Wry backend update resolves the affected dependency.

### Stronghold cryptography dependencies

- `crypto-bigint 0.5.5` is included by `iota-crypto 0.23.2` through
  `k256 0.13` and `elliptic-curve 0.13`. The timing advisory requires
  `crypto-bigint >=0.7.6`. Refract uses the Stronghold client store and its
  password-based age snapshot API. It does not call the secp256k1 procedures
  that use k256. Reassess before introducing signing or key derivation.
  [RUSTSEC-2026-0387](https://rustsec.org/advisories/RUSTSEC-2026-0387)
- `curve25519-dalek 4.1.3` is required by the same Stronghold stack. Its
  affected AVX-512 backend requires a nightly compiler on this version.
  Refract builds releases with stable Rust, the upstream workaround. Reassess
  before changing toolchains, backend flags or the resolved crate version.
  The fixed upstream line begins at 5.1.0.
  [RUSTSEC-2026-0620](https://rustsec.org/advisories/RUSTSEC-2026-0620)

Remove each advisory exception once the Stronghold dependency chain can use
the corresponding patched version. Cargo's ID-based ignores also apply to new
dependency paths, so review new consumers when updating the lockfile.

## Review record and ownership

Last reviewed: 2026-11-30. Owner: Refract maintainers. Next exception review:
2026-12-30, or the next applicable upstream release, whichever comes first.
Dependency Review checks vulnerable versions added or updated in a PR. Its
scope includes development dependencies and dependencies whose scope GitHub
couldn't determine. Dependabot alerts track advisories against `main`. Enable
Dependabot security updates in GitHub settings to let it open fix PRs.

Security Audit runs the pnpm and Cargo scans independently on pushes to
`main`, on manual dispatch, and every Monday. The release workflow scans the
resolved tag commit before signing starts. Maintainers review failures and
informational warnings before publishing. Record the upstream constraint and
a new review date for any retained exception.

Targeted fixes in the current lockfile:

- `anyhow 1.0.103` fixes [RUSTSEC-2026-0190](https://rustsec.org/advisories/RUSTSEC-2026-0190).
- `event-listener 5.4.2` fixes [RUSTSEC-2026-0221](https://rustsec.org/advisories/RUSTSEC-2026-0221).
- `rustls 0.23.45`, with its required `rustls-webpki 0.103.15`, fixes
  [GHSA-2mjx-qc3c-rqvc](https://github.com/rustls/rustls/security/advisories/GHSA-2mjx-qc3c-rqvc),
  reported as RUSTSEC-2026-0285 by the current audit database.

The September 30 audit, after updater/Tauri dependency integration, completed with
zero unignored vulnerabilities and three unmaintained
dependency warnings. These warnings remain visible in CI and have no compatible
patched version listed in the advisory database:

| Dependency                      | Resolved upstream owner        | Follow-up                                                                                       |
| ------------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------- |
| `bincode 1.3.3`, `paste 1.0.15` | Stronghold / stronghold_engine | Evaluate supported Stronghold maintenance updates without changing vault compatibility blindly. |
| `proc-macro-error 1.0.4`        | GTK3 / glib macros             | Follow the same Tauri/Wry backend transition as the glib exception.                             |

The updater now resolves to Rust 2.13.2 alongside Tauri 2.12.1 and tauri-utils 2.10.1.
Its urlpattern 0.6.0 dependency removes the five previously reported unmaintained
`unic-*` packages from the lockfile. The glib/quick-xml versions and upstream manifest
constraints above remain unchanged, so their three scoped exceptions are retained.
The unused JavaScript updater package has been removed; the renderer uses
Refract's native updater commands with direct Tauri API 2.12.0. The production
pnpm audit reported no known vulnerabilities. No new audit ignore was added.

Validation: targeted `cargo tree -i` checks, `cargo test --locked` on Windows,
`pnpm audit --prod`, and `cargo audit --ignore RUSTSEC-2024-0429 --ignore
RUSTSEC-2026-0194 --ignore RUSTSEC-2026-0195`. Linux/macOS runtime testing is
still required; inspecting a cross-platform dependency graph is not execution.

## JavaScript tooling review - 2026-10-03

The full `pnpm audit`, including development tools, identified five advisories.
The workspace overrides now require `js-yaml >=4.3.2` and `brace-expansion 5.0.12`.
These resolve [GHSA-2883-xcg3-v3hh](https://github.com/advisories/GHSA-2883-xcg3-v3hh)
and the brace-expansion recursion and CPU exhaustion advisories.
The TypeScript ESLint parser and plugin now use 8.71.0, which supports the existing
ESLint 8.57 and TypeScript 5.9 versions and replaces the old globby/micromatch/braces
dependency path with tinyglobby. The unpatched
[braces advisory](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm) is removed from
the lockfile rather than ignored. The full JavaScript audit reports no known
vulnerabilities. The existing Rust exceptions above remain unchanged.

## JavaScript serialization and source-map review - 2026-10-05

The main-push audit reported two Seroval advisories and one source-map-js advisory.
The workspace now requires `seroval >=1.6.8` within version 1 and
`source-map-js >=1.2.2` within version 1. The lockfile resolves those exact versions.
Seroval remains compatible with router-core's `^1.5.4` requirement and the existing
seroval-plugins `^1.0` peer requirement. Other dependency versions remain unchanged.

Seroval resolves the upstream [thenable-assimilation advisory](https://github.com/lxsmnsyc/seroval/security/advisories/GHSA-p6vx-979v-rg4c)
and [typed-array allocation advisory](https://github.com/lxsmnsyc/seroval/security/advisories/GHSA-jp82-f5mq-hwhp).
source-map-js uses the upstream [1.2.2 security release](https://github.com/7rulnik/source-map-js/releases/tag/v1.2.2)
for the [indexed source-map advisory](https://github.com/advisories/GHSA-68fv-2mgg-jv7q).
No audit exception was added.

Both the full `pnpm audit` and `pnpm audit --prod` report no known vulnerabilities.
Frozen-lockfile installation, renderer typecheck, renderer regressions (44 passed),
IPC/locale validation, full lint (zero errors, 20 existing warnings) and the production
renderer build passed with the patched graph. The existing Rust exceptions remain
unchanged; native runtime and UI smoke testing remain separate acceptance work.

## Optional HTTP/3 dependency review - 2026-10-12

The refreshed Rust audit database identified five advisories in locked
`quinn-proto 0.11.15`. The lockfile now resolves `quinn-proto 0.11.18`, which fixes
RUSTSEC-2026-0338 through RUSTSEC-2026-0342 and avoids the 0.11.17 regression
reported in [RUSTSEC-2026-0343](https://rustsec.org/advisories/RUSTSEC-2026-0343).
Its required random-number dependencies were updated with it. This is reqwest's
optional HTTP/3 dependency; `cargo tree -i quinn-proto --target all` confirms it
is not enabled in Refract's production feature graph. The direct `rand 0.8`
dependency used by Stronghold remains unchanged. No audit exception was added.

## TLS dependency review - 2026-10-15

The lockfile now resolves `rustls 0.23.46`, addressing
[RUSTSEC-2026-0346](https://rustsec.org/advisories/RUSTSEC-2026-0346),
[RUSTSEC-2026-0347](https://rustsec.org/advisories/RUSTSEC-2026-0347),
[RUSTSEC-2026-0348](https://rustsec.org/advisories/RUSTSEC-2026-0348), and
[RUSTSEC-2026-0349](https://rustsec.org/advisories/RUSTSEC-2026-0349).
These cover session-value debug output, rejected ECH handling, optional Brotli
certificate decompression, and key-share prediction before server authentication.
Runtime exposure depends on the enabled features and connection configuration.
The patch fits the existing dependency constraints; no manifest change or new
audit exception is required. The existing glib and quick-xml exceptions remain.

Validation: `cargo audit --ignore RUSTSEC-2024-0429 --ignore
RUSTSEC-2026-0194 --ignore RUSTSEC-2026-0195` against a refreshed advisory database
reports zero unignored vulnerabilities and the same three unmaintained dependency
warnings (`bincode`, `paste`, and `proc-macro-error`).

## ZIP dependency review - 2026-10-16

Refract uses ZIP 9.0.4 for runtime archives. The updater's optional ZIP feature
is disabled because releases use raw Windows installers and Linux AppImages;
macOS tar.gz support, TLS and proxy support remain enabled.

CI temporarily ignores [RUSTSEC-2026-0367](https://rustsec.org/advisories/RUSTSEC-2026-0367),
[RUSTSEC-2026-0368](https://rustsec.org/advisories/RUSTSEC-2026-0368) and
[RUSTSEC-2026-0369](https://rustsec.org/advisories/RUSTSEC-2026-0369) for ZIP 8.6.0,
which remains a build dependency of Stronghold's libsodium-sys-stable 1.24.0.
[Upstream 1.24.3](https://github.com/jedisct1/libsodium-sys-stable/blob/master/Cargo.toml)
still requires ZIP 8.6. Its build script verifies minisign signatures before
extracting Windows MSVC libraries. These signed build inputs limit exposure;
the extraction bugs remain unresolved if a malicious archive has a valid signature.
Audit ignores apply by advisory ID, so review them if another ZIP dependency is added.

Owner: Refract maintainers. Review by 2026-10-30 or the next upstream release,
whichever comes first. Remove these three exceptions when a compatible
libsodium-sys-stable release permits ZIP >=9, update the lockfile, and rerun the audit.

## Rust dependency review - 2026-11-30

The lockfile now uses libsodium-sys-stable 1.24.6 and a single ZIP 9.9.0 for
runtime and build dependencies. This removes ZIP 8 and its three CI exceptions.
Updating plist to 1.10.5 resolves quick-xml to 0.42.0 and retires both XML
exceptions. The two Stronghold findings still present are documented above.

## JavaScript lint and format tooling - 2026-12-07

ESLint and Prettier were replaced by oxlint and oxfmt, removing 220 packages from
the development graph. The overrides for `brace-expansion`, `cross-spawn` 7,
`flat-cache`, `js-yaml` and `minimatch` only applied to ESLint's dependency tree and
no longer matched any package, so they were removed. The other overrides remain.
Both the full `pnpm audit` and `pnpm audit --prod` report no known vulnerabilities.
