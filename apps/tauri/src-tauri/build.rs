fn main() {
    println!("cargo:rerun-if-env-changed=REFRACT_UPDATER_ENABLED");
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        // Stronghold pulls in windows 0.36, whose import library can bind
        // WaitOnAddress to the enclave DLL. Prefer the desktop SDK import.
        println!("cargo:rustc-link-lib=dylib=synchronization");
    }
    tauri_build::build()
}
