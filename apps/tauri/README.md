# Refract Tauri app

This package is the desktop shell for Refract. It serves the shared React
renderer from `apps/renderer/src/renderer` and exposes native launcher features
through Rust commands in `src-tauri`.

## Layout

```text
apps/tauri/
  index.html
  vite.renderer.config.ts
  src-tauri/
    Cargo.toml
    tauri.conf.json
    tauri.linux.conf.json
    tauri.local.conf.json
    src/
      main.rs
      lib.rs
      *.rs
```

The Rust backend owns local config, accounts, instance management, game install
and launch, themes, logs, updater hooks, and native file dialogs. The renderer
keeps a stable `api.*` surface in `apps/renderer/src/renderer/src/lib/api.ts`
so UI components do not call Tauri commands directly.

## Requirements

- Node.js 24 LTS, matching CI.
- pnpm 11, matching CI.
- Rust stable.
- Platform Tauri prerequisites for your OS.

On Windows, install WebView2 and Microsoft C++ build tools.

## Run

From the repo root:

```sh
pnpm install
pnpm dev
```

Package commands:

```sh
pnpm --filter @refract/tauri-poc dev
pnpm --filter @refract/tauri-poc build:real
pnpm --filter @refract/tauri-poc build
pnpm --filter @refract/tauri-poc build:signed
```

`build` uses `tauri.local.conf.json` for an unsigned local installer. `build:signed`
uses the production updater configuration and requires
`TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

## Checks

```sh
pnpm --filter @refract/renderer typecheck
pnpm --filter @refract/renderer test
pnpm check:contracts
pnpm --filter @refract/tauri-poc build:real
```

Rust checks:

```sh
cd apps/tauri/src-tauri
cargo fmt --check
cargo check --locked
cargo test --locked
```

## NixOS

From the repository root, run the packaged application with `nix run` or enter
the development environment with `nix develop`. The package supplies Java 8,
17, 21, and 25 plus the native libraries Minecraft needs on NixOS. Self-updates
are disabled in this immutable build; update Refract through Nix instead.
