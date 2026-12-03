{
  cacheArchive ? "",
  exportCache ? false,
  flakeRef ? toString ../.,
}:

let
  flake = builtins.getFlake flakeRef;
  pkgs = import flake.inputs.nixpkgs { system = "x86_64-linux"; };
  inherit (pkgs) lib;
  restoreCache = cacheArchive != "";
  archive = builtins.path {
    path = builtins.toPath cacheArchive;
    name = "refract-cargo-deps.tar.zst";
  };
  package = flake.packages.x86_64-linux.refract.overrideAttrs (
    previous:
    {
      # A source edit leaves the vendor store path alone when Cargo.lock is unchanged.
      cargoDeps = pkgs.rustPlatform.importCargoLock {
        lockFileContents = builtins.unsafeDiscardStringContext (
          builtins.readFile (flake.outPath + "/apps/tauri/src-tauri/Cargo.lock")
        );
      };
      nativeBuildInputs = previous.nativeBuildInputs ++ lib.optional (restoreCache || exportCache) pkgs.zstd;
    }
    // lib.optionalAttrs restoreCache {
      preBuild = (previous.preBuild or "") + ''
        cacheDir=$(mktemp -d)
        if tar -I zstd -xf ${archive} -C "$cacheDir" && [ -d "$cacheDir/target" ]; then
          mv "$cacheDir/target" target
          # The vendor hook recopies identical locked files with fresh timestamps.
          find "$NIX_BUILD_TOP/cargo-vendor-dir" -exec touch -h -m -d @1 {} +
        else
          echo "Could not unpack the Rust dependency cache. Building from source."
        fi
        rm -rf -- "$cacheDir"
      '';
    }
    // lib.optionalAttrs exportCache {
      outputs = (previous.outputs or [ "out" ]) ++ [ "cargoCache" ];
      postInstall = (previous.postInstall or "") + ''
        # The installed package is ready. Leave only dependencies in the archive.
        (
          export CARGO_TARGET_DIR="$PWD/target"
          cd ${previous.buildAndTestSubdir}
          cargo clean --offline --target x86_64-unknown-linux-gnu --package refract-tauri --release
          cargo clean --offline --target x86_64-unknown-linux-gnu --package refract-tauri --profile dev
        )
        (
          set -o pipefail
          mkdir -p "$cargoCache"
          tar --exclude=incremental --exclude=bundle --exclude=release-tmp \
            --exclude=refract --exclude=refract.d --exclude='*refract[-_]tauri*' -cf - target |
            zstd -q -T2 -3 -o "$cargoCache/target.tar.zst"
        )
      '';
    }
  );
in
{
  inherit package;
  artifacts = package.cargoCache;
}
